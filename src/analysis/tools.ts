/**
 * The `tools/analysis` family: six model-facing tools of the senior analyst.
 *
 * Every tool authorizes the caller through `src/tool-exec.ts` (preset identity, one implementation)
 * and returns refs plus bounded summaries. Raw rows never cross this boundary: they are staged into
 * the snapshot's `inputs/` and read only by the reviewed module inside the private interpreter.
 */
import type { Context } from '@deepseek-ai/cordis'

import { SAFE_RESULT_CHARS } from '../data-collector/describe.js'
import type { SessionLike, WorkspaceDatasetStore } from '../data-collector/store.js'
import { ANALYSIS_PRESET_IDS } from '../preset-ids.js'
import { authorizedSession, type AgentExecutionLike } from '../tool-exec.js'

import { analysisModuleById, listAnalysisModules, type AnalysisModuleEntry } from './registry.js'
import { artifactCredential, buildArtifactRecord, diffArtifacts, loadArtifact } from './artifact.js'
import {
  ANALYSIS_ARTIFACT_SCHEMA,
  ARTIFACT_MAX_CHARS,
  ARTIFACT_V2_SCHEMA,
  CREATE_SNAPSHOT_OUTPUT,
  EVENT_STUDY_FACTS_SCHEMA,
  SIMULATION_FACTS_SCHEMA,
  CREATE_SNAPSHOT_PARAMETERS,
  DESCRIBE_MODULE_OUTPUT,
  DESCRIBE_MODULE_PARAMETERS,
  HEADLINE_MAX_CHARS,
  LIST_MODULES_OUTPUT,
  LIST_MODULES_PARAMETERS,
  MAX_CLAIMS,
  MAX_SCENARIOS,
  READ_PROFILE_OUTPUT,
  READ_PROFILE_PARAMETERS,
  RUN_ANALYSIS_OUTPUT,
  RUN_ANALYSIS_PARAMETERS,
  STATEMENT_MAX_CHARS,
  SUBMIT_ANALYSIS_OUTPUT,
  THESIS_MAX_CHARS,
} from './schemas.js'
import { analysisRuntimeFrom, readRunIndex, runModuleOnSnapshot, type AnalysisRunIndex } from './runtime.js'
import { createSnapshot, loadSnapshot, snapshotCoverage, type CreateSnapshotInput } from './snapshot.js'
import {
  ARTIFACT_FILE,
  ARTIFACTS_DIR,
  REQUEST_FILE,
  RESULT_FILE,
  analysisContractV2Enabled,
  analysisDir,
  artifactRef,
  artifactRevisionFile,
  moduleRunDir,
  parseSnapshotRef,
  parseArtifactRef,
  readJsonFile,
  writeFiles,
  type AnalysisFileWriter,
} from './storage.js'
import {
  ANALYSIS_TOOL_NAMES,
  AnalysisError,
  type AnalysisArtifact,
  type AnalysisToolName,
  type ArtifactV2,
  type Calculation,
  type EventStudyFacts,
  type SimulationFacts,
  type CalculationV2,
  type EvidenceItem,
  type ModuleResult,
  type ModuleRunRecordV2,
} from './types.js'
import { bindCalculations, parseRunRef, validateAgainstSchema, validateArtifact, type RunBindingContext, type RunRequestFacts } from './validation.js'

type ToolRuntimeLike = { register(definition: unknown): () => void }

function render(_args: unknown, value: unknown): Array<{ type: 'text'; text: string }> {
  return [{ type: 'text', text: JSON.stringify(value) }]
}

interface ToolDefinition {
  readonly name: AnalysisToolName
  readonly description: string
  readonly parameters: Record<string, unknown>
  readonly output: { readonly schema: Record<string, unknown>; readonly render: typeof render }
  readonly execute: (args: Record<string, unknown>, exec: AgentExecutionLike) => Promise<Record<string, unknown>>
}

// ── argument normalization ─────────────────────────────────────────────────────────────────────

function text(value: unknown, field: string, maxLength = 400): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new AnalysisError('analysis_input_invalid', `${field} 必须是非空字符串`)
  }
  const trimmed = value.trim()
  if (trimmed.length > maxLength) throw new AnalysisError('analysis_input_invalid', `${field} 超过 ${maxLength} 字符`)
  return trimmed
}

function optionalText(value: unknown, field: string, maxLength = 400): string | undefined {
  if (value === undefined || value === null || value === '') return undefined
  return text(value, field, maxLength)
}

