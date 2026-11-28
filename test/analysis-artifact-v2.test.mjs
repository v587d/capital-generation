/**
 * M4: Artifact V2 — immutable revisions, versioned refs, the submit credential, V1 display mapping
 * and the G3/G4 hard gates.
 *
 * No private interpreter is needed: the run index and `result.json` are seeded directly, so the
 * assertions are about persistence and validation, not about module arithmetic.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'

import { artifactHashOf, buildArtifactRecord, claimTypeForDisplay, diffArtifacts, loadArtifact } from '../lib/analysis/artifact.js'
import { ARTIFACT_CREDENTIAL_SCHEMA, ARTIFACT_V2_SCHEMA, EVENT_STUDY_FACTS_SCHEMA, SIMULATION_FACTS_SCHEMA, SUBMIT_ANALYSIS_OUTPUT } from '../lib/analysis/schemas.js'
import { createSnapshot } from '../lib/analysis/snapshot.js'
import { analysisDir, artifactLatestPath, artifactRef, artifactRevisionPath, parseArtifactRefParts } from '../lib/analysis/storage.js'
import { registerAnalysisTools } from '../lib/analysis/tools.js'
import { validateAgainstSchema } from '../lib/analysis/validation.js'
import { ROLE_PRESET_IDS } from '../lib/preset-ids.js'
import { DatasetStoreError } from '../lib/data-collector/store.js'

const SESSION = { id: 'session-artifact-v2', header: { cwd: '/workspace' } }

const ROWS = Array.from({ length: 40 }, (_item, index) => ({
  trade_date: `2025-02-${String((index % 28) + 1).padStart(2, '0')}`,
  close: 20 + index / 10,
}))

const SNAPSHOT_INPUT = {
  task_id: 'task_artifact_v2',
  question: '产物能否按 revision 回放',
  purpose: 'research',
  depth: 'standard',
  as_of: '2026-11-28',
  dataset_refs: [{ dataset_id: 'ds_px' }],
  profile_refs: [],
  evidence: [],
}

/** Real files with createIfAbsent semantics, so revision conflicts are genuine EEXISTs. */
function diskStore(root) {
  const absolute = (rel) => join(root, rel)
  return {
    async writeWorkspaceFiles({ dir, files, overwrite }) {
      const written = []
      for (const file of files) {
        const path = absolute(`${dir}/${file.name}`)
        await mkdir(dirname(path), { recursive: true })
        try {
          await writeFile(path, file.content, { encoding: 'utf8', flag: overwrite === true ? 'w' : 'wx' })
        } catch (error) {
          if (error?.code === 'EEXIST') {
            // Same code the real store maps FS_NOT_OBSERVED to; the analysis layer owns meaning.
            throw new DatasetStoreError('workspace_conflict', `writing ${dir}/${file.name} failed: the target already exists`)
          }
          throw error
        }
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

const RUN1 = 'module_run_artifact01'
const RUN2 = 'module_run_artifact02'
const RUN3 = 'module_run_artifact03'
const RUN4 = 'module_run_artifact04'

const runRecord = (moduleRunId, patch = {}) => ({
  module_run_id: moduleRunId,
  analysis_id: 'ANALYSIS_ID',
  snapshot_id: 'ANALYSIS_ID',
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

const resultBody = (metrics, simulation, eventStudy) => ({
  ok: true,
  result: {
    status: 'completed',
    summary: '区间回撤与收益',
    metrics,
    claims: [],
    assumptions: ['价格用收盘价，未复权'],
    methodology_log: ['读取日线价格序列', '计算累计收益与最大回撤'],
    sensitivity: {},
    limitations: ['样本只覆盖一个月'],
    data_gaps: [],
    outputs: [],
    ...(simulation === undefined ? {} : { simulation }),
    ...(eventStudy === undefined ? {} : { event_study: eventStudy }),
  },
})

/** Simulation facts a module would return (shape: plan §5.7 / SIMULATION_FACTS_SCHEMA). */
const PASS_SIMULATION = {
  grade: 'constrained_simulation',
  cost_basis: 'net',
  out_of_sample: false,
  restated_history: false,
  constraints: { execution_price: 'close', t_plus_one: true },
  fee_rules: [],
  audit: { status: 'PASS', reasons: [], evidence: [], uncovered_risks: ['容量与冲击成本未建模'] },
}
const BLOCKED_SIMULATION = {
  grade: 'insufficient_data',
  cost_basis: 'gross',
  out_of_sample: false,
  restated_history: false,
  constraints: {},
  fee_rules: [],
  audit: { status: 'FAIL', reasons: ['样本不足'], evidence: [], uncovered_risks: ['没有可模拟的成交'] },
}

async function seedRuns(store, analysisId, entries) {
  const records = entries.map(([moduleRunId, , patch]) => ({
    ...runRecord(moduleRunId, patch),
    analysis_id: analysisId,
    snapshot_id: analysisId,
  }))
  await store.writeWorkspaceFiles({
    session: SESSION,
    dir: analysisDir(analysisId),
    files: [{
      name: 'run.json',
      content: JSON.stringify({ schema_version: 2, analysis_id: analysisId, input_fingerprint: 'f'.repeat(64), runs: records }),
    }],
    overwrite: true,
  })
  for (const [moduleRunId, metrics, , simulation, eventStudy] of entries) {
    await store.writeWorkspaceFiles({
      session: SESSION,
      dir: `${analysisDir(analysisId)}/modules/${moduleRunId}`,
      files: [
        { name: 'request.json', content: JSON.stringify({ params: {}, inputs: { datasets: [{ dataset_id: 'ds_px' }], profiles: [], evidence: [] } }) },
        { name: 'result.json', content: JSON.stringify(resultBody(metrics, simulation, eventStudy)) },
      ],
      overwrite: true,
    })
  }
}

const DEFAULT_METRICS = { max_drawdown: -0.0825, total_return: 0.124 }
const BACKTEST_METRICS = { sharpe_ratio: 1.25, max_drawdown: -0.15 }

function artifactFor(analysisId, patch = {}) {
  return {
    analysis_id: analysisId,
    task_id: SNAPSHOT_INPUT.task_id,
    snapshot_id: analysisId,
    status: 'completed',
    evidence_level: 'limited',
    headline: '回撤可控',
    thesis: '一个月样本的回撤由模块跑出，只作观察。',
    support_claims: [],
    counter_claims: [],
    alternative_explanations: [],
    contradictions: [],
    calculations: [{
      calculation_id: 'calc_mdd',
      analysis_run_ref: `analysis_run:${analysisId}/${RUN1}`,
      metric_key: 'max_drawdown',
      unit: 'ratio',
    }],
    scenarios: [],
    invalidation_conditions: ['若 calc_mdd 的回撤继续扩大则判断失效'],
    unresolved_gaps: [],
    limitations: ['只有一个月样本'],
    methods_used: [{ module_id: 'returns_risk', module_version: '1.0.0' }],
    peer_exchanges: [],
    ...patch,
  }
}

const backtestArtifact = (analysisId, patch = {}) => artifactFor(analysisId, {
  calculations: [{
    calculation_id: 'calc_bt',
    analysis_run_ref: `analysis_run:${analysisId}/${RUN3}`,
    metric_key: 'max_drawdown',
    unit: 'ratio',
  }],
  methods_used: [{ module_id: 'simple_backtest', module_version: '2.0.0' }],
  invalidation_conditions: ['若 calc_bt 的回撤继续扩大则判断失效'],
  simulation_run_ref: `analysis_run:${analysisId}/${RUN3}`,
  ...patch,
})

function claimFor(patch = {}) {
  return {
    claim_id: 'claim_1',
    type: 'inference',
    statement: '回撤来自价格序列，区间内没有触发失效条件',
    evidence_refs: [],
    number_anchors: [],
    confidence: 'medium',
    confidence_basis: '由回撤模块直接计算',
    ...patch,
  }
}

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'cg-artifact-v2-'))
  const { store, execute } = toolHarness(root)
  const snapshot = await execute('create_analysis_snapshot', SNAPSHOT_INPUT)
  const analysisId = snapshot.analysis_id
  await seedRuns(store, analysisId, [[RUN1, DEFAULT_METRICS]])
  return { root, store, execute, analysisId }
}

const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'))

// ── revision append ────────────────────────────────────────────────────────────────────────────

test('revision 追加：第二次提交写 rev-0002、v1 不被覆盖，ref/hash/supersedes 可复核', async () => {
  const { root, store, execute, analysisId } = await setup()

  const first = await execute('submit_analysis', artifactFor(analysisId))
  assert.equal(first.status, 'accepted')
  assert.equal(first.analysis_ref, `analysis_artifact:${analysisId}@1`)
  assert.deepEqual(first.credential, {
    artifact_ref: `analysis_artifact:${analysisId}@1`,
    artifact_hash: first.credential.artifact_hash,
    revision: 1,
    status: 'completed',
    validation_status: 'pass',
    methods: ['returns_risk@1.0.0'],
    data_cutoff: null,
    temporal_mode: 'ex_post',
    gaps: 0,
    limitations: 1,
    simulation_grade: null,
    event_sample_size: null,
  })
  assert.match(first.credential.artifact_hash, /^[a-f0-9]{64}$/u, 'artifact_hash 与其它摘要同为裸 hex')
  // The receipt itself must satisfy the declared output schema (§9.6: no undeclared/undefined fields).
  assert.deepEqual(validateAgainstSchema(first, SUBMIT_ANALYSIS_OUTPUT), [])
  assert.deepEqual(validateAgainstSchema(first.credential, ARTIFACT_CREDENTIAL_SCHEMA), [])

  const rev1Path = join(root, artifactRevisionPath(analysisId, 1))
  const rev1Text = await readFile(rev1Path, 'utf8')
  const rev1 = JSON.parse(rev1Text)
  assert.deepEqual(validateAgainstSchema(rev1, ARTIFACT_V2_SCHEMA), [])
  assert.equal(rev1.schema_version, 2)
  assert.equal(rev1.revision, 1)
  assert.equal(rev1.supersedes, undefined, '第一版没有 supersedes')
  assert.deepEqual(rev1.changes, [], '第一版没有可比的上一版')
  assert.equal(rev1.artifact_hash, artifactHashOf(rev1), 'hash 覆盖文件内容（除 artifact_hash 自身）')
  assert.equal(rev1.calculations[0].value, DEFAULT_METRICS.max_drawdown, '落盘值仍来自 run 的结果')
  assert.deepEqual(await readJson(join(root, artifactLatestPath(analysisId))), rev1, 'artifact.json 指向最新版')

  const second = await execute('submit_analysis', artifactFor(analysisId, {
    headline: '回撤仍可控，但样本更短',
    thesis: '一个月样本的回撤由模块跑出，只作观察，暂不外推。',
    status: 'partial',
  }))
  assert.equal(second.credential.revision, 2)
  assert.equal(second.credential.artifact_ref, `analysis_artifact:${analysisId}@2`)

  const rev2 = await readJson(join(root, artifactRevisionPath(analysisId, 2)))
  assert.equal(rev2.supersedes, `analysis_artifact:${analysisId}@1`)
  assert.ok(rev2.changes.some((change) => change.category === 'conclusion_change'), '改结论必须记 conclusion_change')
  assert.equal(await readFile(rev1Path, 'utf8'), rev1Text, 'v2 不得改写 v1（revision 文件不可变）')
  assert.equal((await readJson(join(root, artifactLatestPath(analysisId)))).revision, 2)

  const loaded = await loadArtifact(store, SESSION, analysisId)
  assert.equal(loaded.revision, 2)
  assert.equal(loaded.legacy, false)
  assert.equal(loaded.artifact_hash, rev2.artifact_hash)
  assert.equal(loaded.artifact.headline, '回撤仍可控，但样本更短')
})

test('ref：analysis_artifact:<id>@<rev> 能解析版本，非法 revision 一律拒绝', () => {
  assert.deepEqual(parseArtifactRefParts(artifactRef('analysis_abc123')), { analysisId: 'analysis_abc123' })
  assert.deepEqual(parseArtifactRefParts('analysis_artifact:analysis_abc123@7'), { analysisId: 'analysis_abc123', revision: 7 })
  for (const bad of ['analysis_artifact:analysis_abc123@0', 'analysis_artifact:analysis_abc123@x', 'analysis_artifact:analysis_abc123@1@2']) {
    assert.throws(() => parseArtifactRefParts(bad), (error) => error.code === 'analysis_snapshot_invalid')
  }
})

test('revision 冲突：写者占用 revision 时报 analysis_artifact_revision_conflict，不覆盖别人的文件', async () => {
  const { root, execute, analysisId } = await setup()
  await execute('submit_analysis', artifactFor(analysisId))

  // A concurrent writer landed rev-0002 but our artifact.json still points at rev-0001.
  const foreign = '{"foreign":"writer"}'
  await writeFile(join(root, artifactRevisionPath(analysisId, 2)), foreign, 'utf8')

  await assert.rejects(
    () => execute('submit_analysis', artifactFor(analysisId, { headline: '另一个写者的版本' })),
    (error) => error.code === 'analysis_artifact_revision_conflict',
  )
  assert.equal(await readFile(join(root, artifactRevisionPath(analysisId, 2)), 'utf8'), foreign, '冲突时不得覆盖已有 revision')
  assert.equal((await readJson(join(root, artifactLatestPath(analysisId)))).revision, 1, '最新指针保持原值')
})

// ── cross-version diff ────────────────────────────────────────────────────────────────────────

test('跨版本 diff：四个类别都由真实提交产生，并写进新 revision 的 changes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cg-artifact-diff-'))
  const { store, execute } = toolHarness(root)
  const snapshot = await execute('create_analysis_snapshot', SNAPSHOT_INPUT)
  const analysisId = snapshot.analysis_id
  await seedRuns(store, analysisId, [
    [RUN1, DEFAULT_METRICS],
    [RUN2, { max_drawdown: -0.101, total_return: 0.09 }],
    [RUN3, BACKTEST_METRICS, { module_id: 'simple_backtest', module_version: '2.0.0' }],
  ])

  await execute('submit_analysis', artifactFor(analysisId))
  const second = await execute('submit_analysis', artifactFor(analysisId, {
    headline: '回撤与夏普同时观察',
    calculations: [{
      calculation_id: 'calc_mdd',
      // Same calculation id, different run: the data behind the number changed.
      analysis_run_ref: `analysis_run:${analysisId}/${RUN2}`,
      metric_key: 'max_drawdown',
      unit: 'ratio',
      assumption_source: 'dataset',
    }, {
      calculation_id: 'calc_sharpe',
      analysis_run_ref: `analysis_run:${analysisId}/${RUN3}`,
      metric_key: 'sharpe_ratio',
      unit: 'ratio',
    }],
    methods_used: [
      { module_id: 'returns_risk', module_version: '1.0.0' },
      { module_id: 'simple_backtest', module_version: '2.0.0' },
    ],
    scenarios: [{ name: '压力情景', assumptions: ['回撤扩大到 20%'] }],
  }))
  assert.equal(second.credential.revision, 2)

  const rev2 = await readJson(join(root, artifactRevisionPath(analysisId, 2)))
  const categories = [...new Set(rev2.changes.map((change) => change.category))].sort()
  assert.deepEqual(categories, ['assumption_change', 'conclusion_change', 'data_update', 'method_change'])
  assert.ok(rev2.changes.some((change) => change.category === 'data_update' && /calc_mdd/u.test(change.detail)))
  assert.ok(rev2.changes.some((change) => change.category === 'method_change' && /calc_sharpe/u.test(change.detail)))

  // The pure function is the single implementation; a hand-built pair yields the same categories.
  const previous = (await loadArtifact(store, SESSION, analysisId)).artifact
  const changed = { ...previous, headline: '再改一次', support_claims: [claimFor()] }
  assert.deepEqual([...new Set(diffArtifacts(previous, changed).map((item) => item.category))], ['conclusion_change'])
})

