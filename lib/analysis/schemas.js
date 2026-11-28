/**
 * JSON Schemas for the analysis family and the module protocol. One carrier per shape: tools,
 * host validation and the worker all read these, so a hand-written second copy would drift.
 *
 * `additionalProperties: false` everywhere is deliberate — an undeclared field is a protocol
 * change, and silently accepting it would make the artifact contract a suggestion.
 */
const jsonObject = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const strings = (description) => ({ type: 'array', items: { type: 'string' }, ...(description === undefined ? {} : { description }) });
// `oneOf`, not `anyOf`: the host's enforced JSON-Schema subset (dsh-tools) accepts exact-one only,
// and a tool definition outside that subset makes the whole family row unsupported at boot.
const nullable = (schema) => ({ oneOf: [schema, { type: 'null' }] });
/**
 * Submit-time budgets; exceeding one names the offending section (`analysis_result_too_large`).
 * 30k: a comprehensive multi-period artifact naturally lands at 20–22k, and a 20k cap made the
 * model rewrite the same artifact for minutes instead of finishing (2026-11-25 real session).
 */
export const ARTIFACT_MAX_CHARS = 30_000;
export const HEADLINE_MAX_CHARS = 300;
export const THESIS_MAX_CHARS = 1_200;
export const STATEMENT_MAX_CHARS = 600;
export const MAX_CLAIMS = 20;
export const MAX_SCENARIOS = 8;
/** Data-gap prefixes (plan §5.10): an unregistered prefix means the module invented a vocabulary. */
export const GAP_PREFIXES = [
    'source_unavailable', 'field_missing', 'period_conflict', 'time_unavailable',
    'adjustment_unknown', 'calendar_mismatch', 'sample_insufficient', 'assumption_missing',
];
/** §5.6-2 peer round-trip budget per task_id. The send edge stops the fourth request; this is the record check. */
export const MAX_PEER_EXCHANGES = 3;
/** Bounded evidence intake: single item bytes and total count. */
export const EVIDENCE_ITEM_MAX_BYTES = 2_048;
export const EVIDENCE_MAX_ITEMS = 20;
/** `expires_at = min(created_at + 7d, earliest input retention)`. */
export const SNAPSHOT_TTL_MS = 7 * 24 * 60 * 60 * 1_000;
/** Module limits when a manifest omits one; the manifest may only tighten them. */
export const MODULE_DEFAULT_LIMITS = {
    timeout_ms: 30_000,
    max_input_rows: 200_000,
    max_output_bytes: 1_048_576,
    max_log_bytes: 65_536,
};
export const EVIDENCE_SCHEMA = jsonObject({
    source_id: { type: 'string' },
    kind: { type: 'string', enum: ['filing', 'news', 'research', 'user_material'] },
    title: { type: 'string' },
    source: { type: 'string' },
    published_at: { type: 'string' },
    url: { type: 'string' },
    excerpt: { type: 'string' },
    verification: { type: 'string', enum: ['verified_official', 'unverified', 'not_verified'] },
}, ['source_id', 'kind', 'title', 'verification']);
export const NUMBER_ANCHOR_SCHEMA = jsonObject({
    value: { type: 'number' },
    unit: { type: 'string' },
    period: { type: 'string' },
    source: jsonObject({
        kind: { type: 'string', enum: ['dataset', 'profile', 'evidence', 'computation'] },
        ref: { type: 'string' },
    }, ['kind', 'ref']),
    precision: { type: 'integer' },
}, ['value', 'unit', 'source']);
export const CLAIM_SCHEMA = jsonObject({
    claim_id: { type: 'string' },
    type: { type: 'string', enum: ['fact', 'inference', 'assumption', 'scenario'] },
    statement: { type: 'string' },
    evidence_refs: strings(),
    number_anchors: { type: 'array', items: NUMBER_ANCHOR_SCHEMA },
    confidence: { type: 'string', enum: ['low', 'medium', 'high'] },
    causal_strength: { type: 'string', enum: ['descriptive', 'associational', 'causal_with_assumptions', 'not_supported'] },
    confidence_basis: { type: 'string' },
    falsifier: { type: 'string' },
    limitations: strings(),
}, ['claim_id', 'type', 'statement', 'confidence']);
/** Persisted Calculation, V1 shape. Kept for reading old artifacts; not a model input any more. */
export const CALCULATION_SCHEMA = jsonObject({
    calculation_id: { type: 'string' },
    module_id: { type: 'string' },
    module_version: { type: 'string' },
    metric: { type: 'string' },
    value: { type: 'number' },
    unit: { type: 'string' },
    period: { type: 'string' },
    display: { type: 'string' },
    assumption_source: { type: 'string', enum: ['user', 'dataset', 'evidence', 'model_assumption', 'default'] },
    params_digest: { type: 'string' },
    analysis_run_ref: { type: 'string' },
    metric_key: { type: 'string' },
    methodology_version: { type: 'string' },
    input_refs: strings(),
}, ['calculation_id', 'module_id', 'module_version', 'metric', 'value', 'unit']);
/**
 * Calculation V2 as the model submits it: a run ref plus a metric key. The host fills the value from
 * that run's `result.json` — a number the model types itself is not replayable and is not accepted.
 */
