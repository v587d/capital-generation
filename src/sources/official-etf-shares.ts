/**
 * Official exchange ETF share fetchers, importable from a host bundle: this leaf may only import
 * `../net/throttle.js` (zero-dependency), never the plugin tree. One throttle chain per upstream;
 * 万份 is converted to 份 here so every caller gets one implementation of the unit and paging rules.
 */

import { createRequestThrottle } from '../net/throttle.js'

type JsonRecord = Record<string, unknown>
type Throttle = <T>(task: () => Promise<T>) => Promise<T>

export interface SseEtfSharesRow {
  trade_date: string
  fund_code: string
  fund_name: string
  shares: number
  etf_type: string | null
}

export interface SzseEtfSharesRow {
  trade_date: string
  fund_code: string
  fund_name: string
  shares: number
  fund_category: string | null
  manager: string | null
  listing_date: string | null
}

export interface SzseFundScaleHistory {
  code: string
  name: string | null
  rows: Array<{ trade_date: string; shares: number }>
}

const SSE_QUERY_URL = 'https://query.sse.com.cn/commonQuery.do'
const SSE_ETF_SHARES_SQL_ID = 'COMMON_SSE_ZQPZ_ETFZL_XXPL_ETFGM_SEARCH_L'
const SZSE_REPORT_URL = 'https://fund.szse.cn/api/report/ShowReport/data'

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const DAY_MS = 86_400_000
/** The fund-scale report silently answers "日期不合法，起止时间段超过半年。" beyond half a year. */
const MAX_FUND_SCALE_DAYS = 183
/** The report ignores PAGESIZE/pageSize and always serves 20 rows per page (measured). */
const SZSE_REPORT_PAGE_SIZE = 20

const sseThrottle = createRequestThrottle(300)
const szseThrottle = createRequestThrottle(300)

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function sourceError(message: string, code = 'official_invalid_response'): Error {
  const error = new Error(message)
  ;(error as Error & { code?: string }).code = code
  return error
}

function isCalendarDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false
  const parsed = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

function upstreamDate(value: unknown, label: string): string {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!isCalendarDate(text)) throw sourceError(`${label} is not a YYYY-MM-DD date: ${JSON.stringify(String(value ?? ''))}`, 'official_invalid_response')
  return text
}

function textOrNull(value: unknown): string | null {
  const text = typeof value === 'string' ? value.trim() : ''
  return text.length === 0 ? null : text
}

function requiredText(value: unknown, label: string): string {
  const text = textOrNull(value)
  if (text === null) throw sourceError(`${label} is empty`, 'official_invalid_response')
  return text
}

/**
 * Upstream reports 万份 with at most two decimals; convert through strings because
 * `5518488.77 * 1e4 === 55184887699.99999` in binary floating point.
 */
function sharesFromWan(value: unknown, label: string): number {
  const raw = String(value ?? '').trim().replaceAll(',', '')
  const match = /^(\d+)(?:\.(\d{1,4}))?$/.exec(raw)
  if (match === null) throw sourceError(`${label} is not a non-negative 万份 value: ${JSON.stringify(String(value ?? ''))}`, 'official_invalid_response')
  const shares = Number(match[1] + (match[2] ?? '').padEnd(4, '0'))
  if (!Number.isSafeInteger(shares)) throw sourceError(`${label} ${raw} 万份 exceeds the exact integer range`, 'official_invalid_response')
  return shares
}

function parseJson(text: string, label: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    throw sourceError(`${label} returned non-JSON: ${JSON.stringify(text.slice(0, 120))}`, 'official_invalid_response')
  }
}

async function requestText(throttle: Throttle, url: string, signal: AbortSignal, referer: string, label: string): Promise<string> {
  signal.throwIfAborted()
  return throttle(async () => {
    let response: Response
    try {
      response = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0', Referer: referer }, signal })
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw error
      throw sourceError(`${label} request failed: ${error instanceof Error ? error.message : String(error)}`, 'official_http_error')
    }
    const text = await response.text()
    if (!response.ok) throw sourceError(`${label} returned HTTP ${response.status}`, 'official_http_error')
    return text
  })
}

function requestCode(value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!/^\d{6}$/.test(text)) throw new Error(`fund scale code must be a six-digit fund code: ${JSON.stringify(String(value ?? ''))}`)
  return text
}

function requestDate(value: unknown, name: string): string {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!isCalendarDate(text)) throw new Error(`${name} must be a valid YYYY-MM-DD date`)
  return text
}

