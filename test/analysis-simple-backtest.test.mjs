import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { analysisModuleById, listAnalysisModules } from '../lib/analysis/registry.js'
import { resetAnalysisRuntimeState, runModuleOnSnapshot } from '../lib/analysis/runtime.js'
import { AnalysisError } from '../lib/analysis/types.js'
import {
  expectedOf, moduleRunDir, readJson, runCase, runtimeFrom, runtimeReady, setupCase,
} from './analysis-fixture-harness.mjs'

/**
 * `simple_backtest 2.0` is the historical-simulation shape: a signal computed at bar t's close is
 * executed at bar t+1's close, under A-share constraints when the data allows them. Goldens are
 * derived from `fixtures/` inputs by the hand calculations in `fixtures/README.md`; the constrained
 * cases pin the full ledger (days/orders/trades), and the summary metrics are recomputed from that
 * ledger in the last test, so a silent change in either side fails.
 */
const FIXTURES = fileURLToPath(new URL('../python/analysis/modules/simple_backtest/fixtures/', import.meta.url))
const MODULE = 'simple_backtest'
const caseDir = (name) => join(FIXTURES, name)
const SESSION = { id: 'session-analysis-simple-backtest', header: { cwd: '/workspace' } }

const CASE_NAMES = [
  'normal_sma_cross', 'price_above_sma', 'no_trades', 'flat',
  'limit_up_lock', 'limit_down_lock', 'suspended', 'constrained_roundtrip', 'corporate_action',
]

function runDirect(workspace, params) {
  return runModuleOnSnapshot({
    writer: workspace.store,
    runtime: runtimeFrom(),
    session: SESSION,
    snapshot: workspace.record,
    module: analysisModuleById(MODULE),
    params,
  })
}

async function caseParams(name) {
  return readJson(join(caseDir(name), 'params.json'))
}

function rejectsWith(expected, pattern) {
  return (error) => error instanceof AnalysisError
    && error.code === expected.code
    && expected.message_contains.every((fragment) => error.message.includes(fragment))
    && (pattern === undefined || pattern.test(error.message))
}

async function assertNoOutputs(root, record) {
  const modulesDir = join(root, record.paths.dir, 'modules')
  if (!existsSync(modulesDir)) return
  for (const runId of await readdir(modulesDir)) {
    assert.equal(existsSync(join(modulesDir, runId, 'outputs')), false, '输入错误不写 outputs：没有可复算的账本')
  }
}

const ledgerOf = async (root, record) => {
  const { dir } = await moduleRunDir(root, record)
  return readJson(join(dir, 'outputs', 'ledger.json'))
}

const simulationSummary = (outcome) => ({
  grade: outcome.simulation?.grade,
  cost_basis: outcome.simulation?.cost_basis,
  audit_status: outcome.simulation?.audit?.status,
  limit_prices: outcome.simulation?.constraints?.limit_prices,
  execution_price: outcome.simulation?.constraints?.execution_price,
})

const mean = (values) => values.reduce((total, value) => total + value, 0) / values.length

/** The summary metrics must be reproducible from the ledger the module shipped. */
function assertMetricsFromLedger(metrics, ledger) {
  const days = ledger.days
  const equity = days.map((row) => row[6])
  const initial = equity[0]
  assert.equal(metrics.observations, days.length, 'observations = 账本行数')
  assert.equal(metrics.trading_days, days.length)
  assert.equal(metrics.final_equity, equity.at(-1))
  assert.equal(metrics.total_return, Math.round((equity.at(-1) / initial - 1) * 1e6) / 1e6)
  let peak = equity[0]
  let worst = 0
  for (const value of equity) {
    peak = Math.max(peak, value)
    worst = Math.min(worst, value / peak - 1)
  }
  assert.equal(metrics.max_drawdown, Math.round(worst * 1e6) / 1e6, '最大回撤可由账本权益序列复算')
  const exposure = days.filter((row) => row[2] === 1).length
  assert.equal(metrics.exposure_ratio, Math.round((exposure / days.length) * 1e6) / 1e6)
  const fees = days.reduce((total, row) => total + (row[7] ?? 0), 0)
  assert.ok(Math.abs(metrics.total_fees - fees) <= 1e-6, `费用合计可由账本 fees 列复算：${metrics.total_fees} vs ${fees}`)
  const closed = ledger.trades.filter((trade) => trade.open !== true)
  assert.equal(metrics.trade_count, closed.length, 'trade_count 只数已平仓交易')
  const wins = closed.filter((trade) => trade.net_return > 0).length
  if (closed.length === 0) assert.equal(metrics.win_rate, null)
  else assert.ok(Math.abs(metrics.win_rate - wins / closed.length) <= 1e-6)
  if (ledger.simulation?.grade === 'constrained_simulation') {
    const traded = ledger.orders.filter((order) => order.status === 'filled')
      .reduce((total, order) => total + order.amount, 0)
    const turnover = traded / mean(equity)
    assert.ok(Math.abs(metrics.turnover - Math.round(turnover * 1e6) / 1e6) <= 1e-6, 'turnover 可由账本成交额与平均权益复算')
  }
}

