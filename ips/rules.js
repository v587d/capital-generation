/**
 * Pure IPS rules: clause validation, threshold evaluation, check freshness, status gates,
 * completeness, status drift and revision change trimming. No storage or clock access here;
 * callers pass `now` and an id generator so every rule is deterministic in tests.
 */
import { stripInvisibleText } from '../lib/web-retriever/html-markdown.js'
import { keyFormOf, normalizeThscode } from '../watchlist/instrument-key.js'
import {
  ALLOWED_MARKETS, CLAIM_TYPES, CLAUSE_BY_ID, CLAUSE_IDS, EXCLUSION_KINDS, EVIDENCE_KINDS,
  HORIZON_BUCKETS, INVESTMENT_STYLES, LIQUIDITY_KINDS, LIST_CLAUSES, MAX_ACTIVE_CHECKS_PER_THESIS,
  OBJECTIVE_KINDS, REVIEW_CADENCES, SOURCE_TYPES, STANCES, STATUS_VALUES, SUBJECT_KINDS,
  SUBJECT_MARKETS, THRESHOLD_OPS, CHECK_MODES, DECISION_KINDS,
} from './schema.js'

export const DAY_MS = 86_400_000
export const FRESHNESS_LABELS = {
  fresh: '达标',
  breached_fresh: '未达标',
  stale: '数据过期',
  never: '还没查过',
}
export const COMPLETENESS_MISSING = [
  'checks_lt_3', 'no_invalidation_trigger', 'no_next_review', 'no_assumptions',
]

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/u

export function cleanText(value) {
  if (typeof value !== 'string') return ''
  return stripInvisibleText(value)
    .replace(/[\u0000-\u001f\u007f-\u009f]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
}

export function cleanMultiline(value) {
  if (typeof value !== 'string') return ''
  return stripInvisibleText(value)
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/gu, '')
    .replace(/\r\n?/gu, '\n')
    .trim()
}

export function finite(value) {
  return typeof value === 'number' && Number.isFinite(value)
}

