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
import type { Context } from '@deepseek-ai/cordis';
import type { SessionLike } from '../data-collector/store.js';
import { type AnalysisModuleEntry } from './registry.js';
import { type AnalysisFileWriter } from './storage.js';
import { type DatasetRefLike, type EvidenceItem, type ModuleResult, type ModuleRunRecordV2, type ProfileRefLike, type TemporalMode } from './types.js';
/** Runtime facts that identify the interpreter; part of `run_fingerprint`. */
export interface AnalysisRuntimeIdentity {
    readonly python_version: string;
    readonly packs?: Readonly<Record<string, string>>;
}
/** The slice of `pythonRuntime` the analysis family uses. Resolved per call, never memoized. */
export interface AnalysisRuntimeLike {
    runAnalysisModule(options: {
        moduleDir: string;
        entrypoint: string;
        runDir: string;
        inputsDir: string;
        capabilities: readonly string[];
        limits: {
            max_input_rows: number;
            max_output_bytes: number;
            max_log_bytes: number;
        };
        timeoutMs: number;
        signal?: AbortSignal;
    }): Promise<{
        result: unknown;
        pythonVersion: string;
        durationMs: number;
    }>;
    /** Optional: test doubles omit it, and their fingerprints then use the `unknown` runtime. */
    analysisRuntimeIdentity?(): Promise<AnalysisRuntimeIdentity>;
}
/**
 * Resolve the runtime service at call time: the row is opt-in and the pack may be missing, so a
 * boot-time lookup would either hide the tools or fail the plugin. Missing runtime is reported with
 * the same install hint as the data capabilities.
 */
export declare function analysisRuntimeFrom(ctx: Context): AnalysisRuntimeLike;
/** Test-only: reset the concurrency counters between cases. */
export declare function resetAnalysisRuntimeState(): void;
/** One row per `module_run_id` in `run.json`; the row moves queued/running → terminal, never deleted. */
export interface AnalysisRunIndex {
    readonly schema_version?: 2;
    readonly analysis_id: string;
    readonly input_fingerprint: string;
    readonly runs: readonly ModuleRunRecordV2[];
}
/** The slice of a snapshot a run needs; both a freshly created record and a loaded V2 snapshot fit. */
export interface RunnableSnapshot {
    readonly analysis_id: string;
    readonly task_id: string;
    readonly as_of: string;
    readonly dataset_refs: readonly DatasetRefLike[];
    readonly profile_refs: readonly ProfileRefLike[];
    readonly evidence: readonly EvidenceItem[];
    readonly input_fingerprint: string;
    readonly temporal_mode?: TemporalMode;
    readonly data_cutoff?: string;
    readonly paths: {
        readonly inputs_dir?: string;
    };
    readonly legacy?: boolean;
}
export interface RunModuleOptions {
    writer: AnalysisFileWriter;
    runtime: AnalysisRuntimeLike;
    session: SessionLike;
    snapshot: RunnableSnapshot;
    module: AnalysisModuleEntry;
    params: Readonly<Record<string, unknown>>;
    signal?: AbortSignal;
    now?: number;
    /** Injectable clock and queue budget: tests need deterministic timestamps without sleeping 120s. */
    clock?: () => number;
    queueWaitMs?: number;
}
export interface RunModuleOutcome {
    readonly analysis_run_ref: string;
    readonly module_id: string;
    readonly module_version: string;
    readonly module_code_hash: string;
    readonly status: ModuleResult['status'];
    readonly summary: string;
    readonly metrics: Record<string, unknown>;
    readonly assumptions: readonly string[];
    readonly methodology: readonly string[];
    readonly limitations: readonly string[];
    readonly data_gaps: readonly string[];
    readonly output_refs: readonly string[];
    readonly sensitivity: Readonly<Record<string, unknown>>;
    readonly simulation?: ModuleResult['simulation'];
    readonly event_study?: ModuleResult['event_study'];
    readonly validation: {
        readonly status: 'pass' | 'warning';
        readonly issues: readonly unknown[];
    };
    readonly reused: boolean;
}
/** Run one registered module against a loaded snapshot, with reuse keyed by `run_fingerprint`. */
export declare function runModuleOnSnapshot(options: RunModuleOptions): Promise<RunModuleOutcome>;
export declare function readRunIndex(writer: AnalysisFileWriter, session: SessionLike, analysisId: string, signal?: AbortSignal): Promise<AnalysisRunIndex>;
export declare function writeRunIndex(writer: AnalysisFileWriter, session: SessionLike, analysisId: string, index: AnalysisRunIndex, signal?: AbortSignal): Promise<void>;
