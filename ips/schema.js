/**
 * Fixed `capital_ips` storage domain: strict zod records, enums, caps, clause rules and the
 * clause fingerprint. The domain name never shares storage with `capital_watchlist` or the
 * automation profile domain; layout is single and schema version starts at 1.
 */
import { createHash } from 'node:crypto'
import z from 'zod'

export const DOMAIN_NAME = 'capital_ips'
export const SCHEMA_VERSION = 1

export const MAX_THESES = 300
export const MAX_DRAFTS = 40
export const MAX_CHECKS = 1000
export const MAX_ACTIVE_CHECKS_PER_THESIS = 5
export const MAX_EVIDENCE = 6000
export const MAX_EVIDENCE_PER_THESIS = 80
export const MAX_DECISIONS = 1000
export const MAX_DECISIONS_PER_THESIS = 40
export const MAX_PROPOSALS = 500
export const MAX_PENDING_PROPOSALS = 100
export const MAX_REVISIONS = 15000

export const MAX_BODY_BYTES = 65_536
export const FUTURE_TOLERANCE_MS = 5 * 60_000

export const OBJECTIVE_KINDS = ['preservation', 'steady_growth', 'growth', 'income', 'learning', 'other']
export const HORIZON_BUCKETS = ['lt_1y', '1_3y', '3_5y', 'gt_5y', 'layered', 'unsure']
export const LIQUIDITY_KINDS = ['none', 'within_1y', 'within_1_3y', 'unsure']
export const EXCLUSION_KINDS = ['industry', 'theme', 'market', 'instrument', 'other']
export const ALLOWED_MARKETS = ['a-share', 'hk', 'us', 'etf']
export const INVESTMENT_STYLES = ['value', 'steady_growth', 'growth', 'dividend', 'index', 'contrarian']
export const REVIEW_CADENCES = ['weekly', 'biweekly', 'monthly', 'quarterly']

export const POLICY_CLAUSES = [
  { clause: 'objective', label: '投资目标', section: '一、投资目标', kind: 'single' },
  { clause: 'horizon', label: '投资期限', section: '一、投资目标', kind: 'single' },
  { clause: 'liquidity', label: '流动性需求', section: '一、投资目标', kind: 'single' },
  { clause: 'max_drawdown_pct', label: '最大可接受回撤', section: '二、风险与约束', kind: 'number' },
  { clause: 'exclusions', label: '排除范围', section: '二、风险与约束', kind: 'list' },
  { clause: 'allowed_markets', label: '可关注范围', section: '二、风险与约束', kind: 'multi' },
  { clause: 'concentration', label: '集中度约束', section: '二、风险与约束', kind: 'number' },
  { clause: 'other_constraints', label: '其他约束', section: '二、风险与约束', kind: 'list' },
  { clause: 'investment_styles', label: '投资风格', section: '三、投资策略', kind: 'multi' },
  { clause: 'capability_circle', label: '能力圈', section: '三、投资策略', kind: 'list' },
  { clause: 'review_cadence', label: '复核频率', section: '四、监控与复核', kind: 'single' },
]
export const CLAUSE_IDS = POLICY_CLAUSES.map((entry) => entry.clause)
export const CLAUSE_BY_ID = new Map(POLICY_CLAUSES.map((entry) => [entry.clause, entry]))
export const LIST_CLAUSES = new Set(['exclusions', 'other_constraints', 'capability_circle'])