export const CALCULATION_V2_SCHEMA = jsonObject({
    calculation_id: { type: 'string' },
    analysis_run_ref: { type: 'string' },
    metric_key: { type: 'string' },
    unit: { type: 'string' },
    period: { type: 'string' },
    display: { type: 'string' },
    assumption_source: { type: 'string', enum: ['user', 'dataset', 'evidence', 'model_assumption', 'default'] },
}, ['calculation_id', 'analysis_run_ref', 'metric_key', 'unit']);
/** Host gate shape for a module's `simulation` block (plan §5.7 G5). Model text never fills this. */
export const SIMULATION_FACTS_SCHEMA = jsonObject({
    grade: { type: 'string', enum: ['signal_replay', 'constrained_simulation', 'insufficient_data'] },
    cost_basis: { type: 'string', enum: ['net', 'gross'] },
    out_of_sample: { type: 'boolean' },
    restated_history: { type: 'boolean' },
    constraints: { type: 'object' },
    fee_rules: { type: 'array', items: { type: 'object' } },
    /** Host-added when the facts land in the artifact; modules do not author it. */
    analysis_run_ref: { type: 'string' },
    audit: jsonObject({
        status: { type: 'string', enum: ['PASS', 'WARN', 'FAIL'] },
        reasons: strings(),
        evidence: strings(),
        uncovered_risks: strings(),
    }, ['status', 'reasons', 'uncovered_risks']),
}, ['grade', 'audit']);
/** Host gate shape for a module's `event_study` block (plan §M6-4/§M6-5). Model text never fills this. */
export const EVENT_STUDY_FACTS_SCHEMA = jsonObject({
    method: { type: 'string', enum: ['market_adjusted', 'market_model'] },
    methodology_version: { type: 'string' },
    sample_size: { type: 'integer' },
    requested_events: { type: 'integer' },
    excluded_events: { type: 'integer' },
    window: jsonObject({ before: { type: 'integer' }, after: { type: 'integer' } }, ['before', 'after']),
    estimation_window: { type: 'integer' },
    estimation_observations: { type: 'integer' },
    benchmark: { type: 'object' },
    calendar: { type: 'object' },
    causal_strength: { type: 'string', enum: ['descriptive', 'associational'] },
    point_in_time: { type: 'string', enum: ['as_known_then', 'ex_post'] },
    clustering: { type: 'object' },
    multiple_testing: { type: 'object' },
    /** Host-added when the facts land in the artifact; modules do not author it. */
    analysis_run_ref: { type: 'string' },
    audit: jsonObject({
        status: { type: 'string', enum: ['PASS', 'WARN', 'FAIL'] },
        reasons: strings(),
        evidence: strings(),
        uncovered_risks: strings(),
    }, ['status', 'reasons', 'uncovered_risks']),
}, ['method', 'methodology_version', 'sample_size', 'requested_events', 'excluded_events', 'window',
    'estimation_window', 'estimation_observations', 'benchmark', 'calendar', 'causal_strength',
    'point_in_time', 'clustering', 'multiple_testing', 'audit']);
