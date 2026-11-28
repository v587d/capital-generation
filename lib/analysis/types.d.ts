/**
 * Contracts shared by the `tools/analysis` family, the host validation layer and the Python module
 * protocol. Phase 0 fixes the shapes only: nothing here reads, writes or executes yet.
 *
 * Protocol versions are literals, not configuration: a module built for v1 must not be run under a
 * v2 request shape, and the mismatch has to fail loudly rather than be coerced.
 */
export declare const ANALYSIS_PROTOCOL = "capital.analysis/v2";
export declare const AGENT_MESSAGE_PROTOCOL = "capital.agent.message/v1";
/** Stable error codes (`docs/dev/senior-analysis.md` §1.9). Adding one is a protocol change. */
export declare const ANALYSIS_ERROR_CODES: readonly ["analysis_snapshot_invalid", "analysis_snapshot_expired", "analysis_ref_unauthorized", "analysis_module_not_found", "analysis_module_not_applicable", "analysis_input_invalid", "analysis_runtime_not_ready", "analysis_timeout", "analysis_cancelled", "analysis_output_invalid", "analysis_result_too_large", "analysis_validation_failed", "analysis_peer_budget_exhausted", "analysis_not_implemented", "analysis_snapshot_too_large", "analysis_snapshot_corrupt", "analysis_snapshot_legacy", "analysis_input_hash_mismatch", "analysis_point_in_time_conflict", "analysis_event_time_missing", "analysis_adjustment_unknown", "analysis_calendar_mismatch", "analysis_run_not_found", "analysis_run_binding_mismatch", "analysis_method_version_mismatch", "analysis_metric_binding_invalid", "analysis_metric_undefined", "analysis_artifact_revision_conflict", "analysis_simulation_insufficient_data", "analysis_simulation_overclaim", "analysis_event_insufficient_data", "analysis_event_overclaim", "analysis_queue_timeout"];
export type AnalysisErrorCode = (typeof ANALYSIS_ERROR_CODES)[number];
/** On-disk contract versions. Missing `schema_version` means V1 (legacy read-only). */
export declare const SNAPSHOT_SCHEMA_VERSION = 2;
export declare const ARTIFACT_SCHEMA_VERSION = 2;
/** Worker protocol version recorded in the run fingerprint (V1 workers stay runnable). */
export declare const WORKER_PROTOCOL_VERSION = 2;
export type TemporalMode = 'as_known_then' | 'ex_post';
export type TemporalBasis = 'exchange_time' | 'disclosure' | 'report_period' | 'unknown';
export type SnapshotInputKind = 'dataset' | 'profile' | 'evidence';
export type RunStatus = 'queued' | 'running' | AnalysisStatus | 'cancelled' | 'timed_out';
export type CausalStrength = 'descriptive' | 'associational' | 'causal_with_assumptions' | 'not_supported';
export type SimulationGrade = 'signal_replay' | 'constrained_simulation' | 'insufficient_data';
export type SimulationAuditStatus = 'PASS' | 'WARN' | 'FAIL';
/**
 * The simulation credential a module returns with a backtest result (plan §5.7/Q-01). The host copies
 * the cited run's block into the artifact; a grade or audit status typed by the model is not accepted.
 */