export function validDateString(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

export function dateOf(ms) {
  const date = new Date(ms)
  const two = (value) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`
}

export function parseAsOf(value, fallback) {
  if (finite(value)) return value
  if (typeof value === 'number' && !Number.isFinite(value)) return undefined
  if (typeof value === 'string') {
    const text = value.trim()
    if (DATE_RE.test(text) && validDateString(text)) {
      const [year, month, day] = text.split('-').map(Number)
      return new Date(year, month - 1, day, 12, 0, 0, 0).getTime()
    }
    const parsed = Date.parse(text)
    if (Number.isFinite(parsed)) return parsed
  }
  if (value === undefined || value === null) return fallback
  return undefined
}

export function fail(code, message, extra = {}) {
  return { ok: false, code, message, ...extra }
}

export function fieldInvalid(field, message, extra = {}) {
  return fail('field_invalid', message, { field, ...extra })
}

function decimalWithinOne(value) {
  return Math.abs(value * 10 - Math.round(value * 10)) < 1e-9
}

function clampIssue(clause, field, message) {
  return fieldInvalid(field ?? clause, message)
}

/** Normalize one list item for an edit/proposal. `forcedId` keeps an existing item's id on replace. */
function normalizeListItem(clause, raw, idGen, forcedId) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return clampIssue(clause, clause, '条目格式不正确')
  }
  if (clause === 'exclusions') {
    const kind = raw.kind
    if (typeof kind !== 'string' || !EXCLUSION_KINDS.includes(kind)) return clampIssue(clause, 'kind', '排除类型不正确')
    const value = cleanText(raw.value)
    if (value.length === 0) return clampIssue(clause, 'value', '名称不能为空')
    if (value.length > 40) return clampIssue(clause, 'value', '名称最多 40 字')
    const reasonText = raw.reason === null || raw.reason === undefined ? '' : cleanText(raw.reason)
    if (reasonText.length > 100) return clampIssue(clause, 'reason', '理由最多 100 字')
    const id = typeof forcedId === 'string' && forcedId.length > 0
      ? forcedId
      : (typeof raw.id === 'string' && raw.id.trim().length > 0 && raw.id.length <= 64 ? raw.id.trim() : idGen('ex'))
    return {
      ok: true,
      item: { id, kind, value, reason: reasonText.length > 0 ? reasonText : null },
      key: value.toLowerCase(),
    }
  }
  const text = cleanText(clause === 'capability_circle' ? raw.text : raw.text)
  const max = clause === 'capability_circle' ? 30 : 100
  const label = clause === 'capability_circle' ? '能力圈' : '约束'
  if (text.length === 0) return clampIssue(clause, 'text', `${label}不能为空`)
  if (text.length > max) return clampIssue(clause, 'text', `${label}每条最多 ${max} 字`)
  const prefix = clause === 'capability_circle' ? 'cc' : 'oc'
  const id = typeof forcedId === 'string' && forcedId.length > 0
    ? forcedId
    : (typeof raw.id === 'string' && raw.id.trim().length > 0 && raw.id.length <= 64 ? raw.id.trim() : idGen(prefix))
  return { ok: true, item: { id, text }, key: text.toLowerCase() }
}

function normalizeListClause(clause, raw, idGen) {
  if (!Array.isArray(raw)) return clampIssue(clause, clause, '列表格式不正确')
  const caps = clause === 'exclusions' ? 30 : clause === 'other_constraints' ? 20 : 12
  if (raw.length > caps) return clampIssue(clause, clause, `最多 ${caps} 条`)
  const out = []
  const seen = new Map()
  for (const entry of raw) {
    const normalized = normalizeListItem(clause, entry, idGen)
    if (!normalized.ok) return normalized
    if (seen.has(normalized.key)) {
      return fail('duplicate', '已存在相同条目', { field: clause, item_id: seen.get(normalized.key) })
    }
    seen.set(normalized.key, normalized.item.id)
    out.push(normalized.item)
  }
  return { ok: true, value: out }
}

export function normalizeClauseValue(clause, raw, idGen = defaultItemId) {
  if (!CLAUSE_BY_ID.has(clause)) return fieldInvalid('clause', '没有这个条款')
  if (clause === 'objective') {
    if (raw === null) return { ok: true, value: null }
    if (typeof raw !== 'object' || Array.isArray(raw) || raw === null) return clampIssue(clause, clause, '格式不正确')
    if (typeof raw.kind !== 'string' || !OBJECTIVE_KINDS.includes(raw.kind)) return clampIssue(clause, 'kind', '请选择投资目标')
    const note = cleanText(raw.note ?? '')
    if (note.length > 200) return clampIssue(clause, 'note', '补充说明最多 200 字')
    if (raw.kind === 'other' && note.length === 0) return clampIssue(clause, 'note', '选“其他”时要写补充说明')
    return { ok: true, value: { kind: raw.kind, note: note.length > 0 ? note : null } }
  }
  if (clause === 'horizon') {
    if (raw === null) return { ok: true, value: null }
    if (typeof raw !== 'object' || Array.isArray(raw) || raw === null) return clampIssue(clause, clause, '格式不正确')
    if (typeof raw.bucket !== 'string' || !HORIZON_BUCKETS.includes(raw.bucket)) return clampIssue(clause, 'bucket', '请选择投资期限')
    const note = cleanText(raw.note ?? '')
    if (note.length > 200) return clampIssue(clause, 'note', '补充说明最多 200 字')
    if (raw.bucket === 'layered' && note.length === 0) return clampIssue(clause, 'note', '选“分笔不同期限”时要写补充说明')
    return { ok: true, value: { bucket: raw.bucket, note: note.length > 0 ? note : null } }
  }
  if (clause === 'liquidity') {
    if (raw === null) return { ok: true, value: null }
    if (typeof raw !== 'object' || Array.isArray(raw) || raw === null) return clampIssue(clause, clause, '格式不正确')
    if (typeof raw.kind !== 'string' || !LIQUIDITY_KINDS.includes(raw.kind)) return clampIssue(clause, 'kind', '请选择流动性需求')
    const note = cleanText(raw.note ?? '')
    if (note.length > 200) return clampIssue(clause, 'note', '补充说明最多 200 字')
    return { ok: true, value: { kind: raw.kind, note: note.length > 0 ? note : null } }
  }
  if (clause === 'max_drawdown_pct') {
    if (raw === null) return { ok: true, value: null }
    if (!finite(raw)) return clampIssue(clause, clause, '填 0–100 之间的数字')
    if (raw < 0 || raw > 100 || !decimalWithinOne(raw)) return clampIssue(clause, clause, '填 0–100 之间的数字，最多一位小数')
    return { ok: true, value: raw }
  }
  if (clause === 'allowed_markets') {
    if (raw === null) return { ok: true, value: null }
    if (!Array.isArray(raw)) return clampIssue(clause, clause, '格式不正确')
    const out = []
    for (const entry of raw) {
      if (typeof entry !== 'string' || !ALLOWED_MARKETS.includes(entry)) return clampIssue(clause, 'allowed_markets', '可关注范围选项不正确')
      if (!out.includes(entry)) out.push(entry)
    }
    return { ok: true, value: out }
  }
  if (clause === 'concentration') {
    const source = raw === null ? {} : raw
    if (typeof source !== 'object' || Array.isArray(source)) return clampIssue(clause, clause, '格式不正确')
    const readPct = (key) => {
      const value = source[key]
      if (value === null || value === undefined) return { ok: true, value: null }
      if (!finite(value) || value < 1 || value > 100) return clampIssue(clause, key, '填 1–100 之间的数字')
      return { ok: true, value }
    }
    const single = readPct('max_single_pct')
    if (!single.ok) return single
    const industry = readPct('max_industry_pct')
    if (!industry.ok) return industry
    if (single.value !== null && industry.value !== null && single.value > industry.value) {
      return clampIssue(clause, 'max_single_pct', '单只上限不应高于行业上限')
    }
    return { ok: true, value: { max_single_pct: single.value, max_industry_pct: industry.value } }
  }
  if (clause === 'investment_styles') {
    if (raw === null) return { ok: true, value: null }
    if (!Array.isArray(raw)) return clampIssue(clause, clause, '格式不正确')
    const out = []
    for (const entry of raw) {
      if (typeof entry !== 'string' || !INVESTMENT_STYLES.includes(entry)) return clampIssue(clause, 'investment_styles', '投资风格选项不正确')
      if (!out.includes(entry)) out.push(entry)
    }
    if (out.length > 3) return clampIssue(clause, 'investment_styles', '最多选 3 项')
    return { ok: true, value: out.length === 0 ? null : out }
  }
  if (clause === 'review_cadence') {
    if (raw === null) return { ok: true, value: null }
    if (typeof raw !== 'string' || !REVIEW_CADENCES.includes(raw)) return clampIssue(clause, 'review_cadence', '复核频率选项不正确')
    return { ok: true, value: raw }
  }
  return normalizeListClause(clause, raw, idGen)
}

function listKeyOf(clause, item) {
  return (clause === 'exclusions' ? item.value : item.text).trim().toLowerCase()
}

/** Apply one policy proposal op against the current clause value. */
export function applyClauseOp(clause, current, op, value, itemId, idGen = defaultItemId) {
  if (!CLAUSE_BY_ID.has(clause)) return fieldInvalid('clause', '没有这个条款')
  if (op !== 'set' && !LIST_CLAUSES.has(clause)) return fieldInvalid('op', '这个条款只支持整条保存')
  if (!['set', 'add', 'remove', 'replace'].includes(op)) return fieldInvalid('op', '操作不正确')
  if (op === 'set') return normalizeClauseValue(clause, value, idGen)
  if (op === 'remove') {
    if (typeof itemId !== 'string' || itemId.length === 0) return fieldInvalid('item_id', '缺少要移除的条目')
    const list = Array.isArray(current) ? current : []
    if (!list.some((entry) => entry.id === itemId)) return fieldInvalid('item_id', '找不到这条内容')
    return { ok: true, value: list.filter((entry) => entry.id !== itemId) }
  }
  if (op === 'add') {
    const list = Array.isArray(current) ? current : []
    const caps = clause === 'exclusions' ? 30 : clause === 'other_constraints' ? 20 : 12
    if (list.length >= caps) return fieldInvalid(clause, `最多 ${caps} 条`)
    const normalized = normalizeListItem(clause, value, idGen)
    if (!normalized.ok) return normalized
    const existing = list.find((entry) => listKeyOf(clause, entry) === normalized.key)
    if (existing !== undefined) return fail('duplicate', '已存在相同条目', { field: clause, item_id: existing.id })
    return { ok: true, value: [...list, normalized.item] }
  }
  const list = Array.isArray(current) ? current : []
  const index = list.findIndex((entry) => entry.id === itemId)
  if (index < 0) return fieldInvalid('item_id', '找不到要修改的条目')
  const normalized = normalizeListItem(clause, value, idGen, itemId)
  if (!normalized.ok) return normalized
  const clash = list.find((entry, i) => i !== index && listKeyOf(clause, entry) === normalized.key)
  if (clash !== undefined) return fail('duplicate', '已存在相同条目', { field: clause, item_id: clash.id })
  const next = [...list]
  next[index] = normalized.item
  return { ok: true, value: next }
}

export function defaultItemId(prefix) {
  defaultItemId.counter += 1
  return `${prefix}_${defaultItemId.counter.toString(36)}`
}
defaultItemId.counter = 0

export function isClauseEmpty(clause, value) {
  if (clause === 'allowed_markets') return value === null
  if (clause === 'investment_styles') return value === null
  if (LIST_CLAUSES.has(clause)) return !Array.isArray(value) || value.length === 0
  if (clause === 'concentration') {
    return value === null || value === undefined
      || (value.max_single_pct === null && value.max_industry_pct === null)
  }
  return value === null || value === undefined
}

export function missingClauses(policy) {
  return CLAUSE_IDS
    .filter((clause) => isClauseEmpty(clause, policy?.[clause]))
    .map((clause) => ({ clause, label: CLAUSE_BY_ID.get(clause).label }))
}

export function normalizeSubject(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return fieldInvalid('subject', '标的信息格式不正确')
  if (typeof raw.kind !== 'string' || !SUBJECT_KINDS.includes(raw.kind)) return fieldInvalid('subject.kind', '标类型不正确')
  const name = cleanText(raw.name)
  if (name.length === 0) return fieldInvalid('subject.name', '名称不能为空')
  if (name.length > 80) return fieldInvalid('subject.name', '名称最多 80 字')
  const subject = { kind: raw.kind, name }
  if (raw.thscode !== undefined && raw.thscode !== null && raw.thscode !== '') {
    const thscode = normalizeThscode(raw.thscode)
    if (thscode === undefined) return fieldInvalid('subject.thscode', '证券代码格式不符：要带市场或交易所后缀的完整代码')
    subject.thscode = thscode
  } else if (raw.kind === 'instrument') {
    return fieldInvalid('subject.thscode', '证券标的必须带规范代码')
  }
  if (raw.market !== undefined && raw.market !== null && raw.market !== '') {
    if (typeof raw.market !== 'string' || !SUBJECT_MARKETS.includes(raw.market)) return fieldInvalid('subject.market', '市场选项不正确')
    subject.market = raw.market
  }
  if (subject.kind === 'instrument' && subject.market === undefined) {
    const form = keyFormOf(subject.thscode)?.form
    subject.market = form === 'a-share' ? 'a-share' : form === 'hk-stock' || form === 'hk-index' ? 'hk' : 'us'
  }
  return { ok: true, value: subject }
}

export function subjectKey(subject) {
  if (subject.kind === 'instrument') return `instrument:${subject.thscode}`
  return `${subject.kind}:${String(subject.name).trim().toLowerCase()}`
}

export function normalizeCore(raw, idGen = defaultItemId) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return fieldInvalid('core', '核心逻辑格式不正确')
  const oneLiner = cleanText(raw.one_liner)
  if (oneLiner.length === 0) return fieldInvalid('core.one_liner', '核心观点不能为空')
  if (oneLiner.length > 160) return fieldInvalid('core.one_liner', '核心观点最多 160 字')
  const assumptionsRaw = raw.assumptions === undefined || raw.assumptions === null ? [] : raw.assumptions
  if (!Array.isArray(assumptionsRaw)) return fieldInvalid('core.assumptions', '核心假设格式不正确')
  if (assumptionsRaw.length > 5) return fieldInvalid('core.assumptions', '核心假设最多 5 条')
  const assumptions = []
  for (const entry of assumptionsRaw) {
    if (typeof entry !== 'string') return fieldInvalid('core.assumptions', '核心假设必须是文本')
    const text = cleanText(entry)
    if (text.length === 0) continue
    if (text.length > 200) return fieldInvalid('core.assumptions', '每条核心假设最多 200 字')
    assumptions.push(text)
  }
  const catalystsRaw = raw.catalysts === undefined || raw.catalysts === null ? [] : raw.catalysts
  if (!Array.isArray(catalystsRaw)) return fieldInvalid('core.catalysts', '催化剂格式不正确')
  if (catalystsRaw.length > 5) return fieldInvalid('core.catalysts', '催化剂最多 5 条')
  const catalysts = []
  for (const entry of catalystsRaw) {
    const source = typeof entry === 'string' ? { text: entry } : entry
    if (source === null || typeof source !== 'object' || Array.isArray(source)) return fieldInvalid('core.catalysts', '催化剂格式不正确')
    const text = cleanText(source.text)
    if (text.length === 0) continue
    if (text.length > 120) return fieldInvalid('core.catalysts', '每条催化剂最多 120 字')
    const date = source.date === undefined || source.date === null || source.date === '' ? null : source.date
    if (date !== null && !validDateString(date)) return fieldInvalid('core.catalysts', '催化剂日期格式应为 YYYY-MM-DD')
    const id = typeof source.id === 'string' && source.id.trim().length > 0 && source.id.length <= 64 ? source.id.trim() : idGen('ct')
    catalysts.push({ id, text, date })
  }
  const triggersRaw = raw.invalidation_triggers === undefined || raw.invalidation_triggers === null ? [] : raw.invalidation_triggers
  if (!Array.isArray(triggersRaw)) return fieldInvalid('core.invalidation_triggers', '证伪条件格式不正确')
  if (triggersRaw.length > 5) return fieldInvalid('core.invalidation_triggers', '证伪条件最多 5 条')
  const invalidations = []
  for (const entry of triggersRaw) {
    const source = typeof entry === 'string' ? { text: entry } : entry
    if (source === null || typeof source !== 'object' || Array.isArray(source)) return fieldInvalid('core.invalidation_triggers', '证伪条件格式不正确')
    const text = cleanText(source.text)
    if (text.length === 0) continue
    if (text.length > 120) return fieldInvalid('core.invalidation_triggers', '每条证伪条件最多 120 字')
    const id = typeof source.id === 'string' && source.id.trim().length > 0 && source.id.length <= 64 ? source.id.trim() : idGen('iv')
    invalidations.push({ id, text })
  }
  const nextReviewRaw = raw.next_review_date
  let next_review_date = null
  if (nextReviewRaw !== undefined && nextReviewRaw !== null && nextReviewRaw !== '') {
    if (!validDateString(nextReviewRaw)) return fieldInvalid('core.next_review_date', '下次复核日期格式应为 YYYY-MM-DD')
    next_review_date = nextReviewRaw
  }
  return {
    ok: true,
    value: {
      one_liner: oneLiner,
      assumptions,
      catalysts,
      invalidation_triggers: invalidations,
      next_review_date,
    },
  }
}

export function normalizeKpi(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return fieldInvalid('kpi', '指标定义格式不正确')
  const name = cleanText(raw.name)
  if (name.length === 0) return fieldInvalid('kpi.name', '指标名不能为空')
  if (name.length > 80) return fieldInvalid('kpi.name', '指标名最多 80 字')
  const kpi = { name }
  if (raw.definition !== undefined && raw.definition !== null) {
    const definition = cleanText(raw.definition)
    if (definition.length > 200) return fieldInvalid('kpi.definition', '指标说明最多 200 字')
    if (definition.length > 0) kpi.definition = definition
  }
  if (raw.unit !== undefined && raw.unit !== null) {
    const unit = cleanText(raw.unit)
    if (unit.length > 20) return fieldInvalid('kpi.unit', '单位最多 20 字')
    if (unit.length > 0) kpi.unit = unit
  }
  return { ok: true, value: kpi }
}

export function normalizeThreshold(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return fieldInvalid('threshold', '阈值格式不正确')
  if (typeof raw.op !== 'string' || !THRESHOLD_OPS.includes(raw.op)) return fieldInvalid('threshold.op', '阈值条件不正确')
  if (!finite(raw.value)) return fieldInvalid('threshold.value', '阈值必须是数字')
  if (raw.op === 'change_pct' && raw.value < 0) return fieldInvalid('threshold.value', '变化幅度必须是非负数字')
  const threshold = { op: raw.op, value: raw.value }
  if (raw.op === 'between') {
    if (!finite(raw.value2)) return fieldInvalid('threshold.value2', '区间上限必须是数字')
    if (!(raw.value2 >= raw.value)) return fieldInvalid('threshold.value2', '区间上限不能小于下限')
    threshold.value2 = raw.value2
  }
  if (raw.basis !== undefined && raw.basis !== null) {
    const basis = cleanText(raw.basis)
    if (basis.length > 120) return fieldInvalid('threshold.basis', '阈值说明最多 120 字')
    if (basis.length > 0) threshold.basis = basis
  }
  return { ok: true, value: threshold }
}

export function normalizeCheckSpec(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return fieldInvalid('check', '验证指标格式不正确')
  const statement = cleanText(raw.statement)
  if (statement.length === 0) return fieldInvalid('statement', '指标说明不能为空')
  if (statement.length > 120) return fieldInvalid('statement', '指标说明最多 120 字')
  const kpi = normalizeKpi(raw.kpi)
  if (!kpi.ok) return kpi
  const threshold = normalizeThreshold(raw.threshold)
  if (!threshold.ok) return threshold
  if (typeof raw.check_mode !== 'string' || !CHECK_MODES.includes(raw.check_mode)) return fieldInvalid('check_mode', '核验方式不正确')
  if (!Number.isInteger(raw.cadence_days) || raw.cadence_days < 1 || raw.cadence_days > 365) return fieldInvalid('cadence_days', '周期需要 1–365 天')
  const spec = {
    statement,
    kpi: kpi.value,
    threshold: threshold.value,
    check_mode: raw.check_mode,
    cadence_days: raw.cadence_days,
  }
  if (raw.due_date !== undefined && raw.due_date !== null && raw.due_date !== '') {
    if (!validDateString(raw.due_date)) return fieldInvalid('due_date', '到期日格式应为 YYYY-MM-DD')
    spec.due_date = raw.due_date
  }
  return { ok: true, value: spec }
}

export function formatNumber(value) {
  if (!finite(value)) return String(value)
  return String(Number(value.toFixed(6)))
}

export function thresholdText(thresholdOrCheck, unitArg) {
  const threshold = thresholdOrCheck?.threshold ?? thresholdOrCheck
  const unit = unitArg ?? thresholdOrCheck?.kpi?.unit ?? ''
  if (!threshold || typeof threshold !== 'object') return ''
  const suffix = typeof unit === 'string' && unit.length > 0 ? unit : ''
  const value = formatNumber(threshold.value)
  switch (threshold.op) {
    case '>=': return `≥ ${value}${suffix}`
    case '>': return `> ${value}${suffix}`
    case '<=': return `≤ ${value}${suffix}`
    case '<': return `< ${value}${suffix}`
    case 'between': return `介于 ${value}–${formatNumber(threshold.value2)}${suffix}`
    case 'change_pct': return `变化 ≥ ${value}${suffix || '%'}`
    default: return ''
  }
}

export function evaluateThreshold(threshold, value) {
  const num = Number(value)
  let within = false
  switch (threshold.op) {
    case '>=': within = num >= threshold.value; break
    case '>': within = num > threshold.value; break
    case '<=': within = num <= threshold.value; break
    case '<': within = num < threshold.value; break
    case 'between': within = num >= threshold.value && num <= threshold.value2; break
    case 'change_pct': within = Math.abs(num) >= threshold.value; break
    default: within = false
  }
  return within ? 'within' : 'breached'
}

export function checkFreshness(check, now) {
  const observation = check?.last_observation
  if (observation === null || observation === undefined) return 'never'
  const age = now - observation.as_of
  const withinCadence = age <= check.cadence_days * DAY_MS
  let dueOk = true
  if (typeof check.due_date === 'string' && check.due_date.length > 0) {
    const today = dateOf(now)
    if (today > check.due_date && dateOf(observation.as_of) < check.due_date) dueOk = false
  }
  if (!withinCadence || !dueOk) return 'stale'
  return observation.outcome === 'breached' ? 'breached_fresh' : 'fresh'
}

export function decorateCheck(check, now) {
  const freshness = checkFreshness(check, now)
  const decorated = {
    ...check,
    freshness,
    freshness_label: FRESHNESS_LABELS[freshness],
    threshold_text: thresholdText(check),
    active: check.retired_at === undefined,
  }
  if (decorated.last_observation && typeof decorated.last_observation === 'object') {
    decorated.last_observation = {
      ...decorated.last_observation,
      label: decorated.last_observation.outcome === 'within' ? '达标' : '未达标',
    }
  }
  return decorated
}

export function activeChecksOf(checks) {
  return (checks ?? []).filter((check) => check.retired_at === undefined)
}

export function statusDrift(thesis, checks, now) {
  if (thesis?.status?.value !== 'INTACT') return { drift: false, checks: [] }
  const affected = []
  for (const check of activeChecksOf(checks)) {
    const freshness = checkFreshness(check, now)
    if (freshness !== 'fresh') {
      affected.push({
        check_id: check.id,
        name: check.kpi?.name ?? check.statement,
        statement: check.statement,
        freshness,
        freshness_label: FRESHNESS_LABELS[freshness],
      })
    }
  }
  return { drift: affected.length > 0, checks: affected }
}

export function completenessOf(thesis, checks) {
  const missing = []
  if (activeChecksOf(checks).length < 3) missing.push('checks_lt_3')
  if ((thesis?.core?.invalidation_triggers ?? []).length === 0) missing.push('no_invalidation_trigger')
  if (!thesis?.core?.next_review_date) missing.push('no_next_review')
  if ((thesis?.core?.assumptions ?? []).length === 0) missing.push('no_assumptions')
  return { complete: missing.length === 0, missing }
}

function checkName(check) {
  return check.kpi?.name ?? check.statement
}

export function userFreshnessGate(thesis, checks, value, now) {
  if (value !== 'INTACT') return { ok: true }
  const active = activeChecksOf(checks)
  if (active.length === 0) {
    return fail('status_gate_failed', '还没有验证指标，不能标成「完好」', { details: { blocking_checks: [] } })
  }
  const blocking = []
  for (const check of active) {
    const freshness = checkFreshness(check, now)
    if (freshness !== 'fresh') {
      blocking.push({
        check_id: check.id,
        name: checkName(check),
        freshness,
        reason: FRESHNESS_LABELS[freshness],
      })
    }
  }
  if (blocking.length === 0) return { ok: true }
  const names = blocking.map((entry) => entry.name).join('、')
  return fail('status_gate_failed', `先更新这几个过期数字，才能标成「完好」：${names}`, {
    details: {
      blocking_checks: blocking,
      stale_checks: blocking.filter((entry) => entry.freshness === 'stale').map(({ check_id, name }) => ({ check_id, name })),
      breached_checks: blocking.filter((entry) => entry.freshness === 'breached_fresh').map(({ check_id, name }) => ({ check_id, name })),
      never_checks: blocking.filter((entry) => entry.freshness === 'never').map(({ check_id, name }) => ({ check_id, name })),
    },
  })
}

export function aiStatusGate(thesis, checks, evidence, payload, now) {
  const value = payload?.value
  if (!STATUS_VALUES.includes(value)) return fieldInvalid('value', '状态选项不正确')
  if (value === 'INSUFFICIENT_EVIDENCE') return { ok: true }
  const active = activeChecksOf(checks)
  const citedIds = new Set(Array.isArray(payload?.evidence_ids) ? payload.evidence_ids : [])
  const cited = (evidence ?? []).filter((entry) => citedIds.has(entry.id))
  const observedCited = cited.filter((entry) =>
    entry.claim_type === 'observed_fact' && entry.verification !== 'corrected')
  if (cited.length > 0 && observedCited.length === 0) {
    return fail('status_gate_failed', '只有 AI 分析或已更正的证据，没有已核实的事实证据，不能支撑这个状态', {
      details: { ai_inference_only: true },
    })
  }
  const isFreshFact = (entry) => finite(now) && finite(entry.as_of)
    && entry.as_of <= now + 5 * 60_000 && now - entry.as_of <= 365 * DAY_MS
  if (value === 'INTACT') {
    if (active.length === 0) {
      return fail('status_gate_failed', '还没有活跃的验证指标，不能标成「完好」', { details: { blocking_checks: [] } })
    }
    const staleChecks = []
    const breachedChecks = []
    const neverChecks = []
    for (const check of active) {
      const freshness = checkFreshness(check, now)
      if (freshness === 'stale') staleChecks.push({ check_id: check.id, name: checkName(check) })
      else if (freshness === 'never') neverChecks.push({ check_id: check.id, name: checkName(check) })
      else if (freshness === 'breached_fresh') breachedChecks.push({ check_id: check.id, name: checkName(check) })
    }
    if (staleChecks.length + breachedChecks.length + neverChecks.length > 0) {
      const names = [...staleChecks, ...neverChecks, ...breachedChecks].map((entry) => entry.name).join('、')
      return fail('status_gate_failed', `验证指标还没全部达标且新鲜，不能标成「完好」：${names}`, {
        details: { stale_checks: staleChecks, breached_checks: breachedChecks, never_checks: neverChecks },
      })
    }
    const hasSupport = observedCited.some((entry) => entry.stance === 'supports')
    if (!hasSupport) {
      return fail('status_gate_failed', '需要至少 1 条已核实的事实证据支持，才能标成「完好」', {
        details: { missing_evidence: true },
      })
    }
    return { ok: true }
  }
  if (value === 'WEAKENED') {
    const breachedChecks = active
      .filter((check) => checkFreshness(check, now) === 'breached_fresh')
      .map((check) => ({ check_id: check.id, name: checkName(check) }))
    const hasWeakens = observedCited.some((entry) => entry.stance === 'weakens' && isFreshFact(entry))
    if (breachedChecks.length === 0 && !hasWeakens) {
      return fail('status_gate_failed', '需要至少 1 个越线的验证指标或 1 条新鲜、已核实的不利事实证据，才能标成「承压」', {
        details: { breached_checks: breachedChecks, missing_evidence: true },
      })
    }
    return { ok: true }
  }
  if (value === 'BROKEN') {
    const triggers = thesis?.core?.invalidation_triggers ?? []
    const triggerIds = Array.isArray(payload?.trigger_ids) ? payload.trigger_ids : []
    if (triggerIds.length === 0) {
      return fail('status_gate_failed', '标记为「受损」需要指明已触发的证伪条件', { details: { missing_triggers: true } })
    }
    const known = new Set(triggers.map((entry) => entry.id))
    const unknown = triggerIds.filter((id) => !known.has(id))
    if (unknown.length > 0) {
      return fail('status_gate_failed', '引用的证伪条件不在当前投资逻辑里', { details: { unknown_trigger_ids: unknown } })
    }
    // Each cited trigger needs its own distinct, fresh, adverse fact — duplicate or favourable
    // evidence cannot stand in for an untriggered invalidation condition.
    const supportingIds = new Set(observedCited
      .filter((entry) => entry.stance === 'weakens' && isFreshFact(entry))
      .map((entry) => entry.id))
    if (supportingIds.size < triggerIds.length) {
      return fail('status_gate_failed', '每条证伪条件都需要一条独立的、新鲜的已核实不利事实支撑（AI 推断或利好证据不能支撑「受损」）', {
        details: { missing_evidence: true, trigger_count: triggerIds.length, supporting_count: supportingIds.size },
      })
    }
    return { ok: true }
  }
  return { ok: true }
}

export function hashDedupKey(input) {
  // Stable input order avoids depending on object key order; hashing itself lives with schema helpers.
  return JSON.stringify([
    input.thesis_id ?? '', input.kind ?? '', input.check_id ?? '',
    input.source_locator ?? '', input.as_of ?? '', input.claim ?? '',
  ])
}

export function trimRevisionChanges(changes) {
  const serialized = JSON.stringify(changes)
  if (serialized === undefined) return [{ path: '', label: '（无变化）', before: null, after: null }]
  if (Buffer.byteLength(serialized, 'utf8') <= 4096) return changes
  const clip = (value) => {
    if (typeof value === 'string') return value.length > 500 ? `${value.slice(0, 500)}…` : value
    if (Array.isArray(value)) return value.map(clip)
    if (value !== null && typeof value === 'object') {
      const out = {}
      for (const [key, entry] of Object.entries(value)) out[key] = clip(entry)
      return out
    }
    return value
  }
  const trimmed = changes.map((entry) => ({
    path: entry.path,
    label: entry.label,
    before: clip(entry.before),
    after: clip(entry.after),
  }))
  return trimmed
}

export function validateSource(raw, { requireLocator }) {
  if (raw === undefined || raw === null) {
    return requireLocator ? fieldInvalid('source', '必须带来源 locator') : { ok: true, value: undefined }
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) return fieldInvalid('source', '来源格式不正确')
  if (typeof raw.type !== 'string' || !SOURCE_TYPES.includes(raw.type)) return fieldInvalid('source.type', '来源类型不正确')
  const locator = cleanText(raw.locator)
  if (locator.length === 0) {
    return requireLocator ? fieldInvalid('source.locator', '必须带来源 locator') : { ok: true, value: undefined }
  }
  if (locator.length > 1000) return fieldInvalid('source.locator', '来源 locator 过长')
  const source = { type: raw.type, locator }
  if (raw.title !== undefined && raw.title !== null) {
    const title = cleanText(raw.title)
    if (title.length > 200) return fieldInvalid('source.title', '来源标题最多 200 字')
    if (title.length > 0) source.title = title
  }
  if (raw.publisher !== undefined && raw.publisher !== null) {
    const publisher = cleanText(raw.publisher)
    if (publisher.length > 120) return fieldInvalid('source.publisher', '来源发布方最多 120 字')
    if (publisher.length > 0) source.publisher = publisher
  }
  if (raw.captured_at !== undefined && raw.captured_at !== null) {
    if (!finite(raw.captured_at)) return fieldInvalid('source.captured_at', '采集时间必须是毫秒时间戳')
    source.captured_at = Math.trunc(raw.captured_at)
  }
  return { ok: true, value: source }
}

export function validateStance(raw, fallback = 'neutral') {
  if (raw === undefined || raw === null || raw === '') return fallback
  if (typeof raw !== 'string' || !STANCES.includes(raw)) return undefined
  return raw
}

export function validateClaimType(raw) {
  return typeof raw === 'string' && CLAIM_TYPES.includes(raw) ? raw : undefined
}

export function validateEvidenceKind(raw) {
  return typeof raw === 'string' && EVIDENCE_KINDS.includes(raw) ? raw : undefined
}

export function validateDecisionKind(raw) {
  return typeof raw === 'string' && DECISION_KINDS.includes(raw) ? raw : undefined
}

export { CLAUSE_IDS, MAX_ACTIVE_CHECKS_PER_THESIS }