// ── V1 read compatibility ─────────────────────────────────────────────────────────────────────

test('V1 产物可读：claim 旧词映射为 V2 显示词，且从 revision 1 重新起算', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cg-artifact-legacy-'))
  const { store, execute } = toolHarness(root)
  const snapshot = await execute('create_analysis_snapshot', SNAPSHOT_INPUT)
  const analysisId = snapshot.analysis_id
  await seedRuns(store, analysisId, [[RUN1, DEFAULT_METRICS]])

  const legacy = {
    analysis_id: analysisId,
    task_id: SNAPSHOT_INPUT.task_id,
    snapshot_id: analysisId,
    status: 'completed',
    evidence_level: 'limited',
    headline: '旧版产物',
    thesis: '旧会话写下的结论',
    support_claims: [{ ...claimFor(), type: 'observation' }],
    counter_claims: [{ ...claimFor({ claim_id: 'claim_2' }), type: 'hypothesis' }],
    alternative_explanations: [],
    contradictions: [],
    calculations: [],
    scenarios: [],
    invalidation_conditions: ['若 claim_1 不再成立则失效'],
    unresolved_gaps: [],
    limitations: ['旧版产物'],
    methods_used: [],
    peer_exchanges: [],
  }
  await store.writeWorkspaceFiles({
    session: SESSION,
    dir: analysisDir(analysisId),
    files: [{ name: 'artifact.json', content: JSON.stringify(legacy) }],
    overwrite: true,
  })

  assert.equal(claimTypeForDisplay('observation'), 'inference')
  assert.equal(claimTypeForDisplay('hypothesis'), 'assumption')
  const loaded = await loadArtifact(store, SESSION, analysisId)
  assert.equal(loaded.legacy, true)
  assert.equal(loaded.revision, 0, 'V1 不参与 V2 revision 编号')
  assert.equal(loaded.artifact_hash, undefined)
  assert.equal(loaded.artifact.support_claims[0].type, 'inference')
  assert.equal(loaded.artifact.counter_claims[0].type, 'assumption')

  // A V2 submit over a V1 latest starts its own series instead of pointing `supersedes` at V1.
  await execute('submit_analysis', artifactFor(analysisId))
  const rev1 = await readJson(join(root, artifactRevisionPath(analysisId, 1)))
  assert.equal(rev1.revision, 1)
  assert.equal(rev1.supersedes, undefined)
  assert.deepEqual(rev1.changes, [])
})