export interface SimulationAudit {
    readonly status: SimulationAuditStatus;
    readonly reasons: readonly string[];
    readonly evidence?: readonly string[];
    readonly uncovered_risks: readonly string[];
}
export interface SimulationFacts {
    readonly grade: SimulationGrade;
    readonly cost_basis?: 'net' | 'gross';
    readonly out_of_sample?: boolean;
    readonly restated_history?: boolean;
    readonly constraints?: Readonly<Record<string, unknown>>;
    readonly fee_rules?: readonly unknown[];
    readonly audit: SimulationAudit;
    readonly [extra: string]: unknown;
}
/** Event-study facts (`event_study`): the module owns sample size, window, method version and causal bound. */
export interface EventStudyAudit {
    readonly status: SimulationAuditStatus;
    readonly reasons: readonly string[];
    readonly evidence?: readonly string[];
    readonly uncovered_risks: readonly string[];
}
export interface EventStudyFacts {
    readonly method: string;
    readonly methodology_version: string;
    readonly sample_size: number;
    readonly requested_events: number;
    readonly excluded_events: number;
    readonly window: Readonly<Record<string, unknown>>;
    readonly estimation_window: number;
    readonly estimation_observations: number;
    readonly benchmark: Readonly<Record<string, unknown>>;
    readonly calendar: Readonly<Record<string, unknown>>;
    readonly causal_strength: Extract<CausalStrength, 'descriptive' | 'associational'>;
    readonly point_in_time: TemporalMode;
    readonly clustering: Readonly<Record<string, unknown>>;
    readonly multiple_testing: Readonly<Record<string, unknown>>;
    readonly audit: EventStudyAudit;
    /** Host-added when the facts land in the artifact; modules do not author it. */
    readonly analysis_run_ref?: string;
    readonly [extra: string]: unknown;
}
/** One tool failure. The code travels in the message so a model can act on it without a parser. */
export declare class AnalysisError extends Error {
    readonly code: AnalysisErrorCode;
    constructor(code: AnalysisErrorCode, message: string);
}
export type AnalysisStatus = 'completed' | 'partial' | 'blocked' | 'failed';
export type ArtifactStatus = Exclude<AnalysisStatus, 'failed'>;
export type EvidenceLevel = 'sufficient' | 'limited' | 'insufficient';
export type ValidationStatus = 'pass' | 'warning';
export type EvidenceKind = 'filing' | 'news' | 'research' | 'user_material';
export type EvidenceVerification = 'verified_official' | 'unverified' | 'not_verified';
/** Claim V2 vocabulary. V1 files used `observation` / `hypothesis`; read them through the display map. */
export type ClaimType = 'fact' | 'inference' | 'assumption' | 'scenario';
export type LegacyClaimType = 'observation' | 'hypothesis';
export type Confidence = 'low' | 'medium' | 'high';
export type AnchorSourceKind = 'dataset' | 'profile' | 'evidence' | 'computation';
/** Bounded structured evidence item; the full document body stays with the retriever/OCR layer. */
export interface EvidenceItem {
    readonly source_id: string;
    readonly kind: EvidenceKind;
    readonly title: string;
    readonly source?: string;
    readonly published_at?: string;
    readonly url?: string;
    readonly excerpt?: string;
    readonly verification: EvidenceVerification;
}
/** Reference to a stored Dataset: the senior analyst never receives its rows. */
export interface DatasetRefLike {
    readonly dataset_id: string;
    readonly params_digest?: string;
    readonly captured_at?: number;
}
export interface ProfileRefLike {
    readonly profile_id: string;
    readonly created_at?: number;
}
/** Frozen analysis input. Stores references and digests only — never raw rows. */
export interface AnalysisSnapshot {
    readonly analysis_id: string;
    readonly task_id: string;
    readonly question: string;
    readonly instrument?: string;
    readonly purpose: 'observe' | 'research' | 'holding_review';
    readonly horizon?: string;
    readonly depth: 'quick' | 'standard' | 'deep';
    readonly as_of: string;
    readonly data_cutoff?: string;
    readonly dataset_refs: readonly DatasetRefLike[];
    readonly profile_refs: readonly ProfileRefLike[];
    readonly evidence: readonly EvidenceItem[];
    readonly prior_analysis_refs: readonly string[];
    readonly constraints: Readonly<Record<string, unknown>>;
    readonly input_fingerprint: string;
    readonly created_at: number;
    /** `min(created_at + 7d, earliest input retention)`; past this the snapshot must not be run. */
    readonly expires_at: number;
    readonly limitations: readonly string[];
}
export interface NumberAnchor {
    readonly value: number;
    readonly unit: string;
    readonly period?: string;
    readonly source: {
        readonly kind: AnchorSourceKind;
        readonly ref: string;
    };
    readonly precision?: number;
}
/**
 * `calculation_id` + `unit` (+ `period` / `display`) are the model's; every other field is derived by
 * the host from the cited `ModuleRun`, so a conclusion number can always be replayed from
 * `run.json` + `result.json`.
 */
