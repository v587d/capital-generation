/**
 * Contracts shared by the `tools/analysis` family, the host validation layer and the Python module
 * protocol. Phase 0 fixes the shapes only: nothing here reads, writes or executes yet.
 *
 * Protocol versions are literals, not configuration: a module built for v1 must not be run under a
 * v2 request shape, and the mismatch has to fail loudly rather than be coerced.
 */
export const ANALYSIS_PROTOCOL = 'capital.analysis/v2';
export const AGENT_MESSAGE_PROTOCOL = 'capital.agent.message/v1';
/** Stable error codes (`docs/dev/senior-analysis.md` §1.9). Adding one is a protocol change. */
export const ANALYSIS_ERROR_CODES = [
    'analysis_snapshot_invalid',
    'analysis_snapshot_expired',
    'analysis_ref_unauthorized',
    'analysis_module_not_found',
    'analysis_module_not_applicable',
    'analysis_input_invalid',
    'analysis_runtime_not_ready',
    'analysis_timeout',
    'analysis_cancelled',
    'analysis_output_invalid',
    'analysis_result_too_large',
    'analysis_validation_failed',
    'analysis_peer_budget_exhausted',
    'analysis_not_implemented',
    // V2 contract (`docs/design/data-calculation-conclusion-engineering-plan.md`).
    'analysis_snapshot_too_large',
    'analysis_snapshot_corrupt',
    'analysis_snapshot_legacy',
    'analysis_input_hash_mismatch',
    'analysis_point_in_time_conflict',
    'analysis_event_time_missing',
    'analysis_adjustment_unknown',
    'analysis_calendar_mismatch',
    'analysis_run_not_found',
    'analysis_run_binding_mismatch',
    'analysis_method_version_mismatch',
    'analysis_metric_binding_invalid',
    'analysis_metric_undefined',
    'analysis_artifact_revision_conflict',
    'analysis_simulation_insufficient_data',
    'analysis_simulation_overclaim',
    'analysis_event_insufficient_data',
    'analysis_event_overclaim',
    'analysis_queue_timeout',
];
/** On-disk contract versions. Missing `schema_version` means V1 (legacy read-only). */
export const SNAPSHOT_SCHEMA_VERSION = 2;
export const ARTIFACT_SCHEMA_VERSION = 2;
/** Worker protocol version recorded in the run fingerprint (V1 workers stay runnable). */
export const WORKER_PROTOCOL_VERSION = 2;
/** One tool failure. The code travels in the message so a model can act on it without a parser. */
export class AnalysisError extends Error {
    code;
    constructor(code, message) {
        super(`${code}: ${message}`);
        this.name = 'AnalysisError';
        this.code = code;
    }
}
/** V1 → V2 display mapping (plan §5.7). Reading an old artifact must not fail on the old words. */
export const LEGACY_CLAIM_TYPES = {
    observation: 'inference',
    hypothesis: 'assumption',
};
/** The six model-facing tools of the `tools/analysis` family, in registration order. */
export const ANALYSIS_TOOL_NAMES = [
    'create_analysis_snapshot',
    'read_profile',
    'list_analysis_modules',
    'describe_analysis_module',
    'run_analysis',
    'submit_analysis',
];
