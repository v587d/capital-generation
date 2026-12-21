/**
 * M2: Calculation ↔ ModuleRun binding, run lifecycle index, reuse and queue limits.
 *
 * No private interpreter is needed: the host derives every value, and a stub runtime is enough to
 * prove that a fabricated run/metric/version is rejected and that failures stay auditable.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

import { analysisModuleById, normalizeManifest, resetAnalysisModuleCache } from '../lib/analysis/registry.js'
import { MODULE_DEFAULT_LIMITS } from '../lib/analysis/schemas.js'
import { bindCalculations } from '../lib/analysis/validation.js'
import { readRunIndex, resetAnalysisRuntimeState, runModuleOnSnapshot } from '../lib/analysis/runtime.js'
import { registerAnalysisTools } from '../lib/analysis/tools.js'
import { ROLE_PRESET_IDS } from '../lib/preset-ids.js'
import { createSnapshot } from '../lib/analysis/snapshot.js'
import { analysisDir, parseSnapshotRef } from '../lib/analysis/storage.js'
import { AnalysisError } from '../lib/analysis/types.js'
import { DatasetStoreError } from '../lib/data-collector/store.js'

const SESSION = { id: 'session-run-binding', header: { cwd: '/workspace' } }

const ROWS = Array.from({ length: 60 }, (_item, index) => ({
  trade_date: `2025-02-${String((index % 28) + 1).padStart(2, '0')}`,
  close: 20 + index / 10,
}))

const SNAPSHOT_INPUT = {
  task_id: 'task_run_binding',
  question: 'run 绑定是否可回放',
  purpose: 'research',
  depth: 'standard',
  as_of: '2026-11-28',
  dataset_refs: [{ dataset_id: 'ds_px' }],
  profile_refs: [],
  evidence: [],
  prior_analysis_refs: [],
  constraints: {},
}

function diskStore(root) {
  const absolute = (rel) => join(root, rel)
  return {
    async writeWorkspaceFiles({ dir, files }) {
      await mkdir(absolute(dir), { recursive: true })
      const written = []
      for (const file of files) {
        const path = absolute(`${dir}/${file.name}`)
        await mkdir(join(path, '..'), { recursive: true })
        await writeFile(path, file.content, 'utf8')
        written.push({ name: file.name, path: `${dir}/${file.name}`, absolutePath: path })
      }
      return written
    },
    async readWorkspaceJson({ path }) {
      try {
        return JSON.parse(await readFile(absolute(path), 'utf8'))
      } catch {
        throw new DatasetStoreError('dataset_not_found', `${path} was not found`)
      }
    },
    async readPresentationRows({ dataset_id }) {
      return {
        ref: {
          dataset_id,
          captured_at: 1_700_000_000_000,
          params_digest: 'digest',
          retention_until: Date.now() + 86_400_000,
          time_coverage: { column: 'trade_date', from: '2025-02-01', to: '2025-02-28', format: 'date_string' },
        },
        rows: ROWS,
        envelope: { trade_date: '2025-02-28' },
      }
    },
    async readProfile() { throw new Error('unused') },
  }
}

async function workspace() {
  const root = await mkdtemp(join(tmpdir(), 'cg-run-binding-'))
  return { root, store: diskStore(root) }
}

async function makeSnapshot(store) {
  const { record } = await createSnapshot({ reader: store, writer: store, session: SESSION, input: SNAPSHOT_INPUT })
  return record
}

function validResult(overrides = {}) {
  return {
    status: 'completed',
    summary: '完成了区间收益与回撤',
    metrics: { max_drawdown: -0.0825, total_return: 0.124 },
    claims: [],
    assumptions: ['价格用收盘价，未复权'],
    methodology_log: ['读取日线价格序列', '按交易日计算日收益', '累计区间收益与最大回撤'],
    sensitivity: {},
    limitations: ['样本只覆盖一个月'],
    data_gaps: [],
    outputs: [{ name: 'returns', ref: 'output:returns' }],
    ...overrides,
  }
}

/** Stub runtime: each call advances a queue of handlers; identity is fixed so fingerprints are stable. */
function stubRuntime(handlers) {
  const calls = { count: 0 }
  return {
    calls,
    async analysisRuntimeIdentity() {
      return { python_version: '3.13.0', packs: { base: '1.0.0' } }
    },
    async runAnalysisModule() {
      const handler = handlers[Math.min(calls.count, handlers.length - 1)]
      calls.count += 1
      const value = await handler()
      return { result: value, pythonVersion: '3.13.0', durationMs: 5 }
    },
  }
}

