/**
 * Analysis execution: build the module request, run it under the private interpreter, validate the
 * result and persist it.
 *
 * Three gates are enforced here rather than in the worker, because they are the host's facts:
 *  - concurrency: at most two analysis processes globally, one module run at a time per snapshot;
 *  - queueing: a run that waits longer than `ANALYSIS_QUEUE_WAIT_MS` fails as `analysis_queue_timeout`
 *    and an already-aborted call never starts a process;
 *  - lifecycle: every run has a terminal row in `run.json` written *before* the error is thrown, so a
 *    timeout or cancellation can be audited afterwards instead of vanishing.
 */
import type { Context } from '@deepseek-ai/cordis'

import type { SessionLike } from '../data-collector/store.js'

import { moduleCodeFacts, type AnalysisModuleEntry } from './registry.js'
import { ANALYSIS_QUEUE_WAIT_MS, MODULE_DEFAULT_LIMITS } from './schemas.js'
import {
  REQUEST_FILE,
  RESULT_FILE,
  RUN_FILE,
  analysisContractV2Enabled,
  analysisDir,
  moduleRunDir,
  newModuleRunId,
  readJsonFile,
  runRef,
  writeFiles,
  type AnalysisFileWriter,
} from './storage.js'
import {
  ANALYSIS_ERROR_CODES,
  ANALYSIS_PROTOCOL,
  AnalysisError,
  WORKER_PROTOCOL_VERSION,
  type AnalysisErrorCode,
  type DatasetRefLike,
  type EvidenceItem,
  type ModuleResult,
  type ModuleRunRecordV2,
  type ProfileRefLike,
  type RunStatus,
  type TemporalMode,
} from './types.js'
import { validateAgainstSchema, validateModuleResult } from './validation.js'
import { createHash } from 'node:crypto'
import { dirname } from 'node:path'
import { stableStringify } from './snapshot.js'

/** Runtime facts that identify the interpreter; part of `run_fingerprint`. */
export interface AnalysisRuntimeIdentity {
  readonly python_version: string
  readonly packs?: Readonly<Record<string, string>>
}

/** The slice of `pythonRuntime` the analysis family uses. Resolved per call, never memoized. */
export interface AnalysisRuntimeLike {
  runAnalysisModule(options: {
    moduleDir: string
    entrypoint: string
    runDir: string
    inputsDir: string
    capabilities: readonly string[]
    limits: { max_input_rows: number; max_output_bytes: number; max_log_bytes: number }
    timeoutMs: number
    signal?: AbortSignal
  }): Promise<{ result: unknown; pythonVersion: string; durationMs: number }>
  /** Optional: test doubles omit it, and their fingerprints then use the `unknown` runtime. */
  analysisRuntimeIdentity?(): Promise<AnalysisRuntimeIdentity>
}

interface AnalysisRuntimeService extends AnalysisRuntimeLike {
  runAnalysisModule: AnalysisRuntimeLike['runAnalysisModule']
}

/**
 * Resolve the runtime service at call time: the row is opt-in and the pack may be missing, so a
 * boot-time lookup would either hide the tools or fail the plugin. Missing runtime is reported with
 * the same install hint as the data capabilities.
 */
export function analysisRuntimeFrom(ctx: Context): AnalysisRuntimeLike {
  const managerOf = (): AnalysisRuntimeService | undefined => {
    const manager = ctx.get('pythonRuntime') as AnalysisRuntimeService | undefined
    return manager !== undefined && typeof manager.runAnalysisModule === 'function' ? manager : undefined
  }
  const notReady = (): never => {
    throw new AnalysisError(
      'analysis_runtime_not_ready',
      '私有 Python 运行时未加载（python-runtime 行未启用或尚未装配）；请在插件设置 → 分析环境里安装 base pack',
    )
  }
  return {
    async runAnalysisModule(options) {
      const manager = managerOf() ?? notReady()
      return await manager.runAnalysisModule(options)
    },
    async analysisRuntimeIdentity() {
      const manager = managerOf() ?? notReady()
      if (typeof manager.analysisRuntimeIdentity !== 'function') return { python_version: 'unknown' }
      return await manager.analysisRuntimeIdentity()
    },
  }
}