export const PEER_EXCHANGE_SCHEMA = jsonObject({
    peer: { type: 'string' },
    type: { type: 'string' },
    request_id: { type: 'string' },
    answered: { type: 'boolean' },
}, ['peer', 'type', 'request_id', 'answered']);
export const SCENARIO_SCHEMA = jsonObject({
    name: { type: 'string' },
    assumptions: strings(),
    outcome: { type: 'string' },
    triggers: strings(),
}, ['name', 'assumptions']);
/**
 * `submit_analysis` receipt (plan §5.8). The credential is what the senior analyst relays in
 * `analysis_result`; the host guarantees the fields, not that the final answer repeats them.
 */
export const ARTIFACT_CREDENTIAL_SCHEMA = jsonObject({
    artifact_ref: { type: 'string' },
    artifact_hash: { type: 'string' },
    revision: { type: 'integer' },
    status: { type: 'string', enum: ['completed', 'partial', 'blocked'] },
    validation_status: { type: 'string', enum: ['pass', 'warning'] },
    methods: strings(),
    data_cutoff: nullable({ type: 'string' }),
    temporal_mode: { type: 'string', enum: ['as_known_then', 'ex_post'] },
    gaps: { type: 'integer' },
    limitations: { type: 'integer' },
    simulation_grade: nullable({ type: 'string' }),
    event_sample_size: nullable({ type: 'integer' }),
}, [
    'artifact_ref', 'artifact_hash', 'revision', 'status', 'validation_status', 'methods', 'data_cutoff',
    'temporal_mode', 'gaps', 'limitations', 'simulation_grade', 'event_sample_size',
]);
/** `submit_analysis` parameters: the final artifact, minus the host-written `validation`. */
export const ANALYSIS_ARTIFACT_SCHEMA = jsonObject({
    analysis_id: { type: 'string' },
    task_id: { type: 'string' },
    snapshot_id: { type: 'string' },
    status: { type: 'string', enum: ['completed', 'partial', 'blocked'] },
    evidence_level: { type: 'string', enum: ['sufficient', 'limited', 'insufficient'] },
    headline: { type: 'string' },
    thesis: { type: 'string' },
    support_claims: { type: 'array', items: CLAIM_SCHEMA },
    counter_claims: { type: 'array', items: CLAIM_SCHEMA },
    alternative_explanations: strings(),
    contradictions: strings(),
    calculations: { type: 'array', items: CALCULATION_V2_SCHEMA },
    scenarios: { type: 'array', items: SCENARIO_SCHEMA },
    invalidation_conditions: strings(),
    unresolved_gaps: strings(),
    limitations: strings(),
    methods_used: {
        type: 'array',
        items: jsonObject({
            module_id: { type: 'string' },
            module_version: { type: 'string' },
            module_run_ids: strings(),
        }, ['module_id', 'module_version']),
    },
    peer_exchanges: { type: 'array', items: PEER_EXCHANGE_SCHEMA },
    /** Names the run whose result carries `simulation`; values are copied from it by the host. */
    simulation_run_ref: { type: 'string' },
    /** Names the run whose result carries `event_study`; values are copied from it by the host. */
    event_study_run_ref: { type: 'string' },
}, [
    'analysis_id', 'task_id', 'snapshot_id', 'status', 'evidence_level', 'headline', 'thesis',
    'support_claims', 'counter_claims', 'alternative_explanations', 'contradictions', 'calculations',
    'scenarios', 'invalidation_conditions', 'unresolved_gaps', 'limitations', 'methods_used', 'peer_exchanges',
]);
export const MODULE_MANIFEST_SCHEMA = jsonObject({
    id: { type: 'string' },
    version: { type: 'string' },
    entrypoint: { type: 'string' },
    runtime: { type: 'string', enum: ['python'] },
    description: { type: 'string' },
    roles: strings(),
    capabilities: { type: 'array', items: { type: 'string', enum: ['dataset.read', 'profile.read', 'evidence.read'] } },
    required_fields: strings(),
    input_schema: { type: 'object' },
    output_schema: { type: 'object' },
    assumptions: strings(),
    applicability: strings(),
    limits: jsonObject({
        timeout_ms: { type: 'integer' },
        max_input_rows: { type: 'integer' },
        max_output_bytes: { type: 'integer' },
        max_log_bytes: { type: 'integer' },
    }, ['timeout_ms', 'max_input_rows', 'max_output_bytes', 'max_log_bytes']),
    temporal_aware: { type: 'boolean' },
    display_name: { type: 'string' },
    reuse: jsonObject({
        allow_partial: { type: 'boolean' },
        allow_blocked: { type: 'boolean' },
    }),
    provenance: jsonObject({
        source_type: { type: 'string', enum: ['original', 'adapted'] },
        repository: { type: 'string' },
        commit: { type: 'string' },
        license: { type: 'string' },
    }, ['source_type', 'license']),
}, ['id', 'version', 'entrypoint', 'runtime', 'description', 'roles', 'capabilities', 'limits', 'provenance']);
export const MODULE_REQUEST_SCHEMA = jsonObject({
    protocol: { type: 'string', enum: ['capital.analysis/v2'] },
    task_id: { type: 'string' },
    analysis_id: { type: 'string' },
    module_run_id: { type: 'string' },
    snapshot_id: { type: 'string' },
    as_of: { type: 'string' },
    inputs: jsonObject({
        datasets: { type: 'array', items: jsonObject({ dataset_id: { type: 'string' } }, ['dataset_id']) },
        profiles: { type: 'array', items: jsonObject({ profile_id: { type: 'string' } }, ['profile_id']) },
        evidence: { type: 'array', items: EVIDENCE_SCHEMA },
    }, ['datasets', 'profiles', 'evidence']),
    temporal: jsonObject({
        mode: { type: 'string', enum: ['as_known_then', 'ex_post'] },
        as_of: { type: 'string' },
        data_cutoff: { type: 'string' },
    }, ['mode', 'as_of']),
    params: { type: 'object' },
}, ['protocol', 'task_id', 'analysis_id', 'module_run_id', 'snapshot_id', 'as_of', 'inputs', 'params']);
/** Worker result. `outputs` carry refs only; large payloads live under `modules/<id>/outputs/`. */
export const MODULE_RESULT_SCHEMA = jsonObject({
    status: { type: 'string', enum: ['completed', 'partial', 'blocked', 'failed'] },
    summary: { type: 'string' },
    metrics: { type: 'object' },
    claims: { type: 'array', items: CLAIM_SCHEMA },
    assumptions: strings(),
    methodology_log: strings(),
    sensitivity: { type: 'object' },
    limitations: strings(),
    data_gaps: strings(),
    outputs: { type: 'array', items: jsonObject({ name: { type: 'string' }, ref: { type: 'string' } }, ['name', 'ref']) },
    simulation: SIMULATION_FACTS_SCHEMA,
    event_study: EVENT_STUDY_FACTS_SCHEMA,
}, [
    'status', 'summary', 'metrics', 'claims', 'assumptions', 'methodology_log', 'sensitivity',
    'limitations', 'data_gaps', 'outputs',
]);
/** `context.read_dataset` shape handed to a module; `rows` never crosses the tool boundary. */
export const DATASET_VIEW_SCHEMA = jsonObject({
    shape: { type: 'string', enum: ['rows', 'document'] },
    columns: { type: 'array', items: jsonObject({ name: { type: 'string' }, type: { type: 'string' }, nullable: { type: 'boolean' } }, ['name', 'type', 'nullable']) },
    row_count: { type: 'integer' },
    rows: { type: 'array', items: { type: 'object' } },
    envelope: nullable({ type: 'object' }),
    time_axis: nullable(jsonObject({ column: { type: 'string' }, unit: { type: 'string' }, tz: { type: 'string' } }, ['column', 'unit', 'tz'])),
    truncated: { type: 'boolean' },
    source: jsonObject({ dataset_id: { type: 'string' }, captured_at: { type: 'integer' }, params_digest: { type: 'string' } }, ['dataset_id', 'captured_at', 'params_digest']),
}, ['shape', 'columns', 'row_count', 'rows', 'truncated', 'source']);
export const CREATE_SNAPSHOT_PARAMETERS = jsonObject({
    task_id: { type: 'string' },
    question: { type: 'string' },
    instrument: { type: 'string' },
    purpose: { type: 'string', enum: ['observe', 'research', 'holding_review'] },
    horizon: { type: 'string' },
    depth: { type: 'string', enum: ['quick', 'standard', 'deep'] },
    as_of: { type: 'string' },
    data_cutoff: { type: 'string' },
    dataset_refs: { type: 'array', items: jsonObject({ dataset_id: { type: 'string' } }, ['dataset_id']) },
    profile_refs: { type: 'array', items: jsonObject({ profile_id: { type: 'string' } }, ['profile_id']) },
    evidence: { type: 'array', items: EVIDENCE_SCHEMA },
    prior_analysis_refs: strings(),
    constraints: { type: 'object' },
    temporal_mode: { type: 'string', enum: ['as_known_then', 'ex_post'] },
}, ['task_id', 'question', 'purpose', 'depth', 'as_of']);
export const CREATE_SNAPSHOT_OUTPUT = jsonObject({
    analysis_snapshot_ref: { type: 'string' },
    analysis_id: { type: 'string' },
    input_fingerprint: { type: 'string' },
    expires_at: { type: 'string' },
    coverage: { type: 'object' },
    limitations: strings(),
}, ['analysis_snapshot_ref', 'analysis_id', 'input_fingerprint', 'expires_at', 'coverage', 'limitations']);
export const READ_PROFILE_PARAMETERS = jsonObject({
    profile_ref: { type: 'string' },
    columns_of_interest: strings(),
}, ['profile_ref']);
/** Bounded profile facts; `hint` is present when the payload was cut by the shared size gate. */
export const READ_PROFILE_OUTPUT = jsonObject({
    profile_ref: { type: 'string' },
    columns: strings(),
    facts: { type: 'object' },
    time_axis: nullable(jsonObject({ column: { type: 'string' }, unit: { type: 'string' }, tz: { type: 'string' } }, ['column', 'unit', 'tz'])),
    hint: { type: 'string' },
}, ['profile_ref', 'columns']);
export const LIST_MODULES_OUTPUT = jsonObject({
    modules: {
        type: 'array',
        items: jsonObject({
            id: { type: 'string' },
            version: { type: 'string' },
            description: { type: 'string' },
            capabilities: strings(),
            applicability: strings(),
            limits: { type: 'object' },
        }, ['id', 'version', 'description', 'capabilities', 'applicability', 'limits']),
    },
}, ['modules']);
export const DESCRIBE_MODULE_OUTPUT = jsonObject({
    module_id: { type: 'string' },
    version: { type: 'string' },
    input_schema: { type: 'object' },
    output_schema: { type: 'object' },
    required_fields: strings(),
    assumptions: strings(),
    capabilities: strings(),
    temporal_aware: { type: 'boolean' },
    limits: { type: 'object' },
}, ['module_id', 'version', 'input_schema', 'output_schema', 'required_fields', 'assumptions', 'capabilities', 'limits']);
export const LIST_MODULES_PARAMETERS = jsonObject({});
export const DESCRIBE_MODULE_PARAMETERS = jsonObject({ module_id: { type: 'string' } }, ['module_id']);
export const RUN_ANALYSIS_PARAMETERS = jsonObject({
    analysis_snapshot_ref: { type: 'string' },
    module_id: { type: 'string' },
    params: { type: 'object' },
}, ['analysis_snapshot_ref', 'module_id']);
export const RUN_ANALYSIS_OUTPUT = jsonObject({
    analysis_run_ref: { type: 'string' },
    module_id: { type: 'string' },
    module_version: { type: 'string' },
    module_code_hash: { type: 'string' },
    status: { type: 'string', enum: ['completed', 'partial', 'blocked', 'failed'] },
    summary: { type: 'string' },
    metrics: { type: 'object' },
    assumptions: strings(),
    methodology: strings(),
    limitations: strings(),
    data_gaps: strings(),
    /** Opaque refs to large outputs; the payload itself never crosses the tool boundary. */
    output_refs: strings(),
    /** Simulation credential for backtest modules; absent for other modules. */
    simulation: { type: 'object' },
    /** Event-study facts for `event_study`; absent for other modules. */
    event_study: { type: 'object' },
    sensitivity: { type: 'object' },
    validation: jsonObject({
        status: { type: 'string', enum: ['pass', 'warning'] },
        issues: { type: 'array', items: { type: 'object' } },
    }, ['status', 'issues']),
    reused: { type: 'boolean' },
}, [
    'analysis_run_ref', 'module_id', 'module_version', 'module_code_hash', 'status', 'summary', 'metrics',
    'assumptions', 'methodology', 'limitations', 'data_gaps', 'output_refs', 'validation', 'reused',
]);
export const SUBMIT_ANALYSIS_OUTPUT = jsonObject({
    analysis_ref: { type: 'string' },
    status: { type: 'string', enum: ['accepted'] },
    validation: jsonObject({
        status: { type: 'string', enum: ['pass', 'warning'] },
        issues: { type: 'array', items: { type: 'object' } },
    }, ['status', 'issues']),
    credential: ARTIFACT_CREDENTIAL_SCHEMA,
}, ['analysis_ref', 'status', 'validation', 'credential']);
/**
 * Snapshot V2 budgets. The hard cap must stay well below `MAX_RAW_READ_BYTES` in
 * `src/data-collector/store.ts` (16 MiB): `readWorkspaceJson` rejects anything larger, so a
 * snapshot above it can be created and then never loaded.
 */
