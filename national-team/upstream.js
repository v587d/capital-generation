/**
 * Upstream adapters for the national-team desk.
 *
 * Every parser lives in the plugin tree (`lib/sources/*`); this module only picks arguments,
 * applies timeouts and narrows the shapes the desk needs. A second parser here would be the
 * §9.7 incident class, so nothing in this file reads an upstream field directly.
 */
import { fetchSseEtfShares, fetchSzseEtfShares, fetchSzseFundScaleHistory } from '../lib/sources/official-etf-shares.js'
import { fetchDailyBars } from '../lib/sources/tencent-http.js'

/** Exchange reports publish after the close; 20s covers a cold upstream without pinning the page. */
export const UPSTREAM_TIMEOUT_MS = 20_000
/** 320 calendar bars ≈ 13 months of trading days: one request per symbol, no paging. */
export const BAR_COUNT = 320

const signalOf = (timeoutMs) => AbortSignal.timeout(timeoutMs)

export function createUpstream({ timeoutMs = UPSTREAM_TIMEOUT_MS } = {}) {
  /** Trading calendar comes from the largest pool ETF's unadjusted daily bars. */
  async function tradingCalendar(count = BAR_COUNT) {
    const result = await fetchDailyBars({ thscode: '510300.SH', adjust: 'none' }, signalOf(timeoutMs), count)
    return result.bars.map((bar) => bar.date)
  }

  /** One published SSE snapshot (`trade_date` omitted = latest published day). */
  async function sseSnapshot(tradeDate) {
    return fetchSseEtfShares(tradeDate === undefined ? {} : { tradeDate }, signalOf(timeoutMs))
  }

  async function szseSnapshot() {
    return fetchSzseEtfShares(signalOf(timeoutMs))
  }

  async function szseHistory(code, start, end) {
    return fetchSzseFundScaleHistory({ code, start, end }, signalOf(timeoutMs))
  }

  /** Unadjusted daily bars → date→close map; adjusted bars would move past closes on ex-dividend days. */
  async function closes(thscode, count = BAR_COUNT) {
    const result = await fetchDailyBars({ thscode, adjust: 'none' }, signalOf(timeoutMs), count)
    const map = new Map()
    for (const bar of result.bars) {
      if (Number.isFinite(bar.close) && bar.close > 0) map.set(bar.date, bar.close)
    }
    return map
  }

  async function indexSeries(thscode, count = BAR_COUNT) {
    return closes(thscode, count)
  }

  return { tradingCalendar, sseSnapshot, szseSnapshot, szseHistory, closes, indexSeries }
}