/** Global cap: the private interpreter is heavy and the machine is shared with the DSH host. */
const MAX_CONCURRENT_ANALYSES = 2
let activeAnalyses = 0

interface SlotWaiter {
  readonly grant: () => void
  readonly reject: (error: AnalysisError) => void
}

const waiting: SlotWaiter[] = []

const cancelledError = (): AnalysisError => new AnalysisError('analysis_cancelled', '调用已被取消，未启动分析进程')
const queueTimeoutError = (): AnalysisError =>
  new AnalysisError('analysis_queue_timeout', '排队超时：执行槽位被占满，等待超过上限；稍后重试或缩小分析范围')

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted === true) throw cancelledError()
}

function acquireAnalysisSlot(deadline: number, signal: AbortSignal | undefined): Promise<() => void> {
  throwIfAborted(signal)
  if (activeAnalyses < MAX_CONCURRENT_ANALYSES && waiting.length === 0) {
    activeAnalyses += 1
    return Promise.resolve(releaseAnalysisSlot)
  }
  const remaining = deadline - Date.now()
  if (remaining <= 0) return Promise.reject(queueTimeoutError())
  return new Promise<() => void>((resolve, reject) => {
    let settled = false
    const cleanup = (): void => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
    const removeWaiter = (): void => {
      const index = waiting.indexOf(waiter)
      if (index >= 0) waiting.splice(index, 1)
    }
    const settle = (error?: AnalysisError): void => {
      if (settled) return
      settled = true
      cleanup()
      if (error === undefined) resolve(releaseAnalysisSlot)
      else reject(error)
    }
    const waiter: SlotWaiter = {
      // The release path reserves the slot before granting it, so two releases cannot oversubscribe.
      grant: () => settle(),
      reject: (error) => { removeWaiter(); settle(error) },
    }
    const timer = setTimeout(() => { removeWaiter(); settle(queueTimeoutError()) }, remaining)
    const onAbort = (): void => { removeWaiter(); settle(cancelledError()) }
    signal?.addEventListener('abort', onAbort, { once: true })
    waiting.push(waiter)
  })
}

function releaseAnalysisSlot(): void {
  activeAnalyses -= 1
  const next = waiting.shift()
  if (next !== undefined) {
    activeAnalyses += 1
    next.grant()
  }
}

/** One run per snapshot at a time; the tail is kept so later runs queue instead of interleaving. */
const snapshotTails = new Map<string, Promise<unknown>>()

async function withSnapshotLock<T>(
  analysisId: string,
  deadline: number,
  signal: AbortSignal | undefined,
  run: () => Promise<T>,
): Promise<T> {
  const tail = snapshotTails.get(analysisId) ?? Promise.resolve()
  let releaseQueue!: () => void
  const mine = new Promise<void>((resolve) => { releaseQueue = resolve })
  const chained = tail.then(() => mine)
  snapshotTails.set(analysisId, chained)
  try {
    throwIfAborted(signal)
    const remaining = deadline - Date.now()
    if (remaining <= 0) throw queueTimeoutError()
    await new Promise<void>((resolve, reject) => {
      let settled = false
      const cleanup = (): void => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
      }
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        cleanup()
        reject(queueTimeoutError())
      }, remaining)
      const onAbort = (): void => {
        if (settled) return
        settled = true
        cleanup()
        reject(cancelledError())
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      tail.then(
        () => { if (!settled) { settled = true; cleanup(); resolve() } },
        () => { if (!settled) { settled = true; cleanup(); resolve() } },
      )
    })
    return await run()
  } finally {
    releaseQueue()
    if (snapshotTails.get(analysisId) === chained) snapshotTails.delete(analysisId)
  }
}

/** Test-only: reset the concurrency counters between cases. */
export function resetAnalysisRuntimeState(): void {
  activeAnalyses = 0
  waiting.length = 0
  snapshotTails.clear()
}

