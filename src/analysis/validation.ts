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
import type {
  AnalysisArtifact,
  AnalysisErrorCode,
  AnalysisSnapshot,
  Calculation,
  CalculationV2,
  Claim,
  ModuleManifest,
  ModuleResult,
  ModuleRunRecordV2,
  NumberAnchor,
  ValidationIssue,
} from './types.js'
import { GAP_PREFIXES, HEADLINE_MAX_CHARS, MAX_CLAIMS, MAX_PEER_EXCHANGES, MAX_SCENARIOS, STATEMENT_MAX_CHARS, THESIS_MAX_CHARS } from './schemas.js'

type Json = Record<string, unknown>

/** Subset of JSON Schema used by the protocol: types, properties, required, items, enum, bounds. */
export function validateAgainstSchema(value: unknown, schema: Json | undefined, path = '$'): string[] {
  if (schema === undefined || Object.keys(schema).length === 0) return []
  const issues: string[] = []
  if (Array.isArray(schema.anyOf)) {
    const failures = schema.anyOf.map((option) => validateAgainstSchema(value, option as Json, path))
    if (failures.every((items) => items.length > 0)) issues.push(`${path} 不满足任何允许的形态`)
    return issues
  }
  const type = schema.type
  if (typeof type === 'string' && !matchesType(value, type)) {
    issues.push(`${path} 应为 ${type}，实际是 ${describeType(value)}`)
    return issues
  }
  if (Array.isArray(schema.enum) && !schema.enum.some((item) => item === value)) {
    issues.push(`${path} 必须是 ${schema.enum.join(' / ')} 之一`)
  }
  if (typeof value === 'string') {
    const maxLength = schema.maxLength
    if (typeof maxLength === 'number' && value.length > maxLength) issues.push(`${path} 超长：${value.length} > ${maxLength}`)
  }
  if (typeof value === 'number' && typeof schema.minimum === 'number' && value < schema.minimum) {
    issues.push(`${path} 小于最小值 ${schema.minimum}`)
  }
  if (Array.isArray(value)) {
    if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) {
      issues.push(`${path} 条目过多：${value.length} > ${schema.maxItems}`)
    }
    if (schema.items !== undefined) {
      value.forEach((item, index) => issues.push(...validateAgainstSchema(item, schema.items as Json, `${path}[${index}]`)))
    }
  }
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const record = value as Json
    const properties = (schema.properties ?? {}) as Record<string, Json>
    const required = Array.isArray(schema.required) ? schema.required as string[] : []
    for (const key of required) {
      if (record[key] === undefined) issues.push(`${path}.${key} 是必填字段`)
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(record)) {
        if (!(key in properties)) issues.push(`${path}.${key} 是未声明的字段`)
      }
    }
    for (const [key, childSchema] of Object.entries(properties)) {
      if (record[key] !== undefined) issues.push(...validateAgainstSchema(record[key], childSchema, `${path}.${key}`))
    }
  }
  return issues
}

function matchesType(value: unknown, type: string): boolean {
  switch (type) {
    case 'object': return value !== null && typeof value === 'object' && !Array.isArray(value)
    case 'array': return Array.isArray(value)
    case 'string': return typeof value === 'string'
    case 'boolean': return typeof value === 'boolean'
    case 'integer': return typeof value === 'number' && Number.isInteger(value)
    case 'number': return typeof value === 'number' && Number.isFinite(value)
    case 'null': return value === null
    default: return true
  }
}

function describeType(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  if (typeof value === 'number' && !Number.isFinite(value)) return 'non-finite number'
  return typeof value
}

/** Lossless JSON: `undefined`, `NaN`, `Infinity` and array holes must not cross the boundary. */
export function losslessIssues(value: unknown, path = '$'): string[] {
  if (value === undefined) return [`${path} 是 undefined`]
  if (typeof value === 'number' && !Number.isFinite(value)) return [`${path} 是 ${String(value)}（非有限数）`]
  if (typeof value === 'function' || typeof value === 'symbol' || typeof value === 'bigint') return [`${path} 是 ${typeof value}`]
  if (Array.isArray(value)) {
    const issues: string[] = []
    for (let index = 0; index < value.length; index += 1) {
      if (!(index in value)) issues.push(`${path}[${index}] 是数组空洞`)
      else issues.push(...losslessIssues(value[index], `${path}[${index}]`))
    }
    return issues
  }
  if (value !== null && typeof value === 'object') {
    const issues: string[] = []
    for (const [key, item] of Object.entries(value as Json)) issues.push(...losslessIssues(item, `${path}.${key}`))
    return issues
  }
  return []
}

export interface ModuleResultValidation {
  readonly ok: boolean
  readonly issues: readonly ValidationIssue[]
  readonly result: Record<string, unknown> | undefined
}

