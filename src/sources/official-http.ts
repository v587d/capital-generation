/**
 * Official venue HTTP DataSources: SSE/SZSE ETF shares and CFETS repo fixings. The ETF fetching lives
 * in `official-etf-shares.ts` (a zero-plugin-dependency leaf that a host bundle imports directly);
 * schemas, parameter normalization and output guards stay here.
 */

import type { DataRequest, DataSource, SchemaDescriptor } from '../data-collector/hub.js'
import { buildDataKey } from '../data-collector/hub.js'
import { getDataTimeContract } from '../time/tools.js'
import { createRequestThrottle } from '../net/throttle.js'
import { fetchSseEtfShares, fetchSzseEtfShares, fetchSzseFundScaleHistory } from './official-etf-shares.js'

type Params = Record<string, unknown>
type JsonRecord = Record<string, unknown>
type Throttle = <T>(task: () => Promise<T>) => Promise<T>

const CHINAMONEY_CSV_URL = 'https://www.chinamoney.com.cn/r/cms/www/chinamoney/data/currency'

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/
/** Every upstream here republishes once per trading day, so 1h staleness is below the cadence. */
const DAILY_CACHE_MS = 3_600_000
/** fund_jjgm answers "日期不合法，起止时间段超过半年。" beyond half a year (measured 199 days fails). */
const MAX_FUND_SCALE_DAYS = 183

const chinamoneyThrottle = createRequestThrottle(500)

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function sourceError(message: string, code = 'official_invalid_response'): Error {
  const error = new Error(message)
  ;(error as Error & { code?: string }).code = code
  return error
}

function assertKnown(params: JsonRecord, allowed: string[]): void {
  for (const key of Object.keys(params)) {
    if (!allowed.includes(key)) throw new Error(`unsupported parameter: ${key} (allowed: ${allowed.join(', ')})`)
  }
}

function isCalendarDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false
  const parsed = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

function parameterDate(value: unknown, name: string): string {
  if (typeof value !== 'string' || !isCalendarDate(value.trim())) throw new Error(`parameter ${name} must be a valid YYYY-MM-DD date`)
  return value.trim()
}

function upstreamDate(value: unknown, label: string): string {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!isCalendarDate(text)) throw sourceError(`${label} is not a YYYY-MM-DD date: ${JSON.stringify(String(value ?? ''))}`, 'official_invalid_response')
  return text
}

/** Blank cells are never a fixing result (measured 748/748 FR and 249/249 FDR are non-empty). */
function percentFromCsv(value: unknown, label: string): number {
  const raw = String(value ?? '').trim()
  const parsed = /^-?\d+(?:\.\d+)?$/.test(raw) ? Number(raw) : Number.NaN
  if (!Number.isFinite(parsed)) throw sourceError(`${label} is not a numeric percent value: ${JSON.stringify(raw)}`, 'official_invalid_response')
  return parsed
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

const tradeDateInput = (description: string) => ({
  type: 'object',
  properties: { trade_date: { type: 'string', description } },
  required: [],
  additionalProperties: false,
})

const nullableNumber = (description?: string) => ({ oneOf: [{ type: 'number' }, { type: 'null' }], ...(description === undefined ? {} : { description }) })
const nullableString = (description?: string) => ({ oneOf: [{ type: 'string' }, { type: 'null' }], ...(description === undefined ? {} : { description }) })

const sseEtfSharesOutput = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      trade_date: { type: 'string', description: '上交所披露的交易日（北京时间日期），不是抓取时刻' },
      fund_code: { type: 'string', description: '6 位基金代码' },
      fund_name: { type: 'string', description: '基金简称（上游原文）' },
      shares: { type: 'number', description: '份额（份）= 上游 TOT_VOL（万份）× 10000' },
      etf_type: nullableString('上交所分类：单市/跨市/跨境/其他；⛔ 与深交所 fund_category 口径不同，不要并成一列'),
    },
    required: ['trade_date', 'fund_code', 'fund_name', 'shares', 'etf_type'],
    additionalProperties: true,
  },
}