/** Span by end-start day difference (the same arithmetic the half-year gate is stated against). */
function windowDays(start: string, end: string): number {
  return Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / DAY_MS)
}

function szseCount(value: unknown, label: string): number {
  if (!Number.isSafeInteger(value) || Number(value) < 0) throw sourceError(`SZSE metadata.${label} is not a count: ${JSON.stringify(value)}`, 'official_invalid_response')
  return Number(value)
}

/**
 * The report error sits on the table, not in metadata: an unknown CATALOGID answers one table with
 * metadata.tabkey=null and error="noalert@显示报表数据失败" (measured); fund_jjgm answers an
 * out-of-range window with a table-level "日期不合法" instead of an empty page.
 */
async function szseTable(query: Record<string, string>, label: string, signal: AbortSignal): Promise<{ metadata: JsonRecord; rows: unknown[] }> {
  const payload = parseJson(await requestText(szseThrottle, `${SZSE_REPORT_URL}?${new URLSearchParams(query).toString()}`, signal, 'https://fund.szse.cn/', label), label)
  if (!Array.isArray(payload)) throw sourceError(`${label} is not an array of tables`, 'official_invalid_response')
  const tables = payload.filter((entry) => isRecord(entry))
  for (const entry of tables) {
    const message = textOrNull(entry.error)
    if (message !== null) throw sourceError(`${label} reported ${JSON.stringify(message)}`, 'official_invalid_response')
  }
  const table = tables.find((entry) => isRecord(entry.metadata) && entry.metadata.tabkey === 'tab1')
  if (table === undefined || !isRecord(table.metadata) || !Array.isArray(table.data)) throw sourceError(`${label} lost its tab1 metadata/data`, 'official_invalid_response')
  return { metadata: table.metadata, rows: table.data }
}

function szseFundListPage(pageNo: number, signal: AbortSignal): Promise<{ metadata: JsonRecord; rows: unknown[] }> {
  return szseTable({ SHOWTYPE: 'JSON', CATALOGID: '1000_lf', TABKEY: 'tab1', selectJjlb: 'ETF', PAGENO: String(pageNo) }, `SZSE fund list page ${pageNo}`, signal)
}

function szseFundScalePage(input: { code: string; start: string; end: string }, pageNo: number, signal: AbortSignal): Promise<{ metadata: JsonRecord; rows: unknown[] }> {
  const query = { SHOWTYPE: 'JSON', CATALOGID: 'fund_jjgm', TABKEY: 'tab1', loading: 'first', txtDm: input.code, txtStart: input.start, txtEnd: input.end, PAGENO: String(pageNo) }
  return szseTable(query, `SZSE fund scale ${input.code} page ${pageNo}`, signal)
}

function embeddedTagText(value: unknown, label: string, pattern: RegExp): string {
  const match = pattern.exec(String(value ?? ''))
  if (match === null) throw sourceError(`SZSE fund list ${label} HTML shape changed: ${JSON.stringify(String(value ?? '').slice(0, 80))}`, 'official_invalid_response')
  return match[1].trim()
}

