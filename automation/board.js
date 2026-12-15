/**
 * Read-time projections for the board. A brief is the only durable board record; TODO, stock
 * radar and data-health rows are merged from briefs here so the three views cannot drift apart.
 */
import {
  TODO_DECISION_CONFIRMED_DAYS,
  TODO_DECISION_DEFERRED_DAYS,
  TODO_DECISION_MEMORY_DAYS,
  TODO_FACT_WINDOW_MS,
  TODO_TRACK_DAYS,
} from './defaults.js'
import { TaskCategorySchema, isValidTimeZone } from './schema.js'
import { taskIconId } from './task-icons.js'
import { addDays, localPartsAt } from './time.js'
import { asksMatch, stockSymbolKey } from './todo-identity.js'
import { isUsSymbol } from './watch.js'

export { stockSymbolKey }

const DAY_VALUES = new Set(['7', '14', '30', 'all'])
const DEFAULT_DAYS = '14'
const DEFAULT_LIMIT = 30
const MAX_LIMIT = 50
// The client paints 12 rows first and reveals the rest on demand. 200 leaves room for that
// interaction across a large run window without letting symbol churn inflate one response.
const MAX_STOCKS = 200
// Stock rows carry their own follow-up summaries so the count always equals what expands,
// even when the page-wide TODO slice is capped. 100 leaves ample room per instrument without
// duplicating every historical item into the board response.
const MAX_STOCK_ITEMS = 100
const HEALTH_DAYS = 7
const RUN_ID_PATTERN = /^[A-Za-z0-9_-]{1,120}$/
const CATEGORY_VALUES = new Set(TaskCategorySchema.options)
const FAILURE_STATUSES = new Set([
  'failed', 'timed_out', 'blocked_requires_user', 'unknown_after_restart', 'missed',
  'skipped_overlap', 'skipped_calendar_unavailable',
])
const KIND_RANK = { confirm: 0, verify: 1, track: 2 }
const WATCH_RANK = { triggered: 0, needs_human: 1, watching: 2, tracking: 3, expired: 4, resolved: 5 }
const GAP_RANK = { capability: 0, conflict: 1, quality: 2, transient: 3 }
const ROLE_RANK = { holding: 0, risk: 1, event: 2, watch: 3, other: 4 }

function symbolDisplayScore(symbol) {
  const raw = String(symbol ?? '')
  return (raw === raw.toUpperCase() ? 1 : 0) + (raw.includes('.') ? 2 : 0)
}

function preferredSymbol(current, incoming) {
  return symbolDisplayScore(incoming) > symbolDisplayScore(current) ? incoming : current
}

export class BoardError extends Error {
  constructor(code, message, status = 400) {
    super(message)
    this.name = 'BoardError'
    this.code = code
    this.status = status
    this.boardError = true
  }
}

function iso(now) {
  return new Date(now).toISOString()
}

function parseDays(value) {
  if (value === undefined || value === '') return DEFAULT_DAYS
  if (typeof value !== 'string' || !DAY_VALUES.has(value)) {
    throw new BoardError('invalid_query', 'days 必须是 7 / 14 / 30 / all。')
  }
  return value
}

function parseTimeZone(value) {
  if (value === undefined || value === '') {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Shanghai'
    } catch {
      return 'Asia/Shanghai'
    }
  }
  if (typeof value !== 'string' || !isValidTimeZone(value)) {
    throw new BoardError('invalid_query', 'tz 参数无效。')
  }
  return value
}

function parseLimit(value) {
  if (value === undefined || value === '') return DEFAULT_LIMIT
  if (typeof value !== 'string' || !/^[1-9]\d?$/.test(value)) {
    throw new BoardError('invalid_query', 'limit 必须是 1–50 的整数。')
  }
  const limit = Number(value)
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    throw new BoardError('invalid_query', 'limit 必须是 1–50 的整数。')
  }
  return limit
}

function parseBefore(value) {
  if (value === undefined || value === '') return undefined
  if (typeof value !== 'string' || !RUN_ID_PATTERN.test(value)) {
    throw new BoardError('invalid_cursor', '分页游标无效。')
  }
  return value
}

function parseCategory(value) {
  if (value === undefined || value === '') return undefined
  if (typeof value !== 'string' || !CATEGORY_VALUES.has(value)) {
    throw new BoardError('invalid_query', 'category 参数无效。')
  }
  return value
}

export function parseBoardQuery(query = {}, now = () => Date.now()) {
  const days = parseDays(query.days)
  const timeZone = parseTimeZone(query.tz)
  const limit = parseLimit(query.limit)
  const before = parseBefore(query.before)
  const category = parseCategory(query.category)
  const today = localPartsAt(now(), timeZone).date
  const from = days === 'all' ? undefined : addDays(today, -(Number(days) - 1)).date
  return { days, timeZone, limit, before, category, from, to: today }
}

function dateOf(isoInstant, timeZone) {
  if (typeof isoInstant !== 'string') return undefined
  const instant = Date.parse(isoInstant)
  if (!Number.isFinite(instant)) return undefined
  return localPartsAt(instant, timeZone).date
}

function inRange(value, from, to, timeZone) {
  const date = dateOf(value, timeZone)
  if (date === undefined) return false
  if (from !== undefined && date < from) return false
  return date <= to
}