const szseEtfSharesOutput = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      trade_date: { type: 'string', description: '快照数据日期（北京时间日期），即响应 metadata.subname；本能力只有最新一天（全市场基金列表快照口径，单只逐日历史见 szse_fund_scale_history）' },
      fund_code: { type: 'string', description: '6 位基金代码' },
      fund_name: { type: 'string', description: '基金简称（从内嵌 HTML 的 <u>…</u> 提取）' },
      shares: { type: 'number', description: '份额（份）= 上游 dqgm（万份，带千分位逗号）× 10000' },
      fund_category: nullableString('深交所投资类别：股票基金/债券基金/货币市场基金/其它基金；⛔ 与上交所 etf_type 口径不同'),
      manager: nullableString('基金管理人全称'),
      listing_date: nullableString('上市日期 YYYY-MM-DD'),
    },
    required: ['trade_date', 'fund_code', 'fund_name', 'shares', 'fund_category', 'manager', 'listing_date'],
    additionalProperties: true,
  },
}

const szseFundScaleHistoryOutput = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      trade_date: { type: 'string', description: '份额数据日期（北京时间日历日，深交所交易日）；输出按此列升序' },
      fund_code: { type: 'string', description: '6 位基金代码（与请求一致）' },
      fund_name: { type: 'string', description: '基金简称（上游原文）' },
      shares: { type: 'number', description: '份额（份）= 上游 current_size（万份，带千分位逗号）× 10000' },
    },
    required: ['trade_date', 'fund_code', 'fund_name', 'shares'],
    additionalProperties: true,
  },
}

const repoFixingOutput = {
  type: 'array',
  items: {
    type: 'object',
    properties: {
      date: { type: 'string', description: '定盘日 YYYY-MM-DD（北京时间日期）' },
      fr001: nullableNumber('FR001 隔夜，百分数原值（1.37 表示 1.37%）'),
      fr007: nullableNumber('FR007 7 天，百分数原值'),
      fr014: nullableNumber('FR014 14 天，百分数原值'),
      fdr001: nullableNumber('FDR001 隔夜，百分数原值；2025-11-20 之前为 null（不是 0）'),
      fdr007: nullableNumber('FDR007 7 天，百分数原值；2025-11-20 之前为 null（不是 0）'),
      fdr014: nullableNumber('FDR014 14 天，百分数原值；2025-11-20 之前为 null（不是 0）'),
    },
    required: ['date', 'fr001', 'fr007', 'fr014', 'fdr001', 'fdr007', 'fdr014'],
    additionalProperties: true,
  },
}

const isSseEtfSharesRow = (row: unknown): boolean => isRecord(row)
  && typeof row.trade_date === 'string' && isCalendarDate(row.trade_date)
  && typeof row.fund_code === 'string' && /^\d{6}$/.test(row.fund_code)
  && typeof row.fund_name === 'string' && row.fund_name.length > 0
  && Number.isSafeInteger(row.shares) && Number(row.shares) >= 0

const isSzseEtfSharesRow = (row: unknown): boolean => isSseEtfSharesRow(row)
  && (row as JsonRecord).fund_category !== undefined
  && (row as JsonRecord).manager !== undefined
  && (row as JsonRecord).listing_date !== undefined

const isSzseFundScaleRow = (row: unknown): boolean => isSseEtfSharesRow(row)

const isFixingValue = (value: unknown): boolean => value === null || (typeof value === 'number' && Number.isFinite(value))
const isRepoFixingRow = (row: unknown): boolean => isRecord(row)
  && typeof row.date === 'string' && isCalendarDate(row.date)
  && ['fr001', 'fr007', 'fr014', 'fdr001', 'fdr007', 'fdr014'].every((key) => isFixingValue(row[key]))

function normalizeSseEtfShares(params: unknown): Params {
  if (!isRecord(params)) throw new Error('params must be an object')
  assertKnown(params, ['trade_date'])
  // Omitted trade_date means "the latest published day": measured 2026-11-22 (Sun) -> 2026-11-20.
  return params.trade_date === undefined ? {} : { trade_date: parameterDate(params.trade_date, 'trade_date') }
}

function normalizeSzseEtfShares(params: unknown): Params {
  if (!isRecord(params)) throw new Error('params must be an object')
  assertKnown(params, ['trade_date'])
  return params.trade_date === undefined ? {} : { trade_date: parameterDate(params.trade_date, 'trade_date') }
}

