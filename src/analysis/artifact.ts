/**
 * Artifact V2 persistence: content hash, latest-version loader (V1 display mapping), revision diff
 * and the submit credential. `artifacts/rev-<n>.json` is immutable; `artifact.json` is the pointer.
 * The hash covers the file minus `artifact_hash`, canonically via `stableStringify`.
 */
import { createHash } from 'node:crypto'

import type { SessionLike } from '../data-collector/store.js'
import { stableStringify } from './snapshot.js'
import { artifactLatestPath, readJsonFile, schemaVersionOf, type AnalysisFileWriter } from './storage.js'
import {
  AnalysisError,
  ARTIFACT_SCHEMA_VERSION,
  LEGACY_CLAIM_TYPES,
  type AnalysisArtifact,
  type ArtifactChange,
  type ArtifactV2,
  type Claim,
  type LoadedArtifact,
  type TemporalMode,
} from './types.js'

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex')

/** Hash of a persisted artifact; `artifact_hash` itself is excluded so the field can be verified. */
export function artifactHashOf(record: Readonly<Record<string, unknown>>): string {
  const { artifact_hash: _stored, ...rest } = record
  return sha256(stableStringify(rest))
}

/** V1 claim types are read-only vocabulary: map them for display, never write them back. */
export function claimTypeForDisplay(type: unknown): Claim['type'] {
  if (type === 'fact' || type === 'inference' || type === 'assumption' || type === 'scenario') return type
  if (type === 'observation' || type === 'hypothesis') return LEGACY_CLAIM_TYPES[type]
  throw new AnalysisError('analysis_snapshot_corrupt', `产物里的 claim type 无法识别：${String(type).slice(0, 40)}`)
}

function claimsForDisplay(value: unknown): Claim[] {
  if (!Array.isArray(value)) return []
  return value.map((item) => {
    const claim = (item !== null && typeof item === 'object' ? item : {}) as Claim
    return { ...claim, type: claimTypeForDisplay(claim.type) }
  })
}

const stringList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
const textOf = (value: unknown): string => (typeof value === 'string' ? value : '')
const statusOf = (value: unknown): AnalysisArtifact['status'] =>
  value === 'completed' || value === 'partial' || value === 'blocked' ? value : 'partial'
const evidenceLevelOf = (value: unknown): AnalysisArtifact['evidence_level'] =>
  value === 'sufficient' || value === 'limited' || value === 'insufficient' ? value : 'limited'

/** Submission-shaped view of a V2 file (`artifact_id` → `analysis_id`), for validation and diff. */
function submissionViewOf(record: ArtifactV2): AnalysisArtifact {
  return {
    analysis_id: record.artifact_id,
    task_id: record.task_id,
    snapshot_id: record.snapshot_id,
    status: record.status,
    evidence_level: record.evidence_level,
    headline: record.headline,
    thesis: record.thesis,
    support_claims: record.support_claims ?? [],
    counter_claims: record.counter_claims ?? [],
    alternative_explanations: record.alternative_explanations ?? [],
    contradictions: record.contradictions ?? [],
    calculations: record.calculations ?? [],
    scenarios: record.scenarios ?? [],
    invalidation_conditions: record.invalidation_conditions ?? [],
    unresolved_gaps: record.unresolved_gaps ?? [],
    limitations: record.limitations ?? [],
    methods_used: record.methods_used ?? [],
    peer_exchanges: record.peer_exchanges ?? [],
    ...(record.simulation === undefined ? {} : { simulation: record.simulation }),
    ...(record.event_study === undefined ? {} : { event_study: record.event_study }),
    validation: record.validation,
  }
}

/** V1 artifact as a display view: claim types mapped, missing V2 fields defaulted. */
function legacyViewOf(stored: Readonly<Record<string, unknown>>, analysisId: string): AnalysisArtifact {
  return {
    analysis_id: textOf(stored.analysis_id) || analysisId,
    task_id: textOf(stored.task_id),
    snapshot_id: textOf(stored.snapshot_id) || analysisId,
    status: statusOf(stored.status),
    evidence_level: evidenceLevelOf(stored.evidence_level),
    headline: textOf(stored.headline),
    thesis: textOf(stored.thesis),
    support_claims: claimsForDisplay(stored.support_claims),
    counter_claims: claimsForDisplay(stored.counter_claims),
    alternative_explanations: stringList(stored.alternative_explanations),
    contradictions: stringList(stored.contradictions),
    calculations: Array.isArray(stored.calculations) ? stored.calculations as AnalysisArtifact['calculations'] : [],
    scenarios: Array.isArray(stored.scenarios) ? stored.scenarios : [],
    invalidation_conditions: stringList(stored.invalidation_conditions),
    unresolved_gaps: stringList(stored.unresolved_gaps),
    limitations: stringList(stored.limitations),
    methods_used: Array.isArray(stored.methods_used)
      ? stored.methods_used as AnalysisArtifact['methods_used']
      : [],
    peer_exchanges: Array.isArray(stored.peer_exchanges)
      ? stored.peer_exchanges as AnalysisArtifact['peer_exchanges']
      : [],
  }
}