/** Validate the worker's result object: lossless, then the manifest's declared output schema. */
export function validateModuleResult(value: unknown, manifest: ModuleManifest): ModuleResultValidation {
  const issues: ValidationIssue[] = []
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return {
      ok: false,
      issues: [{ code: 'analysis_output_invalid', severity: 'error', detail: '模块结果必须是 JSON 对象' }],
      result: undefined,
    }
  }
  for (const detail of losslessIssues(value)) {
    issues.push({ code: 'analysis_output_invalid', severity: 'error', detail })
  }
  const schema = (manifest.output_schema ?? {}) as Json
  for (const detail of validateAgainstSchema(value, schema)) {
    issues.push({ code: 'analysis_output_invalid', severity: 'error', detail })
  }
  const result = value as Record<string, unknown>
  if (typeof result.status !== 'string') issues.push({ code: 'analysis_output_invalid', severity: 'error', field: 'status', detail: '模块结果缺 status' })
  if (typeof result.summary !== 'string') issues.push({ code: 'analysis_output_invalid', severity: 'error', field: 'summary', detail: '模块结果缺 summary' })
  if (!Array.isArray(result.limitations)) issues.push({ code: 'analysis_output_invalid', severity: 'error', field: 'limitations', detail: '模块结果缺 limitations 数组' })
  if (!Array.isArray(result.data_gaps)) issues.push({ code: 'analysis_output_invalid', severity: 'error', field: 'data_gaps', detail: '模块结果缺 data_gaps 数组' })
  // §12.2: a result without assumptions or a method log is not reproducible, so it cannot be audited.
  for (const [field, label] of [['assumptions', '假设'], ['methodology_log', '方法日志']] as const) {
    const items = result[field]
    if (!Array.isArray(items) || items.length === 0) {
      issues.push({ code: 'analysis_output_invalid', severity: 'error', field, detail: `模块结果必须写明${label}（至少一条）` })
    } else if (items.some((item) => typeof item !== 'string' || item.trim() === '')) {
      issues.push({ code: 'analysis_output_invalid', severity: 'error', field, detail: `${label}里不能有空串或非字符串` })
    }
  }
  // §5.10: data gaps are protocol vocabulary. A free-text gap would be uncountable downstream.
  for (const gap of Array.isArray(result.data_gaps) ? result.data_gaps : []) {
    const ok = typeof gap === 'string' && GAP_PREFIXES.some((prefix) => gap.startsWith(`${prefix}: `))
    if (!ok) {
      issues.push({
        code: 'analysis_output_invalid',
        severity: 'error',
        field: 'data_gaps',
        detail: `数据缺口必须以 ${GAP_PREFIXES.join(' / ')} 之一开头：${String(gap).slice(0, 80)}`,
      })
    }
  }
  return { ok: issues.every((issue) => issue.severity !== 'error'), issues, result }
}

// ── artifact validation ────────────────────────────────────────────────────────────────────────

export interface ArtifactValidation {
  readonly tier1: readonly ValidationIssue[]
  readonly tier2: readonly ValidationIssue[]
  readonly tier3: readonly ValidationIssue[]
}

const UNIT_CONSTANTS = new Set([1e4, 1e6, 1e8, 1e12])
const YEAR = /^(?:19|20)\d{2}$/u
// Thousands separators are display formatting, not a digit boundary: `30,000,515,859.60` is one
// number. Without this a comma-grouped amount becomes five unrelated tokens and every one of them
// looks unanchored (2026-11-25 real session: submit rejected with 30/000/515/859.60 …).
const NUMBER_TOKEN = /-?\d{1,3}(?:,\d{3})+(?:\.\d+)?|-?\d+(?:\.\d+)?/gu
const PERCENT_AFTER = /^\s*[%％]/u
// Six-digit securities codes (`600519`, `000858`, `300750`, `920000`, funds `510300`) are identifiers,
// not measured values. Amounts that start with 1 or 2 still need an anchor.
const SECURITY_CODE = /^(?:0|[3-9])\d{5}$/u
const COUNT_CLASSIFIER = /^\s*[个条项期只家次类轮档组段页册笔位名张份套种年]/u
/** Index short-name numbers that must never be read as measured values. */
const INDEX_NAME_VALUES = new Set([50, 100, 300, 500, 1000])
/** Clock times and calendar dates are identifiers in prose, never measured quantities. */
const CLOCK_TIME = /(?<![\d:])(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?![\d:])/gu
const CALENDAR_DATE = /(?<!\d)(?:(?:19|20)\d{2}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}\s*月\s*\d{1,2}\s*日|(?:19|20)\d{2}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日)(?!\d)/gu

/**
 * Plan §4 invariant 8 / Q-01 / §M6-4: a historical simulation may not be described as live validation,
 * a proven executable strategy or a guaranteed return, and an event study may not turn a statistical
 * association into causal language. Negated sentences ("不是实盘验证") are allowed — the point is the
 * claim, not the word.
 */
const SIMULATION_OVERCLAIM = /实盘验证|已证明可执行|保证收益|稳赚不赔|无风险套利|必赚|稳赚/gu
/** `公告/事件 … 导致/造成 … 股价/上涨/收益` and `证明/证实 … 因果` are the banned event-study moves. */
const EVENT_OVERCLAIM = /因果(?:关系)?(?:成立|确立|已证明)|(?:证明|证实|确认)[^。；\n]{0,12}(?:公告|事件)[^。；\n]{0,12}(?:因果|导致|造成|引起)|(?:公告|事件)[^。；\n]{0,10}(?:导致|造成|引起)[^。；\n]{0,8}(?:股价|上涨|下跌|超额|收益)/gu
const NEGATION = /不|非|未|无|没有|不是|不算|并非|禁止|无法/u