function normalizeSzseFundScaleHistory(params: unknown): Params {
  if (!isRecord(params)) throw new Error('params must be an object')
  assertKnown(params, ['fund_code', 'start_date', 'end_date'])
  const rawCode = params.fund_code
  const code = typeof rawCode === 'string' ? rawCode.trim() : ''
  if (!/^\d{6}$/.test(code)) throw new Error('parameter fund_code must be a six-digit fund code')
  const start = parameterDate(params.start_date, 'start_date')
  const end = parameterDate(params.end_date, 'end_date')
  if (start > end) throw new Error('parameter start_date must not be later than end_date')
  // Span by end-start day difference, the arithmetic the 183-day gate is stated against:
  // 2026-06-01..2026-11-30 = 182 days (measured 124 rows), 2026-05-15..2026-11-30 = 199 days (rejected).
  const span = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000)
  if (span > MAX_FUND_SCALE_DAYS) throw new Error(`parameter window ${start}..${end} spans ${span} days; the limit is ${MAX_FUND_SCALE_DAYS} days (split it into sub-windows)`)
  return { fund_code: code, start_date: start, end_date: end }
}

function normalizeRepoFixing(params: unknown): Params {
  if (!isRecord(params)) throw new Error('params must be an object')
  assertKnown(params, ['start_date', 'end_date'])
  const start = params.start_date === undefined ? undefined : parameterDate(params.start_date, 'start_date')
  const end = params.end_date === undefined ? undefined : parameterDate(params.end_date, 'end_date')
  if (start !== undefined && end !== undefined && start > end) throw new Error('parameter start_date must not be later than end_date')
  return { ...(start === undefined ? {} : { start_date: start }), ...(end === undefined ? {} : { end_date: end }) }
}

async function executeSseEtfShares(params: Params, signal: AbortSignal): Promise<{ data: unknown; schema: object }> {
  const tradeDate = typeof params.trade_date === 'string' ? params.trade_date : undefined
  return { data: await fetchSseEtfShares({ tradeDate }, signal), schema: sseEtfSharesOutput }
}

async function executeSzseEtfShares(params: Params, signal: AbortSignal): Promise<{ data: unknown; schema: object }> {
  const rows = await fetchSzseEtfShares(signal)
  const requested = typeof params.trade_date === 'string' ? params.trade_date : undefined
  const snapshotDate = rows[0].trade_date
  if (requested !== undefined && requested !== snapshotDate) {
    throw sourceError(`SZSE publishes only the latest fund-list snapshot (${snapshotDate}), not ${requested}; for per-day history use get_szse_fund_scale_history`, 'official_snapshot_mismatch')
  }
  return { data: rows, schema: szseEtfSharesOutput }
}

async function executeSzseFundScaleHistory(params: Params, signal: AbortSignal): Promise<{ data: unknown; schema: object }> {
  const history = await fetchSzseFundScaleHistory({
    code: String(params.fund_code),
    start: String(params.start_date),
    end: String(params.end_date),
  }, signal)
  const name = history.name
  if (name === null && history.rows.length > 0) throw sourceError('SZSE fund scale returned rows without a fund name', 'official_invalid_response')
  const data = history.rows.map((row) => ({
    trade_date: row.trade_date,
    fund_code: history.code,
    fund_name: name ?? '',
    shares: row.shares,
  }))
  return { data, schema: szseFundScaleHistoryOutput }
}

function parseFixingCsv(text: string, kind: 'FR' | 'FDR'): Map<string, [number, number, number]> {
  const byDate = new Map<string, [number, number, number]>()
  for (const line of text.split(/\r?\n/)) {
    if (line.trim().length === 0) continue
    const cells = line.split(',')
    // Fixed layout `date,,,,,,001,007,014`. The five middle cells are always empty upstream; any
    // other shape means the column order moved and these positions would mislabel the tenors.
    if (cells.length !== 9 || cells.slice(1, 6).some((cell) => cell.trim().length !== 0)) {
      throw sourceError(`CFETS ${kind} CSV layout changed: ${JSON.stringify(line.slice(0, 60))}`, 'official_invalid_response')
    }
    const date = upstreamDate(cells[0], `CFETS ${kind} CSV date`)
    if (byDate.has(date)) throw sourceError(`CFETS ${kind} CSV repeats ${date}`, 'official_invalid_response')
    byDate.set(date, [
      percentFromCsv(cells[6], `CFETS ${kind}001 ${date}`),
      percentFromCsv(cells[7], `CFETS ${kind}007 ${date}`),
      percentFromCsv(cells[8], `CFETS ${kind}014 ${date}`),
    ])
  }
  if (byDate.size === 0) throw sourceError(`CFETS ${kind} CSV returned no rows`, 'official_empty_response')
  return byDate
}