test('artifact_hash 被改写时报 analysis_input_hash_mismatch；缺失 hash 视为损坏', async () => {
  const root = await mkdtemp(join(tmpdir(), 'cg-artifact-tamper-'))
  const { store } = toolHarness(root)
  const analysisId = 'analysis_tamper0001'
  const record = buildArtifactRecord({
    analysisId,
    revision: 1,
    artifact: {
      analysis_id: analysisId,
      task_id: 'task_tamper',
      snapshot_id: analysisId,
      status: 'partial',
      evidence_level: 'limited',
      headline: '结论',
      thesis: '说明',
      support_claims: [claimFor()],
      counter_claims: [],
      alternative_explanations: [],
      contradictions: [],
      calculations: [],
      scenarios: [],
      invalidation_conditions: ['若 claim_1 失效则判断失效'],
      unresolved_gaps: [],
      limitations: ['样例'],
      methods_used: [],
      peer_exchanges: [],
      validation: { status: 'pass', issues: [] },
    },
    changes: [],
    createdAt: 1,
  })
  const write = (value) => store.writeWorkspaceFiles({
    session: SESSION,
    dir: analysisDir(analysisId),
    files: [{ name: 'artifact.json', content: JSON.stringify(value) }],
    overwrite: true,
  })

  await write(record)
  assert.equal((await loadArtifact(store, SESSION, analysisId)).revision, 1)

  await write({ ...record, headline: '被改过的结论' })
  await assert.rejects(
    () => loadArtifact(store, SESSION, analysisId),
    (error) => error.code === 'analysis_input_hash_mismatch',
  )

  const { artifact_hash: _hash, ...withoutHash } = record
  await write(withoutHash)
  await assert.rejects(() => loadArtifact(store, SESSION, analysisId), (error) => error.code === 'analysis_snapshot_corrupt')
})

