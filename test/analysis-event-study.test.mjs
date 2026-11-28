import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { analysisModuleById, listAnalysisModules } from '../lib/analysis/registry.js'
import { resetAnalysisRuntimeState, runModuleOnSnapshot } from '../lib/analysis/runtime.js'
import { EVENT_STUDY_FACTS_SCHEMA } from '../lib/analysis/schemas.js'
import { AnalysisError } from '../lib/analysis/types.js'
import { validateAgainstSchema } from '../lib/analysis/validation.js'
import {
  expectedOf, moduleRunDir, readJson, runCase, runtimeFrom, runtimeReady, setupCase,
} from './analysis-fixture-harness.mjs'

/**
 * `event_study 1.0.0` maps an announcement timestamp to the trading day whose return can react to it,
 * then measures abnormal returns against the caller-supplied benchmark. Goldens are derived from the
 * fixture inputs by the hand calculations in `fixtures/README.md`; the detail output is re-summed here
 * so a silent change on either side fails.
 */
const FIXTURES = fileURLToPath(new URL('../python/analysis/modules/event_study/fixtures/', import.meta.url))
const MODULE = 'event_study'
const SESSION = { id: 'session-analysis-event-study', header: { cwd: '/workspace' } }
const caseDir = (name) => join(FIXTURES, name)

const CASE_NAMES = [
  'single_after_close', 'single_pre_open', 'intraday_event', 'date_only', 'weekend_event',
  'multi_event_clustered', 'market_model', 'event_day_suspended', 'partial_window',
]

const DISCLAIMER = '不构成因果证明、评级或收益预测'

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

const detailOf = async (root, record) => {
  const { dir } = await moduleRunDir(root, record)
  return readJson(join(dir, 'outputs', 'detail.json'))
}

const eventView = (event) => ({
  source_id: event.source_id,
  status: event.status,
  event_day: event.alignment?.event_day ?? null,
  car: event.car,
  pre_event_car: event.pre_event_car,
  window_return: event.window_return,
  ar: (event.ar ?? []).map((point) => ({ t: point.t, day: point.day, ar: point.ar })),
})

test('event_study 1.0.0 登记在静态 registry：manifest 声明事件证据、PIT 与事件窗参数', async () => {
  const ids = listAnalysisModules().map((entry) => entry.manifest.id)
  assert.ok(ids.includes(MODULE), 'event_study 必须在静态 registry 的 id 白名单里（不扫目录）')

  const entry = analysisModuleById(MODULE)
  assert.equal(entry.manifest.version, '1.0.0')
  assert.equal(entry.manifest.display_name, '事件研究')
  assert.deepEqual([...entry.manifest.roles], ['senior_analyst'])
  assert.deepEqual([...entry.manifest.capabilities], ['dataset.read', 'evidence.read'],
    '事件来自快照 evidence：必须声明 evidence.read，否则 worker 会拒 read_evidence')
  assert.equal(entry.manifest.temporal_aware, true, '事件研究必须做行级 PIT')
  assert.deepEqual([...entry.manifest.required_fields], ['inputs.evidence'],
    '没有证据就没有事件：宿主在起进程前就拒绝')
  assert.equal(entry.manifest.input_schema.additionalProperties, false, '参数未知字段必须被拒')
  for (const name of ['price_dataset_id', 'price_column', 'time_column', 'timezone', 'price_basis',
    'benchmark_dataset_id', 'benchmark_price_column', 'calendar_dataset_id', 'event_window_before',
    'event_window_after', 'estimation_window', 'benchmark_model', 'min_estimation_observations',
    'market_open', 'market_close', 'evidence_ids']) {
    assert.ok(entry.manifest.input_schema.properties[name] !== undefined, `缺少参数 ${name}`)
  }
  assert.deepEqual(entry.manifest.input_schema.properties.benchmark_model.enum, ['market_adjusted', 'market_model'])
  assert.ok(entry.manifest.assumptions.length >= 6, 'manifest 必须显式列出假设')
  const rawManifest = JSON.parse(await readFile(join(FIXTURES, '..', 'module.json'), 'utf8'))
  assert.ok(rawManifest.limitations.length >= 6, '限制必须逐条列出')
  assert.ok(rawManifest.limitations.some((line) => line.includes('不构成') || line.includes('不等于') || line.includes('证明')),
    '限制必须写明统计关联不等于因果')
  assert.equal(entry.manifest.provenance.source_type, 'original')

  const license = await readFile(join(FIXTURES, '..', 'LICENSE'), 'utf8')
  assert.match(license, /MIT License/u)
})

