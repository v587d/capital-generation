/**
 * AnalysisSnapshot: freeze the references an analysis is allowed to use, once.
 *
 * V2 (`snapshot.json`) stores metadata only: refs, per-input hashes/digests and the commit marker.
 * Raw rows exist only in the staged copies under `inputs/`; the model receives an opaque ref plus a
 * coverage summary. V1 files (no `schema_version`) stay readable, but are not runnable while the V2
 * contract is enabled.
 */
import { createHash } from 'node:crypto'
import { dirname } from 'node:path'

import { MAX_PRESENTATION_ROWS, type DatasetRef, type ProfilePayload, type ProfileRef, type SessionLike } from '../data-collector/store.js'

import {
  EVIDENCE_ITEM_MAX_BYTES,
  EVIDENCE_MAX_ITEMS,
  SNAPSHOT_FILE_V2_SCHEMA,
  SNAPSHOT_LIMITS,
  SNAPSHOT_METADATA_HARD_BYTES,
  SNAPSHOT_TTL_MS,
  type SnapshotLimits,
} from './schemas.js'
import {
  SNAPSHOT_FILE,
  analysisContractV2Enabled,
  analysisDir,
  inputsDir,
  inputsRoot,
  newAnalysisId,
  readJsonFile,
  schemaVersionOf,
  snapshotRef,
  writeFiles,
  type AnalysisFileWriter,
} from './storage.js'
import {
  ANALYSIS_PROTOCOL,
  AnalysisError,
  SNAPSHOT_SCHEMA_VERSION,
  type AnalysisSnapshot,
  type DatasetRefLike,
  type EvidenceItem,
  type LoadedSnapshot,
  type ProfileRefLike,
  type SnapshotFileV2,
  type SnapshotInputV2,
  type TemporalBasis,
  type TemporalMode,
} from './types.js'
import { validateAgainstSchema } from './validation.js'

/** Narrow seam over the Dataset store: staging only needs these two host-internal reads. */
export interface AnalysisInputReader {
  readPresentationRows(input: {
    session: SessionLike
    dataset_id: string
    signal?: AbortSignal
    maxRows?: number
  }): Promise<{ ref: DatasetRef; rows: unknown[]; envelope?: Record<string, unknown> }>
  readProfile(input: {
    session: SessionLike
    profile_id: string
    signal?: AbortSignal
  }): Promise<{ ref: ProfileRef; profile: ProfilePayload }>
}

export interface CreateSnapshotInput {
  readonly task_id: string
  readonly question: string
  readonly instrument?: string
  readonly purpose: AnalysisSnapshot['purpose']
  readonly horizon?: string
  readonly depth: AnalysisSnapshot['depth']
  readonly as_of: string
  readonly data_cutoff?: string
  readonly temporal_mode?: TemporalMode
  readonly dataset_refs: readonly DatasetRefLike[]
  readonly profile_refs: readonly ProfileRefLike[]
  readonly evidence: readonly EvidenceItem[]
  readonly prior_analysis_refs: readonly string[]
  readonly constraints: Readonly<Record<string, unknown>>
}

export interface SnapshotRecord extends AnalysisSnapshot {
  readonly schema_version?: typeof SNAPSHOT_SCHEMA_VERSION
  readonly temporal_mode: TemporalMode
  readonly inputs: readonly SnapshotInputV2[]
  /** Host-only absolute paths handed to the worker; never returned to the model. */
  readonly paths: { readonly dir: string; readonly inputs_dir: string }
  readonly datasets: readonly StagedDataset[]
  readonly profiles: readonly { readonly ref: ProfileRef }[]
}

/** What the worker sees through `context.read_dataset` (docs/dev/senior-analysis.md §1.9). */
export interface StagedDataset {
  readonly shape: 'rows' | 'document'
  readonly columns: ReadonlyArray<{ readonly name: string; readonly type: string; readonly nullable: boolean }>
  readonly row_count: number
  readonly rows: readonly unknown[]
  readonly envelope: Readonly<Record<string, unknown>> | null
  readonly time_axis: { readonly column: string; readonly unit: string; readonly tz: string } | null
  readonly truncated: boolean
  readonly source: { readonly dataset_id: string; readonly captured_at: number; readonly params_digest: string }
}