// ── G3 / G4 gates and the completed conditions ───────────────────────────────────────────────

test('G3：run 不存在或指标不存在时 submit 具名拒绝，不落盘', async () => {
  const { root, execute, analysisId } = await setup()

  await assert.rejects(
    () => execute('submit_analysis', artifactFor(analysisId, {
      calculations: [{ calculation_id: 'calc_x', analysis_run_ref: `analysis_run:${analysisId}/module_run_missing0`, metric_key: 'max_drawdown', unit: 'ratio' }],
    })),
    (error) => error.code === 'analysis_run_not_found',
  )
  await assert.rejects(
    () => execute('submit_analysis', artifactFor(analysisId, {
      calculations: [{ calculation_id: 'calc_x', analysis_run_ref: `analysis_run:${analysisId}/${RUN1}`, metric_key: 'sharpe_ratio', unit: 'ratio' }],
    })),
    (error) => error.code === 'analysis_metric_undefined',
  )
  assert.equal(existsSync(join(root, artifactLatestPath(analysisId))), false, '被拒的提交不落盘')
})

test('G4：旧 claim 词与因果强度冲突硬拒，缺 falsifier 的因果判断硬拒', async () => {
  const { execute, analysisId } = await setup()

  // V1 wording is read-only vocabulary; a V2 submit may not reuse it.
  await assert.rejects(
    () => execute('submit_analysis', artifactFor(analysisId, { support_claims: [claimFor({ type: 'observation' })] })),
    (error) => error.code === 'analysis_validation_failed' && /type/u.test(error.message),
  )
  await assert.rejects(
    () => execute('submit_analysis', artifactFor(analysisId, {
      support_claims: [claimFor({ causal_strength: 'causal_with_assumptions' })],
    })),
    (error) => error.code === 'analysis_validation_failed' && /causal_falsifier_missing/u.test(error.message),
  )
  await assert.rejects(
    () => execute('submit_analysis', artifactFor(analysisId, {
      support_claims: [claimFor({ type: 'fact', causal_strength: 'associational' })],
    })),
    (error) => error.code === 'analysis_validation_failed' && /claim_type_conflict/u.test(error.message),
  )

  // With a falsifier the strongest level is allowed and lands.
  const accepted = await execute('submit_analysis', artifactFor(analysisId, {
    support_claims: [claimFor({ causal_strength: 'causal_with_assumptions', falsifier: '若下一区间回撤转正' })],
  }))
  assert.equal(accepted.validation.status, 'pass')
})