async function fetchFixingCsv(file: 'frr' | 'fdr', kind: 'FR' | 'FDR', signal: AbortSignal): Promise<Map<string, [number, number, number]>> {
  // Encoding is UTF-8 (pure ASCII in practice, CRLF, no BOM); GBK would be a wrong guess, so only a
  // defensive BOM strip is applied.
  const text = await requestText(chinamoneyThrottle, `${CHINAMONEY_CSV_URL}/${file}-chrt.csv`, signal, 'https://www.chinamoney.com.cn/chinese/bkfrr/', `CFETS ${kind} CSV`)
  return parseFixingCsv(text.replace(/^\uFEFF/, ''), kind)
}

async function executeRepoFixing(params: Params, signal: AbortSignal): Promise<{ data: unknown; schema: object }> {
  const start = typeof params.start_date === 'string' ? params.start_date : undefined
  const end = typeof params.end_date === 'string' ? params.end_date : undefined
  const fr = await fetchFixingCsv('frr', 'FR', signal)
  const fdr = await fetchFixingCsv('fdr', 'FDR', signal)
  const dates = [...new Set([...fr.keys(), ...fdr.keys()])].sort()
  const rows: JsonRecord[] = []
  for (const date of dates) {
    // Local crop: the endpoint ignores startDate/endDate (measured) and only ever serves the full file.
    if (start !== undefined && date < start) continue
    if (end !== undefined && date > end) continue
    const a = fr.get(date)
    const b = fdr.get(date)
    rows.push({
      date,
      fr001: a?.[0] ?? null,
      fr007: a?.[1] ?? null,
      fr014: a?.[2] ?? null,
      // FDR starts 2025-11-20; older days have no FDR fixing at all, which is null, never 0.
      fdr001: b?.[0] ?? null,
      fdr007: b?.[1] ?? null,
      fdr014: b?.[2] ?? null,
    })
  }
  return { data: rows, schema: repoFixingOutput }
}

function createSource(options: {
  capability: string
  name: string
  summary: string
  description: string
  inputSchema: object
  outputSchema: object
  cacheMaxAgeMs?: number
  allowed: string[]
  normalize: (params: unknown) => Params
  validateOutput: (data: unknown) => boolean
  execute: (params: Params, signal: AbortSignal) => Promise<{ data: unknown; schema: object }>
}): DataSource {
  const schema: SchemaDescriptor = {
    capability: options.capability,
    time_contract: getDataTimeContract(options.capability),
    name: options.name,
    source: `http:official.${options.capability}`,
    data_key: buildDataKey('official', 'http', options.capability),
    source_label: 'official',
    paginated: false,
    cacheMaxAgeMs: options.cacheMaxAgeMs,
    rowShape: { rootArray: true },
    summary: options.summary,
    description: options.description,
    input_schema: options.inputSchema,
    output_schema: options.outputSchema,
  }
  const normalize = (params: unknown): Params => {
    if (!isRecord(params)) throw new Error('params must be an object')
    return options.normalize(params)
  }
  return {
    schema,
    normalizeParams: normalize,
    validateOutput: options.validateOutput,
    execute: async (request: DataRequest, signal: AbortSignal) => options.execute(normalize(request.params), signal),
  }
}