function recordOf(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function stringArray(value: unknown, field: string): string[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new AnalysisError('analysis_input_invalid', `${field} 必须是字符串数组`)
  }
  return value as string[]
}

function oneOf<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    throw new AnalysisError('analysis_input_invalid', `${field} 必须是 ${allowed.join(' / ')} 之一`)
  }
  return value as T
}

/** A params object is passed through untouched; an array or string is a bad request, not `{}`. */
function paramsOf(value: unknown): Record<string, unknown> {
  if (value === undefined || value === null) return {}
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new AnalysisError('analysis_input_invalid', 'params 必须是 JSON 对象（不能是数组或字符串）')
  }
  return value as Record<string, unknown>
}

function calculationRequestsOf(value: unknown): CalculationV2[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new AnalysisError('analysis_input_invalid', 'calculations 必须是数组')
  return value.map((item, index) => {
    const record = recordOf(item)
    return {
      calculation_id: text(record.calculation_id, `calculations[${index}].calculation_id`, 120),
      analysis_run_ref: text(record.analysis_run_ref, `calculations[${index}].analysis_run_ref`, 200),
      metric_key: text(record.metric_key, `calculations[${index}].metric_key`, 120),
      unit: text(record.unit, `calculations[${index}].unit`, 32),
      ...(optionalText(record.period, `calculations[${index}].period`, 64) === undefined ? {} : { period: String(record.period) }),
      ...(optionalText(record.display, `calculations[${index}].display`, 64) === undefined ? {} : { display: String(record.display) }),
      ...(record.assumption_source === undefined
        ? {}
        : { assumption_source: oneOf(record.assumption_source, ['user', 'dataset', 'evidence', 'model_assumption', 'default'] as const, `calculations[${index}].assumption_source`) }),
    }
  })
}

function methodsUsedOf(value: unknown): AnalysisArtifact['methods_used'] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new AnalysisError('analysis_input_invalid', 'methods_used 必须是数组')
  return value.map((item, index) => {
    const record = recordOf(item)
    return {
      module_id: text(record.module_id, `methods_used[${index}].module_id`, 64),
      module_version: text(record.module_version, `methods_used[${index}].module_version`, 32),
      ...(record.module_run_ids === undefined ? {} : { module_run_ids: stringArray(record.module_run_ids, `methods_used[${index}].module_run_ids`) }),
    }
  })
}

/** Dataset/profile refs arrive as objects or bare ids; only the id is used. */
function refId(value: unknown, field: 'dataset_id' | 'profile_id'): string {
  const raw = typeof value === 'string' ? value : recordOf(value)[field]
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new AnalysisError('analysis_snapshot_invalid', `${field} 缺失或为空`)
  }
  const id = raw.trim().split('/').at(-1) ?? ''
  if (!/^[A-Za-z0-9_-]{1,128}$/u.test(id)) throw new AnalysisError('analysis_snapshot_invalid', `${field} 不合法：${raw.slice(0, 80)}`)
  return id
}

function evidenceOf(value: unknown): EvidenceItem[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new AnalysisError('analysis_input_invalid', 'evidence 必须是数组')
  return value.map((item, index) => {
    const record = recordOf(item)
    return {
      source_id: text(record.source_id, `evidence[${index}].source_id`, 128),
      kind: oneOf(record.kind, ['filing', 'news', 'research', 'user_material'] as const, `evidence[${index}].kind`),
      title: text(record.title, `evidence[${index}].title`, 300),
      ...(optionalText(record.source, 'source', 200) === undefined ? {} : { source: String(record.source) }),
      ...(optionalText(record.published_at, 'published_at', 64) === undefined ? {} : { published_at: String(record.published_at) }),
      ...(optionalText(record.url, 'url', 2000) === undefined ? {} : { url: String(record.url) }),
      ...(optionalText(record.excerpt, 'excerpt', 2000) === undefined ? {} : { excerpt: String(record.excerpt) }),
      verification: oneOf(record.verification, ['verified_official', 'unverified', 'not_verified'] as const, `evidence[${index}].verification`),
    }
  })
}

// ── handlers ───────────────────────────────────────────────────────────────────────────────────