const DATASET_COLUMN_SAMPLE = 200

/**
 * Resolved `inputs/` directories for snapshots created in this process. The store seam also exposes
 * a resolver, but test doubles do not; both paths must resolve or a V2 snapshot could be created
 * and never run.
 */
const inputsDirs = new Map<string, string>()

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

/** Deterministic JSON: key order must not change a fingerprint. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null'
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item === undefined ? null : item)).join(',')}]`
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`).join(',')}}`
}

function canonicalHash(value: unknown): { digest: string; byteSize: number } {
  const text = stableStringify(value)
  return { digest: sha256(text), byteSize: Buffer.byteLength(text, 'utf8') }
}

function schemaDigestOf(...parts: readonly unknown[]): string {
  return sha256(stableStringify(parts))
}

function inferType(values: readonly unknown[]): string {
  let sawNull = false
  for (const value of values) {
    if (value === null || value === undefined) {
      sawNull = true
      continue
    }
    if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number'
    if (typeof value === 'string') return 'string'
    if (typeof value === 'boolean') return 'boolean'
    if (Array.isArray(value)) return 'array'
    if (typeof value === 'object') return 'object'
    return sawNull ? 'mixed' : typeof value
  }
  return 'null'
}

function columnsOf(rows: readonly unknown[]): Array<{ name: string; type: string; nullable: boolean }> {
  const sample = rows.slice(0, DATASET_COLUMN_SAMPLE)
  const names: string[] = []
  const seen = new Set<string>()
  for (const row of sample) {
    if (row === null || typeof row !== 'object' || Array.isArray(row)) continue
    for (const key of Object.keys(row as Record<string, unknown>)) {
      if (seen.has(key)) continue
      seen.add(key)
      names.push(key)
    }
  }
  return names.map((name) => {
    const values = sample.map((row) => (row !== null && typeof row === 'object' && !Array.isArray(row)
      ? (row as Record<string, unknown>)[name]
      : undefined))
    return {
      name,
      type: inferType(values),
      nullable: values.some((value) => value === null || value === undefined),
    }
  })
}

function timeAxisOf(ref: DatasetRef): StagedDataset['time_axis'] {
  const coverage = ref.time_coverage
  if (coverage === undefined || coverage.column === null || coverage.format === 'none') return null
  return { column: coverage.column, unit: coverage.format, tz: 'dataset' }
}

const DISCLOSURE_COLUMNS = [
  'report_date_ms', 'report_date', 'announce_date_ms', 'announce_date',
  'disclosure_date', 'notice_date', 'publish_date', 'pub_date',
] as const
const PERIOD_COLUMNS = ['period_end_ms', 'period_end', 'period', 'report_period', 'fiscal_year'] as const

/** ISO day of a date/timestamp cell; timestamps are read as UTC (the module labels with its zone). */
function cellDay(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const date = new Date(value)
    return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10)
  }
  if (typeof value === 'string') {
    const match = /^(\d{4}-\d{2}-\d{2})/u.exec(value.trim())
    return match === null ? null : match[1]
  }
  return null
}

function latestDay(rows: readonly unknown[], column: string): string | undefined {
  let latest: string | undefined
  for (const row of rows) {
    if (row === null || typeof row !== 'object' || Array.isArray(row)) continue
    const day = cellDay((row as Record<string, unknown>)[column])
    if (day !== null && (latest === undefined || day > latest)) latest = day
  }
  return latest
}

/**
 * Per-input availability facts. Disclosure beats period end (when it was knowable beats what period
 * it covers), and a price time axis makes the bar's close day the availability day.
 */
function temporalFactsOf(view: StagedDataset): { temporal_basis: TemporalBasis; available_at?: string } {
  const columns = new Set(view.columns.map((column) => column.name))
  const disclosure = DISCLOSURE_COLUMNS.find((name) => columns.has(name))
  if (disclosure !== undefined) {
    const available = latestDay(view.rows, disclosure)
    return { temporal_basis: 'disclosure', ...(available === undefined ? {} : { available_at: available }) }
  }
  if (view.time_axis !== null) {
    const available = latestDay(view.rows, view.time_axis.column)
    return { temporal_basis: 'exchange_time', ...(available === undefined ? {} : { available_at: available }) }
  }
  if (PERIOD_COLUMNS.some((name) => columns.has(name))) return { temporal_basis: 'report_period' }
  return { temporal_basis: 'unknown' }
}