interface OverclaimRule {
  readonly code: 'simulation_overclaim' | 'event_overclaim'
  readonly pattern: RegExp
  readonly detail: (match: string) => string
}

const OVERCLAIM_RULES: readonly OverclaimRule[] = [
  {
    code: 'simulation_overclaim',
    pattern: SIMULATION_OVERCLAIM,
    detail: (match) => `含过度表述「${match}」：历史模拟不得写成实盘验证、已证明可执行或保证收益`,
  },
  {
    code: 'event_overclaim',
    pattern: EVENT_OVERCLAIM,
    detail: (match) => `含过度表述「${match}」：事件研究不得把统计关联写成因果关系或确定性影响`,
  },
]

interface NumberToken {
  readonly text: string
  readonly value: number
  readonly percent: boolean
  readonly start: number
}

/** Numeric tokens with just enough context to honour the exemption set. */
export function numberTokens(text: string): NumberToken[] {
  const tokens: NumberToken[] = []
  for (const match of text.matchAll(NUMBER_TOKEN)) {
    const start = match.index ?? 0
    const raw = match[0]
    const value = Number(raw.replace(/,/gu, ''))
    if (!Number.isFinite(value)) continue
    tokens.push({ text: raw, value, percent: PERCENT_AFTER.test(text.slice(start + raw.length)), start })
  }
  return tokens
}

function tolerance(precision: number | undefined): number {
  const digits = typeof precision === 'number' && precision >= 0 && precision <= 12 ? precision : 4
  return 0.5 * 10 ** -digits
}

function tokenInsideLexeme(token: NumberToken, source: string, pattern: RegExp): boolean {
  for (const match of source.matchAll(pattern)) {
    const start = match.index ?? 0
    const end = start + match[0].length
    if (token.start >= start && token.start + token.text.length <= end) return true
  }
  return false
}

function exemptToken(token: NumberToken, source: string): boolean {
  // Digits inside an identifier (`claim_1`, `FY2025`) are not quantities.
  const before = source[token.start - 1]
  const after = source[token.start + token.text.length]
  if ((before !== undefined && /[A-Za-z_]/u.test(before)) || (after !== undefined && /[A-Za-z_]/u.test(after))) return true
  if (!token.percent && YEAR.test(token.text)) return true
  // Times and dates (`11:00至11:29`, `2026-12-21`) are temporal identifiers, not measured values.
  if (!token.percent && (tokenInsideLexeme(token, source, CLOCK_TIME) || tokenInsideLexeme(token, source, CALENDAR_DATE))) return true
  // A securities code is an identifier, not a measured value.
  if (!token.percent && SECURITY_CODE.test(token.text)) return true
  if (Number.isInteger(token.value) && Math.abs(token.value) <= 20) {
    const head = source.slice(Math.max(0, token.start - 2), token.start)
    if (/[第期条项]/u.test(head)) return true
    // Structural counts ("5 条"、"0 次"、"3 个情景") are not quantities to trace either.
    if (!token.percent && COUNT_CLASSIFIER.test(source.slice(token.start + token.text.length))) return true
  }
  if (UNIT_CONSTANTS.has(token.value) && /^(?:\d+|\d{1,3}(?:,\d{3})+)$/u.test(token.text)) return true
  // Index short names are proper nouns, not quantities: 沪深300 / 中证500 / 科创50.
  if (!token.percent && INDEX_NAME_VALUES.has(token.value)
    && /(?:沪深|中证|上证|深证|科创|创业板|北证|恒生)\s*$/u.test(source.slice(Math.max(0, token.start - 4), token.start))) {
    return true
  }
  return false
}

/** Digits after the decimal point as written: `18.00` → 2, an integer → 0. */
function shownDecimals(text: string): number {
  const dot = text.indexOf('.')
  return dot === -1 ? 0 : text.length - dot - 1
}

/**
 * Prose rounds stored values: `1.23` is how `1.2345` is written, `4.44%` is how `4.4444%` is
 * written. Compare at the precision the prose actually shows, for fractional tokens only — an
 * integer is a quantity in its own right, not a rounded fraction.
 */
function displayMatch(token: NumberToken, value: number): boolean {
  const decimals = shownDecimals(token.text)
  if (decimals === 0) return false
  // Symmetric half-digit tolerance, so negative values round the same way as positive ones.
  return Math.abs(value - token.value) <= 0.5 * 10 ** -decimals + 1e-12
}

function matchesToken(token: NumberToken, value: number, precision: number | undefined): boolean {
  const tol = tolerance(precision)
  if (Math.abs(value - token.value) <= tol) return true
  // Ratio written as a percentage (0.1823 ↔ 18.23) — same precision, scaled by 100.
  if (Math.abs(value * 100 - token.value) <= Math.max(tol * 100, 0.5 * 10 ** -2)) return true
  if (displayMatch(token, value) || displayMatch(token, value * 100)) return true
  // Whole-number percentages are a rounded display too: 0.1804 written as 18%.
  return token.percent && shownDecimals(token.text) === 0 && Math.abs(value * 100 - token.value) < 0.5
}