/** One `module.py` + `module.json` on disk, so the code hash reads bytes instead of the manifest object. */
async function moduleFixture(root, source = 'def analyze(request, context):\n    return {}\n') {
  const dir = join(root, 'module-fixture')
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'module.py'), source, 'utf8')
  await writeFile(join(dir, 'module.json'), JSON.stringify({ id: 'hello', version: '1.0.0' }), 'utf8')
  const manifest = analysisModuleById('hello').manifest
  return { manifest, dir, entrypoint: 'module.py' }
}

// ── binding rules (`bindCalculations`) ─────────────────────────────────────────────────────────

function bindingContext(runs, results, requests = {}) {
  return {
    analysis_id: 'analysis_bind0001',
    runs,
    async readResult(record) { return results[record.module_run_id] },
    async readRequest(record) { return requests[record.module_run_id] },
  }
}

const RUN_REF = 'analysis_run:analysis_bind0001/module_run_run00001'

const runRecord = (patch = {}) => ({
  module_run_id: 'module_run_run00001',
  analysis_id: 'analysis_bind0001',
  snapshot_id: 'analysis_bind0001',
  module_id: 'returns_risk',
  module_version: '1.0.0',
  module_code_hash: 'a'.repeat(64),
  worker_protocol_version: 2,
  runtime: { python: '3.13.0' },
  params_digest: 'b'.repeat(64),
  run_fingerprint: 'c'.repeat(64),
  status: 'completed',
  ...patch,
})

const calc = (patch = {}) => ({
  calculation_id: 'calc_mdd',
  analysis_run_ref: RUN_REF,
  metric_key: 'max_drawdown',
  unit: 'ratio',
  ...patch,
})

const METHODS = [{ module_id: 'returns_risk', module_version: '1.0.0' }]

test('编造不存在的 run / 指标 / 版本都被具名拒绝', async () => {
  const runs = [runRecord({ status: 'completed' })]
  const results = { module_run_run00001: { ...validResult(), metrics: { max_drawdown: -0.0825 } } }

  const missingRun = await bindCalculations([calc({ analysis_run_ref: 'analysis_run:analysis_bind0001/module_run_missing0' })], bindingContext(runs, results), METHODS)
  assert.equal(missingRun.issues[0].code, 'analysis_run_not_found')

  const otherSnapshot = await bindCalculations([calc({ analysis_run_ref: 'analysis_run:analysis_elsewhere1/module_run_run00001' })], bindingContext(runs, results), METHODS)
  assert.equal(otherSnapshot.issues[0].code, 'analysis_run_binding_mismatch', '别的快照的 run 不能引用')

  const missingMetric = await bindCalculations([calc({ metric_key: 'sharpe_ratio' })], bindingContext(runs, results), METHODS)
  assert.equal(missingMetric.issues[0].code, 'analysis_metric_undefined')

  const nonNumeric = await bindCalculations([calc()], bindingContext(runs, {
    module_run_run00001: { ...validResult(), metrics: { max_drawdown: 'n/a' } },
  }), METHODS)
  assert.equal(nonNumeric.issues[0].code, 'analysis_metric_binding_invalid')

  const wrongVersion = await bindCalculations([calc()], bindingContext(runs, results), [
    { module_id: 'returns_risk', module_version: '1.1.0' },
  ])
  assert.equal(wrongVersion.issues[0].code, 'analysis_method_version_mismatch')

  const noMethod = await bindCalculations([calc()], bindingContext(runs, results), [])
  assert.equal(noMethod.issues[0].code, 'analysis_run_binding_mismatch', 'methods_used 没列该模块等于不可审计')

  const failedRun = await bindCalculations([calc()], bindingContext([runRecord({ status: 'timed_out' })], results), METHODS)
  assert.equal(failedRun.issues[0].code, 'analysis_run_binding_mismatch', '失败的 run 不能作为计算来源')

  const missingResult = await bindCalculations([calc()], bindingContext(runs, {}), METHODS)
  assert.equal(missingResult.issues[0].code, 'analysis_run_binding_mismatch')
})