/**
 * Metadata-level PIT gate for `as_known_then`: an input whose availability is unknown or later than
 * `as_of` must not enter the snapshot at all. Row-level filtering is the module's job (lib/pit.py).
 */
function assertPointInTime(temporalMode: TemporalMode, asOf: string, inputs: readonly SnapshotInputV2[]): void {
  if (temporalMode !== 'as_known_then') return
  const boundary = cellDay(asOf)
  if (boundary === null) {
    throw new AnalysisError('analysis_point_in_time_conflict', `as_known_then 快照的 as_of=${JSON.stringify(asOf)} 不是可解析日期`)
  }
  for (const input of inputs) {
    if (input.kind === 'profile') continue
    if (input.temporal_basis === 'unknown' || input.temporal_basis === 'report_period') {
      throw new AnalysisError(
        'analysis_event_time_missing',
        `${input.source_ref} 没有可得时间（temporal_basis=${input.temporal_basis}）：as_known_then 需要时间轴或披露日列`,
      )
    }
    if (input.available_at === undefined) {
      throw new AnalysisError('analysis_event_time_missing', `${input.source_ref} 的可得时间为空：as_known_then 下无法判断何时可知`)
    }
    const available = cellDay(input.available_at)
    if (available === null) {
      throw new AnalysisError('analysis_event_time_missing', `${input.source_ref} 的可得时间 ${input.available_at} 无法解析为日期`)
    }
    if (available > boundary) {
      throw new AnalysisError('analysis_point_in_time_conflict', `${input.source_ref} 的可得时间 ${available} 晚于 as_of ${boundary}：as_known_then 不能包含未来信息`)
    }
  }
}

function evidenceHash(item: EvidenceItem): string {
  return sha256(stableStringify({ source_id: item.source_id, title: item.title, excerpt: item.excerpt ?? null, url: item.url ?? null }))
}

function validateEvidence(evidence: readonly EvidenceItem[]): void {
  if (evidence.length > EVIDENCE_MAX_ITEMS) {
    throw new AnalysisError('analysis_snapshot_invalid', `evidence 最多 ${EVIDENCE_MAX_ITEMS} 条，收到 ${evidence.length} 条`)
  }
  for (const item of evidence) {
    const bytes = Buffer.byteLength(JSON.stringify(item), 'utf8')
    if (bytes > EVIDENCE_ITEM_MAX_BYTES) {
      throw new AnalysisError('analysis_snapshot_invalid', `证据 ${item.source_id} 有 ${bytes} 字节，超过单条上限 ${EVIDENCE_ITEM_MAX_BYTES}；只放摘要，正文留给检索侧`)
    }
  }
}

function enforceInputBudgets(limits: SnapshotLimits, inputs: readonly SnapshotInputV2[]): void {
  const coreCount = inputs.filter((input) => input.kind !== 'evidence').length
  if (coreCount > limits.input_max_count) {
    throw new AnalysisError('analysis_snapshot_too_large', `暂存输入 ${coreCount} 份，超过上限 ${limits.input_max_count} 份（dataset + profile）`)
  }
  let total = 0
  for (const input of inputs) {
    if (input.byte_size > limits.input_file_bytes) {
      throw new AnalysisError('analysis_snapshot_too_large', `输入 ${input.source_ref} 有 ${input.byte_size} 字节，超过单文件上限 ${limits.input_file_bytes}`)
    }
    total += input.byte_size
  }
  if (total > limits.input_total_bytes) {
    throw new AnalysisError('analysis_snapshot_too_large', `暂存输入合计 ${total} 字节，超过总量上限 ${limits.input_total_bytes}`)
  }
}

/**
 * Create the snapshot and stage its inputs.
 *
 * Any ref that cannot be read fails the whole call and names the object: a snapshot that silently
 * drops an input is worse than no snapshot, because every downstream number looks sourced.
 */