/**
 * Read the latest artifact. A V1 file is returned as a mapped display view (`legacy: true`,
 * revision 0) so callers never diff against inherited numbering; a V2 file is hash-verified, and a
 * mismatch is a real tamper signal rather than a warning.
 */
export async function loadArtifact(
  writer: AnalysisFileWriter,
  session: SessionLike,
  analysisId: string,
  signal?: AbortSignal,
): Promise<LoadedArtifact | undefined> {
  const stored = await readJsonFile<Record<string, unknown>>(writer, session, artifactLatestPath(analysisId), signal)
  if (stored === undefined) return undefined
  if (schemaVersionOf(stored) !== 2) {
    return { analysis_id: analysisId, revision: 0, legacy: true, artifact: legacyViewOf(stored, analysisId) }
  }
  const revision = stored.revision
  if (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 1) {
    throw new AnalysisError('analysis_snapshot_corrupt', `artifact.json 缺少合法 revision：${analysisId}`)
  }
  const storedHash = stored.artifact_hash
  if (typeof storedHash !== 'string' || storedHash === '') {
    throw new AnalysisError('analysis_snapshot_corrupt', `artifact.json 缺少 artifact_hash：${analysisId}`)
  }
  const recomputed = artifactHashOf(stored)
  if (recomputed !== storedHash) {
    throw new AnalysisError(
      'analysis_input_hash_mismatch',
      `artifact.json 的 artifact_hash 与内容不符（记录 ${storedHash.slice(0, 12)}…，重算 ${recomputed.slice(0, 12)}…）`,
    )
  }
  return {
    analysis_id: analysisId,
    revision,
    legacy: false,
    artifact: submissionViewOf(stored as unknown as ArtifactV2),
    artifact_hash: storedHash,
  }
}

const sameJson = (left: unknown, right: unknown): boolean => stableStringify(left) === stableStringify(right)
const head = (value: unknown, length = 40): string => String(value ?? '').slice(0, length)
const numbers = (value: unknown): string => (Array.isArray(value) ? value.join(', ') : '')

/**
 * What changed between two accepted revisions (plan §5.7 / M4-4). The categories are fixed:
 * `data_update` (inputs/runs), `method_change` (modules/metrics/methodology), `assumption_change`
 * (assumption sources, scenarios, limitations), `conclusion_change` (headline/thesis/claims/status).
 */
export function diffArtifacts(previous: AnalysisArtifact, next: AnalysisArtifact): ArtifactChange[] {
  const changes: ArtifactChange[] = []
  const push = (category: ArtifactChange['category'], detail: string): void => {
    changes.push({ category, detail })
  }

  if (previous.snapshot_id !== next.snapshot_id) {
    push('data_update', `快照由 ${head(previous.snapshot_id)} 变为 ${head(next.snapshot_id)}`)
  }

  const before = new Map(previous.calculations.map((item) => [item.calculation_id, item]))
  const after = new Map(next.calculations.map((item) => [item.calculation_id, item]))
  for (const [id, item] of after) {
    const old = before.get(id)
    if (old === undefined) {
      push('method_change', `新增计算 ${id}（${item.metric_key ?? item.metric}）`)
      continue
    }
    if (old.metric !== item.metric || old.module_id !== item.module_id || old.module_version !== item.module_version) {
      push('method_change', `计算 ${id} 的指标或模块版本已变化（${old.module_id}@${old.module_version} → ${item.module_id}@${item.module_version}）`)
    }
    if (!sameJson([old.analysis_run_ref, old.params_digest, old.input_refs], [item.analysis_run_ref, item.params_digest, item.input_refs])) {
      push('data_update', `计算 ${id} 绑定的 run、参数或输入已变化`)
    }
    if ((old.assumption_source ?? null) !== (item.assumption_source ?? null)) {
      push('assumption_change', `计算 ${id} 的假设来源由 ${String(old.assumption_source ?? '未声明')} 变为 ${String(item.assumption_source ?? '未声明')}`)
    }
  }
  for (const id of before.keys()) {
    if (!after.has(id)) push('method_change', `移除计算 ${id}（${before.get(id)?.metric_key ?? ''}）`)
  }

  if (!sameJson(previous.methods_used, next.methods_used)) {
    push('method_change', `methods_used 由 [${numbers(previous.methods_used.map((item) => `${item.module_id}@${item.module_version}`))}] 变为 [${numbers(next.methods_used.map((item) => `${item.module_id}@${item.module_version}`))}]`)
  }
  if (!sameJson(previous.simulation, next.simulation)) {
    push('method_change', '模拟等级、约束或审计结论已变化')
  }
  if (!sameJson(previous.event_study, next.event_study)) {
    push('method_change', '事件研究窗口、方法或有效样本已变化')
  }
  if (!sameJson(previous.scenarios, next.scenarios)) {
    push('assumption_change', '情景假设已变化')
  }
  if (!sameJson(
    previous.support_claims.filter((item) => item.type === 'assumption').map((item) => item.statement).sort(),
    next.support_claims.filter((item) => item.type === 'assumption').map((item) => item.statement).sort(),
  )) {
    push('assumption_change', '假设型论据已变化')
  }
  if (!sameJson(previous.limitations, next.limitations)) {
    push('assumption_change', '限制说明已变化')
  }
  if (!sameJson(previous.unresolved_gaps, next.unresolved_gaps)) {
    push('data_update', `未解决的数据缺口由 ${previous.unresolved_gaps.length} 条变为 ${next.unresolved_gaps.length} 条`)
  }

  if (previous.status !== next.status || previous.evidence_level !== next.evidence_level) {
    push('conclusion_change', `结论状态由 ${previous.status}/${previous.evidence_level} 变为 ${next.status}/${next.evidence_level}`)
  }
  if (previous.headline !== next.headline) push('conclusion_change', '主判断（headline）已改写')
  if (previous.thesis !== next.thesis) push('conclusion_change', '论证（thesis）已改写')
  const claimsOf = (artifact: AnalysisArtifact): unknown =>
    [...artifact.support_claims, ...artifact.counter_claims]
      .filter((item) => item.type !== 'assumption')
      .map((item) => [item.claim_id, item.type, item.statement, item.number_anchors])
  if (!sameJson(claimsOf(previous), claimsOf(next))) {
    push('conclusion_change', '正反论据已变化')
  }
  if (!sameJson(previous.invalidation_conditions, next.invalidation_conditions)) {
    push('conclusion_change', '失效条件已变化')
  }

  return changes
}