function anchoredNumbers(artifact: AnalysisArtifact): { anchors: NumberAnchor[]; values: number[] } {
  const anchors: NumberAnchor[] = []
  const values: number[] = []
  for (const claim of [...artifact.support_claims, ...artifact.counter_claims]) {
    for (const anchor of claim.number_anchors ?? []) {
      if (typeof anchor?.value === 'number' && Number.isFinite(anchor.value)) anchors.push(anchor)
    }
  }
  for (const calculation of artifact.calculations ?? []) {
    if (typeof calculation?.value === 'number' && Number.isFinite(calculation.value)) values.push(calculation.value)
  }
  return { anchors, values }
}

function unmatchedNumbers(text: string, anchors: readonly NumberAnchor[], calculations: readonly number[]): string[] {
  const misses: string[] = []
  const seen = new Set<string>()
  for (const token of numberTokens(text)) {
    if (exemptToken(token, text)) continue
    if (anchors.some((anchor) => matchesToken(token, anchor.value, anchor.precision))) continue
    if (calculations.some((value) => matchesToken(token, value, undefined))) continue
    // The same unanchored value repeated in one field is one problem, not six.
    if (seen.has(token.text)) continue
    seen.add(token.text)
    misses.push(token.text)
  }
  return misses
}

function overclaimIssues(texts: ReadonlyArray<{ field: string; text: string }>): ValidationIssue[] {
  const issues: ValidationIssue[] = []
  for (const { field, text } of texts) {
    for (const sentence of text.split(/[。；;！!？?\n]/u)) {
      if (NEGATION.test(sentence)) continue
      for (const rule of OVERCLAIM_RULES) {
        const match = rule.pattern.exec(sentence)
        rule.pattern.lastIndex = 0
        if (match === null) continue
        issues.push({ code: rule.code, severity: 'error', field, detail: rule.detail(match[0]) })
        break
      }
    }
  }
  return issues
}

function claimIssues(claim: Claim, path: string, tier1: ValidationIssue[], tier2: ValidationIssue[]): void {
  if (typeof claim?.statement === 'string' && claim.statement.length > STATEMENT_MAX_CHARS) {
    tier1.push({ code: 'analysis_result_too_large', severity: 'error', field: `${path}.statement`, detail: `单条 statement 超过 ${STATEMENT_MAX_CHARS} 字符` })
  }
  if (typeof claim?.confidence_basis !== 'string' || claim.confidence_basis.trim() === '') {
    tier2.push({ code: 'confidence_basis_missing', severity: 'warning', field: `${path}.confidence_basis`, detail: 'confidence 必须带一句依据' })
  }
  // G4 (plan §5.7): causal strength is a claim about what the evidence supports, so it has to agree
  // with the claim type and, for the strongest level, come with a stated falsifier.
  const strength = claim?.causal_strength
  if (strength === 'causal_with_assumptions' && (typeof claim.falsifier !== 'string' || claim.falsifier.trim() === '')) {
    tier1.push({
      code: 'causal_falsifier_missing',
      severity: 'error',
      field: `${path}.falsifier`,
      detail: '因果强度写 causal_with_assumptions 时必须给出能推翻该判断的观察（falsifier）',
    })
  }
  if ((claim.type === 'fact' || claim.type === 'scenario') && strength !== undefined && strength !== 'descriptive') {
    tier1.push({
      code: 'claim_type_conflict',
      severity: 'error',
      field: `${path}.causal_strength`,
      detail: `${claim.type} 型论据只陈述事实或情景，只能写 descriptive（实际 ${strength}）`,
    })
  }
  if (claim.type === 'assumption' && (strength === 'associational' || strength === 'causal_with_assumptions')) {
    tier1.push({
      code: 'claim_type_conflict',
      severity: 'error',
      field: `${path}.causal_strength`,
      detail: `assumption 型论据不是证据，不能声称 ${strength}`,
    })
  }
}

/**
 * Artifact validation in the three tiers of the design (Tier 1 rejects, Tier 2 downgrades to
 * `partial`, Tier 3 is advisory). Returns issues; persistence is the caller's decision.
 */