test('completed 条件：还有未解决缺口时降级 partial，凭据同步降级', async () => {
  const { execute, analysisId } = await setup()
  const accepted = await execute('submit_analysis', artifactFor(analysisId, {
    status: 'completed',
    unresolved_gaps: ['time_unavailable: 2025-02-14 缺 bar'],
  }))
  assert.equal(accepted.status, 'accepted')
  assert.equal(accepted.validation.status, 'warning')
  assert.ok(accepted.validation.issues.some((issue) => issue.code === 'completed_with_gaps'))
  assert.equal(accepted.credential.status, 'partial', '凭据反映落盘状态而不是模型声称的状态')
  assert.equal(accepted.credential.gaps, 1)
  assert.equal(accepted.credential.validation_status, 'warning')
})

// ── M5 G5: simulation credential and overclaim gate ─────────────────────────────────────────

async function setupWithSimulation() {
  const base = await setup()
  await seedRuns(base.store, base.analysisId, [
    [RUN1, DEFAULT_METRICS],
    [RUN3, BACKTEST_METRICS, { module_id: 'simple_backtest', module_version: '2.0.0' }, PASS_SIMULATION],
    [RUN4, BACKTEST_METRICS, { module_id: 'simple_backtest', module_version: '2.0.0' }, BLOCKED_SIMULATION],
  ])
  return base
}