test('宿主推导权威值：值/模块/参数摘要/期间都来自 run，重复 id 与假 methods_used 被拒', async () => {
  const runs = [runRecord()]
  const results = { module_run_run00001: { ...validResult(), metrics: { max_drawdown: -0.0825 } } }
  const requests = {
    module_run_run00001: {
      params: { period: '2025-02' },
      inputs: { datasets: [{ dataset_id: 'ds_px' }], profiles: [] },
    },
  }
  const binding = await bindCalculations([calc()], bindingContext(runs, results, requests), METHODS)
  assert.deepEqual(binding.issues, [])
  const [calculation] = binding.calculations
  assert.equal(calculation.value, -0.0825, '权威值必须取自 result.metrics')
  assert.equal(calculation.module_id, 'returns_risk')
  assert.equal(calculation.module_version, '1.0.0')
  assert.equal(calculation.metric, 'max_drawdown')
  assert.equal(calculation.metric_key, 'max_drawdown')
  assert.equal(calculation.methodology_version, 'returns_risk@1.0.0')
  assert.equal(calculation.params_digest, 'b'.repeat(64))
  assert.equal(calculation.period, '2025-02', '期间缺省从 run 的参数摘要补齐')
  assert.deepEqual(calculation.input_refs, ['ds_px'])

  const mismatchedPeriod = await bindCalculations([calc({ period: '2024-01/2024-12' })], bindingContext(runs, results, requests), METHODS)
  assert.equal(mismatchedPeriod.issues[0].code, 'analysis_metric_binding_invalid')

  const duplicate = await bindCalculations([calc(), calc({ metric_key: 'total_return' })], bindingContext(runs, results, requests), METHODS)
  assert.equal(duplicate.issues[0].code, 'analysis_metric_binding_invalid')

  const fabricatedMethod = await bindCalculations([], bindingContext(runs, results, requests), [
    { module_id: 'simple_backtest', module_version: '2.0.0' },
  ])
  assert.equal(fabricatedMethod.issues[0].code, 'analysis_method_version_mismatch', '没有 run 的方法不能写进 methods_used')
})

test('methods_used.module_run_ids：raw id 与完整 analysis_run_ref 都接受，不存在/别家快照/版本不符仍拒', async () => {
  const runs = [runRecord()]
  const results = { module_run_run00001: { ...validResult(), metrics: { max_drawdown: -0.0825 } } }
  const requests = {
    module_run_run00001: { params: {}, inputs: { datasets: [], profiles: [] } },
  }
  for (const runId of ['module_run_run00001', 'analysis_run:analysis_bind0001/module_run_run00001']) {
    const binding = await bindCalculations([calc()], bindingContext(runs, results, requests), [
      { module_id: 'returns_risk', module_version: '1.0.0', module_run_ids: [runId] },
    ])
    assert.deepEqual(binding.issues, [], `module_run_ids=${runId} 应被接受`)
  }

  for (const runId of ['module_run_missing0001', 'analysis_run:analysis_elsewhere1/module_run_run00001']) {
    const missing = await bindCalculations([calc()], bindingContext(runs, results, requests), [
      { module_id: 'returns_risk', module_version: '1.0.0', module_run_ids: [runId] },
    ])
    assert.equal(missing.issues[0].code, 'analysis_run_not_found', `${runId} 不能解析到本快照的 run`)
  }

  const wrongVersion = await bindCalculations([], bindingContext(runs, results, requests), [
    { module_id: 'returns_risk', module_version: '9.9.9', module_run_ids: ['analysis_run:analysis_bind0001/module_run_run00001'] },
  ])
  assert.equal(wrongVersion.issues[0].code, 'analysis_method_version_mismatch')
})

// ── lifecycle index ────────────────────────────────────────────────────────────────────────────