function createSnapshotInput(args: Record<string, unknown>): CreateSnapshotInput {
  return {
    task_id: text(args.task_id, 'task_id', 120),
    question: text(args.question, 'question', 2000),
    ...(optionalText(args.instrument, 'instrument', 120) === undefined ? {} : { instrument: String(args.instrument) }),
    purpose: oneOf(args.purpose, ['observe', 'research', 'holding_review'] as const, 'purpose'),
    ...(optionalText(args.horizon, 'horizon', 120) === undefined ? {} : { horizon: String(args.horizon) }),
    depth: oneOf(args.depth, ['quick', 'standard', 'deep'] as const, 'depth'),
    as_of: text(args.as_of, 'as_of', 64),
    ...(optionalText(args.data_cutoff, 'data_cutoff', 64) === undefined ? {} : { data_cutoff: String(args.data_cutoff) }),
    dataset_refs: (Array.isArray(args.dataset_refs) ? args.dataset_refs : []).map((item) => ({ dataset_id: refId(item, 'dataset_id') })),
    profile_refs: (Array.isArray(args.profile_refs) ? args.profile_refs : []).map((item) => ({ profile_id: refId(item, 'profile_id') })),
    evidence: evidenceOf(args.evidence),
    prior_analysis_refs: stringArray(args.prior_analysis_refs, 'prior_analysis_refs'),
    constraints: recordOf(args.constraints),
    ...(optionalText(args.temporal_mode, 'temporal_mode', 32) === undefined
      ? {}
      : { temporal_mode: oneOf(args.temporal_mode, ['as_known_then', 'ex_post'] as const, 'temporal_mode') }),
  }
}

function profileIdOf(ref: unknown): string {
  const raw = text(ref, 'profile_ref', 400)
  const id = raw.split('/').filter(Boolean).at(-1) ?? ''
  if (!/^[A-Za-z0-9_-]{1,128}$/u.test(id)) throw new AnalysisError('analysis_input_invalid', `profile_ref 不合法：${raw.slice(0, 80)}`)
  return id
}

function moduleSummary(entry: AnalysisModuleEntry): Record<string, unknown> {
  return {
    id: entry.manifest.id,
    version: entry.manifest.version,
    description: entry.manifest.description,
    capabilities: entry.manifest.capabilities,
    applicability: entry.manifest.applicability,
    limits: entry.manifest.limits,
  }
}

/** Serialized size by section, so a rejected artifact says which part to cut. */
function oversizedSection(artifact: SubmittedArtifact | AnalysisArtifact): string {
  const sections: Array<[string, unknown]> = [
    ['headline', artifact.headline],
    ['thesis', artifact.thesis],
    ['support_claims', artifact.support_claims],
    ['counter_claims', artifact.counter_claims],
    ['calculations', artifact.calculations],
    ['scenarios', artifact.scenarios],
    ['invalidation_conditions', artifact.invalidation_conditions],
    ['limitations', artifact.limitations],
  ]
  const sized = sections
    .map(([name, value]) => [name, JSON.stringify(value ?? null)?.length ?? 0] as const)
    .sort((a, b) => b[1] - a[1])
  return sized[0]?.[0] ?? 'artifact'
}

type SubmittedArtifact = Omit<AnalysisArtifact, 'calculations' | 'methods_used'> & {
  readonly calculations: readonly CalculationV2[]
  readonly methods_used: AnalysisArtifact['methods_used']
}

function artifactOf(args: Record<string, unknown>): SubmittedArtifact {
  return {
    analysis_id: text(args.analysis_id, 'analysis_id', 120),
    task_id: text(args.task_id, 'task_id', 120),
    snapshot_id: text(args.snapshot_id, 'snapshot_id', 120),
    status: oneOf(args.status, ['completed', 'partial', 'blocked'] as const, 'status'),
    evidence_level: oneOf(args.evidence_level, ['sufficient', 'limited', 'insufficient'] as const, 'evidence_level'),
    headline: typeof args.headline === 'string' ? args.headline : '',
    thesis: typeof args.thesis === 'string' ? args.thesis : '',
    support_claims: Array.isArray(args.support_claims) ? args.support_claims as AnalysisArtifact['support_claims'] : [],
    counter_claims: Array.isArray(args.counter_claims) ? args.counter_claims as AnalysisArtifact['counter_claims'] : [],
    alternative_explanations: stringArray(args.alternative_explanations, 'alternative_explanations'),
    contradictions: stringArray(args.contradictions, 'contradictions'),
    calculations: calculationRequestsOf(args.calculations),
    scenarios: Array.isArray(args.scenarios) ? args.scenarios : [],
    invalidation_conditions: stringArray(args.invalidation_conditions, 'invalidation_conditions'),
    unresolved_gaps: stringArray(args.unresolved_gaps, 'unresolved_gaps'),
    limitations: stringArray(args.limitations, 'limitations'),
    methods_used: methodsUsedOf(args.methods_used),
    peer_exchanges: Array.isArray(args.peer_exchanges) ? args.peer_exchanges as AnalysisArtifact['peer_exchanges'] : [],
    ...(optionalText(args.simulation_run_ref, 'simulation_run_ref', 200) === undefined
      ? {}
      : { simulation_run_ref: String(args.simulation_run_ref) }),
    ...(optionalText(args.event_study_run_ref, 'event_study_run_ref', 200) === undefined
      ? {}
      : { event_study_run_ref: String(args.event_study_run_ref) }),
  }
}