export async function createSnapshot(options: {
  reader: AnalysisInputReader
  writer: AnalysisFileWriter
  session: SessionLike
  input: CreateSnapshotInput
  signal?: AbortSignal
  now?: number
  /** Test seam only: shrink the V2 budgets so size gates do not need multi-megabyte fixtures. */
  limits?: Partial<SnapshotLimits>
}): Promise<{ record: SnapshotRecord; ref: string }> {
  const { reader, writer, session, input } = options
  const now = options.now ?? Date.now()
  const limits: SnapshotLimits = { ...SNAPSHOT_LIMITS, ...(options.limits ?? {}) }
  const v2 = analysisContractV2Enabled()
  const temporalMode = input.temporal_mode ?? 'ex_post'
  const analysisId = newAnalysisId()
  const dir = analysisDir(analysisId)
  validateEvidence(input.evidence)

  const datasets: StagedDataset[] = []
  const datasetFiles: Array<{ name: string; content: string }> = []
  const retentionCandidates: number[] = []
  const inputs: SnapshotInputV2[] = []
  for (const ref of input.dataset_refs) {
    const datasetId = typeof ref?.dataset_id === 'string' ? ref.dataset_id.trim() : ''
    if (datasetId === '') throw new AnalysisError('analysis_snapshot_invalid', 'dataset_refs 里有空 dataset_id')
    let staged: Awaited<ReturnType<AnalysisInputReader['readPresentationRows']>>
    try {
      staged = await reader.readPresentationRows({
        session,
        dataset_id: datasetId,
        maxRows: MAX_PRESENTATION_ROWS,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      })
    } catch (error) {
      throw new AnalysisError('analysis_input_invalid', `Dataset ${datasetId} 无法作为分析输入：${error instanceof Error ? error.message : String(error)}`)
    }
    const rows = staged.rows
    const view: StagedDataset = {
      shape: 'rows',
      columns: columnsOf(rows),
      row_count: rows.length,
      rows,
      envelope: staged.envelope ?? null,
      time_axis: timeAxisOf(staged.ref),
      truncated: false,
      source: {
        dataset_id: staged.ref.dataset_id,
        captured_at: staged.ref.captured_at,
        params_digest: staged.ref.params_digest,
      },
    }
    const content = JSON.stringify(view)
    const { digest, byteSize } = canonicalHash(view)
    datasets.push(view)
    retentionCandidates.push(staged.ref.retention_until)
    datasetFiles.push({ name: `${datasetId}.json`, content })
    inputs.push({
      input_id: `in_dataset_${datasetId}`,
      kind: 'dataset',
      source_ref: `dataset:${datasetId}`,
      path: `${inputsDir(analysisId, 'datasets')}/${datasetId}.json`,
      sha256: digest,
      byte_size: byteSize,
      row_count: view.row_count,
      column_count: view.columns.length,
      schema_digest: schemaDigestOf(view.shape, view.columns, view.time_axis),
      ...(view.time_axis === null ? {} : { time_axis: view.time_axis }),
      ...temporalFactsOf(view),
      retention_until: staged.ref.retention_until,
    })
  }

  const profiles: Array<{ ref: ProfileRef }> = []
  const profileFiles: Array<{ name: string; content: string }> = []
  for (const ref of input.profile_refs) {
    const profileId = typeof ref?.profile_id === 'string' ? ref.profile_id.trim() : ''
    if (profileId === '') throw new AnalysisError('analysis_snapshot_invalid', 'profile_refs 里有空 profile_id')
    let staged: Awaited<ReturnType<AnalysisInputReader['readProfile']>>
    try {
      staged = await reader.readProfile({ session, profile_id: profileId, ...(options.signal === undefined ? {} : { signal: options.signal }) })
    } catch (error) {
      throw new AnalysisError('analysis_input_invalid', `profile ${profileId} 无法作为分析输入：${error instanceof Error ? error.message : String(error)}`)
    }
    const payload = { ref: staged.ref, profile: staged.profile }
    // Hash the profile payload, not the ref: `retention_until` is wall-clock metadata and would
    // make the same staged content fingerprint differently on every call.
    const { digest, byteSize } = canonicalHash(staged.profile)
    profiles.push({ ref: staged.ref })
    retentionCandidates.push(staged.ref.retention_until)
    profileFiles.push({ name: `${profileId}.json`, content: JSON.stringify(payload) })
    inputs.push({
      input_id: `in_profile_${profileId}`,
      kind: 'profile',
      source_ref: `profile:${profileId}`,
      path: `${inputsDir(analysisId, 'profiles')}/${profileId}.json`,
      sha256: digest,
      byte_size: byteSize,
      row_count: staged.profile.row_count,
      column_count: staged.profile.columns.length,
      schema_digest: schemaDigestOf(staged.profile.columns, staged.profile.row_count),
      temporal_basis: 'unknown',
      retention_until: staged.ref.retention_until,
    })
  }

  const evidence = [...input.evidence]
  for (const item of evidence) {
    const { digest, byteSize } = canonicalHash(item)
    inputs.push({
      input_id: `in_evidence_${item.source_id}`,
      kind: 'evidence',
      source_ref: `evidence:${item.source_id}`,
      path: `${inputsDir(analysisId, 'evidence')}/${item.source_id}.json`,
      sha256: digest,
      byte_size: byteSize,
      schema_digest: schemaDigestOf('evidence', item.kind, item.source_id),
      temporal_basis: item.published_at === undefined ? 'unknown' : 'disclosure',
      ...(item.published_at === undefined ? {} : { available_at: item.published_at, published_at: item.published_at }),
    })
  }

  assertPointInTime(temporalMode, input.as_of, inputs)
  enforceInputBudgets(limits, inputs)

  const inputFingerprint = sha256(stableStringify({
    protocol: ANALYSIS_PROTOCOL,
    task_id: input.task_id,
    question: input.question,
    instrument: input.instrument ?? null,
    purpose: input.purpose,
    horizon: input.horizon ?? null,
    depth: input.depth,
    as_of: input.as_of,
    data_cutoff: input.data_cutoff ?? null,
    temporal_mode: temporalMode,
    inputs: inputs.map((item) => ({
      source_ref: item.source_ref,
      sha256: item.sha256,
      schema_digest: item.schema_digest,
      temporal_basis: item.temporal_basis,
    })),
    datasets: datasets.map((item) => item.source),
    profiles: profiles.map((item) => ({ profile_id: item.ref.profile_id, created_at: item.ref.created_at })),
    evidence: evidence.map((item) => ({ source_id: item.source_id, hash: evidenceHash(item) })),
    prior_analysis_refs: input.prior_analysis_refs,
    constraints: input.constraints,
  }))
  const earliestRetention = retentionCandidates.length === 0 ? Number.POSITIVE_INFINITY : Math.min(...retentionCandidates)
  const expiresAt = Math.min(now + SNAPSHOT_TTL_MS, earliestRetention)

  const base = {
    analysis_id: analysisId,
    task_id: input.task_id,
    question: input.question,
    ...(input.instrument === undefined ? {} : { instrument: input.instrument }),
    purpose: input.purpose,
    ...(input.horizon === undefined ? {} : { horizon: input.horizon }),
    depth: input.depth,
    as_of: input.as_of,
    ...(input.data_cutoff === undefined ? {} : { data_cutoff: input.data_cutoff }),
    dataset_refs: datasets.map((item) => item.source),
    profile_refs: profiles.map((item) => ({ profile_id: item.ref.profile_id, created_at: item.ref.created_at })),
    evidence,
    prior_analysis_refs: [...input.prior_analysis_refs],
    constraints: input.constraints,
    input_fingerprint: inputFingerprint,
    created_at: now,
    expires_at: expiresAt,
    limitations: [] as string[],
  }
  const snapshotFile: SnapshotFileV2 = {
    schema_version: SNAPSHOT_SCHEMA_VERSION,
    ...base,
    temporal_mode: temporalMode,
    inputs,
  }
  const metadataText = JSON.stringify(snapshotFile)
  if (Buffer.byteLength(metadataText, 'utf8') > limits.metadata_hard_bytes) {
    throw new AnalysisError('analysis_snapshot_too_large', `快照元数据 ${Buffer.byteLength(metadataText, 'utf8')} 字节，超过硬上限 ${limits.metadata_hard_bytes}；减少输入或证据条数`)
  }

  const writtenDatasets = datasetFiles.length === 0
    ? undefined
    : await writeFiles(writer, session, inputsDir(analysisId, 'datasets'), datasetFiles, {
      ...(options.signal === undefined ? {} : { signal: options.signal }),
      what: '暂存 Dataset 副本失败',
    })
  const writtenProfiles = profileFiles.length === 0
    ? undefined
    : await writeFiles(writer, session, inputsDir(analysisId, 'profiles'), profileFiles, {
      ...(options.signal === undefined ? {} : { signal: options.signal }),
      what: '暂存 profile 副本失败',
    })
  const writtenEvidence = evidence.length === 0
    ? undefined
    : await writeFiles(writer, session, inputsDir(analysisId, 'evidence'), evidence.map((item) => ({
      name: `${item.source_id}.json`,
      content: JSON.stringify(item),
    })), {
      ...(options.signal === undefined ? {} : { signal: options.signal }),
      what: '暂存证据副本失败',
    })

  // The inputs directory is inputs/<kind>/<file>; resolve the shared parent without string slicing
  // (Windows paths use a backslash separator).
  const firstWritten = writtenDatasets?.[0]?.absolutePath ?? writtenProfiles?.[0]?.absolutePath ?? writtenEvidence?.[0]?.absolutePath
  const inputsAbsolute = firstWritten === undefined ? `${dir}/inputs` : dirname(dirname(firstWritten))

  const record: SnapshotRecord = {
    ...base,
    ...(v2 ? { schema_version: SNAPSHOT_SCHEMA_VERSION } : {}),
    temporal_mode: temporalMode,
    inputs,
    datasets,
    profiles,
    paths: { dir, inputs_dir: inputsAbsolute },
  }
  inputsDirs.set(analysisId, inputsAbsolute)

  // `snapshot.json` is the commit marker: inputs are on disk first, metadata last. A failed earlier
  // step leaves unreachable staged copies (visible in storage stats), never a loadable half-snapshot.
  const text = v2 ? metadataText : legacySnapshotText(record)
  await writeFiles(writer, session, dir, [{ name: SNAPSHOT_FILE, content: text }], {
    ...(options.signal === undefined ? {} : { signal: options.signal }),
    what: '写入 snapshot.json 失败',
  })
  return { record, ref: snapshotRef(analysisId) }
}