export function validateArtifact(artifact: AnalysisArtifact, snapshot: AnalysisSnapshot): ArtifactValidation {
  const tier1: ValidationIssue[] = []
  const tier2: ValidationIssue[] = []
  const tier3: ValidationIssue[] = []

  if (typeof artifact.headline === 'string' && artifact.headline.length > HEADLINE_MAX_CHARS) {
    tier1.push({ code: 'analysis_result_too_large', severity: 'error', field: 'headline', detail: `headline 超过 ${HEADLINE_MAX_CHARS} 字符` })
  }
  if (typeof artifact.thesis === 'string' && artifact.thesis.length > THESIS_MAX_CHARS) {
    tier1.push({ code: 'analysis_result_too_large', severity: 'error', field: 'thesis', detail: `thesis 超过 ${THESIS_MAX_CHARS} 字符` })
  }
  const claims = [...(artifact.support_claims ?? []), ...(artifact.counter_claims ?? [])]
  if (claims.length > MAX_CLAIMS * 2) {
    tier1.push({ code: 'analysis_result_too_large', severity: 'error', field: 'support_claims', detail: `正反论据合计 ${claims.length} 条，超过 ${MAX_CLAIMS * 2} 条上限` })
  }
  // §10.6 budgets live here, not in the tool schema: the host's JSON-Schema subset has no `maxItems`,
  // so a schema keyword would cost the whole family row at boot.
  for (const [field, list, limit] of [
    ['support_claims', artifact.support_claims, MAX_CLAIMS],
    ['counter_claims', artifact.counter_claims, MAX_CLAIMS],
    ['scenarios', artifact.scenarios, MAX_SCENARIOS],
  ] as const) {
    if (Array.isArray(list) && list.length > limit) {
      tier1.push({ code: 'analysis_result_too_large', severity: 'error', field, detail: `${field} ${list.length} 条，超过 ${limit} 条上限` })
    }
  }
  claims.forEach((claim, index) => claimIssues(claim, `claims[${index}]`, tier1, tier2))

  // Hard rule: a conclusion with no invalidation condition is not a judgement, it is a slogan.
  if (!Array.isArray(artifact.invalidation_conditions) || artifact.invalidation_conditions.length === 0) {
    tier1.push({ code: 'invalidation_missing', severity: 'error', field: 'invalidation_conditions', detail: '至少要一条能推翻主判断的条件' })
  } else {
    const ids = [...claims.map((claim) => claim.claim_id), ...(artifact.calculations ?? []).map((item) => item.calculation_id)]
      .filter((id): id is string => typeof id === 'string' && id !== '')
    const references = artifact.invalidation_conditions.some((condition) => ids.some((id) => condition.includes(id)))
    if (!references) {
      tier2.push({ code: 'invalidation_unreferenced', severity: 'warning', field: 'invalidation_conditions', detail: '失效条件没有引用任何 claim_id / calculation_id，无法核对它推翻的是哪一条' })
    }
  }

  // Evidence level and status must agree; `completed` also requires a clean validation.
  if (artifact.evidence_level === 'insufficient' && artifact.status === 'completed') {
    tier1.push({ code: 'evidence_level_conflict', severity: 'error', field: 'status', detail: 'evidence_level=insufficient 时 status 只能是 partial / blocked' })
  }
  if (artifact.status === 'completed' && !Array.isArray(artifact.limitations)) {
    tier1.push({ code: 'limitations_missing', severity: 'error', field: 'limitations', detail: 'completed 的产物必须有 limitations 字段（可以为空数组，但不能缺）' })
  }
  if (Array.isArray(artifact.limitations) && artifact.limitations.length === 0) {
    tier2.push({ code: 'limitations_empty', severity: 'warning', field: 'limitations', detail: 'limitations 为空：至少写明一条口径或数据限制' })
  }
  // Invariant 7 / R-04: a conclusion that still carries unresolved data gaps is at most `partial`;
  // claiming `completed` while listing gaps is the exact overclaim the contract forbids.
  if (artifact.status === 'completed' && (artifact.unresolved_gaps?.length ?? 0) > 0) {
    tier2.push({
      code: 'completed_with_gaps',
      severity: 'warning',
      field: 'unresolved_gaps',
      detail: `还有 ${artifact.unresolved_gaps.length} 条未解决的数据缺口，status 最多 partial`,
    })
  }

  // Refs must exist inside this snapshot.
  const datasetIds = new Set(snapshot.dataset_refs.map((item) => item.dataset_id))
  const profileIds = new Set(snapshot.profile_refs.map((item) => item.profile_id))
  const evidenceIds = new Set(snapshot.evidence.map((item) => item.source_id))
  const calcIds = new Set((artifact.calculations ?? []).map((item) => item.calculation_id))
  for (const claim of claims) {
    for (const ref of claim.evidence_refs ?? []) {
      if (!evidenceIds.has(ref)) {
        tier1.push({ code: 'evidence_ref_missing', severity: 'error', field: claim.claim_id, detail: `引用的证据 ${ref} 不在本次快照里` })
      }
    }
    for (const anchor of claim.number_anchors ?? []) {
      const ref = anchor?.source?.ref
      if (typeof ref !== 'string') continue
      const known = anchor.source.kind === 'dataset' ? datasetIds.has(ref)
        : anchor.source.kind === 'profile' ? profileIds.has(ref)
          : anchor.source.kind === 'evidence' ? evidenceIds.has(ref)
            : calcIds.has(ref)
      if (!known) {
        tier1.push({ code: 'anchor_ref_missing', severity: 'error', field: claim.claim_id, detail: `数字锚点引用的 ${ref} 不在本次快照/计算里` })
      }
    }
  }

  // Number traceability on the conclusion fields only (Tier 1) and on calculations (Tier 2).
  const { anchors, values } = anchoredNumbers(artifact)
  const conclusionTexts: Array<{ field: string; text: string }> = [
    { field: 'headline', text: artifact.headline ?? '' },
    { field: 'thesis', text: artifact.thesis ?? '' },
    ...claims.map((claim, index) => ({ field: `claims[${index}].statement`, text: claim.statement ?? '' })),
    ...(artifact.invalidation_conditions ?? []).map((condition, index) => ({ field: `invalidation_conditions[${index}]`, text: condition })),
  ]
  for (const { field, text } of conclusionTexts) {
    const misses = unmatchedNumbers(text, anchors, values)
    if (misses.length > 0) {
      tier1.push({ code: 'number_without_anchor', severity: 'error', field, detail: `这些数字没有来源锚点：${misses.slice(0, 6).join('、')}` })
    }
  }
  for (const [index, calculation] of (artifact.calculations ?? []).entries()) {
    // A run-bound calculation was read from `result.json` by the host; that is a stronger proof than
    // an anchor, so it does not need a second one (only legacy/hand-written values still do).
    if (typeof calculation.analysis_run_ref === 'string' && calculation.analysis_run_ref !== '') continue
    const known = anchors.some((anchor) => Math.abs(anchor.value - calculation.value) <= tolerance(anchor.precision))
    if (!known) {
      tier2.push({ code: 'calculation_without_anchor', severity: 'warning', field: `calculations[${index}]`, detail: `计算结果 ${calculation.metric}=${calculation.value} 没有对应锚点` })
    }
  }

  // Peer exchanges: an unanswered peer request means the result is not final, and the round-trip
  // budget is a hard rule (§5.6-2). The send edge prevents the fourth request; this rejects a record
  // that claims more than the budget (fabricated or from an unguarded client).
  const exchanges = artifact.peer_exchanges ?? []
  const unanswered = exchanges.filter((item) => item?.answered !== true)
  if (unanswered.length > 0) {
    tier2.push({ code: 'peer_unanswered', severity: 'warning', field: 'peer_exchanges', detail: `${unanswered.length} 条 peer 请求没有回执；产物最多 partial` })
  }
  if (exchanges.length > MAX_PEER_EXCHANGES) {
    tier1.push({ code: 'peer_budget_exhausted', severity: 'error', field: 'peer_exchanges', detail: `peer 往返 ${exchanges.length} 条，超过 ${MAX_PEER_EXCHANGES} 次预算；超出部分应回 analysis_blocked + peer_budget_exhausted 交 lead 裁决` })
  }
  if (artifact.status === 'completed' && unanswered.length > 0) {
    tier1.push({ code: 'peer_unanswered_completed', severity: 'error', field: 'status', detail: '存在未回执的 peer 请求时不能写 completed' })
  }

  for (const [index, scenario] of (artifact.scenarios ?? []).entries()) {
    const assumptions = (scenario as Json | undefined)?.assumptions
    if (!Array.isArray(assumptions) || assumptions.length === 0) {
      tier2.push({ code: 'scenario_assumptions_missing', severity: 'warning', field: `scenarios[${index}]`, detail: '情景必须写明假设' })
    }
  }

  if ((artifact.alternative_explanations ?? []).length === 0) {
    tier3.push({ code: 'no_alternative_explanation', severity: 'notice', field: 'alternative_explanations', detail: '没有替代解释：审阅者会问"还可能是别的什么"' })
  }

  // G5 (plan §5.7): simulation validity downgrades, it never silently passes. A grade typed by the
  // model cannot appear here — the host copies the block from the cited run.
  const simulation = artifact.simulation
  const citesBacktest = (artifact.calculations ?? []).some((item) => item.module_id === 'simple_backtest')
    || (artifact.methods_used ?? []).some((item) => item.module_id === 'simple_backtest')
  if (citesBacktest && simulation === undefined) {
    tier2.push({
      code: 'simulation_missing',
      severity: 'warning',
      field: 'simulation_run_ref',
      detail: '引用了 simple_backtest 但没有用 simulation_run_ref 引用该 run：模拟等级与审计缺失，最多 partial',
    })
  }
  if (simulation !== undefined) {
    if (simulation.grade === 'insufficient_data') {
      tier2.push({ code: 'simulation_insufficient_data', severity: 'warning', field: 'simulation', detail: '模拟等级是 insufficient_data：结论最多 partial' })
    }
    if (simulation.audit?.status === 'FAIL') {
      tier2.push({ code: 'simulation_audit_failed', severity: 'warning', field: 'simulation.audit', detail: '模拟审计 FAIL：结论最多 partial，不能写成可执行结果' })
    }
    if (simulation.audit?.status === 'WARN' && (simulation.audit.uncovered_risks?.length ?? 0) === 0) {
      tier2.push({ code: 'simulation_risks_undisclosed', severity: 'warning', field: 'simulation.audit', detail: '审计 WARN 但没有列出未覆盖风险' })
    }
  }
  // G6 (plan §M6-4/§M6-5): the event study is the only evidence for a claim about an announcement's
  // effect, so its facts downgrade the artifact instead of silently passing. A single event (or no
  // valid sample) supports descriptive statistics only — a causal claim on top of it is hard-rejected.
  const eventStudy = artifact.event_study
  const citesEventStudy = (artifact.calculations ?? []).some((item) => item.module_id === 'event_study')
    || (artifact.methods_used ?? []).some((item) => item.module_id === 'event_study')
  if (citesEventStudy && eventStudy === undefined) {
    tier2.push({
      code: 'event_study_missing',
      severity: 'warning',
      field: 'event_study_run_ref',
      detail: '引用了 event_study 但没有用 event_study_run_ref 引用该 run：事件窗、有效样本与因果强度缺失，最多 partial',
    })
  }
  if (eventStudy !== undefined) {
    if (eventStudy.sample_size <= 0) {
      tier2.push({ code: 'event_study_insufficient_data', severity: 'warning', field: 'event_study', detail: '有效事件样本为 0：结论最多 partial，不得输出事件窗结论' })
    }
    if (eventStudy.audit?.status === 'FAIL') {
      tier2.push({ code: 'event_study_audit_failed', severity: 'warning', field: 'event_study.audit', detail: '事件研究审计 FAIL：结论最多 partial' })
    }
    if ((artifact.alternative_explanations ?? []).length === 0) {
      tier2.push({ code: 'event_study_risks_undisclosed', severity: 'warning', field: 'alternative_explanations', detail: '引用事件研究但没有列出替代解释：同期市场、其他事件与预期都可能解释价格变化' })
    }
    if (eventStudy.causal_strength === 'descriptive') {
      const causal = claims.find((claim) => claim?.causal_strength === 'causal_with_assumptions')
      if (causal !== undefined) {
        tier1.push({
          code: 'event_overclaim',
          severity: 'error',
          field: causal.claim_id,
          detail: `事件研究的有效样本 ${eventStudy.sample_size} 个、因果强度为 descriptive：claim ${causal.claim_id} 不能标成 causal_with_assumptions`,
        })
      }
    }
  }

  // Overclaim scan covers the conclusion layer; module limitations are not model text.
  tier1.push(...overclaimIssues([
    { field: 'headline', text: artifact.headline ?? '' },
    { field: 'thesis', text: artifact.thesis ?? '' },
    ...claims.map((claim, index) => ({ field: `claims[${index}].statement`, text: claim.statement ?? '' })),
  ]))

  return { tier1, tier2, tier3 }
}