/** One row per `module_run_id` in `run.json`; the row moves queued/running → terminal, never deleted. */
export interface AnalysisRunIndex {
  readonly schema_version?: 2
  readonly analysis_id: string
  readonly input_fingerprint: string
  readonly runs: readonly ModuleRunRecordV2[]
}

/** The slice of a snapshot a run needs; both a freshly created record and a loaded V2 snapshot fit. */
export interface RunnableSnapshot {
  readonly analysis_id: string
  readonly task_id: string
  readonly as_of: string
  readonly dataset_refs: readonly DatasetRefLike[]
  readonly profile_refs: readonly ProfileRefLike[]
  readonly evidence: readonly EvidenceItem[]
  readonly input_fingerprint: string
  readonly temporal_mode?: TemporalMode
  readonly data_cutoff?: string
  readonly paths: { readonly inputs_dir?: string }
  readonly legacy?: boolean
}

export interface RunModuleOptions {
  writer: AnalysisFileWriter
  runtime: AnalysisRuntimeLike
  session: SessionLike
  snapshot: RunnableSnapshot
  module: AnalysisModuleEntry
  params: Readonly<Record<string, unknown>>
  signal?: AbortSignal
  now?: number
  /** Injectable clock and queue budget: tests need deterministic timestamps without sleeping 120s. */
  clock?: () => number
  queueWaitMs?: number
}

export interface RunModuleOutcome {
  readonly analysis_run_ref: string
  readonly module_id: string
  readonly module_version: string
  readonly module_code_hash: string
  readonly status: ModuleResult['status']
  readonly summary: string
  readonly metrics: Record<string, unknown>
  readonly assumptions: readonly string[]
  readonly methodology: readonly string[]
  readonly limitations: readonly string[]
  readonly data_gaps: readonly string[]
  readonly output_refs: readonly string[]
  readonly sensitivity: Readonly<Record<string, unknown>>
  readonly simulation?: ModuleResult['simulation']
  readonly event_study?: ModuleResult['event_study']
  readonly validation: { readonly status: 'pass' | 'warning'; readonly issues: readonly unknown[] }
  readonly reused: boolean
}

interface RunRecordBase {
  readonly module_run_id: string
  readonly analysis_id: string
  readonly snapshot_id: string
  readonly module_id: string
  readonly module_version: string
  readonly module_code_hash: string
  readonly worker_protocol_version: typeof WORKER_PROTOCOL_VERSION
  readonly params_digest: string
  readonly run_fingerprint: string
}

function digest(value: unknown): string {
  return createHash('sha256').update(stableStringify(value), 'utf8').digest('hex')
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new AnalysisError('analysis_snapshot_invalid', `快照缺少 ${field}（快照文件被改动过？）`)
  }
  return value
}

function runtimeIdentityKey(identity: AnalysisRuntimeIdentity | undefined): string {
  if (identity === undefined) return 'unknown'
  const packs = Object.entries(identity.packs ?? {}).sort(([left], [right]) => left.localeCompare(right))
  return `${identity.python_version}|${packs.map(([name, version]) => `${name}@${version}`).join(',')}`
}

function runtimeFacts(identity: AnalysisRuntimeIdentity | undefined, pythonVersion: string | undefined): Readonly<Record<string, string | null>> {
  return {
    python: pythonVersion ?? identity?.python_version ?? null,
    pack_base: identity?.packs?.base ?? null,
  }
}

/** `required_fields` names a request path; a manifest can require one, the host checks it pre-run. */
function missingRequiredFields(
  fields: readonly string[],
  request: { task_id: string; as_of: string; inputs: { datasets: readonly unknown[]; profiles: readonly unknown[]; evidence: readonly unknown[] }; params: Readonly<Record<string, unknown>> },
): string[] {
  const valueOf = (field: string): unknown => {
    if (field === 'task_id') return request.task_id
    if (field === 'as_of') return request.as_of
    if (field.startsWith('inputs.')) return request.inputs[field.slice('inputs.'.length) as 'datasets' | 'profiles' | 'evidence']
    return request.params[field.slice('params.'.length)]
  }
  const missing: string[] = []
  for (const field of fields) {
    const value = valueOf(field)
    const empty = value === undefined || value === null || (typeof value === 'string' && value.trim() === '')
      || (Array.isArray(value) && value.length === 0)
    if (empty) missing.push(field)
  }
  return missing
}