test('M5 G5：simulation 从 run 复制进产物与凭据；没有引用 run 时降级 partial', async () => {
  const { root, execute, analysisId } = await setupWithSimulation()

  const accepted = await execute('submit_analysis', backtestArtifact(analysisId))
  assert.equal(accepted.status, 'accepted')
  assert.equal(accepted.validation.status, 'pass')
  assert.equal(accepted.credential.simulation_grade, 'constrained_simulation', '凭据的等级来自 run，不是模型填的')
  const persisted = await readJson(join(root, artifactLatestPath(analysisId)))
  assert.equal(persisted.simulation.grade, 'constrained_simulation')
  assert.equal(persisted.simulation.audit.status, 'PASS')
  assert.equal(persisted.simulation.analysis_run_ref, `analysis_run:${analysisId}/${RUN3}`)
  assert.deepEqual(validateAgainstSchema(persisted.simulation, SIMULATION_FACTS_SCHEMA), [])

  // Citing a backtest calculation without naming the simulation run is weaker: land, but partial.
  const without = await execute('submit_analysis', backtestArtifact(analysisId, { simulation_run_ref: undefined }))
  assert.equal(without.status, 'accepted')
  assert.equal(without.credential.status, 'partial')
  assert.equal(without.credential.simulation_grade, null)
  assert.ok(without.validation.issues.some((issue) => issue.code === 'simulation_missing'),
    '引用回测但缺 simulation_run_ref 必须记警告并降级')
})

test('M5 G5：引用的 run 没有 simulation 被拒；insufficient_data/FAIL 只降级不拒', async () => {
  const { execute, analysisId } = await setupWithSimulation()

  await assert.rejects(
    () => execute('submit_analysis', backtestArtifact(analysisId, { simulation_run_ref: `analysis_run:${analysisId}/${RUN1}` })),
    (error) => error.code === 'analysis_run_binding_mismatch' && /simulation/u.test(error.message),
    'returns_risk 的结果没有 simulation 块，不能给模拟结论提供等级',
  )

  const blocked = await execute('submit_analysis', backtestArtifact(analysisId, {
    calculations: [{
      calculation_id: 'calc_bt4',
      analysis_run_ref: `analysis_run:${analysisId}/${RUN4}`,
      metric_key: 'max_drawdown',
      unit: 'ratio',
    }],
    simulation_run_ref: `analysis_run:${analysisId}/${RUN4}`,
  }))
  assert.equal(blocked.status, 'accepted')
  assert.equal(blocked.credential.status, 'partial', 'insufficient_data 只降级，不拒绝（G5 是降级门）')
  assert.equal(blocked.credential.simulation_grade, 'insufficient_data')
  const codes = blocked.validation.issues.map((issue) => issue.code)
  assert.ok(codes.includes('simulation_insufficient_data'))
  assert.ok(codes.includes('simulation_audit_failed'))
})

test('M5 G5：过度表述硬拒，含否定的句子放行', async () => {
  const { execute, analysisId } = await setupWithSimulation()

  await assert.rejects(
    () => execute('submit_analysis', backtestArtifact(analysisId, { headline: '该策略已证明可执行' })),
    (error) => error.code === 'analysis_simulation_overclaim' && /已证明可执行/u.test(error.message),
  )
  await assert.rejects(
    () => execute('submit_analysis', backtestArtifact(analysisId, {
      thesis: '历史模拟保证收益，可直接照做。',
    })),
    (error) => error.code === 'analysis_simulation_overclaim' && /保证收益/u.test(error.message),
  )
  const allowed = await execute('submit_analysis', backtestArtifact(analysisId, {
    thesis: '这不是实盘验证，只是样本内回放，未覆盖风险见 simulation。',
  }))
  assert.equal(allowed.validation.status, 'pass', '否定句不是过度表述')
})

test('M5 G5：模拟等级/审计变化进新版 changes', async () => {
  const { root, execute, analysisId } = await setupWithSimulation()
  await execute('submit_analysis', backtestArtifact(analysisId))
  const second = await execute('submit_analysis', backtestArtifact(analysisId, {
    calculations: [{
      calculation_id: 'calc_bt4',
      analysis_run_ref: `analysis_run:${analysisId}/${RUN4}`,
      metric_key: 'max_drawdown',
      unit: 'ratio',
    }],
    simulation_run_ref: `analysis_run:${analysisId}/${RUN4}`,
  }))
  assert.equal(second.credential.revision, 2)
  const rev2 = await readJson(join(root, artifactRevisionPath(analysisId, 2)))
  assert.ok(rev2.changes.some((change) => change.category === 'method_change' && /模拟/u.test(change.detail)),
    '等级/审计变化属于 method_change')
})