function normalize(value) {
  return String(value ?? '').trim().toLowerCase().replace(/[\s|,，。；;:：()[\]{}'"“”‘’\-_/]+/g, '')
}

function gapKey(gap) {
  return `${gap.kind}|${normalize(gap.topic)}`
}

function todoKey(item) {
  if (item.kind === 'confirm') return `confirm|${item.symbol ?? normalize(item.title)}`
  if (item.kind === 'verify') return `verify|${item.symbol ?? ''}|${normalize(item.trigger ?? item.detail ?? item.title)}`
  return `track|${item.symbol ?? ''}|${item.dueAt ?? normalize(item.title)}`
}

function decisionWindowMs(decision) {
  const days = decision === 'deferred' ? TODO_DECISION_DEFERRED_DAYS : TODO_DECISION_CONFIRMED_DAYS
  return days * 86_400_000
}

/** A decision always covers the version the user saw, no matter how old it is. */
function versionCoverage(ack, item) {
  if (ack === undefined) return undefined
  const decision = ack.decision ?? 'confirmed'
  const decidedMs = Date.parse(ack.confirmedAt)
  const lastSeenMs = Date.parse(item.lastSeenAt)
  if (!Number.isFinite(decidedMs)) return { decision, decidedAt: ack.confirmedAt, scope: 'version', expiresAtMs: Number.NaN }
  if (Number.isFinite(lastSeenMs) && lastSeenMs > decidedMs) return undefined
  return {
    decision,
    decidedAt: ack.confirmedAt,
    scope: 'version',
    expiresAtMs: decidedMs + decisionWindowMs(decision),
    ...(typeof ack.fact === 'string' && ack.fact.length > 0 ? { fact: ack.fact } : {}),
  }
}

/** Decisions that can still silence something, newest first, grouped by kind. */
function settledIndex(acks, ackItems) {
  const byKind = new Map()
  for (const ack of acks) {
    const item = ackItems.get(ack.todoId)
    const decidedMs = Date.parse(ack.confirmedAt)
    if (item === undefined || !Number.isFinite(decidedMs)) continue
    const entries = byKind.get(item.kind) ?? []
    entries.push({ ack, item, decidedMs })
    byKind.set(item.kind, entries)
  }
  for (const entries of byKind.values()) entries.sort((left, right) => right.decidedMs - left.decidedMs)
  return byKind
}

/**
 * The newest decision about the same ask silences a later wording inside its window, so a settled
 * question does not come back tomorrow just because another task phrased it differently. A moved
 * number or date is a different ask and comes back.
 */
function subjectCoverage(settledByKind, item, nowMs) {
  const entries = settledByKind.get(item.kind)
  if (entries === undefined) return undefined
  for (const entry of entries) {
    if (!asksMatch(entry.item, item, { strict: true })) continue
    const decision = entry.ack.decision ?? 'confirmed'
    const expiresAtMs = entry.decidedMs + decisionWindowMs(decision)
    if (Number.isFinite(nowMs) && nowMs > expiresAtMs) return undefined
    return {
      decision,
      decidedAt: entry.ack.confirmedAt,
      scope: 'subject',
      expiresAtMs,
      ...(typeof entry.ack.fact === 'string' && entry.ack.fact.length > 0 ? { fact: entry.ack.fact } : {}),
    }
  }
  return undefined
}

/** Rebuild just enough of a TODO from its id to match a decision whose brief is gone. */
function itemFromTodoId(todoId) {
  if (typeof todoId !== 'string') return undefined
  const [kind, symbol] = todoId.split('|')
  if (kind !== 'confirm' || typeof symbol !== 'string' || symbol.length === 0) return undefined
  if (!/^[A-Za-z0-9.]+$/.test(symbol)) return undefined
  return { kind, symbol }
}

/** Latest brief item per id, limited to the ids we actually ask about. */
function latestItemsByIds(historyEntries, ids) {
  const wanted = ids instanceof Set ? ids : new Set(ids)
  const found = new Map()
  for (const { run, brief } of historyEntries ?? []) {
    if (brief.status !== 'ready') continue
    const at = run.finishedAt ?? run.queuedAt
    for (const item of brief.items) {
      const id = todoKey(item)
      if (!wanted.has(id)) continue
      const current = found.get(id)
      if (current === undefined || at >= current.at) found.set(id, { item, at })
    }
  }
  const result = new Map()
  for (const [id, entry] of found) result.set(id, { ...entry.item, id, lastSeenAt: entry.at })
  return result
}

function sourceOf(run, item) {
  return {
    runId: run.id,
    taskTitle: run.taskTitle,
    finishedAt: run.finishedAt ?? run.queuedAt,
    sessionId: run.sessionId ?? null,
    sourceQuote: item.sourceQuote,
  }
}

// The verifier occasionally pastes dataset ids, tool names and capture timestamps into the
// user-facing evidence/source fields. Strip that plumbing at the read boundary so old records
// render as cleanly as new ones; the stored value stays untouched for audit.
const TODO_INTERNAL_MARK = /(?:data_)?ds_[0-9a-z]+|capital-data|captured_at|quote_time|art_code|dataset_id|sourceId/i
const TODO_ID_RUN = /(?:capital-data[\s_]*)?(?:data_)?ds_[0-9a-z]+(?:\s*[/、,，+]\s*(?:data_)?ds_[0-9a-z]+)*(?:\s*[（(][^）)]*[）)])?/gi

/** Drop a trailing unclosed parenthetical left by the 160-char evidence cap. */
function trimDanglingTail(text) {
  let result = text
  for (;;) {
    const open = Math.max(result.lastIndexOf('（'), result.lastIndexOf('('))
    const close = Math.max(result.lastIndexOf('）'), result.lastIndexOf(')'))
    if (open < 0 || open < close) break
    const tail = result.slice(open + 1)
    if (/[。；;]/.test(tail) || tail.length > 40) break
    result = result.slice(0, open)
  }
  return result.replace(/[\s；;，,、+·/]+$/u, '').trim()
}

export function todoEvidenceText(value) {
  if (typeof value !== 'string') return null
  const text = trimDanglingTail(value
    .replace(/\*\*/g, '')
    .replace(/`/g, '')
    .replace(/\bas-of\b/gi, '截至')
    .replace(/\b(?:captured_at|quote_time)\b\s*[:：]?\s*[0-9][0-9T:.\-–—\s]*(?:Asia\/Shanghai|HKT)?/gi, '')
    .replace(/\bart_code\s+[A-Za-z0-9]+/gi, '')
    .replace(TODO_ID_RUN, '')
    .replace(/\s{2,}/g, ' ')
    .trim())
  return text.length > 0 ? text : null
}

/** A source that only carries dataset ids or capture metadata is noise, not provenance. */
export function todoSourceText(value) {
  if (typeof value !== 'string' || TODO_INTERNAL_MARK.test(value)) return null
  const text = value
    .replace(/\*\*/g, '')
    .replace(/`/g, '')
    .replace(/\bas-of\b/gi, '截至')
    .replace(/\s{2,}/g, ' ')
    .trim()
  return text.length > 0 ? text : null
}

/** Only the tracking facts belong on the wire; profileKey and storage ids stay server-side. */
function watchSummary(watch, today) {
  if (watch === undefined) return null
  const tracking = watch.status === 'tracking'
  const pastDue = typeof watch.dueAt === 'string' && typeof today === 'string' && watch.dueAt < today
  return {
    status: watch.status,
    resolvedFrom: watch.resolvedFrom ?? null,
    checkedAt: watch.checkedAt ?? null,
    evidence: todoEvidenceText(watch.evidence),
    source: todoSourceText(watch.source),
    handoffReason: watch.handoffReason ?? null,
    dueAt: watch.dueAt ?? null,
    autoRequestedAt: watch.autoRequestedAt ?? null,
    expiredReason: watch.expiredReason ?? null,
    trackedAt: watch.trackedAt ?? null,
    trackedUntil: watch.trackedUntil ?? null,
    autoEligible: watch.status !== 'triggered'
      && watch.status !== 'expired'
      && (tracking || !pastDue)
      && !isUsSymbol(watch.symbol),
    autoIneligibleReason: watch.status === 'triggered'
      ? 'triggered'
      : watch.status === 'expired' || (!tracking && pastDue)
        ? 'expired'
        : isUsSymbol(watch.symbol) ? 'us_symbol' : null,
  }
}

/** AI `track` items are passive: they live for seven days from first mention without a stored watch. */
function derivedTrackWatch(item, nowMs) {
  const firstMs = Date.parse(item.firstSeenAt ?? item.lastSeenAt)
  const baseMs = Number.isFinite(firstMs) ? firstMs : nowMs
  const trackedAt = new Date(baseMs).toISOString()
  const trackedUntil = new Date(baseMs + TODO_TRACK_DAYS * 86_400_000).toISOString()
  const active = nowMs < Date.parse(trackedUntil)
  return {
    status: active ? 'tracking' : 'expired',
    resolvedFrom: null,
    checkedAt: null,
    evidence: null,
    source: null,
    handoffReason: null,
    dueAt: item.dueAt ?? null,
    autoRequestedAt: null,
    expiredReason: active ? null : 'tracked_end',
    trackedAt,
    trackedUntil,
    autoEligible: false,
    autoIneligibleReason: null,
  }
}

function wireWatch(item, watch, nowMs, today) {
  if (watch !== undefined) {
    const expiredTracking = watch.status === 'tracking'
      && typeof watch.trackedUntil === 'string'
      && Date.parse(watch.trackedUntil) <= nowMs
    const effective = expiredTracking
      ? { ...watch, status: 'expired', expiredReason: 'tracked_end' }
      : watch
    return watchSummary(effective, today)
  }
  return item.kind === 'track' ? derivedTrackWatch(item, nowMs) : null
}

/** Rebuild an active tracked row that fell outside the selected board range/category. */
function trackedVersionFromHistory(watch, historyEntries) {
  let latestItem
  let latestRun
  let latestAt = ''
  let firstSeenAt = watch.firstSeenAt
  const runIds = new Set()
  const sources = []
  for (const { run, brief } of historyEntries) {
    if (brief.status !== 'ready') continue
    const at = run.finishedAt ?? run.queuedAt
    for (const item of brief.items) {
      if (todoKey(item) !== watch.todoId) continue
      if (typeof at === 'string' && at < firstSeenAt) firstSeenAt = at
      if (latestItem === undefined || at >= latestAt) {
        latestItem = item
        latestRun = run
        latestAt = at
      }
      if (!runIds.has(run.id)) {
        runIds.add(run.id)
        sources.push(sourceOf(run, item))
      }
    }
  }
  if (latestItem === undefined || latestRun === undefined) return undefined
  sources.sort((left, right) => String(right.finishedAt).localeCompare(String(left.finishedAt)))
  return {
    id: watch.todoId,
    ...latestItem,
    runId: latestRun.id,
    taskTitle: latestRun.taskTitle,
    finishedAt: latestAt,
    sessionId: latestRun.sessionId ?? null,
    seenCount: runIds.size,
    firstSeenAt,
    lastSeenAt: latestAt,
    sources,
  }
}

function watchRank(item) {
  if (item.watch === null || item.watch === undefined) return 9
  return WATCH_RANK[item.watch.resolvedFrom ?? item.watch.status] ?? 9
}

/** Expired rows stay in the TODO archive but must not inflate stock follow-up counts. */
function todoExpired(item, today, timeZone) {
  const decidedAt = typeof item.ackedAt === 'string' ? item.ackedAt : item.deferredAt
  if (decidedAt !== undefined) {
    const decidedDate = dateOf(decidedAt, timeZone)
    return decidedDate === undefined || decidedDate < today
  }
  const watchStatus = item.watch?.resolvedFrom ?? item.watch?.status
  // A triggered condition is a fact, but it only belongs to "today" through the day it fired
  // (or was due). From the next day it is history, like any other settled TODO.
  if (watchStatus === 'triggered') {
    const due = typeof item.dueAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item.dueAt) ? item.dueAt : ''
    const checked = dateOf(item.watch?.checkedAt, timeZone) ?? ''
    const latest = due > checked ? due : checked
    return latest.length > 0 && latest < today
  }
  if (item.watch?.status === 'expired') return true
  if (item.watch?.status === 'tracking') return false
  if (typeof item.dueAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item.dueAt)) return item.dueAt < today
  const label = typeof item.dueLabel === 'string' ? item.dueLabel.trim() : ''
  if (label === '今天' || label === '今日') {
    const seen = dateOf(item.lastSeenAt, timeZone)
    return seen !== undefined && seen < today
  }
  return false
}