/** Build the immutable record written to `artifacts/rev-<n>.json`; the hash is computed last. */
export function buildArtifactRecord(input: {
  analysisId: string
  revision: number
  supersedes?: string
  artifact: AnalysisArtifact
  changes: readonly ArtifactChange[]
  createdAt: number
}): ArtifactV2 {
  const { artifact } = input
  const unsigned = {
    schema_version: ARTIFACT_SCHEMA_VERSION as 2,
    artifact_id: input.analysisId,
    task_id: artifact.task_id,
    snapshot_id: artifact.snapshot_id,
    revision: input.revision,
    ...(input.supersedes === undefined ? {} : { supersedes: input.supersedes }),
    status: artifact.status,
    evidence_level: artifact.evidence_level,
    headline: artifact.headline,
    thesis: artifact.thesis,
    support_claims: artifact.support_claims,
    counter_claims: artifact.counter_claims,
    alternative_explanations: artifact.alternative_explanations,
    contradictions: artifact.contradictions,
    calculations: artifact.calculations,
    scenarios: artifact.scenarios,
    invalidation_conditions: artifact.invalidation_conditions,
    unresolved_gaps: artifact.unresolved_gaps,
    limitations: artifact.limitations,
    methods_used: artifact.methods_used,
    peer_exchanges: artifact.peer_exchanges,
    ...(artifact.simulation === undefined ? {} : { simulation: artifact.simulation }),
    ...(artifact.event_study === undefined ? {} : { event_study: artifact.event_study }),
    changes: input.changes,
    validation: artifact.validation ?? { status: 'pass' as const, issues: [] },
    created_at: input.createdAt,
  }
  return { ...unsigned, artifact_hash: artifactHashOf(unsigned) }
}

/** The receipt credential (plan §5.8). Every field is host-derived from the persisted revision. */
export function artifactCredential(input: {
  artifactRef: string
  record: Pick<ArtifactV2, 'artifact_hash' | 'revision' | 'status' | 'validation' | 'methods_used' | 'unresolved_gaps' | 'limitations' | 'simulation' | 'event_study'>
  temporalMode: TemporalMode
  dataCutoff?: string
}): Record<string, unknown> {
  const { record } = input
  const grade = record.simulation?.grade
  const sampleSize = record.event_study?.sample_size
  return {
    artifact_ref: input.artifactRef,
    artifact_hash: record.artifact_hash,
    revision: record.revision,
    status: record.status,
    validation_status: record.validation.status,
    methods: [...new Set(record.methods_used.map((item) => `${item.module_id}@${item.module_version}`))].sort(),
    data_cutoff: input.dataCutoff ?? null,
    temporal_mode: input.temporalMode,
    gaps: record.unresolved_gaps.length,
    limitations: record.limitations.length,
    simulation_grade: typeof grade === 'string' ? grade : null,
    event_sample_size: typeof sampleSize === 'number' && Number.isInteger(sampleSize) ? sampleSize : null,
  }
}