test('运行成功：run.json 一行终态，回执带 module_code_hash / methodology / output_refs', async () => {
  resetAnalysisRuntimeState()
  const { root, store } = await workspace()
  const snapshot = await makeSnapshot(store)
  const module = await moduleFixture(root)
  const runtime = stubRuntime([() => validResult()])
  const outcome = await runModuleOnSnapshot({ writer: store, runtime, session: SESSION, snapshot, module, params: {} })

  assert.equal(outcome.status, 'completed')
  assert.match(outcome.analysis_run_ref, /^analysis_run:analysis_[a-z0-9]+\/module_run_/u)
  assert.match(outcome.module_code_hash, /^[a-f0-9]{64}$/u)
  assert.deepEqual([...outcome.methodology].length, 3)
  assert.deepEqual([...outcome.output_refs], [`analysis_output:${snapshot.analysis_id}/${outcome.analysis_run_ref.split('/').at(-1)}/returns`])

  const index = await readRunIndex(store, SESSION, snapshot.analysis_id)
  assert.equal(index.runs.length, 1)
  assert.equal(index.input_fingerprint, snapshot.input_fingerprint, '索引记录这次运行对应的快照输入指纹')
  const [record] = index.runs
  assert.equal(record.status, 'completed')
  assert.equal(record.worker_protocol_version, 2)
  assert.equal(record.module_code_hash, outcome.module_code_hash)
  assert.match(record.run_fingerprint, /^[a-f0-9]{64}$/u)
  assert.equal(record.result_ref, `modules/${record.module_run_id}/result.json`)
  assert.equal(record.output_refs.length, 1)
  assert.equal(record.finished_at >= record.started_at, true)
  assert.ok(record.queue_ms >= 0)
})

test('失败 / 超时 / 取消 / 非法输出都在索引留下终态，错误带 run ref', async () => {
  const { root, store } = await workspace()
  const module = await moduleFixture(root)

  const cases = [
    {
      label: 'timeout',
      runtime: stubRuntime([() => { throw Object.assign(new Error('分析模块超时（30000ms）。'), { code: 'timeout' }) }]),
      expectedCode: 'analysis_timeout',
      expectedStatus: 'timed_out',
    },
    {
      label: 'invalid output',
      runtime: stubRuntime([() => ({ status: 'completed' })]),
      expectedCode: 'analysis_output_invalid',
      expectedStatus: 'failed',
    },
    {
      label: 'module failure',
      runtime: stubRuntime([() => { throw Object.assign(new Error('bad input'), { code: 'script-failed', analysisCode: 'analysis_input_invalid' }) }]),
      expectedCode: 'analysis_input_invalid',
      expectedStatus: 'failed',
    },
  ]
  for (const item of cases) {
    resetAnalysisRuntimeState()
    const snapshot = await makeSnapshot(store)
    await assert.rejects(
      () => runModuleOnSnapshot({ writer: store, runtime: item.runtime, session: SESSION, snapshot, module, params: {} }),
      (error) => error instanceof AnalysisError
        && error.code === item.expectedCode
        && /run analysis_run:/u.test(error.message),
      `${item.label} 的错误必须点名 run ref`,
    )
    const [record] = (await readRunIndex(store, SESSION, snapshot.analysis_id)).runs
    assert.equal(record.status, item.expectedStatus, `${item.label} 必须写终态`)
    assert.equal(record.error.code, item.expectedCode)
    assert.equal(typeof record.error.message, 'string')
    assert.ok(record.error.message.length > 0)
  }

  resetAnalysisRuntimeState()
  const abortedSnapshot = await makeSnapshot(store)
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(
    () => runModuleOnSnapshot({
      writer: store,
      runtime: stubRuntime([() => validResult()]),
      session: SESSION,
      snapshot: abortedSnapshot,
      module,
      params: {},
      signal: controller.signal,
    }),
    (error) => error instanceof AnalysisError && error.code === 'analysis_cancelled' && /run analysis_run:/u.test(error.message),
  )
  const [cancelled] = (await readRunIndex(store, SESSION, abortedSnapshot.analysis_id)).runs
  assert.equal(cancelled.status, 'cancelled', '调用前已取消也必须入账')
})

test('改模块代码：指纹变化、旧结果不复用（版本号不变也生效）', async () => {
  resetAnalysisModuleCache()
  resetAnalysisRuntimeState()
  const { root, store } = await workspace()
  const snapshot = await makeSnapshot(store)
  const module = await moduleFixture(root)
  const runtime = stubRuntime([() => validResult()])

  const first = await runModuleOnSnapshot({ writer: store, runtime, session: SESSION, snapshot, module, params: {} })
  assert.equal(first.reused, false)

  const second = await runModuleOnSnapshot({ writer: store, runtime, session: SESSION, snapshot, module, params: {} })
  assert.equal(second.reused, true, '代码没变时同参数复用')

  await writeFile(join(module.dir, 'module.py'), 'def analyze(request, context):\n    return {"changed": True}\n', 'utf8')
  resetAnalysisModuleCache()
  const third = await runModuleOnSnapshot({ writer: store, runtime, session: SESSION, snapshot, module, params: {} })
  assert.equal(third.reused, false, '模块代码变了必须重跑，哪怕版本号没动')
  assert.notEqual(third.module_code_hash, first.module_code_hash)

  const index = await readRunIndex(store, SESSION, snapshot.analysis_id)
  const executed = index.runs.filter((record) => record.reused_from === undefined || record.reused_from === null)
  assert.equal(executed.length, 2, '两次执行 + 一条复用记录')
  assert.notEqual(executed[0].run_fingerprint, executed[1].run_fingerprint)
})