function aggregateTodos(entries) {
  const byKey = new Map()
  for (const { run, brief } of entries) {
    if (brief.status !== 'ready') continue
    for (const item of brief.items) {
      const key = todoKey(item)
      const at = run.finishedAt ?? run.queuedAt
      const source = sourceOf(run, item)
      const current = byKey.get(key)
      if (current === undefined) {
        byKey.set(key, {
          id: key,
          ...item,
          runId: run.id,
          taskTitle: run.taskTitle,
          finishedAt: at,
          sessionId: run.sessionId ?? null,
          seenCount: 1,
          firstSeenAt: at,
          lastSeenAt: at,
          sources: [source],
          runIds: new Set([run.id]),
        })
        continue
      }
      if (!current.runIds.has(run.id)) {
        current.runIds.add(run.id)
        current.seenCount += 1
      }
      if (at >= current.lastSeenAt) {
        current.title = item.title
        current.detail = item.detail
        current.symbol = item.symbol
        current.trigger = item.trigger
        current.dueAt = item.dueAt
        current.dueLabel = item.dueLabel
        if (item.confirmOptions === undefined) delete current.confirmOptions
        else current.confirmOptions = item.confirmOptions
        current.sourceQuote = item.sourceQuote
        current.runId = run.id
        current.taskTitle = run.taskTitle
        current.finishedAt = at
        current.sessionId = run.sessionId ?? null
        current.lastSeenAt = at
      }
      if (at < current.firstSeenAt) current.firstSeenAt = at
      if (!current.sources.some((entry) => entry.runId === run.id)) {
        current.sources.push(source)
      }
    }
  }
  const result = [...byKey.values()].map(({ runIds: _runIds, ...item }) => item)
  result.sort((left, right) => {
    const kind = (KIND_RANK[left.kind] ?? 9) - (KIND_RANK[right.kind] ?? 9)
    if (kind !== 0) return kind
    const due = String(left.dueAt ?? '9999-12-31').localeCompare(String(right.dueAt ?? '9999-12-31'))
    if (due !== 0) return due
    return String(right.lastSeenAt).localeCompare(String(left.lastSeenAt)) || String(left.id).localeCompare(String(right.id))
  })
  return result
}

function byRoleRank(left, right) {
  return (ROLE_RANK[left] ?? 9) - (ROLE_RANK[right] ?? 9)
}

/**
 * One row per ask, not per wording. Versions are grouped by `asksMatch`; the newest open member
 * (or the newest member when all are settled) supplies the user-facing text, and everything that
 * differs — other wordings, all source runs, the earliest mention — merges into that row.
 */
function clusterTodos(versions) {
  const ordered = [...versions].sort((left, right) =>
    String(right.lastSeenAt ?? '').localeCompare(String(left.lastSeenAt ?? ''))
    || String(left.id).localeCompare(String(right.id)))
  const clusters = []
  for (const item of ordered) {
    const target = clusters.find((cluster) => asksMatch(cluster.rep, item))
    if (target === undefined) clusters.push({ rep: item, members: [item] })
    else target.members.push(item)
  }
  return clusters.map(({ rep: _rep, members }) => mergeCluster(members))
}

function hasLiveWatch(item) {
  const status = item.watch?.status
  return status === 'watching' || status === 'triggered' || status === 'needs_human' || status === 'tracking'
}