test('simple_backtest 2.0 登记在静态 registry，manifest 声明模拟等级与 A 股约束参数', async () => {
  const ids = listAnalysisModules().map((entry) => entry.manifest.id)
  assert.ok(ids.includes(MODULE), 'simple_backtest 必须在静态 registry 的 id 白名单里（不扫目录）')

  const entry = analysisModuleById(MODULE)
  assert.equal(entry.manifest.version, '2.0.0')
  assert.equal(entry.manifest.display_name, '历史模拟', '用户显示名改为历史模拟，内部 id 不变')
  assert.deepEqual([...entry.manifest.roles], ['senior_analyst'])
  assert.deepEqual([...entry.manifest.capabilities], ['dataset.read'])
  assert.equal(entry.manifest.input_schema.additionalProperties, false, '参数未知字段必须被拒')
  for (const name of ['simulation_mode', 'price_basis', 'lot_size', 'commission_rate', 'min_commission',
    'slippage_bps', 'limit_pct', 'stamp_duty_rate', 'transfer_fee_rate', 'benchmark_dataset_id',
    'calendar_dataset_id', 'volume_column', 'robustness_enabled']) {
    assert.ok(entry.manifest.input_schema.properties[name] !== undefined, `缺少参数 ${name}`)
  }
  assert.deepEqual(entry.manifest.input_schema.properties.simulation_mode.enum, ['auto', 'constrained', 'signal_replay'])
  assert.ok(entry.manifest.assumptions.length >= 8, 'manifest 必须显式列出假设')
  assert.ok(entry.manifest.assumptions.some((line) => line.includes('券商惯例')), '最低佣金/费率口径必须写成假设')
  const rawManifest = JSON.parse(await readFile(join(FIXTURES, '..', 'module.json'), 'utf8'))
  assert.ok(rawManifest.limitations.some((line) => line.includes('不是实盘验证')), '限制必须写明不是实盘验证')
  assert.ok(entry.manifest.applicability.some((line) => line.includes('成交量列与交易日历')), '补齐数据要求')
  assert.equal(entry.manifest.provenance.source_type, 'original')

  const license = await readFile(join(FIXTURES, '..', 'LICENSE'), 'utf8')
  assert.match(license, /MIT License/u)
  assert.match(license, /v587d/u)
})

for (const name of CASE_NAMES) {
  test(`${name}：golden 与手算账本逐项对上`, async (t) => {
    const expected = await expectedOf(caseDir(name))
    if (!(await runtimeReady())) return t.skip('私有 Python runtime 未准备')
    resetAnalysisRuntimeState()
    const { root, record, outcome } = await runCase({ caseDir: caseDir(name), moduleId: MODULE })

    assert.equal(outcome.status, expected.status)
    assert.deepEqual(outcome.metrics, expected.metrics, '指标必须与手算 golden 完全一致（含 6 位小数舍入）')
    assert.deepEqual([...outcome.data_gaps], expected.data_gaps)
    assert.deepEqual(simulationSummary(outcome), expected.simulation, '等级/费用口径/审计状态必须与 golden 一致')
    assert.deepEqual([...outcome.assumptions], [...analysisModuleById(MODULE).manifest.assumptions],
      '结果里的假设必须与 manifest 承诺的逐字一致，否则 describe 与 run 会互相矛盾')

    const { dir } = await moduleRunDir(root, record)
    assert.ok(existsSync(join(dir, 'outputs', 'ledger.json')), '回测必须留下可复算的账本')
    const ledger = await ledgerOf(root, record)
    if (expected.ledger !== undefined) {
      assert.deepEqual(ledger.columns, expected.ledger.columns)
      assert.deepEqual(ledger.days, expected.ledger.days, '逐日账本（现金/持仓/可卖/费用/权益）必须与手算一致')
      assert.deepEqual(ledger.orders, expected.ledger.orders, '每笔成交与拒单必须与手算一致')
      assert.deepEqual(ledger.trades, expected.ledger.trades, '每笔往返的收益与费用必须与手算一致')
    }
    if (expected.positions !== undefined) {
      assert.deepEqual(ledger.days.map((row) => row[2]), expected.positions)
      assert.deepEqual(ledger.days.map((row) => row[6]), expected.equity)
    }
    if (expected.ledger !== undefined) assertMetricsFromLedger(outcome.metrics, ledger)

    assert.equal(outcome.summary.includes('不构成策略推荐或收益承诺'), true, '摘要必须带免责声明')
    for (const forbidden of ['实盘验证', '已证明可执行', '保证收益', '稳赚']) {
      assert.equal(outcome.summary.includes(forbidden), false, `摘要不得出现「${forbidden}」`)
    }
    const stored = await readJson(join(dir, 'result.json'))
    assert.equal(stored.result.simulation.grade, expected.simulation.grade, 'simulation 块必须随 result.json 落盘（宿主据此做 Tier 门）')
    assert.deepEqual(stored.result.sensitivity.robustness?.enabled !== undefined, true)
  })
}