export const SNAPSHOT_METADATA_TARGET_BYTES = 1_048_576;
export const SNAPSHOT_METADATA_HARD_BYTES = 4_194_304;
export const SNAPSHOT_INPUT_TOTAL_BYTES = 64 * 1024 * 1024;
export const SNAPSHOT_INPUT_FILE_BYTES = 16 * 1024 * 1024;
export const SNAPSHOT_INPUT_MAX_COUNT = 16;
/** Queue wait cap for one analysis run (global slots = 2, one run per snapshot). */
export const ANALYSIS_QUEUE_WAIT_MS = 120_000;
export const SNAPSHOT_LIMITS = {
    metadata_target_bytes: SNAPSHOT_METADATA_TARGET_BYTES,
    metadata_hard_bytes: SNAPSHOT_METADATA_HARD_BYTES,
    input_total_bytes: SNAPSHOT_INPUT_TOTAL_BYTES,
    input_file_bytes: SNAPSHOT_INPUT_FILE_BYTES,
    input_max_count: SNAPSHOT_INPUT_MAX_COUNT,
};
const schemaVersion = (version) => ({ type: 'integer', enum: [version] });
export const SNAPSHOT_INPUT_V2_SCHEMA = jsonObject({
    input_id: { type: 'string' },
    kind: { type: 'string', enum: ['dataset', 'profile', 'evidence'] },
    source_ref: { type: 'string' },
    path: { type: 'string' },
    sha256: { type: 'string' },
    byte_size: { type: 'integer' },
    row_count: { type: 'integer' },
    column_count: { type: 'integer' },
    schema_digest: { type: 'string' },
    time_axis: jsonObject({ column: { type: 'string' }, unit: { type: 'string' }, tz: { type: 'string' } }, ['column', 'unit', 'tz']),
    temporal_basis: { type: 'string', enum: ['exchange_time', 'disclosure', 'report_period', 'unknown'] },
    available_at: { type: 'string' },
    published_at: { type: 'string' },
    effective_at: { type: 'string' },
    retention_until: { type: 'integer' },
}, ['input_id', 'kind', 'source_ref', 'path', 'sha256', 'byte_size', 'schema_digest', 'temporal_basis']);
/** `snapshot.json` V2. `additionalProperties:false` is what keeps rows and absolute paths out. */
export const SNAPSHOT_FILE_V2_SCHEMA = jsonObject({
    schema_version: schemaVersion(2),
    analysis_id: { type: 'string' },
    task_id: { type: 'string' },
    question: { type: 'string' },
    instrument: { type: 'string' },
    purpose: { type: 'string', enum: ['observe', 'research', 'holding_review'] },
    horizon: { type: 'string' },
    depth: { type: 'string', enum: ['quick', 'standard', 'deep'] },
    as_of: { type: 'string' },
    data_cutoff: { type: 'string' },
    temporal_mode: { type: 'string', enum: ['as_known_then', 'ex_post'] },
    inputs: { type: 'array', items: SNAPSHOT_INPUT_V2_SCHEMA },
    dataset_refs: { type: 'array', items: { type: 'object' } },
    profile_refs: { type: 'array', items: { type: 'object' } },
    evidence: { type: 'array', items: { type: 'object' } },
    prior_analysis_refs: strings(),
    constraints: { type: 'object' },
    limitations: strings(),
    input_fingerprint: { type: 'string' },
    created_at: { type: 'integer' },
    expires_at: { type: 'integer' },
}, [
    'schema_version', 'analysis_id', 'task_id', 'question', 'purpose', 'depth', 'as_of',
    'temporal_mode', 'inputs', 'dataset_refs', 'profile_refs', 'evidence', 'prior_analysis_refs',
    'constraints', 'limitations', 'input_fingerprint', 'created_at', 'expires_at',
]);
export const MODULE_RUN_V2_SCHEMA = jsonObject({
    module_run_id: { type: 'string' },
    analysis_id: { type: 'string' },
    snapshot_id: { type: 'string' },
    module_id: { type: 'string' },
    module_version: { type: 'string' },
    module_code_hash: { type: 'string' },
    worker_protocol_version: schemaVersion(2),
    runtime: { type: 'object' },
    params_digest: { type: 'string' },
    run_fingerprint: { type: 'string' },
    status: { type: 'string', enum: ['queued', 'running', 'completed', 'partial', 'blocked', 'failed', 'cancelled', 'timed_out'] },
    queued_at: { type: 'integer' },
    started_at: { type: 'integer' },
    finished_at: { type: 'integer' },
    queue_ms: { type: 'integer' },
    exec_ms: { type: 'integer' },
    error: { type: 'object' },
    result_ref: { type: 'string' },
    output_refs: strings(),
    reused_from: { type: 'string' },
}, ['module_run_id', 'analysis_id', 'snapshot_id', 'module_id', 'module_version', 'module_code_hash',
    'worker_protocol_version', 'runtime', 'params_digest', 'run_fingerprint', 'status']);