test('复用记录：blocked 默认不复用，manifest 允许后才复用；结果不复制只记指针', async () => {
  resetAnalysisModuleCache()
  resetAnalysisRuntimeState()
  const { root, store } = await workspace()
  const snapshot = await makeSnapshot(store)
  const module = await moduleFixture(root)
  const runtime = stubRuntime([() => validResult({ status: 'blocked', metrics: {} })])

  const first = await runModuleOnSnapshot({ writer: store, runtime, session: SESSION, snapshot, module, params: {} })
  assert.equal(first.status, 'blocked')
  const second = await runModuleOnSnapshot({ writer: store, runtime, session: SESSION, snapshot, module, params: {} })
  assert.equal(second.reused, false, 'blocked 默认不复用')

  const permissive = { ...module, manifest: { ...module.manifest, reuse: { allow_partial: false, allow_blocked: true } } }
  const third = await runModuleOnSnapshot({ writer: store, runtime, session: SESSION, snapshot, module: permissive, params: {} })
  assert.equal(third.reused, true, 'manifest 声明允许后 blocked 可复用')
  const index = await readRunIndex(store, SESSION, snapshot.analysis_id)
  assert.equal(index.runs.length, 3)
  const reuseRow = index.runs[2]
  assert.equal(reuseRow.reused_from, index.runs[1].module_run_id)
  assert.equal(reuseRow.result_ref, index.runs[1].result_ref)
})

