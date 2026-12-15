/**
 * Read model for the national-team page. Nothing here writes storage or fetches upstream.
 *
 * `asOf` is the latest trading day whose coverage is at least 60% of the pool; a day the exchanges
 * have not published yet must not become a 0-amount bar, and a day with three of twenty funds
 * reported must not look like a market-wide outflow. Amounts run on one price basis per response
 * (NAV when the whole window has it, else the unadjusted close) so a series never mixes calibers.
 */
import { INDEX_GROUPS, INDEX_CODE_BY_NAME, POOL, POOL_CODES } from './etf-catalog.js'
import {
  breadth,
  buildFlows,
  cumulate,
  extremeDays,
  flowPercentiles,
  indexChange,
  persistence,
  strength,
  strengthLabel,
  summarize,
  tail,
  TRADING_WINDOW,
  windowSums,
} from './flow-metrics.js'
import { ANCHOR_REPORT, anchorOf, explainOf, reductionFloorOf, reportPct } from './holders-metrics.js'
import { beijingParts } from './time.js'

export const RANGES = ['3m', '6m', '1y']
const RANGE_DAYS = { '3m': 63, '6m': 126, '1y': 252 }
/** Headline-card lookback: fixed, so the range tabs can only re-scale the two charts. */
const METRIC_DAYS = 120
/** Percentile window plus enough lead-in for the 20-day sums to have a full sample. */
const PERCENTILE_DAYS = 252
const PERCENTILE_LOOKBEHIND = PERCENTILE_DAYS + 20
const MIN_COVERAGE_RATIO = 0.6
/** The T-day snapshot published in the evening is provisional until the next morning. */
const PROVISIONAL_HOUR = 15
/** Detail-page matrix: 10 sessions × the pool. */
const MATRIX_DAYS = 10
const RECENT_DIVERGENCE_DAYS = 5
const BENCHMARK_INDEX = '沪深300'

const ratio = (numerator, denominator) => {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) return null
  return numerator / denominator
}

const pct = (value) => (value === null ? null : Math.round(value * 1000) / 10)
const round2 = (value) => (value === null || !Number.isFinite(value) ? null : Math.round(value * 100) / 100)

