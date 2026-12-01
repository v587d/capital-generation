/**
 * Pure flow metrics for the national-team desk (no ctx, no I/O, unit-testable).
 *
 * Units: shares are 份, amounts are 元, dates are `YYYY-MM-DD` ascending. Every amount is
 * `Δshares × price` and a code only contributes on a day when it has both the day's row and the
 * previous trading day's row; a gap is reported as uncovered instead of being carried forward or
 * filled with zero (the product's own table silently sums over different windows — we don't).
 */

/** Amount in whole yuan; `null` when the pair is unusable (never a silent 0). */
export function amountOf(deltaShares, price) {
  if (!Number.isFinite(deltaShares) || !Number.isFinite(price)) return null
  const value = Math.round(deltaShares * price)
  // `Math.round(-0.5)` is `-0`, which JSON prints as 0 but `Object.is` and strict assert do not.
  return value === 0 ? 0 : value
}

const dateOf = (row) => (Array.isArray(row) ? String(row[0]) : '')
const sharesOf = (row) => (Array.isArray(row) && Number.isFinite(row[1]) ? row[1] : null)
const priceOf = (row) => (Array.isArray(row) && Number.isFinite(row[2]) && row[2] > 0 ? row[2] : null)

export const TRADING_WINDOW = { '5d': 5, '20d': 20, '60d': 60 }

/**
 * Align per-code rows on one trading calendar and split each day into buy/sell/net.
 * `rowsByCode` values are ascending `[date, shares, close]` tuples; they need not cover the calendar.
 */
export function buildFlows(codes, rowsByCode, dates) {
  const indexOfDate = new Map(dates.map((date, index) => [date, index]))
  const byCode = new Map()
  const byDate = dates.map((date) => ({ date, buy: 0, sell: 0, net: 0, covered: 0 }))

  for (const code of codes) {
    const rows = rowsByCode.get(code) ?? []
    const dayAmount = new Map()
    const rowByDate = new Map(rows.map((row) => [dateOf(row), row]))
    for (const [date, row] of rowByDate) {
      const at = indexOfDate.get(date)
      if (at === undefined || at === 0) continue
      const previous = rowByDate.get(dates[at - 1])
      if (previous === undefined) continue
      const shares = sharesOf(row)
      const before = sharesOf(previous)
      const price = priceOf(row)
      if (shares === null || before === null || price === null) continue
      const amount = amountOf(shares - before, price)
      if (amount === null) continue
      dayAmount.set(date, amount)
      const bucket = byDate[at]
      bucket.covered += 1
      if (amount >= 0) bucket.buy += amount
      else bucket.sell += amount
      bucket.net += amount
    }
    byCode.set(code, dayAmount)
  }
  return { dates, flows: byDate, byCode }
}

/** Buy/sell/net over an inclusive slice; `buy + sell === net` by construction. */
export function summarize(flows) {
  let buy = 0
  let sell = 0
  let days = 0
  for (const flow of flows) {
    if (flow.covered === 0) continue
    buy += flow.buy
    sell += flow.sell
    days += 1
  }
  return { buy, sell, net: buy + sell, days }
}

/** Running total of `flows`; `cum.at(-1)` equals `summarize(flows).net` when no day is empty. */
export function cumulate(flows) {
  let total = 0
  return flows.map((flow) => {
    total += flow.net
    return total
  })
}

/** Inflow / outflow / flat counts for one day's per-code amounts. */
export function breadth(counts) {
  let inflow = 0
  let outflow = 0
  let flat = 0
  for (const amount of counts) {
    if (amount > 0) inflow += 1
    else if (amount < 0) outflow += 1
    else flat += 1
  }
  return { inflow, outflow, flat, total: inflow + outflow + flat }
}

/** Sign of the last non-zero day + how many consecutive days share it (0 days when the tail is 0). */
export function persistence(flows) {
  let sign = 0
  let days = 0
  for (let index = flows.length - 1; index >= 0; index -= 1) {
    const net = flows[index].net
    if (net === 0) break
    const current = net > 0 ? 1 : -1
    if (sign === 0) {
      sign = current
      days = 1
      continue
    }
    if (current !== sign) break
    days += 1
  }
  return { sign, days }
}

/** `|today| ÷ mean(|net| of the previous `-window` days excluding today)`; null when uncalibrated. */
export function strength(flows, window = 20, minimumSamples = 5) {
  const today = flows.at(-1)
  if (today === undefined) return null
  const history = flows.slice(-(window + 1), -1).map((flow) => Math.abs(flow.net)).filter((value) => value > 0)
  if (history.length < minimumSamples) return null
  const mean = history.reduce((sum, value) => sum + value, 0) / history.length
  if (!(mean > 0)) return null
  return Math.abs(today.net) / mean
}

export function strengthLabel(ratio) {
  if (ratio === null || ratio === undefined) return '未校准'
  if (ratio >= 1.5) return '强'
  if (ratio >= 0.8) return '偏强'
  if (ratio >= 0.35) return '中性'
  return '偏弱'
}

/** `n` trading days ending at the last day that has any coverage. */
export function tail(flows, count) {
  const filled = flows.filter((flow) => flow.covered > 0)
  return filled.slice(-count)
}

/**
 * Index reaction over the same window as the flow: the divergence table asks "did the index move
 * with the money", so the caller passes index closes aligned to the flow dates.
 */
export function indexChange(indexRows, fromDate, toDate) {
  if (!Array.isArray(indexRows) || indexRows.length === 0) return null
  let from = null
  let to = null
  for (const row of indexRows) {
    const date = String(row[0])
    const value = Number(row[1])
    if (!Number.isFinite(value) || value <= 0) continue
    if (date <= fromDate) from = value
    if (date <= toDate) to = value
  }
  if (from === null || to === null || from === to) return null
  // Two decimal places are what the page shows; the raw ratio carries float noise like 2.0000000000000018.
  return Math.round(((to / from) - 1) * 1e4) / 100
}

/** `近5/20/60日累计` for one group or the whole pool, tolerant of empty days. */
export function windowSums(flows) {
  const result = {}
  for (const [key, count] of Object.entries(TRADING_WINDOW)) {
    let net = 0
    for (const flow of tail(flows, count)) net += flow.net
    result[key] = net
  }
  return result
}