/**
 * Resolve a module-authored facts block from the cited run. The module owns the facts (simulation grade
 * or event-study sample size), so the host copies them instead of accepting values the model typed. A
 * run without the block cannot back the corresponding claim.
 */
async function factsFromRun<T extends { readonly [extra: string]: unknown }>(input: {
  analysisId: string
  runs: AnalysisRunIndex['runs']
  ref: string | undefined
  label: 'simulation' | 'event_study'
  schema: Readonly<Record<string, unknown>>
  readResult: RunBindingContext['readResult']
  pick: (result: ModuleResult) => T | undefined
}): Promise<T | undefined> {
  if (input.ref === undefined) return undefined
  const parsed = parseRunRef(input.ref)
  if (parsed === undefined || parsed.analysisId !== input.analysisId) {
    throw new AnalysisError('analysis_run_binding_mismatch', `${input.label}_run_ref 不属于本快照：${input.ref.slice(0, 160)}`)
  }
  const record = input.runs.find((item) => item.module_run_id === parsed.moduleRunId)
  if (record === undefined) {
    throw new AnalysisError('analysis_run_not_found', `${input.label}_run_ref 引用的 run ${parsed.moduleRunId} 不在 run.json 索引里`)
  }
  if (!['completed', 'partial', 'blocked'].includes(record.status)) {
    throw new AnalysisError('analysis_run_binding_mismatch', `${input.label}_run_ref 引用的 run 状态是 ${record.status}，没有可复核的结果`)
  }
  const result = await input.readResult(record)
  const facts = result === undefined ? undefined : input.pick(result)
  if (facts === undefined) {
    throw new AnalysisError('analysis_run_binding_mismatch', `run ${parsed.moduleRunId} 的结果里没有 ${input.label} 块：引用它不能给结论提供对应事实`)
  }
  const issues = validateAgainstSchema(facts, input.schema)
  if (issues.length > 0) {
    throw new AnalysisError('analysis_output_invalid', `run 的 ${input.label} 块不符合契约（${issues.length} 条）：${issues.slice(0, 4).join('；')}`)
  }
  return { ...facts, analysis_run_ref: input.ref }
}

function resolveSimulationFacts(input: {
  analysisId: string
  runs: AnalysisRunIndex['runs']
  ref: string | undefined
  readResult: RunBindingContext['readResult']
}): Promise<SimulationFacts | undefined> {
  return factsFromRun({
    ...input,
    label: 'simulation',
    schema: SIMULATION_FACTS_SCHEMA,
    pick: (result) => result.simulation,
  })
}

function resolveEventStudyFacts(input: {
  analysisId: string
  runs: AnalysisRunIndex['runs']
  ref: string | undefined
  readResult: RunBindingContext['readResult']
}): Promise<EventStudyFacts | undefined> {
  return factsFromRun({
    ...input,
    label: 'event_study',
    schema: EVENT_STUDY_FACTS_SCHEMA,
    pick: (result) => result.event_study,
  })
}

/**
 * The read side of the run index for `submit_analysis`: results and request params are loaded once per
 * cited run, and only through the store seam (no absolute paths, no module code).
 */