// ── M6 G6: event-study facts, causal bound and overclaim gate ─────────────────────────────────

const RUN5 = 'module_run_artifact05'
const RUN6 = 'module_run_artifact06'
const EVENT_METRICS = { mean_car: 0.0123, mean_pre_event_car: -0.004, mean_ar_0: 0.008 }

/** Event-study facts a module would return (shape: EVENT_STUDY_FACTS_SCHEMA / plan §M6-4). */
const SINGLE_EVENT_STUDY = {
  method: 'market_adjusted',
  methodology_version: 'event-study/market-adjust-v1',
  sample_size: 1,
  requested_events: 1,
  excluded_events: 0,
  window: { before: 1, after: 2 },
  estimation_window: 120,
  estimation_observations: 0,
  benchmark: { dataset_id: 'ds_index', source: 'dataset' },
  calendar: { source: 'dataset' },
  causal_strength: 'descriptive',
  point_in_time: 'ex_post',
  clustering: { event_days: 1, max_events_per_day: 1, clustered_days: 0 },
  multiple_testing: { comparisons: 1, correction: 'none' },
  audit: { status: 'WARN', reasons: ['单事件只做描述性统计'], evidence: ['alignment=after_close'], uncovered_risks: ['单个事件不支持显著性结论'] },
}
const MULTI_EVENT_STUDY = {
  ...SINGLE_EVENT_STUDY,
  sample_size: 3,
  requested_events: 3,
  causal_strength: 'associational',
  clustering: { event_days: 2, max_events_per_day: 2, clustered_days: 1 },
}
const EMPTY_EVENT_STUDY = {
  ...SINGLE_EVENT_STUDY,
  sample_size: 0,
  requested_events: 1,
  excluded_events: 1,
  causal_strength: 'descriptive',
  audit: { status: 'FAIL', reasons: ['没有可计算的事件窗'], evidence: [], uncovered_risks: ['事件窗越界'] },
}

async function setupWithEventStudy() {
  const base = await setup()
  await seedRuns(base.store, base.analysisId, [
    [RUN1, DEFAULT_METRICS],
    [RUN5, EVENT_METRICS, { module_id: 'event_study', module_version: '1.0.0' }, undefined, SINGLE_EVENT_STUDY],
    [RUN6, EVENT_METRICS, { module_id: 'event_study', module_version: '1.0.0' }, undefined, MULTI_EVENT_STUDY],
    ['module_run_artifact07', EVENT_METRICS, { module_id: 'event_study', module_version: '1.0.0' }, undefined, EMPTY_EVENT_STUDY],
  ])
  return base
}

const EVENT_RUN7 = 'module_run_artifact07'

const eventArtifact = (analysisId, patch = {}) => artifactFor(analysisId, {
  calculations: [{
    calculation_id: 'calc_car',
    analysis_run_ref: `analysis_run:${analysisId}/${RUN5}`,
    metric_key: 'mean_car',
    unit: 'ratio',
  }],
  methods_used: [{ module_id: 'event_study', module_version: '1.0.0' }],
  alternative_explanations: ['同期市场与行业波动', '其他公告或事件', '预期已部分反映'],
  invalidation_conditions: ['若 calc_car 换一个基准或窗口后符号相反，主判断失效'],
  event_study_run_ref: `analysis_run:${analysisId}/${RUN5}`,
  ...patch,
})

test('M6 G6：event_study 从 run 复制进产物与凭据；没有引用 run 时降级 partial', async () => {
  const { root, execute, analysisId } = await setupWithEventStudy()

  const accepted = await execute('submit_analysis', eventArtifact(analysisId))
  assert.equal(accepted.status, 'accepted')
  assert.equal(accepted.validation.status, 'pass')
  assert.equal(accepted.credential.event_sample_size, 1, '凭据的事件样本数来自 run，不是模型填的')
  const persisted = await readJson(join(root, artifactLatestPath(analysisId)))
  assert.equal(persisted.event_study.causal_strength, 'descriptive')
  assert.equal(persisted.event_study.analysis_run_ref, `analysis_run:${analysisId}/${RUN5}`)
  assert.deepEqual(validateAgainstSchema(persisted.event_study, EVENT_STUDY_FACTS_SCHEMA), [])

  const without = await execute('submit_analysis', eventArtifact(analysisId, { event_study_run_ref: undefined }))
  assert.equal(without.status, 'accepted')
  assert.equal(without.credential.status, 'partial')
  assert.equal(without.credential.event_sample_size, null)
  assert.ok(without.validation.issues.some((issue) => issue.code === 'event_study_missing'),
    '引用事件研究但缺 event_study_run_ref 必须记警告并降级')
})