function legacySnapshotText(record: SnapshotRecord): string {
  const { schema_version: _schemaVersion, temporal_mode: _temporalMode, inputs: _inputs, ...legacy } = record
  return JSON.stringify(legacy)
}

/** Load a snapshot by ref and fail loudly when it is missing, corrupt or expired. */
export async function loadSnapshot(options: {
  reader: AnalysisFileWriter
  session: SessionLike
  analysisId: string
  signal?: AbortSignal
  now?: number
}): Promise<LoadedSnapshot> {
  const raw = await readJsonFile<unknown>(
    options.reader,
    options.session,
    `${analysisDir(options.analysisId)}/${SNAPSHOT_FILE}`,
    options.signal,
  )
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)
    || (raw as { analysis_id?: unknown }).analysis_id !== options.analysisId) {
    throw new AnalysisError('analysis_snapshot_invalid', `找不到分析快照 ${options.analysisId}（ref 可能已失效，或不属于本会话）`)
  }
  const now = options.now ?? Date.now()
  const expiresAt = (raw as { expires_at?: unknown }).expires_at
  if (typeof expiresAt === 'number' && expiresAt <= now) {
    throw new AnalysisError('analysis_snapshot_expired', `分析快照 ${options.analysisId} 已于 ${new Date(expiresAt).toISOString()} 过期；重新建快照再跑`)
  }
  if (schemaVersionOf(raw) === SNAPSHOT_SCHEMA_VERSION) {
    return await loadSnapshotV2(options.reader, options.session, options.analysisId, raw, options.signal)
  }
  return legacySnapshot(options.analysisId, raw)
}