/**
 * Calculate V2: the model names a `ModuleRun` plus a `metric_key`; the host reads the authoritative
 * value from that run's `result.json`. A number the model types itself cannot be replayed, so it is
 * not accepted — this is the replacement for "calculation values are whatever the prose says".
 */
export interface RunRequestFacts {
  readonly params?: Readonly<Record<string, unknown>>
  readonly inputs?: {
    readonly datasets?: readonly { readonly dataset_id?: string }[]
    readonly profiles?: readonly { readonly profile_id?: string }[]
  }
}

export interface RunBindingContext {
  readonly analysis_id: string
  readonly runs: readonly ModuleRunRecordV2[]
  readResult(record: ModuleRunRecordV2): Promise<ModuleResult | undefined>
  readRequest(record: ModuleRunRecordV2): Promise<RunRequestFacts | undefined>
}

export interface CalculationBindingIssue {
  readonly code: AnalysisErrorCode
  readonly detail: string
}

export interface CalculationBinding {
  readonly calculations: readonly Calculation[]
  readonly issues: readonly CalculationBindingIssue[]
}

const RUN_REF = /^analysis_run:([a-z0-9_]+)\/([a-z0-9_]+)$/u

/** Parse `analysis_run:<analysis_id>/<module_run_id>`; the binding code is the only parser. */
export function parseRunRef(ref: string): { analysisId: string; moduleRunId: string } | undefined {
  const parsed = RUN_REF.exec(ref)
  return parsed === null ? undefined : { analysisId: parsed[1], moduleRunId: parsed[2] }
}