export const SUBJECT_KINDS = ['instrument', 'theme', 'industry', 'other']
export const SUBJECT_MARKETS = ['a-share', 'hk', 'us']
export const ARCHIVE_REASONS = ['invalidated', 'abandoned', 'expired', 'superseded']
export const STATUS_VALUES = ['INTACT', 'WEAKENED', 'BROKEN', 'INSUFFICIENT_EVIDENCE']
export const STATUS_LABELS = {
  INTACT: '完好',
  WEAKENED: '承压',
  BROKEN: '受损',
  INSUFFICIENT_EVIDENCE: '证据不足',
}
export const THRESHOLD_OPS = ['>=', '>', '<=', '<', 'between', 'change_pct']
export const CHECK_MODES = ['auto', 'ai_assisted', 'user_confirm']
export const CLAIM_TYPES = ['observed_fact', 'ai_inference']
export const EVIDENCE_KINDS = ['fact', 'kpi_observation', 'open_question', 'correction']
export const STANCES = ['supports', 'weakens', 'neutral', 'unclear']
export const SOURCE_TYPES = ['dataset', 'announcement', 'report', 'news', 'quote', 'financial', 'macro', 'web', 'user', 'session']
export const VERIFICATIONS = ['source_backed', 'unverified', 'disputed', 'corrected']
export const DECISION_KINDS = ['decision', 'review']
export const PROPOSAL_STATUSES = ['pending', 'accepted', 'edited', 'rejected', 'superseded']
export const PROPOSAL_TYPES = [
  'update_policy', 'update_thesis', 'set_status', 'add_check', 'update_check',
  'retire_check', 'set_lifecycle', 'record_decision',
]
export const THESIS_PROPOSAL_TYPES = PROPOSAL_TYPES.filter((type) => type !== 'update_policy')
export const REVISION_ACTIONS = [
  'create', 'edit', 'accept_proposal', 'edit_proposal', 'reject_proposal', 'confirm_draft', 'status',
  'archive', 'restore', 'observe', 'add_check', 'update_check', 'retire_check', 'decide', 'correct',
  'draft_revise', 'draft_reject', 'forget',
]

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/u
const dateString = z.string().regex(DATE_RE, 'date must be YYYY-MM-DD')
const finiteNumber = z.number().refine((value) => Number.isFinite(value), 'must be a finite number')

const itemId = z.string().min(1).max(64)
const optionalText = (max) => z.string().max(max).optional()

const objectiveSchema = z.object({
  kind: z.enum(OBJECTIVE_KINDS),
  note: z.string().max(200).nullable(),
}).strict()

const horizonSchema = z.object({
  bucket: z.enum(HORIZON_BUCKETS),
  note: z.string().max(200).nullable(),
}).strict()

const liquiditySchema = z.object({
  kind: z.enum(LIQUIDITY_KINDS),
  note: z.string().max(200).nullable(),
}).strict()

const exclusionItemSchema = z.object({
  id: itemId,
  kind: z.enum(EXCLUSION_KINDS),
  value: z.string().min(1).max(40),
  reason: z.string().max(100).nullable(),
}).strict()

const textItemSchema = z.object({ id: itemId, text: z.string().min(1).max(100) }).strict()

export const policySchema = z.object({
  schema_version: z.literal(SCHEMA_VERSION),
  version: z.number().int().min(1),
  objective: objectiveSchema.nullable(),
  horizon: horizonSchema.nullable(),
  liquidity: liquiditySchema.nullable(),
  max_drawdown_pct: finiteNumber.min(0).max(100).nullable(),
  exclusions: z.array(exclusionItemSchema).max(30),
  allowed_markets: z.array(z.enum(ALLOWED_MARKETS)).nullable(),
  concentration: z.object({
    max_single_pct: finiteNumber.min(1).max(100).nullable(),
    max_industry_pct: finiteNumber.min(1).max(100).nullable(),
  }).strict(),
  other_constraints: z.array(textItemSchema).max(20),
  investment_styles: z.array(z.enum(INVESTMENT_STYLES)).nullable(),
  capability_circle: z.array(z.object({ id: itemId, text: z.string().min(1).max(30) }).strict()).max(12),
  review_cadence: z.enum(REVIEW_CADENCES).nullable(),
  created_at: z.number().int(),
  updated_at: z.number().int(),
}).strict()

const subjectSchema = z.object({
  kind: z.enum(SUBJECT_KINDS),
  thscode: z.string().min(1).max(32).optional(),
  name: z.string().min(1).max(80),
  market: z.enum(SUBJECT_MARKETS).optional(),
}).strict()

const catalystSchema = z.object({
  id: itemId,
  text: z.string().min(1).max(120),
  date: dateString.nullable(),
}).strict()

const triggerSchema = z.object({
  id: itemId,
  text: z.string().min(1).max(120),
}).strict()

const coreSchema = z.object({
  one_liner: z.string().min(1).max(160),
  assumptions: z.array(z.string().min(1).max(200)).max(5),
  catalysts: z.array(catalystSchema).max(5),
  invalidation_triggers: z.array(triggerSchema).max(5),
  next_review_date: dateString.nullable(),
}).strict()

