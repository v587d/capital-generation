/** V2 contract carriers: version constants, budgets, the on-disk schemas and V1/V2 detection. */
import { test } from 'node:test'
import assert from 'node:assert/strict'

import { MAX_RAW_READ_BYTES } from '../lib/data-collector/store.js'
import {
  ARTIFACT_V2_SCHEMA,
  ANALYSIS_QUEUE_WAIT_MS,
  MODULE_RUN_V2_SCHEMA,
  SNAPSHOT_FILE_V2_SCHEMA,
  SNAPSHOT_INPUT_FILE_BYTES,
  SNAPSHOT_LIMITS,
  SNAPSHOT_METADATA_HARD_BYTES,
} from '../lib/analysis/schemas.js'
import { analysisContractV2Enabled, schemaVersionOf } from '../lib/analysis/storage.js'
import {
  ANALYSIS_ERROR_CODES,
  ANALYSIS_PROTOCOL,
  ARTIFACT_SCHEMA_VERSION,
  SNAPSHOT_SCHEMA_VERSION,
  WORKER_PROTOCOL_VERSION,
} from '../lib/analysis/types.js'
import { MODULE_REQUEST_SCHEMA, GAP_PREFIXES } from '../lib/analysis/schemas.js'
import { validateAgainstSchema } from '../lib/analysis/validation.js'

const minimalSnapshot = () => ({
  schema_version: 2,
  analysis_id: 'analysis_contract01',
  task_id: 'task_contract',
  question: '契约测试',
  purpose: 'research',
  depth: 'standard',
  as_of: '2026-11-28',
  temporal_mode: 'ex_post',
  inputs: [],
  dataset_refs: [],
  profile_refs: [],
  evidence: [],
  prior_analysis_refs: [],
  constraints: {},
  limitations: [],
  input_fingerprint: 'f'.repeat(64),
  created_at: 1,
  expires_at: 2,
})

const minimalRun = () => ({
  module_run_id: 'module_run_contract1',
  analysis_id: 'analysis_contract01',
  snapshot_id: 'analysis_contract01',
  module_id: 'hello',
  module_version: '1.0.0',
  module_code_hash: 'a'.repeat(64),
  worker_protocol_version: 2,
  runtime: { python: '3.13.17', numpy: null, pandas: null },
  params_digest: 'b'.repeat(64),
  run_fingerprint: 'c'.repeat(64),
  status: 'completed',
})

const minimalArtifact = () => ({
  schema_version: 2,
  artifact_id: 'analysis_contract01',
  task_id: 'task_contract',
  snapshot_id: 'analysis_contract01',
  revision: 1,
  artifact_hash: 'd'.repeat(64),
  status: 'partial',
  evidence_level: 'limited',
  headline: '结论',
  thesis: '说明',
  support_claims: [],
  counter_claims: [],
  alternative_explanations: [],
  contradictions: [],
  calculations: [],
  scenarios: [],
  invalidation_conditions: ['若数据更新则失效'],
  unresolved_gaps: [],
  limitations: ['样例'],
  methods_used: [],
  peer_exchanges: [],
  changes: [],
  validation: { status: 'pass', issues: [] },
  created_at: 1,
})

test('版本常量与预算：V2 = 2，硬上限必须低于 16 MiB 读取闸门', () => {
  assert.equal(SNAPSHOT_SCHEMA_VERSION, 2)
  assert.equal(ARTIFACT_SCHEMA_VERSION, 2)
  assert.equal(WORKER_PROTOCOL_VERSION, 2)
  assert.equal(ANALYSIS_QUEUE_WAIT_MS, 120_000)
  assert.equal(SNAPSHOT_LIMITS.metadata_hard_bytes, SNAPSHOT_METADATA_HARD_BYTES)
  assert.ok(SNAPSHOT_METADATA_HARD_BYTES < MAX_RAW_READ_BYTES, '快照硬上限必须低于 store 的 JSON 读取上限，否则快照可创建不可加载')
  assert.equal(SNAPSHOT_INPUT_FILE_BYTES, MAX_RAW_READ_BYTES, '单文件上限与 store 读取上限保持一致')
})

test('错误码闭集：V2 新增码都在 ANALYSIS_ERROR_CODES 里', () => {
  for (const code of [
    'analysis_snapshot_too_large', 'analysis_snapshot_corrupt', 'analysis_snapshot_legacy',
    'analysis_input_hash_mismatch', 'analysis_point_in_time_conflict', 'analysis_event_time_missing',
    'analysis_adjustment_unknown', 'analysis_calendar_mismatch', 'analysis_run_not_found',
    'analysis_run_binding_mismatch', 'analysis_method_version_mismatch', 'analysis_metric_binding_invalid',
    'analysis_metric_undefined', 'analysis_artifact_revision_conflict', 'analysis_simulation_insufficient_data',
    'analysis_simulation_overclaim', 'analysis_event_insufficient_data', 'analysis_event_overclaim', 'analysis_queue_timeout',
  ]) {
    assert.ok(ANALYSIS_ERROR_CODES.includes(code), `${code} 必须在闭集里（模块/宿主只能使用登记过的码）`)
  }
})

