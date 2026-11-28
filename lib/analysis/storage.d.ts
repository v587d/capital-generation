import { type SessionLike } from '../data-collector/store.js';
import { type AnalysisErrorCode } from './types.js';
/** Env kill switch for the V2 snapshot contract (support/rollback only; never a settings field). */
export declare const ANALYSIS_V2_KILL_SWITCH_ENV = "CG_ANALYSIS_V2";
export declare function analysisContractV2Enabled(env?: NodeJS.ProcessEnv): boolean;
/** On-disk schema version: V2 files carry `schema_version: 2`, V1 files have no marker. */
export declare function schemaVersionOf(value: unknown): 1 | 2;
export declare const ANALYSIS_ROOT = "capital-analysis/runs";
export declare const SNAPSHOT_FILE = "snapshot.json";
export declare const RUN_FILE = "run.json";
export declare const ARTIFACT_FILE = "artifact.json";
export declare const ARTIFACTS_DIR = "artifacts";
export declare const REQUEST_FILE = "request.json";
export declare const RESULT_FILE = "result.json";
/** Opaque refs: the model never learns a filesystem path, only one of these. */
export declare const ANALYSIS_ID: RegExp;
export declare const MODULE_RUN_ID: RegExp;
export interface AnalysisFileWriter {
    writeWorkspaceFiles(input: {
        session: SessionLike;
        dir: string;
        files: Array<{
            name: string;
            content: string;
        }>;
        signal?: AbortSignal;
        overwrite?: boolean;
    }): Promise<Array<{
        name: string;
        path: string;
        absolutePath: string;
    }>>;
    readWorkspaceJson(input: {
        session: SessionLike;
        path: string;
        signal?: AbortSignal;
    }): Promise<unknown>;
    /** Absolute workspace path for a relative path; optional because snapshot creation returns one directly. */
    resolveWorkspacePath?(input: {
        session: SessionLike;
        path: string;
        signal?: AbortSignal;
    }): Promise<string>;
}
export declare function newAnalysisId(): string;
export declare function newModuleRunId(): string;
export declare const analysisDir: (analysisId: string) => string;
export declare const inputsRoot: (analysisId: string) => string;
export declare const inputsDir: (analysisId: string, kind: "datasets" | "profiles" | "evidence") => string;
export declare const moduleRunDir: (analysisId: string, moduleRunId: string) => string;
export declare const snapshotRef: (analysisId: string) => string;
export declare const runRef: (analysisId: string, moduleRunId: string) => string;
/** Latest ref when `revision` is omitted; `@<rev>` pins the immutable `artifacts/rev-<n>.json`. */
export declare const artifactRef: (analysisId: string, revision?: number) => string;
export declare const artifactLatestPath: (analysisId: string) => string;
/** Zero-padded so directory listings sort by revision; the ref itself uses the plain integer. */
export declare const artifactRevisionPath: (analysisId: string, revision: number) => string;
export declare const artifactRevisionFile: (revision: number) => string;
/** Parse a model-supplied ref; an unparsable ref must fail as `analysis_snapshot_invalid`. */
export declare function parseSnapshotRef(ref: unknown): string;
/**
 * Parse `analysis_artifact:<id>` or the pinned `analysis_artifact:<id>@<rev>`. Only the id is needed
 * by callers today; `parseArtifactRefParts` keeps the revision so a pinned ref can be resolved.
 */
export declare function parseArtifactRefParts(ref: unknown): {
    analysisId: string;
    revision?: number;
};
export declare function parseArtifactRef(ref: unknown): string;
/**
 * Translate a store failure into an analysis error code. The store already names the object that
 * failed (dataset id, path), so the message stays actionable without a second lookup.
 */
export declare function asAnalysisError(error: unknown, fallback: AnalysisErrorCode, what: string): never;
/** Write one directory's files through the store (createIfAbsent unless `overwrite`). */
export declare function writeFiles(writer: AnalysisFileWriter, session: SessionLike, dir: string, files: Array<{
    name: string;
    content: string;
}>, options?: {
    signal?: AbortSignal;
    overwrite?: boolean;
    errorCode?: AnalysisErrorCode;
    /** `createIfAbsent` hit an existing file: the caller owns the meaning (e.g. revision conflict). */
    conflictCode?: AnalysisErrorCode;
    what?: string;
}): Promise<Array<{
    name: string;
    path: string;
    absolutePath: string;
}>>;
/** Read one JSON file; a missing file is `undefined` (callers decide whether that is fatal). */
export declare function readJsonFile<T>(reader: AnalysisFileWriter, session: SessionLike, path: string, signal?: AbortSignal): Promise<T | undefined>;
