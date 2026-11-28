/**
 * Host-side validation for the analysis protocol.
 *
 * Two jobs, deliberately separate:
 *  - `validateModuleResult`: the worker's output must match the manifest's `output_schema` and be
 *    lossless JSON. A module that returns `NaN` would poison every downstream number.
 *  - `validateArtifact`: the submitted artifact must be traceable — conclusion numbers need anchors,
 *    refs must exist, and the hard rules of the artifact contract must hold.
 *
 * Number traceability only covers numbers it can extract. It does NOT prove the prose is unembellished;
 * do not describe it as such.
 */
import type { AnalysisArtifact, AnalysisErrorCode, AnalysisSnapshot, Calculation, CalculationV2, ModuleManifest, ModuleResult, ModuleRunRecordV2, ValidationIssue } from './types.js';
type Json = Record<string, unknown>;
/** Subset of JSON Schema used by the protocol: types, properties, required, items, enum, bounds. */
export declare function validateAgainstSchema(value: unknown, schema: Json | undefined, path?: string): string[];
/** Lossless JSON: `undefined`, `NaN`, `Infinity` and array holes must not cross the boundary. */
export declare function losslessIssues(value: unknown, path?: string): string[];
export interface ModuleResultValidation {
    readonly ok: boolean;
    readonly issues: readonly ValidationIssue[];
    readonly result: Record<string, unknown> | undefined;
}
/** Validate the worker's result object: lossless, then the manifest's declared output schema. */
export declare function validateModuleResult(value: unknown, manifest: ModuleManifest): ModuleResultValidation;
export interface ArtifactValidation {
    readonly tier1: readonly ValidationIssue[];
    readonly tier2: readonly ValidationIssue[];
    readonly tier3: readonly ValidationIssue[];
}
interface NumberToken {
    readonly text: string;
    readonly value: number;
    readonly percent: boolean;
    readonly start: number;
}
/** Numeric tokens with just enough context to honour the exemption set. */
export declare function numberTokens(text: string): NumberToken[];
/**
 * Artifact validation in the three tiers of the design (Tier 1 rejects, Tier 2 downgrades to
 * `partial`, Tier 3 is advisory). Returns issues; persistence is the caller's decision.
 */
export declare function validateArtifact(artifact: AnalysisArtifact, snapshot: AnalysisSnapshot): ArtifactValidation;
/**
 * Calculate V2: the model names a `ModuleRun` plus a `metric_key`; the host reads the authoritative
 * value from that run's `result.json`. A number the model types itself cannot be replayed, so it is
 * not accepted — this is the replacement for "calculation values are whatever the prose says".
 */
export interface RunRequestFacts {
    readonly params?: Readonly<Record<string, unknown>>;
    readonly inputs?: {
        readonly datasets?: readonly {
            readonly dataset_id?: string;
        }[];
        readonly profiles?: readonly {
            readonly profile_id?: string;
        }[];
    };
}
export interface RunBindingContext {
    readonly analysis_id: string;
    readonly runs: readonly ModuleRunRecordV2[];
    readResult(record: ModuleRunRecordV2): Promise<ModuleResult | undefined>;
    readRequest(record: ModuleRunRecordV2): Promise<RunRequestFacts | undefined>;
}
export interface CalculationBindingIssue {
    readonly code: AnalysisErrorCode;
    readonly detail: string;
}
export interface CalculationBinding {
    readonly calculations: readonly Calculation[];
    readonly issues: readonly CalculationBindingIssue[];
}
/** Parse `analysis_run:<analysis_id>/<module_run_id>`; the binding code is the only parser. */
export declare function parseRunRef(ref: string): {
    analysisId: string;
    moduleRunId: string;
} | undefined;
export declare function bindCalculations(raw: readonly CalculationV2[], context: RunBindingContext, methodsUsed: AnalysisArtifact['methods_used']): Promise<CalculationBinding>;
export {};