export interface Calculation {
    readonly calculation_id: string;
    readonly module_id: string;
    readonly module_version: string;
    readonly metric: string;
    readonly value: number;
    readonly unit: string;
    readonly period?: string;
    readonly display?: string;
    readonly assumption_source?: CalculationV2['assumption_source'];
    readonly params_digest?: string;
    readonly analysis_run_ref?: string;
    readonly metric_key?: string;
    readonly methodology_version?: string;
    /** Dataset / profile ids the cited run read, taken from the run's `request.json`. */
    readonly input_refs?: readonly string[];
}
export interface Claim {
    readonly claim_id: string;
    readonly type: ClaimType;
    readonly statement: string;
    readonly evidence_refs: readonly string[];
    readonly number_anchors: readonly NumberAnchor[];
    readonly confidence: Confidence;
    /** How strong a causal reading the claim allows; absent means the type's default strength. */
    readonly causal_strength?: CausalStrength;
    readonly confidence_basis?: string;
    readonly falsifier?: string;
    readonly limitations?: readonly string[];
}
/** V1 → V2 display mapping (plan §5.7). Reading an old artifact must not fail on the old words. */
export declare const LEGACY_CLAIM_TYPES: Readonly<Record<LegacyClaimType, ClaimType>>;
/** Categories of a cross-revision change (plan §5.7 / M4-4). */
export type ArtifactChangeCategory = 'data_update' | 'method_change' | 'assumption_change' | 'conclusion_change';
export interface ArtifactChange {
    readonly category: ArtifactChangeCategory;
    readonly detail: string;
}
export interface PeerExchange {
    readonly peer: string;
    readonly type: string;
    readonly request_id: string;
    readonly answered: boolean;
}
export interface ValidationIssue {
    readonly code: string;
    readonly severity: 'error' | 'warning' | 'notice';
    readonly field?: string;
    readonly detail: string;
}
/** What the senior analyst submits. `validation` is written by the host, not by the model. */
export interface AnalysisArtifact {
    readonly analysis_id: string;
    readonly task_id: string;
    readonly snapshot_id: string;
    readonly status: ArtifactStatus;
    readonly evidence_level: EvidenceLevel;
    readonly headline: string;
    readonly thesis: string;
    readonly support_claims: readonly Claim[];
    readonly counter_claims: readonly Claim[];
    readonly alternative_explanations: readonly string[];
    readonly contradictions: readonly string[];
    readonly calculations: readonly Calculation[];
    readonly scenarios: readonly unknown[];
    readonly invalidation_conditions: readonly string[];
    readonly unresolved_gaps: readonly string[];
    readonly limitations: readonly string[];
    readonly methods_used: readonly {
        readonly module_id: string;
        readonly module_version: string;
        readonly module_run_ids?: readonly string[];
    }[];
    readonly peer_exchanges: readonly PeerExchange[];
    /** Model names the run whose result carries `simulation`; the host copies the facts from it. */
    readonly simulation_run_ref?: string;
    /** Host-attached simulation credential (`grade` + `audit` + constraints); never model-authored. */
    readonly simulation?: SimulationFacts;
    /** Model names the run whose result carries `event_study`; the host copies the facts from it. */
    readonly event_study_run_ref?: string;
    /** Host-attached event-study facts (sample size + window + causal bound); never model-authored. */
    readonly event_study?: EventStudyFacts;
    readonly validation?: {
        readonly status: ValidationStatus;
        readonly issues: readonly ValidationIssue[];
    };
}
/** `roles` uses the semantic key `senior_analyst`, never the preset id. */
export interface ModuleManifest {
    readonly id: string;
    readonly version: string;
    readonly entrypoint: string;
    readonly runtime: 'python';
    readonly description: string;
    readonly roles: readonly string[];
    /** Enforced whitelist: an undeclared capability makes the module not applicable. */
    readonly capabilities: readonly ('dataset.read' | 'profile.read' | 'evidence.read')[];
    readonly required_fields: readonly string[];
    readonly input_schema: Readonly<Record<string, unknown>>;
    readonly output_schema: Readonly<Record<string, unknown>>;
    readonly assumptions: readonly string[];
    readonly applicability: readonly string[];
    readonly limits: ModuleLimits;
    /** Only a PIT-aware module may run on an `as_known_then` snapshot. */
    readonly temporal_aware: boolean;
    /** Human-facing label for listing/description; never part of the id or the protocol. */
    readonly display_name?: string;
    /** Reuse is opt-in: `completed` is always reusable, `partial/blocked` only when declared here. */
    readonly reuse: {
        readonly allow_partial: boolean;
        readonly allow_blocked: boolean;
    };
    readonly provenance: ModuleProvenance;
}
export interface ModuleLimits {
    readonly timeout_ms: number;
    readonly max_input_rows: number;
    readonly max_output_bytes: number;
    readonly max_log_bytes: number;
}
export interface ModuleProvenance {
    readonly source_type: 'original' | 'adapted';
    readonly repository?: string;
    readonly commit?: string;
    readonly license: string;
}
export interface ModuleRequest {
    readonly protocol: typeof ANALYSIS_PROTOCOL;
    readonly task_id: string;
    readonly analysis_id: string;
    readonly module_run_id: string;
    readonly snapshot_id: string;
    readonly as_of: string;
    readonly inputs: {
        readonly datasets: readonly DatasetRefLike[];
        readonly profiles: readonly ProfileRefLike[];
        readonly evidence: readonly EvidenceItem[];
    };
    readonly params: Readonly<Record<string, unknown>>;
}
export interface ModuleResult {
    readonly status: AnalysisStatus;
    readonly summary: string;
    readonly metrics: Readonly<Record<string, number | string | null>>;
    readonly claims: readonly Claim[];
    readonly assumptions: readonly string[];
    readonly methodology_log: readonly string[];
    readonly sensitivity: Readonly<Record<string, unknown>>;
    readonly limitations: readonly string[];
    readonly data_gaps: readonly string[];
    readonly outputs: readonly {
        readonly name: string;
        readonly ref: string;
    }[];
    /** Simulation modules only (`simple_backtest`): grade, constraints and audit for the host gate. */
    readonly simulation?: SimulationFacts;
    /** Event-study modules (`event_study`): sample size, window, method and causal bound for the host gate. */
    readonly event_study?: EventStudyFacts;
}
/** The six model-facing tools of the `tools/analysis` family, in registration order. */
export declare const ANALYSIS_TOOL_NAMES: readonly ["create_analysis_snapshot", "read_profile", "list_analysis_modules", "describe_analysis_module", "run_analysis", "submit_analysis"];
export type AnalysisToolName = (typeof ANALYSIS_TOOL_NAMES)[number];
/** One staged input in Snapshot V2. Metadata only: rows live in the `inputs/` copy. */
export interface SnapshotInputV2 {
    readonly input_id: string;
    readonly kind: SnapshotInputKind;
    readonly source_ref: string;
    /** Workspace-relative path of the staged copy; never an absolute host path. */
    readonly path: string;
    readonly sha256: string;
    readonly byte_size: number;
    readonly row_count?: number;
    readonly column_count?: number;
    readonly schema_digest: string;
    readonly time_axis?: {
        readonly column: string;
        readonly unit: string;
        readonly tz: string;
    };
    readonly temporal_basis: TemporalBasis;
    readonly available_at?: string;
    readonly published_at?: string;
    readonly effective_at?: string;
    readonly retention_until?: number;
}
/** `snapshot.json` V2. No rows, no absolute paths; written last as the commit marker. */
export interface SnapshotFileV2 {
    readonly schema_version: typeof SNAPSHOT_SCHEMA_VERSION;
    readonly analysis_id: string;
    readonly task_id: string;
    readonly question: string;
    readonly instrument?: string;
    readonly purpose: AnalysisSnapshot['purpose'];
    readonly horizon?: string;
    readonly depth: AnalysisSnapshot['depth'];
    readonly as_of: string;
    readonly data_cutoff?: string;
    readonly temporal_mode: TemporalMode;
    readonly inputs: readonly SnapshotInputV2[];
    readonly dataset_refs: readonly DatasetRefLike[];
    readonly profile_refs: readonly ProfileRefLike[];
    readonly evidence: readonly EvidenceItem[];
    readonly prior_analysis_refs: readonly string[];
    readonly constraints: Readonly<Record<string, unknown>>;
    readonly limitations: readonly string[];
    readonly input_fingerprint: string;
    readonly created_at: number;
    readonly expires_at: number;
}
/** What `loadSnapshot` returns: either a verified V2 snapshot or a legacy V1 file. */
export interface LoadedSnapshot extends AnalysisSnapshot {
    readonly schema_version?: 1 | typeof SNAPSHOT_SCHEMA_VERSION;
    readonly temporal_mode: TemporalMode;
    readonly inputs: readonly SnapshotInputV2[];
    readonly paths: {
        readonly dir: string;
        readonly inputs_dir?: string;
    };
    /** V1 file or V2 read while the V2 contract is disabled; run/submit refuse it. */
    readonly legacy: boolean;
}
/** Append-only `run.json` row for ModuleRun V2. */
export interface ModuleRunRecordV2 {
    readonly module_run_id: string;
    readonly analysis_id: string;
    readonly snapshot_id: string;
    readonly module_id: string;
    readonly module_version: string;
    readonly module_code_hash: string;
    readonly worker_protocol_version: typeof WORKER_PROTOCOL_VERSION;
    readonly runtime: Readonly<Record<string, string | null>>;
    readonly params_digest: string;
    readonly run_fingerprint: string;
    readonly status: RunStatus;
    readonly queued_at?: number;
    readonly started_at?: number;
    readonly finished_at?: number;
    readonly queue_ms?: number;
    readonly exec_ms?: number;
    readonly error?: {
        readonly code: string;
        readonly message: string;
    } | null;
    readonly result_ref?: string;
    readonly output_refs?: readonly string[];
    readonly reused_from?: string | null;
}
/** Calculation V2: the model names a run + metric, the host fills the authoritative value. */
export interface CalculationV2 {
    readonly calculation_id: string;
    readonly analysis_run_ref: string;
    readonly metric_key: string;
    readonly unit: string;
    readonly period?: string;
    readonly display?: string;
    readonly assumption_source?: 'user' | 'dataset' | 'evidence' | 'model_assumption' | 'default';
}
/** Artifact V2 on-disk contract: `artifacts/rev-<n>.json` is immutable, `artifact.json` is the latest. */
export interface ArtifactV2 {
    readonly schema_version: typeof ARTIFACT_SCHEMA_VERSION;
    readonly artifact_id: string;
    readonly task_id: string;
    readonly snapshot_id: string;
    readonly revision: number;
    readonly supersedes?: string;
    readonly artifact_hash: string;
    readonly status: ArtifactStatus;
    readonly evidence_level: EvidenceLevel;
    readonly headline: string;
    readonly thesis: string;
    readonly support_claims: readonly Claim[];
    readonly counter_claims: readonly Claim[];
    readonly alternative_explanations: readonly string[];
    readonly contradictions: readonly string[];
    readonly calculations: readonly Calculation[];
    readonly scenarios: readonly unknown[];
    readonly invalidation_conditions: readonly string[];
    readonly unresolved_gaps: readonly string[];
    readonly limitations: readonly string[];
    readonly methods_used: readonly {
        readonly module_id: string;
        readonly module_version: string;
        readonly module_run_ids?: readonly string[];
    }[];
    readonly peer_exchanges: readonly PeerExchange[];
    /** Simulation credential, host-attached from the cited run's result. */
    readonly simulation?: SimulationFacts;
    /** Cross-revision diff; empty on the first revision (and for a V2 taken over from a V1 file). */
    readonly changes: readonly ArtifactChange[];
    /** Event-study facts, host-attached from the cited run's result. */
    readonly event_study?: EventStudyFacts;
    readonly validation: {
        readonly status: ValidationStatus;
        readonly issues: readonly ValidationIssue[];
    };
    readonly created_at: number;
}
/**
 * What `loadArtifact` returns. `artifact` keeps the submission-side shape (`analysis_id`) whatever
 * version was on disk, with V1 claim types already mapped for display; `revision` is 0 for a V1 file
 * so the V2 revision series starts at 1 instead of continuing someone else's numbering.
 */
export interface LoadedArtifact {
    readonly analysis_id: string;
    readonly revision: number;
    readonly legacy: boolean;
    readonly artifact: AnalysisArtifact;
    /** Absent for V1 files (they never carried a hash). */
    readonly artifact_hash?: string;
}