test('排队上限：两个槽位被占满时第三个调用超时，且入账为 timed_out', async () => {
  resetAnalysisRuntimeState()
  const { root, store } = await workspace()
  const module = await moduleFixture(root)
  const releases = []
  const blockingRuntime = {
    async analysisRuntimeIdentity() { return { python_version: '3.13.0', packs: { base: '1.0.0' } } },
    async runAnalysisModule() {
      await new Promise((resolve) => releases.push(resolve))
      return { result: validResult(), pythonVersion: '3.13.0', durationMs: 1 }
    },
  }
  const snapshots = [await makeSnapshot(store), await makeSnapshot(store), await makeSnapshot(store)]
  const running = snapshots.slice(0, 2).map((snapshot) => runModuleOnSnapshot({
    writer: store, runtime: blockingRuntime, session: SESSION, snapshot, module, params: {},
  }))
  // Wait for the two slots to actually be held instead of assuming 50ms is enough on a busy runner;
  // a fixed sleep made this case flaky on Windows CI while the assertion itself stayed correct.
  const deadline = Date.now() + 5_000
  while (releases.length < 2 && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  assert.equal(releases.length, 2, '两个进程槽位都应被占住')

  const startedAt = Date.now()
  await assert.rejects(
    () => runModuleOnSnapshot({
      writer: store,
      runtime: blockingRuntime,
      session: SESSION,
      snapshot: snapshots[2],
      module,
      params: {},
      queueWaitMs: 40,
    }),
    (error) => error instanceof AnalysisError && error.code === 'analysis_queue_timeout' && /run analysis_run:/u.test(error.message),
  )
  assert.ok(Date.now() - startedAt < 5_000, '不是真的等 120 秒')
  const [queued] = (await readRunIndex(store, SESSION, snapshots[2].analysis_id)).runs
  assert.equal(queued.status, 'timed_out')
  assert.equal(queued.error.code, 'analysis_queue_timeout')

  for (const release of releases) release()
  await Promise.allSettled(running)
})

// ── limits that may only tighten ──────────────────────────────────────────────────────────────

test('manifest 只许收紧：放宽 limits、非法 required_fields 启动即失败', () => {
  const base = analysisModuleById('hello').manifest
  assert.throws(
    () => normalizeManifest({ ...base, limits: { ...base.limits, timeout_ms: MODULE_DEFAULT_LIMITS.timeout_ms + 1 } }, 'hello'),
    /limits\.timeout_ms=.*放宽了默认上限/u,
  )
  assert.throws(
    () => normalizeManifest({ ...base, limits: { ...base.limits, unknown_limit: 1 } }, 'hello'),
    /未知 limits\.unknown_limit/u,
  )
  assert.throws(
    () => normalizeManifest({ ...base, required_fields: ['rows'] }, 'hello'),
    /required_fields/u,
  )
  const tightened = normalizeManifest({ ...base, limits: { ...base.limits, timeout_ms: 5_000 } }, 'hello')
  assert.equal(tightened.limits.timeout_ms, 5_000)
})

test('required_fields 参与运行前检查：模块要求的输入缺失时拒绝', async () => {
  resetAnalysisRuntimeState()
  const { root, store } = await workspace()
  const snapshot = await makeSnapshot(store)
  const module = await moduleFixture(root)
  const demanding = { ...module, manifest: { ...module.manifest, required_fields: ['inputs.profiles'] } }
  await assert.rejects(
    () => runModuleOnSnapshot({
      writer: store,
      runtime: stubRuntime([() => validResult()]),
      session: SESSION,
      snapshot,
      module: demanding,
      params: {},
    }),
    (error) => error instanceof AnalysisError && error.code === 'analysis_input_invalid' && /inputs\.profiles/u.test(error.message),
  )
})

test('快照目录里的 run.json 用 schema_version 2 标记 V2 索引', async () => {
  resetAnalysisRuntimeState()
  const { root, store } = await workspace()
  const snapshot = await makeSnapshot(store)
  const module = await moduleFixture(root)
  await runModuleOnSnapshot({ writer: store, runtime: stubRuntime([() => validResult()]), session: SESSION, snapshot, module, params: {} })
  const raw = JSON.parse(await readFile(join(root, analysisDir(snapshot.analysis_id), 'run.json'), 'utf8'))
  assert.equal(raw.schema_version, 2)
  assert.equal(raw.runs[0].snapshot_id, snapshot.analysis_id)
  assert.equal(parseSnapshotRef(`analysis:${snapshot.analysis_id}`), snapshot.analysis_id)
  // run 目录布局：request.json 与 result.json 都在 modules/<id>/ 下
  assert.match(raw.runs[0].result_ref, new RegExp(`^modules/${raw.runs[0].module_run_id}/result\\.json$`, 'u'))
})

// ── tool level: submit_analysis rejects fabricated bindings, accepts host-derived values ──────

function toolHarness(root) {
  const definitions = new Map()
  const ctx = {
    get(name) {
      if (name === 'tools') return { register(definition) { definitions.set(definition.name, definition); return () => {} } }
      if (name === 'agentPresets') return { composedPreset: () => ROLE_PRESET_IDS.analyst }
      return undefined
    },
    effect(callback) { const dispose = callback(); return () => { if (typeof dispose === 'function') dispose() } },
    logger: { info() {}, warn() {}, error() {}, debug() {} },
  }
  const store = diskStore(root)
  registerAnalysisTools({ ctx, store })
  const exec = { agent: { session: { id: SESSION.id, header: { cwd: '/workspace' } } }, signal: new AbortController().signal }
  return { store, execute: (name, args) => definitions.get(name).execute(args, exec) }
}

const RUN_ID = 'module_run_tool00001'
const TOOL_RUN_REF = `analysis_run:ANALYSIS_ID/${RUN_ID}`

function toolArtifact(analysisId, patch = {}) {
  return {
    analysis_id: analysisId,
    task_id: 'task_run_binding',
    snapshot_id: analysisId,
    status: 'completed',
    evidence_level: 'limited',
    headline: '区间最大回撤 -8.25%',
    thesis: '一个月样本的回撤与收益由回撤模块跑出，只作观察。',
    support_claims: [],
    counter_claims: [],
    alternative_explanations: [],
    contradictions: [],
    calculations: [{ calculation_id: 'calc_mdd', analysis_run_ref: TOOL_RUN_REF.replace('ANALYSIS_ID', analysisId), metric_key: 'max_drawdown', unit: 'ratio' }],
    scenarios: [],
    invalidation_conditions: ['若 calc_mdd 与 run 的 result.json 不符则结论失效'],
    unresolved_gaps: [],
    limitations: ['样本只覆盖一个月'],
    methods_used: [{ module_id: 'returns_risk', module_version: '1.0.0' }],
    peer_exchanges: [],
    ...patch,
  }
}

test('submit_analysis：编造的 run 指标被拒，真实绑定写入宿主推导值', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cg-run-submit-'))
  const { store, execute } = toolHarness(root)
  const snapshot = await execute('create_analysis_snapshot', {
    ...SNAPSHOT_INPUT,
    dataset_refs: [{ dataset_id: 'ds_px' }],
  })
  const analysisId = snapshot.analysis_id

  const record = {
    ...runRecord({
      module_run_id: RUN_ID,
      analysis_id: analysisId,
      snapshot_id: analysisId,
      module_id: 'returns_risk',
      module_version: '1.0.0',
      status: 'completed',
      result_ref: `modules/${RUN_ID}/result.json`,
      output_refs: [],
    }),
    queued_at: 1,
    started_at: 2,
    finished_at: 3,
    queue_ms: 1,
    exec_ms: 1,
  }
  await store.writeWorkspaceFiles({
    session: SESSION,
    dir: analysisDir(analysisId),
    files: [{ name: 'run.json', content: JSON.stringify({ schema_version: 2, analysis_id: analysisId, input_fingerprint: snapshot.input_fingerprint, runs: [record] }) }],
    overwrite: true,
  })
  await store.writeWorkspaceFiles({
    session: SESSION,
    dir: `${analysisDir(analysisId)}/modules/${RUN_ID}`,
    files: [{
      name: 'request.json',
      content: JSON.stringify({ params: {}, inputs: { datasets: [{ dataset_id: 'ds_px' }], profiles: [], evidence: [] } }),
    }, {
      name: 'result.json',
      content: JSON.stringify({ ok: true, result: { ...validResult(), metrics: { max_drawdown: -0.0825 } } }),
    }],
    overwrite: true,
  })

  const accepted = await execute('submit_analysis', toolArtifact(analysisId))
  assert.equal(accepted.status, 'accepted')
  assert.equal(accepted.validation.status, 'pass', 'run 绑定的计算不需要再锚一次；completed 不被无谓降级')
  const persisted = JSON.parse(await readFile(join(root, analysisDir(analysisId), 'artifact.json'), 'utf8'))
  assert.equal(persisted.calculations[0].value, -0.0825, '落盘的值来自 result.json')
  assert.equal(persisted.calculations[0].module_id, 'returns_risk')
  assert.equal(persisted.calculations[0].methodology_version, 'returns_risk@1.0.0')
  assert.deepEqual(persisted.calculations[0].input_refs, ['ds_px'])

  await assert.rejects(
    () => execute('submit_analysis', toolArtifact(analysisId, {
      calculations: [{ calculation_id: 'calc_x', analysis_run_ref: TOOL_RUN_REF.replace('ANALYSIS_ID', analysisId), metric_key: 'sharpe_ratio', unit: 'ratio' }],
    })),
    (error) => error.code === 'analysis_metric_undefined' && /sharpe_ratio/u.test(error.message),
    '模型编造一个 run 里没有的指标必须被拒',
  )
  await assert.rejects(
    () => execute('submit_analysis', toolArtifact(analysisId, {
      calculations: [{ calculation_id: 'calc_x', analysis_run_ref: `analysis_run:${analysisId}/module_run_missing0`, metric_key: 'max_drawdown', unit: 'ratio' }],
    })),
    (error) => error.code === 'analysis_run_not_found',
    '编造不存在的 run 必须被拒',
  )
  await assert.rejects(
    () => execute('submit_analysis', toolArtifact(analysisId, {
      methods_used: [{ module_id: 'returns_risk', module_version: '9.9.9' }],
    })),
    (error) => error.code === 'analysis_method_version_mismatch',
  )
})

test('run_analysis：params 不是对象时在归一化之前拒绝', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cg-run-params-'))
  const { execute } = toolHarness(root)
  const snapshot = await execute('create_analysis_snapshot', { ...SNAPSHOT_INPUT, dataset_refs: [{ dataset_id: 'ds_px' }] })
  await assert.rejects(
    () => execute('run_analysis', {
      analysis_snapshot_ref: snapshot.analysis_snapshot_ref,
      module_id: 'returns_risk',
      params: ['not', 'an', 'object'],
    }),
    (error) => error.code === 'analysis_input_invalid' && /params 必须是 JSON 对象/u.test(error.message),
  )
})