function mergeCluster(members) {
  const sorted = [...members].sort((left, right) =>
    String(right.lastSeenAt ?? '').localeCompare(String(left.lastSeenAt ?? ''))
    || String(left.id).localeCompare(String(right.id)))
  const open = sorted.filter((member) => member.ackedAt === undefined && member.deferredAt === undefined)
  const candidates = open.length > 0 ? open : sorted
  const rep = candidates.find(hasLiveWatch) ?? candidates[0]
  const runIds = new Set()
  const sources = []
  let firstSeenAt = rep.firstSeenAt
  for (const member of sorted) {
    if (typeof member.firstSeenAt === 'string' && member.firstSeenAt < firstSeenAt) firstSeenAt = member.firstSeenAt
    for (const source of Array.isArray(member.sources) ? member.sources : []) {
      if (runIds.has(source.runId)) continue
      runIds.add(source.runId)
      sources.push(source)
    }
  }
  if (runIds.size === 0 && rep.runId !== undefined) runIds.add(rep.runId)
  const symbol = rep.symbol ?? sorted.find((member) => typeof member.symbol === 'string')?.symbol
  const fallback = (field) => rep[field] ?? sorted.find((member) => member[field] !== undefined)?.[field]
  const trigger = fallback('trigger')
  const dueAt = fallback('dueAt')
  const dueLabel = fallback('dueLabel')
  const detail = fallback('detail')
  const confirmOptions = fallback('confirmOptions')
  // A user-triggered tracking window outlives a later wording of the same ask; keep that watch
  // instead of letting a freshly created `watching` watch replace the user's choice.
  const trackingHolder = sorted.find((member) => member.watch?.status === 'tracking')
  const watchHolder = trackingHolder ?? (rep.watch != null ? rep : sorted.find((member) => member.watch != null))
  const row = {
    ...rep,
    ...(symbol === undefined ? {} : { symbol, symbolKey: stockSymbolKey(symbol) }),
    ...(trigger === undefined ? {} : { trigger }),
    ...(dueAt === undefined ? {} : { dueAt }),
    ...(dueLabel === undefined ? {} : { dueLabel }),
    ...(detail === undefined ? {} : { detail }),
    ...(confirmOptions === undefined ? {} : { confirmOptions }),
    firstSeenAt,
    seenCount: Math.max(1, runIds.size),
    sources: sources.length > 0 ? sources : [{ runId: rep.runId, taskTitle: rep.taskTitle, finishedAt: rep.finishedAt, sessionId: rep.sessionId ?? null, sourceQuote: rep.sourceQuote }],
    watch: watchHolder?.watch ?? null,
  }
  if (watchHolder !== undefined && watchHolder !== rep) row.watchSourceId = watchHolder.id
  if (members.length > 1) {
    row.mergedCount = members.length
    const seenTitles = new Set([rep.title])
    const variants = []
    for (const member of sorted) {
      if (member === rep || seenTitles.has(member.title)) continue
      seenTitles.add(member.title)
      variants.push({ id: member.id, title: member.title, lastSeenAt: member.lastSeenAt })
      if (variants.length >= 3) break
    }
    if (variants.length > 0) row.variants = variants
  }
  return row
}

/**
 * The watchlist panel order is the user's own order, so the index keeps it. HK indices are
 * keyed `HSI.HK` in the panel but usually written `HSI` in briefs, so the bare stem is an
 * alias; numeric A-share stems are not, or `000001` would collapse Shenzhen into Shanghai.
 */
function watchlistIndex(rows) {
  const index = new Map()
  for (let order = 0; order < rows.length; order += 1) {
    const row = rows[order]
    const key = stockSymbolKey(row?.thscode)
    if (key.length === 0) continue
    const entry = { held: row?.holding !== undefined, order }
    index.set(key, entry)
    if (key.endsWith('.HK') && !/^\d{5}\.HK$/.test(key)) index.set(key.slice(0, -3), entry)
  }
  return index
}

/**
 * A panel match owns `holding` / `watch`: the brief only guesses whether a symbol is on the
 * user's list, and the row hints already say the panel is the source. An unmatched stock is
 * off the list, so a leftover `other` tag is truthful where `watch` would not be.
 */
function deriveStockRoles(roles, match) {
  const rest = roles.filter((role) => role !== 'holding' && role !== 'watch')
  if (match === undefined) return rest.length === 0 ? ['other'] : rest.sort(byRoleRank)
  return [match.held ? 'holding' : 'watch', ...rest].sort(byRoleRank)
}

/**
 * Tier 0 = held, tier 1 = watched, tier 2 = everything else. Without a readable watchlist the
 * brief roles stand in (and roles stay untouched, since they cannot be checked).
 */
function stockTier(roles, match, hasWatchlist) {
  if (match !== undefined) return match.held ? 0 : 1
  if (hasWatchlist) return 2
  if (roles.includes('holding')) return 0
  if (roles.includes('watch')) return 1
  return 2
}

function aggregateStocks(entries, todos, firstSeenByKey = new Map(), watchlistRows = undefined) {
  const bySymbol = new Map()
  for (const { run, brief } of entries) {
    if (brief.status !== 'ready') continue
    for (const stock of brief.stocks) {
      const at = run.finishedAt ?? run.queuedAt
      const symbolKey = stockSymbolKey(stock.symbol)
      const current = bySymbol.get(symbolKey)
      if (current === undefined) {
        bySymbol.set(symbolKey, {
          symbolKey,
          symbol: stock.symbol,
          name: stock.name,
          roles: new Set(stock.roles),
          note: stock.note,
          nextAt: stock.nextAt,
          firstSeenAt: firstSeenByKey.get(symbolKey) ?? at,
          lastSeenAt: at,
        })
        continue
      }
      for (const role of stock.roles) current.roles.add(role)
      current.symbol = preferredSymbol(current.symbol, stock.symbol)
      if (at < current.firstSeenAt) current.firstSeenAt = at
      if (at >= current.lastSeenAt) {
        current.name = stock.name
        current.note = stock.note
        current.lastSeenAt = at
      }
      if (stock.nextAt !== undefined && (current.nextAt === undefined || stock.nextAt < current.nextAt)) current.nextAt = stock.nextAt
    }
  }
  const stockItems = new Map()
  for (const item of todos) {
    if (item.symbol === undefined) continue
    const key = stockSymbolKey(item.symbol)
    const items = stockItems.get(key) ?? []
    if (items.length >= MAX_STOCK_ITEMS) continue
    items.push({ id: item.id, title: item.title, sessionId: item.sessionId ?? null })
    stockItems.set(key, items)
  }
  const membership = Array.isArray(watchlistRows) ? watchlistIndex(watchlistRows) : undefined
  const rows = [...bySymbol.values()].map((stock) => {
    const items = stockItems.get(stock.symbolKey) ?? []
    const briefRoles = [...stock.roles]
    const match = membership?.get(stock.symbolKey)
    return {
      tier: stockTier(briefRoles, match, membership !== undefined),
      order: match?.order,
      row: {
        symbol: stock.symbol,
        symbolKey: stock.symbolKey,
        name: stock.name,
        roles: membership === undefined ? briefRoles.sort(byRoleRank) : deriveStockRoles(briefRoles, match),
        ...(stock.note === undefined ? {} : { note: stock.note }),
        ...(stock.nextAt === undefined ? {} : { nextAt: stock.nextAt }),
        todoCount: items.length,
        items,
        firstSeenAt: stock.firstSeenAt,
        lastSeenAt: stock.lastSeenAt,
      },
    }
  })
  rows.sort((left, right) => {
    if (left.tier !== right.tier) return left.tier - right.tier
    if (left.order !== undefined && right.order !== undefined && left.order !== right.order) {
      return left.order - right.order
    }
    return String(right.row.lastSeenAt).localeCompare(String(left.row.lastSeenAt))
      || left.row.symbol.localeCompare(right.row.symbol)
  })
  return rows.map((entry) => entry.row)
}

/**
 * HK indices are written both `HSI.HK` and `HSI`; numeric stems are not aliased, or `000001.SZ`
 * would collapse into Shanghai's `000001.SH`. Same rule as the watchlist order alias.
 */
function symbolKeyMatches(candidate, wanted) {
  if (candidate === wanted) return true
  return wanted.endsWith('.HK') && !/^\d{5}\.HK$/.test(wanted) && candidate === wanted.slice(0, -3)
}

/**
 * Provenance for one instrument: which runs mentioned it, newest first. The page-wide `stocks`
 * rows deliberately drop this to keep the board small; the watchlist detail reads one symbol.
 */