/** `methods_used.module_run_ids` accepts raw ids or full refs; only refs from this analysis resolve. */
function methodRunIdOf(ref: string, analysisId: string): string {
  const parsed = parseRunRef(ref)
  return parsed !== undefined && parsed.analysisId === analysisId ? parsed.moduleRunId : ref
}
/** A run that did not produce a result is not a source of numbers, whatever its failure mode was. */
const CITABLE_STATUSES = new Set(['completed', 'partial', 'blocked'])

function inputRefsOf(request: RunRequestFacts | undefined): string[] {
  const ids: string[] = []
  for (const item of request?.inputs?.datasets ?? []) {
    if (typeof item?.dataset_id === 'string' && item.dataset_id !== '') ids.push(item.dataset_id)
  }
  for (const item of request?.inputs?.profiles ?? []) {
    if (typeof item?.profile_id === 'string' && item.profile_id !== '') ids.push(item.profile_id)
  }
  return ids
}

export async function bindCalculations(
  raw: readonly CalculationV2[],
  context: RunBindingContext,
  methodsUsed: AnalysisArtifact['methods_used'],
): Promise<CalculationBinding> {
  const issues: CalculationBindingIssue[] = []
  const calculations: Calculation[] = []
  const seenIds = new Set<string>()
  for (const calculation of raw) {
    if (seenIds.has(calculation.calculation_id)) {
      issues.push({ code: 'analysis_metric_binding_invalid', detail: `calculation_id ${calculation.calculation_id} 重复` })
      continue
    }
    seenIds.add(calculation.calculation_id)

    const parsed = RUN_REF.exec(calculation.analysis_run_ref)
    if (parsed === null || parsed[1] !== context.analysis_id) {
      issues.push({
        code: 'analysis_run_binding_mismatch',
        detail: `${calculation.calculation_id} 的 analysis_run_ref 不属于本快照：${calculation.analysis_run_ref.slice(0, 120)}`,
      })
      continue
    }
    const runId = parsed[2]
    const record = context.runs.find((item) => item.module_run_id === runId)
    if (record === undefined) {
      issues.push({
        code: 'analysis_run_not_found',
        detail: `${calculation.calculation_id} 引用的 run ${runId} 不在 run.json 索引里（先 run_analysis 再引用回执里的 ref）`,
      })
      continue
    }
    if (!CITABLE_STATUSES.has(record.status)) {
      issues.push({
        code: 'analysis_run_binding_mismatch',
        detail: `${calculation.calculation_id} 引用的 run 状态是 ${record.status}，没有可复核结果`,
      })
      continue
    }
    const result = await context.readResult(record)
    if (result === undefined) {
      issues.push({
        code: 'analysis_run_binding_mismatch',
        detail: `${calculation.calculation_id} 引用的 run ${runId} 缺少 result.json，无法复核数值`,
      })
      continue
    }
    const metric = (result.metrics ?? {})[calculation.metric_key]
    if (metric === undefined || metric === null) {
      issues.push({
        code: 'analysis_metric_undefined',
        detail: `run ${runId} 的 result.metrics 没有 ${calculation.metric_key}；可引用的指标见 run_analysis 回执的 metrics`,
      })
      continue
    }
    if (typeof metric !== 'number' || !Number.isFinite(metric)) {
      issues.push({
        code: 'analysis_metric_binding_invalid',
        detail: `${calculation.calculation_id} 的指标 ${calculation.metric_key} 不是有限数值（${String(metric)}），不能作为计算值`,
      })
      continue
    }
    const unit = calculation.unit.trim()
    if (unit === '' || unit.length > 32) {
      issues.push({ code: 'analysis_metric_binding_invalid', detail: `${calculation.calculation_id} 的 unit 必须是 1–32 字符` })
      continue
    }

    // `methods_used` must admit the run it is built on: that is what makes the artifact auditable.
    const method = methodsUsed.find((item) => item.module_id === record.module_id)
    if (method === undefined) {
      issues.push({
        code: 'analysis_run_binding_mismatch',
        detail: `${calculation.calculation_id} 引用的 run 用了 ${record.module_id}，但 methods_used 没有列它`,
      })
      continue
    }
    if (method.module_version !== record.module_version) {
      issues.push({
        code: 'analysis_method_version_mismatch',
        detail: `${record.module_id} 的 methods_used 版本是 ${method.module_version}，本次 run 是 ${record.module_version}`,
      })
      continue
    }

    const request = await context.readRequest(record)
    const requestPeriod = typeof request?.params?.period === 'string' ? request.params.period : undefined
    let period = calculation.period
    if (period !== undefined && requestPeriod !== undefined && period !== requestPeriod) {
      issues.push({
        code: 'analysis_metric_binding_invalid',
        detail: `${calculation.calculation_id} 的 period=${period} 与 run 的参数摘要 period=${requestPeriod} 不一致`,
      })
      continue
    }
    if (period === undefined) period = requestPeriod

    calculations.push({
      calculation_id: calculation.calculation_id,
      module_id: record.module_id,
      module_version: record.module_version,
      metric: calculation.metric_key,
      metric_key: calculation.metric_key,
      value: metric,
      unit,
      ...(period === undefined ? {} : { period }),
      ...(calculation.display === undefined ? {} : { display: calculation.display }),
      ...(calculation.assumption_source === undefined ? {} : { assumption_source: calculation.assumption_source }),
      params_digest: record.params_digest,
      analysis_run_ref: calculation.analysis_run_ref,
      methodology_version: `${record.module_id}@${record.module_version}`,
      ...(inputRefsOf(request).length === 0 ? {} : { input_refs: inputRefsOf(request) }),
    })
  }

  // Every claimed method must be backed by a real run: a version written from memory is fabrication.
  for (const method of methodsUsed) {
    if (method.module_run_ids !== undefined && method.module_run_ids.length > 0) {
      for (const runRef of method.module_run_ids) {
        const runId = methodRunIdOf(runRef, context.analysis_id)
        const record = context.runs.find((item) => item.module_run_id === runId)
        if (record === undefined) {
          issues.push({
            code: 'analysis_run_not_found',
            detail: `methods_used 引用的 run ${runRef} 不在 run.json 索引里（module_run_ids 填 raw module_run_... 或完整 analysis_run_ref）`,
          })
          continue
        }
        if (record.module_id !== method.module_id || record.module_version !== method.module_version) {
          issues.push({
            code: 'analysis_method_version_mismatch',
            detail: `methods_used 的 ${method.module_id}@${method.module_version} 与 run ${runId}（${record.module_id}@${record.module_version}）不符`,
          })
        }
      }
      continue
    }
    const backed = context.runs.some((record) => record.module_id === method.module_id && record.module_version === method.module_version)
    if (!backed) {
      issues.push({
        code: 'analysis_method_version_mismatch',
        detail: `methods_used 声称用了 ${method.module_id}@${method.module_version}，但本次没有任何该版本的 run`,
      })
    }
  }
  return { calculations, issues }
}