export function createOfficialSources(): DataSource[] {
  return [
    createSource({
      capability: 'sse_etf_shares',
      cacheMaxAgeMs: DAILY_CACHE_MS,
      name: 'get_sse_etf_shares',
      summary: '上交所 ETF 份额（按日归档，可查历史）',
      description: '获取上交所 ETF 份额（官方「ETF 规模信息披露」按日归档，query.sse.com.cn/commonQuery.do）。一行一只 ETF。`trade_date` 可选：**省略时返回最近已发布的交易日快照**（实测 2026-11-22 周日取到 2026-11-20 周五 927 行）——默认不是「今天」，回答「今天」要用行内的 trade_date 核对；传 YYYY-MM-DD 取该日（实测 2023-01-03 有 446 行、2012-01-04 有 23 行；2011-12-01 及更早为 0 行，归档起点在 2012 年初）。⛔ `shares` 单位是**份**：上游 TOT_VOL 是**万份**，本层用字符串换算 ×10000 换成份（浮点乘法会出错：5518488.77×1e4 在 float64 里是 55184887699.99999）。单位对账实测（2026-11-20 收盘）：510300 上游 5518488.77 万份 → 55,184,887,700 份，× 收盘价 4.018 = 2217.4 亿元，与腾讯同日总市值 2217.33 亿元比值 0.999999；510500（0.999999）、513100（0.999994）、510050、588000 同样逐票对上——⛔ 别再把这列当份的原始值乘净值、也别当亿份。⛔ **非交易日 / 未来日期 / 尚未发布返回成功空数组**（实测 2026-11-21 周六、2026-12-01、2011-12-01 都是 HTTP 200 + total=0 + 空 data），空不是失败、不要重试；但**省略 trade_date（latest 模式）回 0 行按上游异常响亮失败**（无日期查询总能解析到一个已发布日）。`etf_type` 是上交所自己的分类（实测单市/跨市/跨境/其他）；⛔ 深交所的 fund_category 是另一套口径，不要并成一列。时区：trade_date 是上海交易所交易日（北京时间日期），不是抓取时刻。分页：本层内部一次取满——上游 pageSize 硬上限 2000 且 pageHelp.pageNo 被忽略（实测 pageSize=100 仍回 500 行、pageNo=2 仍回第一页），所以按 pageHelp.total 核对行数，行数 < total 即快照被截断并响亮失败，绝不返回不完整快照；同日代码重复同样失败。未收录：上游 NUM（当日序号，无分析价值）、净值与规模列（上游不提供，别用别的来源冒充）、份额变化列（要变化请取两个交易日自行相减，本能力支持历史日期）。',
      inputSchema: tradeDateInput('交易日 YYYY-MM-DD（北京时间）；省略则取最近已发布交易日'),
      outputSchema: sseEtfSharesOutput,
      allowed: ['trade_date'],
      normalize: normalizeSseEtfShares,
      validateOutput: (data) => Array.isArray(data) && data.every(isSseEtfSharesRow),
      execute: executeSseEtfShares,
    }),
    createSource({
      capability: 'szse_etf_shares',
      cacheMaxAgeMs: DAILY_CACHE_MS,
      name: 'get_szse_etf_shares',
      summary: '深交所 ETF 份额（仅最新一天快照）',
      description: '获取深交所 ETF 份额（官方「基金列表」，fund.szse.cn ShowReport，CATALOGID=1000_lf / TABKEY=tab1 / selectJjlb=ETF）。⛔ **本能力是「全市场基金列表快照」口径：只有最新一天**（端点不接受任何日期参数，实测 tradeDate/date 被忽略；快照日期由响应 metadata.subname 给出，实测 2026-11-22 周日快照 = 2026-11-20，772 只）。**这不等于深市没有历史**：单只逐日份额历史走另一份官方报告，见 `get_szse_fund_scale_history`（CATALOGID=fund_jjgm，单只、每次区间 ≤183 天），两者并存、不互相替代。`trade_date` 可选：省略 = 取当前快照并用行内 trade_date 标明是哪天；**给出时必须等于快照日期**，否则响亮失败（不拿最新快照冒充历史；要逐日历史请用 `get_szse_fund_scale_history`）。⛔ `shares` 单位是**份**：上游 dqgm 是**万份**且带千分位逗号（如 2,156,781.66），本层去逗号后用字符串 ×10000。单位对账实测：159919 的 2026-11-20 份额 21,567,816,600 份 × 收盘价 4.191 = 903.9 亿元，而腾讯同日总市值 678.39 亿 ÷ 4.191 = 161.87 亿份 = **前一交易日（11-19）的 1,618,671.66 万份**——腾讯总市值列用的是滞后一天的份额（该 ETF 当日有大额申购，份额 161.87 亿 → 215.68 亿），⛔ 不要反过来判定本表错。解析：sys_key / jjjcurl / dqgm 三列是**内嵌 HTML 片段**，本层从 `<u>…</u>` 取代码与简称、从 `<a>…</a>` 取规模（实测 772/772 行三处都能取到、代码唯一、无 HTML 实体）；结构不符即响亮失败，不静默丢行。`fund_category` 是深交所投资类别（实测股票基金 702 / 其它基金 48 / 债券基金 19 / 货币市场基金 3），`manager` 管理人全称，`listing_date` 上市日期。分页：上游每页固定 20 条（PAGESIZE/pageSize 实测无效），772 只需 39 页，本层翻满并核对行数 = metadata.recordcount；翻页途中快照日期或总数变化、某页为空、行数不符、`jjlb` 不再是 ETF（过滤失效会混进 LOF/封闭式，实测不过滤是 1088 行）一律响亮失败——绝不返回混合或不完整快照。上游不提供净值与份额变化列。更新时点：上游注明 T 日晚为预估值、T+1 早为确认值（本轮未复测）。时区：trade_date 为北京时间日期。',
      inputSchema: tradeDateInput('快照数据日期 YYYY-MM-DD（北京时间）；省略取当前快照，给出时必须与快照日期一致'),
      outputSchema: szseEtfSharesOutput,
      allowed: ['trade_date'],
      normalize: normalizeSzseEtfShares,
      validateOutput: (data) => Array.isArray(data) && data.length > 0 && data.every(isSzseEtfSharesRow),
      execute: executeSzseEtfShares,
    }),
    createSource({
      capability: 'szse_fund_scale_history',
      cacheMaxAgeMs: DAILY_CACHE_MS,
      name: 'get_szse_fund_scale_history',
      summary: '深交所单只基金逐日份额历史（≤183 天/次）',
      description: '获取深交所**单只基金逐日份额历史**（官方「基金规模」报告，fund.szse.cn ShowReport，CATALOGID=fund_jjgm / TABKEY=tab1）。⛔ 与 `get_szse_etf_shares` 不是同一份报告：那个是「全市场基金列表」的最新快照、只有一天；这个是「单只基金规模」的逐日序列，两者并存、不互相替代（同日同基金的份额一致）。`fund_code` 必填 6 位深市代码（沪市代码返回成功空数组）；`start_date`/`end_date` 必填且**含端点**，⛔ **区间跨度上限 183 天**——上游超过半年会回表格级错误「日期不合法，起止时间段超过半年。」（实测 2026-05-15~2026-11-30 共 199 天回 0 行 + 该错误），本层先在参数层拒（跨度按起止相差的天数算），更长历史请拆成多个窗口；实测 2026-06-01~2026-11-30 起止相差 182 天、有 124 行。⛔ `shares` 单位是**份**：上游 `current_size` 是**万份**且带千分位逗号（如「2,139,051.66」），本层去逗号后用字符串 ×10000 换算（浮点乘法会出错），实测 159919 的 2026-11-30 = 2,139,051.66 万份 = 21,390,516,600 份。输出按 trade_date **升序**（上游按日期降序返回），一行一个交易日，没有行的自然日就是非交易日。分页：上游每页固定 20 条（PAGESIZE/pageSize 实测无效），本层按 `ceil(recordcount/20)` 翻满并核对条数 == recordcount；某页为空、条数不符、行内 fund_code 与请求不一致、size_date 重复一律响亮失败——绝不返回不完整或混合窗口。⛔ **合法空**：非交易区间、未来日期、区间内无数据、非深市代码都返回**成功空数组**（上游 recordcount=0、无表格错误），空不是失败、不要重试、也不要换日期循环；只有上游表格级 error / 结构变化 / 分页对账失败才报错。日期是北京时间日历日（深交所交易日），不是抓取时刻。深度：实测 2017-01 起有数，更早未核。未收录：上游没有净值、成交额与份额变化列（要变化请取两个交易日自行相减）。',
      inputSchema: {
        type: 'object',
        properties: {
          fund_code: { type: 'string', description: '6 位深市基金代码（沪市代码会回成功空数组）' },
          start_date: { type: 'string', description: '区间起点 YYYY-MM-DD（含端点，北京时间）' },
          end_date: { type: 'string', description: '区间终点 YYYY-MM-DD（含端点，与起点的跨度 ≤183 天）' },
        },
        required: ['fund_code', 'start_date', 'end_date'],
        additionalProperties: false,
      },
      outputSchema: szseFundScaleHistoryOutput,
      allowed: ['fund_code', 'start_date', 'end_date'],
      normalize: normalizeSzseFundScaleHistory,
      validateOutput: (data) => Array.isArray(data) && data.every(isSzseFundScaleRow),
      execute: executeSzseFundScaleHistory,
    }),
    createSource({
      capability: 'chinamoney_repo_fixing',
      cacheMaxAgeMs: DAILY_CACHE_MS,
      name: 'get_chinamoney_repo_fixing',
      summary: '银行间回购定盘利率 FR/FDR 全历史',
      description: '获取银行间回购定盘利率 FR / FDR（中国货币网 = 外汇交易中心官方 CSV，一次取两个文件：frr-chrt.csv 与 fdr-chrt.csv），一行一个自然日，宽表 6 个期限列：`fr001`/`fr007`/`fr014`（全市场回购定盘利率，实测 748 行、最早 2023-11-20）与 `fdr001`/`fdr007`/`fdr014`（银银间，实测 249 行、最早 2025-11-20）。⛔ 单位是 **%** 且为**百分数原值**（1.37 读作 1.37%）：实测全样本区间 FR001 1.22~2.69、FR007 1.33~4.35、FR014 1.35~4.10（FDR 四列 1.22~2.00），最新 2026-11-20 为 1.37/1.40/1.42——与 7 天逆回购政策利率 1.40% 同一量级；若按比例读会是 0.0137 这种量级、差 100 倍，⛔ 不要和 turnover_pct 那类比例值混用。⛔ **上游不支持日期区间**：URL 上加 startDate/endDate 实测被忽略、照样回整份 CSV；本能力的 `start_date`/`end_date` 是**本地裁剪**（含两端），省略即全量。⛔ CSV **没有表头**，列序固定为「日期 + 5 个空列 + 001/007/014」；列数不为 9 或中间 5 列非空即响亮失败（别猜别的列序）。编码实测 **UTF-8（纯 ASCII，无 BOM，CRLF）**——不是 GBK；本层按 UTF-8 解码并防御性剥 BOM。⛔ 空值语义：上游两个文件实测各利率列零空串、零 0；**FDR 只有 2025-11-20 之后**，更早日期的 fdr* 为 **null（不是 0）**——实测 FDR 日期集合是 FR 的子集，且 FR 在 ≥2025-11-20 恰好 249 行 = FDR 行数。利率出现空串或非数字时响亮失败，⛔ 绝不把「−」/空当 0。更新时点：实测该文件 Last-Modified = 2026-11-20 11:32:07 北京时间（周五），周末不追加（2026-11-21/22 无行），故按 1 小时缓存。输出的行按 date **升序**（上游 CSV 是降序），利率原值照抄、不四舍五入。`start_date`/`end_date` 落在周末或无数据日的区间返回**成功空数组**（合法空，不是失败，不要换日期重试）；整份 CSV 解析出 0 行才是失败。',
      inputSchema: {
        type: 'object',
        properties: {
          start_date: { type: 'string', description: '区间起点 YYYY-MM-DD（含端点，本地裁剪；上游只给整份 CSV）' },
          end_date: { type: 'string', description: '区间终点 YYYY-MM-DD（含端点，本地裁剪；上游只给整份 CSV）' },
        },
        required: [],
        additionalProperties: false,
      },
      outputSchema: repoFixingOutput,
      allowed: ['start_date', 'end_date'],
      normalize: normalizeRepoFixing,
      validateOutput: (data) => Array.isArray(data) && data.every(isRepoFixingRow),
      execute: executeRepoFixing,
    }),
  ]
}
