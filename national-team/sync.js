/**
 * Incremental sync: official share snapshots → storage, idempotent by `(code, trade_date)`, plus the
 * P2 disclosure passes (unit NAV, 汇金 anchor, institution share) and one turnover snapshot.
 *
 * The desk must survive a closed GUI (no scheduler lease): every page open calls `ensureFresh`
 * and the work runs as one single-flight background task, resumable on the next call. Backfill is
 * request-bounded (SSE one call per trading day) and writes only pool codes; the full-market
 * snapshot is consumed for the new-listing queue, never stored row by row.
 */
import { INDEX_GROUPS, POOL, POOL_BY_CODE, POOL_CODES, thscodeOf, reviewScoreOf } from './etf-catalog.js'
import { ANCHOR_REPORT, ANNUAL_REPORT_DATES, pickInstitutions, summarizeHolders } from './holders-metrics.js'
import { beijingParts } from './time.js'

/** Trading days of history; 252 ≈ one year and covers both 183-day SZSE windows. */
export const HORIZON_DAYS = 252
/** Page opens within this age reuse storage instead of re-hitting the exchanges. */
export const FRESH_MS = 8 * 3_600_000
/** How often an open app checks whether a scheduled slot has passed; the check itself is free. */
export const AUTO_SYNC_CHECK_MS = 10 * 60_000
/** Beijing weekday slots: 08:40 picks up the confirmed T-1 shares, 16:30 the provisional T-day shares. */
const AUTO_SYNC_SLOTS = [{ hour: 8, minute: 40 }, { hour: 16, minute: 30 }]
const pad2 = (value) => String(value).padStart(2, '0')

/**
 * Whether the latest passed weekday slot (Beijing) has not been synced yet. Missed slots collapse
 * into one run, and a run recorded after the slot start covers it.
 */
export function autoSyncDue(lastRunAt, nowMs) {
  const parts = beijingParts(nowMs)
  const weekday = new Date(`${parts.date}T00:00:00Z`).getUTCDay()
  if (weekday === 0 || weekday === 6) return false
  const minutes = parts.hour * 60 + parts.minute
  const passed = AUTO_SYNC_SLOTS.filter((slot) => minutes >= slot.hour * 60 + slot.minute)
  if (passed.length === 0) return false
  const slot = passed[passed.length - 1]
  const slotStart = Date.parse(`${parts.date}T${pad2(slot.hour)}:${pad2(slot.minute)}:00+08:00`)
  return !(Number.isFinite(lastRunAt) && lastRunAt >= slotStart)
}
/** A listing seen in an exchange snapshot but not in the pool needs a human decision, weekly is enough. */
const UNIVERSE_REFRESH_MS = 7 * 24 * 3_600_000
/** Only recent gaps are actionable; older holes are listings that had not launched yet. */
const GAP_WINDOW_DAYS = 30
const MAX_GAPS = 240
const MAX_PENDING = 60
const MAX_CONSECUTIVE_FAILURES = 3
/** Flush a bounded batch: one failed write then costs at most this many sessions, not a whole backfill. */
const SSE_BATCH_DATES = 20
/** 底仓/机构占比一年只变一两次：缓存一天，命中就不发请求。 */
export const HOLDERS_TTL_MS = 24 * 3_600_000
/** 报告日总份额回看窗口：报告日若不是交易日，深交所按「不晚于报告日」的最近一条取值。 */
const TOTAL_WINDOW_DAYS = 10
/** 收盘后再采信成交额快照：盘中抓到的只是半天的量，不能覆盖上一交易日的完整值。 */
const CLOSE_HOUR = 15

const DAY_MS = 86_400_000
const dateOf = (ms) => new Date(ms).toISOString().slice(0, 10)