/** `run.json` is rewritten whole by the store seam; rows are matched by `module_run_id`. */
function upsertRun(index: AnalysisRunIndex, record: ModuleRunRecordV2): AnalysisRunIndex {
  const runs = index.runs.filter((item) => item.module_run_id !== record.module_run_id)
  return { schema_version: 2, analysis_id: index.analysis_id, input_fingerprint: index.input_fingerprint, runs: [...runs, record] }
}

function statusForFlowError(code: AnalysisErrorCode): RunStatus {
  if (code === 'analysis_timeout' || code === 'analysis_queue_timeout') return 'timed_out'
  if (code === 'analysis_cancelled') return 'cancelled'
  return 'failed'
}

function stripCode(message: string, code: string): string {
  return message.startsWith(`${code}: `) ? message.slice(code.length + 2) : message
}

/** The error a caller sees must name the run, so its terminal row can be found after the fact. */
function withRunRef(error: AnalysisError, ref: string): AnalysisError {
  return new AnalysisError(error.code, `${stripCode(error.message, error.code)}（run ${ref}）`)
}

/** Run one registered module against a loaded snapshot, with reuse keyed by `run_fingerprint`. */
export async function runModuleOnSnapshot(options: RunModuleOptions): Promise<RunModuleOutcome> {
  const { writer, runtime, session, snapshot, module } = options
  const clock = options.clock ?? Date.now
  const manifest = module.manifest

  if (snapshot.legacy === true && analysisContractV2Enabled()) {
    throw new AnalysisError('analysis_snapshot_legacy', '这是 V1 快照：只读兼容，不能再运行；请用同一批输入重建 V2 快照')
  }
  const inputsDir = snapshot.paths.inputs_dir
  if (typeof inputsDir !== 'string' || inputsDir === '') {
    throw new AnalysisError('analysis_snapshot_invalid', `快照 ${snapshot.analysis_id} 的暂存输入目录无法定位；重建快照后再跑`)
  }
  if (!manifest.roles.includes('senior_analyst')) {
    throw new AnalysisError('analysis_module_not_applicable', `模块 ${manifest.id} 未声明 senior_analyst 角色`)
  }
  // Row-level PIT filtering is the module's job, so only a module that declares it may run on an
  // as_known_then snapshot; otherwise the host would be claiming a guarantee it cannot enforce.
  const temporalMode: TemporalMode = snapshot.temporal_mode ?? 'ex_post'
  if (temporalMode === 'as_known_then' && manifest.temporal_aware !== true) {
    throw new AnalysisError(
      'analysis_point_in_time_conflict',
      `快照是 as_known_then，但模块 ${manifest.id} 未声明 temporal_aware：不能用事后数据跑时点分析`,
    )
  }

  const analysisId = requireString(snapshot.analysis_id, 'analysis_id')
  const taskId = requireString(snapshot.task_id, 'task_id')
  const asOf = requireString(snapshot.as_of, 'as_of')
  // Validate the raw object first: normalizing an array or a string into `{}` would make a bad request
  // look like an empty one (X-02).
  const params = options.params ?? {}
  const paramIssues = validateAgainstSchema(params, manifest.input_schema as Record<string, unknown>, 'params')
  if (paramIssues.length > 0) {
    throw new AnalysisError('analysis_input_invalid', `参数不符合 ${manifest.id} 的输入契约：${paramIssues.slice(0, 4).join('；')}`)
  }
  const inputs = {
    datasets: snapshot.dataset_refs.map((item) => ({ dataset_id: item.dataset_id })),
    profiles: snapshot.profile_refs.map((item) => ({ profile_id: item.profile_id })),
    evidence: snapshot.evidence,
  }
  const missingFields = missingRequiredFields(manifest.required_fields, { task_id: taskId, as_of: asOf, inputs, params })
  if (missingFields.length > 0) {
    throw new AnalysisError('analysis_input_invalid', `模块 ${manifest.id} 需要这些输入字段：${missingFields.join('、')}（本次为空）`)
  }

  const codeFacts = moduleCodeFacts(module)
  const moduleRunId = newModuleRunId()
  const ref = runRef(analysisId, moduleRunId)
  const queuedAt = clock()
  const queueWaitMs = options.queueWaitMs ?? ANALYSIS_QUEUE_WAIT_MS
  const deadline = queuedAt + queueWaitMs
  const paramsDigest = digest(params)

  let identity: AnalysisRuntimeIdentity | undefined
  try {
    identity = await runtime.analysisRuntimeIdentity?.()
  } catch (error) {
    // Reading the runtime facts is the first thing that can fail; nothing has started yet, so no
    // terminal row would describe a run that never existed.
    throw asRuntimeError(error, manifest.id)
  }
  const runtimeKey = runtimeIdentityKey(identity)
  const runFingerprint = digest({
    input_fingerprint: snapshot.input_fingerprint,
    module_id: manifest.id,
    module_version: manifest.version,
    module_code_hash: codeFacts.module_code_hash,
    worker_protocol_version: WORKER_PROTOCOL_VERSION,
    runtime: runtimeKey,
    params_digest: paramsDigest,
  })

  const base: RunRecordBase = {
    module_run_id: moduleRunId,
    analysis_id: analysisId,
    snapshot_id: analysisId,
    module_id: manifest.id,
    module_version: manifest.version,
    module_code_hash: codeFacts.module_code_hash,
    worker_protocol_version: WORKER_PROTOCOL_VERSION,
    params_digest: paramsDigest,
    run_fingerprint: runFingerprint,
  }
  const runDir = moduleRunDir(analysisId, moduleRunId)
  // Workspace-relative to the analysis directory, as the plan records it.
  const resultRef = `modules/${moduleRunId}/${RESULT_FILE}`

  /** Best effort: a terminal row is mandatory, intermediate rows are only useful if they land. */
  const writeRecord = async (record: ModuleRunRecordV2, required: boolean): Promise<AnalysisRunIndex> => {
    try {
      const index = await readRunIndex(writer, session, analysisId, options.signal)
      const next = upsertRun({ ...index, input_fingerprint: snapshot.input_fingerprint }, record)
      await writeRunIndex(writer, session, analysisId, next, options.signal)
      return next
    } catch (error) {
      if (required) throw error
      return { schema_version: 2, analysis_id: analysisId, input_fingerprint: snapshot.input_fingerprint, runs: [] }
    }
  }

  let terminalRecorded = false
  const recordTerminal = async (patch: Parameters<typeof terminalRecord>[0]): Promise<void> => {
    terminalRecorded = true
    await writeRecord(terminalRecord(patch), true)
  }

  const terminalRecord = (patch: {
    status: RunStatus
    startedAt?: number
    finishedAt?: number
    queueMs?: number
    execMs?: number
    pythonVersion?: string
    error?: { code: string; message: string } | null
    resultRef?: string
    outputRefs?: readonly string[]
    reusedFrom?: string | null
  }): ModuleRunRecordV2 => ({
    ...base,
    runtime: runtimeFacts(identity, patch.pythonVersion),
    status: patch.status,
    queued_at: queuedAt,
    ...(patch.startedAt === undefined ? {} : { started_at: patch.startedAt }),
    ...(patch.finishedAt === undefined ? {} : { finished_at: patch.finishedAt }),
    ...(patch.queueMs === undefined ? {} : { queue_ms: patch.queueMs }),
    ...(patch.execMs === undefined ? {} : { exec_ms: patch.execMs }),
    ...(patch.error === undefined ? {} : { error: patch.error }),
    ...(patch.resultRef === undefined ? {} : { result_ref: patch.resultRef }),
    output_refs: [...(patch.outputRefs ?? [])],
    ...(patch.reusedFrom === undefined ? {} : { reused_from: patch.reusedFrom }),
  })

  try {
    return await withSnapshotLock(analysisId, deadline, options.signal, async () => {
      const index = await readRunIndex(writer, session, analysisId, options.signal)
      const reusable = findReusable(index, runFingerprint, manifest)
      if (reusable !== undefined) {
        const stored = await readRunResult(writer, session, analysisId, reusable, options.signal)
        if (stored !== undefined) {
          const reuseRecord = terminalRecord({
            status: reusable.status,
            startedAt: clock(),
            finishedAt: clock(),
            queueMs: 0,
            execMs: 0,
            resultRef: reusable.result_ref,
            outputRefs: reusable.output_refs ?? [],
            reusedFrom: reusable.module_run_id,
          })
          await writeRunIndex(writer, session, analysisId, upsertRun({ ...index, input_fingerprint: snapshot.input_fingerprint }, reuseRecord), options.signal)
          return toOutcome(base, module, stored, reusable.output_refs ?? [], true)
        }
      }

      try {
        throwIfAborted(options.signal)
      } catch (error) {
        const analysisError = asRuntimeError(error, manifest.id)
        await recordTerminal({
          status: statusForFlowError(analysisError.code),
          finishedAt: clock(),
          error: { code: analysisError.code, message: analysisError.message },
        })
        throw withRunRef(analysisError, ref)
      }

      let release: () => void
      try {
        release = await acquireAnalysisSlot(deadline, options.signal)
      } catch (error) {
        const analysisError = asRuntimeError(error, manifest.id)
        await recordTerminal({
          status: statusForFlowError(analysisError.code),
          finishedAt: clock(),
          error: { code: analysisError.code, message: analysisError.message },
        })
        throw withRunRef(analysisError, ref)
      }

      try {
        const startedAt = clock()
        const request = {
          protocol: ANALYSIS_PROTOCOL,
          task_id: taskId,
          analysis_id: analysisId,
          module_run_id: moduleRunId,
          snapshot_id: analysisId,
          as_of: asOf,
          temporal: {
            mode: temporalMode,
            as_of: asOf,
            ...(snapshot.data_cutoff === undefined ? {} : { data_cutoff: snapshot.data_cutoff }),
          },
          inputs,
          params,
        }
        const [requestFile] = await writeFiles(writer, session, runDir, [{ name: REQUEST_FILE, content: JSON.stringify(request) }], {
          ...(options.signal === undefined ? {} : { signal: options.signal }),
          what: '写入模块请求失败',
        })
        const runDirAbsolute = dirname(requestFile.absolutePath)
        await writeRecord(terminalRecord({
          status: 'running',
          startedAt,
          queueMs: startedAt - queuedAt,
        }), false)

        const limits = { ...MODULE_DEFAULT_LIMITS, ...manifest.limits }
        let executed: Awaited<ReturnType<AnalysisRuntimeLike['runAnalysisModule']>>
        try {
          executed = await runtime.runAnalysisModule({
            moduleDir: module.dir,
            entrypoint: module.entrypoint,
            runDir: runDirAbsolute,
            inputsDir,
            capabilities: manifest.capabilities,
            limits: {
              max_input_rows: limits.max_input_rows,
              max_output_bytes: limits.max_output_bytes,
              max_log_bytes: limits.max_log_bytes,
            },
            timeoutMs: limits.timeout_ms,
            ...(options.signal === undefined ? {} : { signal: options.signal }),
          })
        } catch (error) {
          const analysisError = asRuntimeError(error, manifest.id)
          await recordTerminal({
            status: statusForFlowError(analysisError.code),
            startedAt,
            finishedAt: clock(),
            queueMs: startedAt - queuedAt,
            execMs: clock() - startedAt,
            error: { code: analysisError.code, message: analysisError.message },
          })
          throw withRunRef(analysisError, ref)
        }

        const validated = validateModuleResult(executed.result, manifest)
        const result = validated.result
        if (result === undefined || !validated.ok) {
          await writeFiles(writer, session, runDir, [{
            name: RESULT_FILE,
            content: JSON.stringify({ ok: false, issues: validated.issues, raw: executed.result ?? null }),
          }], { ...(options.signal === undefined ? {} : { signal: options.signal }), overwrite: true, what: '写入失败结果失败' }).catch(() => undefined)
          const details = validated.issues.slice(0, 4).map((issue) => issue.detail).join('；')
          const analysisError = new AnalysisError('analysis_output_invalid', `模块 ${manifest.id} 的结果不满足契约：${details}`)
          await recordTerminal({
            status: 'failed',
            startedAt,
            finishedAt: clock(),
            queueMs: startedAt - queuedAt,
            execMs: clock() - startedAt,
            pythonVersion: executed.pythonVersion,
            error: { code: analysisError.code, message: analysisError.message },
          })
          throw withRunRef(analysisError, ref)
        }

        const moduleResult = result as unknown as ModuleResult
        await writeFiles(writer, session, runDir, [{
          name: RESULT_FILE,
          content: JSON.stringify({
            ok: true,
            python: executed.pythonVersion,
            duration_ms: executed.durationMs,
            result: moduleResult,
          }),
        }], { ...(options.signal === undefined ? {} : { signal: options.signal }), overwrite: true, what: '写入模块结果失败' })

        const outputRefs = outputRefsOf(moduleResult, analysisId, moduleRunId)
        const finishedAt = clock()
        await writeRunIndex(writer, session, analysisId, upsertRun({ ...index, input_fingerprint: snapshot.input_fingerprint }, terminalRecord({
          status: moduleResult.status,
          startedAt,
          finishedAt,
          queueMs: startedAt - queuedAt,
          execMs: finishedAt - startedAt,
          pythonVersion: executed.pythonVersion,
          resultRef,
          outputRefs,
        })), options.signal)
        return toOutcome(base, module, moduleResult, outputRefs, false)
      } finally {
        release()
      }
    })
  } catch (error) {
    if (terminalRecorded) throw error
    // The lock itself can fail before the callback runs (pre-abort, queue timeout on the snapshot
    // tail); that run still owes the index a terminal row.
    const analysisError = asRuntimeError(error, manifest.id)
    await recordTerminal({
      status: statusForFlowError(analysisError.code),
      finishedAt: clock(),
      error: { code: analysisError.code, message: analysisError.message },
    })
    throw withRunRef(analysisError, ref)
  }
}