test('Snapshot V2 schema：最小文件通过，rows / 绝对路径 / 缺失版本都被拒', () => {
  assert.deepEqual(validateAgainstSchema(minimalSnapshot(), SNAPSHOT_FILE_V2_SCHEMA), [])
  assert.match(
    validateAgainstSchema({ ...minimalSnapshot(), datasets: [{ rows: [] }] }, SNAPSHOT_FILE_V2_SCHEMA).join(),
    /未声明/u,
  )
  assert.match(
    validateAgainstSchema({ ...minimalSnapshot(), paths: { inputs_dir: '/home/u/ws/inputs' } }, SNAPSHOT_FILE_V2_SCHEMA).join(),
    /未声明/u,
  )
  const { schema_version: _version, ...withoutVersion } = minimalSnapshot()
  assert.match(validateAgainstSchema(withoutVersion, SNAPSHOT_FILE_V2_SCHEMA).join(), /schema_version/u)
})

test('ModuleRun V2 / Artifact V2 schema：合法样例通过，未登记状态与未知字段被拒', () => {
  assert.deepEqual(validateAgainstSchema(minimalRun(), MODULE_RUN_V2_SCHEMA), [])
  assert.match(validateAgainstSchema({ ...minimalRun(), status: 'done' }, MODULE_RUN_V2_SCHEMA).join(), /status/u)
  assert.match(validateAgainstSchema({ ...minimalRun(), extra: 1 }, MODULE_RUN_V2_SCHEMA).join(), /未声明/u)

  assert.deepEqual(validateAgainstSchema(minimalArtifact(), ARTIFACT_V2_SCHEMA), [])
  const artifact = minimalArtifact()
  artifact.calculations.push({
    calculation_id: 'calc_1',
    module_id: 'returns_risk',
    module_version: '1.0.0',
    metric: 'max_drawdown',
    metric_key: 'max_drawdown',
    value: -0.12,
    unit: 'ratio',
    analysis_run_ref: 'analysis_run:analysis_contract01/module_run_contract1',
    methodology_version: 'returns_risk@1.0.0',
    params_digest: 'b'.repeat(64),
    input_refs: ['ds_px'],
  })
  assert.deepEqual(validateAgainstSchema(artifact, ARTIFACT_V2_SCHEMA), [])
  assert.match(validateAgainstSchema({ ...minimalArtifact(), schema_version: 1 }, ARTIFACT_V2_SCHEMA).join(), /schema_version/u)
})

test('M3 契约：请求协议 v2 + temporal 字段、缺口前缀闭集', () => {
  assert.equal(ANALYSIS_PROTOCOL, 'capital.analysis/v2')
  const request = {
    protocol: 'capital.analysis/v2',
    task_id: 'task_contract',
    analysis_id: 'analysis_contract01',
    module_run_id: 'module_run_contract1',
    snapshot_id: 'analysis_contract01',
    as_of: '2026-11-28',
    inputs: { datasets: [], profiles: [], evidence: [] },
    temporal: { mode: 'as_known_then', as_of: '2026-11-28' },
    params: {},
  }
  assert.deepEqual(validateAgainstSchema(request, MODULE_REQUEST_SCHEMA), [])
  assert.match(
    validateAgainstSchema({ ...request, protocol: 'capital.analysis/v1' }, MODULE_REQUEST_SCHEMA).join(),
    /protocol/u,
  )
  assert.deepEqual([...GAP_PREFIXES], [
    'source_unavailable', 'field_missing', 'period_conflict', 'time_unavailable',
    'adjustment_unknown', 'calendar_mismatch', 'sample_insufficient', 'assumption_missing',
  ])
})

test('V1/V2 识别与 kill switch：缺 schema_version 即 V1；CG_ANALYSIS_V2=0 关闭新契约', () => {
  assert.equal(schemaVersionOf({}), 1)
  assert.equal(schemaVersionOf({ schema_version: 1 }), 1)
  assert.equal(schemaVersionOf({ schema_version: 2 }), 2)
  assert.equal(schemaVersionOf(null), 1)

  assert.equal(analysisContractV2Enabled({}), true)
  assert.equal(analysisContractV2Enabled({ CG_ANALYSIS_V2: '1' }), true)
  assert.equal(analysisContractV2Enabled({ CG_ANALYSIS_V2: '0' }), false)
})
