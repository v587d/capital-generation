import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { analysisModuleById, listAnalysisModules } from '../lib/analysis/registry.js'
import { resetAnalysisRuntimeState } from '../lib/analysis/runtime.js'
import { AnalysisError } from '../lib/analysis/types.js'
import {
  expectedOf, moduleRunDir, readJson, runCase, runtimeReady, setupCase,
} from './analysis-fixture-harness.mjs'

/**
 * `full_valuation` is the single-name forward valuation quick check ported from a-stock-data:
 * params-only (price + consensus EPS), with the v3.11.1 loss-company and v3.10.2 non-growth fixes
 * pinned by hand-computed goldens.
 */
const FIXTURES = fileURLToPath(new URL('../python/analysis/modules/full_valuation/fixtures/', import.meta.url))
const MODULE = 'full_valuation'
const caseDir = (name) => join(FIXTURES, name)

test('full_valuation 登记在静态 registry，manifest 声明前向估值口径与 null 语义', async () => {
  const ids = listAnalysisModules().map((entry) => entry.manifest.id)
  assert.deepEqual(ids, ['hello', 'financial_quality', 'returns_risk', 'scenario_sensitivity',
    'statement_integrity', 'kline_quality', 'valuation_sensitivity',
    'comps_valuation', 'earnings_bridge',
    'technical_indicators', 'simple_backtest', 'portfolio_stress', 'event_study', 'full_valuation'],
  'registry 是静态白名单，按登记顺序列出')

  const entry = analysisModuleById(MODULE)
  assert.equal(entry.manifest.version, '1.0.0')
  assert.deepEqual([...entry.manifest.roles], ['senior_analyst'])
  assert.deepEqual([...entry.manifest.capabilities], [], '参数型模块不读 Dataset / profile / evidence')
  assert.equal(entry.manifest.input_schema.additionalProperties, false)
  assert.ok(entry.manifest.assumptions.some((line) => line.includes('亏损')))
  assert.ok(entry.manifest.assumptions.some((line) => line.includes('没有有限解')))
  assert.equal(entry.manifest.provenance.source_type, 'original')
  assert.equal(entry.manifest.provenance.license, 'MIT')

  const license = await readFile(join(FIXTURES, '..', 'LICENSE'), 'utf8')
  assert.match(license, /MIT License/u)
  assert.match(license, /v587d/u)
})

test('normal：前向 PE、EPS 增速、PEG、PE 消化年数与手算 golden 全等，审计文件可复算', async (t) => {
  if (!(await runtimeReady())) return t.skip('私有 Python runtime 未准备')
  resetAnalysisRuntimeState()
  const expected = await expectedOf(caseDir('normal'))
  const { root, record, outcome } = await runCase({ caseDir: caseDir('normal'), moduleId: MODULE })

  assert.equal(outcome.status, expected.status)
  assert.deepEqual(outcome.metrics, expected.metrics, '指标必须与手算 golden 完全一致')
  assert.deepEqual([...outcome.data_gaps], expected.data_gaps)
  assert.match(outcome.summary, /前向 PE 40、EPS 增速 30%、PEG 1\.333333/u)
  assert.match(outcome.summary, /PE 消化到 30x 年数 1\.096499 年/u)
  assert.match(outcome.summary, /不是目标价/u)
  assert.deepEqual([...outcome.assumptions], [...analysisModuleById(MODULE).manifest.assumptions])

  const { dir } = await moduleRunDir(root, record)
  const payload = await readJson(join(dir, 'outputs', 'full_valuation.json'))
  assert.equal(payload.module_id, MODULE)
  assert.equal(payload.parameters.price, 100)
  assert.equal(payload.parameters.target_pe_source, 'param')
  assert.equal(payload.derived.pe_forward, 40)
  assert.equal(payload.derived.eps_growth, 0.3)
  assert.equal(payload.derived.peg, 1.333333)
  assert.equal(payload.derived.digest_years, 1.096499)
})

test('loss：亏损公司不产出负 PE / 负 PEG / 正增长，全部前向指标写 null', async (t) => {
  if (!(await runtimeReady())) return t.skip('私有 Python runtime 未准备')
  resetAnalysisRuntimeState()
  const expected = await expectedOf(caseDir('loss'))
  const { root, record, outcome } = await runCase({ caseDir: caseDir('loss'), moduleId: MODULE })

  assert.equal(outcome.status, 'partial')
  assert.deepEqual(outcome.metrics, expected.metrics)
  assert.deepEqual([...outcome.data_gaps], expected.data_gaps)
  assert.equal(outcome.metrics.pe_forward, null)
  assert.equal(outcome.metrics.peg, null)
  assert.equal(outcome.metrics.eps_growth_pct, null)
  assert.equal(outcome.metrics.digest_years, null)
  assert.match(outcome.summary, /亏损/u)
  const { dir } = await moduleRunDir(root, record)
  const payload = await readJson(join(dir, 'outputs', 'full_valuation.json'))
  assert.equal(payload.derived.pe_forward, null)
  assert.equal(payload.derived.peg, null)
  assert.equal(payload.parameters.target_pe_source, 'param')
})