for (const name of CASE_NAMES) {
  test(`${name}：golden 与逐事件明细逐项对上，事件研究事实块满足宿主契约`, async (t) => {
    const expected = await expectedOf(caseDir(name))
    if (!(await runtimeReady())) return t.skip('私有 Python runtime 未准备')
    resetAnalysisRuntimeState()
    const { root, record, outcome } = await runCase({ caseDir: caseDir(name), moduleId: MODULE })

    assert.equal(outcome.status, expected.status)
    assert.deepEqual(outcome.metrics, expected.metrics, '指标必须与手算 golden 完全一致（含 6 位小数舍入）')
    assert.deepEqual([...outcome.data_gaps], expected.data_gaps)
    assert.deepEqual(outcome.event_study, expected.event_study, '事件窗、样本、方法与审计必须与 golden 一致')
    assert.deepEqual(validateAgainstSchema(outcome.event_study, EVENT_STUDY_FACTS_SCHEMA), [],
      '事实块必须满足宿主 EVENT_STUDY_FACTS_SCHEMA（additionalProperties:false）')
    assert.deepEqual([...outcome.assumptions], [...analysisModuleById(MODULE).manifest.assumptions],
      '结果里的假设必须与 manifest 承诺的逐字一致')

    const detail = await detailOf(root, record)
    assert.equal(detail.schema, 'capital-event-study/v1')
    assert.deepEqual(detail.windows.before, outcome.event_study.window.before)
    assert.deepEqual(detail.windows.after, outcome.event_study.window.after)
    assert.deepEqual(detail.events.map(eventView), expected.events, '逐事件对齐日/AR/CAR 必须与手算一致')

    assert.ok(outcome.summary.includes(DISCLAIMER), '摘要必须带「只描述、不证明因果」的免责声明')
    for (const forbidden of ['导致股价', '保证收益', '稳赚']) {
      assert.equal(outcome.summary.includes(forbidden), false, `摘要不得出现「${forbidden}」`)
    }
    const stored = await readJson(join((await moduleRunDir(root, record)).dir, 'result.json'))
    assert.deepEqual(stored.result.event_study, outcome.event_study, 'event_study 块必须随 result.json 落盘（宿主据此做 Tier 门）')
    assert.deepEqual(stored.result.outputs, [{ name: 'detail', ref: 'output:detail' }])
  })
}

test('事件时点对齐：盘后顺延、盘前/盘中当日、只有日期保守下一交易日、周末不机械 +1 天', async (t) => {
  if (!(await runtimeReady())) return t.skip('私有 Python runtime 未准备')
  resetAnalysisRuntimeState()

  const after = await runCase({ caseDir: caseDir('single_after_close'), moduleId: MODULE })
  const afterEvent = (await detailOf(after.root, after.record)).events[0]
  assert.equal(afterEvent.published_at.day, '2024-03-15', '证据在周五盘后披露')
  assert.equal(afterEvent.published_at.session, 'after_close')
  assert.deepEqual([afterEvent.alignment.scheduled_day, afterEvent.alignment.event_day], ['2024-03-18', '2024-03-18'],
    '盘后公告最早只能影响下一交易日')
  assert.equal(afterEvent.ar.find((point) => point.t === 0).day, '2024-03-18', 'AR(0) 落在下一交易日')

  const pre = await runCase({ caseDir: caseDir('single_pre_open'), moduleId: MODULE })
  const preEvent = (await detailOf(pre.root, pre.record)).events[0]
  assert.equal(preEvent.published_at.session, 'pre_open')
  assert.deepEqual([preEvent.published_at.day, preEvent.alignment.event_day], ['2024-03-12', '2024-03-12'],
    '盘前公告当日就可知，事件日就是当日')

  const intraday = await runCase({ caseDir: caseDir('intraday_event'), moduleId: MODULE })
  const intradayEvent = (await detailOf(intraday.root, intraday.record)).events[0]
  assert.equal(intradayEvent.published_at.session, 'intraday')
  assert.equal(intradayEvent.alignment.event_day, '2024-03-14', '盘中公告按当日 bar 处理（日频只能看收盘）')

  const dateOnly = await runCase({ caseDir: caseDir('date_only'), moduleId: MODULE })
  const dateOnlyEvent = (await detailOf(dateOnly.root, dateOnly.record)).events[0]
  assert.equal(dateOnlyEvent.published_at.has_time, false)
  assert.deepEqual([dateOnlyEvent.published_at.day, dateOnlyEvent.alignment.event_day], ['2024-03-15', '2024-03-18'],
    '只有日期时按严格晚于该日期的第一个交易日保守对齐')
  assert.equal(dateOnlyEvent.published_at.session, 'date_only')
  assert.ok(dateOnly.outcome.data_gaps.some((gap) => gap.startsWith('time_unavailable:')), '只有日期必须记时间缺口')

  const weekend = await runCase({ caseDir: caseDir('weekend_event'), moduleId: MODULE })
  const weekendEvent = (await detailOf(weekend.root, weekend.record)).events[0]
  assert.deepEqual([weekendEvent.published_at.day, weekendEvent.alignment.event_day], ['2024-03-16', '2024-03-18'],
    '周六发布 -> 下一交易日周一（不是机械 +1 天的周日）')
  assert.equal(weekendEvent.published_at.session, 'non_trading')
})