function runBindingContext(
  store: AnalysisFileWriter,
  session: SessionLike,
  analysisId: string,
  index: AnalysisRunIndex,
  signal?: AbortSignal,
): RunBindingContext {
  const results = new Map<string, Promise<ModuleResult | undefined>>()
  const requests = new Map<string, Promise<RunRequestFacts | undefined>>()
  const resultPath = (record: ModuleRunRecordV2): string =>
    record.result_ref === undefined
      ? `${moduleRunDir(analysisId, record.module_run_id)}/${RESULT_FILE}`
      : `${analysisDir(analysisId)}/${record.result_ref}`
  return {
    analysis_id: analysisId,
    runs: index.runs,
    readResult(record) {
      const key = record.module_run_id
      const pending = results.get(key)
      if (pending !== undefined) return pending
      const loaded = (async () => {
        const stored = await readJsonFile<{ ok?: boolean; result?: ModuleResult }>(
          store, session, resultPath(record), signal,
        )
        return stored?.result
      })()
      results.set(key, loaded)
      return loaded
    },
    readRequest(record) {
      const key = record.module_run_id
      const pending = requests.get(key)
      if (pending !== undefined) return pending
      const loaded = (async () => {
        const stored = await readJsonFile<RunRequestFacts>(
          store, session, `${moduleRunDir(analysisId, record.module_run_id)}/${REQUEST_FILE}`, signal,
        )
        return stored
      })()
      requests.set(key, loaded)
      return loaded
    },
  }
}

// ── revision append ───────────────────────────────────────────────────────────────────────────

/**
 * Append one accepted artifact: write the immutable revision first, then refresh `artifact.json`.
 * A `createIfAbsent` collision means another writer took this revision; reload once and retry, and
 * if the latest pointer still points at the same revision the conflict is reported, never overwritten.
 */
async function appendArtifactRevision(input: {
  store: AnalysisFileWriter
  session: SessionLike
  analysisId: string
  artifact: AnalysisArtifact
  signal?: AbortSignal
  now: number
}): Promise<{ record: ArtifactV2; ref: string }> {
  const { store, session, analysisId, artifact } = input
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const previous = await loadArtifact(store, session, analysisId, input.signal)
    const continues = previous !== undefined && !previous.legacy
    const revision = continues ? previous.revision + 1 : 1
    const record = buildArtifactRecord({
      analysisId,
      revision,
      ...(continues ? { supersedes: artifactRef(analysisId, previous.revision) } : {}),
      artifact,
      changes: continues ? diffArtifacts(previous.artifact, artifact) : [],
      createdAt: input.now,
    })
    const schemaIssues = validateAgainstSchema(record, ARTIFACT_V2_SCHEMA)
    if (schemaIssues.length > 0) {
      throw new AnalysisError('analysis_output_invalid', `产物不符合 Artifact V2 落盘契约：${schemaIssues.slice(0, 4).join('；')}`)
    }
    try {
      await writeFiles(store, session, `${analysisDir(analysisId)}/${ARTIFACTS_DIR}`, [{
        name: artifactRevisionFile(revision),
        content: JSON.stringify(record),
      }], {
        ...(input.signal === undefined ? {} : { signal: input.signal }),
        conflictCode: 'analysis_artifact_revision_conflict',
        what: `写入 artifacts/rev-${revision}.json 失败`,
      })
      await writeFiles(store, session, analysisDir(analysisId), [{
        name: ARTIFACT_FILE,
        content: JSON.stringify(record),
      }], {
        ...(input.signal === undefined ? {} : { signal: input.signal }),
        overwrite: true,
        what: '刷新 artifact.json 失败',
      })
      return { record, ref: artifactRef(analysisId, revision) }
    } catch (error) {
      if (attempt === 0 && error instanceof AnalysisError && error.code === 'analysis_artifact_revision_conflict') continue
      throw error
    }
  }
  throw new AnalysisError('analysis_artifact_revision_conflict', '产物 revision 写入冲突：同一 analysis 的并发提交占用了该 revision，请重试')
}

// ── registration ──────────────────────────────────────────────────────────────────────────────

export interface AnalysisToolDeps {
  readonly ctx: Context
  readonly store: WorkspaceDatasetStore
  readonly now?: () => number
}