const statusSchema = z.object({
  value: z.enum(STATUS_VALUES),
  rationale: z.string().max(1000),
  evidence_ids: z.array(z.string().min(1).max(128)),
  trigger_ids: z.array(z.string().min(1).max(128)),
  decided_at: z.number().int(),
  decided_by: z.enum(['system', 'user']),
  proposal_id: z.string().min(1).max(128).optional(),
}).strict()

export const thesisSchema = z.object({
  id: z.string().min(1).max(64),
  schema_version: z.literal(SCHEMA_VERSION),
  subject: subjectSchema,
  lifecycle: z.enum(['active', 'archived']),
  archived_reason: z.enum(ARCHIVE_REASONS).optional(),
  archived_at: z.number().int().optional(),
  origin: z.object({
    created_by: z.enum(['ai', 'user']),
    session_id: z.string().max(200).optional(),
  }).strict(),
  confirmed: z.object({
    version: z.number().int().min(1),
    at: z.number().int(),
  }).strict().nullable(),
  core: coreSchema,
  status: statusSchema,
  anchors: z.object({ watchlist_code: z.string().max(32).optional() }).strict(),
  version: z.number().int().min(1),
  created_at: z.number().int(),
  updated_at: z.number().int(),
}).strict()

export const thresholdSchema = z.object({
  op: z.enum(THRESHOLD_OPS),
  value: finiteNumber,
  value2: finiteNumber.optional(),
  basis: z.string().max(120).optional(),
}).strict()

export const kpiSchema = z.object({
  name: z.string().min(1).max(80),
  definition: z.string().max(200).optional(),
  unit: z.string().max(20).optional(),
}).strict()

export const checkSpecSchema = z.object({
  statement: z.string().min(1).max(120),
  kpi: kpiSchema,
  threshold: thresholdSchema,
  check_mode: z.enum(CHECK_MODES),
  cadence_days: z.number().int().min(1).max(365),
  due_date: dateString.optional(),
}).strict()

export const checkSchema = z.object({
  id: z.string().min(1).max(64),
  thesis_id: z.string().min(1).max(64),
  statement: z.string().min(1).max(120),
  kpi: kpiSchema,
  threshold: thresholdSchema,
  check_mode: z.enum(CHECK_MODES),
  cadence_days: z.number().int().min(1).max(365),
  due_date: dateString.optional(),
  last_observation: z.object({
    evidence_id: z.string().min(1).max(128),
    value: finiteNumber,
    as_of: z.number().int(),
    recorded_at: z.number().int(),
    outcome: z.enum(['within', 'breached']),
  }).strict().nullable(),
  last_attempt: z.object({
    at: z.number().int(),
    outcome: z.literal('insufficient'),
    session_id: z.string().max(200),
  }).strict().optional(),
  retired_at: z.number().int().optional(),
  version: z.number().int().min(1),
  created_at: z.number().int(),
  updated_at: z.number().int(),
}).strict()

export const evidenceSourceSchema = z.object({
  type: z.enum(SOURCE_TYPES),
  locator: z.string().min(1).max(1000),
  title: z.string().max(200).optional(),
  publisher: z.string().max(120).optional(),
  captured_at: z.number().int().optional(),
}).strict()

export const evidenceSchema = z.object({
  id: z.string().min(1).max(64),
  thesis_id: z.string().min(1).max(64),
  check_id: z.string().min(1).max(64).optional(),
  claim_type: z.enum(CLAIM_TYPES),
  kind: z.enum(EVIDENCE_KINDS),
  stance: z.enum(STANCES),
  claim: z.string().min(1).max(500),
  value: z.union([finiteNumber, z.string().max(200)]).optional(),
  unit: z.string().max(20).optional(),
  outcome: z.enum(['within', 'breached']).optional(),
  as_of: z.number().int(),
  recorded_at: z.number().int(),
  recorded_by: z.enum(['ai', 'automation', 'user']),
  source: evidenceSourceSchema.optional(),
  verification: z.enum(VERIFICATIONS),
  corrected_by: z.string().min(1).max(64).optional(),
  session_id: z.string().max(200).optional(),
  run_id: z.string().max(200).optional(),
  dedup_key: z.string().min(1).max(128),
}).strict()