test('停牌/缺 bar：事件日顺延到第一个有 bar 的交易日并记 calendar_mismatch，窗口缺收益的事件被排除', async (t) => {
  if (!(await runtimeReady())) return t.skip('私有 Python runtime 未准备')
  resetAnalysisRuntimeState()

  const { root, record, outcome } = await runCase({ caseDir: caseDir('event_day_suspended'), moduleId: MODULE })
  const detail = await detailOf(root, record)
  const rolled = detail.events.find((event) => event.source_id === 'ev_2')
  assert.equal(rolled.alignment.scheduled_day, '2024-03-14', '日历里 2024-03-14 是交易日')
  assert.equal(rolled.alignment.event_day, '2024-03-15', '当日没有 bar（停牌）：顺延到第一个有 bar 的交易日')
  assert.equal(rolled.alignment.rolled, true)
  assert.equal(rolled.status, 'excluded', '顺延后事件窗仍缺收益：该事件排除，不补 0')
  assert.equal(outcome.metrics.mean_car !== null, true, '其余有效事件照常聚合')
  assert.equal(outcome.status, 'partial')
  assert.ok(outcome.data_gaps.some((gap) => gap.startsWith('calendar_mismatch:')), '停牌顺延必须记日历缺口')
  const included = detail.events.find((event) => event.source_id === 'ev_1')
  assert.equal(included.status, 'included')
})

test('AR/CAR 可由明细复算：CAR=ΣAR(0..+after)、pre_event_car=ΣAR(-before..-1)、窗口收益可复核', async (t) => {
  if (!(await runtimeReady())) return t.skip('私有 Python runtime 未准备')
  resetAnalysisRuntimeState()

  const { root, record, outcome } = await runCase({ caseDir: caseDir('single_after_close'), moduleId: MODULE })
  const detail = await detailOf(root, record)
  const event = detail.events[0]
  const { before, after } = detail.windows
  assert.equal(event.ar.length, before + after + 1, 'AR 序列覆盖 -before..+after 每个交易日')
  assert.deepEqual(event.ar.map((point) => point.t), Array.from({ length: before + after + 1 }, (_item, index) => index - before))
  const sum = (points) => points.reduce((total, point) => total + point.ar, 0)
  const car = sum(event.ar.filter((point) => point.t >= 0))
  assert.ok(Math.abs(car - event.car) <= 2e-6, `CAR 可由 AR 复算：${car} vs ${event.car}`)
  const pre = sum(event.ar.filter((point) => point.t < 0))
  assert.ok(Math.abs(pre - event.pre_event_car) <= 2e-6, `pre_event_car 可由 AR 复算：${pre} vs ${event.pre_event_car}`)
  assert.equal(outcome.metrics.mean_car, event.car, '单事件时 mean_car 就是该事件的 CAR')
  assert.equal(outcome.metrics.mean_ar_0, event.ar.find((point) => point.t === 0).ar)
  const window = event.ar.filter((point) => point.t >= 0)
    .reduce((value, point) => value * (1 + point.raw_return), 1) - 1
  assert.ok(Math.abs(window - event.window_return) <= 5e-6, `窗口原始收益可由逐日收益复算：${window} vs ${event.window_return}`)
})