test('stalled：前向 PE 高于 30x 且盈利不增长时消化年数是 null，不是 0 年', async (t) => {
  if (!(await runtimeReady())) return t.skip('私有 Python runtime 未准备')
  resetAnalysisRuntimeState()
  const expected = await expectedOf(caseDir('stalled'))
  const { outcome } = await runCase({ caseDir: caseDir('stalled'), moduleId: MODULE })

  assert.equal(outcome.status, 'partial')
  assert.deepEqual(outcome.metrics, expected.metrics)
  assert.deepEqual([...outcome.data_gaps], expected.data_gaps)
  assert.equal(outcome.metrics.pe_forward, 50)
  assert.equal(outcome.metrics.eps_growth_pct, 0, 'v3.11.3：EPS 预测持平时增速是 0，不是 null')
  assert.equal(outcome.metrics.digest_years, null)
  assert.equal(outcome.metrics.peg, null)
})

test('eps_next_zero：当年 EPS 为正且下一年预测降到零时增速是 -100，不是 null', async (t) => {
  if (!(await runtimeReady())) return t.skip('私有 Python runtime 未准备')
  resetAnalysisRuntimeState()
  const expected = await expectedOf(caseDir('eps_next_zero'))
  const { root, record, outcome } = await runCase({ caseDir: caseDir('eps_next_zero'), moduleId: MODULE })

  assert.equal(outcome.status, expected.status)
  assert.deepEqual(outcome.metrics, expected.metrics)
  assert.deepEqual([...outcome.data_gaps], expected.data_gaps)
  assert.equal(outcome.metrics.eps_growth_pct, -100, 'v3.11.3：EPS 预测降到零给 -100，只有缺预测才是 null')
  assert.equal(outcome.metrics.peg, null)
  assert.equal(outcome.metrics.digest_years, null)
  assert.match(outcome.summary, /EPS 增速 -100%/u)
  const { dir } = await moduleRunDir(root, record)
  const payload = await readJson(join(dir, 'outputs', 'full_valuation.json'))
  assert.equal(payload.derived.eps_growth_pct, -100)
  assert.equal(payload.derived.peg, null)
  assert.equal(payload.derived.digest_years, null)
})

test('no_forecast_low_pe / no_forecast_high_pe / missing_eps：预测缺失与 PE 位置分开处理', async (t) => {
  if (!(await runtimeReady())) return t.skip('私有 Python runtime 未准备')
  for (const name of ['no_forecast_low_pe', 'no_forecast_high_pe', 'missing_eps']) {
    resetAnalysisRuntimeState()
    const expected = await expectedOf(caseDir(name))
    const { outcome } = await runCase({ caseDir: caseDir(name), moduleId: MODULE })
    assert.equal(outcome.status, expected.status, name)
    assert.deepEqual(outcome.metrics, expected.metrics, name)
    assert.deepEqual([...outcome.data_gaps], expected.data_gaps, name)
  }
  resetAnalysisRuntimeState()
  const low = await runCase({ caseDir: caseDir('no_forecast_low_pe'), moduleId: MODULE })
  assert.equal(low.outcome.metrics.digest_years, 0, 'PE 已不高于 target_pe 时按上游口径给 0')
  const high = await runCase({ caseDir: caseDir('no_forecast_high_pe'), moduleId: MODULE })
  assert.equal(high.outcome.metrics.digest_years, null, 'PE 高于 target_pe 且无下一年预测时没有有限解')
})

test('invalid_price：price <= 0 在起算前被拒，不产出结果', async (t) => {
  if (!(await runtimeReady())) return t.skip('私有 Python runtime 未准备')
  resetAnalysisRuntimeState()
  const workspace = await setupCase({ caseDir: caseDir('invalid_price'), moduleId: MODULE })
  const params = JSON.parse(await readFile(join(caseDir('invalid_price'), 'params.json'), 'utf8'))
  const { runModuleOnSnapshot } = await import('../lib/analysis/runtime.js')
  const { runtimeFrom } = await import('./analysis-fixture-harness.mjs')
  await assert.rejects(
    () => runModuleOnSnapshot({
      writer: workspace.store,
      runtime: runtimeFrom(),
      session: { id: 'session-analysis-full-valuation', header: { cwd: '/workspace' } },
      snapshot: workspace.record,
      module: analysisModuleById(MODULE),
      params,
    }),
    (error) => error instanceof AnalysisError
      && error.code === 'analysis_input_invalid'
      && /price 必须 > 0/u.test(error.message),
  )
})
