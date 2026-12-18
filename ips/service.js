/**
 * IPS service: one lazy `capital_ips` domain, every mutation serialized in-process.
 * Reads are safe and lossless; user-only methods reject tool/automation channels, and
 * model tools can only propose changes — acceptance, confirmation, deletion live here
 * behind the route channel. Storage failures never masquerade as an empty policy.
 */
import { createHash, randomBytes } from 'node:crypto'
import {
  ARCHIVE_REASONS, CHECK_MODES, CLAIM_TYPES, CLAUSE_BY_ID, CLAUSE_IDS, DECISION_KINDS,
  EVIDENCE_KINDS, FUTURE_TOLERANCE_MS, LIST_CLAUSES, MAX_ACTIVE_CHECKS_PER_THESIS, MAX_CHECKS,
  MAX_DECISIONS, MAX_DECISIONS_PER_THESIS, MAX_DRAFTS, MAX_EVIDENCE, MAX_EVIDENCE_PER_THESIS,
  MAX_PENDING_PROPOSALS, MAX_PROPOSALS, MAX_REVISIONS, MAX_THESES, PROPOSAL_TYPES, SCHEMA_VERSION,
  STATUS_LABELS, STATUS_VALUES, SUBJECT_KINDS, THESIS_PROPOSAL_TYPES, clauseHash, clauseHashesOf,
  domainSpec, emptyPolicy, parseRecord, stableStringify,
} from './schema.js'
import {
  COMPLETENESS_MISSING, DAY_MS, FRESHNESS_LABELS, activeChecksOf, aiStatusGate, applyClauseOp,
  checkFreshness, cleanMultiline, cleanText, completenessOf, dateOf, decorateCheck, evaluateThreshold,
  fail, fieldInvalid, finite, formatNumber, missingClauses, normalizeCheckSpec, normalizeClauseValue,
  normalizeCore, normalizeSubject, parseAsOf, statusDrift, subjectKey, thresholdText,
  trimRevisionChanges, userFreshnessGate, validDateString, validateClaimType, validateDecisionKind,
  validateEvidenceKind, validateSource, validateStance, hashDedupKey,
} from './rules.js'
import { normalizeThscode, keyFormOf } from '../watchlist/instrument-key.js'

const OBJECTIVE_LABELS = {
  preservation: '保值优先', steady_growth: '稳健增值', growth: '积极成长', income: '现金流（分红）',
  learning: '学习与体验', other: '其他',
}
const HORIZON_LABELS = {
  lt_1y: '1 年以内', '1_3y': '1–3 年', '3_5y': '3–5 年', gt_5y: '5 年以上', layered: '分笔不同期限', unsure: '还没想好',
}
const LIQUIDITY_LABELS = {
  none: '暂无明确用钱计划', within_1y: '1 年内可能用一部分', within_1_3y: '1–3 年内可能用一部分', unsure: '还没想好',
}
const MARKET_LABELS = { 'a-share': 'A股', hk: '港股', us: '美股', etf: '场内 ETF' }
const STYLE_LABELS = {
  value: '价值', steady_growth: '稳健成长', growth: '积极成长', dividend: '红利', index: '指数配置', contrarian: '逆向投资',
}
const CADENCE_LABELS = { weekly: '每周一次', biweekly: '每两周一次', monthly: '每月一次', quarterly: '每季度一次' }
const ARCHIVE_LABELS = {
  invalidated: '逻辑被证伪', abandoned: '不再关注', expired: '逻辑过期', superseded: '被新逻辑替代',
}
const STANCE_LABELS = { supports: '支持', weakens: '削弱', neutral: '中性', unclear: '待核实' }
const EXECUTION_CLAUSES = [
  '先按本投资纪律筛选：找机会、做提醒、做组合复盘前，先对照本投资纪律的条款，并写明“符合哪条 / 不符合哪条”。',
  '只提议、不擅改：AI 可以自动记录观察和证据；修改投资纪律条款、投资逻辑、验证指标、状态或你的决定，一律先进入「待确认」，你确认后才生效。',
  '数字不离来源与日期：每个数字带来源和截止日期；投资纪律或投资逻辑里的数字只是历史记录，使用前重新取数；数据过期或缺失就写“证据不足”。',
  '不越过建议边界：AI 不提供买卖、加减仓、目标价指令或收益承诺，不连接交易账户。',
  '隐私：投资纪律只存在本机；调用外部检索时只带任务必需的信息，不把整份投资纪律发出去。',
]

const jsonNumber = (value) => (Number.isFinite(value) ? Math.trunc(value) : 0)

function sameJson(left, right) {
  return stableStringify(left ?? null) === stableStringify(right ?? null)
}

function trimRows(rows, keyOf) {
  return [...rows].sort((a, b) => {
    const ka = keyOf(a)
    const kb = keyOf(b)
    for (let i = 0; i < Math.max(ka.length, kb.length); i += 1) {
      const x = ka[i] ?? null
      const y = kb[i] ?? null
      if (x === y) continue
      if (x === null) return 1
      if (y === null) return -1
      return x < y ? -1 : 1
    }
    return 0
  })
}

function encodeCursor(value) {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')
}

function decodeCursor(raw) {
  if (typeof raw !== 'string' || raw.length === 0) return undefined
  try {
    const parsed = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'))
    return parsed !== null && typeof parsed === 'object' ? parsed : undefined
  } catch {
    return undefined
  }
}

function parseLimit(raw, fallback, max = 100) {
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: fallback }
  const num = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isInteger(num) || num < 1 || num > max) {
    return fail('invalid_query', 'limit 不合法', { field: 'limit' })
  }
  return { ok: true, value: num }
}

function pageSorted(rows, { cursor, limit, defaultLimit = 20, maxLimit = 100, keyOf }) {
  const parsed = parseLimit(limit, defaultLimit, maxLimit)
  if (!parsed.ok) return parsed
  let start = 0
  if (cursor !== undefined && cursor !== null && cursor !== '') {
    const decoded = decodeCursor(cursor)
    if (decoded === undefined || !Array.isArray(decoded.k)) {
      return fail('invalid_query', '游标无效', { field: 'cursor' })
    }
    const target = JSON.stringify(decoded.k)
    const index = rows.findIndex((row) => JSON.stringify(keyOf(row)) === target)
    if (index >= 0) start = index + 1
    else if (Number.isInteger(decoded.o) && decoded.o >= 0) start = Math.min(decoded.o, rows.length)
    else return fail('invalid_query', '游标无效', { field: 'cursor' })
  }
  const slice = rows.slice(start, start + parsed.value)
  const last = slice[slice.length - 1]
  const nextCursor = start + parsed.value < rows.length && last !== undefined
    ? encodeCursor({ k: keyOf(last), o: start + slice.length })
    : null
  return { ok: true, items: slice, next_cursor: nextCursor, total: rows.length }
}

function compactList(values) {
  return Array.isArray(values) ? values.filter((entry) => entry !== undefined) : []
}

function workspaceLabel(value) {
  if (value === null || value === undefined) return '未填写'
  if (typeof value === 'number') return `${formatNumber(value)}%`
  return String(value)
}

function policyValueText(clause, value) {
  if (clause === 'objective') {
    if (!value) return '未填写'
    return `${OBJECTIVE_LABELS[value.kind] ?? value.kind}${value.note ? `（${value.note}）` : ''}`
  }
  if (clause === 'horizon') {
    if (!value) return '未填写'
    return `${HORIZON_LABELS[value.bucket] ?? value.bucket}${value.note ? `（${value.note}）` : ''}`
  }
  if (clause === 'liquidity') {
    if (!value) return '未填写'
    return `${LIQUIDITY_LABELS[value.kind] ?? value.kind}${value.note ? `（${value.note}）` : ''}`
  }
  if (clause === 'max_drawdown_pct') return value === null ? '未填写' : `${formatNumber(value)}%`
  if (clause === 'exclusions') {
    if (!value || value.length === 0) return '未填写'
    return value.map((entry) => `${entry.value}${entry.reason ? `（理由：${entry.reason}）` : ''}`).join('；')
  }
  if (clause === 'allowed_markets') {
    if (value === null) return '未填写'
    if (value.length === 0) return '暂不限制'
    return value.map((entry) => MARKET_LABELS[entry] ?? entry).join('；')
  }
  if (clause === 'concentration') {
    const parts = []
    if (value?.max_single_pct !== null && value?.max_single_pct !== undefined) parts.push(`单只 ≤ ${formatNumber(value.max_single_pct)}%`)
    if (value?.max_industry_pct !== null && value?.max_industry_pct !== undefined) parts.push(`单一行业 ≤ ${formatNumber(value.max_industry_pct)}%`)
    return parts.length === 0 ? '未填写' : parts.join('；')
  }
  if (clause === 'other_constraints') {
    if (!value || value.length === 0) return '未填写'
    return value.map((entry) => entry.text).join('；')
  }
  if (clause === 'investment_styles') {
    if (!value || value.length === 0) return '未填写'
    return value.map((entry) => STYLE_LABELS[entry] ?? entry).join('；')
  }
  if (clause === 'capability_circle') {
    if (!value || value.length === 0) return '未填写'
    return value.map((entry) => entry.text).join('；')
  }
  if (clause === 'review_cadence') return value === null ? '未填写' : (CADENCE_LABELS[value] ?? value)
  return workspaceLabel(value)
}

function evidenceSourceText(source) {
  if (!source) return ''
  return [source.title, source.publisher, source.locator].filter(Boolean).join('，')
}

