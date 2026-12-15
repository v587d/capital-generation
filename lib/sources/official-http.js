/**
 * Official venue HTTP DataSources: SSE/SZSE ETF shares and CFETS repo fixings. The ETF fetching lives
 * in `official-etf-shares.ts` (a zero-plugin-dependency leaf that a host bundle imports directly);
 * schemas, parameter normalization and output guards stay here.
 */
import { buildDataKey } from '../data-collector/hub.js';
import { getDataTimeContract } from '../time/tools.js';
import { createRequestThrottle } from '../net/throttle.js';
import { fetchSseEtfShares, fetchSzseEtfShares, fetchSzseFundScaleHistory } from './official-etf-shares.js';
const CHINAMONEY_CSV_URL = 'https://www.chinamoney.com.cn/r/cms/www/chinamoney/data/currency';
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
/** Every upstream here republishes once per trading day, so 1h staleness is below the cadence. */
const DAILY_CACHE_MS = 3_600_000;
/** fund_jjgm answers "日期不合法，起止时间段超过半年。" beyond half a year (measured 199 days fails). */
const MAX_FUND_SCALE_DAYS = 183;
const chinamoneyThrottle = createRequestThrottle(500);
const nbsThrottle = createRequestThrottle(300);
const NBS_BASE = 'https://data.stats.gov.cn/dg/website/publicrelease/web/external';
const NBS_HEADERS = { 'User-Agent': 'Mozilla/5.0', Referer: 'https://data.stats.gov.cn/dg/website/page.html', 'Content-Type': 'application/json' };
const NBS_PRESETS = {
    industrial: ['工业', '规上工业增加值增长速度'],
    fixed_investment: ['固定资产投资(不含农户)', '固定资产投资概况'],
    unemployment: ['城镇调查失业率', '城镇调查失业率'],
    real_estate: ['房地产', '房地产开发投资情况'],
};
const CHINAMONEY_API = 'https://www.chinamoney.com.cn/ags/ms/';
const CNY_PAIRS = [
    'USD/CNY', 'EUR/CNY', '100JPY/CNY', 'HKD/CNY', 'GBP/CNY', 'AUD/CNY', 'NZD/CNY', 'SGD/CNY', 'CHF/CNY', 'CAD/CNY',
    'CNY/MOP', 'CNY/MYR', 'CNY/RUB', 'CNY/ZAR', 'CNY/KRW', 'CNY/AED', 'CNY/SAR', 'CNY/HUF', 'CNY/PLN', 'CNY/DKK',
    'CNY/SEK', 'CNY/NOK', 'CNY/TRY', 'CNY/MXN', 'CNY/THB',
];
const CNY_DEFAULT_PAIRS = ['USD/CNY', 'EUR/CNY', '100JPY/CNY', 'HKD/CNY'];
function isRecord(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
function sourceError(message, code = 'official_invalid_response') {
    const error = new Error(message);
    error.code = code;
    return error;
}
function assertKnown(params, allowed) {
    for (const key of Object.keys(params)) {
        if (!allowed.includes(key))
            throw new Error(`unsupported parameter: ${key} (allowed: ${allowed.join(', ')})`);
    }
}
function isCalendarDate(value) {
    if (!DATE_PATTERN.test(value))
        return false;
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
function parameterDate(value, name) {
    if (typeof value !== 'string' || !isCalendarDate(value.trim()))
        throw new Error(`parameter ${name} must be a valid YYYY-MM-DD date`);
    return value.trim();
}
function upstreamDate(value, label) {
    const text = typeof value === 'string' ? value.trim() : '';
    if (!isCalendarDate(text))
        throw sourceError(`${label} is not a YYYY-MM-DD date: ${JSON.stringify(String(value ?? ''))}`, 'official_invalid_response');
    return text;
}
/** Blank cells are never a fixing result (measured 748/748 FR and 249/249 FDR are non-empty). */
function percentFromCsv(value, label) {
    const raw = String(value ?? '').trim();
    const parsed = /^-?\d+(?:\.\d+)?$/.test(raw) ? Number(raw) : Number.NaN;
    if (!Number.isFinite(parsed))
        throw sourceError(`${label} is not a numeric percent value: ${JSON.stringify(raw)}`, 'official_invalid_response');
    return parsed;
}
async function requestText(throttle, url, signal, referer, label) {
    signal.throwIfAborted();
    return throttle(async () => {
        let response;
        try {
            response = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0', Referer: referer }, signal });
        }
        catch (error) {
            if (error instanceof Error && error.name === 'AbortError')
                throw error;
            throw sourceError(`${label} request failed: ${error instanceof Error ? error.message : String(error)}`, 'official_http_error');
        }
        const text = await response.text();
        if (!response.ok)
            throw sourceError(`${label} returned HTTP ${response.status}`, 'official_http_error');
        return text;
    });
}
const tradeDateInput = (description) => ({
    type: 'object',
    properties: { trade_date: { type: 'string', description } },
    required: [],
    additionalProperties: false,
});
const nullableNumber = (description) => ({ oneOf: [{ type: 'number' }, { type: 'null' }], ...(description === undefined ? {} : { description }) });
const nullableString = (description) => ({ oneOf: [{ type: 'string' }, { type: 'null' }], ...(description === undefined ? {} : { description }) });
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
};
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
};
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
};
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
};
const isSseEtfSharesRow = (row) => isRecord(row)
    && typeof row.trade_date === 'string' && isCalendarDate(row.trade_date)
    && typeof row.fund_code === 'string' && /^\d{6}$/.test(row.fund_code)
    && typeof row.fund_name === 'string' && row.fund_name.length > 0
    && Number.isSafeInteger(row.shares) && Number(row.shares) >= 0;