function sourcesForSymbol(entries, matches) {
  const seen = new Set()
  const sources = []
  for (const { run, brief } of entries) {
    if (brief.status !== 'ready') continue
    if (!brief.stocks.some((stock) => matches(stockSymbolKey(stock.symbol)))) continue
    if (seen.has(run.id)) continue
    seen.add(run.id)
    sources.push({
      runId: run.id,
      taskTitle: run.taskTitle,
      finishedAt: run.finishedAt ?? run.queuedAt,
      sessionId: run.sessionId ?? null,
    })
    if (sources.length >= 3) break
  }
  return sources
}

/** Wire shape for one open TODO: tracking state and provenance, none of the decision plumbing. */
function todoSummaryOf(item) {
  return {
    id: item.id,
    kind: item.kind,
    title: item.title,
    ...(item.detail === undefined ? {} : { detail: item.detail }),
    ...(item.dueAt === undefined ? {} : { dueAt: item.dueAt }),
    ...(item.dueLabel === undefined ? {} : { dueLabel: item.dueLabel }),
    status: item.watch?.status ?? null,
    checkedAt: item.watch?.checkedAt ?? null,
    ...(item.taskTitle === undefined ? {} : { taskTitle: item.taskTitle }),
    ...(item.finishedAt === undefined ? {} : { finishedAt: item.finishedAt }),
    sessionId: item.sessionId ?? null,
    seenCount: item.seenCount ?? 1,
    lastSeenAt: item.lastSeenAt,
  }
}

function aggregateGaps(entries, firstSeenByKey = new Map()) {
  const byKey = new Map()
  for (const { run, brief } of entries) {
    if (brief.status !== 'ready') continue
    for (const gap of brief.gaps) {
      const key = gapKey(gap)
      const at = run.finishedAt ?? run.queuedAt
      const source = {
        runId: run.id,
        taskTitle: run.taskTitle,
        finishedAt: at,
        sessionId: run.sessionId ?? null,
        sourceQuote: gap.sourceQuote,
      }
      const current = byKey.get(key)
      if (current === undefined) {
        byKey.set(key, {
          id: key,
          ...gap,
          seenCount: 1,
          firstSeenAt: firstSeenByKey.get(key) ?? at,
          lastSeenAt: at,
          sources: [source],
          runIds: new Set([run.id]),
        })
        continue
      }
      if (!current.runIds.has(run.id)) {
        current.runIds.add(run.id)
        current.seenCount += 1
      }
      if (at >= current.lastSeenAt) {
        current.detail = gap.detail
        current.sourceQuote = gap.sourceQuote
        current.lastSeenAt = at
      }
      if (at < current.firstSeenAt) current.firstSeenAt = at
      if (!current.sources.some((entry) => entry.runId === run.id) && current.sources.length < 5) current.sources.push(source)
    }
  }
  const result = [...byKey.values()].map(({ runIds: _runIds, ...gap }) => gap)
  result.sort((left, right) => {
    const kind = (GAP_RANK[left.kind] ?? 9) - (GAP_RANK[right.kind] ?? 9)
    if (kind !== 0) return kind
    const seen = right.seenCount - left.seenCount
    if (seen !== 0) return seen
    return String(right.lastSeenAt).localeCompare(String(left.lastSeenAt)) || String(left.id).localeCompare(String(right.id))
  })
  return result
}

/** First mention across the whole retained run window, not just the selected date range. */
function firstSeenMaps(entries) {
  const stocks = new Map()
  const gaps = new Map()
  for (const { run, brief } of entries) {
    if (brief.status !== 'ready') continue
    const at = run.finishedAt ?? run.queuedAt
    for (const stock of brief.stocks) {
      const key = stockSymbolKey(stock.symbol)
      if (!stocks.has(key) || at < stocks.get(key)) stocks.set(key, at)
    }
    for (const gap of brief.gaps) {
      const key = gapKey(gap)
      if (!gaps.has(key) || at < gaps.get(key)) gaps.set(key, at)
    }
  }
  return { stocks, gaps }
}

function statusCounts(runs) {
  const counts = {
    total: runs.length,
    succeeded: 0,
    failed: 0,
    timedOut: 0,
    missed: 0,
    skippedOverlap: 0,
    calendarSkipped: 0,
    unknown: 0,
    blocked: 0,
    active: 0,
  }
  for (const run of runs) {
    if (run.status === 'succeeded') counts.succeeded += 1
    else if (run.status === 'failed') counts.failed += 1
    else if (run.status === 'timed_out') counts.timedOut += 1
    else if (run.status === 'missed') counts.missed += 1
    else if (run.status === 'skipped_overlap') counts.skippedOverlap += 1
    else if (run.status === 'skipped_calendar_unavailable') counts.calendarSkipped += 1
    else if (run.status === 'unknown_after_restart') counts.unknown += 1
    else if (run.status === 'blocked_requires_user') counts.blocked += 1
    else if (['queued', 'starting', 'running'].includes(run.status)) counts.active += 1
  }
  return counts
}

function briefCounts(briefs) {
  const counts = { ready: 0, pending: 0, failed: 0, skipped: 0 }
  for (const brief of briefs) {
    if (Object.prototype.hasOwnProperty.call(counts, brief.status)) counts[brief.status] += 1
  }
  return counts
}

function healthOf({ runs, briefs, timeZone, now, scheduler, tasks }) {
  const today = localPartsAt(now, timeZone).date
  const from = addDays(today, -(HEALTH_DAYS - 1)).date
  const windowRuns = runs.filter((run) => inRange(run.finishedAt ?? run.queuedAt, from, today, timeZone))
  const counts = statusCounts(windowRuns)
  const windowRunIds = new Set(windowRuns.map((run) => run.id))
  const windowBriefs = [...briefs.values()].filter((brief) => windowRunIds.has(brief.runId))
  const ordered = [...windowRuns].sort((left, right) =>
    String(right.finishedAt ?? right.queuedAt).localeCompare(String(left.finishedAt ?? left.queuedAt))
    || String(right.id).localeCompare(String(left.id)))
  const recentIssues = []
  for (const run of ordered) {
    if (!FAILURE_STATUSES.has(run.status)) continue
    const recoveredBy = ordered.find((candidate) =>
      candidate.taskId === run.taskId
      && candidate.status === 'succeeded'
      && Date.parse(candidate.finishedAt ?? candidate.queuedAt) > Date.parse(run.finishedAt ?? run.queuedAt)
      && Date.parse(candidate.finishedAt ?? candidate.queuedAt) - Date.parse(run.finishedAt ?? run.queuedAt) <= 86_400_000)
    recentIssues.push({
      runId: run.id,
      taskId: run.taskId,
      taskTitle: run.taskTitle,
      status: run.status,
      finishedAt: run.finishedAt ?? run.queuedAt,
      sessionId: run.sessionId ?? null,
      message: run.errors.at(-1)?.message ?? '',
      ...(recoveredBy === undefined ? {} : { recoveredByRunId: recoveredBy.id }),
    })
    if (recentIssues.length >= 5) break
  }
  const schedulerStatus = scheduler?.status?.() ?? { state: 'unavailable' }
  const nextRuns = tasks
    .filter((task) => task.state === 'active')
    .map((task) => {
      const next = scheduler?.displayNext?.(task)
      if (next?.kind !== 'occurrence') return undefined
      return { taskId: task.id, taskTitle: task.title, nextAt: next.scheduledFor }
    })
    .filter((item) => item !== undefined)
    .sort((left, right) => String(left.nextAt).localeCompare(String(right.nextAt)))
    .slice(0, 3)
  return {
    windowDays: HEALTH_DAYS,
    runs: counts,
    briefs: briefCounts(windowBriefs),
    scheduler: { state: schedulerStatus.state ?? 'unavailable' },
    calendar: schedulerStatus.calendar ?? { available: false, source: 'none' },
    recentIssues,
    issueCount: ordered.filter((run) => FAILURE_STATUSES.has(run.status)).length,
    todayIssueCount: runs.filter((run) => FAILURE_STATUSES.has(run.status)
      && dateOf(run.finishedAt ?? run.queuedAt, timeZone) === today).length,
    nextRuns,
  }
}