function workspaceRelative(analysisId: string, moduleRunId: string): string {
  return moduleRunDir(analysisId, moduleRunId)
}

/** Reuse is opt-in per status: a failed run is never reused, partial/blocked only when declared. */
function findReusable(
  index: AnalysisRunIndex,
  runFingerprint: string,
  manifest: AnalysisModuleEntry['manifest'],
): ModuleRunRecordV2 | undefined {
  const allowed = new Set<RunStatus>([
    'completed',
    ...(manifest.reuse.allow_partial ? ['partial' as const] : []),
    ...(manifest.reuse.allow_blocked ? ['blocked' as const] : []),
  ])
  for (let position = index.runs.length - 1; position >= 0; position -= 1) {
    const record = index.runs[position]
    if (record.run_fingerprint !== runFingerprint) continue
    if (!allowed.has(record.status)) continue
    if (record.result_ref === undefined) continue
    return record
  }
  return undefined
}

async function readRunResult(
  writer: AnalysisFileWriter,
  session: SessionLike,
  analysisId: string,
  record: ModuleRunRecordV2,
  signal?: AbortSignal,
): Promise<ModuleResult | undefined> {
  const path = record.result_ref === undefined
    ? `${workspaceRelative(analysisId, record.module_run_id)}/${RESULT_FILE}`
    : `${analysisDir(analysisId)}/${record.result_ref}`
  const stored = await readJsonFile<{ ok?: boolean; result?: ModuleResult }>(writer, session, path, signal)
  if (stored?.result === undefined) return undefined
  return stored.result
}