export async function fetchSseEtfShares(options: { tradeDate?: string }, signal: AbortSignal): Promise<SseEtfSharesRow[]> {
  const requested = options.tradeDate
  const query = new URLSearchParams({
    sqlId: SSE_ETF_SHARES_SQL_ID,
    // Not optional: without isPagination=true the endpoint answers total=0 and no rows (measured).
    isPagination: 'true',
    'pageHelp.pageSize': '10000',
    'pageHelp.pageNo': '1',
    'pageHelp.beginPage': '1',
    'pageHelp.cacheSize': '1',
    'pageHelp.endPage': '1',
  })
  if (requested !== undefined) query.set('STAT_DATE', requested)
  const payload = parseJson(await requestText(sseThrottle, `${SSE_QUERY_URL}?${query.toString()}`, signal, 'https://www.sse.com.cn/', 'SSE ETF shares'), 'SSE ETF shares')
  if (!isRecord(payload) || !isRecord(payload.pageHelp)) throw sourceError('SSE ETF shares response lost pageHelp', 'official_invalid_response')
  const pageHelp = payload.pageHelp
  const total = pageHelp.total
  if (!Number.isSafeInteger(total) || Number(total) < 0) throw sourceError(`SSE ETF shares pageHelp.total is not a count: ${JSON.stringify(total)}`, 'official_invalid_response')
  const listed = Array.isArray(pageHelp.data) ? pageHelp.data : Array.isArray(payload.result) ? payload.result : []
  // pageSize is capped at 2000 and pageHelp.pageNo is ignored (measured: pageNo=2 re-serves page 1),
  // so a day larger than one page cannot be paged — refuse the partial snapshot instead of shrinking it.
  if (listed.length !== total) throw sourceError(`SSE ETF shares returned ${listed.length} rows but pageHelp.total=${String(total)}; one page is not the whole snapshot`, 'official_incomplete')
  if (listed.length === 0) {
    // A non-trading day / future date / unpublished day is a real answer only when it was asked for.
    if (requested === undefined) throw sourceError('SSE ETF shares latest-snapshot query returned 0 rows; the no-date form always resolves to a published day', 'official_empty_response')
    return []
  }
  const rows: SseEtfSharesRow[] = []
  const seen = new Set<string>()
  let snapshotDate: string | undefined
  for (const record of listed) {
    if (!isRecord(record)) throw sourceError('SSE ETF shares row is not an object', 'official_invalid_response')
    const tradeDate = upstreamDate(record.STAT_DATE, 'SSE STAT_DATE')
    snapshotDate ??= tradeDate
    if (tradeDate !== snapshotDate) throw sourceError(`SSE ETF shares mixed ${snapshotDate} and ${tradeDate} in one snapshot`, 'official_invalid_response')
    if (requested !== undefined && tradeDate !== requested) throw sourceError(`SSE returned ${tradeDate} for requested ${requested}`, 'official_invalid_response')
    const fundCode = requiredText(record.SEC_CODE, 'SSE SEC_CODE')
    if (!/^\d{6}$/.test(fundCode)) throw sourceError(`SSE SEC_CODE is not a six-digit fund code: ${JSON.stringify(fundCode)}`, 'official_invalid_response')
    if (seen.has(fundCode)) throw sourceError(`SSE ETF shares repeats ${fundCode}; a duplicated code is not a complete snapshot`, 'official_invalid_response')
    seen.add(fundCode)
    rows.push({
      trade_date: tradeDate,
      fund_code: fundCode,
      fund_name: requiredText(record.SEC_NAME, `SSE SEC_NAME ${fundCode}`),
      shares: sharesFromWan(record.TOT_VOL, `SSE TOT_VOL ${fundCode}`),
      etf_type: textOrNull(record.ETF_TYPE),
    })
  }
  return rows
}

export async function fetchSzseEtfShares(signal: AbortSignal): Promise<SzseEtfSharesRow[]> {
  const first = await szseFundListPage(1, signal)
  const snapshotDate = upstreamDate(first.metadata.subname, 'SZSE metadata.subname')
  const pageCount = szseCount(first.metadata.pagecount, 'pagecount')
  const recordCount = szseCount(first.metadata.recordcount, 'recordcount')
  if (pageCount < 1 || recordCount < 1) throw sourceError(`SZSE fund list reports pagecount=${pageCount} recordcount=${recordCount}`, 'official_invalid_response')
  if (first.rows.length === 0) throw sourceError('SZSE fund list page 1 is empty while recordcount>0', 'official_incomplete')
  const listed: unknown[] = [...first.rows]
  for (let pageNo = 2; pageNo <= pageCount; pageNo += 1) {
    const page = await szseFundListPage(pageNo, signal)
    // The report is re-rendered live; a mid-run date or count change means two snapshots were stitched.
    if (page.metadata.subname !== first.metadata.subname || szseCount(page.metadata.pagecount, 'pagecount') !== pageCount || szseCount(page.metadata.recordcount, 'recordcount') !== recordCount) {
      throw sourceError(`SZSE fund list snapshot changed while paging (${String(first.metadata.subname)} -> ${String(page.metadata.subname)}); retry the request`, 'official_incomplete')
    }
    if (page.rows.length === 0) throw sourceError(`SZSE fund list page ${pageNo}/${pageCount} is empty`, 'official_incomplete')
    listed.push(...page.rows)
  }
  if (listed.length !== recordCount) throw sourceError(`SZSE fund list returned ${listed.length} rows but recordcount=${recordCount}`, 'official_incomplete')
  const rows: SzseEtfSharesRow[] = []
  const seen = new Set<string>()
  for (const record of listed) {
    if (!isRecord(record)) throw sourceError('SZSE fund list row is not an object', 'official_invalid_response')
    // selectJjlb=ETF is ours; if it stops filtering, this table silently becomes every fund (measured 1088 rows).
    if (record.jjlb !== 'ETF') throw sourceError(`SZSE fund list returned jjlb=${JSON.stringify(record.jjlb)}; the ETF filter is no longer applied`, 'official_invalid_response')
    const fundCode = embeddedTagText(record.sys_key, 'sys_key', /<u>(\d{6})<\/u>/)
    if (seen.has(fundCode)) throw sourceError(`SZSE fund list repeats ${fundCode}; a duplicated code is not a complete snapshot`, 'official_invalid_response')
    seen.add(fundCode)
    const listingDate = textOrNull(record.ssrq)
    rows.push({
      trade_date: snapshotDate,
      fund_code: fundCode,
      fund_name: embeddedTagText(record.jjjcurl, 'jjjcurl', /<u>([^<]*)<\/u>/),
      shares: sharesFromWan(embeddedTagText(record.dqgm, 'dqgm', /<a[^>]*>([^<]*)<\/a>/), `SZSE dqgm ${fundCode}`),
      fund_category: textOrNull(record.tzlb),
      manager: textOrNull(record.glrmc),
      listing_date: listingDate === null ? null : upstreamDate(listingDate, `SZSE listing date ${fundCode}`),
    })
  }
  return rows
}