export const ARTIFACT_CHANGE_SCHEMA = jsonObject({
    category: { type: 'string', enum: ['data_update', 'method_change', 'assumption_change', 'conclusion_change'] },
    detail: { type: 'string' },
}, ['category', 'detail']);
/** Persisted artifact V2 (`artifacts/rev-<n>.json`). The host writes every field except the conclusions. */
export const ARTIFACT_V2_SCHEMA = jsonObject({
    schema_version: schemaVersion(2),
    artifact_id: { type: 'string' },
    task_id: { type: 'string' },
    snapshot_id: { type: 'string' },
    revision: { type: 'integer' },
    supersedes: { type: 'string' },
    artifact_hash: { type: 'string' },
    status: { type: 'string', enum: ['completed', 'partial', 'blocked'] },
    evidence_level: { type: 'string', enum: ['sufficient', 'limited', 'insufficient'] },
    headline: { type: 'string' },
    thesis: { type: 'string' },
    support_claims: { type: 'array', items: CLAIM_SCHEMA },
    counter_claims: { type: 'array', items: CLAIM_SCHEMA },
    alternative_explanations: strings(),
    contradictions: strings(),
    calculations: { type: 'array', items: CALCULATION_SCHEMA },
    scenarios: { type: 'array', items: { type: 'object' } },
    invalidation_conditions: strings(),
    unresolved_gaps: strings(),
    limitations: strings(),
    methods_used: { type: 'array', items: jsonObject({ module_id: { type: 'string' }, module_version: { type: 'string' }, module_run_ids: strings() }, ['module_id', 'module_version']) },
    peer_exchanges: { type: 'array', items: PEER_EXCHANGE_SCHEMA },
    changes: { type: 'array', items: ARTIFACT_CHANGE_SCHEMA },
    simulation: { type: 'object' },
    event_study: EVENT_STUDY_FACTS_SCHEMA,
    validation: jsonObject({
        status: { type: 'string', enum: ['pass', 'warning'] },
        issues: { type: 'array', items: { type: 'object' } },
    }, ['status', 'issues']),
    created_at: { type: 'integer' },
}, ['schema_version', 'artifact_id', 'task_id', 'snapshot_id', 'revision', 'artifact_hash', 'status',
    'evidence_level', 'headline', 'thesis', 'support_claims', 'counter_claims', 'alternative_explanations',
    'contradictions', 'calculations', 'scenarios', 'invalidation_conditions', 'unresolved_gaps', 'limitations',
    'methods_used', 'peer_exchanges', 'changes', 'validation', 'created_at']);