export function registerAnalysisTools(deps: AnalysisToolDeps): void {
  const { ctx, store } = deps
  const now = deps.now ?? (() => Date.now())
  const tools = ctx.get('tools') as ToolRuntimeLike | undefined
  if (!tools) return
  const authorize = (exec: AgentExecutionLike, tool: AnalysisToolName): SessionLike =>
    authorizedSession(ctx, exec, tool, ANALYSIS_PRESET_IDS)

  const definitions: ToolDefinition[] = [
    {
      name: 'create_analysis_snapshot',
      description:
        '冻结本次分析的输入版本：把 Dataset / profile / 证据引用连同研究问题、口径与时间点打包成不可变快照，'
        + '返回 snapshot 引用与到期时间。分析前必须先建快照；快照只存引用与摘要，不包含原始数据行。'
        + '事件研究或历史回测用 temporal_mode=as_known_then 显式声明“只用当时可知的信息”（缺省 ex_post）。',
      parameters: CREATE_SNAPSHOT_PARAMETERS,
      output: { schema: CREATE_SNAPSHOT_OUTPUT, render },
      async execute(args, exec) {
        const session = authorize(exec, 'create_analysis_snapshot')
        const input = createSnapshotInput(args)
        const { record, ref } = await createSnapshot({
          reader: store,
          writer: store,
          session,
          input,
          ...(exec.signal === undefined ? {} : { signal: exec.signal }),
          now: now(),
        })
        return {
          analysis_snapshot_ref: ref,
          analysis_id: record.analysis_id,
          input_fingerprint: record.input_fingerprint,
          expires_at: new Date(record.expires_at).toISOString(),
          coverage: snapshotCoverage(record),
          limitations: [...record.limitations],
        }
      },
    },
    {
      name: 'read_profile',
      description:
        '读取一份数据档案（profile）的有界事实：行数、列、缺失、分布摘要与时间事实。用于判断这份数据能不能支撑结论；'
        + '不返回原始数据行，超预算时返回小回执与收窄提示。',
      parameters: READ_PROFILE_PARAMETERS,
      output: { schema: READ_PROFILE_OUTPUT, render },
      async execute(args, exec) {
        const session = authorize(exec, 'read_profile')
        const profileId = profileIdOf(args.profile_ref)
        const loaded = await store.readProfile({
          session,
          profile_id: profileId,
          ...(exec.signal === undefined ? {} : { signal: exec.signal }),
        })
        const columnsOfInterest = stringArray(args.columns_of_interest, 'columns_of_interest')
        const profile = loaded.profile as unknown as Record<string, unknown>
        const facts: Record<string, unknown> = columnsOfInterest.length === 0
          ? profile
          : Object.fromEntries(Object.entries(profile).filter(([key]) => key === 'row_count' || key === 'quality' || columnsOfInterest.includes(key)))
        const factsText = JSON.stringify(facts)
        if (factsText.length > SAFE_RESULT_CHARS) {
          return {
            profile_ref: loaded.ref.artifact_ref,
            columns: [...loaded.profile.columns],
            facts: { row_count: loaded.profile.row_count, quality: loaded.profile.quality },
            hint: `profile 事实 ${factsText.length} 字符，超过单次回执预算 ${SAFE_RESULT_CHARS}：用 columns_of_interest 收窄后再读`,
          }
        }
        return {
          profile_ref: loaded.ref.artifact_ref,
          columns: [...loaded.profile.columns],
          facts,
        }
      },
    },
    {
      name: 'list_analysis_modules',
      description:
        '列出当前可用的受控分析模块：id、版本、能力、适用条件与数据要求。选模块前先看这张表，不要凭记忆假定存在某个模块。',
      parameters: LIST_MODULES_PARAMETERS,
      output: { schema: LIST_MODULES_OUTPUT, render },
      async execute(_args, exec) {
        authorize(exec, 'list_analysis_modules')
        return { modules: listAnalysisModules().map((entry) => moduleSummary(entry)) }
      },
    },
    {
      name: 'describe_analysis_module',
      description:
        '查看单个分析模块的完整输入输出契约、假设与限制。参数必须符合模块声明的输入结构，否则运行会被拒绝。',
      parameters: DESCRIBE_MODULE_PARAMETERS,
      output: { schema: DESCRIBE_MODULE_OUTPUT, render },
      async execute(args, exec) {
        authorize(exec, 'describe_analysis_module')
        const moduleId = text(args.module_id, 'module_id', 64)
        const entry = analysisModuleById(moduleId)
        if (entry === undefined) {
          throw new AnalysisError('analysis_module_not_found', `没有登记名为 ${moduleId} 的分析模块；先调用 list_analysis_modules 看可用清单`)
        }
        return {
          module_id: entry.manifest.id,
          version: entry.manifest.version,
          input_schema: entry.manifest.input_schema,
          output_schema: entry.manifest.output_schema,
          required_fields: entry.manifest.required_fields,
          assumptions: entry.manifest.assumptions,
          capabilities: entry.manifest.capabilities,
          temporal_aware: entry.manifest.temporal_aware,
          limits: entry.manifest.limits,
        }
      },
    },
    {
      name: 'run_analysis',
      description:
        '在快照上运行一个分析模块，返回 analysis_run_ref、指标、方法日志、输出引用与校验结论；提交产物时用它绑定计算。'
        + '同一快照内输入、参数、模块代码与运行时都不变时才复用（复用也会写一条 reused_from 记录）；'
        + '模块未声明的能力（如读数据集）会在运行前被拒绝。',
      parameters: RUN_ANALYSIS_PARAMETERS,
      output: { schema: RUN_ANALYSIS_OUTPUT, render },
      async execute(args, exec) {
        const session = authorize(exec, 'run_analysis')
        const analysisId = parseSnapshotRef(args.analysis_snapshot_ref)
        const snapshot = await loadSnapshot({
          reader: store,
          session,
          analysisId,
          ...(exec.signal === undefined ? {} : { signal: exec.signal }),
          now: now(),
        })
        const moduleId = text(args.module_id, 'module_id', 64)
        const module = analysisModuleById(moduleId)
        if (module === undefined) {
          throw new AnalysisError('analysis_module_not_found', `没有登记名为 ${moduleId} 的分析模块；先调用 list_analysis_modules 看可用清单`)
        }
        const outcome = await runModuleOnSnapshot({
          writer: store,
          runtime: analysisRuntimeFrom(ctx),
          session,
          snapshot,
          module,
          params: paramsOf(args.params),
          ...(exec.signal === undefined ? {} : { signal: exec.signal }),
          now: now(),
        })
        return { ...outcome }
      },
    },
    {
      name: 'submit_analysis',
      description:
        '提交最终分析产物：结论、正反论据、替代解释、失效条件与数字锚点。calculations 只填 analysis_run_ref、'
        + 'metric_key 与 unit，数值由宿主从该 run 的结果里取；结论里的每个数字必须能追到锚点或 run 指标。'
        + '缺失效条件、引用不存在、run 绑定不成立、claim 类型/因果强度不成立或数字无来源会被拒绝，警告级问题会让'
        + '引用事件研究时再用 event_study_run_ref 指向同一 run，宿主复制事件窗、有效样本、因果强度与审计事实；'
        + '单事件或零样本却写强因果/过度断言会被拒绝。每次接受生成一个不可变 revision，回执的 analysis_ref 带 @版本并附'
        + ' credential（revision、artifact_hash、状态、方法、PIT 模式、缺口数、模拟等级、事件样本数），把它原样转述给主 Agent。',
      parameters: ANALYSIS_ARTIFACT_SCHEMA,
      output: { schema: SUBMIT_ANALYSIS_OUTPUT, render },
      async execute(args, exec) {
        const session = authorize(exec, 'submit_analysis')
        const submitted = artifactOf(args)
        const serialized = JSON.stringify(submitted)
        if (serialized.length > ARTIFACT_MAX_CHARS) {
          throw new AnalysisError(
            'analysis_result_too_large',
            `产物 ${serialized.length} 字符，超过 ${ARTIFACT_MAX_CHARS} 上限；先压缩 ${oversizedSection(submitted)} 再重发（上限：headline ${HEADLINE_MAX_CHARS} / thesis ${THESIS_MAX_CHARS} / 单条 statement ${STATEMENT_MAX_CHARS} / claims ${MAX_CLAIMS} / scenarios ${MAX_SCENARIOS}）`,
          )
        }
        // §11.4 Tier 1 covers "schema mismatch" too: the artifact schema is the contract the model
        // reads, so an undeclared field or an over-long claim list must be rejected here, not ignored.
        const schemaIssues = validateAgainstSchema(submitted, ANALYSIS_ARTIFACT_SCHEMA)
        if (schemaIssues.length > 0) {
          throw new AnalysisError(
            'analysis_validation_failed',
            `产物不符合 artifact schema（${schemaIssues.length} 条）：${schemaIssues.slice(0, 6).join('；')}`,
          )
        }
        const analysisId = parseArtifactRef(`analysis_artifact:${submitted.analysis_id}`)
        if (submitted.snapshot_id !== submitted.analysis_id) {
          throw new AnalysisError('analysis_snapshot_invalid', 'snapshot_id 必须等于建快照时返回的 analysis_id')
        }
        const snapshot = await loadSnapshot({
          reader: store,
          session,
          analysisId,
          ...(exec.signal === undefined ? {} : { signal: exec.signal }),
          now: now(),
        })
        if (snapshot.legacy && analysisContractV2Enabled()) {
          throw new AnalysisError('analysis_snapshot_legacy', '这是 V1 快照：只读兼容，不能提交新产物；请重建 V2 快照后重跑')
        }
        // Calculation V2: the value comes from the cited run, never from the submitted text.
        const runs = await readRunIndex(store, session, analysisId, exec.signal)
        const runContext = runBindingContext(store, session, analysisId, runs, exec.signal)
        const binding = await bindCalculations(submitted.calculations, runContext, submitted.methods_used)
        if (binding.issues.length > 0) {
          const first = binding.issues[0]
          throw new AnalysisError(
            first.code,
            `Calculation 与 run 绑定未通过（${binding.issues.length} 条）：${binding.issues.slice(0, 4).map((issue) => issue.detail).join('；')}`,
          )
        }
        // M5 G5: the simulation credential is copied from the cited run, never typed by the model.
        // M5 G5 / M6 G6: simulation and event-study facts are copied from the cited runs, never typed
        // by the model.
        const simulation = await resolveSimulationFacts({
          analysisId,
          runs: runs.runs,
          ref: submitted.simulation_run_ref,
          readResult: runContext.readResult,
        })
        const eventStudy = await resolveEventStudyFacts({
          analysisId,
          runs: runs.runs,
          ref: submitted.event_study_run_ref,
          readResult: runContext.readResult,
        })
        const artifact: AnalysisArtifact = {
          ...submitted,
          calculations: binding.calculations as readonly Calculation[],
          ...(simulation === undefined ? {} : { simulation }),
          ...(eventStudy === undefined ? {} : { event_study: eventStudy }),
        }
        const validation = validateArtifact(artifact, snapshot)
        if (validation.tier1.length > 0) {
          // The reserved codes exist for exactly these gates; a generic validation error would hide
          // which hard rule failed (peer budget §5.6-2, simulation overclaim §4-8).
          const budget = validation.tier1.find((issue) => issue.code === 'peer_budget_exhausted')
          if (budget !== undefined) throw new AnalysisError('analysis_peer_budget_exhausted', budget.detail)
          const overclaim = validation.tier1.find((issue) => issue.code === 'simulation_overclaim')
          if (overclaim !== undefined) throw new AnalysisError('analysis_simulation_overclaim', overclaim.detail)
          const eventOverclaim = validation.tier1.find((issue) => issue.code === 'event_overclaim')
          if (eventOverclaim !== undefined) throw new AnalysisError('analysis_event_overclaim', eventOverclaim.detail)
          throw new AnalysisError(
            'analysis_validation_failed',
            `产物未通过硬校验（${validation.tier1.length} 条）：${validation.tier1.slice(0, 6).map((issue) => `${issue.code} ${issue.detail}`).join('；')}`,
          )
        }
        const downgraded = validation.tier2.length > 0 && artifact.status === 'completed' ? 'partial' : artifact.status
        const persisted: AnalysisArtifact = {
          ...artifact,
          status: downgraded,
          validation: {
            status: validation.tier2.length > 0 ? 'warning' : 'pass',
            issues: [...validation.tier1, ...validation.tier2, ...validation.tier3],
          },
        }
        const { record, ref } = await appendArtifactRevision({
          store,
          session,
          analysisId,
          artifact: persisted,
          ...(exec.signal === undefined ? {} : { signal: exec.signal }),
          now: now(),
        })
        // Plan §3.3/R-07: the host guarantees the credential fields; whether the final answer repeats
        // them is model discipline, not something a host check can see.
        return {
          analysis_ref: ref,
          status: 'accepted',
          validation: record.validation,
          credential: artifactCredential({
            artifactRef: ref,
            record,
            temporalMode: snapshot.temporal_mode,
            ...(snapshot.data_cutoff === undefined ? {} : { dataCutoff: snapshot.data_cutoff }),
          }),
        }
      },
    },
  ]

  for (const definition of definitions) {
    ctx.effect(() => tools.register(definition), `capital-generation.tool(${definition.name})`)
  }
}

export { ANALYSIS_TOOL_NAMES }