test('市场模型：估计窗 OLS 的 alpha/beta/观测数落在明细与事实块里，且描述市场调整的公式差异', async (t) => {
  if (!(await runtimeReady())) return t.skip('私有 Python runtime 未准备')
  resetAnalysisRuntimeState()

  const { root, record, outcome } = await runCase({ caseDir: caseDir('market_model'), moduleId: MODULE })
  const detail = await detailOf(root, record)
  const event = detail.events[0]
  assert.equal(outcome.event_study.method, 'market_model')
  assert.equal(outcome.event_study.methodology_version, 'event-study/market-model-v1')
  assert.equal(event.estimation.observations, 11, '估计窗里有 11 对有效收益')
  assert.equal(outcome.event_study.estimation_observations, 11)
  assert.ok(Math.abs(event.estimation.beta - 1.490684) <= 1e-6, 'beta 与手算一致')
  assert.ok(Math.abs(event.estimation.alpha - 0.000005) <= 1e-6, 'alpha 与手算一致（接近 0）')
  assert.ok(event.ar.every((point) => Math.abs(point.expected_return - (event.estimation.alpha + event.estimation.beta * point.benchmark_return)) <= 1e-6),
    'AR 的预期收益必须逐日等于 alpha + beta × 基准收益')
  assert.ok(outcome.methodology.some((line) => line.includes('market_model')), '方法日志必须点名市场模型与公式口径')
  assert.ok(outcome.limitations.every((line) => !line.includes('未拟合 beta')), 'market_model 不适用「未拟合 beta」限制')

  const adjusted = await runCase({ caseDir: caseDir('single_after_close'), moduleId: MODULE })
  assert.equal(adjusted.outcome.event_study.method, 'market_adjusted')
  assert.equal(adjusted.outcome.event_study.methodology_version, 'event-study/market-adjust-v1')
  assert.equal(adjusted.outcome.event_study.estimation_observations, 0)
  assert.ok(adjusted.outcome.event_study.audit.uncovered_risks.some((risk) => risk.includes('未拟合 beta')))
})

test('窗口纪律：事件窗/估计窗由调用方声明并原样回显，换窗口会改变结果而不是偷偷挑最佳', async (t) => {
  if (!(await runtimeReady())) return t.skip('私有 Python runtime 未准备')
  resetAnalysisRuntimeState()

  const base = await runCase({ caseDir: caseDir('single_after_close'), moduleId: MODULE })
  const params = await readJson(join(caseDir('single_after_close'), 'params.json'))
  const shorter = await runCase({
    caseDir: caseDir('single_after_close'),
    moduleId: MODULE,
    params: { ...params, event_window_after: 1 },
  })
  assert.deepEqual(shorter.outcome.event_study.window, { before: 1, after: 1 })
  assert.notEqual(shorter.outcome.metrics.mean_car, base.outcome.metrics.mean_car,
    '窗口不同，CAR 不同：结果跟随声明窗口')
  const stored = await readJson(join((await moduleRunDir(shorter.root, shorter.record)).dir, 'request.json'))
  assert.deepEqual(stored.params.event_window_after, 1, '参数摘要保留调用方声明（可复核没有事后换窗）')
  assert.equal(shorter.outcome.event_study.multiple_testing.comparisons, 1,
    '单窗口单模型：多重检验不适用，但要披露')
  assert.equal(shorter.outcome.event_study.multiple_testing.correction, 'none')
})

test('多事件：CAAR/中位 CAR 与事件日聚集、因果强度一并披露', async (t) => {
  if (!(await runtimeReady())) return t.skip('私有 Python runtime 未准备')
  resetAnalysisRuntimeState()

  const { outcome } = await runCase({ caseDir: caseDir('multi_event_clustered'), moduleId: MODULE })
  assert.equal(outcome.event_study.sample_size, 3)
  assert.equal(outcome.event_study.causal_strength, 'associational', '多事件最多 associational')
  assert.deepEqual(outcome.event_study.clustering, { event_days: 2, max_events_per_day: 2, clustered_days: 1 })
  assert.equal(outcome.metrics.median_car !== null, true)
  assert.equal(outcome.metrics.std_car !== null, true)
  assert.ok(outcome.event_study.audit.uncovered_risks.some((risk) => risk.includes('聚集') || risk.includes('不独立')))
  assert.ok(outcome.summary.includes('事件日') || outcome.summary.includes('聚集'), '摘要必须披露事件日聚集')
})

test('失败行为：缺基准/缺发布时间一律 blocked + insufficient_data，不写 outputs、不给指标', async (t) => {
  if (!(await runtimeReady())) return t.skip('私有 Python runtime 未准备')
  resetAnalysisRuntimeState()

  const cases = [['missing_benchmark', /基准/u], ['missing_event_time', /发布时间/u]]
  for (const [name, pattern] of cases) {
    const expected = await expectedOf(caseDir(name))
    const { root, record, outcome } = await runCase({ caseDir: caseDir(name), moduleId: MODULE })
    assert.equal(outcome.status, 'blocked', `${name} 必须 blocked`)
    assert.deepEqual(outcome.metrics, {}, `${name} 不给任何指标（不输出 0，也不给显著性结论）`)
    assert.deepEqual([...outcome.data_gaps], expected.data_gaps)
    assert.equal(outcome.event_study.sample_size, 0)
    assert.equal(outcome.event_study.audit.status, 'FAIL')
    assert.equal(outcome.event_study.causal_strength, 'descriptive')
    assert.match(outcome.summary, pattern)
    assert.ok(outcome.summary.includes(DISCLAIMER))
    const { dir } = await moduleRunDir(root, record)
    assert.equal(existsSync(join(dir, 'outputs')), false, `${name} 不写 outputs：没有可复算的明细`)
  }
})