/** Split missing dates into windows the SZSE report accepts (≤183 days per query). */
export function szseWindows(dates, maxSpanDays = 182) {
  const windows = []
  let start
  let end
  for (const date of [...dates].sort()) {
    if (start === undefined) {
      start = date
      end = date
      continue
    }
    const span = (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / DAY_MS
    if (span > maxSpanDays) {
      windows.push([start, end])
      start = date
    }
    end = date
  }
  if (start !== undefined) windows.push([start, end])
  return windows
}

/** New codes in the latest snapshot that the pool has never seen; ranked by name keywords only. */
export function newListings(rows, seen) {
  const found = []
  for (const row of rows) {
    if (seen.has(row.fund_code) || POOL_BY_CODE.has(row.fund_code)) continue
    found.push({ code: row.fund_code, name: row.fund_name, score: reviewScoreOf(row.fund_name) })
  }
  found.sort((left, right) => right.score - left.score || left.code.localeCompare(right.code))
  return found
}

export function createSync({ store, upstream, now = () => Date.now(), logger }) {
  let running = false
  let progress = { done: 0, total: 0 }
  let phase = 'idle'
  let lastError = null

  const log = (message) => {
    try {
      logger?.warn?.(`capital-national-team: ${message}`)
    } catch {
      // A logger that throws must not take the sync down.
    }
  }

  const count = { revisions: 0 }
  const sourceStatus = new Map()

  function markSource(name, error) {
    const current = sourceStatus.get(name) ?? { name, lastOkAt: null, lastError: null }
    if (error === undefined) {
      sourceStatus.set(name, { name, lastOkAt: now(), lastError: null })
      return
    }
    sourceStatus.set(name, { ...current, lastError: String(error instanceof Error ? error.message : error).slice(0, 200) })
  }

  async function doRun({ horizonDays = HORIZON_DAYS } = {}) {
    phase = 'calendar'
    count.revisions = 0
    const calendar = await upstream.tradingCalendar()
    markSource('tencent')
    if (calendar.length === 0) throw new Error('trading calendar is empty')
    const lastCal = calendar[calendar.length - 1]
    const horizonStart = calendar[Math.max(0, calendar.length - horizonDays)]
    const dates = calendar.filter((date) => date >= horizonStart && date <= lastCal)

    const state = await store.readState()
    const seriesMap = await store.readAllSeries()
    const navMap = await store.readAllNav()
    const calibration = await store.readCalibration()
    const existing = (code) => new Set((seriesMap.get(code)?.rows ?? []).map((row) => row[0]))
    // Gap resolution needs the whole run's writes, including rows persisted after this snapshot was read.
    const knownRows = new Set()
    for (const code of POOL_CODES) for (const row of seriesMap.get(code)?.rows ?? []) knownRows.add(`${code}|${row[0]}`)

    const shCodes = POOL.filter((etf) => etf.exchange === 'SH').map((etf) => etf.code)
    const szCodes = POOL.filter((etf) => etf.exchange === 'SZ').map((etf) => etf.code)
    // The trading calendar already carries today's partial bar, so "recent" must be measured from
    // the last published session, not wall-clock days: a Friday evening snapshot is confirmed on
    // Monday morning, and a weekend/holiday must not produce a request for an unpublished session.
    const today = beijingParts(now()).date
    const gapRecent = (date) => date >= dateOf(now() - GAP_WINDOW_DAYS * DAY_MS)
    const beforeToday = dates.filter((date) => date < today)
    // Eligible requests always end at the latest completed calendar session. Pinning this to the
    // stored `lastTradeDate` froze the feed on the first synced session forever: a new completed
    // session was never in `published`, so it could never be requested or recorded as a gap.
    const cutoff = beforeToday.at(-1) ?? ''
    const published = dates.filter((date) => date <= cutoff)
    const recentDates = new Set(published.slice(-2))
    const recent = (date) => recentDates.has(date)
    // A gap dated after the last confirmed session would otherwise never be requested again, so it
    // could never be resolved. Retry recent gap dates that are still inside the calendar window.
    const retryDates = new Set([...published, ...state.gaps
      .filter((gap) => gapRecent(gap.date) && gap.date < today && dates.includes(gap.date))
      .map((gap) => gap.date)])
    const missingByCode = new Map()
    for (const code of POOL_CODES) {
      const have = existing(code)
      missingByCode.set(code, [...retryDates].filter((date) => !have.has(date) || recent(date)))
    }
    // Newest first: a first-run backfill must land the latest session in its first batch so the
    // page has something current to show while the rest of the year fills in behind it.
    const sseDates = [...new Set(shCodes.flatMap((code) => missingByCode.get(code)))].sort((left, right) => right.localeCompare(left))
    const szPlans = szCodes
      .map((code) => ({ code, windows: szseWindows(missingByCode.get(code)) }))
      .filter((plan) => plan.windows.length > 0)

    const refreshUniverse = state.universe.length === 0 || now() - (state.lastRunAt || 0) > UNIVERSE_REFRESH_MS
    // 凭据缺失时整段跳过，而不是让 40 次必然失败的调用把 sources 刷满。
    const fuyaoReady = await upstream.holdersCredential()
    const holdersIncomplete = calibration !== null
      && (calibration.entries ?? []).some((entry) => entry.holdersFailed === true || entry.institutionsFailed === true)
    const holdersDue = fuyaoReady && (calibration === null || now() - (calibration.capturedAt || 0) > HOLDERS_TTL_MS || holdersIncomplete)
    const missingTotalDates = holdersDue
      ? ANNUAL_REPORT_DATES.filter((date) => calibration?.totals?.[date] === undefined)
      : []
    const holdersCalls = holdersDue ? POOL_CODES.length * 2 + missingTotalDates.length + missingTotalDates.length * szCodes.length : 0
    progress.total = sseDates.length + szPlans.reduce((sum, plan) => sum + plan.windows.length, 0) + POOL_CODES.length + INDEX_GROUPS.length + (refreshUniverse ? 2 : 0) + holdersCalls
    progress.done = 0

    const gaps = []
    // `lastTradeDate` is the latest day whose shares were actually published; the trading calendar
    // already contains today's partial bar, which would otherwise look like "today is confirmed".
    let latestPublished = state.lastTradeDate ?? ''
    const buffered = new Map(shCodes.map((code) => [code, []]))
    const bufferedDates = []
    const flushShares = async () => {
      for (const code of shCodes) {
        const incoming = buffered.get(code)
        if (incoming.length === 0) continue
        const result = await store.putSeriesRows(code, incoming)
        count.revisions += result.revisions
        for (const row of incoming) knownRows.add(`${code}|${row[0]}`)
      }
      for (const date of bufferedDates) if (date > latestPublished) latestPublished = date
    }
    const clearBuffer = () => {
      for (const code of shCodes) buffered.get(code).length = 0
      bufferedDates.length = 0
    }
    const markBufferedGaps = () => {
      for (const date of bufferedDates) if (gapRecent(date)) gaps.push({ code: '*', date, reason: 'fetch_failed' })
    }

    phase = 'sse'
    let failures = 0
    for (const date of sseDates) {
      try {
        let rows = await upstream.sseSnapshot(date)
        markSource('sse')
        failures = 0
        if (rows.length === 0) {
          // A session's snapshot can publish minutes after the calendar flags it as a trading day;
          // confirm once before turning a transient empty read into a user-visible gap.
          rows = await upstream.sseSnapshot(date)
          markSource('sse')
        }
        if (rows.length === 0) {
          if (gapRecent(date)) gaps.push({ code: '*', date, reason: 'no_snapshot' })
        } else {
          const byCode = new Map(rows.map((row) => [row.fund_code, row]))
          bufferedDates.push(date)
          for (const code of shCodes) {
            const row = byCode.get(code)
            if (row === undefined) {
              if (gapRecent(date)) gaps.push({ code, date, reason: 'not_in_snapshot' })
              continue
            }
            buffered.get(code).push([date, row.shares, null])
          }
          if (bufferedDates.length >= SSE_BATCH_DATES) {
            try {
              await flushShares()
            } catch (error) {
              markSource('sse', error)
              markBufferedGaps()
              failures += 1
              log(`SSE 写入失败：${error instanceof Error ? error.message : String(error)}`)
            } finally {
              clearBuffer()
            }
            if (failures >= MAX_CONSECUTIVE_FAILURES) {
              log(`SSE 连续 ${failures} 次失败，本轮停止抓取`)
              break
            }
          }
        }
      } catch (error) {
        markSource('sse', error)
        failures += 1
        if (gapRecent(date)) gaps.push({ code: '*', date, reason: 'fetch_failed' })
        if (failures >= MAX_CONSECUTIVE_FAILURES) {
          log(`SSE 连续 ${failures} 次失败，本轮停止抓取：${error instanceof Error ? error.message : String(error)}`)
          break
        }
      }
      progress.done += 1
    }
    // An early break must still persist the sessions already fetched successfully.
    try {
      await flushShares()
    } catch (error) {
      markSource('sse', error)
      markBufferedGaps()
      log(`SSE 写入失败：${error instanceof Error ? error.message : String(error)}`)
    } finally {
      clearBuffer()
    }

    phase = 'szse'
    failures = 0
    for (const plan of szPlans) {
      // Newest window first for the same reason as SSE dates: recent sessions must land early.
      for (const [start, end] of [...plan.windows].reverse()) {
        const requested = dates.filter((date) => date >= start && date <= end)
        try {
          const result = await upstream.szseHistory(plan.code, start, end)
          markSource('szse')
          failures = 0
          const incoming = result.rows
            .filter((row) => row.shares > 0)
            .map((row) => [row.trade_date, row.shares, null])
          if (incoming.length > 0) {
            const written = await store.putSeriesRows(plan.code, incoming)
            count.revisions += written.revisions
            for (const [date] of incoming) knownRows.add(`${plan.code}|${date}`)
            const newest = incoming[incoming.length - 1][0]
            if (newest > latestPublished) latestPublished = newest
          }
          const returned = new Set(incoming.map(([date]) => date))
          for (const date of requested) {
            if (!returned.has(date) && gapRecent(date)) gaps.push({ code: plan.code, date, reason: 'not_disclosed' })
          }
        } catch (error) {
          markSource('szse', error)
          failures += 1
          for (const date of requested) {
            if (gapRecent(date)) gaps.push({ code: plan.code, date, reason: 'fetch_failed' })
          }
          if (failures >= MAX_CONSECUTIVE_FAILURES) {
            log(`SZSE 连续 ${failures} 次失败，本轮停止抓取：${error instanceof Error ? error.message : String(error)}`)
            break
          }
        }
        progress.done += 1
      }
    }

    // Closes come from one unadjusted daily series per code; adjusted prices would move past closes.
    phase = 'closes'
    for (const etf of POOL) {
      try {
        const closes = await upstream.closes(thscodeOf(etf))
        markSource('tencent')
        await store.putCloses(etf.code, closes)
      } catch (error) {
        markSource('tencent', error)
      }
      progress.done += 1
    }

    // Unit NAV is the preferred 金额 price basis; it only backfills once, then tracks the latest date.
    if (fuyaoReady) {
      const navTarget = latestPublished === '' ? cutoff : latestPublished
      const navNeeded = POOL.filter((etf) => {
        const rows = navMap.get(etf.code)?.rows ?? []
        return rows.length === 0 || rows[rows.length - 1][0] < navTarget
      })
      progress.total += navNeeded.length
      phase = 'nav'
      for (const etf of navNeeded) {
        try {
          const stored = navMap.get(etf.code)?.rows ?? []
          // Two years on the first pass: the share window is 252 trading days and one calendar year
          // would leave the first weeks without NAV, silently dropping the whole page to close basis.
          const pairs = stored.length === 0
            ? await upstream.navRange(thscodeOf(etf), 'twoyear')
            : await upstream.navLatest(thscodeOf(etf))
          markSource('fuyao')
          if (pairs.length > 0) await store.putNavRows(etf.code, pairs)
        } catch (error) {
          markSource('fuyao', error)
        }
        progress.done += 1
      }
    }

    phase = 'indices'
    for (const group of INDEX_GROUPS) {
      try {
        const rows = await upstream.indexSeries(group.indexCode)
        markSource('tencent')
        await store.putIndexSeries(group.indexCode, rows)
      } catch (error) {
        markSource('tencent', error)
      }
      progress.done += 1
    }

    // 底仓与机构占比：披露期数据，缓存到期才重取；排名报告期的份额单位已在 holders-metrics 校准。
    if (holdersDue) {
      phase = 'holders'
      const entries = []
      let failure = null
      let okCount = 0
      for (const etf of POOL) {
        try {
          const rows = await upstream.topHolders(thscodeOf(etf))
          markSource('fuyao')
          okCount += 1
          entries.push({
            code: etf.code,
            reports: summarizeHolders(rows),
            institutions: { asOf: null, insPositionPct: null },
            holdersFailed: false,
            institutionsFailed: false,
          })
        } catch (error) {
          markSource('fuyao', error)
          failure = failure ?? failureReasonOf(error)
          entries.push({
            code: etf.code,
            reports: [],
            institutions: { asOf: null, insPositionPct: null },
            holdersFailed: true,
            institutionsFailed: false,
          })
        }
        progress.done += 1
      }
      for (const entry of entries) {
        try {
          const rows = await upstream.institutions(`${entry.code}.${POOL_BY_CODE.get(entry.code)?.exchange ?? 'SH'}`)
          markSource('fuyao')
          okCount += 1
          entry.institutions = pickInstitutions(rows)
        } catch (error) {
          markSource('fuyao', error)
          failure = failure ?? failureReasonOf(error)
          entry.institutionsFailed = true
        }
        progress.done += 1
      }
      const totals = { ...(calibration?.totals ?? {}) }
      for (const date of missingTotalDates) {
        try {
          const snapshot = await upstream.sseSnapshot(date)
          markSource('sse')
          const byCode = new Map(snapshot.map((row) => [row.fund_code, row.shares]))
          const day = { ...(totals[date] ?? {}) }
          for (const code of shCodes) {
            const shares = byCode.get(code)
            if (Number.isFinite(shares) && shares > 0) day[code] = shares
          }
          totals[date] = day
        } catch (error) {
          markSource('sse', error)
        }
        progress.done += 1
        for (const code of szCodes) {
          try {
            const start = dateOfOffset(date, -TOTAL_WINDOW_DAYS)
            const result = await upstream.szseHistory(code, start, date)
            markSource('szse')
            let row
            for (const item of result.rows) {
              if (item.trade_date > date) continue
              if (row === undefined || item.trade_date > row.trade_date) row = item
            }
            if (row !== undefined && row.shares > 0) {
              totals[date] = { ...(totals[date] ?? {}), [code]: row.shares }
            }
          } catch (error) {
            markSource('szse', error)
          }
          progress.done += 1
        }
      }
      // A pass where every request failed must not look like a fresh cache: the next open retries.
      if (okCount > 0) {
        await store.putCalibration({
          capturedAt: now(),
          anchorReport: ANCHOR_REPORT,
          reason: failure,
          totals,
          entries,
        })
      }
    }

    // 成交额只有一个快照，没有历史能力：只在收盘后采信完整值，且只保留最新一期。
    phase = 'quotes'
    progress.total += 1
    try {
      const rows = await upstream.quotes(POOL.map((etf) => thscodeOf(etf)))
      markSource('tencent')
      const dates = new Set(rows.map((row) => row.tradeDate).filter((date) => date !== null))
      const tradeDate = dates.size === 1 ? [...dates][0] : null
      const stamp = beijingParts(now())
      if (tradeDate !== null && (tradeDate < stamp.date || stamp.hour >= CLOSE_HOUR)) {
        const amountByCode = {}
        for (const row of rows) {
          if (row.tradeDate !== tradeDate) continue
          amountByCode[row.code] = row.amountYuan === null ? null : row.amountYuan
        }
        await store.putQuotes({ tradeDate, capturedAt: now(), amountByCode })
      }
    } catch (error) {
      markSource('tencent', error)
    }
    progress.done += 1

    let pending = state.pending
    let universe = state.universe
    if (refreshUniverse) {
      phase = 'universe'
      try {
        const snapshot = await upstream.sseSnapshot()
        markSource('sse')
        const codes = new Set([...state.universe, ...snapshot.map((row) => row.fund_code)])
        const additions = newListings(snapshot, new Set(state.universe))
        pending = [...additions.map((row) => ({ code: row.code, name: row.name, firstSeenAt: now() })), ...state.pending]
          .filter((row, index, list) => list.findIndex((item) => item.code === row.code) === index)
          .slice(0, MAX_PENDING)
        universe = [...codes].sort()
      } catch (error) {
        markSource('sse', error)
      }
      progress.done += 1
      try {
        const rows = await upstream.szseSnapshot()
        markSource('szse')
        const codes = new Set([...universe, ...rows.map((row) => row.fund_code)])
        const additions = newListings(rows, new Set(universe))
        pending = [...additions.map((row) => ({ code: row.code, name: row.name, firstSeenAt: now() })), ...pending]
          .filter((row, index, list) => list.findIndex((item) => item.code === row.code) === index)
          .slice(0, MAX_PENDING)
        universe = [...codes].sort()
      } catch (error) {
        markSource('szse', error)
      }
      progress.done += 1
    }

    // A gap clears once its shares land; otherwise one transient empty read stays visible for 30 days.
    // A '*' gap needs every SH code, so a partial write cannot be mistaken for recovery.
    const gapResolved = (gap) => gap.code === '*'
      ? shCodes.every((code) => knownRows.has(`${code}|${gap.date}`))
      : knownRows.has(`${gap.code}|${gap.date}`)
    const keptGaps = state.gaps.filter((gap) => gapRecent(gap.date) && !gapResolved(gap))
    // Fresh observations win over a stale reason for the same (code, date); resolved gaps never render.
    const mergedGaps = dedupeGaps([...gaps, ...keptGaps].filter((gap) => gapRecent(gap.date) && !gapResolved(gap)))
    const next = {
      lastRunAt: now(),
      lastTradeDate: latestPublished === '' ? null : latestPublished,
      backfill: { from: horizonStart, to: cutoff, done: progress.done, total: progress.total },
      gaps: mergedGaps,
      calendar: dates,
      revisions: state.revisions + count.revisions,
      universe,
      pending,
      sources: [...sourceStatus.values()],
    }
    await store.putState(next)
    phase = 'idle'
    return { ok: true, revisions: count.revisions, gaps: mergedGaps.length }
  }

  function run(options) {
    if (running) return { running: true }
    running = true
    phase = 'starting'
    doRun(options)
      .then((result) => {
        lastError = null
        return result
      })
      .catch((error) => {
        lastError = error instanceof Error ? error.message : String(error)
        phase = 'error'
        log(`同步失败：${lastError}`)
        return { ok: false, error: lastError }
      })
      .finally(() => {
        running = false
        progress = { ...progress }
      })
    return { running: true }
  }

  /**
   * P2 caches are empty on the first open after an upgrade, while `lastRunAt` is still fresh inside
   * the 8h window — without this gate the anchor and NAV would stay empty until the next window.
   * Only "never fetched at all" counts: partial results are retried by the normal freshness gate,
   * otherwise a genuinely absent fund (or an intraday turnover snapshot) would force a sync per open.
   */
  async function p2CachesEmpty() {
    try {
      // 没有密钥就永远补不上：再触发只会让每次打开页面都白跑一轮行情请求。
      if (!(await upstream.holdersCredential())) return false
      if ((await store.readCalibration()) === null) return true
      return (await store.readAllNav()).size === 0
    } catch {
      return false
    }
  }

  /** Page-open gate: only start when storage is stale, the last backfill did not finish, or P2 caches are empty. */
  async function ensureFresh(maxAgeMs = FRESH_MS) {
    if (running) return { running: true, skipped: false }
    let state
    try {
      state = await store.readState()
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
      return { running: false, skipped: true }
    }
    const stale = state.lastRunAt === 0 || now() - state.lastRunAt > maxAgeMs
    const incomplete = state.backfill.done < state.backfill.total
    if (!stale && !incomplete && !(await p2CachesEmpty())) return { running: false, skipped: true }
    return { ...run(), skipped: false }
  }

  return {
    ensureFresh,
    sync: run,
    snapshot: () => ({ running, phase, progress: { ...progress }, lastError }),
  }
}

/** Capability errors carry a stable code; only a missing key becomes a page-facing reason. */
function failureReasonOf(error) {
  return error?.code === 'credential_missing' ? 'credential_missing' : 'upstream_failed'
}

function dateOfOffset(date, days) {
  const stamp = Date.parse(`${date}T00:00:00Z`)
  if (!Number.isFinite(stamp)) return date
  return new Date(stamp + days * DAY_MS).toISOString().slice(0, 10)
}

function dedupeGaps(gaps) {
  const seen = new Set()
  const result = []
  for (const gap of gaps) {
    const key = `${gap.code}|${gap.date}`
    if (seen.has(key)) continue
    seen.add(key)
    result.push(gap)
  }
  result.sort((left, right) => right.date.localeCompare(left.date))
  return result.slice(0, MAX_GAPS)
}