export function createIpsService(options = {}) {
  const {
    openDomain,
    now = () => Date.now(),
    random = () => randomBytes(8).toString('hex'),
    getWatchlist,
    watchlist,
    runRefBySession,
    getRunRef,
  } = options

  const nowMs = () => Math.trunc(now())
  let domainPromise
  const domain = () => {
    if (domainPromise === undefined) {
      const opening = Promise.resolve().then(() => openDomain())
      domainPromise = opening
      opening.catch(() => {
        if (domainPromise === opening) domainPromise = undefined
      })
    }
    return domainPromise
  }

  let queue = Promise.resolve()
  function serialize(task) {
    const run = queue.then(() => task(), () => task())
    queue = run.then(() => {}, () => {})
    return run
  }

  function randomToken() {
    const raw = typeof random === 'function' ? random() : randomBytes(8).toString('hex')
    const cleaned = String(raw ?? '').replace(/[^a-zA-Z0-9]/gu, '').toLowerCase()
    return (cleaned.length > 0 ? cleaned : randomBytes(8).toString('hex')).padEnd(8, '0').slice(-8)
  }

  function newId(prefix, ts = nowMs()) {
    return `${prefix}_${Math.max(0, Math.trunc(ts)).toString(36)}_${randomToken()}`
  }

  const itemIdGen = (prefix) => newId(prefix.slice(0, 4), nowMs())

  function rowsOf(opened, tableName) {
    const rows = []
    for (const [, value] of opened.table(tableName).entries()) rows.push(value)
    return rows
  }

  function putRecord(opened, tableName, key, record) {
    const parsed = parseRecord(tableName, record)
    return opened.table(tableName).put(key, parsed)
  }

  function storeFail(error) {
    return fail('store_unavailable', '投资纪律存储不可用', {
      cause: [error?.code, error?.message ?? error].filter(Boolean).join('：') || 'unknown',
    })
  }

  /**
   * Domain-open failures map to store_unavailable; exceptions raised inside a task are real bugs
   * and must propagate loudly instead of being disguised as a storage outage.
   */
  async function guarded(task) {
    let opened
    try {
      opened = await domain()
    } catch (error) {
      return storeFail(error)
    }
    return task(opened)
  }

  async function loadPolicyLocked(opened) {
    const table = opened.table('policy')
    const existing = table.get('self')
    if (existing !== undefined) return existing
    const created = parseRecord('policy', emptyPolicy(nowMs()))
    await table.put('self', created)
    return created
  }

  async function ensurePolicy(opened) {
    const table = opened.table('policy')
    const existing = table.get('self')
    if (existing !== undefined) return existing
    return serialize(() => loadPolicyLocked(opened))
  }

  function thesisChecks(opened, thesisId) {
    return rowsOf(opened, 'checks').filter((check) => check.thesis_id === thesisId)
  }

  function thesisEvidence(opened, thesisId) {
    return rowsOf(opened, 'evidence').filter((entry) => entry.thesis_id === thesisId)
  }

  function thesisDecisions(opened, thesisId) {
    return rowsOf(opened, 'decisions').filter((entry) => entry.thesis_id === thesisId)
  }

  function thesisProposals(opened, thesisId) {
    const checkIds = new Set(thesisChecks(opened, thesisId).map((check) => check.id))
    return rowsOf(opened, 'proposals').filter((proposal) =>
      proposal.scope === 'thesis'
      && (proposal.target.id === thesisId || (proposal.target.type === 'check' && checkIds.has(proposal.target.id))))
  }

  function revisionCapacityFail(opened) {
    if (rowsOf(opened, 'revisions').length >= MAX_REVISIONS) {
      return fail('memory_full', '修订记录已达上限')
    }
    return undefined
  }

  async function writeRevision(opened, input) {
    const table = opened.table('revisions')
    if (table.size >= MAX_REVISIONS) return { ok: false, error: fail('memory_full', '修订记录已达上限') }
    const version = Math.max(1, Math.trunc(input.version))
    const baseId = input.target.type === 'policy' ? `rv_policy_v${version}` : `rv_${input.target.id}_v${version}`
    let id = baseId
    let suffix = 1
    while (table.get(id) !== undefined) {
      id = `${baseId}_${suffix}`
      suffix += 1
    }
    const record = {
      id,
      target: { type: input.target.type, id: input.target.id },
      version,
      at: jsonNumber(input.at ?? nowMs()),
      by: input.by,
      action: input.action,
      changes: trimRevisionChanges(input.changes ?? []),
    }
    if (input.note !== undefined && input.note !== null && input.note !== '') record.note = cleanText(input.note).slice(0, 500)
    if (input.proposal_id !== undefined) record.proposal_id = input.proposal_id
    if (input.session_id !== undefined && input.session_id !== '') record.session_id = input.session_id
    const parsed = parseRecord('revisions', record)
    await table.put(id, parsed)
    return { ok: true, revision: parsed }
  }

  function thesisView(thesis, checks, atNow) {
    const drift = statusDrift(thesis, checks, atNow)
    const complete = completenessOf(thesis, checks)
    return {
      ...thesis,
      status_label: STATUS_LABELS[thesis.status.value],
      status_drift: drift.drift,
      status_drift_checks: drift.checks,
      completeness: complete,
    }
  }

  function checksSummary(checks, atNow) {
    const active = activeChecksOf(checks)
    const counts = { total: checks.length, active: active.length, fresh: 0, stale: 0, never: 0, breached_fresh: 0 }
    for (const check of active) counts[checkFreshness(check, atNow)] += 1
    return counts
  }

  function proposalTargetTitle(opened, proposal) {
    if (proposal.target.type === 'policy') {
      return CLAUSE_BY_ID.get(proposal.target.clause ?? proposal.payload?.clause)?.label ?? '投资纪律'
    }
    if (proposal.target.type === 'thesis') {
      return opened.table('theses').get(proposal.target.id)?.subject?.name ?? '投资逻辑'
    }
    if (proposal.target.type === 'check') {
      return opened.table('checks').get(proposal.target.id)?.statement ?? '验证指标'
    }
    const decision = opened.table('decisions').get(proposal.target.id)
    return decision?.title ?? decision?.body?.slice(0, 40) ?? '决策'
  }

  function proposalConflict(opened, proposal) {
    if (proposal.scope === 'policy') {
      const policy = opened.table('policy').get('self')
      const clause = proposal.target.clause ?? proposal.payload?.clause
      const currentHash = clauseHash(policy?.[clause] ?? null)
      return proposal.base_clause_hash !== currentHash
    }
    let version
    if (proposal.target.type === 'thesis') {
      version = opened.table('theses').get(proposal.target.id)?.version
    } else if (proposal.target.type === 'check') {
      const check = opened.table('checks').get(proposal.target.id)
      version = check ? opened.table('theses').get(check.thesis_id)?.version : undefined
    } else {
      const decision = opened.table('decisions').get(proposal.target.id)
      version = decision ? opened.table('theses').get(decision.thesis_id)?.version : undefined
    }
    if (version === undefined) return true
    return proposal.base_version !== version
  }

  async function runRefOf(sessionId) {
    if (typeof sessionId !== 'string' || sessionId.length === 0) return undefined
    let resolver = runRefBySession ?? getRunRef
    if (resolver === undefined) return undefined
    try {
      const value = await resolver(sessionId)
      if (value?.ok === true && typeof value.runId === 'string' && typeof value.taskId === 'string') {
        return {
          taskId: value.taskId,
          taskTitle: typeof value.taskTitle === 'string' ? value.taskTitle : '',
          runId: value.runId,
        }
      }
      return undefined
    } catch {
      return undefined
    }
  }

  async function decorateProposal(opened, proposal, atNow) {
    const conflict = proposalConflict(opened, proposal)
    const targetTitle = proposalTargetTitle(opened, proposal)
    const runRef = await runRefOf(proposal.session_id)
    const evidence = []
    for (const evidenceId of proposal.evidence_ids ?? []) {
      const entry = opened.table('evidence').get(evidenceId)
      if (entry === undefined) continue
      const summary = {
        id: entry.id, claim: entry.claim, stance: entry.stance, claim_type: entry.claim_type,
        kind: entry.kind, as_of: entry.as_of, outcome: entry.outcome ?? null,
      }
      if (entry.source) {
        summary.source_type = entry.source.type
        summary.locator = entry.source.locator
      }
      evidence.push(summary)
    }
    const view = {
      ...proposal,
      conflict,
      target_title: targetTitle,
      evidence,
    }
    if (runRef !== undefined) view.run_ref = runRef
    return view
  }

  async function watchlistSnapshot(thesis, code) {
    let resolver = getWatchlist
    if (resolver === undefined && watchlist !== undefined) resolver = () => watchlist
    let service
    try {
      service = typeof resolver === 'function' ? resolver() : undefined
    } catch {
      service = undefined
    }
    if (service === undefined || typeof service.list !== 'function') {
      return { available: false, anchored: false, in_watchlist: false, held: false }
    }
    let rows
    try {
      const result = await service.list()
      if (result?.ok !== true || !Array.isArray(result.items)) {
        return { available: false, anchored: false, in_watchlist: false, held: false }
      }
      rows = result.items
    } catch {
      return { available: false, anchored: false, in_watchlist: false, held: false }
    }
    const lookup = code ?? (thesis?.subject?.kind === 'instrument' ? thesis?.subject?.thscode : undefined)
    const row = lookup === undefined ? undefined : rows.find((entry) => entry?.thscode === lookup)
    const inWatchlist = row !== undefined
    const storedAnchor = typeof thesis?.anchors?.watchlist_code === 'string' && thesis.anchors.watchlist_code.length > 0
    const held = row?.holding !== undefined
    const view = {
      available: true,
      anchored: storedAnchor && inWatchlist,
      in_watchlist: inWatchlist,
      held,
    }
    if (held) view.weight_pct = row.holding?.weight_pct ?? null
    return view
  }

  function cascadeCounts(opened, thesisId) {
    const checks = thesisChecks(opened, thesisId)
    const evidence = thesisEvidence(opened, thesisId)
    const decisions = thesisDecisions(opened, thesisId)
    const proposals = thesisProposals(opened, thesisId)
    const revisions = rowsOf(opened, 'revisions').filter((entry) => entry.target.type === 'thesis' && entry.target.id === thesisId)
    return {
      checks: checks.length,
      evidence: evidence.length,
      decisions: decisions.length,
      proposals: proposals.length,
      revisions: revisions.length,
    }
  }

  function timelineItems(opened, thesisId) {
    const checks = new Map(thesisChecks(opened, thesisId).map((check) => [check.id, check]))
    const evidence = thesisEvidence(opened, thesisId)
    const decisions = thesisDecisions(opened, thesisId)
    const items = []
    for (const entry of evidence) {
      const item = { type: 'evidence', ...entry }
      if (entry.check_id && checks.has(entry.check_id)) {
        const check = checks.get(entry.check_id)
        item.check_statement = check.statement
        item.threshold_text = thresholdText(check)
      }
      item.at = entry.as_of
      items.push(item)
    }
    for (const decision of decisions) {
      items.push({ type: 'decision', ...decision, at: decision.created_at })
    }
    return items.sort((left, right) => {
      if (left.at !== right.at) return right.at - left.at
      return left.id < right.id ? 1 : left.id > right.id ? -1 : 0
    })
  }

  function timelineKey(item) {
    return [item.at, item.id]
  }

  function normalizeActor(actor, fallbackChannel) {
    if (actor !== null && typeof actor === 'object') {
      return {
        channel: typeof actor.channel === 'string' ? actor.channel : fallbackChannel,
        session_id: typeof actor.session_id === 'string' ? actor.session_id : '',
        run_id: typeof actor.run_id === 'string' ? actor.run_id : undefined,
      }
    }
    return { channel: fallbackChannel, session_id: '', run_id: undefined }
  }

  // White-list channels: a missing or unknown channel never inherits user/tool privileges.
  function routeOnly(actor) {
    const channel = normalizeActor(actor, undefined).channel
    if (channel !== 'route' && channel !== 'user') {
      return fail('forbidden', '这个操作只能由用户在页面完成')
    }
    return undefined
  }

  function toolOnly(actor, kind) {
    const channel = normalizeActor(actor, 'tool').channel
    if (channel !== 'tool' && channel !== 'automation') {
      return fail('forbidden', kind === 'proposal' ? '页面不接受模型提案通道' : '这个操作只能来自模型工具或自动化')
    }
    return undefined
  }

  function automationOnly(actor) {
    if (normalizeActor(actor, undefined).channel !== 'automation') {
      return fail('forbidden', '自动核验只能来自自动化运行')
    }
    return undefined
  }

  // ── reads ─────────────────────────────────────────────────────────────────

  async function getPolicy() {
    return guarded(async (opened) => {
      const policy = await ensurePolicy(opened)
      const atNow = nowMs()
      const missing = missingClauses(policy)
      return {
        ok: true,
        as_of_date: dateOf(atNow),
        policy,
        clause_hashes: clauseHashesOf(policy),
        version: policy.version,
        missing_clauses: missing,
        filled_count: CLAUSE_IDS.length - missing.length,
        updated_at: policy.updated_at,
      }
    })
  }

  async function overview() {
    return guarded(async (opened) => {
      const policy = await ensurePolicy(opened)
      const atNow = nowMs()
      const missing = missingClauses(policy)
      const proposals = rowsOf(opened, 'proposals')
      const theses = rowsOf(opened, 'theses')
      const pendingPolicy = proposals.filter((entry) => entry.status === 'pending' && entry.scope === 'policy')
      const pendingThesis = proposals.filter((entry) => entry.status === 'pending' && entry.scope === 'thesis')
      const drafts = theses.filter((entry) => entry.confirmed === null && entry.lifecycle === 'active')
      return {
        ok: true,
        as_of_date: dateOf(atNow),
        policy,
        clause_hashes: clauseHashesOf(policy),
        version: policy.version,
        missing_clauses: missing,
        filled_count: CLAUSE_IDS.length - missing.length,
        pending_policy_count: pendingPolicy.length,
        pending_schedule_count: drafts.length + pendingThesis.length,
      }
    })
  }

  async function policyRevisions({ cursor, limit } = {}) {
    return guarded(async (opened) => {
      await ensurePolicy(opened)
      const rows = rowsOf(opened, 'revisions')
        .filter((entry) => entry.target.type === 'policy' && entry.target.id === 'self')
        .sort((left, right) => {
          if (left.at !== right.at) return right.at - left.at
          return left.id < right.id ? 1 : left.id > right.id ? -1 : 0
        })
      const page = pageSorted(rows, { cursor, limit, defaultLimit: 10, maxLimit: 100, keyOf: (entry) => [entry.at, entry.id] })
      if (!page.ok) return page
      return page
    })
  }

  async function clearPolicyRevisions(actor) {
    const denied = routeOnly(actor)
    if (denied) return denied
    return guarded(async (opened) => serialize(async () => {
      const rows = rowsOf(opened, 'revisions')
        .filter((entry) => entry.target.type === 'policy' && entry.target.id === 'self')
      for (const entry of rows) await opened.table('revisions').delete(entry.id)
      return { ok: true, deleted: rows.length }
    }))
  }

  function checkView(check, atNow) {
    return decorateCheck(check, atNow)
  }

  function thesisSummary(opened, thesis, atNow) {
    const checks = thesisChecks(opened, thesis.id)
    const proposals = thesisProposals(opened, thesis.id).filter((entry) => entry.status === 'pending')
    const drift = statusDrift(thesis, checks, atNow)
    const complete = completenessOf(thesis, checks)
    const group = thesis.lifecycle === 'archived'
      ? 'archived'
      : (thesis.confirmed === null || proposals.length > 0 ? 'pending' : 'tracking')
    return {
      id: thesis.id,
      subject: thesis.subject,
      lifecycle: thesis.lifecycle,
      confirmed: thesis.confirmed,
      draft: thesis.confirmed === null,
      status: {
        value: thesis.status.value,
        label: STATUS_LABELS[thesis.status.value],
        rationale: thesis.status.rationale,
        decided_at: thesis.status.decided_at,
        decided_by: thesis.status.decided_by,
      },
      status_drift: drift.drift,
      status_drift_checks: drift.checks,
      one_liner: thesis.core.one_liner,
      next_review_date: thesis.core.next_review_date,
      review_overdue: thesis.core.next_review_date !== null && thesis.core.next_review_date < dateOf(atNow),
      checks_summary: checksSummary(checks, atNow),
      completeness: complete,
      pending_count: proposals.length,
      pending_proposals: proposals.map((entry) => ({
        id: entry.id, type: entry.type, rationale: entry.rationale, created_at: entry.created_at,
        conflict: proposalConflict(opened, entry),
      })),
      archived_reason: thesis.archived_reason ?? null,
      group,
      version: thesis.version,
      created_at: thesis.created_at,
      updated_at: thesis.updated_at,
    }
  }

  async function listTheses({ lifecycle, cursor, limit } = {}) {
    return guarded(async (opened) => {
      const atNow = nowMs()
      const mode = typeof lifecycle === 'string' && lifecycle.length > 0 ? lifecycle : 'active'
      if (!['active', 'archived', 'all'].includes(mode)) {
        return fail('invalid_query', 'lifecycle 不合法', { field: 'lifecycle' })
      }
      const rows = rowsOf(opened, 'theses')
        .filter((thesis) => (mode === 'all' ? true : mode === 'archived' ? thesis.lifecycle === 'archived' : thesis.lifecycle === 'active'))
        .map((thesis) => thesisSummary(opened, thesis, atNow))
        .sort((left, right) => {
          if (left.updated_at !== right.updated_at) return right.updated_at - left.updated_at
          return left.id < right.id ? 1 : left.id > right.id ? -1 : 0
        })
      return pageSorted(rows, { cursor, limit, defaultLimit: 50, maxLimit: 100, keyOf: (row) => [row.updated_at, row.id] })
    })
  }

  async function getThesis(id) {
    return guarded(async (opened) => {
      if (typeof id !== 'string' || id.length === 0) return fail('not_found', '找不到这条投资逻辑')
      const thesis = opened.table('theses').get(id)
      if (thesis === undefined) return fail('not_found', '找不到这条投资逻辑')
      const atNow = nowMs()
      const checks = thesisChecks(opened, id)
      const evidence = thesisEvidence(opened, id)
      const decisions = thesisDecisions(opened, id)
      const pending = thesisProposals(opened, id).filter((entry) => entry.status === 'pending')
      const pendingProposals = await Promise.all(pending.map((entry) => decorateProposal(opened, entry, atNow)))
      const timeline = timelineItems(opened, id)
      const page = pageSorted(timeline, { cursor: undefined, limit: 20, maxLimit: 100, keyOf: timelineKey })
      const watch = await watchlistSnapshot(thesis)
      return {
        ok: true,
        as_of_date: dateOf(atNow),
        thesis: thesisView(thesis, checks, atNow),
        checks: checks.map((check) => checkView(check, atNow)),
        timeline: page.items,
        timeline_total: timeline.length,
        evidence_total: evidence.length,
        decisions: [...decisions].sort((a, b) => b.created_at - a.created_at),
        next_cursor: page.next_cursor,
        pending_proposals: pendingProposals,
        watchlist: watch,
        completeness: completenessOf(thesis, checks),
        cascade_counts: cascadeCounts(opened, id),
      }
    })
  }

  /** Exact active-thesis lookup by normalized code; the 300-thesis cap must not hide later cards. */
  async function thesisBySymbol(thscodeInput) {
    const thscode = normalizeThscode(thscodeInput)
    if (thscode === undefined) return fail('invalid_query', '代码格式不符', { field: 'thscode' })
    const id = await guarded(async (opened) => {
      const matches = rowsOf(opened, 'theses')
        .filter((thesis) => thesis.lifecycle === 'active'
          && thesis.subject.kind === 'instrument' && thesis.subject.thscode === thscode)
        .sort((left, right) => right.updated_at - left.updated_at)
      return matches[0]?.id ?? null
    })
    if (typeof id === 'string') return getThesis(id)
    if (id !== null && id !== undefined) return id
    return fail('not_found', '找不到该标的的投资逻辑', { thscode })
  }

  async function getTimelinePage(thesisId, { cursor, limit } = {}) {
    return guarded(async (opened) => {
      if (opened.table('theses').get(thesisId) === undefined) return fail('not_found', '找不到这条投资逻辑')
      const timeline = timelineItems(opened, thesisId)
      const page = pageSorted(timeline, { cursor, limit, defaultLimit: 20, maxLimit: 100, keyOf: timelineKey })
      if (!page.ok) return page
      return { ok: true, thesis_id: thesisId, items: page.items, next_cursor: page.next_cursor, total: page.total }
    })
  }

  async function getEvidencePage(thesisId, { cursor, limit } = {}) {
    return guarded(async (opened) => {
      if (opened.table('theses').get(thesisId) === undefined) return fail('not_found', '找不到这条投资逻辑')
      const evidence = thesisEvidence(opened, thesisId).sort((left, right) => {
        if (left.as_of !== right.as_of) return right.as_of - left.as_of
        return left.id < right.id ? 1 : left.id > right.id ? -1 : 0
      })
      const page = pageSorted(evidence, {
        cursor, limit, defaultLimit: 20, maxLimit: 100, keyOf: (entry) => [entry.as_of, entry.id],
      })
      if (!page.ok) return page
      return { ok: true, thesis_id: thesisId, items: page.items, next_cursor: page.next_cursor, total: page.total }
    })
  }

  async function listProposals({ status, cursor, limit } = {}) {
    return guarded(async (opened) => {
      const atNow = nowMs()
      let rows = rowsOf(opened, 'proposals')
      let mode = 'all'
      if (status === 'pending') mode = 'pending'
      else if (status === 'decided') mode = 'decided'
      else if (status !== undefined && status !== null && status !== '' && status !== 'all') {
        return fail('invalid_query', 'status 不合法', { field: 'status' })
      }
      if (mode === 'pending') rows = rows.filter((entry) => entry.status === 'pending')
      if (mode === 'decided') rows = rows.filter((entry) => entry.status !== 'pending' && entry.status !== 'superseded')
      rows = rows.sort((left, right) => {
        if (left.created_at !== right.created_at) return right.created_at - left.created_at
        return left.id < right.id ? 1 : left.id > right.id ? -1 : 0
      })
      const page = pageSorted(rows, { cursor, limit, defaultLimit: 20, maxLimit: 100, keyOf: (entry) => [entry.created_at, entry.id] })
      if (!page.ok) return page
      const items = await Promise.all(page.items.map((entry) => decorateProposal(opened, entry, atNow)))
      return { ok: true, items, next_cursor: page.next_cursor, total: page.total }
    })
  }

  async function symbolCard(thscodeInput) {
    return guarded(async (opened) => {
      const thscode = normalizeThscode(thscodeInput)
      if (thscode === undefined) return fail('invalid_query', '代码格式不符', { field: 'thscode' })
      const atNow = nowMs()
      const asOf = dateOf(atNow)
      const matching = rowsOf(opened, 'theses').filter((thesis) =>
        thesis.lifecycle === 'active' && thesis.subject.kind === 'instrument' && thesis.subject.thscode === thscode)
      if (matching.length === 0) return { ok: true, thscode, as_of_date: asOf, card: null }
      matching.sort((left, right) => right.updated_at - left.updated_at)
      const thesis = matching[0]
      const checks = thesisChecks(opened, thesis.id)
      const active = activeChecksOf(checks).sort((a, b) => a.created_at - b.created_at)
      const drift = statusDrift(thesis, checks, atNow)
      const pendingCount = thesisProposals(opened, thesis.id).filter((entry) => entry.status === 'pending').length
      const evidence = thesisEvidence(opened, thesis.id)
        .sort((left, right) => {
          if (left.as_of !== right.as_of) return right.as_of - left.as_of
          return left.id < right.id ? 1 : left.id > right.id ? -1 : 0
        })
        .slice(0, 5)
      const checkViews = active.slice(0, 3).map((check) => {
        const view = decorateCheck(check, atNow)
        const last = view.last_observation
          ? {
              value: view.last_observation.value,
              unit: view.kpi?.unit ?? null,
              as_of: view.last_observation.as_of,
              label: view.last_observation.label,
            }
          : null
        return {
          statement: view.statement,
          threshold_text: view.threshold_text,
          last,
          freshness: view.freshness,
        }
      })
      const recentEvidence = evidence.map((entry) => {
        const view = {
          id: entry.id,
          stance: entry.stance,
          claim: entry.claim,
          claim_type: entry.claim_type,
          as_of: entry.as_of,
          source_type: entry.source?.type ?? null,
        }
        if (entry.source?.locator && /^https?:\/\//iu.test(entry.source.locator)) view.url = entry.source.locator
        if (typeof entry.session_id === 'string' && entry.session_id.length > 0) view.session_id = entry.session_id
        return view
      })
      const card = {
        thesis_id: thesis.id,
        status: { value: thesis.status.value, label: STATUS_LABELS[thesis.status.value], drift: drift.drift },
        one_liner: thesis.core.one_liner,
        next_review_date: thesis.core.next_review_date,
        review_overdue: thesis.core.next_review_date !== null && thesis.core.next_review_date < asOf,
        checks: checkViews,
        recent_evidence: recentEvidence,
        pending_count: pendingCount,
      }
      return {
        ok: true,
        thscode,
        as_of_date: asOf,
        card,
        watchlist: await watchlistSnapshot(thesis, thscode),
      }
    })
  }

  async function thesisForAutomation(symbols) {
    return guarded(async (opened) => {
      const atNow = nowMs()
      const wanted = Array.isArray(symbols) ? new Set(symbols.filter((entry) => typeof entry === 'string')) : undefined
      const rows = await Promise.all(rowsOf(opened, 'theses')
        .filter((thesis) => thesis.confirmed !== null && thesis.lifecycle === 'active')
        .filter((thesis) => wanted === undefined || (thesis.subject.thscode !== undefined && wanted.has(thesis.subject.thscode)))
        .sort((left, right) => right.updated_at - left.updated_at)
        .map(async (thesis) => {
          const checks = thesisChecks(opened, thesis.id)
          const drift = statusDrift(thesis, checks, atNow)
          const watch = await watchlistSnapshot(thesis)
          return {
            thesis_id: thesis.id,
            subject: thesis.subject,
            name: thesis.subject.name,
            thscode: thesis.subject.thscode ?? null,
            status: { value: thesis.status.value, label: STATUS_LABELS[thesis.status.value] },
            status_drift: drift.drift,
            one_liner: thesis.core.one_liner,
            next_review_date: thesis.core.next_review_date,
            checks: checks.map((check) => checkView(check, atNow)),
            pending_count: thesisProposals(opened, thesis.id).filter((entry) => entry.status === 'pending').length,
            anchors: thesis.anchors ?? {},
            watchlist: watch,
            held: watch.held,
            anchored: watch.anchored,
            updated_at: thesis.updated_at,
          }
        }))
      return { ok: true, as_of_date: dateOf(atNow), items: rows }
    })
  }

  async function automationContext({ taskId, category } = {}) {
    return guarded(async (opened) => {
      const policy = await ensurePolicy(opened)
      const atNow = nowMs()
      const theses = rowsOf(opened, 'theses')
        .filter((thesis) => thesis.confirmed !== null && thesis.lifecycle === 'active')
        .sort((left, right) => right.updated_at - left.updated_at)
      const items = await Promise.all(theses.map(async (thesis) => {
        const checks = thesisChecks(opened, thesis.id)
        const evidence = thesisEvidence(opened, thesis.id)
        const openQuestions = evidence
          .filter((entry) => entry.kind === 'open_question')
          .sort((left, right) => right.as_of - left.as_of)
          .slice(0, 5)
          .map((entry) => ({ id: entry.id, claim: entry.claim, as_of: entry.as_of }))
        const watch = await watchlistSnapshot(thesis)
        return {
          thesis_id: thesis.id,
          subject: thesis.subject,
          status: { value: thesis.status.value, label: STATUS_LABELS[thesis.status.value] },
          status_drift: statusDrift(thesis, checks, atNow).drift,
          core: thesis.core,
          checks: checks.map((check) => checkView(check, atNow)),
          open_questions: openQuestions,
          pending_count: thesisProposals(opened, thesis.id).filter((entry) => entry.status === 'pending').length,
          anchors: thesis.anchors ?? {},
          watchlist: watch,
          held: watch.held,
          anchored: watch.anchored,
          updated_at: thesis.updated_at,
        }
      }))
      const proposals = rowsOf(opened, 'proposals')
      return {
        ok: true,
        as_of_date: dateOf(atNow),
        task_id: typeof taskId === 'string' ? taskId : null,
        category: typeof category === 'string' ? category : null,
        policy,
        clause_hashes: clauseHashesOf(policy),
        theses: items,
        pending_counts: {
          policy: proposals.filter((entry) => entry.status === 'pending' && entry.scope === 'policy').length,
          thesis: proposals.filter((entry) => entry.status === 'pending' && entry.scope === 'thesis').length,
        },
      }
    })
  }

  async function dueChecksForVerification({ now: atNowArg, limit } = {}) {
    return guarded(async (opened) => {
      const atNow = finite(atNowArg) ? Math.trunc(atNowArg) : nowMs()
      const parsed = parseLimit(limit, 10, 30)
      if (!parsed.ok) return parsed
      const theses = new Map(rowsOf(opened, 'theses').map((thesis) => [thesis.id, thesis]))
      const items = []
      for (const check of rowsOf(opened, 'checks')) {
        if (check.retired_at !== undefined || check.check_mode !== 'auto') continue
        const thesis = theses.get(check.thesis_id)
        if (thesis === undefined || thesis.confirmed === null || thesis.lifecycle !== 'active') continue
        const market = thesis.subject.market
        if (market === 'us' || (thesis.subject.thscode !== undefined && keyFormOf(thesis.subject.thscode)?.form?.startsWith('us'))) continue
        const freshness = checkFreshness(check, atNow)
        if (freshness !== 'never' && freshness !== 'stale') continue
        const last = check.last_observation
        const view = checkView(check, atNow)
        items.push({
          id: `ips:${check.id}`,
          check_id: check.id,
          thesis_id: thesis.id,
          thesis_name: thesis.subject.name,
          thscode: thesis.subject.thscode ?? null,
          symbol: thesis.subject.thscode ?? null,
          title: check.statement,
          statement: check.statement,
          detail: `${view.threshold_text}${last ? `；最近 ${formatNumber(last.value)}${check.kpi?.unit ?? ''}` : ''}`,
          threshold_text: view.threshold_text,
          kpi_name: check.kpi?.name ?? check.statement,
          last_value: last?.value ?? null,
          last_as_of: last?.as_of ?? null,
          due_date: check.due_date ?? null,
          freshness,
          kind: 'verify',
          source: 'ips',
        })
      }
      items.sort((left, right) => {
        const a = left.due_date ?? '9999-12-31'
        const b = right.due_date ?? '9999-12-31'
        if (a !== b) return a < b ? -1 : 1
        const la = left.last_as_of ?? 0
        const lb = right.last_as_of ?? 0
        if (la !== lb) return la - lb
        return left.check_id < right.check_id ? -1 : 1
      })
      return { ok: true, as_of_date: dateOf(atNow), items: items.slice(0, parsed.value), total: items.length }
    })
  }

  // ── policy edits ──────────────────────────────────────────────────────────

  async function editPolicyClause(input, actor) {
    const denied = routeOnly(actor)
    if (denied) return denied
    if (input === null || typeof input !== 'object' || Array.isArray(input)) return fail('invalid_query', '请求体格式不正确')
    const clause = input.clause
    if (typeof clause !== 'string' || !CLAUSE_BY_ID.has(clause)) return fieldInvalid('clause', '没有这个条款')
    if (typeof input.base_clause_hash !== 'string' || input.base_clause_hash.length === 0) {
      return fieldInvalid('base_clause_hash', '缺少条款指纹')
    }
    if (!Object.hasOwn(input, 'value')) return fieldInvalid('value', '缺少条款值')
    return guarded(async (opened) => serialize(async () => {
      const policy = await loadPolicyLocked(opened)
      const current = policy[clause]
      const currentHash = clauseHash(current)
      if (input.base_clause_hash !== currentHash) {
        return fail('clause_changed', '该条款已被修改，请确认最新内容', {
          current_value: current,
          current_clause_hash: currentHash,
        })
      }
      const normalized = normalizeClauseValue(clause, input.value, itemIdGen)
      if (!normalized.ok) return normalized
      if (sameJson(normalized.value, current)) return fail('no_change', '没有变化')
      const revCap = revisionCapacityFail(opened)
      if (revCap) return revCap
      const atNow = nowMs()
      const nextPolicy = parseRecord('policy', {
        ...policy,
        [clause]: normalized.value,
        version: policy.version + 1,
        updated_at: atNow,
      })
      await opened.table('policy').put('self', nextPolicy)
      const rev = await writeRevision(opened, {
        target: { type: 'policy', id: 'self' },
        version: nextPolicy.version,
        at: atNow,
        by: 'user',
        action: 'edit',
        changes: [{ path: `policy.${clause}`, label: CLAUSE_BY_ID.get(clause).label, before: current, after: normalized.value }],
      })
      if (!rev.ok) return rev.error
      return {
        ok: true,
        policy: nextPolicy,
        version: nextPolicy.version,
        clause_hash: clauseHash(normalized.value),
        clause_hashes: clauseHashesOf(nextPolicy),
        revision: rev.revision,
      }
    }))
  }

  // ── observations ──────────────────────────────────────────────────────────

  function buildAutoObservationClaim(check, value, outcome) {
    const unit = check.kpi?.unit ?? ''
    const shown = `${formatNumber(value)}${unit}`
    return `核对了「${check.kpi?.name ?? check.statement}」：${shown}，${outcome === 'within' ? '达到' : '未达到'} ${thresholdText(check)} 的要求。`
  }

  function dedupKeyFor(input) {
    return createHash('sha256').update(hashDedupKey(input)).digest('hex')
  }

  function validateObservationItem(opened, thesis, item, actor, atNow, runId) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) return fieldInvalid('items', '观察项格式不正确')
    const claimType = validateClaimType(item.claim_type)
    if (claimType === undefined) return fieldInvalid('claim_type', '证据类型不正确')
    const kind = validateEvidenceKind(item.kind)
    if (kind === undefined || kind === 'correction') return fieldInvalid('kind', '证据种类不正确')
    let check
    if (kind === 'kpi_observation') {
      if (typeof item.check_id !== 'string' || item.check_id.length === 0) return fieldInvalid('check_id', '指标核验必须带 check_id')
      check = opened.table('checks').get(item.check_id)
      if (check === undefined || check.thesis_id !== thesis.id) return fieldInvalid('check_id', '找不到这条验证指标')
      if (check.retired_at !== undefined) return fieldInvalid('check_id', '这条验证指标已停用，不能再核验')
      if (!finite(item.value)) return fieldInvalid('value', '指标核验必须带数字 value')
    }
    const asOf = parseAsOf(item.as_of, undefined)
    if (asOf === undefined) return fieldInvalid('as_of', 'as_of 需要是时间戳或日期')
    if (asOf > atNow + FUTURE_TOLERANCE_MS) return fieldInvalid('as_of', '来源时间不能晚于当前时间 5 分钟以上')
    const sourceCheck = validateSource(item.source, { requireLocator: claimType === 'observed_fact' })
    if (!sourceCheck.ok) return sourceCheck
    const source = sourceCheck.value
    let claim
    let outcome
    let threshold
    if (kind === 'kpi_observation') {
      outcome = evaluateThreshold(check.threshold, item.value)
      threshold = thresholdText(check)
      claim = buildAutoObservationClaim(check, item.value, outcome)
    } else {
      claim = cleanMultiline(item.claim ?? '')
      if (claim.length === 0) return fieldInvalid('claim', '证据内容不能为空')
      if (claim.length > 500) return fieldInvalid('claim', '证据内容最多 500 字')
    }
    const stance = kind === 'kpi_observation'
      ? (outcome === 'within' ? 'supports' : 'weakens')
      : validateStance(item.stance, kind === 'open_question' || claimType === 'ai_inference' ? 'unclear' : 'neutral')
    if (stance === undefined) return fieldInvalid('stance', '作用方向不正确')
    let value
    if (kind === 'kpi_observation') {
      value = item.value
    } else if (item.value !== undefined && item.value !== null) {
      if (typeof item.value === 'string') {
        value = cleanText(item.value)
        if (value.length > 200) return fieldInvalid('value', '数值/文本过长')
        if (value.length === 0) value = undefined
      } else if (finite(item.value)) {
        value = item.value
      } else {
        return fieldInvalid('value', 'value 需要是数字或短文本')
      }
    }
    const unitText = item.unit === undefined || item.unit === null ? '' : cleanText(item.unit)
    if (unitText.length > 20) return fieldInvalid('unit', '单位最多 20 字')
    const unit = unitText || (kind === 'kpi_observation' ? (check.kpi?.unit ?? '') : '')
    const dedup_key = dedupKeyFor({
      thesis_id: thesis.id,
      kind,
      check_id: check?.id ?? '',
      source_locator: source?.locator ?? '',
      as_of: asOf,
      claim,
    })
    const existing = rowsOf(opened, 'evidence').find((entry) => entry.thesis_id === thesis.id && entry.dedup_key === dedup_key)
    if (existing !== undefined) {
      return {
        ok: true,
        deduped: true,
        evidence_id: existing.id,
        existing,
        ...(kind === 'kpi_observation' ? { outcome: existing.outcome, threshold_text: threshold } : {}),
      }
    }
    const record = {
      id: newId('ev', atNow),
      thesis_id: thesis.id,
      ...(check !== undefined ? { check_id: check.id } : {}),
      claim_type: claimType,
      kind,
      stance,
      claim,
      ...(value !== undefined ? { value } : {}),
      ...(unit.length > 0 ? { unit } : {}),
      ...(outcome !== undefined ? { outcome } : {}),
      as_of: Math.trunc(asOf),
      recorded_at: atNow,
      recorded_by: actor.channel === 'automation' ? 'automation' : actor.channel === 'route' ? 'user' : 'ai',
      ...(source !== undefined ? { source } : {}),
      verification: claimType === 'observed_fact' ? 'source_backed' : 'unverified',
      ...(typeof actor.session_id === 'string' && actor.session_id.length > 0 ? { session_id: actor.session_id } : {}),
      ...(typeof runId === 'string' && runId.length > 0 ? { run_id: runId } : {}),
      dedup_key,
    }
    return { ok: true, deduped: false, record, check, outcome, threshold_text: threshold, dedup_key }
  }

  async function appendObservationItemsLocked(opened, thesis, items, actor, atNow, runId) {
    const planned = []
    const inBatch = new Map()
    for (const item of items) {
      const validated = validateObservationItem(opened, thesis, item, actor, atNow, runId)
      if (!validated.ok) return validated
      if (validated.deduped) {
        planned.push(validated)
        continue
      }
      if (inBatch.has(validated.dedup_key)) {
        const existing = inBatch.get(validated.dedup_key)
        planned.push({
          ok: true, deduped: true, evidence_id: existing.id, existing,
          ...(validated.outcome !== undefined ? { outcome: existing.outcome, threshold_text: validated.threshold_text } : {}),
        })
        continue
      }
      inBatch.set(validated.dedup_key, validated.record)
      planned.push(validated)
    }
    const newPlanned = planned.filter((entry) => entry.ok && !entry.deduped)
    if (newPlanned.length > 0) {
      const existingCount = rowsOf(opened, 'evidence').filter((entry) => entry.thesis_id === thesis.id).length
      if (existingCount + newPlanned.length > MAX_EVIDENCE_PER_THESIS) {
        return fail('evidence_limit', `每条投资逻辑最多 ${MAX_EVIDENCE_PER_THESIS} 条跟踪记录`)
      }
      if (opened.table('evidence').size + newPlanned.length > MAX_EVIDENCE) return fail('evidence_limit', '跟踪记录总数已达上限')
      const revCap = revisionCapacityFail(opened)
      if (revCap) return revCap
    }
    const results = []
    const newRecords = []
    let thesisChanged = false
    const checkUpdates = new Map()
    for (const entry of planned) {
      if (entry.deduped) {
        results.push({
          evidence_id: entry.evidence_id,
          deduped: true,
          ...(entry.outcome !== undefined ? { outcome: entry.outcome, threshold_text: entry.threshold_text } : {}),
        })
        continue
      }
      const record = parseRecord('evidence', entry.record)
      await opened.table('evidence').put(record.id, record)
      newRecords.push(record)
      if (entry.check !== undefined) {
        const check = checkUpdates.get(entry.check.id) ?? entry.check
        const nextCheck = parseRecord('check', {
          ...check,
          last_observation: {
            evidence_id: record.id,
            value: record.value,
            as_of: record.as_of,
            recorded_at: record.recorded_at,
            outcome: record.outcome,
          },
          version: check.version + 1,
          updated_at: atNow,
        })
        checkUpdates.set(check.id, nextCheck)
        await opened.table('checks').put(check.id, nextCheck)
      }
      results.push({
        evidence_id: record.id,
        deduped: false,
        ...(entry.outcome !== undefined ? { outcome: entry.outcome, threshold_text: entry.threshold_text } : {}),
      })
      thesisChanged = true
      const rev = await writeRevision(opened, {
        target: { type: 'thesis', id: thesis.id },
        version: thesis.version + 1,
        at: atNow,
        by: actor.channel === 'automation' ? 'automation' : actor.channel === 'user' ? 'user' : 'ai',
        action: 'observe',
        changes: [{
          path: `evidence.${record.kind}`,
          label: record.kind === 'kpi_observation' ? '指标核验' : record.kind === 'open_question' ? '待查' : '证据',
          before: null,
          after: {
            claim: record.claim, stance: record.stance, as_of: record.as_of,
            ...(record.outcome !== undefined ? { outcome: record.outcome } : {}),
          },
        }],
        ...(typeof actor.session_id === 'string' && actor.session_id.length > 0 ? { session_id: actor.session_id } : {}),
      })
      if (!rev.ok) return rev.error
    }
    if (thesisChanged) {
      const nextThesis = parseRecord('thesis', { ...thesis, version: thesis.version + 1, updated_at: atNow })
      await opened.table('theses').put(thesis.id, nextThesis)
    }
    return { ok: true, results, records: newRecords }
  }

  async function appendObservations(thesisId, items, actor) {
    const act = normalizeActor(actor, 'tool')
    const denied = toolOnly(act, 'observe')
    if (denied) return denied
    if (!Array.isArray(items) || items.length < 1 || items.length > 8) {
      return fieldInvalid('items', '一次需要 1–8 条观察')
    }
    return guarded(async (opened) => serialize(async () => {
      const thesis = opened.table('theses').get(thesisId)
      if (thesis === undefined) return fail('not_found', '找不到这条投资逻辑')
      if (thesis.lifecycle === 'archived') return fail('thesis_archived', '已归档的投资逻辑不再接受新观察')
      const atNow = nowMs()
      const result = await appendObservationItemsLocked(opened, thesis, items, act, atNow, act.run_id)
      if (!result.ok) return result
      return { ok: true, results: result.results }
    }))
  }

  // ── proposals ─────────────────────────────────────────────────────────────

  function validateEvidenceIds(opened, ids, thesisId, required) {
    if (ids === undefined) {
      if (required) return fieldInvalid('evidence_ids', '这个提案必须带 evidence_ids')
      return { ok: true, value: [] }
    }
    if (!Array.isArray(ids) || ids.some((entry) => typeof entry !== 'string' || entry.length === 0)) {
      return fieldInvalid('evidence_ids', 'evidence_ids 需要是字符串数组')
    }
    if (ids.length > 200) return fieldInvalid('evidence_ids', 'evidence_ids 过长')
    if (thesisId !== undefined) {
      for (const id of ids) {
        const entry = opened.table('evidence').get(id)
        if (entry === undefined || entry.thesis_id !== thesisId) return fieldInvalid('evidence_ids', '引用的证据不属于这条投资逻辑')
      }
    }
    return { ok: true, value: [...new Set(ids)] }
  }

  function validateMethodRefs(refs) {
    if (refs === undefined || refs === null) return { ok: true, value: undefined }
    if (!Array.isArray(refs) || refs.some((entry) => typeof entry !== 'string' || entry.trim().length === 0)) {
      return fieldInvalid('method_refs', 'method_refs 需要是字符串数组')
    }
    if (refs.length > 50) return fieldInvalid('method_refs', 'method_refs 过长')
    return { ok: true, value: refs.map((entry) => cleanText(entry)).filter((entry) => entry.length > 0).slice(0, 50) }
  }

  const TYPE_ALLOWED = {
    update_policy: new Set(['type', 'clause', 'op', 'value', 'item_id', 'base_clause_hash', 'rationale', 'evidence_ids', 'method_refs']),
    update_thesis: new Set(['type', 'target_id', 'base_version', 'rationale', 'patch', 'evidence_ids', 'method_refs']),
    set_status: new Set(['type', 'target_id', 'base_version', 'rationale', 'value', 'evidence_ids', 'trigger_ids', 'method_refs']),
    add_check: new Set(['type', 'target_id', 'base_version', 'rationale', 'check', 'evidence_ids', 'method_refs']),
    update_check: new Set(['type', 'target_id', 'base_version', 'rationale', 'patch', 'evidence_ids', 'method_refs']),
    retire_check: new Set(['type', 'target_id', 'base_version', 'rationale', 'evidence_ids', 'method_refs']),
    set_lifecycle: new Set(['type', 'target_id', 'base_version', 'rationale', 'lifecycle', 'archived_reason', 'evidence_ids', 'method_refs']),
    record_decision: new Set(['type', 'target_id', 'base_version', 'rationale', 'decision', 'evidence_ids', 'method_refs']),
  }

  async function supersedePending(opened, predicate) {
    const superseded = []
    for (const proposal of rowsOf(opened, 'proposals')) {
      if (proposal.status !== 'pending' || !predicate(proposal)) continue
      const next = { ...proposal, status: 'superseded' }
      await opened.table('proposals').put(proposal.id, parseRecord('proposal', next))
      superseded.push(proposal.id)
    }
    return superseded
  }

  async function createProposalLocked(opened, input, act) {
    if (input === null || typeof input !== 'object' || Array.isArray(input)) return fieldInvalid('type', '提案格式不正确')
    const type = input.type
    if (typeof type !== 'string' || !PROPOSAL_TYPES.includes(type)) return fieldInvalid('type', '提案类型不正确')
    const allowed = TYPE_ALLOWED[type]
    for (const key of Object.keys(input)) {
      if (input[key] === undefined) continue
      if (!allowed.has(key)) return fieldInvalid(key, '这个提案类型不接受该字段')
    }
    const rationale = cleanMultiline(input.rationale ?? '')
    if (rationale.length === 0) return fieldInvalid('rationale', '提案必须带理由')
    if (rationale.length > 500) return fieldInvalid('rationale', '理由最多 500 字')
    const methodRefs = validateMethodRefs(input.method_refs)
    if (!methodRefs.ok) return methodRefs
    const atNow = nowMs()
    const base = {
      scope: 'policy', type, target: { type: 'policy', id: 'self' }, payload: {}, diff: [],
      rationale, evidence_ids: [], status: 'pending', created_at: atNow,
      created_by: act.channel === 'automation' ? 'automation' : 'ai',
      session_id: typeof act.session_id === 'string' ? act.session_id : '',
    }
    if (methodRefs.value !== undefined && methodRefs.value.length > 0) base.method_refs = methodRefs.value

    if (type === 'update_policy') {
      const clause = input.clause
      if (typeof clause !== 'string' || !CLAUSE_BY_ID.has(clause)) return fieldInvalid('clause', '没有这个条款')
      if (typeof input.op !== 'string' || !['set', 'add', 'remove', 'replace'].includes(input.op)) {
        return fieldInvalid('op', '操作不正确')
      }
      if (input.op !== 'remove' && (!Object.hasOwn(input, 'value') || input.value === undefined)) {
        return fieldInvalid('value', '缺少建议的新值')
      }
      if (input.op === 'remove' && (typeof input.item_id !== 'string' || input.item_id.length === 0)) {
        return fieldInvalid('item_id', '移除需要 item_id')
      }
      if (typeof input.base_clause_hash !== 'string' || input.base_clause_hash.length === 0) {
        return fieldInvalid('base_clause_hash', '缺少条款指纹')
      }
      const evidence = validateEvidenceIds(opened, input.evidence_ids, undefined, false)
      if (!evidence.ok) return evidence
      const policy = await loadPolicyLocked(opened)
      const current = policy[clause]
      const currentHash = clauseHash(current)
      if (input.base_clause_hash !== currentHash) {
        return fail('clause_changed', '该条款已被修改，请重新读取后再提议', {
          current_value: current, current_clause_hash: currentHash,
        })
      }
      const applied = applyClauseOp(clause, current, input.op, input.value, input.item_id, itemIdGen)
      if (!applied.ok) return applied
      if (sameJson(applied.value, current)) return fail('no_change', '没有变化')
      let payload
      const listBefore = Array.isArray(current) ? current : []
      if (input.op === 'set') payload = { clause, op: 'set', value: applied.value }
      else if (input.op === 'remove') payload = { clause, op: 'remove', item_id: input.item_id }
      else if (input.op === 'add') {
        const beforeIds = new Set(listBefore.map((entry) => entry.id))
        const added = applied.value.find((entry) => !beforeIds.has(entry.id))
        payload = { clause, op: 'add', value: added }
      } else {
        const replaced = applied.value.find((entry) => entry.id === input.item_id)
        payload = { clause, op: 'replace', item_id: input.item_id, value: replaced }
      }
      const scope = 'policy'
      const target = { type: 'policy', id: 'self', clause }
      const diff = [{ path: `policy.${clause}`, label: CLAUSE_BY_ID.get(clause).label, before: current, after: applied.value }]
      if (opened.table('proposals').size >= MAX_PROPOSALS) return fail('memory_full', '提案记录已达上限')
      const superseded = await supersedePending(opened, (entry) =>
        entry.scope === scope && entry.type === type && entry.target.clause === clause)
      const pendingLeft = rowsOf(opened, 'proposals').filter((entry) => entry.status === 'pending').length
      if (pendingLeft >= MAX_PENDING_PROPOSALS) return fail('memory_full', '待确认建议已达上限')
      const id = newId('pr', atNow)
      const record = parseRecord('proposal', {
        ...base, id, scope, target, base_clause_hash: currentHash, payload, diff, evidence_ids: evidence.value,
      })
      await opened.table('proposals').put(id, record)
      return {
        ok: true, proposal_id: id, status: 'pending', diff,
        ...(superseded.length > 0 ? { superseded_proposal_id: superseded[superseded.length - 1] } : {}),
        message: '已进入待确认，用户确认后才会生效',
        requires_user_confirmation: true,
        proposal: record,
      }
    }

    // Thesis proposals: load the target (thesis directly, or via check).
    const targetId = input.target_id
    if (typeof targetId !== 'string' || targetId.length === 0) return fieldInvalid('target_id', '缺少 target_id')
    let check
    let thesis
    if (type === 'update_check' || type === 'retire_check') {
      check = opened.table('checks').get(targetId)
      if (check === undefined) return fail('not_found', '找不到这条验证指标')
      thesis = opened.table('theses').get(check.thesis_id)
    } else {
      thesis = opened.table('theses').get(targetId)
    }
    if (thesis === undefined) return fail('not_found', '找不到这条投资逻辑')
    if (thesis.lifecycle === 'archived') return fail('thesis_archived', '已归档的投资逻辑不再接受提案')
    if (thesis.confirmed === null) return fail('forbidden', 'AI 草案请用 draft_investment_thesis 修改，已确认后才能提交建议')
    if (!Number.isInteger(input.base_version) || input.base_version < 1) return fieldInvalid('base_version', '缺少 base_version')
    if (input.base_version !== thesis.version) {
      return fail('version_conflict', '投资逻辑已有新版本，请重新读取后再提议', { current_version: thesis.version })
    }
    const evidence = validateEvidenceIds(opened, input.evidence_ids, thesis.id, type === 'set_status')
    if (!evidence.ok) return evidence
    const checksList = thesisChecks(opened, thesis.id)
    const evidenceList = thesisEvidence(opened, thesis.id)
    let target
    let payload
    let diff
    let baseVersion = thesis.version
    if (type === 'update_thesis') {
      if (input.patch === null || typeof input.patch !== 'object' || Array.isArray(input.patch)) return fieldInvalid('patch', 'patch 格式不正确')
      const allowedPatch = new Set(['one_liner', 'assumptions', 'catalysts', 'invalidation_triggers', 'next_review_date'])
      for (const key of Object.keys(input.patch)) {
        if (input.patch[key] !== undefined && !allowedPatch.has(key)) return fieldInvalid(`patch.${key}`, '核心逻辑不接受该字段')
      }
      const merged = { ...thesis.core }
      for (const key of allowedPatch) if (Object.hasOwn(input.patch, key) && input.patch[key] !== undefined) merged[key] = input.patch[key]
      const normalized = normalizeCore(merged, itemIdGen)
      if (!normalized.ok) return normalized
      if (sameJson(normalized.value, thesis.core)) return fail('no_change', '没有变化')
      const patch = {}
      const labels = {
        one_liner: '核心观点', assumptions: '核心假设', catalysts: '催化剂',
        invalidation_triggers: '证伪条件', next_review_date: '下次复核',
      }
      diff = []
      for (const key of allowedPatch) {
        if (input.patch[key] === undefined) continue
        patch[key] = normalized.value[key]
        if (!sameJson(normalized.value[key], thesis.core[key])) {
          diff.push({ path: `core.${key}`, label: labels[key], before: thesis.core[key], after: normalized.value[key] })
        }
      }
      if (diff.length === 0) return fail('no_change', '没有变化')
      target = { type: 'thesis', id: thesis.id }
      payload = { patch }
    } else if (type === 'set_status') {
      if (typeof input.value !== 'string' || !STATUS_VALUES.includes(input.value)) return fieldInvalid('value', '状态选项不正确')
      const triggerIds = input.trigger_ids === undefined ? [] : input.trigger_ids
      if (!Array.isArray(triggerIds) || triggerIds.some((entry) => typeof entry !== 'string')) {
        return fieldInvalid('trigger_ids', 'trigger_ids 需要是字符串数组')
      }
      payload = {
        value: input.value,
        rationale,
        evidence_ids: evidence.value,
        ...(triggerIds.length > 0 ? { trigger_ids: [...new Set(triggerIds)] } : {}),
      }
      const gate = aiStatusGate(thesis, checksList, evidenceList, payload, atNow)
      if (!gate.ok) return gate
      if (payload.value === thesis.status.value && payload.rationale === thesis.status.rationale) {
        return fail('no_change', '没有变化')
      }
      diff = []
      if (payload.value !== thesis.status.value) {
        diff.push({ path: 'status.value', label: '状态', before: thesis.status.value, after: payload.value })
      }
      if (payload.rationale !== thesis.status.rationale) {
        diff.push({ path: 'status.rationale', label: '状态说明', before: thesis.status.rationale, after: payload.rationale })
      }
      target = { type: 'thesis', id: thesis.id }
    } else if (type === 'add_check') {
      if (input.check === null || typeof input.check !== 'object') return fieldInvalid('check', '缺少验证指标')
      if (activeChecksOf(checksList).length >= MAX_ACTIVE_CHECKS_PER_THESIS) {
        return fieldInvalid('check', `每条逻辑最多 ${MAX_ACTIVE_CHECKS_PER_THESIS} 个验证指标`)
      }
      if (opened.table('checks').size >= MAX_CHECKS) return fail('memory_full', '验证指标总数已达上限')
      const normalized = normalizeCheckSpec(input.check)
      if (!normalized.ok) return normalized
      payload = { check: normalized.value }
      diff = [{ path: 'checks', label: '验证指标', before: null, after: normalized.value }]
      target = { type: 'thesis', id: thesis.id }
    } else if (type === 'update_check') {
      if (check.retired_at !== undefined) return fieldInvalid('target_id', '停用的验证指标不可修改')
      if (input.patch === null || typeof input.patch !== 'object' || Array.isArray(input.patch)) return fieldInvalid('patch', 'patch 格式不正确')
      const allowedPatch = new Set(['statement', 'kpi', 'threshold', 'check_mode', 'cadence_days', 'due_date'])
      for (const key of Object.keys(input.patch)) {
        if (input.patch[key] !== undefined && !allowedPatch.has(key)) return fieldInvalid(`patch.${key}`, '验证指标不接受该字段')
      }
      const currentSpec = {
        statement: check.statement, kpi: check.kpi, threshold: check.threshold,
        check_mode: check.check_mode, cadence_days: check.cadence_days,
        ...(check.due_date !== undefined ? { due_date: check.due_date } : {}),
      }
      const merged = { ...currentSpec }
      for (const key of allowedPatch) if (Object.hasOwn(input.patch, key) && input.patch[key] !== undefined) merged[key] = input.patch[key]
      const normalized = normalizeCheckSpec(merged)
      if (!normalized.ok) return normalized
      if (sameJson(normalized.value, currentSpec)) return fail('no_change', '没有变化')
      const patch = {}
      const labels = {
        statement: '指标说明', kpi: '指标定义', threshold: '阈值', check_mode: '核验方式',
        cadence_days: '复核周期', due_date: '到期日',
      }
      diff = []
      for (const key of allowedPatch) {
        if (input.patch[key] === undefined) continue
        patch[key] = normalized.value[key]
        if (!sameJson(normalized.value[key] ?? null, currentSpec[key] ?? null)) {
          diff.push({ path: `checks.${key}`, label: labels[key], before: currentSpec[key] ?? null, after: normalized.value[key] ?? null })
        }
      }
      if (diff.length === 0) return fail('no_change', '没有变化')
      payload = { patch }
      target = { type: 'check', id: check.id }
    } else if (type === 'retire_check') {
      if (check.retired_at !== undefined) return fail('no_change', '这条验证指标已停用')
      payload = {}
      diff = [{ path: 'retired_at', label: '停用验证指标', before: null, after: true }]
      target = { type: 'check', id: check.id }
    } else if (type === 'set_lifecycle') {
      if (input.lifecycle === 'active') return fail('forbidden', '恢复跟踪由用户在页面直接操作')
      if (input.lifecycle !== 'archived') return fieldInvalid('lifecycle', '生命周期选项不正确')
      if (typeof input.archived_reason !== 'string' || !ARCHIVE_REASONS.includes(input.archived_reason)) {
        return fieldInvalid('archived_reason', '归档需要原因')
      }
      payload = { lifecycle: 'archived', archived_reason: input.archived_reason }
      diff = [{ path: 'lifecycle', label: '生命周期', before: 'active', after: 'archived' }]
      target = { type: 'thesis', id: thesis.id }
    } else if (type === 'record_decision') {
      const decision = input.decision
      if (decision === null || typeof decision !== 'object' || Array.isArray(decision)) return fieldInvalid('decision', '缺少决策内容')
      const kind = validateDecisionKind(decision.kind)
      if (kind === undefined) return fieldInvalid('decision.kind', '决策类型不正确')
      const body = cleanMultiline(decision.body ?? '')
      if (body.length === 0) return fieldInvalid('decision.body', '决策正文不能为空')
      if (body.length > 2000) return fieldInvalid('decision.body', '决策正文最多 2000 字')
      const title = cleanText(decision.title ?? '')
      if (title.length > 60) return fieldInvalid('decision.title', '标题最多 60 字')
      payload = { kind, ...(title.length > 0 ? { title } : {}), body }
      diff = [{ path: 'decisions', label: kind === 'review' ? '复盘' : '决策', before: null, after: payload }]
      target = { type: 'thesis', id: thesis.id }
    }
    if (target === undefined) return fieldInvalid('type', '提案类型不正确')

    const scope = 'thesis'
    if (opened.table('proposals').size >= MAX_PROPOSALS) return fail('memory_full', '提案记录已达上限')
    const superseded = await supersedePending(opened, (entry) =>
      entry.scope === scope && entry.type === type
      && entry.target.id === target.id && entry.target.type === target.type)
    const pendingLeft = rowsOf(opened, 'proposals').filter((entry) => entry.status === 'pending').length
    if (pendingLeft >= MAX_PENDING_PROPOSALS) return fail('memory_full', '待确认建议已达上限')
    const id = newId('pr', atNow)
    const record = parseRecord('proposal', {
      ...base, id, scope, target, base_version: baseVersion, payload, diff, evidence_ids: evidence.value,
    })
    await opened.table('proposals').put(id, record)
    return {
      ok: true, proposal_id: id, status: 'pending', diff,
      ...(superseded.length > 0 ? { superseded_proposal_id: superseded[superseded.length - 1] } : {}),
      message: '已进入待确认，用户确认后才会生效',
      requires_user_confirmation: true,
      proposal: record,
    }
  }

  async function createProposal(input, actor) {
    const act = normalizeActor(actor, 'tool')
    const denied = toolOnly(act, 'proposal')
    if (denied) return denied
    return guarded(async (opened) => serialize(async () => {
      const wasPolicy = input?.type === 'update_policy'
      if (!wasPolicy) await loadPolicyLocked(opened)
      return createProposalLocked(opened, input, act)
    }))
  }

  // ── draft / user thesis creation and edits ────────────────────────────────

  async function createOrReviseDraft(input, actor) {
    const act = normalizeActor(actor, 'tool')
    const denied = toolOnly(act, 'draft')
    if (denied) return denied
    if (input === null || typeof input !== 'object' || Array.isArray(input)) return fieldInvalid('subject', '草案格式不正确')
    for (const forbidden of ['confirmed', 'anchors', 'lifecycle', 'status']) {
      if (input[forbidden] !== undefined) return fieldInvalid(forbidden, '草案工具不能设置该字段')
    }
    return guarded(async (opened) => serialize(async () => {
      const atNow = nowMs()
      const thesisId = input.thesis_id
      if (thesisId !== undefined && thesisId !== null && thesisId !== '') {
        if (typeof thesisId !== 'string') return fieldInvalid('thesis_id', 'thesis_id 不正确')
        const existing = opened.table('theses').get(thesisId)
        if (existing === undefined) return fail('not_found', '找不到这条投资逻辑')
        if (existing.lifecycle === 'archived') return fail('thesis_archived', '已归档的投资逻辑不能再当草稿修改')
        if (existing.confirmed !== null) return fail('forbidden', '已确认的投资逻辑只能提交修改建议')
        const subjectResult = input.subject !== undefined ? normalizeSubject(input.subject) : { ok: true, value: existing.subject }
        if (!subjectResult.ok) return subjectResult
        const subjectKeyValue = subjectKey(subjectResult.value)
        const clash = rowsOf(opened, 'theses').find((entry) =>
          entry.id !== existing.id && entry.lifecycle === 'active' && subjectKey(entry.subject) === subjectKeyValue)
        if (clash !== undefined) {
          return fail('thesis_exists', '这个标的已有进行中的投资逻辑', { thesis_id: clash.id, confirmed: clash.confirmed !== null })
        }
        let core = existing.core
        if (input.core !== undefined) {
          const merged = input.core !== null && typeof input.core === 'object' && !Array.isArray(input.core)
            ? { ...existing.core, ...input.core }
            : input.core
          const coreResult = normalizeCore(merged, itemIdGen)
          if (!coreResult.ok) return coreResult
          core = coreResult.value
        }
        const revCap = revisionCapacityFail(opened)
        if (revCap) return revCap
        // Validate every input before writing anything: a late failure must not leave a half-revised draft.
        let checkPlan
        if (Array.isArray(input.checks)) {
          const normalizedChecks = []
          for (const rawCheck of input.checks) {
            const check = normalizeCheckSpec(rawCheck)
            if (!check.ok) return check
            normalizedChecks.push(check.value)
          }
          if (normalizedChecks.length > MAX_ACTIVE_CHECKS_PER_THESIS) {
            return fieldInvalid('checks', `每条逻辑最多 ${MAX_ACTIVE_CHECKS_PER_THESIS} 个验证指标`)
          }
          const existingChecks = thesisChecks(opened, existing.id)
          const activeByStatement = new Map(existingChecks
            .filter((entry) => entry.retired_at === undefined).map((entry) => [entry.statement, entry]))
          const keepIds = new Set()
          const writes = []
          for (const spec of normalizedChecks) {
            const prior = activeByStatement.get(spec.statement)
            if (prior !== undefined) {
              keepIds.add(prior.id)
              writes.push({ id: prior.id, record: parseRecord('check', { ...prior, ...spec, updated_at: atNow, version: prior.version + 1 }) })
            } else {
              const id = newId('ck', atNow)
              writes.push({ id, record: parseRecord('check', {
                id, thesis_id: existing.id, ...spec, last_observation: null, version: 1, created_at: atNow, updated_at: atNow,
              }) })
            }
          }
          const retiredIds = existingChecks
            .filter((entry) => entry.retired_at === undefined && !keepIds.has(entry.id)).map((entry) => entry.id)
          const newCount = writes.filter((entry) => !existingChecks.some((check) => check.id === entry.id)).length
          if (opened.table('checks').size + newCount > MAX_CHECKS) return fail('memory_full', '验证指标总数已达上限')
          checkPlan = { writes, retiredIds }
        }
        if (Array.isArray(input.evidence) && input.evidence.length > 0) {
          if (input.evidence.length > 12) return fieldInvalid('evidence', '一次最多带 12 条内联证据')
          for (const item of input.evidence) {
            const validated = validateObservationItem(opened, existing, item, act, atNow, act.run_id)
            if (!validated.ok) return validated
          }
          const freshCount = input.evidence
            .filter((entry) => entry && typeof entry === 'object' && entry.kind !== 'kpi_observation').length
          if (thesisEvidence(opened, existing.id).length + freshCount > MAX_EVIDENCE_PER_THESIS) {
            return fail('evidence_limit', `每条投资逻辑最多 ${MAX_EVIDENCE_PER_THESIS} 条跟踪记录`)
          }
          if (opened.table('evidence').size + freshCount > MAX_EVIDENCE) return fail('evidence_limit', '跟踪记录总数已达上限')
        }
        const updated = { ...existing, subject: subjectResult.value, core, updated_at: atNow, version: existing.version + 1 }
        // All validation passed — apply writes.
        if (checkPlan !== undefined) {
          for (const id of checkPlan.retiredIds) {
            const prior = opened.table('checks').get(id)
            await opened.table('checks').put(id, parseRecord('check', { ...prior, retired_at: atNow, updated_at: atNow }))
          }
          for (const entry of checkPlan.writes) await opened.table('checks').put(entry.id, entry.record)
        }
        await opened.table('theses').put(existing.id, parseRecord('thesis', updated))
        const diff = []
        if (!sameJson(subjectResult.value, existing.subject)) diff.push({ path: 'subject', label: '标的', before: existing.subject, after: subjectResult.value })
        if (!sameJson(core, existing.core)) {
          const labels = { one_liner: '核心观点', assumptions: '核心假设', catalysts: '催化剂', invalidation_triggers: '证伪条件', next_review_date: '下次复核' }
          for (const key of Object.keys(labels)) {
            if (!sameJson(core[key], existing.core[key])) diff.push({ path: `core.${key}`, label: labels[key], before: existing.core[key], after: core[key] })
          }
        }
        const rev = await writeRevision(opened, {
          target: { type: 'thesis', id: existing.id }, version: updated.version, at: atNow, by: 'ai',
          action: 'draft_revise', changes: diff.length > 0 ? diff : [{ path: 'draft', label: 'AI 草案', before: null, after: '修订' }],
          ...(act.session_id ? { session_id: act.session_id } : {}),
        })
        if (!rev.ok) return rev.error
        if (Array.isArray(input.evidence) && input.evidence.length > 0) {
          const appended = await appendObservationItemsLocked(opened, updated, input.evidence, act, atNow, act.run_id)
          if (!appended.ok) return appended
        }
        const warnings = completenessOf(updated, thesisChecks(opened, existing.id)).missing
        return {
          ok: true, thesis_id: existing.id, version: updated.version, unconfirmed: true,
          ...(warnings.length > 0 ? { warnings } : {}),
        }
      }
      // create new draft
      if (opened.table('theses').size >= MAX_THESES) return fail('memory_full', '投资逻辑数量已达上限')
      const draftCount = rowsOf(opened, 'theses').filter((entry) => entry.confirmed === null).length
      if (draftCount >= MAX_DRAFTS) return fail('draft_limit', 'AI 草案已达上限，请先确认或弃用一些草案')
      const subjectResult = normalizeSubject(input.subject)
      if (!subjectResult.ok) return subjectResult
      const coreResult = normalizeCore(input.core, itemIdGen)
      if (!coreResult.ok) return coreResult
      const key = subjectKey(subjectResult.value)
      const clash = rowsOf(opened, 'theses').find((entry) => entry.lifecycle === 'active' && subjectKey(entry.subject) === key)
      if (clash !== undefined) {
        return fail('thesis_exists', '这个标的已有进行中的投资逻辑', { thesis_id: clash.id, confirmed: clash.confirmed !== null })
      }
      const normalizedChecks = []
      if (input.checks !== undefined) {
        if (!Array.isArray(input.checks)) return fieldInvalid('checks', 'checks 需要是数组')
        if (input.checks.length > MAX_ACTIVE_CHECKS_PER_THESIS) return fieldInvalid('checks', `每条逻辑最多 ${MAX_ACTIVE_CHECKS_PER_THESIS} 个验证指标`)
        for (const rawCheck of input.checks) {
          const check = normalizeCheckSpec(rawCheck)
          if (!check.ok) return check
          normalizedChecks.push(check.value)
        }
      }
      if (opened.table('checks').size + normalizedChecks.length > MAX_CHECKS) return fail('memory_full', '验证指标总数已达上限')
      if (Array.isArray(input.evidence) && input.evidence.length > 12) return fieldInvalid('evidence', '一次最多带 12 条内联证据')
      const evidenceCount = Array.isArray(input.evidence)
        ? input.evidence.filter((entry) => entry && typeof entry === 'object' && entry.kind !== 'kpi_observation').length
        : 0
      if (opened.table('evidence').size + evidenceCount > MAX_EVIDENCE) return fail('evidence_limit', '跟踪记录总数已达上限')
      const revCap = revisionCapacityFail(opened)
      if (revCap) return revCap
      const id = newId('th', atNow)
      const thesis = parseRecord('thesis', {
        id,
        schema_version: SCHEMA_VERSION,
        subject: subjectResult.value,
        lifecycle: 'active',
        origin: {
          created_by: 'ai',
          ...(typeof act.session_id === 'string' && act.session_id.length > 0 ? { session_id: act.session_id } : {}),
        },
        confirmed: null,
        core: coreResult.value,
        status: {
          value: 'INSUFFICIENT_EVIDENCE',
          rationale: '新建逻辑，尚未核验',
          evidence_ids: [],
          trigger_ids: [],
          decided_at: atNow,
          decided_by: 'system',
        },
        anchors: {},
        version: 1,
        created_at: atNow,
        updated_at: atNow,
      })
      await opened.table('theses').put(id, thesis)
      for (const spec of normalizedChecks) {
        const checkId = newId('ck', atNow)
        await opened.table('checks').put(checkId, parseRecord('check', {
          id: checkId, thesis_id: id, ...spec, last_observation: null, version: 1, created_at: atNow, updated_at: atNow,
        }))
      }
      const rev = await writeRevision(opened, {
        target: { type: 'thesis', id }, version: 1, at: atNow, by: 'ai', action: 'create',
        changes: [{ path: 'thesis', label: 'AI 草案', before: null, after: { subject: subjectResult.value, one_liner: coreResult.value.one_liner } }],
        ...(typeof act.session_id === 'string' && act.session_id.length > 0 ? { session_id: act.session_id } : {}),
      })
      if (!rev.ok) return rev.error
      if (Array.isArray(input.evidence) && input.evidence.length > 0) {
        const appended = await appendObservationItemsLocked(opened, thesis, input.evidence, act, atNow, act.run_id)
        if (!appended.ok) return appended
        return {
          ok: true, thesis_id: id, version: thesis.version, unconfirmed: true,
          warnings: completenessOf(thesis, thesisChecks(opened, id)).missing,
        }
      }
      const warnings = completenessOf(thesis, thesisChecks(opened, id)).missing
      return { ok: true, thesis_id: id, version: thesis.version, unconfirmed: true, ...(warnings.length > 0 ? { warnings } : {}) }
    }))
  }

  async function createThesis(input, actor) {
    const denied = routeOnly(actor)
    if (denied) return denied
    if (input === null || typeof input !== 'object' || Array.isArray(input)) return fieldInvalid('subject', '请求体格式不正确')
    return guarded(async (opened) => serialize(async () => {
      const atNow = nowMs()
      if (opened.table('theses').size >= MAX_THESES) return fail('memory_full', '投资逻辑数量已达上限')
      const subjectResult = normalizeSubject(input.subject)
      if (!subjectResult.ok) return subjectResult
      const coreResult = normalizeCore(input.core, itemIdGen)
      if (!coreResult.ok) return coreResult
      const key = subjectKey(subjectResult.value)
      const clash = rowsOf(opened, 'theses').find((entry) => entry.lifecycle === 'active' && subjectKey(entry.subject) === key)
      if (clash !== undefined) {
        return fail('thesis_exists', '这个标的已有进行中的投资逻辑', { thesis_id: clash.id, confirmed: clash.confirmed !== null })
      }
      const normalizedChecks = []
      if (input.checks !== undefined) {
        if (!Array.isArray(input.checks)) return fieldInvalid('checks', 'checks 需要是数组')
        if (input.checks.length > MAX_ACTIVE_CHECKS_PER_THESIS) return fieldInvalid('checks', `每条逻辑最多 ${MAX_ACTIVE_CHECKS_PER_THESIS} 个验证指标`)
        for (const rawCheck of input.checks) {
          const check = normalizeCheckSpec(rawCheck)
          if (!check.ok) return check
          normalizedChecks.push(check.value)
        }
      }
      if (opened.table('checks').size + normalizedChecks.length > MAX_CHECKS) return fail('memory_full', '验证指标总数已达上限')
      const revCap = revisionCapacityFail(opened)
      if (revCap) return revCap
      const id = newId('th', atNow)
      const thesis = parseRecord('thesis', {
        id, schema_version: SCHEMA_VERSION, subject: subjectResult.value, lifecycle: 'active',
        origin: { created_by: 'user' }, confirmed: { version: 1, at: atNow }, core: coreResult.value,
        status: {
          value: 'INSUFFICIENT_EVIDENCE', rationale: '新建逻辑，尚未核验',
          evidence_ids: [], trigger_ids: [], decided_at: atNow, decided_by: 'system',
        },
        anchors: {}, version: 1, created_at: atNow, updated_at: atNow,
      })
      await opened.table('theses').put(id, thesis)
      for (const spec of normalizedChecks) {
        const checkId = newId('ck', atNow)
        await opened.table('checks').put(checkId, parseRecord('check', {
          id: checkId, thesis_id: id, ...spec, last_observation: null, version: 1, created_at: atNow, updated_at: atNow,
        }))
      }
      const rev = await writeRevision(opened, {
        target: { type: 'thesis', id }, version: 1, at: atNow, by: 'user', action: 'create',
        changes: [{ path: 'thesis', label: '投资逻辑', before: null, after: { subject: subjectResult.value, one_liner: coreResult.value.one_liner } }],
      })
      if (!rev.ok) return rev.error
      return { ok: true, thesis: thesisView(thesis, thesisChecks(opened, id), atNow), thesis_id: id, version: thesis.version, revision: rev.revision }
    }))
  }

  async function updateThesis(id, input, actor) {
    const denied = routeOnly(actor)
    if (denied) return denied
    if (input === null || typeof input !== 'object' || Array.isArray(input)) return fieldInvalid('patch', '请求体格式不正确')
    return guarded(async (opened) => serialize(async () => {
      const thesis = opened.table('theses').get(id)
      if (thesis === undefined) return fail('not_found', '找不到这条投资逻辑')
      if (thesis.lifecycle === 'archived') return fail('thesis_archived', '已归档的投资逻辑不可编辑')
      if (!Number.isInteger(input.base_version)) return fieldInvalid('base_version', '缺少 base_version')
      if (input.base_version !== thesis.version) {
        return fail('version_conflict', '投资逻辑已有新版本', { current_version: thesis.version })
      }
      const patch = input.patch
      if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) return fieldInvalid('patch', 'patch 格式不正确')
      const allowed = new Set(['one_liner', 'assumptions', 'catalysts', 'invalidation_triggers', 'next_review_date'])
      if (thesis.confirmed === null) allowed.add('subject')
      for (const key of Object.keys(patch)) {
        if (patch[key] !== undefined && !allowed.has(key)) return fieldInvalid(`patch.${key}`, '这个字段不可编辑')
      }
      const atNow = nowMs()
      const revCap = revisionCapacityFail(opened)
      if (revCap) return revCap
      let subject = thesis.subject
      if (patch.subject !== undefined) {
        const subjectResult = normalizeSubject(patch.subject)
        if (!subjectResult.ok) return subjectResult
        subject = subjectResult.value
        const key = subjectKey(subject)
        const clash = rowsOf(opened, 'theses').find((entry) => entry.id !== id && entry.lifecycle === 'active' && subjectKey(entry.subject) === key)
        if (clash !== undefined) return fail('thesis_exists', '这个标的已有进行中的投资逻辑', { thesis_id: clash.id, confirmed: clash.confirmed !== null })
      }
      const mergedCore = { ...thesis.core }
      for (const key of allowed) {
        if (key === 'subject') continue
        if (Object.hasOwn(patch, key) && patch[key] !== undefined) mergedCore[key] = patch[key]
      }
      const coreResult = normalizeCore(mergedCore, itemIdGen)
      if (!coreResult.ok) return coreResult
      const labels = { one_liner: '核心观点', assumptions: '核心假设', catalysts: '催化剂', invalidation_triggers: '证伪条件', next_review_date: '下次复核' }
      const changes = []
      if (!sameJson(subject, thesis.subject)) changes.push({ path: 'subject', label: '标的', before: thesis.subject, after: subject })
      for (const key of Object.keys(labels)) {
        if (!sameJson(coreResult.value[key], thesis.core[key])) {
          changes.push({ path: `core.${key}`, label: labels[key], before: thesis.core[key], after: coreResult.value[key] })
        }
      }
      if (changes.length === 0) return fail('no_change', '没有变化')
      const next = parseRecord('thesis', {
        ...thesis, subject, core: coreResult.value, version: thesis.version + 1, updated_at: atNow,
      })
      await opened.table('theses').put(id, next)
      const rev = await writeRevision(opened, {
        target: { type: 'thesis', id }, version: next.version, at: atNow, by: 'user', action: 'edit', changes,
      })
      if (!rev.ok) return rev.error
      return { ok: true, thesis: thesisView(next, thesisChecks(opened, id), atNow), version: next.version, revision: rev.revision }
    }))
  }

  async function confirmDraft(id, input, actor) {
    const denied = routeOnly(actor)
    if (denied) return denied
    return guarded(async (opened) => serialize(async () => {
      const thesis = opened.table('theses').get(id)
      if (thesis === undefined) return fail('not_found', '找不到这条投资逻辑')
      if (thesis.confirmed !== null) return fail('forbidden', '这条投资逻辑已经确认过了')
      if (thesis.lifecycle === 'archived') return fail('thesis_archived', '已归档的投资逻辑不可确认')
      const base = input?.base_version
      if (!Number.isInteger(base)) return fieldInvalid('base_version', '缺少 base_version')
      if (base !== thesis.version) return fail('version_conflict', '投资逻辑已有新版本', { current_version: thesis.version })
      const revCap = revisionCapacityFail(opened)
      if (revCap) return revCap
      const atNow = nowMs()
      const nextVersion = thesis.version + 1
      const next = parseRecord('thesis', {
        ...thesis,
        confirmed: { version: nextVersion, at: atNow },
        version: nextVersion,
        updated_at: atNow,
      })
      await opened.table('theses').put(id, next)
      const rev = await writeRevision(opened, {
        target: { type: 'thesis', id }, version: nextVersion, at: atNow, by: 'user', action: 'confirm_draft',
        changes: [{ path: 'confirmed', label: '确认草案', before: null, after: next.confirmed }],
      })
      if (!rev.ok) return rev.error
      return { ok: true, thesis: thesisView(next, thesisChecks(opened, id), atNow), version: next.version, revision: rev.revision }
    }))
  }

  async function deleteThesisCascade(opened, thesis) {
    const checks = thesisChecks(opened, thesis.id)
    const checkIds = new Set(checks.map((check) => check.id))
    const evidence = thesisEvidence(opened, thesis.id)
    const decisions = thesisDecisions(opened, thesis.id)
    const proposals = thesisProposals(opened, thesis.id)
    const revisions = rowsOf(opened, 'revisions').filter((entry) => entry.target.type === 'thesis' && entry.target.id === thesis.id)
    for (const entry of checks) await opened.table('checks').delete(entry.id)
    for (const entry of evidence) await opened.table('evidence').delete(entry.id)
    for (const entry of decisions) await opened.table('decisions').delete(entry.id)
    for (const entry of proposals) await opened.table('proposals').delete(entry.id)
    for (const entry of revisions) await opened.table('revisions').delete(entry.id)
    await opened.table('theses').delete(thesis.id)
    void checkIds
    return {
      checks: checks.length, evidence: evidence.length, decisions: decisions.length,
      proposals: proposals.length, revisions: revisions.length,
    }
  }

  async function rejectDraft(id, actor) {
    const denied = routeOnly(actor)
    if (denied) return denied
    return guarded(async (opened) => serialize(async () => {
      const thesis = opened.table('theses').get(id)
      if (thesis === undefined) return fail('not_found', '找不到这条投资逻辑')
      if (thesis.confirmed !== null) return fail('forbidden', '只有未确认的 AI 草案才能弃用')
      const deleted = await deleteThesisCascade(opened, thesis)
      return { ok: true, deleted }
    }))
  }

  async function setStatus(id, input, actor) {
    const denied = routeOnly(actor)
    if (denied) return denied
    if (input === null || typeof input !== 'object' || Array.isArray(input)) return fieldInvalid('value', '请求体格式不正确')
    return guarded(async (opened) => serialize(async () => {
      const thesis = opened.table('theses').get(id)
      if (thesis === undefined) return fail('not_found', '找不到这条投资逻辑')
      if (thesis.confirmed === null) return fail('forbidden', 'AI 草案不可直接改状态')
      if (thesis.lifecycle === 'archived') return fail('thesis_archived', '已归档的投资逻辑不可改状态')
      if (typeof input.value !== 'string' || !STATUS_VALUES.includes(input.value)) return fieldInvalid('value', '状态选项不正确')
      const rationale = cleanText(input.rationale ?? '')
      if (rationale.length > 500) return fieldInvalid('rationale', '状态说明最多 500 字')
      const checks = thesisChecks(opened, id)
      const gate = userFreshnessGate(thesis, checks, input.value, nowMs())
      if (!gate.ok) return gate
      if (input.value === thesis.status.value && rationale === thesis.status.rationale && input.evidence_ids === undefined) {
        return fail('no_change', '没有变化')
      }
      let evidenceIds = []
      if (input.evidence_ids !== undefined) {
        const evidence = validateEvidenceIds(opened, input.evidence_ids, id, false)
        if (!evidence.ok) return evidence
        evidenceIds = evidence.value
      }
      let triggerIds = []
      if (input.trigger_ids !== undefined) {
        if (!Array.isArray(input.trigger_ids) || input.trigger_ids.some((entry) => typeof entry !== 'string')) {
          return fieldInvalid('trigger_ids', 'trigger_ids 需要是字符串数组')
        }
        triggerIds = [...new Set(input.trigger_ids)]
      }
      const revCap = revisionCapacityFail(opened)
      if (revCap) return revCap
      const atNow = nowMs()
      const next = parseRecord('thesis', {
        ...thesis,
        status: {
          value: input.value, rationale,
          evidence_ids: evidenceIds, trigger_ids: triggerIds,
          decided_at: atNow, decided_by: 'user',
        },
        version: thesis.version + 1,
        updated_at: atNow,
      })
      await opened.table('theses').put(id, next)
      const changes = []
      if (thesis.status.value !== next.status.value) {
        changes.push({ path: 'status.value', label: '状态', before: thesis.status.value, after: next.status.value })
      }
      if (thesis.status.rationale !== rationale) {
        changes.push({ path: 'status.rationale', label: '状态说明', before: thesis.status.rationale, after: rationale })
      }
      if (changes.length === 0) changes.push({ path: 'status', label: '状态', before: thesis.status.value, after: next.status.value })
      const rev = await writeRevision(opened, {
        target: { type: 'thesis', id }, version: next.version, at: atNow, by: 'user', action: 'status', changes,
        ...(rationale ? { note: rationale } : {}),
      })
      if (!rev.ok) return rev.error
      return { ok: true, thesis: thesisView(next, checks, atNow), version: next.version, revision: rev.revision }
    }))
  }

  async function setLifecycle(id, input, actor) {
    const denied = routeOnly(actor)
    if (denied) return denied
    if (input === null || typeof input !== 'object' || Array.isArray(input)) return fieldInvalid('lifecycle', '请求体格式不正确')
    return guarded(async (opened) => serialize(async () => {
      const thesis = opened.table('theses').get(id)
      if (thesis === undefined) return fail('not_found', '找不到这条投资逻辑')
      if (input.lifecycle !== 'active' && input.lifecycle !== 'archived') return fieldInvalid('lifecycle', '生命周期选项不正确')
      if (input.lifecycle === 'archived') {
        if (thesis.confirmed === null) return fail('forbidden', 'AI 草案不可归档')
        if (thesis.lifecycle === 'archived') return fail('no_change', '已经归档了')
        if (typeof input.archived_reason !== 'string' || !ARCHIVE_REASONS.includes(input.archived_reason)) {
          return fieldInvalid('archived_reason', '归档需要原因')
        }
        const revCap = revisionCapacityFail(opened)
        if (revCap) return revCap
        const atNow = nowMs()
        const next = parseRecord('thesis', {
          ...thesis,
          lifecycle: 'archived',
          archived_reason: input.archived_reason,
          archived_at: atNow,
          version: thesis.version + 1,
          updated_at: atNow,
        })
        await opened.table('theses').put(id, next)
        const rev = await writeRevision(opened, {
          target: { type: 'thesis', id }, version: next.version, at: atNow, by: 'user', action: 'archive',
          changes: [
            { path: 'lifecycle', label: '生命周期', before: 'active', after: 'archived' },
            { path: 'archived_reason', label: '归档原因', before: null, after: input.archived_reason },
          ],
        })
        if (!rev.ok) return rev.error
        return { ok: true, thesis: thesisView(next, thesisChecks(opened, id), atNow), version: next.version, revision: rev.revision }
      }
      if (thesis.lifecycle === 'active') return fail('no_change', '已经在跟踪中')
      const revCap = revisionCapacityFail(opened)
      if (revCap) return revCap
      const atNow = nowMs()
      const restored = { ...thesis, lifecycle: 'active', version: thesis.version + 1, updated_at: atNow }
      delete restored.archived_reason
      delete restored.archived_at
      const next = parseRecord('thesis', restored)
      await opened.table('theses').put(id, next)
      const rev = await writeRevision(opened, {
        target: { type: 'thesis', id }, version: next.version, at: atNow, by: 'user', action: 'restore',
        changes: [{ path: 'lifecycle', label: '生命周期', before: 'archived', after: 'active' }],
      })
      if (!rev.ok) return rev.error
      return { ok: true, thesis: thesisView(next, thesisChecks(opened, id), atNow), version: next.version, revision: rev.revision }
    }))
  }

  async function addToWatchlist(id, actor) {
    const denied = routeOnly(actor)
    if (denied) return denied
    return guarded(async (opened) => serialize(async () => {
      const thesis = opened.table('theses').get(id)
      if (thesis === undefined) return fail('not_found', '找不到这条投资逻辑')
      if (thesis.confirmed === null) return fail('forbidden', '草案确认后才能加入自选股')
      if (thesis.lifecycle === 'archived') return fail('thesis_archived', '已归档的投资逻辑不能加入自选股')
      if (thesis.subject.kind !== 'instrument' || typeof thesis.subject.thscode !== 'string' || normalizeThscode(thesis.subject.thscode) === undefined) {
        return fieldInvalid('subject', '只有带规范代码的证券标的才能加入自选股')
      }
      // Check local prerequisites before mutating the external watchlist: there is no rollback
      // once the external add succeeds, so a revision-capacity failure must be caught first.
      const atNow = nowMs()
      const revCap = revisionCapacityFail(opened)
      if (revCap) return revCap
      let service
      try {
        const resolver = getWatchlist ?? (watchlist !== undefined ? () => watchlist : undefined)
        service = typeof resolver === 'function' ? resolver() : undefined
      } catch {
        service = undefined
      }
      if (service === undefined || typeof service.add !== 'function') {
        return fail('watchlist_unavailable', '自选股服务没有挂载（capital-watchlist 那行没起来）')
      }
      let result
      try {
        result = await service.add({ thscode: thesis.subject.thscode })
      } catch (error) {
        return fail('watchlist_unavailable', `自选股写入失败：${error?.message ?? String(error)}`)
      }
      if (result?.ok !== true) {
        return {
          ok: false,
          code: typeof result?.code === 'string' ? result.code : 'watchlist_unavailable',
          message: typeof result?.message === 'string' ? result.message : '加入自选股失败',
          ...(typeof result?.limit === 'number' ? { limit: result.limit } : {}),
          ...(Array.isArray(result?.candidates) ? { candidates: result.candidates } : {}),
        }
      }
      const next = parseRecord('thesis', {
        ...thesis,
        anchors: { ...thesis.anchors, watchlist_code: thesis.subject.thscode },
        version: thesis.version + 1,
        updated_at: atNow,
      })
      await opened.table('theses').put(id, next)
      const rev = await writeRevision(opened, {
        target: { type: 'thesis', id }, version: next.version, at: atNow, by: 'user', action: 'edit',
        changes: [{ path: 'anchors.watchlist_code', label: '加入自选', before: thesis.anchors.watchlist_code ?? null, after: thesis.subject.thscode }],
      })
      if (!rev.ok) return rev.error
      return {
        ok: true, thesis: thesisView(next, thesisChecks(opened, id), atNow), version: next.version,
        watchlist: { available: true, anchored: true, in_watchlist: true, held: result.item?.holding !== undefined },
        ...(result.item?.holding !== undefined ? { weight_pct: result.item.holding?.weight_pct ?? null } : {}),
        revision: rev.revision,
      }
    }))
  }

  async function forgetPreview(thesisId, actor) {
    const denied = routeOnly(actor)
    if (denied) return denied
    return guarded(async (opened) => {
      const thesis = opened.table('theses').get(thesisId)
      if (thesis === undefined) return fail('not_found', '找不到这条投资逻辑')
      return { ok: true, thesis_id: thesisId, ...cascadeCounts(opened, thesisId) }
    })
  }

  async function forgetThesis(id, actor) {
    const denied = routeOnly(actor)
    if (denied) return denied
    return guarded(async (opened) => serialize(async () => {
      const thesis = opened.table('theses').get(id)
      if (thesis === undefined) return fail('not_found', '找不到这条投资逻辑')
      const deleted = await deleteThesisCascade(opened, thesis)
      return { ok: true, deleted }
    }))
  }

  // ── checks ────────────────────────────────────────────────────────────────

  async function addCheck(thesisId, checkInput, actor) {
    const denied = routeOnly(actor)
    if (denied) return denied
    return guarded(async (opened) => serialize(async () => {
      const thesis = opened.table('theses').get(thesisId)
      if (thesis === undefined) return fail('not_found', '找不到这条投资逻辑')
      if (thesis.lifecycle === 'archived') return fail('thesis_archived', '已归档的投资逻辑不可加验证指标')
      const raw = checkInput && typeof checkInput === 'object' && !Array.isArray(checkInput) && Object.hasOwn(checkInput, 'check')
        ? checkInput.check
        : checkInput
      const normalized = normalizeCheckSpec(raw)
      if (!normalized.ok) return normalized
      const checks = thesisChecks(opened, thesisId)
      if (activeChecksOf(checks).length >= MAX_ACTIVE_CHECKS_PER_THESIS) {
        return fieldInvalid('check', `每条逻辑最多 ${MAX_ACTIVE_CHECKS_PER_THESIS} 个验证指标`)
      }
      if (opened.table('checks').size >= MAX_CHECKS) return fail('memory_full', '验证指标总数已达上限')
      const revCap = revisionCapacityFail(opened)
      if (revCap) return revCap
      const atNow = nowMs()
      const id = newId('ck', atNow)
      const check = parseRecord('check', {
        id, thesis_id: thesisId, ...normalized.value, last_observation: null, version: 1, created_at: atNow, updated_at: atNow,
      })
      await opened.table('checks').put(id, check)
      const nextThesis = parseRecord('thesis', { ...thesis, version: thesis.version + 1, updated_at: atNow })
      await opened.table('theses').put(thesisId, nextThesis)
      const rev = await writeRevision(opened, {
        target: { type: 'thesis', id: thesisId }, version: nextThesis.version, at: atNow, by: 'user', action: 'add_check',
        changes: [{ path: 'checks', label: '验证指标', before: null, after: check }],
      })
      if (!rev.ok) return rev.error
      return {
        ok: true, check: checkView(check, atNow), check_id: id,
        version: nextThesis.version, thesis_version: nextThesis.version, revision: rev.revision,
      }
    }))
  }

  async function updateCheck(checkId, input, actor) {
    const denied = routeOnly(actor)
    if (denied) return denied
    if (input === null || typeof input !== 'object' || Array.isArray(input)) return fieldInvalid('patch', '请求体格式不正确')
    return guarded(async (opened) => serialize(async () => {
      const check = opened.table('checks').get(checkId)
      if (check === undefined) return fail('not_found', '找不到这条验证指标')
      const thesis = opened.table('theses').get(check.thesis_id)
      if (thesis === undefined) return fail('not_found', '找不到这条投资逻辑')
      if (thesis.lifecycle === 'archived') return fail('thesis_archived', '已归档的投资逻辑不可修改验证指标')
      if (check.retired_at !== undefined) return fieldInvalid('target_id', '停用的验证指标不可修改')
      if (!Number.isInteger(input.base_version)) return fieldInvalid('base_version', '缺少 base_version')
      if (input.base_version !== thesis.version) return fail('version_conflict', '投资逻辑已有新版本', { current_version: thesis.version })
      const patch = input.patch
      if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) return fieldInvalid('patch', 'patch 格式不正确')
      const allowed = new Set(['statement', 'kpi', 'threshold', 'check_mode', 'cadence_days', 'due_date'])
      for (const key of Object.keys(patch)) {
        if (patch[key] !== undefined && !allowed.has(key)) return fieldInvalid(`patch.${key}`, '验证指标不接受该字段')
      }
      const currentSpec = {
        statement: check.statement, kpi: check.kpi, threshold: check.threshold,
        check_mode: check.check_mode, cadence_days: check.cadence_days,
        ...(check.due_date !== undefined ? { due_date: check.due_date } : {}),
      }
      const merged = { ...currentSpec }
      for (const key of allowed) if (Object.hasOwn(patch, key) && patch[key] !== undefined) merged[key] = patch[key]
      const normalized = normalizeCheckSpec(merged)
      if (!normalized.ok) return normalized
      if (sameJson(normalized.value, currentSpec)) return fail('no_change', '没有变化')
      const revCap = revisionCapacityFail(opened)
      if (revCap) return revCap
      const atNow = nowMs()
      const nextCheckRaw = {
        ...check,
        statement: normalized.value.statement,
        kpi: normalized.value.kpi,
        threshold: normalized.value.threshold,
        check_mode: normalized.value.check_mode,
        cadence_days: normalized.value.cadence_days,
        version: check.version + 1,
        updated_at: atNow,
      }
      if (normalized.value.due_date !== undefined) nextCheckRaw.due_date = normalized.value.due_date
      else delete nextCheckRaw.due_date
      const nextCheck = parseRecord('check', nextCheckRaw)
      await opened.table('checks').put(checkId, nextCheck)
      const nextThesis = parseRecord('thesis', { ...thesis, version: thesis.version + 1, updated_at: atNow })
      await opened.table('theses').put(thesis.id, nextThesis)
      const labels = {
        statement: '指标说明', kpi: '指标定义', threshold: '阈值', check_mode: '核验方式',
        cadence_days: '复核周期', due_date: '到期日',
      }
      const changes = []
      for (const key of allowed) {
        if (!sameJson(currentSpec[key] ?? null, normalized.value[key] ?? null)) {
          changes.push({ path: `checks.${key}`, label: labels[key], before: currentSpec[key] ?? null, after: normalized.value[key] ?? null })
        }
      }
      const rev = await writeRevision(opened, {
        target: { type: 'thesis', id: thesis.id }, version: nextThesis.version, at: atNow, by: 'user', action: 'update_check', changes,
      })
      if (!rev.ok) return rev.error
      return {
        ok: true, check: checkView(nextCheck, atNow), check_id: checkId,
        version: nextThesis.version, thesis_version: nextThesis.version, revision: rev.revision,
      }
    }))
  }

  async function retireCheck(checkId, actor) {
    const denied = routeOnly(actor)
    if (denied) return denied
    return guarded(async (opened) => serialize(async () => {
      const check = opened.table('checks').get(checkId)
      if (check === undefined) return fail('not_found', '找不到这条验证指标')
      const thesis = opened.table('theses').get(check.thesis_id)
      if (thesis === undefined) return fail('not_found', '找不到这条投资逻辑')
      if (thesis.lifecycle === 'archived') return fail('thesis_archived', '已归档的投资逻辑不可修改验证指标')
      if (check.retired_at !== undefined) return fail('no_change', '这条验证指标已停用')
      const revCap = revisionCapacityFail(opened)
      if (revCap) return revCap
      const atNow = nowMs()
      const nextCheck = parseRecord('check', { ...check, retired_at: atNow, version: check.version + 1, updated_at: atNow })
      await opened.table('checks').put(checkId, nextCheck)
      const nextThesis = parseRecord('thesis', { ...thesis, version: thesis.version + 1, updated_at: atNow })
      await opened.table('theses').put(thesis.id, nextThesis)
      const rev = await writeRevision(opened, {
        target: { type: 'thesis', id: thesis.id }, version: nextThesis.version, at: atNow, by: 'user', action: 'retire_check',
        changes: [{ path: 'retired_at', label: '停用验证指标', before: null, after: atNow }],
      })
      if (!rev.ok) return rev.error
      return {
        ok: true, check: checkView(nextCheck, atNow), check_id: checkId,
        version: nextThesis.version, thesis_version: nextThesis.version, revision: rev.revision,
      }
    }))
  }

  // ── decisions / user evidence ─────────────────────────────────────────────

  function decisionView(decision) {
    return { ...decision }
  }

  async function addDecision(input, actor) {
    const denied = routeOnly(actor)
    if (denied) return denied
    if (input === null || typeof input !== 'object' || Array.isArray(input)) return fieldInvalid('body', '请求体格式不正确')
    return guarded(async (opened) => serialize(async () => {
      const thesis = opened.table('theses').get(input.thesis_id)
      if (thesis === undefined) return fail('not_found', '找不到这条投资逻辑')
      if (thesis.lifecycle === 'archived') return fail('thesis_archived', '已归档的投资逻辑不可新增决策')
      const kind = validateDecisionKind(input.kind)
      if (kind === undefined) return fieldInvalid('kind', '决策类型不正确')
      const body = cleanMultiline(input.body ?? '')
      if (body.length === 0) return fieldInvalid('body', '决策正文不能为空')
      if (body.length > 2000) return fieldInvalid('body', '决策正文最多 2000 字')
      const title = cleanText(input.title ?? '')
      if (title.length > 60) return fieldInvalid('title', '标题最多 60 字')
      const decisions = thesisDecisions(opened, thesis.id)
      if (decisions.length >= MAX_DECISIONS_PER_THESIS || opened.table('decisions').size >= MAX_DECISIONS) {
        return fail('memory_full', '决策记录已达上限')
      }
      const revCap = revisionCapacityFail(opened)
      if (revCap) return revCap
      const atNow = nowMs()
      const id = newId('dc', atNow)
      const decision = parseRecord('decision', {
        id, thesis_id: thesis.id, kind, ...(title.length > 0 ? { title } : {}), body,
        created_at: atNow, created_by: 'user', source_refs: {},
      })
      await opened.table('decisions').put(id, decision)
      const nextThesis = parseRecord('thesis', { ...thesis, version: thesis.version + 1, updated_at: atNow })
      await opened.table('theses').put(thesis.id, nextThesis)
      const rev = await writeRevision(opened, {
        target: { type: 'thesis', id: thesis.id }, version: nextThesis.version, at: atNow, by: 'user', action: 'decide',
        changes: [{ path: 'decisions', label: kind === 'review' ? '复盘' : '决策', before: null, after: { kind, ...(title ? { title } : {}), body } }],
      })
      if (!rev.ok) return rev.error
      return {
        ok: true, decision: decisionView(decision), decision_id: id,
        version: nextThesis.version, thesis_version: nextThesis.version, revision: rev.revision,
      }
    }))
  }

  async function editDecision(id, input, actor) {
    const denied = routeOnly(actor)
    if (denied) return denied
    if (input === null || typeof input !== 'object' || Array.isArray(input)) return fieldInvalid('body', '请求体格式不正确')
    return guarded(async (opened) => serialize(async () => {
      const decision = opened.table('decisions').get(id)
      if (decision === undefined) return fail('not_found', '找不到这条决策')
      const thesis = opened.table('theses').get(decision.thesis_id)
      if (thesis === undefined) return fail('not_found', '找不到这条投资逻辑')
      if (thesis.lifecycle === 'archived') return fail('thesis_archived', '已归档的投资逻辑不可编辑决策')
      const nextBody = input.body === undefined ? decision.body : cleanMultiline(input.body ?? '')
      if (nextBody.length === 0) return fieldInvalid('body', '决策正文不能为空')
      if (nextBody.length > 2000) return fieldInvalid('body', '决策正文最多 2000 字')
      let nextTitle = decision.title
      if (input.title !== undefined) {
        const title = cleanText(input.title ?? '')
        if (title.length > 60) return fieldInvalid('title', '标题最多 60 字')
        nextTitle = title.length > 0 ? title : undefined
      }
      if (nextBody === decision.body && nextTitle === decision.title) return fail('no_change', '没有变化')
      const revCap = revisionCapacityFail(opened)
      if (revCap) return revCap
      const atNow = nowMs()
      const next = { ...decision, body: nextBody, ...(nextTitle !== undefined ? { title: nextTitle } : {}) }
      if (nextTitle === undefined) delete next.title
      const nextDecision = parseRecord('decision', next)
      await opened.table('decisions').put(id, nextDecision)
      const nextThesis = parseRecord('thesis', { ...thesis, version: thesis.version + 1, updated_at: atNow })
      await opened.table('theses').put(thesis.id, nextThesis)
      const changes = []
      if (decision.body !== nextDecision.body) changes.push({ path: 'decision.body', label: '正文', before: decision.body, after: nextDecision.body })
      if ((decision.title ?? null) !== (nextDecision.title ?? null)) changes.push({ path: 'decision.title', label: '标题', before: decision.title ?? null, after: nextDecision.title ?? null })
      const rev = await writeRevision(opened, {
        target: { type: 'thesis', id: thesis.id }, version: nextThesis.version, at: atNow, by: 'user', action: 'decide', changes,
      })
      if (!rev.ok) return rev.error
      return {
        ok: true, decision: decisionView(nextDecision), decision_id: id,
        version: nextThesis.version, thesis_version: nextThesis.version, revision: rev.revision,
      }
    }))
  }

  function userSourceFromInput(input) {
    if (input?.source !== undefined && input.source !== null) return input.source
    const url = typeof input?.url === 'string' ? input.url.trim() : ''
    if (url.length > 0) {
      if (!/^https?:\/\//iu.test(url)) return { invalid: fieldInvalid('url', '原文链接需要是 http(s) 地址') }
      return { type: 'web', locator: url }
    }
    return { type: 'user', locator: 'user-reported' }
  }

  async function addUserEvidence(input, actor) {
    const denied = routeOnly(actor)
    if (denied) return denied
    if (input === null || typeof input !== 'object' || Array.isArray(input)) return fieldInvalid('claim', '请求体格式不正确')
    return guarded(async (opened) => serialize(async () => {
      const thesis = opened.table('theses').get(input.thesis_id)
      if (thesis === undefined) return fail('not_found', '找不到这条投资逻辑')
      if (thesis.lifecycle === 'archived') return fail('thesis_archived', '已归档的投资逻辑不再接受新观察')
      const claim = cleanMultiline(input.claim ?? '')
      if (claim.length === 0) return fieldInvalid('claim', '内容不能为空')
      if (claim.length > 500) return fieldInvalid('claim', '内容最多 500 字')
      const stance = validateStance(input.stance, 'neutral')
      if (stance === undefined) return fieldInvalid('stance', '作用方向不正确')
      const atNow = nowMs()
      const asOf = parseAsOf(input.as_of, atNow)
      if (asOf === undefined) return fieldInvalid('as_of', '日期格式不正确')
      if (asOf > atNow + FUTURE_TOLERANCE_MS) return fieldInvalid('as_of', '来源时间不能晚于当前时间 5 分钟以上')
      const rawSource = userSourceFromInput(input)
      if (rawSource?.invalid) return rawSource.invalid
      const sourceCheck = validateSource(rawSource, { requireLocator: true })
      if (!sourceCheck.ok) return sourceCheck
      const item = {
        claim_type: 'observed_fact', kind: 'fact', stance, claim,
        as_of: asOf, source: sourceCheck.value,
        recorded_by: 'user',
      }
      const result = await appendObservationItemsLocked(opened, thesis, [item], { channel: 'route', session_id: '' }, atNow, undefined)
      if (!result.ok) return result
      const first = result.results[0]
      return {
        ok: true, evidence_id: first.evidence_id, deduped: first.deduped,
        evidence: opened.table('evidence').get(first.evidence_id),
      }
    }))
  }

  async function correctEvidence(evidenceId, input, actor) {
    const denied = routeOnly(actor)
    if (denied) return denied
    if (input === null || typeof input !== 'object' || Array.isArray(input)) return fieldInvalid('claim', '请求体格式不正确')
    return guarded(async (opened) => serialize(async () => {
      const original = opened.table('evidence').get(evidenceId)
      if (original === undefined) return fail('not_found', '找不到这条证据')
      const thesis = opened.table('theses').get(original.thesis_id)
      if (thesis === undefined) return fail('not_found', '找不到这条投资逻辑')
      if (thesis.lifecycle === 'archived') return fail('thesis_archived', '已归档的投资逻辑不再接受新观察')
      if (original.corrected_by !== undefined) return fieldInvalid('claim', '这条证据已经更正过了')
      const claim = cleanMultiline(input.claim ?? '')
      if (claim.length === 0) return fieldInvalid('claim', '更正内容不能为空')
      if (claim.length > 500) return fieldInvalid('claim', '更正内容最多 500 字')
      const atNow = nowMs()
      const asOf = parseAsOf(input.as_of, atNow)
      if (asOf === undefined) return fieldInvalid('as_of', '日期格式不正确')
      if (asOf > atNow + FUTURE_TOLERANCE_MS) return fieldInvalid('as_of', '来源时间不能晚于当前时间 5 分钟以上')
      const sourceInput = userSourceFromInput(input)
      if (sourceInput?.invalid) return sourceInput.invalid
      const sourceCheck = validateSource(sourceInput, { requireLocator: true })
      if (!sourceCheck.ok) return sourceCheck
      const count = thesisEvidence(opened, thesis.id).length
      if (count >= MAX_EVIDENCE_PER_THESIS || opened.table('evidence').size >= MAX_EVIDENCE) {
        return fail('evidence_limit', '跟踪记录已达上限')
      }
      const revCap = revisionCapacityFail(opened)
      if (revCap) return revCap
      const claimType = original.claim_type
      const dedup_key = dedupKeyFor({
        thesis_id: thesis.id, kind: 'correction', check_id: original.check_id ?? '',
        source_locator: sourceCheck.value.locator, as_of: asOf, claim,
      })
      const existing = rowsOf(opened, 'evidence').find((entry) => entry.thesis_id === thesis.id && entry.dedup_key === dedup_key)
      if (existing !== undefined) {
        return { ok: true, evidence_id: existing.id, deduped: true, evidence: existing }
      }
      const id = newId('ev', atNow)
      const record = parseRecord('evidence', {
        id, thesis_id: thesis.id,
        ...(original.check_id !== undefined ? { check_id: original.check_id } : {}),
        claim_type: claimType, kind: 'correction', stance: validateStance(input.stance, original.stance),
        claim, as_of: Math.trunc(asOf), recorded_at: atNow, recorded_by: 'user',
        source: sourceCheck.value, verification: 'source_backed', dedup_key,
      })
      await opened.table('evidence').put(id, record)
      const nextOriginal = parseRecord('evidence', {
        ...original, verification: 'corrected', corrected_by: id,
      })
      await opened.table('evidence').put(evidenceId, nextOriginal)
      const nextThesis = parseRecord('thesis', { ...thesis, version: thesis.version + 1, updated_at: atNow })
      await opened.table('theses').put(thesis.id, nextThesis)
      const rev = await writeRevision(opened, {
        target: { type: 'thesis', id: thesis.id }, version: nextThesis.version, at: atNow, by: 'user', action: 'correct',
        changes: [{ path: 'evidence.correction', label: '更正', before: original.claim, after: claim }],
      })
      if (!rev.ok) return rev.error
      return { ok: true, evidence_id: id, deduped: false, evidence: record, corrected_evidence_id: evidenceId, revision: rev.revision }
    }))
  }

  // ── proposal resolution ───────────────────────────────────────────────────

  async function resolveProposal(id, input, actor) {
    const denied = routeOnly(actor)
    if (denied) return denied
    if (input === null || typeof input !== 'object' || Array.isArray(input)) return fieldInvalid('decision', '请求体格式不正确')
    const decision = input.decision
    if (!['accepted', 'edited', 'rejected'].includes(decision)) return fieldInvalid('decision', '决定选项不正确')
    const noteRaw = input.note === undefined || input.note === null ? '' : cleanText(input.note)
    if (noteRaw.length > 500) return fieldInvalid('note', '备注最多 500 字')
    return guarded(async (opened) => {
      const result = await serialize(async () => {
        const proposal = opened.table('proposals').get(id)
        if (proposal === undefined) return fail('not_found', '找不到这条建议')
        if (proposal.status !== 'pending') return fail('no_change', '这条建议已经处理过了')
        const atNow = nowMs()
        if (decision === 'rejected') {
          const revCap = revisionCapacityFail(opened)
          if (revCap) return revCap
          const isPolicy = proposal.scope === 'policy'
          let targetType = 'thesis'
          let targetId = proposal.target.id
          let version = 1
          if (isPolicy) {
            const policy = await loadPolicyLocked(opened)
            targetType = 'policy'; targetId = 'self'; version = policy.version
          } else {
            const thesis = opened.table('theses').get(proposal.target.type === 'thesis' ? proposal.target.id
              : proposal.target.type === 'check' ? opened.table('checks').get(proposal.target.id)?.thesis_id
                : opened.table('decisions').get(proposal.target.id)?.thesis_id)
            if (thesis === undefined) return fail('not_found', '找不到这条投资逻辑')
            targetId = thesis.id; version = thesis.version
          }
          const rev = await writeRevision(opened, {
            target: { type: targetType, id: targetId }, version, at: atNow, by: 'user', action: 'reject_proposal',
            changes: [{ path: `proposal.${proposal.id}`, label: proposalTargetTitle(opened, proposal), before: 'pending', after: 'rejected' }],
            ...(noteRaw.length > 0 ? { note: noteRaw } : {}),
            proposal_id: proposal.id, ...(proposal.session_id ? { session_id: proposal.session_id } : {}),
          })
          if (!rev.ok) return rev.error
          const next = parseRecord('proposal', {
            ...proposal, status: 'rejected', decided_at: atNow, decided_by: 'user',
            ...(noteRaw.length > 0 ? { decision_note: noteRaw } : {}),
            applied_revision_id: rev.revision.id,
          })
          await opened.table('proposals').put(id, next)
          return { ok: true, proposal: await decorateProposal(opened, next, atNow), revision: rev.revision }
        }

        if (proposal.scope === 'policy') {
          const clause = proposal.target.clause ?? proposal.payload?.clause
          if (typeof clause !== 'string' || !CLAUSE_BY_ID.has(clause)) return fieldInvalid('target', '建议指向的条款不存在')
          const policy = await loadPolicyLocked(opened)
          const current = policy[clause]
          const currentHash = clauseHash(current)
          if (proposal.base_clause_hash !== currentHash) {
            return fail('clause_changed', '条款已变化，这条建议已失效', {
              current_value: current, current_clause_hash: currentHash,
            })
          }
          let nextValue
          if (decision === 'accepted') {
            const applied = applyClauseOp(clause, current, proposal.payload.op, proposal.payload.value, proposal.payload.item_id, itemIdGen)
            if (!applied.ok) return applied
            nextValue = applied.value
          } else {
            const edits = input.edits
            if (edits === undefined) return fieldInvalid('edits', '修改后接受需要编辑内容')
            const candidate = edits !== null && typeof edits === 'object' && !Array.isArray(edits)
              && Object.hasOwn(edits, 'value') && Object.keys(edits).length === 1 ? edits.value : edits
            const normalized = normalizeClauseValue(clause, candidate, itemIdGen)
            if (!normalized.ok) return normalized
            nextValue = normalized.value
          }
          if (sameJson(nextValue, current)) return fail('no_change', '没有变化')
          const revCap = revisionCapacityFail(opened)
          if (revCap) return revCap
          const nextPolicy = parseRecord('policy', {
            ...policy, [clause]: nextValue, version: policy.version + 1, updated_at: atNow,
          })
          await opened.table('policy').put('self', nextPolicy)
          const rev = await writeRevision(opened, {
            target: { type: 'policy', id: 'self' }, version: nextPolicy.version, at: atNow, by: 'user',
            action: decision === 'edited' ? 'edit_proposal' : 'accept_proposal',
            changes: [{ path: `policy.${clause}`, label: CLAUSE_BY_ID.get(clause).label, before: current, after: nextValue }],
            ...(noteRaw.length > 0 ? { note: noteRaw } : {}),
            proposal_id: proposal.id, ...(proposal.session_id ? { session_id: proposal.session_id } : {}),
          })
          if (!rev.ok) return rev.error
          const nextProposal = parseRecord('proposal', {
            ...proposal, status: decision === 'edited' ? 'edited' : 'accepted', decided_at: atNow, decided_by: 'user',
            ...(noteRaw.length > 0 ? { decision_note: noteRaw } : {}),
            applied_revision_id: rev.revision.id,
          })
          await opened.table('proposals').put(id, nextProposal)
          return {
            ok: true,
            proposal: await decorateProposal(opened, nextProposal, atNow),
            policy: nextPolicy, clause_hash: clauseHash(nextValue), clause_hashes: clauseHashesOf(nextPolicy),
            revision: rev.revision,
          }
        }

        // thesis-scope proposal
        const targetCheck = proposal.target.type === 'check' ? opened.table('checks').get(proposal.target.id) : undefined
        const targetDecision = proposal.target.type === 'decision' ? opened.table('decisions').get(proposal.target.id) : undefined
        const thesisIdForTarget = proposal.target.type === 'thesis' ? proposal.target.id
          : proposal.target.type === 'check' ? targetCheck?.thesis_id
            : targetDecision?.thesis_id
        const thesis = thesisIdForTarget === undefined ? undefined : opened.table('theses').get(thesisIdForTarget)
        if (thesis === undefined) return fail('not_found', '找不到这条投资逻辑')
        if (thesis.lifecycle === 'archived') return fail('thesis_archived', '已归档的投资逻辑不再接受提案')
        if (proposal.target.type === 'check' && targetCheck === undefined) return fail('not_found', '找不到这条验证指标')
        if (proposal.base_version !== thesis.version) {
          return fail('version_conflict', '投资逻辑已有新版本', { current_version: thesis.version })
        }
        const revCap = revisionCapacityFail(opened)
        if (revCap) return revCap
        let nextThesis = thesis
        let revisionChanges = []
        let revisionAction = decision === 'edited' ? 'edit_proposal' : 'accept_proposal'
        let extraReturn = {}
        const checksBefore = thesisChecks(opened, thesis.id)

        if (proposal.type === 'update_thesis') {
          let patch = proposal.payload.patch
          if (decision === 'edited') {
            const edits = input.edits
            if (edits === undefined || edits === null || typeof edits !== 'object' || Array.isArray(edits)) {
              return fieldInvalid('edits', '修改后接受需要编辑内容')
            }
            patch = edits.patch !== undefined ? edits.patch : edits
            if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) return fieldInvalid('patch', 'patch 格式不正确')
            const allowed = new Set(['one_liner', 'assumptions', 'catalysts', 'invalidation_triggers', 'next_review_date'])
            for (const key of Object.keys(patch)) {
              if (patch[key] !== undefined && !allowed.has(key)) return fieldInvalid(`patch.${key}`, '核心逻辑不接受该字段')
            }
          }
          const merged = { ...thesis.core, ...patch }
          const normalized = normalizeCore(merged, itemIdGen)
          if (!normalized.ok) return normalized
          if (sameJson(normalized.value, thesis.core)) return fail('no_change', '没有变化')
          const labels = { one_liner: '核心观点', assumptions: '核心假设', catalysts: '催化剂', invalidation_triggers: '证伪条件', next_review_date: '下次复核' }
          for (const key of Object.keys(labels)) {
            if (!sameJson(normalized.value[key], thesis.core[key])) {
              revisionChanges.push({ path: `core.${key}`, label: labels[key], before: thesis.core[key], after: normalized.value[key] })
            }
          }
          nextThesis = parseRecord('thesis', {
            ...thesis, core: normalized.value, version: thesis.version + 1, updated_at: atNow,
          })
          await opened.table('theses').put(thesis.id, nextThesis)
        } else if (proposal.type === 'set_status') {
          const payload = { ...proposal.payload }
          if (decision === 'edited') {
            const edits = input.edits
            if (edits === undefined || edits === null || typeof edits !== 'object' || Array.isArray(edits)) {
              return fieldInvalid('edits', '修改后接受需要编辑内容')
            }
            const allowed = new Set(['value', 'rationale', 'evidence_ids', 'trigger_ids'])
            for (const key of Object.keys(edits)) {
              if (edits[key] !== undefined && !allowed.has(key)) return fieldInvalid(`edits.${key}`, '状态建议不接受该字段')
            }
            if (edits.value !== undefined) {
              if (typeof edits.value !== 'string' || !STATUS_VALUES.includes(edits.value)) return fieldInvalid('value', '状态选项不正确')
              payload.value = edits.value
            }
            if (edits.rationale !== undefined) {
              const rationale = cleanText(edits.rationale ?? '')
              if (rationale.length > 500) return fieldInvalid('rationale', '状态说明最多 500 字')
              payload.rationale = rationale
            }
            if (edits.evidence_ids !== undefined) {
              if (!Array.isArray(edits.evidence_ids)) return fieldInvalid('evidence_ids', 'evidence_ids 需要是字符串数组')
              const allowedIds = new Set(proposal.evidence_ids ?? [])
              if (edits.evidence_ids.some((entry) => !allowedIds.has(entry))) {
                return fieldInvalid('evidence_ids', '只能勾选提案已引用的证据')
              }
              payload.evidence_ids = edits.evidence_ids
            }
            if (edits.trigger_ids !== undefined) {
              if (!Array.isArray(edits.trigger_ids) || edits.trigger_ids.some((entry) => typeof entry !== 'string')) {
                return fieldInvalid('trigger_ids', 'trigger_ids 需要是字符串数组')
              }
              payload.trigger_ids = edits.trigger_ids
            }
          }
          const evidenceRows = thesisEvidence(opened, thesis.id)
          const gate = aiStatusGate(thesis, checksBefore, evidenceRows, payload, atNow)
          if (!gate.ok) return gate
          const nextStatus = {
            value: payload.value, rationale: payload.rationale ?? '',
            evidence_ids: Array.isArray(payload.evidence_ids) ? payload.evidence_ids : [],
            trigger_ids: Array.isArray(payload.trigger_ids) ? payload.trigger_ids : [],
            decided_at: atNow, decided_by: 'user', proposal_id: proposal.id,
          }
          if (sameJson(
            { value: thesis.status.value, rationale: thesis.status.rationale, evidence_ids: thesis.status.evidence_ids, trigger_ids: thesis.status.trigger_ids },
            { value: nextStatus.value, rationale: nextStatus.rationale, evidence_ids: nextStatus.evidence_ids, trigger_ids: nextStatus.trigger_ids },
          )) return fail('no_change', '没有变化')
          if (thesis.status.value !== nextStatus.value) {
            revisionChanges.push({ path: 'status.value', label: '状态', before: thesis.status.value, after: nextStatus.value })
          }
          if (thesis.status.rationale !== nextStatus.rationale) {
            revisionChanges.push({ path: 'status.rationale', label: '状态说明', before: thesis.status.rationale, after: nextStatus.rationale })
          }
          if (revisionChanges.length === 0) revisionChanges.push({ path: 'status', label: '状态', before: thesis.status.value, after: nextStatus.value })
          nextThesis = parseRecord('thesis', {
            ...thesis, status: nextStatus, version: thesis.version + 1, updated_at: atNow,
          })
          await opened.table('theses').put(thesis.id, nextThesis)
        } else if (proposal.type === 'add_check') {
          let checkSpec = proposal.payload.check
          if (decision === 'edited') {
            const edits = input.edits
            if (edits === undefined || edits === null || typeof edits !== 'object' || Array.isArray(edits)) {
              return fieldInvalid('edits', '修改后接受需要编辑内容')
            }
            const patch = edits.check !== undefined ? edits.check : edits
            checkSpec = { ...checkSpec, ...patch }
          }
          const normalized = normalizeCheckSpec(checkSpec)
          if (!normalized.ok) return normalized
          if (activeChecksOf(checksBefore).length >= MAX_ACTIVE_CHECKS_PER_THESIS) {
            return fieldInvalid('check', `每条逻辑最多 ${MAX_ACTIVE_CHECKS_PER_THESIS} 个验证指标`)
          }
          if (opened.table('checks').size >= MAX_CHECKS) return fail('memory_full', '验证指标总数已达上限')
          const checkId = newId('ck', atNow)
          const check = parseRecord('check', {
            id: checkId, thesis_id: thesis.id, ...normalized.value, last_observation: null,
            version: 1, created_at: atNow, updated_at: atNow,
          })
          await opened.table('checks').put(checkId, check)
          revisionChanges.push({ path: 'checks', label: '验证指标', before: null, after: check })
          nextThesis = parseRecord('thesis', { ...thesis, version: thesis.version + 1, updated_at: atNow })
          await opened.table('theses').put(thesis.id, nextThesis)
          extraReturn.check_id = checkId
        } else if (proposal.type === 'update_check') {
          const check = targetCheck
          if (check.retired_at !== undefined) return fieldInvalid('target_id', '停用的验证指标不可修改')
          let patch = proposal.payload.patch
          if (decision === 'edited') {
            const edits = input.edits
            if (edits === undefined || edits === null || typeof edits !== 'object' || Array.isArray(edits)) {
              return fieldInvalid('edits', '修改后接受需要编辑内容')
            }
            if (edits.patch !== undefined) patch = { ...proposal.payload.patch, ...edits.patch }
            else patch = { ...proposal.payload.patch, ...edits }
          }
          const allowed = new Set(['statement', 'kpi', 'threshold', 'check_mode', 'cadence_days', 'due_date'])
          for (const key of Object.keys(patch ?? {})) {
            if (patch[key] !== undefined && !allowed.has(key)) return fieldInvalid(`patch.${key}`, '验证指标不接受该字段')
          }
          const currentSpec = {
            statement: check.statement, kpi: check.kpi, threshold: check.threshold,
            check_mode: check.check_mode, cadence_days: check.cadence_days,
            ...(check.due_date !== undefined ? { due_date: check.due_date } : {}),
          }
          const normalized = normalizeCheckSpec({ ...currentSpec, ...patch })
          if (!normalized.ok) return normalized
          if (sameJson(normalized.value, currentSpec)) return fail('no_change', '没有变化')
          const nextCheckRaw = {
            ...check,
            statement: normalized.value.statement, kpi: normalized.value.kpi, threshold: normalized.value.threshold,
            check_mode: normalized.value.check_mode, cadence_days: normalized.value.cadence_days,
            version: check.version + 1, updated_at: atNow,
          }
          if (normalized.value.due_date !== undefined) nextCheckRaw.due_date = normalized.value.due_date
          else delete nextCheckRaw.due_date
          const nextCheck = parseRecord('check', nextCheckRaw)
          await opened.table('checks').put(check.id, nextCheck)
          const labels = {
            statement: '指标说明', kpi: '指标定义', threshold: '阈值', check_mode: '核验方式',
            cadence_days: '复核周期', due_date: '到期日',
          }
          for (const key of Object.keys(labels)) {
            if (!sameJson(currentSpec[key] ?? null, normalized.value[key] ?? null)) {
              revisionChanges.push({ path: `checks.${key}`, label: labels[key], before: currentSpec[key] ?? null, after: normalized.value[key] ?? null })
            }
          }
          nextThesis = parseRecord('thesis', { ...thesis, version: thesis.version + 1, updated_at: atNow })
          await opened.table('theses').put(thesis.id, nextThesis)
          extraReturn.check_id = check.id
        } else if (proposal.type === 'retire_check') {
          if (decision === 'edited') return fieldInvalid('edits', '停用验证指标只能接受或拒绝')
          const check = targetCheck
          if (check.retired_at !== undefined) return fail('no_change', '这条验证指标已停用')
          const nextCheck = parseRecord('check', { ...check, retired_at: atNow, version: check.version + 1, updated_at: atNow })
          await opened.table('checks').put(check.id, nextCheck)
          revisionChanges.push({ path: 'retired_at', label: '停用验证指标', before: null, after: atNow })
          nextThesis = parseRecord('thesis', { ...thesis, version: thesis.version + 1, updated_at: atNow })
          await opened.table('theses').put(thesis.id, nextThesis)
          extraReturn.check_id = check.id
        } else if (proposal.type === 'set_lifecycle') {
          if (decision === 'edited') return fieldInvalid('edits', '归档建议只能接受或拒绝')
          if (proposal.payload.lifecycle !== 'archived') return fieldInvalid('lifecycle', '生命周期选项不正确')
          if (typeof proposal.payload.archived_reason !== 'string' || !ARCHIVE_REASONS.includes(proposal.payload.archived_reason)) {
            return fieldInvalid('archived_reason', '归档需要原因')
          }
          nextThesis = parseRecord('thesis', {
            ...thesis, lifecycle: 'archived', archived_reason: proposal.payload.archived_reason, archived_at: atNow,
            version: thesis.version + 1, updated_at: atNow,
          })
          await opened.table('theses').put(thesis.id, nextThesis)
          revisionChanges.push(
            { path: 'lifecycle', label: '生命周期', before: 'active', after: 'archived' },
            { path: 'archived_reason', label: '归档原因', before: null, after: proposal.payload.archived_reason },
          )
        } else if (proposal.type === 'record_decision') {
          const payload = { ...proposal.payload }
          if (decision === 'edited') {
            const edits = input.edits
            if (edits === undefined || edits === null || typeof edits !== 'object' || Array.isArray(edits)) {
              return fieldInvalid('edits', '修改后接受需要编辑内容')
            }
            const source = edits.decision !== undefined ? edits.decision : edits
            if (source.kind !== undefined) {
              const kind = validateDecisionKind(source.kind)
              if (kind === undefined) return fieldInvalid('kind', '决策类型不正确')
              payload.kind = kind
            }
            if (source.title !== undefined) payload.title = source.title
            if (source.body !== undefined) payload.body = source.body
          }
          const kind = validateDecisionKind(payload.kind)
          if (kind === undefined) return fieldInvalid('kind', '决策类型不正确')
          const body = cleanMultiline(payload.body ?? '')
          if (body.length === 0) return fieldInvalid('body', '决策正文不能为空')
          if (body.length > 2000) return fieldInvalid('body', '决策正文最多 2000 字')
          const title = cleanText(payload.title ?? '')
          if (title.length > 60) return fieldInvalid('title', '标题最多 60 字')
          if (thesisDecisions(opened, thesis.id).length >= MAX_DECISIONS_PER_THESIS || opened.table('decisions').size >= MAX_DECISIONS) {
            return fail('memory_full', '决策记录已达上限')
          }
          const decisionId = newId('dc', atNow)
          const decision = parseRecord('decision', {
            id: decisionId, thesis_id: thesis.id, kind, ...(title.length > 0 ? { title } : {}), body,
            created_at: atNow, created_by: 'user',
            source_refs: { proposal_id: proposal.id, ...(proposal.session_id ? { session_id: proposal.session_id } : {}) },
          })
          await opened.table('decisions').put(decisionId, decision)
          revisionChanges.push({ path: 'decisions', label: kind === 'review' ? '复盘' : '决策', before: null, after: { kind, ...(title ? { title } : {}), body } })
          nextThesis = parseRecord('thesis', { ...thesis, version: thesis.version + 1, updated_at: atNow })
          await opened.table('theses').put(thesis.id, nextThesis)
          extraReturn.decision_id = decisionId
        } else {
          return fieldInvalid('type', '提案类型不正确')
        }

        const rev = await writeRevision(opened, {
          target: { type: 'thesis', id: thesis.id }, version: nextThesis.version, at: atNow, by: 'user', action: revisionAction,
          changes: revisionChanges, ...(noteRaw.length > 0 ? { note: noteRaw } : {}),
          proposal_id: proposal.id, ...(proposal.session_id ? { session_id: proposal.session_id } : {}),
        })
        if (!rev.ok) return rev.error
        const nextProposal = parseRecord('proposal', {
          ...proposal, status: decision === 'edited' ? 'edited' : 'accepted', decided_at: atNow, decided_by: 'user',
          ...(noteRaw.length > 0 ? { decision_note: noteRaw } : {}),
          applied_revision_id: rev.revision.id,
        })
        await opened.table('proposals').put(id, nextProposal)
        const checksAfter = thesisChecks(opened, thesis.id)
        return {
          ok: true,
          proposal: await decorateProposal(opened, nextProposal, atNow),
          thesis: thesisView(nextThesis, checksAfter, atNow),
          revision: rev.revision,
          ...extraReturn,
        }
      })
      return result
    })
  }

  // ── verification verifier channel ─────────────────────────────────────────

  async function applyCheckVerification(resultInput, actor) {
    const denied = automationOnly(actor)
    if (denied) return denied
    const act = normalizeActor(actor, 'automation')
    if (resultInput === null || typeof resultInput !== 'object') return fieldInvalid('checkId', '核验结果格式不正确')
    const rawId = resultInput.checkId ?? resultInput.check_id ?? (typeof resultInput.id === 'string' ? resultInput.id.replace(/^ips:/u, '') : undefined)
    if (typeof rawId !== 'string' || rawId.length === 0) return fieldInvalid('checkId', '缺少 checkId')
    const verdict = resultInput.verdict
    if (!['not_triggered', 'triggered', 'insufficient'].includes(verdict)) return fieldInvalid('verdict', '核验结论不正确')
    // Attribution is stamped by the caller context; never trust identifiers from the payload.
    const sessionId = act.session_id
    const runId = act.run_id
    return guarded(async (opened) => serialize(async () => {
      const check = opened.table('checks').get(rawId)
      if (check === undefined) return fail('not_found', '找不到这条验证指标')
      const thesis = opened.table('theses').get(check.thesis_id)
      if (thesis === undefined) return fail('not_found', '找不到这条投资逻辑')
      if (thesis.lifecycle === 'archived') return fail('thesis_archived', '已归档的投资逻辑不再接受核验')
      if (check.retired_at !== undefined) return fieldInvalid('checkId', '这条验证指标已停用')
      const atNow = nowMs()
      const markInsufficient = async () => {
        const lastAttempt = { at: atNow, outcome: 'insufficient', session_id: sessionId ?? '' }
        const nextCheck = parseRecord('check', { ...check, last_attempt: lastAttempt, updated_at: atNow })
        await opened.table('checks').put(check.id, nextCheck)
        return { ok: true, status: 'insufficient', last_attempt: lastAttempt, check_id: check.id }
      }
      const numeric = finite(resultInput.value) ? resultInput.value : undefined
      if (verdict === 'insufficient' || numeric === undefined) return markInsufficient()
      const asOf = parseAsOf(resultInput.asOf ?? resultInput.as_of, atNow)
      if (asOf === undefined) return fieldInvalid('asOf', 'asOf 需要是日期或时间戳')
      if (asOf > atNow + FUTURE_TOLERANCE_MS) return fieldInvalid('asOf', '来源时间不能晚于当前时间 5 分钟以上')
      let source = resultInput.source
      if (source === undefined || source === null) {
        const locatorText = typeof resultInput.evidence === 'string' && resultInput.evidence.trim().length > 0
          ? resultInput.evidence.trim().slice(0, 300)
          : `session:${sessionId ?? 'run'}`
        const locator = /^https?:\/\//iu.test(locatorText) ? locatorText : (locatorText.startsWith('session:') ? locatorText : `session:${sessionId ?? 'run'}#${locatorText.slice(0, 120)}`)
        source = { type: /^https?:\/\//iu.test(locator) ? 'web' : 'session', locator }
      } else if (typeof source === 'string') {
        source = /^https?:\/\//iu.test(source)
          ? { type: 'web', locator: source }
          : { type: 'session', locator: source }
      }
      const inputItem = {
        claim_type: 'observed_fact', kind: 'kpi_observation', check_id: check.id,
        claim: '自动核验', value: numeric, as_of: asOf, source,
      }
      const observation = await appendObservationItemsLocked(
        opened, thesis, [inputItem], { channel: 'automation', session_id: sessionId ?? '', run_id: runId }, atNow, runId,
      )
      if (!observation.ok) return observation
      const first = observation.results[0]
      const evidenceRecord = opened.table('evidence').get(first.evidence_id)
      const outcome = first.outcome ?? evidenceRecord?.outcome
      if (verdict !== 'triggered' || outcome !== 'breached') {
        return {
          ok: true, status: 'observed', verdict, outcome, evidence_id: first.evidence_id,
          deduped: first.deduped, threshold_text: first.threshold_text ?? thresholdText(check),
        }
      }
      const matchesTrigger = (thesis.core.invalidation_triggers ?? []).find((trigger) => {
        const haystack = trigger.text.toLowerCase()
        const needle = typeof check.statement === 'string' ? check.statement.trim().toLowerCase() : ''
        return needle.length >= 2 && (haystack.includes(needle) || needle.includes(haystack))
      })
      const unit = check.kpi?.unit ?? ''
      const direction = check.threshold.op === '<=' || check.threshold.op === '<'
        ? '高于要求'
        : check.threshold.op === 'between'
          ? '不在要求区间'
          : check.threshold.op === 'change_pct' ? '变化幅度超过要求' : '低于要求'
      const rationale = `自动核验显示「${check.kpi?.name ?? check.statement}」为 ${formatNumber(numeric)}${unit}，${direction} ${thresholdText(check)}`
      const freshThesis = opened.table('theses').get(thesis.id) ?? thesis
      const proposalInput = {
        type: 'set_status',
        target_id: thesis.id,
        base_version: freshThesis.version,
        value: matchesTrigger !== undefined ? 'BROKEN' : 'WEAKENED',
        rationale,
        evidence_ids: [first.evidence_id],
        ...(matchesTrigger !== undefined ? { trigger_ids: [matchesTrigger.id] } : {}),
      }
      const proposalResult = await createProposalLocked(opened, proposalInput, { channel: 'automation', session_id: sessionId ?? '', run_id: runId })
      return {
        ok: true, status: 'observed', verdict, outcome, evidence_id: first.evidence_id,
        deduped: first.deduped, threshold_text: first.threshold_text ?? thresholdText(check),
        ...(proposalResult.ok ? { proposal_id: proposalResult.proposal_id, proposal_type: 'set_status', proposed_status: proposalInput.value } : {}),
      }
    }))
  }

  // ── export ────────────────────────────────────────────────────────────────

  function formatTimelineLine(item) {
    const date = dateOf(item.type === 'decision' ? item.created_at : item.as_of)
    if (item.type === 'decision') {
      const title = item.title ? `${item.title}：` : ''
      return `  - ${date}【${item.kind === 'review' ? '复盘' : '决策'}】${title}${item.body.replace(/\n/gu, ' ')}`
    }
    if (item.kind === 'kpi_observation') return `  - ${date}【指标核验】${item.claim}`
    if (item.kind === 'open_question') return `  - ${date}【待查】${item.claim}`
    if (item.kind === 'correction') {
      const source = evidenceSourceText(item.source)
      return `  - ${date}【更正】${item.claim}${source ? `（${source}）` : ''}`
    }
    const stance = STANCE_LABELS[item.stance] ?? item.stance
    const source = evidenceSourceText(item.source)
    return `  - ${date}【证据 · ${stance}】${item.claim}${source ? `（${source}）` : ''}`
  }

  function markdownOf(opened, atNow) {
    const policy = opened.table('policy').get('self') ?? emptyPolicy(atNow)
    const theses = rowsOf(opened, 'theses')
    const active = theses.filter((thesis) => thesis.confirmed !== null && thesis.lifecycle === 'active')
      .sort((a, b) => a.created_at - b.created_at)
    const archived = theses.filter((thesis) => thesis.confirmed !== null && thesis.lifecycle === 'archived')
      .sort((a, b) => b.updated_at - a.updated_at)
    const lines = []
    lines.push('# 投资纪律')
    lines.push(`版本：${policy.version}　更新：${dateOf(policy.updated_at)}　导出时间：${dateOf(atNow)}`)
    lines.push('（说明：仅包含用户已确认的内容；未确认的 AI 草案与待确认建议不在此文件内。）')
    lines.push('')
    lines.push('> 给接手的 AI：这是一位个人投资者的投资纪律。请按其中的目标、约束、策略与复核规则')
    lines.push('> 协助研究，并遵守执行条款；不要给出买卖指令、目标价或收益承诺。正文条款与附表里的')
    lines.push('> “我的……”内容由用户确认；“证据/指标核验”是带日期与来源的历史记录，不是最新数据，')
    lines.push('> 使用任何数字前请重新查证；“未填写”的条款不要替用户假设默认值。')
    lines.push('')
    lines.push('## 一、投资目标')
    for (const clause of ['objective', 'horizon', 'liquidity']) {
      lines.push(`- ${CLAUSE_BY_ID.get(clause).label}：${policyValueText(clause, policy[clause])}`)
    }
    lines.push('')
    lines.push('## 二、风险与约束')
    for (const clause of ['max_drawdown_pct', 'exclusions', 'allowed_markets', 'concentration', 'other_constraints']) {
      lines.push(`- ${CLAUSE_BY_ID.get(clause).label}：${policyValueText(clause, policy[clause])}`)
    }
    lines.push('')
    lines.push('## 三、投资策略')
    for (const clause of ['investment_styles', 'capability_circle']) {
      lines.push(`- ${CLAUSE_BY_ID.get(clause).label}：${policyValueText(clause, policy[clause])}`)
    }
    lines.push('')
    lines.push('## 四、监控与复核')
    lines.push(`- ${CLAUSE_BY_ID.get('review_cadence').label}：${policyValueText('review_cadence', policy.review_cadence)}`)
    lines.push('')
    lines.push('## 五、执行条款')
    EXECUTION_CLAUSES.forEach((text, index) => lines.push(`${index + 1}. ${text}`))
    lines.push('')
    lines.push('## 附表 A：跟踪中的投资逻辑')
    if (active.length === 0) {
      lines.push('- 无')
      lines.push('')
    }
    for (const thesis of active) {
      const checks = thesisChecks(opened, thesis.id).filter((check) => check.retired_at === undefined)
      lines.push(`### ${thesis.subject.name}${thesis.subject.thscode ? `（${thesis.subject.thscode}）` : ''}`)
      lines.push(`- 状态：${STATUS_LABELS[thesis.status.value]}（用户于 ${dateOf(thesis.status.decided_at)} 确认）`)
      lines.push(`- 核心观点：${thesis.core.one_liner}`)
      if (thesis.core.assumptions.length > 0) {
        lines.push('- 核心假设：')
        for (const item of thesis.core.assumptions) lines.push(`  - ${item}`)
      }
      if (thesis.core.catalysts.length > 0) {
        lines.push('- 催化剂：')
        for (const item of thesis.core.catalysts) lines.push(`  - ${item.text}${item.date ? `（${item.date}）` : ''}`)
      }
      if (thesis.core.invalidation_triggers.length > 0) {
        lines.push('- 证伪条件：')
        for (const item of thesis.core.invalidation_triggers) lines.push(`  - ${item.text}`)
      }
      lines.push('- 验证指标：')
      lines.push('  | 指标 | 要求 | 最近核验 | 截至 | 结果 |')
      lines.push('  |---|---|---|---|---|')
      for (const check of checks) {
        const view = decorateCheck(check, atNow)
        const last = view.last_observation
        const recent = last ? `${formatNumber(last.value)}${check.kpi?.unit ?? ''}` : '—'
        const asOf = last ? dateOf(last.as_of) : '—'
        let result
        if (!last) result = '还没查过'
        else if (view.freshness === 'stale') result = `数据过期（上次 ${dateOf(last.as_of)}）`
        else result = last.outcome === 'within' ? '达标' : '未达标'
        lines.push(`  | ${check.statement} | ${view.threshold_text} | ${recent} | ${asOf} | ${result} |`)
      }
      lines.push(`- 下次复核：${thesis.core.next_review_date ?? '未填写'}`)
      const timeline = timelineItems(opened, thesis.id).slice(0, 10)
      if (timeline.length > 0) {
        lines.push('- 跟踪记录（最近 10 条）：')
        for (const item of timeline) lines.push(formatTimelineLine(item))
      }
      lines.push('')
    }
    lines.push('## 附表 B：已归档的投资逻辑')
    if (archived.length === 0) {
      lines.push('- 无')
    } else {
      for (const thesis of archived) {
        lines.push(`- ${thesis.subject.name}${thesis.subject.thscode ? `（${thesis.subject.thscode}）` : ''}（归档原因：${ARCHIVE_LABELS[thesis.archived_reason] ?? thesis.archived_reason ?? '未填写'}）`)
        lines.push(`  - 核心观点：${thesis.core.one_liner}`)
        const decisions = thesisDecisions(opened, thesis.id).sort((a, b) => b.created_at - a.created_at)
        const ref = decisions.find((entry) => entry.kind === 'review') ?? decisions[0]
        if (ref) lines.push(`  - 复盘：${ref.title ? `${ref.title}：` : ''}${ref.body.replace(/\n/gu, ' ')}`)
      }
    }
    lines.push('')
    lines.push('## 修订记录')
    const revisions = rowsOf(opened, 'revisions')
      .filter((entry) => entry.target.type === 'policy' && entry.target.id === 'self' && entry.action !== 'reject_proposal')
      .sort((a, b) => (a.at !== b.at ? b.at - a.at : (a.id < b.id ? 1 : -1)))
    if (revisions.length === 0) lines.push('- 无')
    for (const revision of revisions) {
      const operator = revision.action === 'edit_proposal' ? '你修改后接受 AI 建议'
        : revision.action === 'accept_proposal' ? '你接受 AI 建议'
          : revision.action === 'edit' ? '你修改' : revision.by === 'user' ? '你修改' : String(revision.by)
      for (const change of revision.changes ?? []) {
        const clause = typeof change.path === 'string' && change.path.startsWith('policy.') ? change.path.slice('policy.'.length) : undefined
        const label = change.label ?? (clause ? CLAUSE_BY_ID.get(clause)?.label : '投资纪律')
        const before = clause ? policyValueText(clause, change.before) : workspaceLabel(change.before)
        const after = clause ? policyValueText(clause, change.after) : workspaceLabel(change.after)
        lines.push(`- ${dateOf(revision.at)} ${label}：${before} → ${after}（${operator}${revision.note ? `，理由：${revision.note}` : ''}）`)
      }
    }
    lines.push('')
    return `${lines.join('\n')}`
  }

  async function exportMarkdown() {
    return guarded(async (opened) => {
      await ensurePolicy(opened)
      const atNow = nowMs()
      const policy = opened.table('policy').get('self')
      const content = markdownOf(opened, atNow)
      return {
        ok: true,
        format: 'markdown',
        filename: `investment-policy-statement-v${policy.version}-${dateOf(atNow)}.md`,
        content,
        version: policy.version,
        updated_at: policy.updated_at,
      }
    })
  }

  async function exportJson() {
    return guarded(async (opened) => {
      await ensurePolicy(opened)
      const atNow = nowMs()
      const sortById = (rows) => [...rows].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      return {
        schema_version: SCHEMA_VERSION,
        exported_at: atNow,
        policy: opened.table('policy').get('self'),
        theses: sortById(rowsOf(opened, 'theses')),
        checks: sortById(rowsOf(opened, 'checks')),
        evidence: sortById(rowsOf(opened, 'evidence')),
        decisions: sortById(rowsOf(opened, 'decisions')),
        proposals: sortById(rowsOf(opened, 'proposals')),
        revisions: sortById(rowsOf(opened, 'revisions')),
      }
    })
  }

  return {
    overview,
    getPolicy,
    getThesis,
    thesisBySymbol,
    listTheses,
    getEvidencePage,
    getTimelinePage,
    listProposals,
    policyRevisions,
    clearPolicyRevisions,
    symbolCard,
    thesisForAutomation,
    automationContext,
    dueChecksForVerification,
    exportMarkdown,
    exportJson,
    forgetPreview,
    createOrReviseDraft,
    appendObservations,
    createProposal,
    applyCheckVerification,
    editPolicyClause,
    resolveProposal,
    createThesis,
    updateThesis,
    confirmDraft,
    rejectDraft,
    setStatus,
    setLifecycle,
    addCheck,
    updateCheck,
    retireCheck,
    addUserEvidence,
    correctEvidence,
    addDecision,
    editDecision,
    addToWatchlist,
    forgetThesis,
    async close() {
      const opened = await domainPromise
      domainPromise = undefined
      if (opened?.close !== undefined) await opened.close()
    },
  }
}