test('样本不足：窗口越界的事件被排除、其余照常聚合，缺口点名越界窗口', async (t) => {
  if (!(await runtimeReady())) return t.skip('私有 Python runtime 未准备')
  resetAnalysisRuntimeState()

  const { root, record, outcome } = await runCase({ caseDir: caseDir('partial_window'), moduleId: MODULE })
  assert.equal(outcome.status, 'partial')
  assert.equal(outcome.event_study.sample_size, 1)
  assert.equal(outcome.event_study.excluded_events, 1)
  assert.ok(outcome.data_gaps.some((gap) => gap.startsWith('sample_insufficient:')))
  const detail = await detailOf(root, record)
  const excluded = detail.events.find((event) => event.source_id === 'ev_1')
  assert.equal(excluded.status, 'excluded')
  assert.match(excluded.reason, /越界/u)
  assert.deepEqual(excluded.ar, [], '被排除的事件不输出半截 AR 序列')
})

test('PIT：as_known_then 拒绝未来输入；当时可知的事件研究正常跑并标注 as_known_then', async (t) => {
  if (!(await runtimeReady())) return t.skip('私有 Python runtime 未准备')
  resetAnalysisRuntimeState()
  const params = await readJson(join(caseDir('single_after_close'), 'params.json'))

  await assert.rejects(
    () => setupCase({
      caseDir: caseDir('single_after_close'),
      moduleId: MODULE,
      snapshotInput: { temporal_mode: 'as_known_then', as_of: '2024-03-14' },
    }),
    (error) => error instanceof AnalysisError
      && error.code === 'analysis_point_in_time_conflict'
      && /晚于 as_of/u.test(error.message),
    '证据 2024-03-15 才发布、价格 bar 到 2024-03-20：as_of=2024-03-14 的快照不能包含未来输入',
  )

  const workspace = await setupCase({
    caseDir: caseDir('single_after_close'),
    moduleId: MODULE,
    snapshotInput: { temporal_mode: 'as_known_then', as_of: '2024-03-20' },
  })
  const outcome = await runDirect(workspace, params)
  assert.equal(outcome.status, 'completed')
  assert.equal(outcome.event_study.point_in_time, 'as_known_then')
  assert.equal(outcome.event_study.sample_size, 1)
  assert.ok(outcome.event_study.audit.uncovered_risks.every((risk) => !risk.includes('ex_post')),
    'as_known_then 不应带「事后研究」风险')
})

test('输入错误：同 id 标的/基准、未知 evidence_ids、未知参数都具名拒绝且不写 outputs', async (t) => {
  if (!(await runtimeReady())) return t.skip('私有 Python runtime 未准备')
  resetAnalysisRuntimeState()

  const params = await readJson(join(caseDir('single_after_close'), 'params.json'))
  const sameId = await setupCase({ caseDir: caseDir('single_after_close'), moduleId: MODULE })
  await assert.rejects(
    () => runDirect(sameId, { ...params, price_dataset_id: 'ds_benchmark', benchmark_dataset_id: 'ds_benchmark' }),
    (error) => error instanceof AnalysisError && error.code === 'analysis_input_invalid' && /同一份 Dataset/u.test(error.message),
    '标的与基准相同：异常收益恒为 0，必须拒绝',
  )
  const unknownEvent = await setupCase({ caseDir: caseDir('single_after_close'), moduleId: MODULE })
  await assert.rejects(
    () => runDirect(unknownEvent, { ...params, evidence_ids: ['ev_missing'] }),
    (error) => error instanceof AnalysisError && error.code === 'analysis_input_invalid' && /ev_missing/u.test(error.message),
  )
  const unknownParam = await setupCase({ caseDir: caseDir('single_after_close'), moduleId: MODULE })
  await assert.rejects(
    () => runDirect(unknownParam, { ...params, event_window_after: 999 }),
    (error) => error instanceof AnalysisError && error.code === 'analysis_input_invalid',
    '参数超出 input_schema 范围在起进程前被拒',
  )
})