function outputRefsOf(result: ModuleResult, analysisId: string, moduleRunId: string): string[] {
  const outputs = Array.isArray(result.outputs) ? result.outputs : []
  return outputs
    .map((output) => (typeof output?.name === 'string' && output.name !== '' ? `analysis_output:${analysisId}/${moduleRunId}/${output.name}` : undefined))
    .filter((item): item is string => item !== undefined)
}

function boundedMethodology(result: ModuleResult): string[] {
  const lines = Array.isArray(result.methodology_log) ? result.methodology_log.filter((line): line is string => typeof line === 'string') : []
  return lines.slice(0, 4).map((line) => (line.length > 240 ? `${line.slice(0, 239)}…` : line))
}

function toOutcome(
  base: RunRecordBase,
  module: AnalysisModuleEntry,
  result: ModuleResult,
  outputRefs: readonly string[],
  reused: boolean,
): RunModuleOutcome {
  const issues = result.status === 'failed' ? [{ code: 'analysis_module_failed', detail: result.summary }] : []
  return {
    analysis_run_ref: runRef(base.analysis_id, base.module_run_id),
    module_id: module.manifest.id,
    module_version: module.manifest.version,
    module_code_hash: base.module_code_hash,
    status: result.status,
    summary: typeof result.summary === 'string' ? result.summary : '',
    metrics: (result.metrics ?? {}) as Record<string, unknown>,
    assumptions: result.assumptions ?? [],
    methodology: boundedMethodology(result),
    limitations: result.limitations ?? [],
    data_gaps: result.data_gaps ?? [],
    output_refs: [...outputRefs],
    sensitivity: (result.sensitivity ?? {}) as Record<string, unknown>,
    ...(result.simulation === undefined ? {} : { simulation: result.simulation }),
    ...(result.event_study === undefined ? {} : { event_study: result.event_study }),
    validation: { status: issues.length === 0 ? 'pass' : 'warning', issues },
    reused,
  }
}