test('A 股约束：涨停拒买/跌停拒卖/T+1 可卖数量/停牌不成交逐项可查', async (t) => {
  if (!(await runtimeReady())) return t.skip('私有 Python runtime 未准备')
  resetAnalysisRuntimeState()

  const up = await runCase({ caseDir: caseDir('limit_up_lock'), moduleId: MODULE })
  const upLedger = await ledgerOf(up.root, up.record)
  const upRejected = upLedger.orders.find((order) => order.status === 'rejected')
  assert.deepEqual([upRejected.date, upRejected.side, upRejected.reason], ['2024-03-05', 'buy', 'limit_up'],
    '收盘在推导涨停价上必须拒买')
  assert.equal(upLedger.days.find((row) => row[0] === '2024-03-05')[2], 0, '拒单日不得持仓')
  const upFilled = upLedger.orders.find((order) => order.status === 'filled')
  assert.deepEqual([upFilled.date, upFilled.side], ['2024-03-06', 'buy'], '信号持续时下一交易日重试成交')
  const buyDay = upLedger.days.find((row) => row[0] === '2024-03-06')
  assert.equal(buyDay[4], 0, '买入当日可卖数量为 0（T+1）')
  const nextDay = upLedger.days.find((row) => row[0] === '2024-03-07')
  assert.equal(nextDay[4], nextDay[3], '次一交易日全部持仓变为可卖')

  const down = await runCase({ caseDir: caseDir('limit_down_lock'), moduleId: MODULE })
  const downLedger = await ledgerOf(down.root, down.record)
  const downRejected = downLedger.orders.find((order) => order.status === 'rejected')
  assert.deepEqual([downRejected.date, downRejected.side, downRejected.reason], ['2024-03-07', 'sell', 'limit_down'],
    '收盘在推导跌停价上必须拒卖')
  assert.equal(downLedger.days.find((row) => row[0] === '2024-03-07')[2], 1, '拒单日必须继续持仓')
  assert.deepEqual(downLedger.orders.filter((order) => order.status === 'filled').map((order) => order.date),
    ['2024-03-05', '2024-03-08'], '涨跌停拒单只影响当根，不取消后续信号')

  const suspended = await runCase({ caseDir: caseDir('suspended'), moduleId: MODULE })
  const suspendedLedger = await ledgerOf(suspended.root, suspended.record)
  const suspendedRow = suspendedLedger.days.find((row) => row[0] === '2024-03-06')
  assert.equal(suspendedRow[2], 1, '停牌日持仓不变')
  assert.equal(suspendedRow[6], suspendedLedger.days.find((row) => row[0] === '2024-03-05')[6], '停牌日权益不变')
  assert.equal(suspendedLedger.orders.some((order) => order.date === '2024-03-06'), false, '停牌日不得成交')
})

test('除权连续：默认用复权列，权益不出现假跌；强制未复权时审计点名并出现跳变', async (t) => {
  if (!(await runtimeReady())) return t.skip('私有 Python runtime 未准备')
  resetAnalysisRuntimeState()

  const adjusted = await runCase({ caseDir: caseDir('corporate_action'), moduleId: MODULE })
  assert.equal(adjusted.outcome.simulation.grade, 'constrained_simulation')
  const adjustedLedger = await ledgerOf(adjusted.root, adjusted.record)
  const before = adjustedLedger.days.find((row) => row[0] === '2024-05-08')[6]
  const exDate = adjustedLedger.days.find((row) => row[0] === '2024-05-09')
  assert.equal(exDate[1], 20.7)
  assert.equal(exDate[6], 99489.0496, '复权序列在除权日没有 50% 假跌')
  assert.ok(Math.abs(exDate[6] / before - 1) < 0.01, '复权收益是经济意义上的小幅波动')
  assert.equal(adjusted.outcome.simulation.constraints.corporate_actions, 'adjusted_price_series')
  assert.equal(adjusted.outcome.simulation.audit.status, 'PASS')

  const raw = await runCase({
    caseDir: caseDir('corporate_action'), moduleId: MODULE,
    params: { ...(await caseParams('corporate_action')), price_column: 'close' },
  })
  assert.equal(raw.outcome.simulation.constraints.corporate_actions, 'unadjusted_price_series')
  assert.equal(raw.outcome.simulation.audit.status, 'WARN')
  assert.ok(raw.outcome.limitations.some((line) => line.includes('未复权')))
  const rawLedger = await ledgerOf(raw.root, raw.record)
  const rawEx = rawLedger.days.find((row) => row[0] === '2024-05-09')
  assert.ok(rawEx[6] / before < 0.9, '未复权价格把除权跳变当作亏损（必须如实披露，不能悄悄修掉）')
})