export function createService({ store, sync, now = () => Date.now(), holderCredential = null }) {
  const syncState = () => (typeof sync?.snapshot === 'function' ? sync.snapshot() : { running: false, phase: 'idle', progress: { done: 0, total: 0 }, lastError: null })

  /** A union of stored rows would compress an unpublished session and bridge its neighbouring deltas. */
  const datesOf = (state, rowsByCode) => {
    const dateSet = new Set()
    for (const rows of rowsByCode.values()) for (const row of rows) dateSet.add(row[0])
    return Array.isArray(state.calendar) && state.calendar.length > 0
      ? [...new Set(state.calendar)].sort()
      : [...dateSet].sort()
  }

  /** Storage is read on every call: the page polls while backfilling and must see progress. */
  async function load() {
    const [state, seriesMap, indexMap, navMap, calibration, quotes] = await Promise.all([
      store.readState(),
      store.readAllSeries(),
      store.readAllIndices(),
      store.readAllNav(),
      store.readCalibration(),
      store.readQuotes(),
    ])
    const rowsByCode = new Map()
    for (const code of POOL_CODES) rowsByCode.set(code, seriesMap.get(code)?.rows ?? [])
    const navByCode = new Map()
    for (const [code, value] of navMap.entries()) navByCode.set(code, new Map(value.rows ?? []))
    return { state, rowsByCode, indexMap, navByCode, calibration, quotes, dates: datesOf(state, rowsByCode) }
  }

  const rowAt = (rows, date) => (date === null ? undefined : rows.find((row) => row[0] === date))

  /** Latest admissible trading day; `null` when nothing is stored yet. */
  function resolveAsOf(rowsByCode, dates) {
    const minCoverage = Math.ceil(POOL_CODES.length * MIN_COVERAGE_RATIO)
    for (let index = dates.length - 1; index >= 0; index -= 1) {
      const date = dates[index]
      let covered = 0
      for (const code of POOL_CODES) if (rowAt(rowsByCode.get(code) ?? [], date) !== undefined) covered += 1
      if (covered >= minCoverage) return { asOf: date, covered }
    }
    return { asOf: null, covered: 0 }
  }

  /**
   * One basis for the whole response: NAV only when every pool member has it on every date of the
   * window the response covers, otherwise the unadjusted close. A partial NAV would silently mix
   * two price calibers inside one series (design §3.7.6).
   */
  function resolveBasis(dates, navByCode) {
    if (navByCode.size === 0 || dates.length === 0) return 'close'
    for (const code of POOL_CODES) {
      const byDate = navByCode.get(code)
      if (byDate === undefined) return 'close'
      for (const date of dates) if (!byDate.has(date)) return 'close'
    }
    return 'nav'
  }

  const priceOverrideOf = (navByCode) => (code, date) => navByCode.get(code)?.get(date) ?? null

  /** Window shared by `overview` and `series` so both answers run on the same price basis. */
  const basisWindowOf = (dates, at) => dates.slice(Math.max(0, at - PERCENTILE_LOOKBEHIND), at + 1)

  function holderNoteOf(etf, calibration, row) {
    const entry = calibration?.entries?.find((item) => item.code === etf.code) ?? null
    const reports = entry?.reports ?? []
    const anchorReport = reports.find((item) => item.report === calibration?.anchorReport) ?? reports[reports.length - 1] ?? null
    const holdShare = anchorReport?.holdShare ?? null
    const anchor = anchorOf(holdShare, row === undefined ? null : row[1])
    return {
      report: anchorReport?.report ?? null,
      share: holdShare,
      ratePct: anchorReport?.ratePct ?? null,
      currentPct: anchor.pct,
      anchored: anchor.anchored,
      note: anchor.note,
      reductionFloorShares: reductionFloorOf(holdShare, row === undefined ? null : row[1]),
    }
  }

  async function overview(rangeParam) {
    const range = RANGES.includes(rangeParam) ? rangeParam : '3m'
    const stamp = now()
    const { state, rowsByCode, indexMap, navByCode, calibration, quotes, dates } = await load()
    const { asOf, covered } = resolveAsOf(rowsByCode, dates)
    const coverage = {
      n: covered,
      total: POOL_CODES.length,
      missing: POOL_CODES.filter((code) => rowAt(rowsByCode.get(code) ?? [], asOf ?? '') === undefined),
    }
    if (asOf === null) {
      const running = syncState().running
      return {
        asOf: null,
        lastSyncAt: state.lastRunAt,
        state: running ? 'backfilling' : 'empty',
        progress: syncState().progress,
        coverage,
        basis: 'close',
        provisional: false,
        revisions: state.revisions,
        range: { param: range, from: null, to: null, days: 0 },
        direction: null,
        series: { dates: [], net: [], cum: [] },
        groups: [],
        etfs: [],
        matrix: { dates: [], codes: POOL_CODES, net: [] },
        extremes: [],
        basisNote: null,
        pending: state.pending.slice(0, 20),
        quoteAsOf: null,
        meta: { asOf: null, capturedAt: stamp, coverage, priceBasis: 'close', provisional: false, quoteAsOf: null },
      }
    }

    const at = dates.indexOf(asOf)
    const chartDays = RANGE_DAYS[range]
    const basis = resolveBasis(basisWindowOf(dates, at), navByCode)
    const priceOf = basis === 'nav' ? priceOverrideOf(navByCode) : null
    // One extra anchor day so the window's first bar has a previous close to subtract.
    const workingDates = dates.slice(Math.max(0, at - Math.max(chartDays, PERCENTILE_LOOKBEHIND)), at + 1)
    const built = buildFlows(POOL_CODES, rowsByCode, workingDates, priceOf)
    const metricFlows = built.flows.length > 1 ? built.flows.slice(1) : []
    const flows = metricFlows.slice(-chartDays)
    // Attach per-code amounts for group slices without rebuilding the alignment.
    for (const flow of metricFlows) {
      const index = workingDates.indexOf(flow.date)
      const perCode = new Map()
      if (index > 0) {
        for (const code of POOL_CODES) {
          const amount = built.byCode.get(code)?.get(flow.date)
          if (amount !== undefined) perCode.set(code, amount)
        }
      }
      flow.byCode = perCode
    }

    const live = syncState()
    const local = beijingParts(stamp)
    const provisional = asOf === local.date && local.hour >= PROVISIONAL_HOUR
    const today = metricFlows.at(-1)
    const totals = summarize([today].filter(Boolean))
    const sums = windowSums(metricFlows)
    const breadthToday = breadth([...((today?.byCode ?? new Map()).values())])
    const strengthRatio = strength(metricFlows)
    // 「连续 N 日」 is a property of the data, not of the selected chart range.
    const persistenceState = persistence(tail(metricFlows, METRIC_DAYS))
    const previousDate = at > 0 ? dates[at - 1] : null
    const percentiles = flowPercentiles(metricFlows)
    // One pass per group: today's buy/sell/breadth plus the multi-day sums shared by cards and table.
    const groupStats = INDEX_GROUPS.map((group) => {
      const codes = POOL.filter((etf) => etf.index === group.index).map((etf) => etf.code)
      const codeSet = new Set(codes)
      const groupFlows = metricFlows.map((flow) => {
        let net = 0
        let covered = 0
        for (const [code, amount] of flow.byCode ?? []) {
          if (!codeSet.has(code)) continue
          net += amount
          covered += 1
        }
        return { ...flow, net, covered }
      })
      const amounts = [...(today?.byCode ?? new Map()).entries()]
        .filter(([code]) => codeSet.has(code))
        .map(([, amount]) => amount)
      // A group with no reported member on the asOf day is `null`, not 0: the page must show a gap,
      // not a flat day. Multi-day sums stay numeric because earlier days may still be covered.
      const groupCovered = amounts.length > 0
      const buy = groupCovered ? amounts.reduce((sum, amount) => (amount > 0 ? sum + amount : sum), 0) : null
      const net = groupCovered ? amounts.reduce((sum, amount) => sum + amount, 0) : null
      const windowNet = windowSums(groupFlows)
      // Same session on both legs: 「指数当日收益符号 vs 池净额符号」, never the chart window.
      const groupIndexRows = indexMap.get(group.indexCode)?.rows ?? []
      const change = indexChange(groupIndexRows, previousDate ?? asOf, asOf)
      // Same rule as the headline divergence, applied to each of the last five sessions for this group.
      const recent = { misaligned: 0, sampled: 0 }
      for (const flow of tail(groupFlows, RECENT_DIVERGENCE_DAYS)) {
        if (flow.covered === 0 || flow.net === 0) continue
        const at = dates.indexOf(flow.date)
        const before = at > 0 ? dates[at - 1] : null
        const dayChange = before === null ? null : indexChange(groupIndexRows, before, flow.date)
        if (dayChange === null) continue
        recent.sampled += 1
        const aligned = flow.net > 0 ? dayChange >= 0 : dayChange <= 0
        if (!aligned) recent.misaligned += 1
      }
      return {
        index: group.index,
        count: codes.length,
        covered: amounts.length,
        net,
        buy,
        sell: net === null ? null : net - buy,
        inflow: groupCovered ? amounts.filter((amount) => amount > 0).length : null,
        cum5: windowNet['5d'],
        cum20: windowNet['20d'],
        cum60: windowNet['60d'],
        indexChgPct: change,
        percentile: flowPercentiles(groupFlows),
        recent,
      }
    })
    const divergenceRecent = groupStats.reduce(
      (total, group) => ({ count: total.count + group.recent.misaligned, sample: total.sample + group.recent.sampled }),
      { count: 0, sample: 0 },
    )
    const benchmarkIndexCode = INDEX_GROUPS.find((group) => group.index === BENCHMARK_INDEX)?.indexCode ?? null
    const benchmarkRows = benchmarkIndexCode === null ? [] : indexMap.get(benchmarkIndexCode)?.rows ?? []

    // Only real disagreements are listed; the card reads 有/无 from this array.
    const divergence = groupStats
      .filter((group) => group.net !== null && group.net !== 0 && group.indexChgPct !== null)
      .map((group) => {
        const direction = group.net > 0 ? 'inflow' : 'outflow'
        const aligned = direction === 'inflow' ? group.indexChgPct >= 0 : group.indexChgPct <= 0
        return { index: group.index, flow: group.net, indexChgPct: group.indexChgPct, aligned }
      })
      .filter((item) => item.aligned === false)

    const groups = groupStats.map((group) => ({
      index: group.index,
      count: group.count,
      covered: group.covered,
      net: group.net,
      buy: group.buy,
      sell: group.sell,
      inflow: group.inflow,
      cum5: group.cum5,
      cum20: group.cum20,
      cum60: group.cum60,
      percentile: group.percentile,
    }))

    const etfs = POOL.map((etf) => {
      const rows = rowsByCode.get(etf.code) ?? []
      const row = rowAt(rows, asOf)
      const quote = quotes !== null && quotes.tradeDate === asOf ? quotes.amountByCode?.[etf.code] : undefined
      // 成交额 has no history capability: only the snapshot whose session equals `asOf` is shown.
      const amount = Number.isFinite(quote) ? quote : null
      const holder = holderNoteOf(etf, calibration, row)
      const codeFlows = metricFlows
        .filter((flow) => flow.byCode?.has(etf.code))
        .map((flow) => ({ net: flow.byCode.get(etf.code), covered: 1 }))
      const percentile = flowPercentiles(codeFlows)
      if (row === undefined) {
        return {
          code: etf.code, name: etf.name, index: etf.index,
          shares: null, deltaShares: null, net: null, flowRatePct: null, scale: null,
          close: null, chgPct: null, amount, holder, percentile, asOf, gap: true,
        }
      }
      const previous = at > 0 ? rowAt(rows, dates[at - 1]) : undefined
      const close = row[2]
      const price = basis === 'nav' ? (navByCode.get(etf.code)?.get(asOf) ?? null) : close
      const deltaShares = previous === undefined ? null : row[1] - previous[1]
      const netAmount = deltaShares === null || price === null ? null : Math.round(deltaShares * price)
      const flowRate = previous === undefined ? null : ratio(deltaShares, previous[1])
      const change = previous === undefined || previous[2] === null || close === null ? null : (close / previous[2]) - 1
      return {
        code: etf.code,
        name: etf.name,
        index: etf.index,
        shares: row[1],
        deltaShares,
        net: netAmount,
        flowRatePct: pct(flowRate),
        scale: close === null ? null : Math.round(row[1] * close),
        close,
        chgPct: pct(change),
        amount,
        holder,
        percentile,
        asOf,
        gap: false,
      }
    })

    const poolScale = etfs.reduce((sum, etf) => sum + (Number.isFinite(etf.scale) ? etf.scale : 0), 0)
    const bp20 = poolScale > 0 && Number.isFinite(sums['20d']) ? round2((sums['20d'] / poolScale) * 10_000) : null
    // 结论句要能回答「今天这笔在 20 日里算大还是小」：日均的分母是真正参与累计的天数，不是常数 20。
    const cum20Days = tail(metricFlows, TRADING_WINDOW['20d']).length
    const avg20 = cum20Days > 0 && Number.isFinite(sums['20d']) ? Math.round(sums['20d'] / cum20Days) : null
    const matrixDates = metricFlows.slice(-MATRIX_DAYS).map((flow) => flow.date)
    const matrix = {
      dates: matrixDates,
      codes: POOL_CODES,
      net: matrixDates.map((date) => POOL_CODES.map((code) => {
        const value = built.byCode.get(code)?.get(date)
        return Number.isFinite(value) ? value : null
      })),
    }
    const quoteAsOf = quotes?.tradeDate ?? null
    const extremes = extremeDays(metricFlows).map((item) => {
      const at = dates.indexOf(item.date)
      const before = at > 0 ? dates[at - 1] : null
      return {
        ...item,
        benchmark: BENCHMARK_INDEX,
        benchmarkChgPct: before === null ? null : indexChange(benchmarkRows, before, item.date),
      }
    })
    // Basis flips to close when any member lacks NAV on any day in the lookback; the page must say so.
    const basisNote = basis === 'close' && navByCode.size > 0 ? 'nav_partial' : null

    const data = {
      asOf,
      lastSyncAt: state.lastRunAt,
      // A running sync must be visible even when old data can already render, otherwise the page
      // never polls and the freshly fetched P2 blocks would not appear until a manual refresh.
      state: live.running ? 'backfilling' : 'ready',
      progress: live.progress,
      coverage,
      basis,
      provisional,
      revisions: state.revisions,
      range: { param: range, from: flows[0]?.date ?? asOf, to: asOf, days: flows.length },
      direction: {
        label: totals.net === 0 ? '持平' : totals.net > 0 ? '净申购' : '净赎回',
        net: totals.net,
        buy: totals.buy,
        sell: totals.sell,
        net5: sums['5d'],
        net20: sums['20d'],
        breadth: breadthToday,
        strength: { ratio: strengthRatio === null ? null : Math.round(strengthRatio * 100) / 100, label: strengthLabel(strengthRatio) },
        persistence: persistenceState,
        divergence,
        divergenceRecent,
        percentile: percentiles,
        avg20,
        bp20,
      },
      series: { dates: flows.map((flow) => flow.date), net: flows.map((flow) => flow.net), cum: cumulate(flows) },
      groups,
      etfs,
      matrix,
      extremes,
      basisNote,
      pending: state.pending.slice(0, 20),
      quoteAsOf,
      meta: { asOf, capturedAt: stamp, coverage, priceBasis: basis, provisional, quoteAsOf, basisNote },
    }
    return data
  }

  async function series(code, rangeParam) {
    const range = RANGES.includes(rangeParam) ? rangeParam : '3m'
    const etf = POOL.find((item) => item.code === code)
    if (etf === undefined) return { ok: false, code: 'not_found', message: `不在观察池内：${code}` }
    const { rowsByCode, indexMap, navByCode, dates } = await load()
    const { asOf } = resolveAsOf(rowsByCode, dates)
    if (asOf === null) return { ok: true, data: { code, name: etf.name, index: etf.index, indexCode: INDEX_CODE_BY_NAME.get(etf.index) ?? null, range: { param: range, from: null, to: null, days: 0 }, dates: [], shares: [], nav: null, close: [], index: [], deltaShares: [], net: [], latest: null } }
    const at = dates.indexOf(asOf)
    const basis = resolveBasis(basisWindowOf(dates, at), navByCode)
    const start = Math.max(0, at - RANGE_DAYS[range])
    const windowDates = dates.slice(start, at + 1)
    const rows = rowsByCode.get(etf.code) ?? []
    const byDate = new Map(rows.map((row) => [row[0], row]))
    const navByDate = navByCode.get(etf.code) ?? new Map()
    const indexRows = indexMap.get(INDEX_CODE_BY_NAME.get(etf.index))?.rows ?? []
    const indexByDate = new Map(indexRows.map((row) => [row[0], row[1]]))
    const shares = []
    const navValues = []
    const close = []
    const indexValues = []
    const deltaShares = []
    const net = []
    for (let index = 0; index < windowDates.length; index += 1) {
      const date = windowDates[index]
      const row = byDate.get(date)
      navValues.push(navByDate.get(date) ?? null)
      if (row === undefined) {
        shares.push(null)
        close.push(null)
        indexValues.push(indexByDate.get(date) ?? null)
        deltaShares.push(null)
        net.push(null)
        continue
      }
      shares.push(row[1])
      close.push(row[2])
      indexValues.push(indexByDate.get(date) ?? null)
      // Same alignment as buildFlows: a missing previous session is a gap, never a bridged delta.
      const previous = index > 0 ? byDate.get(windowDates[index - 1]) : undefined
      const delta = previous === undefined ? null : row[1] - previous[1]
      const price = basis === 'nav' ? (navByDate.get(date) ?? null) : row[2]
      deltaShares.push(delta)
      net.push(delta === null || price === null ? null : Math.round(delta * price))
    }
    const latestRow = byDate.get(asOf)
    const latestPrevious = at > 0 ? byDate.get(dates[at - 1]) : undefined
    const latestDelta = latestRow === undefined || latestPrevious === undefined ? null : latestRow[1] - latestPrevious[1]
    const latestPrice = latestRow === undefined ? null : basis === 'nav' ? (navByDate.get(asOf) ?? null) : latestRow[2]
    return {
      ok: true,
      data: {
        code,
        name: etf.name,
        index: etf.index,
        indexCode: INDEX_CODE_BY_NAME.get(etf.index) ?? null,
        range: { param: range, from: windowDates[0] ?? null, to: asOf, days: windowDates.length },
        dates: windowDates,
        shares,
        nav: navValues.some((value) => Number.isFinite(value)) ? navValues : null,
        close,
        index: indexValues,
        deltaShares,
        net,
        basis,
        latest: latestRow === undefined ? null : {
          asOf,
          shares: latestRow[1],
          net: latestDelta === null || latestPrice === null ? null : Math.round(latestDelta * latestPrice),
          flowRatePct: latestPrevious === undefined ? null : pct(ratio(latestDelta, latestPrevious[1])),
        },
      },
    }
  }

  /**
   * L1 anchor read model. The ratio's numerator is frozen at the annual report, so a redemption by
   * anyone else can never be attributed to 汇金; once today's total shares fall below it the ratio is
   * withheld (`total_share_below_anchor`) instead of extrapolated.
   */
  async function holders() {
    const { rowsByCode, calibration, dates, state } = await load()
    const { asOf } = resolveAsOf(rowsByCode, dates)
    const total = POOL_CODES.length
    const credential = typeof holderCredential === 'function' ? await holderCredential().catch(() => null) : null
    if (calibration === null) {
      return {
        available: false,
        reason: credential === false ? 'credential_missing' : state.lastRunAt > 0 ? 'upstream_failed' : 'not_synced',
        anchorReport: ANCHOR_REPORT,
        asOf: null,
        institutionsAsOf: null,
        coverage: { n: 0, total, missing: POOL_CODES.slice() },
        entries: [],
      }
    }
    const byCode = new Map((calibration.entries ?? []).map((entry) => [entry.code, entry]))
    let institutionsAsOf = null
    const entries = POOL.map((etf) => {
      const entry = byCode.get(etf.code) ?? null
      const reports = (entry?.reports ?? []).map((report) => {
        const totalsForDate = calibration.totals?.[report.report] ?? {}
        const totalShare = Number.isFinite(totalsForDate[etf.code]) ? totalsForDate[etf.code] : null
        const computed = reportPct(report.holdShare, totalShare, report.ratePct)
        return {
          report: report.report,
          investShare: report.investShare,
          assetShare: report.assetShare,
          holdShare: report.holdShare,
          totalShare,
          pct: computed.pct,
          pctSource: computed.source,
        }
      })
      const institutions = entry?.institutions ?? { asOf: null, insPositionPct: null }
      if (institutions.asOf !== null && (institutionsAsOf === null || institutions.asOf > institutionsAsOf)) institutionsAsOf = institutions.asOf
      const row = rowAt(rowsByCode.get(etf.code) ?? [], asOf)
      const anchorReport = reports.find((item) => item.report === calibration.anchorReport) ?? reports[reports.length - 1] ?? null
      const anchor = anchorOf(anchorReport?.holdShare ?? null, row === undefined ? null : row[1])
      const current = reports.find((item) => item.report === '2025-12-31') ?? anchorReport
      const prior = reports.find((item) => item.report === '2024-12-31') ?? null
      const explain = explainOf(
        current?.holdShare ?? null,
        prior?.holdShare ?? null,
        calibration.totals?.['2025-12-31']?.[etf.code] ?? null,
        calibration.totals?.['2024-12-31']?.[etf.code] ?? null,
      )
      return {
        code: etf.code,
        name: etf.name,
        index: etf.index,
        reports,
        institutions,
        holdersFailed: entry?.holdersFailed === true,
        institutionsFailed: entry?.institutionsFailed === true,
        current: {
          asOf,
          totalShare: row === undefined ? null : row[1],
          pct: anchor.pct,
          anchored: anchor.anchored,
          note: anchor.note,
          reductionFloorShares: reductionFloorOf(anchorReport?.holdShare ?? null, row === undefined ? null : row[1]),
        },
        explain,
      }
    })
    const missing = entries.filter((entry) => entry.reports.length === 0).map((entry) => entry.code)
    return {
      available: missing.length < total || institutionsAsOf !== null,
      reason: missing.length === total ? calibration.reason ?? 'upstream_failed' : null,
      anchorReport: calibration.anchorReport,
      asOf: calibration.anchorReport,
      institutionsAsOf,
      coverage: { n: total - missing.length, total, missing },
      entries,
    }
  }

  /**
   * Self-check for the status bar: a whole exchange whose shares did not move for a session usually
   * means the source did not update, not that every fund was flat.
   */
  function anomaliesOf(rowsByCode, dates, asOf) {
    const at = asOf === null ? -1 : dates.indexOf(asOf)
    if (at < 1) return []
    const last = dates[at]
    const previous = dates[at - 1]
    const out = []
    for (const market of ['SH', 'SZ']) {
      const codes = POOL.filter((etf) => etf.exchange === market).map((etf) => etf.code)
      let covered = 0
      let frozen = 0
      for (const code of codes) {
        const rows = rowsByCode.get(code) ?? []
        const current = rowAt(rows, last)
        const before = rowAt(rows, previous)
        if (current === undefined || before === undefined) continue
        covered += 1
        if (current[1] === before[1]) frozen += 1
      }
      if (covered >= 3 && frozen === covered) out.push({ market, date: last, reason: 'frozen_shares' })
    }
    return out
  }

  /**
   * A newer completed session exists in the stored calendar that `lastTradeDate` does not cover.
   * Wall-clock age is the wrong signal: overnight and over a weekend an 8h-old sync is still the
   * latest possible data, while one missed session is genuinely stale.
   */
  const staleOf = (state, dates, stamp) => {
    if (!(state.lastRunAt > 0) || typeof state.lastTradeDate !== 'string') return false
    const today = beijingParts(stamp).date
    const expected = dates.filter((date) => date < today).at(-1)
    return expected !== undefined && state.lastTradeDate < expected
  }

  async function status() {
    // The 2s poll only needs state and shares; reading NAV/indices/calibration here is wasted work.
    const [state, seriesMap, live] = await Promise.all([
      store.readState(),
      store.readAllSeries(),
      Promise.resolve(syncState()),
    ])
    const rowsByCode = new Map()
    for (const code of POOL_CODES) rowsByCode.set(code, seriesMap.get(code)?.rows ?? [])
    const dates = datesOf(state, rowsByCode)
    return {
      state: live.running ? 'backfilling' : state.lastRunAt > 0 ? 'ready' : 'empty',
      lastSyncAt: state.lastRunAt,
      lastTradeDate: state.lastTradeDate,
      stale: staleOf(state, dates, now()),
      progress: live.progress,
      running: live.running,
      phase: live.phase,
      lastError: live.lastError,
      gaps: state.gaps,
      revisions: state.revisions,
      anomalies: anomaliesOf(rowsByCode, dates, resolveAsOf(rowsByCode, dates).asOf),
      pending: state.pending,
      sources: state.sources,
    }
  }

  return { overview, series, status, holders }
}