function cardOf(run, brief, task, ask) {
  return {
    runId: run.id,
    taskId: run.taskId,
    taskTitle: run.taskTitle,
    category: task?.category ?? 'research',
    // Cards keep the task's identity tile: custom tasks show the icon they were created with,
    // builtins their fixed glyph. The fallback only covers a task record missing from the store.
    origin: task?.origin ?? 'builtin',
    icon: taskIconId(task),
    trigger: run.trigger,
    finishedAt: run.finishedAt ?? run.queuedAt,
    sessionId: run.sessionId ?? null,
    ask: ask ?? null,
    brief: brief === undefined ? null : {
      status: brief.status,
      headline: brief.headline ?? null,
      plain: brief.plain ?? null,
      coverage: brief.coverage ?? null,
      error: brief.error ?? null,
      generatedAt: brief.generatedAt ?? null,
      counts: {
        items: brief.items.length,
        stocks: brief.stocks.length,
        gaps: brief.gaps.length,
      },
    },
  }
}

export function createBoardService(options) {
  const { store, scheduler, asks, now = () => Date.now(), loadWatchlist } = options

  /** `undefined` = list unreadable (fall back to brief tags); `[]` = the user has no list. */
  async function watchlistRows() {
    if (typeof loadWatchlist !== 'function') return undefined
    try {
      const result = await loadWatchlist()
      if (result?.ok !== true || !Array.isArray(result.items)) return undefined
      return result.items
    } catch {
      return undefined
    }
  }

  /** Same entries back the page projection and the unbounded watcher projection. */
  async function entriesFor(parsed) {
    const page = await store.listRunsPage({ limit: 2_000 })
    const tasks = await store.listTasks()
    const taskById = new Map(tasks.map((task) => [task.id, task]))
    const briefs = await store.listBriefsForRuns(page.runs.map((run) => run.id))
    const entries = []
    const historyEntries = []
    for (const run of page.runs) {
      const brief = briefs.get(run.id)
      if (run.status !== 'succeeded' || brief === undefined) continue
      const task = taskById.get(run.taskId)
      const entry = { run, task, brief }
      // The history window backs decision memory, first-seen dates and same-ask matching: those
      // must not change because the page is filtered to one category or one date range.
      historyEntries.push(entry)
      if (parsed.category !== undefined && task?.category !== parsed.category) continue
      if (!inRange(run.finishedAt ?? run.queuedAt, parsed.from, parsed.to, parsed.timeZone)) continue
      entries.push(entry)
    }
    entries.sort((left, right) =>
      String(right.run.finishedAt ?? right.run.queuedAt).localeCompare(String(left.run.finishedAt ?? left.run.queuedAt))
      || String(right.run.id).localeCompare(String(left.run.id)))
    return { page, tasks, briefs, entries, historyEntries }
  }

  async function todosFor(parsed, source, options = {}) {
    const { entries, historyEntries } = source ?? await entriesFor(parsed)
    const [acks, watches] = await Promise.all([store.listTodoAcks(), store.listTodoWatches()])
    const ackById = new Map(acks.map((ack) => [ack.todoId, ack]))
    const watchById = new Map(watches.map((watch) => [watch.todoId, watch]))
    const ackItems = acks.length === 0
      ? new Map()
      : latestItemsByIds(historyEntries, acks.map((ack) => ack.todoId))
    const settled = settledIndex(acks, ackItems)
    const nowMs = now()
    const aggregated = aggregateTodos(entries)
    const seenIds = new Set(aggregated.map((item) => item.id))
    for (const watch of watches) {
      if (watch.status !== 'tracking' || seenIds.has(watch.todoId)) continue
      if (typeof watch.trackedUntil === 'string' && Date.parse(watch.trackedUntil) <= nowMs) continue
      const tracked = trackedVersionFromHistory(watch, historyEntries)
      if (tracked === undefined) continue
      aggregated.push(tracked)
      seenIds.add(tracked.id)
    }
    const versions = aggregated.map((item) => {
      const coverage = versionCoverage(ackById.get(item.id), item)
        ?? subjectCoverage(settled, item, nowMs)
      const decisionUntil = coverage === undefined || !Number.isFinite(coverage.expiresAtMs)
        ? undefined
        : localPartsAt(coverage.expiresAtMs, parsed.timeZone).date
      // Only promising silence that has not run out is worth telling the user about.
      const silencesUntil = decisionUntil !== undefined && decisionUntil >= parsed.to ? decisionUntil : undefined
      return {
        ...item,
        watch: wireWatch(item, watchById.get(item.id), nowMs, parsed.to),
        ...(item.symbol === undefined ? {} : { symbolKey: stockSymbolKey(item.symbol) }),
        ...(coverage === undefined ? {} : {
          decision: coverage.decision,
          ...(coverage.decision === 'confirmed' ? { ackedAt: coverage.decidedAt } : { deferredAt: coverage.decidedAt }),
          decisionCoverage: coverage.scope,
          ...(silencesUntil === undefined ? {} : { decisionUntil: silencesUntil }),
          ...(coverage.fact === undefined ? {} : { fact: coverage.fact }),
        }),
      }
    })
    const visible = clusterTodos(options.includeAcked === true
      ? versions
      : versions.filter((item) => item.ackedAt === undefined && item.deferredAt === undefined))
    const expiredIds = new Set(visible.filter((item) => todoExpired(item, parsed.to, parsed.timeZone)).map((item) => item.id))
    visible.sort((left, right) => {
      const archive = (expiredIds.has(left.id) ? 1 : 0) - (expiredIds.has(right.id) ? 1 : 0)
      if (archive !== 0) return archive
      if (expiredIds.has(left.id)) {
        return String(right.dueAt ?? '').localeCompare(String(left.dueAt ?? ''))
          || String(right.lastSeenAt).localeCompare(String(left.lastSeenAt))
          || String(left.id).localeCompare(String(right.id))
      }
      const kind = (KIND_RANK[left.kind] ?? 9) - (KIND_RANK[right.kind] ?? 9)
      if (kind !== 0) return kind
      const watch = watchRank(left) - watchRank(right)
      if (watch !== 0) return watch
      return String(left.dueAt ?? '9999-12-31').localeCompare(String(right.dueAt ?? '9999-12-31'))
        || String(right.lastSeenAt).localeCompare(String(left.lastSeenAt))
        || String(left.id).localeCompare(String(right.id))
    })
    return visible
  }

  async function board(query = {}) {
    const parsed = parseBoardQuery(query, now)
    const { page, tasks, briefs, entries, historyEntries } = await entriesFor(parsed)
    const taskById = new Map(tasks.map((task) => [task.id, task]))
    const lifetime = await store.countBriefs()
    let start = 0
    if (parsed.before !== undefined) {
      const index = entries.findIndex((entry) => entry.run.id === parsed.before)
      if (index === -1) throw new BoardError('invalid_cursor', '分页游标无效。')
      start = index + 1
    }
    const pageEntries = entries.slice(start, start + parsed.limit)
    const nextBefore = start + pageEntries.length < entries.length ? pageEntries.at(-1)?.run.id ?? null : null
    const pageRunIds = pageEntries.map((entry) => entry.run.id)
    const askByRun = typeof asks?.latestForRuns === 'function'
      ? await asks.latestForRuns(pageRunIds)
      : new Map()
    const todos = await todosFor(parsed, { entries, historyEntries }, { includeAcked: true })
    const openTodos = todos.filter((item) => item.ackedAt === undefined && item.deferredAt === undefined)
    const activeTodos = openTodos.filter((item) => !todoExpired(item, parsed.to, parsed.timeZone))
    const firstSeen = firstSeenMaps(historyEntries)
    const stocks = aggregateStocks(entries, activeTodos, firstSeen.stocks, await watchlistRows())
    const gaps = aggregateGaps(entries, firstSeen.gaps)
    const healthRuns = parsed.category === undefined
      ? page.runs
      : page.runs.filter((run) => taskById.get(run.taskId)?.category === parsed.category)
    const healthTasks = parsed.category === undefined
      ? tasks
      : tasks.filter((task) => task.category === parsed.category)
    const health = healthOf({
      runs: healthRuns,
      briefs,
      timeZone: parsed.timeZone,
      now: now(),
      scheduler,
      tasks: healthTasks,
    })
    const today = parsed.to
    const isToday = (value) => dateOf(value, parsed.timeZone) === today
    return {
      ok: true,
      generatedAt: iso(now()),
      empty: lifetime === 0,
      range: { days: parsed.days === 'all' ? 'all' : Number(parsed.days), from: parsed.from ?? null, to: parsed.to },
      stats: {
        briefs: entries.length,
        briefsToday: entries.filter((entry) => isToday(entry.run.finishedAt ?? entry.run.queuedAt)).length,
        todos: openTodos.length,
        stocks: stocks.length,
        stocksNewToday: stocks.filter((stock) => isToday(stock.firstSeenAt)).length,
        gaps: gaps.length,
        gapsNewToday: gaps.filter((gap) => isToday(gap.firstSeenAt)).length,
        issues7d: health.issueCount,
        issuesToday: health.todayIssueCount,
      },
      cards: pageEntries.map((entry) => cardOf(entry.run, entry.brief, entry.task, askByRun.get(entry.run.id))),
      todos,
      stocks: stocks.slice(0, MAX_STOCKS),
      gaps,
      health,
      nextBefore: nextBefore ?? null,
    }
  }

  /** Same unbounded projection the page reads; the watcher must not miss a candidate. */
  async function openTodos(query = {}) {
    return todosFor(parseBoardQuery(query, now))
  }

  /**
   * One instrument's slice of the board for surfaces that are not the board page (the watchlist
   * detail header). Same aggregation as `board()`, minus cards / gaps / health, so the two views
   * cannot disagree about what is open or where it came from.
   */
  async function symbolView(query = {}) {
    const raw = typeof query.symbol === 'string' ? query.symbol.trim() : ''
    if (raw.length === 0 || raw.length > 40) {
      throw new BoardError('invalid_query', 'symbol 不能为空。')
    }
    const symbolKey = stockSymbolKey(raw)
    const parsed = parseBoardQuery({ days: '30', tz: query.tz }, now)
    const { entries, historyEntries } = await entriesFor(parsed)
    const todos = await todosFor(parsed, { entries, historyEntries })
    const active = todos.filter((item) => item.ackedAt === undefined && item.deferredAt === undefined
      && !todoExpired(item, parsed.to, parsed.timeZone))
    const firstSeen = firstSeenMaps(historyEntries)
    const stocks = aggregateStocks(entries, active, firstSeen.stocks, await watchlistRows())
    const matches = (candidate) => symbolKeyMatches(candidate, symbolKey)
    const stock = stocks.find((row) => matches(row.symbolKey))
    const related = active.filter((item) => matches(item.symbolKey ?? stockSymbolKey(item.symbol)))
    return {
      ok: true,
      generatedAt: iso(now()),
      range: { days: 30, from: parsed.from ?? null, to: parsed.to },
      symbolKey,
      symbol: stock?.symbol ?? raw,
      name: stock?.name ?? null,
      stock: stock === undefined ? null : {
        roles: stock.roles,
        note: stock.note ?? null,
        nextAt: stock.nextAt ?? null,
        firstSeenAt: stock.firstSeenAt,
        lastSeenAt: stock.lastSeenAt,
      },
      todoCount: related.length,
      todos: related.map(todoSummaryOf).slice(0, 12),
      sources: sourcesForSymbol(entries, matches),
    }
  }

  async function closeWatch(todoId, at) {
    const watches = await store.listTodoWatches()
    const watch = watches.find((entry) => entry.todoId === todoId)
    if (watch === undefined || watch.status === 'resolved') return
    const next = {
      ...watch,
      status: 'resolved',
      ...(watch.status === 'resolved' ? {} : { resolvedFrom: watch.status }),
      updatedAt: at,
    }
    delete next.handoffReason
    delete next.autoRequestedAt
    delete next.expiredReason
    await store.putTodoWatch(next)
  }

  async function promoteTodo(todoId) {
    const watches = await store.listTodoWatches()
    const watch = watches.find((entry) => entry.todoId === todoId)
    if (watch === undefined) {
      throw new BoardError('todo_not_tracked', '这条 TODO 没有跟踪记录，暂时不能转入收盘后核验。', 409)
    }
    if (watch.kind === 'confirm') {
      throw new BoardError('todo_auto_unsupported', '需要你确认的事项不能转入收盘后核验。', 409)
    }
    if (watch.kind !== 'verify') {
      throw new BoardError('todo_auto_unsupported', '这条 TODO 暂不支持收盘后核验。', 409)
    }
    const today = localPartsAt(now()).date
    const tracking = watch.status === 'tracking'
    if (watch.status === 'expired' || (!tracking && typeof watch.dueAt === 'string' && watch.dueAt < today)) {
      throw new BoardError('todo_expired', '这条 TODO 已过期，不能再转入自动核验。', 409)
    }
    if (isUsSymbol(watch.symbol)) {
      throw new BoardError('todo_auto_unsupported', '美股标的暂不支持自动核验。', 409)
    }
    if (watch.status === 'triggered') {
      throw new BoardError('todo_already_triggered', '这条条件已经触发，请直接确认或忽略。', 409)
    }
    const at = iso(now())
    const next = {
      ...watch,
      status: 'watching',
      autoRequestedAt: at,
      updatedAt: at,
      ...(tracking && (typeof watch.dueAt !== 'string' || watch.dueAt < today) ? { dueAt: today } : {}),
    }
    delete next.resolvedFrom
    delete next.handoffReason
    delete next.expiredReason
    delete next.trackedAt
    delete next.trackedUntil
    delete next.verdict
    delete next.evidence
    delete next.source
    delete next.evidenceRunId
    delete next.evidenceSessionId
    delete next.notifiedAt
    delete next.notifiedStatus
    await store.putTodoWatch(next)
    await clearRelatedDecisions(todoId)
    return { id: todoId, action: 'auto', status: 'watching', requestedAt: at }
  }

  async function trackTodo(todoId) {
    const watches = await store.listTodoWatches()
    const watch = watches.find((entry) => entry.todoId === todoId)
    if (watch === undefined) {
      throw new BoardError('todo_not_tracked', '这条 TODO 没有跟踪记录，暂时不能转为跟踪。', 409)
    }
    if (watch.status === 'expired') {
      throw new BoardError('todo_expired', '这条 TODO 已过期，不能再转为跟踪。', 409)
    }
    if (watch.status === 'triggered') {
      throw new BoardError('todo_already_triggered', '这条条件已经触发，不需要再跟踪。', 409)
    }
    const nowMs = now()
    const at = iso(nowMs)
    const trackedUntil = new Date(nowMs + TODO_TRACK_DAYS * 86_400_000).toISOString()
    const next = {
      ...watch,
      status: 'tracking',
      trackedAt: at,
      trackedUntil,
      updatedAt: at,
    }
    delete next.resolvedFrom
    delete next.autoRequestedAt
    delete next.handoffReason
    delete next.expiredReason
    delete next.verdict
    delete next.evidence
    delete next.source
    delete next.evidenceRunId
    delete next.evidenceSessionId
    delete next.notifiedAt
    delete next.notifiedStatus
    await store.putTodoWatch(next)
    await clearRelatedDecisions(todoId)
    return { id: todoId, action: 'track', status: 'tracking', trackedAt: at, trackedUntil }
  }

  /**
   * Recent user decisions joined back to the wording that produced them. The brief editor gets
   * this as data so it stops re-extracting asks the user already settled; the read side uses the
   * same identity rule to decide whether a later wording is still covered.
   */
  async function decisionMemory(input = {}) {
    const nowMs = typeof input.now === 'number' ? input.now : now()
    const acks = await store.listTodoAcks()
    if (acks.length === 0) return []
    const parsed = parseBoardQuery({ days: 'all' }, () => nowMs)
    const { historyEntries } = await entriesFor(parsed)
    const items = latestItemsByIds(historyEntries, acks.map((ack) => ack.todoId))
    const windowMs = TODO_DECISION_MEMORY_DAYS * 86_400_000
    const decisions = []
    for (const ack of acks) {
      const decidedMs = Date.parse(ack.confirmedAt)
      if (!Number.isFinite(decidedMs) || nowMs - decidedMs > windowMs) continue
      const item = items.get(ack.todoId)
      if (item === undefined) continue
      decisions.push({
        kind: item.kind,
        ...(item.symbol === undefined ? {} : { symbol: item.symbol }),
        title: item.title,
        ...(item.detail === undefined ? {} : { detail: item.detail }),
        ...(item.trigger === undefined ? {} : { trigger: item.trigger }),
        ...(item.dueAt === undefined ? {} : { dueAt: item.dueAt }),
        decision: ack.decision ?? 'confirmed',
        decidedAt: ack.confirmedAt,
      })
    }
    decisions.sort((left, right) => String(right.decidedAt).localeCompare(String(left.decidedAt)))
    return decisions
  }

  /**
   * Decisions about the same ask, not just the same version. Actions that change the user's mind
   * (reopen, hand back to the verifier) must lift all of them, or a sibling wording keeps the row
   * settled behind the user's back.
   */
  async function relatedDecisions(todoId) {
    const parsed = parseBoardQuery({ days: 'all' }, now)
    const { historyEntries } = await entriesFor(parsed)
    const acks = await store.listTodoAcks()
    const items = latestItemsByIds(historyEntries, [...acks.map((ack) => ack.todoId), todoId])
    const target = items.get(todoId) ?? itemFromTodoId(todoId)
    const ids = []
    for (const ack of acks) {
      const item = items.get(ack.todoId)
      const same = item !== undefined && target !== undefined
        ? asksMatch(item, target, { strict: true })
        : ack.todoId === todoId
      if (same) ids.push(ack.todoId)
    }
    return ids
  }

  async function clearRelatedDecisions(todoId) {
    const ids = await relatedDecisions(todoId)
    for (const id of ids) await store.clearTodoDecision(id)
    return ids
  }

  /**
   * Undo a decision: every wording the board folded into that ask becomes open again. A decision
   * is a guess about intent, so it must be reversible without waiting out the silence window.
   */
  async function reopenTodo(todoId) {
    const removed = await clearRelatedDecisions(todoId)
    if (removed.length === 0) {
      throw new BoardError('todo_not_decided', '这条 TODO 没有可撤回的决定。', 409)
    }
    const at = iso(now())
    for (const watch of await store.listTodoWatches()) {
      if (watch.status !== 'resolved' || !removed.includes(watch.todoId)) continue
      const next = {
        ...watch,
        status: 'needs_human',
        handoffReason: '你撤回了决定，这条需要重新处理。',
        updatedAt: at,
      }
      delete next.resolvedFrom
      delete next.autoRequestedAt
      delete next.expiredReason
      await store.putTodoWatch(next)
    }
    return { id: todoId, action: 'reopen', reopened: removed }
  }

  /** Confirmed facts are trusted prompt context for every run started in the next 24 hours. */
  async function confirmedFacts(input = {}) {
    const nowMs = typeof input.now === 'number' ? input.now : now()
    const acks = await store.listTodoAcks()
    const cutoff = nowMs - TODO_FACT_WINDOW_MS
    const recent = acks.filter((ack) => {
      if (ack.decision === 'deferred') return false
      if (typeof ack.fact !== 'string' || ack.fact.length === 0) return false
      const decidedMs = Date.parse(ack.confirmedAt)
      return Number.isFinite(decidedMs) && decidedMs <= nowMs && decidedMs > cutoff
    })
    if (recent.length === 0) return []
    const parsed = parseBoardQuery({ days: 'all' }, () => nowMs)
    const { historyEntries } = await entriesFor(parsed)
    const items = latestItemsByIds(historyEntries, recent.map((ack) => ack.todoId))
    const facts = []
    for (const ack of recent) {
      const item = items.get(ack.todoId)
      if (item === undefined) continue
      facts.push({
        title: item.title,
        fact: ack.fact,
        ...(item.symbol === undefined ? {} : { symbol: item.symbol }),
        confirmedAt: ack.confirmedAt,
      })
    }
    facts.sort((left, right) => String(left.confirmedAt).localeCompare(String(right.confirmedAt)))
    return facts
  }

  async function decideTodo(todoId, action, fact) {
    if (action === 'auto') return promoteTodo(todoId)
    if (action === 'track') return trackTodo(todoId)
    if (action === 'reopen') return reopenTodo(todoId)
    if (action !== 'confirm' && action !== 'defer') {
      throw new BoardError('invalid_action', '未知的 TODO 操作。', 400)
    }
    let cleanFact
    if (action === 'confirm') {
      cleanFact = typeof fact === 'string' ? fact.trim() : ''
      if (cleanFact.length === 0) throw new BoardError('fact_required', '请填写确认的事实。', 400)
      if (Array.from(cleanFact).length > 200) throw new BoardError('fact_too_long', '确认事实不能超过 200 个字符。', 400)
    }
    const decision = action === 'defer' ? 'deferred' : 'confirmed'
    const record = await store.decideTodo(todoId, decision, cleanFact)
    await closeWatch(todoId, record.confirmedAt)
    return {
      id: record.todoId,
      action,
      decision,
      decidedAt: record.confirmedAt,
      ...(cleanFact === undefined ? {} : { fact: cleanFact }),
    }
  }

  async function confirmTodo(todoId, fact) {
    const result = await decideTodo(todoId, 'confirm', fact)
    return { id: result.id, confirmedAt: result.decidedAt, fact: result.fact }
  }

  return { board, openTodos, symbolView, confirmTodo, decideTodo, decisionMemory, confirmedFacts }
}