function asRuntimeError(error: unknown, moduleId: string): AnalysisError {
  if (error instanceof AnalysisError) return error
  const code = (error as { code?: unknown })?.code
  const message = error instanceof Error ? error.message : String(error)
  // A module-declared code (`AnalysisInputError`) becomes the protocol code; only known codes pass,
  // so a module cannot invent one or impersonate a host-side failure.
  const declared = (error as { analysisCode?: unknown })?.analysisCode
  if (typeof declared === 'string' && (ANALYSIS_ERROR_CODES as readonly string[]).includes(declared)) {
    return new AnalysisError(declared as AnalysisErrorCode, `模块 ${moduleId} 拒绝本次输入：${message}`)
  }
  if (code === 'timeout') return new AnalysisError('analysis_timeout', `模块 ${moduleId} 超时：${message}`)
  if (code === 'cancelled') return new AnalysisError('analysis_cancelled', `模块 ${moduleId} 被取消`)
  // `resolveDataRuntime` reports a missing base pack as `data-runtime-not-ready`; without this the
  // documented `analysis_runtime_not_ready` degraded into `analysis_output_invalid` (2026-11-24 实测).
  if (code === 'runtime-not-ready' || code === 'data-runtime-not-ready') {
    return new AnalysisError('analysis_runtime_not_ready', message)
  }
  return new AnalysisError('analysis_output_invalid', `模块 ${moduleId} 执行失败：${message}`)
}

export async function readRunIndex(
  writer: AnalysisFileWriter,
  session: SessionLike,
  analysisId: string,
  signal?: AbortSignal,
): Promise<AnalysisRunIndex> {
  const stored = await readJsonFile<AnalysisRunIndex>(writer, session, `${analysisDir(analysisId)}/${RUN_FILE}`, signal)
  if (stored === undefined) return { analysis_id: analysisId, input_fingerprint: '', runs: [] }
  return {
    ...(stored.schema_version === 2 ? { schema_version: 2 as const } : {}),
    analysis_id: analysisId,
    input_fingerprint: stored.input_fingerprint ?? '',
    runs: Array.isArray(stored.runs) ? stored.runs : [],
  }
}

export async function writeRunIndex(
  writer: AnalysisFileWriter,
  session: SessionLike,
  analysisId: string,
  index: AnalysisRunIndex,
  signal?: AbortSignal,
): Promise<void> {
  await writeFiles(writer, session, analysisDir(analysisId), [{ name: RUN_FILE, content: JSON.stringify(index) }], {
    ...(signal === undefined ? {} : { signal }),
    overwrite: true,
    what: '写入 run.json 失败',
  })
}