export async function fetchSzseFundScaleHistory(input: { code: string; start: string; end: string }, signal: AbortSignal): Promise<SzseFundScaleHistory> {
  // The host bundle calls this leaf directly, bypassing DataSource.normalizeParams, so the window
  // and code gates live here too; a caller that skips them must not get a silently empty window.
  const code = requestCode(input.code)
  const start = requestDate(input.start, 'start')
  const end = requestDate(input.end, 'end')
  if (start > end) throw new Error(`fund scale window ${start}..${end} is reversed`)
  const span = windowDays(start, end)
  if (span > MAX_FUND_SCALE_DAYS) throw new Error(`fund scale window ${start}..${end} spans ${span} days; the upstream limit is ${MAX_FUND_SCALE_DAYS} (split it into sub-windows)`)
  const window = { code, start, end }
  const first = await szseFundScalePage(window, 1, signal)
  const recordCount = szseCount(first.metadata.recordcount, 'recordcount')
  if (recordCount === 0) {
    if (first.rows.length !== 0) throw sourceError(`SZSE fund scale reports recordcount=0 but page 1 has ${first.rows.length} rows`, 'official_invalid_response')
    // Non-trading window / future date / unknown or non-Shenzhen code: a legal empty window.
    return { code, name: null, rows: [] }
  }
  const pageCount = Math.ceil(recordCount / SZSE_REPORT_PAGE_SIZE)
  if (first.rows.length === 0) throw sourceError(`SZSE fund scale page 1/${pageCount} is empty while recordcount=${recordCount}`, 'official_invalid_response')
  const listed: unknown[] = [...first.rows]
  for (let pageNo = 2; pageNo <= pageCount; pageNo += 1) {
    const page = await szseFundScalePage(window, pageNo, signal)
    if (szseCount(page.metadata.recordcount, 'recordcount') !== recordCount) {
      throw sourceError(`SZSE fund scale recordcount changed while paging (${recordCount} -> ${String(page.metadata.recordcount)}); retry the request`, 'official_invalid_response')
    }
    if (page.rows.length === 0) throw sourceError(`SZSE fund scale page ${pageNo}/${pageCount} is empty`, 'official_invalid_response')
    listed.push(...page.rows)
  }
  if (listed.length !== recordCount) throw sourceError(`SZSE fund scale returned ${listed.length} rows but recordcount=${recordCount}`, 'official_invalid_response')
  const rows: Array<{ trade_date: string; shares: number }> = []
  const seen = new Set<string>()
  let name: string | null = null
  for (const record of listed) {
    if (!isRecord(record)) throw sourceError('SZSE fund scale row is not an object', 'official_invalid_response')
    const tradeDate = upstreamDate(record.size_date, 'SZSE fund scale size_date')
    const rowCode = requiredText(record.fund_code, 'SZSE fund scale fund_code')
    if (rowCode !== code) throw sourceError(`SZSE fund scale returned ${rowCode} for requested ${code}`, 'official_invalid_response')
    if (seen.has(tradeDate)) throw sourceError(`SZSE fund scale repeats ${tradeDate}; a duplicated date is not a complete window`, 'official_invalid_response')
    seen.add(tradeDate)
    name ??= requiredText(record.security_short_name, `SZSE fund scale security_short_name ${tradeDate}`)
    rows.push({ trade_date: tradeDate, shares: sharesFromWan(record.current_size, `SZSE fund scale current_size ${tradeDate}`) })
  }
  rows.sort((a, b) => (a.trade_date < b.trade_date ? -1 : a.trade_date > b.trade_date ? 1 : 0))
  return { code, name, rows }
}