async function loadSnapshotV2(
  reader: AnalysisFileWriter,
  session: SessionLike,
  analysisId: string,
  raw: unknown,
  signal?: AbortSignal,
): Promise<LoadedSnapshot> {
  const file = raw as SnapshotFileV2
  const issues = validateAgainstSchema(file, SNAPSHOT_FILE_V2_SCHEMA)
  if (issues.length > 0) {
    throw new AnalysisError('analysis_snapshot_corrupt', `快照 ${analysisId} 结构不合法：${issues.slice(0, 4).join('；')}`)
  }
  const metadataBytes = Buffer.byteLength(JSON.stringify(file), 'utf8')
  if (metadataBytes > SNAPSHOT_METADATA_HARD_BYTES) {
    throw new AnalysisError('analysis_snapshot_too_large', `快照 ${analysisId} 元数据 ${metadataBytes} 字节，超过硬上限 ${SNAPSHOT_METADATA_HARD_BYTES}`)
  }
  for (const input of file.inputs) {
    const content = await readJsonFile<unknown>(reader, session, input.path, signal)
    if (content === undefined) {
      throw new AnalysisError('analysis_snapshot_corrupt', `快照输入 ${input.source_ref} 缺失：${input.path}`)
    }
    const hashed = input.kind === 'profile' && content !== null && typeof content === 'object'
      ? (content as { profile?: unknown }).profile
      : content
    if (hashed === undefined) {
      throw new AnalysisError('analysis_snapshot_corrupt', `快照输入 ${input.source_ref} 内容缺 profile 字段：${input.path}`)
    }
    const { digest, byteSize } = canonicalHash(hashed)
    if (digest !== input.sha256 || byteSize !== input.byte_size) {
      throw new AnalysisError(
        'analysis_input_hash_mismatch',
        `输入 ${input.source_ref} 的内容与快照记录不一致（期望 ${input.sha256.slice(0, 12)}…/${input.byte_size} 字节，实际 ${digest.slice(0, 12)}…/${byteSize} 字节）；快照或暂存副本被改动过`,
      )
    }
  }
  let inputsDir = inputsDirs.get(analysisId)
  if (inputsDir === undefined && typeof reader.resolveWorkspacePath === 'function') {
    try {
      inputsDir = await reader.resolveWorkspacePath({ session, path: inputsRoot(analysisId), ...(signal === undefined ? {} : { signal }) })
    } catch {
      inputsDir = undefined
    }
  }
  const dir = analysisDir(analysisId)
  return {
    ...file,
    input_fingerprint: file.input_fingerprint,
    inputs: file.inputs,
    temporal_mode: file.temporal_mode,
    // Relative fallback matches `createSnapshot`: params-only modules never read `inputs/`, and a
    // host restart must not make their snapshots unrunnable.
    paths: { dir, inputs_dir: inputsDir ?? `${dir}/inputs` },
    legacy: false,
  }
}

function legacySnapshot(analysisId: string, raw: unknown): LoadedSnapshot {
  const file = raw as AnalysisSnapshot & { paths?: { inputs_dir?: unknown } }
  return {
    ...file,
    schema_version: 1,
    temporal_mode: 'ex_post',
    inputs: [],
    paths: {
      dir: analysisDir(analysisId),
      ...(typeof file.paths?.inputs_dir === 'string' ? { inputs_dir: file.paths.inputs_dir } : {}),
    },
    legacy: true,
  }
}

/** Coverage summary returned to the model: counts and ranges only, never rows. */
export function snapshotCoverage(record: SnapshotRecord): Record<string, unknown> {
  return {
    datasets: record.datasets.map((item) => ({
      dataset_id: item.source.dataset_id,
      row_count: item.row_count,
      columns: item.columns.length,
      time_axis: item.time_axis?.column ?? null,
    })),
    profiles: record.profiles.map((item) => ({ profile_id: item.ref.profile_id, dataset_id: item.ref.dataset_id })),
    evidence: record.evidence.length,
    as_of: record.as_of,
    data_cutoff: record.data_cutoff ?? null,
  }
}
