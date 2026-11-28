/**
 * JSON Schemas for the analysis family and the module protocol. One carrier per shape: tools,
 * host validation and the worker all read these, so a hand-written second copy would drift.
 *
 * `additionalProperties: false` everywhere is deliberate — an undeclared field is a protocol
 * change, and silently accepting it would make the artifact contract a suggestion.
 */
/**
 * Submit-time budgets; exceeding one names the offending section (`analysis_result_too_large`).
 * 30k: a comprehensive multi-period artifact naturally lands at 20–22k, and a 20k cap made the
 * model rewrite the same artifact for minutes instead of finishing (2026-11-25 real session).
 */
export declare const ARTIFACT_MAX_CHARS = 30000;
export declare const HEADLINE_MAX_CHARS = 300;
export declare const THESIS_MAX_CHARS = 1200;
export declare const STATEMENT_MAX_CHARS = 600;
export declare const MAX_CLAIMS = 20;
export declare const MAX_SCENARIOS = 8;
/** Data-gap prefixes (plan §5.10): an unregistered prefix means the module invented a vocabulary. */
export declare const GAP_PREFIXES: readonly ["source_unavailable", "field_missing", "period_conflict", "time_unavailable", "adjustment_unknown", "calendar_mismatch", "sample_insufficient", "assumption_missing"];
/** §5.6-2 peer round-trip budget per task_id. The send edge stops the fourth request; this is the record check. */
export declare const MAX_PEER_EXCHANGES = 3;
/** Bounded evidence intake: single item bytes and total count. */
export declare const EVIDENCE_ITEM_MAX_BYTES = 2048;
export declare const EVIDENCE_MAX_ITEMS = 20;
/** `expires_at = min(created_at + 7d, earliest input retention)`. */
export declare const SNAPSHOT_TTL_MS: number;
/** Module limits when a manifest omits one; the manifest may only tighten them. */
export declare const MODULE_DEFAULT_LIMITS: {
    readonly timeout_ms: 30000;
    readonly max_input_rows: 200000;
    readonly max_output_bytes: 1048576;
    readonly max_log_bytes: 65536;
};
export declare const EVIDENCE_SCHEMA: Record<string, unknown>;
export declare const NUMBER_ANCHOR_SCHEMA: Record<string, unknown>;
export declare const CLAIM_SCHEMA: Record<string, unknown>;
/** Persisted Calculation, V1 shape. Kept for reading old artifacts; not a model input any more. */
export declare const CALCULATION_SCHEMA: Record<string, unknown>;
/**
 * Calculation V2 as the model submits it: a run ref plus a metric key. The host fills the value from
 * that run's `result.json` — a number the model types itself is not replayable and is not accepted.
 */
export declare const CALCULATION_V2_SCHEMA: Record<string, unknown>;
/** Host gate shape for a module's `simulation` block (plan §5.7 G5). Model text never fills this. */
export declare const SIMULATION_FACTS_SCHEMA: Record<string, unknown>;
/** Host gate shape for a module's `event_study` block (plan §M6-4/§M6-5). Model text never fills this. */
export declare const EVENT_STUDY_FACTS_SCHEMA: Record<string, unknown>;
export declare const PEER_EXCHANGE_SCHEMA: Record<string, unknown>;
export declare const SCENARIO_SCHEMA: Record<string, unknown>;
/**
 * `submit_analysis` receipt (plan §5.8). The credential is what the senior analyst relays in
 * `analysis_result`; the host guarantees the fields, not that the final answer repeats them.
 */
export declare const ARTIFACT_CREDENTIAL_SCHEMA: Record<string, unknown>;
/** `submit_analysis` parameters: the final artifact, minus the host-written `validation`. */
export declare const ANALYSIS_ARTIFACT_SCHEMA: Record<string, unknown>;
export declare const MODULE_MANIFEST_SCHEMA: Record<string, unknown>;
export declare const MODULE_REQUEST_SCHEMA: Record<string, unknown>;
/** Worker result. `outputs` carry refs only; large payloads live under `modules/<id>/outputs/`. */
export declare const MODULE_RESULT_SCHEMA: Record<string, unknown>;
/** `context.read_dataset` shape handed to a module; `rows` never crosses the tool boundary. */
export declare const DATASET_VIEW_SCHEMA: Record<string, unknown>;
export declare const CREATE_SNAPSHOT_PARAMETERS: Record<string, unknown>;
export declare const CREATE_SNAPSHOT_OUTPUT: Record<string, unknown>;
export declare const READ_PROFILE_PARAMETERS: Record<string, unknown>;
/** Bounded profile facts; `hint` is present when the payload was cut by the shared size gate. */
export declare const READ_PROFILE_OUTPUT: Record<string, unknown>;
export declare const LIST_MODULES_OUTPUT: Record<string, unknown>;
export declare const DESCRIBE_MODULE_OUTPUT: Record<string, unknown>;
export declare const LIST_MODULES_PARAMETERS: Record<string, unknown>;
export declare const DESCRIBE_MODULE_PARAMETERS: Record<string, unknown>;
export declare const RUN_ANALYSIS_PARAMETERS: Record<string, unknown>;
export declare const RUN_ANALYSIS_OUTPUT: Record<string, unknown>;
export declare const SUBMIT_ANALYSIS_OUTPUT: Record<string, unknown>;
/**
 * Snapshot V2 budgets. The hard cap must stay well below `MAX_RAW_READ_BYTES` in
 * `src/data-collector/store.ts` (16 MiB): `readWorkspaceJson` rejects anything larger, so a
 * snapshot above it can be created and then never loaded.
 */
export declare const SNAPSHOT_METADATA_TARGET_BYTES = 1048576;
export declare const SNAPSHOT_METADATA_HARD_BYTES = 4194304;
export declare const SNAPSHOT_INPUT_TOTAL_BYTES: number;
export declare const SNAPSHOT_INPUT_FILE_BYTES: number;
export declare const SNAPSHOT_INPUT_MAX_COUNT = 16;
/** Queue wait cap for one analysis run (global slots = 2, one run per snapshot). */
export declare const ANALYSIS_QUEUE_WAIT_MS = 120000;
export declare const SNAPSHOT_LIMITS: {
    readonly metadata_target_bytes: 1048576;
    readonly metadata_hard_bytes: 4194304;
    readonly input_total_bytes: number;
    readonly input_file_bytes: number;
    readonly input_max_count: 16;
};
export type SnapshotLimits = {
    -readonly [K in keyof typeof SNAPSHOT_LIMITS]: number;
};
export declare const SNAPSHOT_INPUT_V2_SCHEMA: Record<string, unknown>;
/** `snapshot.json` V2. `additionalProperties:false` is what keeps rows and absolute paths out. */
export declare const SNAPSHOT_FILE_V2_SCHEMA: Record<string, unknown>;
export declare const MODULE_RUN_V2_SCHEMA: Record<string, unknown>;
export declare const ARTIFACT_CHANGE_SCHEMA: Record<string, unknown>;
/** Persisted artifact V2 (`artifacts/rev-<n>.json`). The host writes every field except the conclusions. */
export declare const ARTIFACT_V2_SCHEMA: Record<string, unknown>;