const isSzseEtfSharesRow = (row) => isSseEtfSharesRow(row)
    && row.fund_category !== undefined
    && row.manager !== undefined
    && row.listing_date !== undefined;
const isSzseFundScaleRow = (row) => isSseEtfSharesRow(row);
const isFixingValue = (value) => value === null || (typeof value === 'number' && Number.isFinite(value));
const isRepoFixingRow = (row) => isRecord(row)
    && typeof row.date === 'string' && isCalendarDate(row.date)
    && ['fr001', 'fr007', 'fr014', 'fdr001', 'fdr007', 'fdr014'].every((key) => isFixingValue(row[key]));
function normalizeSseEtfShares(params) {
    if (!isRecord(params))
        throw new Error('params must be an object');
    assertKnown(params, ['trade_date']);
    // Omitted trade_date means "the latest published day": measured 2026-11-22 (Sun) -> 2026-11-20.
    return params.trade_date === undefined ? {} : { trade_date: parameterDate(params.trade_date, 'trade_date') };
}
function normalizeSzseEtfShares(params) {
    if (!isRecord(params))
        throw new Error('params must be an object');
    assertKnown(params, ['trade_date']);
    return params.trade_date === undefined ? {} : { trade_date: parameterDate(params.trade_date, 'trade_date') };
}
function normalizeSzseFundScaleHistory(params) {
    if (!isRecord(params))
        throw new Error('params must be an object');
    assertKnown(params, ['fund_code', 'start_date', 'end_date']);
    const rawCode = params.fund_code;
    const code = typeof rawCode === 'string' ? rawCode.trim() : '';
    if (!/^\d{6}$/.test(code))
        throw new Error('parameter fund_code must be a six-digit fund code');
    const start = parameterDate(params.start_date, 'start_date');
    const end = parameterDate(params.end_date, 'end_date');
    if (start > end)
        throw new Error('parameter start_date must not be later than end_date');
    // Span by end-start day difference, the arithmetic the 183-day gate is stated against:
    // 2026-06-01..2026-11-30 = 182 days (measured 124 rows), 2026-05-15..2026-11-30 = 199 days (rejected).
    const span = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000);
    if (span > MAX_FUND_SCALE_DAYS)
        throw new Error(`parameter window ${start}..${end} spans ${span} days; the limit is ${MAX_FUND_SCALE_DAYS} days (split it into sub-windows)`);
    return { fund_code: code, start_date: start, end_date: end };
}
function normalizeRepoFixing(params) {
    if (!isRecord(params))
        throw new Error('params must be an object');
    assertKnown(params, ['start_date', 'end_date']);
    const start = params.start_date === undefined ? undefined : parameterDate(params.start_date, 'start_date');
    const end = params.end_date === undefined ? undefined : parameterDate(params.end_date, 'end_date');
    if (start !== undefined && end !== undefined && start > end)
        throw new Error('parameter start_date must not be later than end_date');
    return { ...(start === undefined ? {} : { start_date: start }), ...(end === undefined ? {} : { end_date: end }) };
}
async function executeSseEtfShares(params, signal) {
    const tradeDate = typeof params.trade_date === 'string' ? params.trade_date : undefined;
    return { data: await fetchSseEtfShares({ tradeDate }, signal), schema: sseEtfSharesOutput };
}
async function executeSzseEtfShares(params, signal) {
    const rows = await fetchSzseEtfShares(signal);
    const requested = typeof params.trade_date === 'string' ? params.trade_date : undefined;
    const snapshotDate = rows[0].trade_date;
    if (requested !== undefined && requested !== snapshotDate) {
        throw sourceError(`SZSE publishes only the latest fund-list snapshot (${snapshotDate}), not ${requested}; for per-day history use get_szse_fund_scale_history`, 'official_snapshot_mismatch');
    }
    return { data: rows, schema: szseEtfSharesOutput };
}
async function executeSzseFundScaleHistory(params, signal) {
    const history = await fetchSzseFundScaleHistory({
        code: String(params.fund_code),
        start: String(params.start_date),
        end: String(params.end_date),
    }, signal);
    const name = history.name;
    if (name === null && history.rows.length > 0)
        throw sourceError('SZSE fund scale returned rows without a fund name', 'official_invalid_response');
    const data = history.rows.map((row) => ({
        trade_date: row.trade_date,
        fund_code: history.code,
        fund_name: name ?? '',
        shares: row.shares,
    }));
    return { data, schema: szseFundScaleHistoryOutput };
}
function parseFixingCsv(text, kind) {
    const byDate = new Map();
    for (const line of text.split(/\r?\n/)) {
        if (line.trim().length === 0)
            continue;
        const cells = line.split(',');
        // Fixed layout `date,,,,,,001,007,014`. The five middle cells are always empty upstream; any
        // other shape means the column order moved and these positions would mislabel the tenors.
        if (cells.length !== 9 || cells.slice(1, 6).some((cell) => cell.trim().length !== 0)) {
            throw sourceError(`CFETS ${kind} CSV layout changed: ${JSON.stringify(line.slice(0, 60))}`, 'official_invalid_response');
        }
        const date = upstreamDate(cells[0], `CFETS ${kind} CSV date`);
        if (byDate.has(date))
            throw sourceError(`CFETS ${kind} CSV repeats ${date}`, 'official_invalid_response');
        byDate.set(date, [
            percentFromCsv(cells[6], `CFETS ${kind}001 ${date}`),
            percentFromCsv(cells[7], `CFETS ${kind}007 ${date}`),
            percentFromCsv(cells[8], `CFETS ${kind}014 ${date}`),
        ]);
    }
    if (byDate.size === 0)
        throw sourceError(`CFETS ${kind} CSV returned no rows`, 'official_empty_response');
    return byDate;
}
async function fetchFixingCsv(file, kind, signal) {
    // Encoding is UTF-8 (pure ASCII in practice, CRLF, no BOM); GBK would be a wrong guess, so only a
    // defensive BOM strip is applied.
    const text = await requestText(chinamoneyThrottle, `${CHINAMONEY_CSV_URL}/${file}-chrt.csv`, signal, 'https://www.chinamoney.com.cn/chinese/bkfrr/', `CFETS ${kind} CSV`);
    return parseFixingCsv(text.replace(/^\uFEFF/, ''), kind);
}
async function executeRepoFixing(params, signal) {
    const start = typeof params.start_date === 'string' ? params.start_date : undefined;
    const end = typeof params.end_date === 'string' ? params.end_date : undefined;
    const fr = await fetchFixingCsv('frr', 'FR', signal);
    const fdr = await fetchFixingCsv('fdr', 'FDR', signal);
    const dates = [...new Set([...fr.keys(), ...fdr.keys()])].sort();
    const rows = [];
    for (const date of dates) {
        // Local crop: the endpoint ignores startDate/endDate (measured) and only ever serves the full file.
        if (start !== undefined && date < start)
            continue;
        if (end !== undefined && date > end)
            continue;
        const a = fr.get(date);
        const b = fdr.get(date);
        rows.push({
            date,
            fr001: a?.[0] ?? null,
            fr007: a?.[1] ?? null,
            fr014: a?.[2] ?? null,
            // FDR starts 2025-11-20; older days have no FDR fixing at all, which is null, never 0.
            fdr001: b?.[0] ?? null,
            fdr007: b?.[1] ?? null,
            fdr014: b?.[2] ?? null,
        });
    }
    return { data: rows, schema: repoFixingOutput };
}
async function requestJsonPayload(throttle, url, init, signal, label) {
    signal.throwIfAborted();
    const text = await throttle(async () => {
        let response;
        try {
            response = await fetch(url, { ...init, signal });
        }
        catch (error) {
            if (error instanceof Error && error.name === 'AbortError')
                throw error;
            throw sourceError(`${label} request failed: ${error instanceof Error ? error.message : String(error)}`, 'official_http_error');
        }
        const body = await response.text();
        if (!response.ok)
            throw sourceError(`${label} returned HTTP ${response.status}`, 'official_http_error');
        return body;
    });
    try {
        return JSON.parse(text);
    }
    catch {
        throw sourceError(`${label} returned invalid JSON`, 'official_invalid_response');
    }
}
function strictCount(value, label) {
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0)
        return value;
    if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
        const parsed = Number(value.trim());
        if (Number.isSafeInteger(parsed))
            return parsed;
    }
    throw sourceError(`${label} is not a non-negative integer: ${JSON.stringify(value)}`, 'official_invalid_response');
}
function numericValue(value, label) {
    if (value === null || value === undefined)
        return null;
    if (typeof value === 'number') {
        if (!Number.isFinite(value))
            throw sourceError(`${label} is not finite: ${JSON.stringify(value)}`, 'official_invalid_response');
        return value;
    }
    const text = typeof value === 'string' ? value.trim() : '';
    if (text.length === 0)
        return null;
    if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(text)) {
        throw sourceError(`${label} is not numeric: ${JSON.stringify(value)}`, 'official_invalid_response');
    }
    const parsed = Number(text);
    if (!Number.isFinite(parsed))
        throw sourceError(`${label} is not finite: ${JSON.stringify(value)}`, 'official_invalid_response');
    return parsed;
}
function beijingDateParts() {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
        timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(new Date()).map((part) => [part.type, part.value]));
    return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day) };
}
function beijingToday() {
    const { year, month, day } = beijingDateParts();
    return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
function nbsName(value) {
    return String(value ?? '').replace(/\s+/gu, '').replace(/（/gu, '(').replace(/）/gu, ')');
}
function monthParam(value, name) {
    if (typeof value !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/u.test(value)) {
        throw new Error(`parameter ${name} must be YYYY-MM`);
    }
    return value;
}
function nbsPeriodCode(value) {
    return `${value.slice(0, 4)}${value.slice(5, 7)}MM`;
}
const nbsMacroOutput = {
    type: 'array',
    items: {
        type: 'object',
        properties: {
            period: { type: 'string', description: '统计期 YYYY-MM（如 2026-11）' },
            indicator: { type: 'string', description: '指标名（统计局原表口径）' },
            value: { type: 'number', description: '指标值；口径随 indicator 与 unit 而变（指数/亿元/万人等），不跨指标相加' },
            unit: nullableString('单位原文；上游「无」/空为 null'),
            table: { type: 'string', description: '所属统计表名' },
        },
        required: ['period', 'indicator', 'value', 'unit', 'table'],
        additionalProperties: false,
    },
};
const nbsMacroInput = {
    type: 'object',
    properties: {
        indicator: {
            type: 'string',
            enum: Object.keys(NBS_PRESETS),
            description: 'industrial=规上工业增加值增速；fixed_investment=固定资产投资概况；unemployment=城镇调查失业率；real_estate=房地产开发投资情况',
        },
        start_month: { type: 'string', description: '起始统计期 YYYY-MM（含）' },
        end_month: { type: 'string', description: '截止统计期 YYYY-MM（含）；省略取今年 12 月' },
    },
    required: ['indicator', 'start_month'],
    additionalProperties: false,
};
function normalizeNbsMacro(input) {
    if (!isRecord(input))
        throw new Error('params must be an object');
    const params = input;
    assertKnown(params, ['indicator', 'start_month', 'end_month']);
    const indicator = String(params.indicator ?? '');
    if (!(indicator in NBS_PRESETS))
        throw new Error(`parameter indicator must be one of ${Object.keys(NBS_PRESETS).join(', ')}`);
    const start = monthParam(params.start_month, 'start_month');
    const end = params.end_month === undefined ? `${beijingDateParts().year}-12` : monthParam(params.end_month, 'end_month');
    if (start > end)
        throw new Error('parameter start_month must not be later than end_month');
    return { indicator, start_month: start, end_month: end };
}
async function nbsCall(path, query, body, signal) {
    const url = new URL(NBS_BASE + path);
    for (const [key, value] of Object.entries(query ?? {}))
        url.searchParams.set(key, value);
    const payload = await requestJsonPayload(nbsThrottle, url.toString(), {
        method: body === undefined ? 'GET' : 'POST',
        headers: NBS_HEADERS,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }, signal, 'NBS');
    if (!isRecord(payload) || payload.success !== true || payload.data === null || payload.data === undefined) {
        throw sourceError(`NBS returned an error: ${JSON.stringify(payload).slice(0, 200)}`, 'official_upstream_error');
    }
    return payload.data;
}
async function nbsChildren(pid, signal) {
    const data = await nbsCall('/new/queryIndexTreeAsync', { pid, code: '1' }, undefined, signal);
    if (!Array.isArray(data) || !data.every(isRecord))
        throw sourceError('NBS catalogue is not a row list', 'official_invalid_response');
    return data;
}
function nbsNodeId(node) {
    if (typeof node._id !== 'string' || node._id.length === 0)
        throw sourceError('NBS catalogue node has no _id', 'official_invalid_response');
    return node._id;
}
async function nbsLocate(path, signal) {
    const roots = await nbsChildren('', signal);
    if (roots.length === 0)
        throw sourceError('NBS catalogue root is empty', 'official_invalid_response');
    const rootId = nbsNodeId(roots[0]);
    let nodes = [roots[0]];
    for (let depth = 0; depth < path.length; depth += 1) {
        const children = await nbsChildren(nbsNodeId(nodes[0]), signal);
        const want = nbsName(path[depth]);
        let matched = children.filter((child) => nbsName(child.name) === want);
        if (matched.length === 0 && depth === path.length - 1)
            matched = children.filter((child) => nbsName(child.name).startsWith(want));
        if (matched.length === 0) {
            throw sourceError(`NBS catalogue has no「${path[depth]}」under this level (available: ${children.map((child) => nbsName(child.name)).join(' / ')})`, 'official_invalid_response');
        }
        nodes = matched;
    }
    return { rootId, nodes };
}
async function executeNbsMacro(params, signal) {
    const indicator = String(params.indicator);
    const start = String(params.start_month);
    const end = String(params.end_month);
    const first = nbsPeriodCode(start);
    const last = nbsPeriodCode(end);
    const { rootId, nodes } = await nbsLocate(NBS_PRESETS[indicator], signal);
    const rows = [];
    for (const node of nodes) {
        if (typeof node.isLeaf !== 'boolean')
            throw sourceError('NBS catalogue isLeaf is not a boolean', 'official_invalid_response');
        if (!node.isLeaf)
            throw new Error(`NBS node「${nbsName(node.name)}」is a category, not a leaf`);
        const cid = nbsNodeId(node);
        const listing = await nbsCall('/new/queryIndicatorsByCid', { cid, dt: '', name: '' }, undefined, signal);
        if (!isRecord(listing) || !Array.isArray(listing.list) || !listing.list.every(isRecord)) {
            throw sourceError('NBS indicator listing shape changed', 'official_invalid_response');
        }
        const ids = listing.list.map((item) => item._id).filter((id) => typeof id === 'string' && id.length > 0);
        if (ids.length === 0)
            throw sourceError(`NBS「${nbsName(node.name)}」has no indicators`, 'official_invalid_response');
        const periods = await nbsCall('/stream/esData', undefined, {
            cid, indicatorIds: ids, daCatalogId: '', showType: '1', rootId,
            das: [{ text: '全国', value: '000000000000' }], dts: [`${first}-${last}`],
        }, signal);
        if (!Array.isArray(periods) || !periods.every(isRecord))
            throw sourceError('NBS esData result is not a row list', 'official_invalid_response');
        for (const period of periods) {
            const stamp = String(period.code ?? '');
            if (!/^\d{4}(0[1-9]|1[0-2])MM$/u.test(stamp) || stamp < first || stamp > last) {
                throw sourceError(`NBS returned period ${JSON.stringify(period.code)} outside ${first}..${last}`, 'official_invalid_response');
            }
            const label = `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}`;
            if (!Array.isArray(period.values))
                throw sourceError(`NBS ${label} values is not an array`, 'official_invalid_response');
            for (const cell of period.values) {
                if (!isRecord(cell))
                    throw sourceError('NBS data cell is not an object', 'official_invalid_response');
                const value = numericValue(cell.value, `NBS ${label} value`);
                if (value === null)
                    continue;
                const name = nbsName(cell.i_showname);
                if (name.length === 0)
                    throw sourceError(`NBS ${label} cell has no indicator name`, 'official_invalid_response');
                const unitText = cell.du_name;
                rows.push({
                    period: label,
                    indicator: name,
                    value,
                    unit: unitText === '无' || unitText === '' || unitText === null || unitText === undefined ? null : String(unitText),
                    table: nbsName(node.name),
                });
            }
        }
    }
    const seen = new Set();
    for (const row of rows) {
        const key = `${String(row.period)}|${String(row.indicator)}|${String(row.table)}`;
        if (seen.has(key))
            throw sourceError(`NBS repeats ${key}`, 'official_invalid_response');
        seen.add(key);
    }
    rows.sort((left, right) => String(left.period).localeCompare(String(right.period))
        || String(left.table).localeCompare(String(right.table))
        || String(left.indicator).localeCompare(String(right.indicator)));
    return { data: rows, schema: nbsMacroOutput };
}
const centralParityOutput = {
    type: 'array',
    items: {
        type: 'object',
        properties: {
            date: { type: 'string', description: '公布日 YYYY-MM-DD（每个交易日 9:15 公布，北京时间）' },
            pair: { type: 'string', description: '货币对，写法照外汇交易中心：USD/CNY、100JPY/CNY（100 日元兑人民币）、CNY/KRW（1 人民币兑韩元）' },
            rate: { type: 'number', description: '中间价原值（元/100 外币 或 外币/元，按 pair 写法）' },
        },
        required: ['date', 'pair', 'rate'],
        additionalProperties: false,
    },
};
const centralParityInput = {
    type: 'object',
    properties: {
        start_date: { type: 'string', description: '区间起点 YYYY-MM-DD（含）' },
        end_date: { type: 'string', description: '区间终点 YYYY-MM-DD（含）；省略取北京时间今天' },
        pairs: {
            type: 'array',
            items: { type: 'string', enum: CNY_PAIRS },
            description: `货币对列表；省略取 ${CNY_DEFAULT_PAIRS.join(', ')}。写法照来源，共 ${CNY_PAIRS.length} 个`,
        },
    },
    required: ['start_date'],
    additionalProperties: false,
};
function normalizeCentralParity(input) {
    if (!isRecord(input))
        throw new Error('params must be an object');
    const params = input;
    assertKnown(params, ['start_date', 'end_date', 'pairs']);
    const start = parameterDate(params.start_date, 'start_date');
    const end = params.end_date === undefined ? undefined : parameterDate(params.end_date, 'end_date');
    if (end !== undefined && start > end)
        throw new Error('parameter start_date must not be later than end_date');
    let pairs = CNY_DEFAULT_PAIRS;
    if (params.pairs !== undefined) {
        if (!Array.isArray(params.pairs) || params.pairs.length === 0)
            throw new Error('parameter pairs must be a non-empty array of currency pairs');
        const normalized = params.pairs.map((pair) => {
            if (typeof pair !== 'string')
                throw new Error('parameter pairs must contain strings');
            const upper = pair.trim().toUpperCase();
            if (!CNY_PAIRS.includes(upper))
                throw new Error(`parameter pairs contains unsupported pair ${JSON.stringify(pair)}; allowed: ${CNY_PAIRS.join(', ')}`);
            return upper;
        });
        pairs = [...new Set(normalized)];
    }
    return { start_date: start, ...(end === undefined ? {} : { end_date: end }), pairs };
}
function parityWindows(start, end) {
    const windows = [];
    let cursor = start;
    while (cursor <= end) {
        const stopDate = new Date(`${cursor}T00:00:00Z`);
        stopDate.setUTCDate(stopDate.getUTCDate() + 359);
        const stop = stopDate.toISOString().slice(0, 10) < end ? stopDate.toISOString().slice(0, 10) : end;
        windows.push([cursor, stop]);
        const next = new Date(`${stop}T00:00:00Z`);
        next.setUTCDate(next.getUTCDate() + 1);
        cursor = next.toISOString().slice(0, 10);
    }
    return windows;
}
async function executeCentralParity(params, signal) {
    const start = String(params.start_date);
    const end = typeof params.end_date === 'string' ? params.end_date : beijingToday();
    const wanted = params.pairs;
    const rows = [];
    for (const [begin, stop] of parityWindows(start, end)) {
        let page = 1;
        let pages = 1;
        let total = null;
        let columns = null;
        const records = [];
        while (page <= pages) {
            const url = new URL(`${CHINAMONEY_API}cm-u-bk-ccpr/CcprHisNew`);
            url.searchParams.set('startDate', begin);
            url.searchParams.set('endDate', stop);
            url.searchParams.set('currency', wanted.join(','));
            url.searchParams.set('pageNum', String(page));
            url.searchParams.set('pageSize', '50');
            const payload = await requestJsonPayload(chinamoneyThrottle, url.toString(), {
                headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://www.chinamoney.com.cn/chinese/bkccpr/' },
            }, signal, 'CFETS central parity');
            if (!isRecord(payload) || !isRecord(payload.head) || String(payload.head.rep_code ?? '') !== '200') {
                throw sourceError(`CFETS central parity returned an error: ${JSON.stringify(payload).slice(0, 200)}`, 'official_upstream_error');
            }
            if (!isRecord(payload.data))
                throw sourceError('CFETS central parity data is not an object', 'official_invalid_response');
            if (payload.data.flagMessage)
                throw sourceError(`CFETS central parity rejected the request: ${String(payload.data.flagMessage)}`, 'official_upstream_error');
            const pageCount = strictCount(payload.data.pageTotal, 'CFETS central parity pageTotal');
            const count = strictCount(payload.data.total, 'CFETS central parity total');
            if (total === null) {
                pages = pageCount;
                total = count;
            }
            else if (pageCount !== pages || count !== total) {
                throw sourceError(`CFETS central parity totals changed while paging (${pages}/${total} -> ${pageCount}/${count})`, 'official_invalid_response');
            }
            if (!Array.isArray(payload.records) || !payload.records.every(isRecord)) {
                throw sourceError('CFETS central parity records is not a row list', 'official_invalid_response');
            }
            if (pageCount > 0) {
                const labelsRaw = payload.data.searchlist;
                if (!Array.isArray(labelsRaw) || !labelsRaw.every((label) => typeof label === 'string')) {
                    throw sourceError('CFETS central parity searchlist is not a string list', 'official_invalid_response');
                }
                const pageLabels = labelsRaw;
                const previous = columns;
                if (previous === null) {
                    if (pageLabels.length !== wanted.length || new Set(pageLabels).size !== pageLabels.length || pageLabels.some((label) => !wanted.includes(label))) {
                        throw sourceError(`CFETS central parity columns ${JSON.stringify(pageLabels)} do not match requested pairs ${JSON.stringify(wanted)}`, 'official_invalid_response');
                    }
                    columns = pageLabels;
                }
                else if (pageLabels.length !== previous.length || pageLabels.some((label, index) => label !== previous[index])) {
                    throw sourceError('CFETS central parity columns changed between pages', 'official_invalid_response');
                }
            }
            records.push(...payload.records);
            page += 1;
        }
        if (records.length !== total) {
            throw sourceError(`CFETS central parity ${begin}..${stop} expected ${String(total)} rows but received ${records.length}`, 'official_invalid_response');
        }
        for (const raw of records) {
            const rawDate = String(raw.date ?? '').trim();
            const dateText = /^\d{8}$/u.test(rawDate) ? `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}` : rawDate.slice(0, 10);
            if (!isCalendarDate(dateText))
                throw sourceError(`CFETS central parity row has invalid date ${JSON.stringify(raw.date)}`, 'official_invalid_response');
            if (dateText < begin || dateText > stop)
                throw sourceError(`CFETS central parity returned ${dateText} outside ${begin}..${stop}`, 'official_invalid_response');
            if (!Array.isArray(raw.values) || columns === null || raw.values.length !== columns.length) {
                throw sourceError('CFETS central parity row shape changed', 'official_invalid_response');
            }
            const labels = columns;
            for (let index = 0; index < labels.length; index += 1) {
                const rate = numericValue(raw.values[index], `CFETS central parity ${dateText} ${labels[index]}`);
                if (rate !== null)
                    rows.push({ date: dateText, pair: labels[index], rate });
            }
        }
    }
    const seen = new Set();
    for (const row of rows) {
        const key = `${String(row.date)}|${String(row.pair)}`;
        if (seen.has(key))
            throw sourceError(`CFETS central parity repeats ${key}`, 'official_invalid_response');
        seen.add(key);
    }
    rows.sort((left, right) => String(left.pair).localeCompare(String(right.pair)) || String(left.date).localeCompare(String(right.date)));
    return { data: rows, schema: centralParityOutput };
}
function createSource(options) {
    const schema = {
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
    };
    const normalize = (params) => {
        if (!isRecord(params))
            throw new Error('params must be an object');
        return options.normalize(params);
    };
    return {
        schema,
        normalizeParams: normalize,
        validateOutput: options.validateOutput,
        execute: async (request, signal) => options.execute(normalize(request.params), signal),
    };
}
export function createOfficialSources() {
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
        createSource({
            capability: 'nbs_macro', cacheMaxAgeMs: DAILY_CACHE_MS, name: 'get_nbs_macro',
            summary: '国家统计局数据库（工业增加值/固定资产投资/失业率/房地产开发投资）',
            description: '获取国家统计局「国家数据」官方接口的月度长表（全国口径）。本能力只承接本仓东财宏观 9 表没有的四个缺口：`industrial` 规上工业增加值增长速度、`fixed_investment` 固定资产投资概况、`unemployment` 城镇调查失业率、`real_estate` 房地产开发投资情况（目录路径由 2026-12-15 统计局目录实测定位：「房地产」→「房地产开发投资情况」为叶子）；CPI/PPI/GDP/M2/社零/进出口仍用东财现有能力，不重复建。`start_month` 必填、`end_month` 可选（默认今年 12 月），均为 YYYY-MM 统计期。返回长表：`period`（YYYY-MM）/`indicator`（指标名，统计局原表口径）/`value`（指标值，量纲随指标与 unit 而变，⛔ 不同 indicator 不可相加）/`unit`（原文，「无」/空为 null）/`table`（统计表名）。⛔ 统计局每年 1、2 月的工业、投资只发累计值，当月值缺是正常的；统计局会修订历史数，取到的是当前版本、不是当时首发的数。未发布期不返回行；区间内没有已发布数据时返回成功空数组，是合法空、不是取数失败。同一天同一期同一指标出现重复、返回期超出请求区间、目录/指标列表结构变化一律响亮失败。一次调用约数秒（先走目录），不并发。',
            inputSchema: nbsMacroInput,
            outputSchema: nbsMacroOutput,
            allowed: ['indicator', 'start_month', 'end_month'],
            normalize: normalizeNbsMacro,
            validateOutput: (data) => Array.isArray(data) && data.every((row) => isRecord(row) && typeof row.period === 'string' && typeof row.indicator === 'string' && typeof row.value === 'number' && (row.unit === null || typeof row.unit === 'string') && typeof row.table === 'string'),
            execute: executeNbsMacro,
        }),
        createSource({
            capability: 'cny_central_parity', cacheMaxAgeMs: DAILY_CACHE_MS, name: 'get_cny_central_parity',
            summary: '人民币汇率中间价（外汇交易中心官方，25 个货币对）',
            description: '获取人民币汇率中间价（中国货币网 = 外汇交易中心官方，每个交易日 9:15 公布）。返回长表 date / pair / rate；`pairs` 可选，省略取 USD/CNY、EUR/CNY、100JPY/CNY、HKD/CNY 四对，可选共 25 对（写法照来源：`100JPY/CNY` 是 100 日元兑人民币，`CNY/KRW` 是 1 人民币兑韩元）。官方一次最多给一年，本层按 360 天自动切片，每期翻满并核对条数与页内列名；翻页途中总数/列名变化、行日期不在请求窗口、values 长度与列数不符一律响亮失败。同一天同一货币对重复同样失败。⛔ 与 `eastmoney_global_quote` 的 USDCNH 不是同一口径：那是离岸现货，这是官方中间价；不要混用。早年还没挂牌的货币对没有行；非交易日/无数据区间返回成功空数组（合法空，不是取数失败）。⛔ 汇率是「元/100 外币」还是「外币/元」由 pair 写法决定（CNY/XXX 是 1 元兑 XXX），跨 pair 不可直接比大小。',
            inputSchema: centralParityInput,
            outputSchema: centralParityOutput,
            allowed: ['start_date', 'end_date', 'pairs'],
            normalize: normalizeCentralParity,
            validateOutput: (data) => Array.isArray(data) && data.every((row) => isRecord(row) && typeof row.date === 'string' && typeof row.pair === 'string' && typeof row.rate === 'number'),
            execute: executeCentralParity,
        }),
    ];
}