test('M6 G6：别的 run 不能提供事件研究事实；零样本/审计 FAIL 只降级不拒；模型自填被忽略', async () => {
  const { root, execute, analysisId } = await setupWithEventStudy()

  await assert.rejects(
    () => execute('submit_analysis', eventArtifact(analysisId, { event_study_run_ref: `analysis_run:${analysisId}/${RUN1}` })),
    (error) => error.code === 'analysis_run_binding_mismatch' && /event_study/u.test(error.message),
    'returns_risk 的结果没有 event_study 块',
  )
  const typed = await execute('submit_analysis', eventArtifact(analysisId, { event_study: MULTI_EVENT_STUDY }))
  assert.equal(typed.status, 'accepted')
  assert.equal(typed.credential.event_sample_size, 1, '事实块只从 event_study_run_ref 的 run 复制，模型自填的 3 不生效')
  const typedRecord = await readJson(join(root, artifactLatestPath(analysisId)))
  assert.equal(typedRecord.event_study.sample_size, 1)

  const empty = await execute('submit_analysis', eventArtifact(analysisId, {
    calculations: [{
      calculation_id: 'calc_car07',
      analysis_run_ref: `analysis_run:${analysisId}/${EVENT_RUN7}`,
      metric_key: 'mean_car',
      unit: 'ratio',
    }],
    event_study_run_ref: `analysis_run:${analysisId}/${EVENT_RUN7}`,
    invalidation_conditions: ['若 calc_car07 换一个基准后符号相反，主判断失效'],
  }))
  assert.equal(empty.status, 'accepted')
  assert.equal(empty.credential.status, 'partial', '零样本/审计 FAIL 只降级，不拒绝（G6 是降级门）')
  assert.equal(empty.credential.event_sample_size, 0)
  const codes = empty.validation.issues.map((issue) => issue.code)
  assert.ok(codes.includes('event_study_insufficient_data'))
  assert.ok(codes.includes('event_study_audit_failed'))
})

test('M6 G6：单事件写强因果或「公告导致股价」硬拒；多事件 associational 放行；否定句放行', async () => {
  const { execute, analysisId } = await setupWithEventStudy()

  await assert.rejects(
    () => execute('submit_analysis', eventArtifact(analysisId, {
      support_claims: [claimFor({ causal_strength: 'causal_with_assumptions', falsifier: '若同期行业指数同样下跌则推翻' })],
    })),
    (error) => error.code === 'analysis_event_overclaim' && /descriptive/u.test(error.message),
    '单事件（descriptive）不能支撑 causal_with_assumptions',
  )
  await assert.rejects(
    () => execute('submit_analysis', eventArtifact(analysisId, { headline: '该公告导致股价上涨' })),
    (error) => error.code === 'analysis_event_overclaim',
  )
  await assert.rejects(
    () => execute('submit_analysis', eventArtifact(analysisId, { thesis: '本次事件证明公告导致超额收益。' })),
    (error) => error.code === 'analysis_event_overclaim',
  )
  const allowed = await execute('submit_analysis', eventArtifact(analysisId, {
    thesis: '本次公告后 CAR 为正，但这只是描述性关联，不能证明因果，同期市场上涨也可能解释。',
  }))
  assert.equal(allowed.validation.status, 'pass', '否定句不是过度表述')

  const multi = await execute('submit_analysis', eventArtifact(analysisId, {
    calculations: [{ calculation_id: 'calc_car6', analysis_run_ref: `analysis_run:${analysisId}/${RUN6}`, metric_key: 'mean_car', unit: 'ratio' }],
    event_study_run_ref: `analysis_run:${analysisId}/${RUN6}`,
    invalidation_conditions: ['若 calc_car6 换一个基准后符号相反，主判断失效'],
    support_claims: [claimFor({ causal_strength: 'causal_with_assumptions', falsifier: '若同期行业指数同样下跌则推翻' })],
  }))
  assert.equal(multi.status, 'accepted', '多事件 associational 允许带 falsifier 的 causal_with_assumptions')
})

test('M6 G6：未列替代解释降级；事件研究事实变化进新版 changes', async () => {
  const { root, execute, analysisId } = await setupWithEventStudy()

  const vague = await execute('submit_analysis', eventArtifact(analysisId, { alternative_explanations: [] }))
  assert.equal(vague.status, 'accepted')
  assert.equal(vague.credential.status, 'partial')
  assert.ok(vague.validation.issues.some((issue) => issue.code === 'event_study_risks_undisclosed'))

  await execute('submit_analysis', eventArtifact(analysisId, { event_study_run_ref: `analysis_run:${analysisId}/${RUN6}` }))
  const rev2 = await readJson(join(root, artifactRevisionPath(analysisId, 2)))
  assert.ok(rev2.changes.some((change) => change.category === 'method_change' && /事件研究/u.test(change.detail)),
    '事件窗/样本变化属于 method_change')
})