test('数据不足：缺关键输入/坏行/样本不足一律 blocked + insufficient_data，不写账本', async (t) => {
  if (!(await runtimeReady())) return t.skip('私有 Python runtime 未准备')
  resetAnalysisRuntimeState()

  const cases = [
    ['constrained_missing_inputs', /成交量列/u],
    ['bad_rows', /坏行/u],
    ['insufficient', /样本不足/u],
  ]
  for (const [name, pattern] of cases) {
    const expected = await expectedOf(caseDir(name))
    const { root, record, outcome } = await runCase({ caseDir: caseDir(name), moduleId: MODULE })
    assert.equal(outcome.status, 'blocked', `${name} 必须 blocked`)
    assert.equal(outcome.metrics && Object.keys(outcome.metrics).length, 0, `${name} 不给任何指标`)
    assert.equal(outcome.simulation.grade, 'insufficient_data', `${name} 等级必须是 insufficient_data`)
    assert.equal(outcome.simulation.audit.status, 'FAIL')
    assert.deepEqual([...outcome.data_gaps], expected.data_gaps)
    assert.match(outcome.summary, pattern)
    const { dir } = await moduleRunDir(root, record)
    assert.equal(existsSync(join(dir, 'outputs')), false, `${name} 不写 outputs`)
  }
})

test('输入错误：invalid_rule 在启动 Python 前被宿主拒，missing_columns 在模块入口拒并列出现有列', async () => {
  const invalid = await expectedOf(caseDir('invalid_rule'))
  const invalidParams = await caseParams('invalid_rule')
  const workspace = await setupCase({ caseDir: caseDir('invalid_rule'), moduleId: MODULE })
  await assert.rejects(
    () => runDirect(workspace, invalidParams),
    rejectsWith(invalid.error, /params\.rule/u),
    'enum 校验由宿主 input_schema 完成，不应等到模块内才失败',
  )
  assert.equal(existsSync(join(workspace.root, workspace.record.paths.dir, 'modules')), false,
    '参数校验失败不创建 module run')

  if (!(await runtimeReady())) return
  resetAnalysisRuntimeState()
  const missing = await expectedOf(caseDir('missing_columns'))
  const missingParams = await caseParams('missing_columns')
  const missingWorkspace = await setupCase({ caseDir: caseDir('missing_columns'), moduleId: MODULE })
  await assert.rejects(
    () => runDirect(missingWorkspace, missingParams),
    rejectsWith(missing.error, /volume/u),
    '找不到价格列时必须列出各 Dataset 的现有列',
  )
  await assertNoOutputs(missingWorkspace.root, missingWorkspace.record)
})

test('稳健性：参数邻域/起始日期/成本压力/滚动窗口都展示，且不选择最佳', async (t) => {
  if (!(await runtimeReady())) return t.skip('私有 Python runtime 未准备')
  resetAnalysisRuntimeState()
  // Wider windows on purpose: the default fast2/slow3 leaves only one legal neighbour.
  const params = { ...(await caseParams('normal_sma_cross')), slow_window: 4, robustness_enabled: true }
  const { root, record, outcome } = await runCase({ caseDir: caseDir('normal_sma_cross'), moduleId: MODULE, params })

  const robustness = outcome.sensitivity?.robustness
  assert.equal(robustness.enabled, true)
  assert.equal(robustness.skipped, null)
  assert.ok(robustness.parameter_neighborhood.length >= 2, '至少展示两个参数邻域变体')
  assert.ok(robustness.parameter_neighborhood.every((item) => typeof item.total_return === 'number'))
  assert.ok(robustness.start_date.length >= 3, '至少三个起始日期变体')
  assert.equal(robustness.cost_stress.length, 2, '成本 ×2/×3 两档压力')
  assert.ok(robustness.note.includes('不选择最佳'))
  const ledger = await ledgerOf(root, record)
  assert.deepEqual(ledger.robustness, robustness, '账本里的稳健性必须与结果同源')
})