export const decisionSchema = z.object({
  id: z.string().min(1).max(64),
  thesis_id: z.string().min(1).max(64),
  kind: z.enum(DECISION_KINDS),
  title: z.string().max(60).optional(),
  body: z.string().min(1).max(2000),
  created_at: z.number().int(),
  created_by: z.literal('user'),
  source_refs: z.object({
    session_id: z.string().max(200).optional(),
    proposal_id: z.string().max(128).optional(),
  }).strict(),
}).strict()

const diffEntrySchema = z.object({
  path: z.string().max(200),
  label: z.string().max(120),
  before: z.any(),
  after: z.any(),
}).strict()

export const proposalSchema = z.object({
  id: z.string().min(1).max(64),
  scope: z.enum(['policy', 'thesis']),
  type: z.enum(PROPOSAL_TYPES),
  target: z.object({
    type: z.enum(['policy', 'thesis', 'check', 'decision']),
    id: z.string().min(1).max(128),
    clause: z.string().max(64).optional(),
  }).strict(),
  base_version: z.number().int().min(1).optional(),
  base_clause_hash: z.string().max(128).optional(),
  payload: z.record(z.string(), z.any()),
  diff: z.array(diffEntrySchema),
  rationale: z.string().max(500),
  evidence_ids: z.array(z.string().min(1).max(128)),
  method_refs: z.array(z.string().min(1).max(120)).optional(),
  status: z.enum(PROPOSAL_STATUSES),
  created_at: z.number().int(),
  created_by: z.enum(['ai', 'automation']),
  session_id: z.string().max(200),
  decided_at: z.number().int().optional(),
  decided_by: z.literal('user').optional(),
  decision_note: z.string().max(500).optional(),
  applied_revision_id: z.string().max(200).optional(),
}).strict()

export const revisionSchema = z.object({
  id: z.string().min(1).max(200),
  target: z.object({
    type: z.enum(['policy', 'thesis']),
    id: z.string().min(1).max(128),
  }).strict(),
  version: z.number().int().min(1),
  at: z.number().int(),
  by: z.enum(['user', 'ai', 'automation', 'system']),
  action: z.enum(REVISION_ACTIONS),
  changes: z.array(diffEntrySchema),
  note: optionalText(500),
  proposal_id: z.string().min(1).max(128).optional(),
  session_id: z.string().max(200).optional(),
}).strict()

export const domainSpec = {
  name: DOMAIN_NAME,
  version: SCHEMA_VERSION,
  layout: 'single',
  global: {
    schema: z.object({ schema: z.literal(SCHEMA_VERSION) }).strict(),
    initial: { schema: SCHEMA_VERSION },
  },
  tables: {
    policy: { valueSchema: policySchema },
    theses: { valueSchema: thesisSchema },
    checks: { valueSchema: checkSchema },
    evidence: { valueSchema: evidenceSchema },
    decisions: { valueSchema: decisionSchema },
    proposals: { valueSchema: proposalSchema },
    revisions: { valueSchema: revisionSchema },
  },
}

/** Canonical JSON for hashing: sorted object keys, no whitespace, arrays keep order. */
export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map((entry) => stableStringify(entry)).join(',')}]`
  const keys = Object.keys(value).sort().filter((key) => value[key] !== undefined)
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`
}

export function clauseHash(value) {
  return createHash('sha256').update(stableStringify(value)).digest('hex')
}

export function clauseHashesOf(policy) {
  const hashes = {}
  for (const clause of CLAUSE_IDS) hashes[clause] = clauseHash(policy?.[clause] ?? null)
  return hashes
}

export function emptyPolicy(now) {
  return {
    schema_version: SCHEMA_VERSION,
    version: 1,
    objective: null,
    horizon: null,
    liquidity: null,
    max_drawdown_pct: null,
    exclusions: [],
    allowed_markets: null,
    concentration: { max_single_pct: null, max_industry_pct: null },
    other_constraints: [],
    investment_styles: null,
    capability_circle: [],
    review_cadence: null,
    created_at: now,
    updated_at: now,
  }
}

const TABLE_ALIASES = {
  policy: 'policy', theses: 'theses', thesis: 'theses', checks: 'checks', check: 'checks',
  evidence: 'evidence', decisions: 'decisions', decision: 'decisions',
  proposals: 'proposals', proposal: 'proposals', revisions: 'revisions', revision: 'revisions',
}

export function parseRecord(table, value) {
  const name = TABLE_ALIASES[table] ?? table
  return domainSpec.tables[name].valueSchema.parse(value)
}
