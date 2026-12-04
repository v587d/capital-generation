/**
 * Upstream adapters for the national-team desk.
 *
 * Every parser lives in the plugin tree (`lib/sources/*`); this module only picks arguments, applies
 * timeouts and narrows the shapes the desk needs. A second parser here would be the §9.7 incident
 * class, so nothing in this file reads an upstream field directly — P2 data goes through the
 * capability bridge (`capability-bridge.js`), which calls the same registered DataSources.
 */
import { fetchSseEtfShares, fetchSzseEtfShares, fetchSzseFundScaleHistory } from '../lib/sources/official-etf-shares.js'
import { fetchDailyBars } from '../lib/sources/tencent-http.js'
import { beijingDate, dateOfStamp } from './time.js'

/** Exchange reports publish after the close; 20s covers a cold upstream without pinning the page. */
export const UPSTREAM_TIMEOUT_MS = 20_000
/** 320 calendar bars ≈ 13 months of trading days: one request per symbol, no paging. */
export const BAR_COUNT = 320
/** 前十大持有人按报告期取；3 期足够覆盖 2024 年报 / 2025 中报 / 2025 年报，多取是余量。 */
export const HOLDER_REPORT_LIMIT = 5

const signalOf = (timeoutMs) => AbortSignal.timeout(timeoutMs)
const finite = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const digitsOf = (code) => String(code ?? '').slice(0, 6)

function navPairsOf(rows) {
  const out = []
  for (const row of Array.isArray(rows) ? rows : []) {
    const nav = finite(row?.unit_nav)
    if (nav === null || !(nav > 0)) continue
    // `fund_nav` dates are epoch ms at 00:00 Beijing; formatting through UTC would shift a day back.
    const date = beijingDate(row.nav_date)
    if (date === null) continue
    out.push([date, nav])
  }
  out.sort((left, right) => left[0].localeCompare(right[0]))
  return out
}

export function createUpstream({ timeoutMs = UPSTREAM_TIMEOUT_MS, capabilities = null } = {}) {
  const capability = () => {
    if (capabilities === null) throw new Error('national-team upstream: capability bridge is not mounted')
    return capabilities
  }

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

  /** True when the Fuyao key resolves now; a missing key skips the whole disclosure pass. */
  async function holdersCredential() {
    if (capabilities === null) return true
    return capabilities.credentialPresent('fuyao')
  }

  /** 前十大持有人原始行（含非汇金持有人），报告期由调用方按 §3.4 过滤。 */
  async function topHolders(thscode, limit = HOLDER_REPORT_LIMIT) {
    return capability().topHolders(thscode, limit, signalOf(timeoutMs))
  }

  /** 持有人结构原始行（合并/独立两种口径都回），调用方取最新一期。 */
  async function institutions(thscode) {
    return capability().institutions(thscode, signalOf(timeoutMs))
  }

  /** 最新单位净值一行；回补时用 `navRange` 一次换整段。 */
  async function navLatest(thscode) {
    return navPairsOf(await capability().navLatest(thscode, signalOf(timeoutMs)))
  }

  async function navRange(thscode, range = 'year') {
    return navPairsOf(await capability().navRange(thscode, range, signalOf(timeoutMs)))
  }

  /**
   * 成交额快照。`amount_wan` 万元 → 元；`is_stale`（成交额为 0 且现价等于昨收）与缺时间戳的行
   * 一律给 null，页面显示「—」，不把停牌/半日市写成 0 元成交。
   */
  async function quotes(thscodes) {
    const rows = await capability().quotes(thscodes, signalOf(timeoutMs))
    const out = []
    for (const row of rows) {
      const code = digitsOf(row?.code)
      if (code.length !== 6) continue
      const tradeDate = dateOfStamp(row?.quote_time)
      const amountWan = finite(row?.amount_wan)
      const amountYuan = row?.is_stale === true || amountWan === null ? null : Math.round(amountWan * 10_000)
      out.push({ code, tradeDate, amountYuan })
    }
    return out
  }

  return {
    tradingCalendar,
    sseSnapshot,
    szseSnapshot,
    szseHistory,
    closes,
    indexSeries,
    holdersCredential,
    topHolders,
    institutions,
    navLatest,
    navRange,
    quotes,
  }
}
