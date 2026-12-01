/**
 * Incremental sync: official share snapshots → storage, idempotent by `(code, trade_date)`.
 *
 * The desk must survive a closed GUI (no scheduler lease): every page open calls `ensureFresh`
 * and the work runs as one single-flight background task, resumable on the next call. Backfill is
 * request-bounded (SSE one call per trading day) and writes only pool codes; the full-market
 * snapshot is consumed for the new-listing queue, never stored row by row.
 */
import { INDEX_GROUPS, POOL, POOL_BY_CODE, POOL_CODES, thscodeOf, reviewScoreOf } from './etf-catalog.js'

/** Trading days of history; 252 ≈ one year and covers both 183-day SZSE windows. */
export const HORIZON_DAYS = 252
/** Page opens within this age reuse storage instead of re-hitting the exchanges. */
export const FRESH_MS = 8 * 3_600_000
/** A listing seen in an exchange snapshot but not in the pool needs a human decision, weekly is enough. */
const UNIVERSE_REFRESH_MS = 7 * 24 * 3_600_000
/** Only recent gaps are actionable; older holes are listings that had not launched yet. */
const GAP_WINDOW_DAYS = 30
const MAX_GAPS = 240
const MAX_PENDING = 60
const MAX_CONSECUTIVE_FAILURES = 3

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
    const existing = (code) => new Set((seriesMap.get(code)?.rows ?? []).map((row) => row[0]))

    const shCodes = POOL.filter((etf) => etf.exchange === 'SH').map((etf) => etf.code)
    const szCodes = POOL.filter((etf) => etf.exchange === 'SZ').map((etf) => etf.code)
    // The last two published days are always re-read: an evening snapshot is provisional and the
    // next morning confirms it, and that correction is the only reason `revisions` exists.
    const recent = (date) => date >= dateOf(now() - 2 * DAY_MS)
    const missingByCode = new Map()
    for (const code of POOL_CODES) {
      const have = existing(code)
      missingByCode.set(code, dates.filter((date) => !have.has(date) || recent(date)))
    }
    const sseDates = [...new Set(shCodes.flatMap((code) => missingByCode.get(code)))]
    const szPlans = szCodes
      .map((code) => ({ code, windows: szseWindows(missingByCode.get(code)) }))
      .filter((plan) => plan.windows.length > 0)

    const refreshUniverse = state.universe.length === 0 || now() - (state.lastRunAt || 0) > UNIVERSE_REFRESH_MS
    progress.total = sseDates.length + szPlans.reduce((sum, plan) => sum + plan.windows.length, 0) + POOL_CODES.length + INDEX_GROUPS.length + (refreshUniverse ? 2 : 0)
    progress.done = 0

    const gaps = []
    // `lastTradeDate` is the latest day whose shares were actually published; the trading calendar
    // already contains today's partial bar, which would otherwise look like "today is confirmed".
    let latestPublished = state.lastTradeDate ?? ''
    const gapRecent = (date) => date >= dateOf(now() - GAP_WINDOW_DAYS * DAY_MS)
    const shCodesByDate = new Map()

    phase = 'sse'
    let failures = 0
    for (const date of sseDates) {
      try {
        const rows = await upstream.sseSnapshot(date)
        markSource('sse')
        failures = 0
        if (rows.length === 0) {
          if (gapRecent(date)) gaps.push({ code: '*', date, reason: 'no_snapshot' })
        } else {
          const byCode = new Map(rows.map((row) => [row.fund_code, row]))
          shCodesByDate.set(date, byCode)
          if (date > latestPublished) latestPublished = date
          for (const code of shCodes) {
            const row = byCode.get(code)
            if (row === undefined) {
              if (gapRecent(date)) gaps.push({ code, date, reason: 'not_in_snapshot' })
              continue
            }
            const result = await store.putSeriesRows(code, [[date, row.shares, null]])
            count.revisions += result.revisions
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

    phase = 'szse'
    failures = 0
    for (const plan of szPlans) {
      for (const [start, end] of plan.windows) {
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
            const newest = incoming[incoming.length - 1][0]
            if (newest > latestPublished) latestPublished = newest
          }
        } catch (error) {
          markSource('szse', error)
          failures += 1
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

    const mergedGaps = dedupeGaps([...state.gaps.filter((gap) => gapRecent(gap.date)), ...gaps])
    const next = {
      lastRunAt: now(),
      lastTradeDate: latestPublished === '' ? null : latestPublished,
      backfill: { from: horizonStart, to: lastCal, done: progress.done, total: progress.total },
      gaps: mergedGaps,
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

  /** Page-open gate: only start when storage is stale or the last backfill did not finish. */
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
    if (!stale && !incomplete) return { running: false, skipped: true }
    return { ...run(), skipped: false }
  }

  return {
    ensureFresh,
    sync: run,
    snapshot: () => ({ running, phase, progress: { ...progress }, lastError }),
  }
}

function dedupeGaps(gaps) {
  const seen = new Set()
  const result = []
  for (const gap of gaps) {
    const key = `${gap.code}|${gap.date}|${gap.reason}`
    if (seen.has(key)) continue
    seen.add(key)
    result.push(gap)
  }
  result.sort((left, right) => right.date.localeCompare(left.date))
  return result.slice(0, MAX_GAPS)
}
