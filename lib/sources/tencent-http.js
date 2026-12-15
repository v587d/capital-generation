import { buildDataKey } from '../data-collector/hub.js';
import { getDataTimeContract } from '../time/tools.js';
import { isLikelyIndex, normalizeSecurityCodes, parseSecurityCode, requireTencentSecurity } from './security-code.js';
// Shared core holds HK/US snapshots, smartbox and the one throttle chain; this file only defines
// capabilities and K-line/tick orchestration. Two throttles = no throttle.
import { QUOTE_URL, aShareQuoteTime, callIfzqHosts, fetchOffshoreIndexQuotes, fetchOffshoreQuotes, isRecord, normalizeHkCode, normalizeOffshoreIndexCode, normalizeUsCode, numberOrNull, offshoreQuoteTime, requiredNumber, resolveUsKlineSymbol, sourceError, US_QUOTE_FIELDS, tencentGetText as getText, } from './tencent-public-core.js';
const TICK_URL = 'https://web.ifzq.gtimg.cn/appstock/app/dealinfo/getMingxiV2';
const KLINE_MINUTES = new Set(['m1', 'm5', 'm15', 'm30', 'm60']);
const KLINE_PERIODS = new Set(['day', 'week', 'month', 'm1', 'm5', 'm15', 'm30', 'm60']);
const KLINE_SPAN_DAYS = { day: 700, week: 3650, month: 18250 };
// Tencent serves the tick list from several copies that split/merge trades differently, so seq is only
// comparable inside one batch. Page backwards from the newest print and splice copies only at a whole
// second whose trades match byte for byte (upstream v3.10.5). Copies differ by 3-8 sequence numbers.
const TICK_BATCH = 100;
const TICK_OVERLAP = 20;
const TICK_ANCHOR = 5;
const TICK_RETRIES = 5;
const TICK_MAX_CALLS = 400;
const TICK_SESSION_END = '15:00:59';
const quoteOutput = {
    type: 'array',
    items: {
        type: 'object',
        properties: {
            code: { type: 'string' },
            tencent_symbol: { type: 'string' },
            name: { type: 'string' },
            price: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            last_close: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            open: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            change_amt: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            change_pct: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            high: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            low: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            amount_wan: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            turnover_pct: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            pe_ttm: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            amplitude_pct: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            float_mcap_yi: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            mcap_yi: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            pb: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            limit_up: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            limit_down: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            vol_ratio: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            pe_static: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            quote_time: { type: 'string', description: '交易所当地时间（北京时间），不是抓取时刻' },
            is_stale: { type: 'boolean' },
            stale_reason: { oneOf: [{ type: 'string' }, { type: 'null' }] },
        },
        additionalProperties: true,
    },
};
const klineOutput = {
    type: 'array',
    items: {
        type: 'object',
        properties: {
            code: { type: 'string' },
            tencent_symbol: { type: 'string' },
            adjust: { type: 'string' },
            date: { type: 'string' },
            datetime: { type: 'string' },
            open: { type: 'number' },
            high: { type: 'number' },
            low: { type: 'number' },
            close: { type: 'number' },
            volume: { type: 'number', description: '成交量；单位见 volume_unit（科创板是股，其余是手，不是同一量纲）' },
            volume_unit: { enum: ['lot', 'share'], description: '科创板（688/689）为 share，其余（含 ETF 588、指数）为 lot' },
            amount: { oneOf: [{ type: 'number' }, { type: 'null' }], description: '日周月成交额（元；B 股为美元/港元）。上游以万元两位小数给出、本层 ×10000；分钟线没有该字段，不出现在行里' },
            turnover_rate_pct: { oneOf: [{ type: 'number' }, { type: 'null' }], description: '日周月换手率（百分数原值，%）；分钟线来自第 8 个字段基点 ÷100' },
        },
        additionalProperties: true,
    },
};
/**
 * Tencent reports K-line volume in 股 for 科创板 (688/689) and in 手 for every other instrument —
 * main board, 创业板, B 股, ETF (including the 科创板 ETFs 588xxx), LOF, REITs and indices. Same rule
 * for daily/weekly/monthly and minute bars, adjusted or not. Upstream v3.10.1 documented this after
 * counting against the TDX post-close package (shares); the K-line docs used to say 手 for all, which
 * makes 科创板 volume come out 100× too small when converted.
 */
function volumeUnitOf(canonical) {
    return /^68[89]/u.test(canonical.slice(0, 6)) ? 'share' : 'lot';
}
const ticksOutput = {
    type: 'object',
    properties: {
        date: { type: 'string' },
        code: { type: 'string' },
        tencent_symbol: { type: 'string' },
        rows: {
            type: 'array',
            items: {
                type: 'object',
                properties: {
                    time: { type: 'string', description: '北京时间 HH:MM:SS' },
                    seq: { type: 'integer', description: '本次调用从 0 起重新编的序号；腾讯各份明细的原始编号不可比（连续竞价缺号会失败，盘后缺号见 missing_seq）' },
                    price: { type: 'number' },
                    change: { type: 'number', description: '较上一笔的价差' },
                    volume: { type: 'number', description: '成交量，单位手（科创板也是手，与 tencent_kline 的 volume_unit 不同）' },
                    amount: { type: 'number', description: '成交额，单位元' },
                    side: { enum: ['B', 'S', 'M'] },
                },
                additionalProperties: true,
            },
        },
        missing_seq: { type: 'array', items: { type: 'integer' }, description: '盘后定价段跳过的序号（按本能力的 seq 编号）；末尾缺的从序号看不出来' },
    },
    required: ['date', 'code', 'tencent_symbol', 'rows', 'missing_seq'],
    additionalProperties: true,
};
function assertKnown(values, allowed) {
    for (const key of Object.keys(values))
        if (!allowed.includes(key))
            throw new Error(`unsupported parameter: ${key}`);
}
function strictDate(value, name) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
        throw new Error(`parameter ${name} must be YYYY-MM-DD`);
    const parsed = new Date(`${value}T00:00:00Z`);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value)
        throw new Error(`parameter ${name} must be a valid YYYY-MM-DD date`);
    return value;
}
function integer(value, name, min, max) {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max)
        throw new Error(`parameter ${name} must be an integer from ${min} to ${max}`);
    return value;
}
function parseCodeParams(params, name = 'code') {
    const code = requireTencentSecurity(parseSecurityCode(params[name], name), name);
    return { code, canonical: code.canonical };
}
function normalizeQuote(params) {
    if (!isRecord(params))
        throw new Error('params must be an object');
    assertKnown(params, ['codes']);
    const codes = normalizeSecurityCodes(params.codes, 'codes', 50).map((code) => requireTencentSecurity(code, 'codes').canonical);
    return { codes };
}
function normalizeKline(params) {
    if (!isRecord(params))
        throw new Error('params must be an object');
    assertKnown(params, ['code', 'period', 'adjust', 'start', 'end', 'count']);
    const { code } = parseCodeParams(params);
    if (code.market === 'BJ')
        throw new Error('parameter code: Tencent K-line endpoint supports SH/SZ only');
    const period = params.period === undefined ? 'day' : String(params.period).toLowerCase();
    if (!KLINE_PERIODS.has(period))
        throw new Error('parameter period must be day/week/month/m1/m5/m15/m30/m60');
    const adjust = params.adjust === undefined ? undefined : String(params.adjust).toLowerCase();
    if (adjust !== undefined && !['qfq', 'hfq', 'none'].includes(adjust))
        throw new Error('parameter adjust must be qfq, hfq, or none');
    const start = params.start === undefined ? undefined : strictDate(params.start, 'start');
    const end = params.end === undefined ? undefined : strictDate(params.end, 'end');
    if (end !== undefined && start === undefined)
        throw new Error('parameter end requires start');
    if (start !== undefined && end !== undefined && start > end)
        throw new Error('parameter start must not be later than end');
    const count = params.count === undefined ? undefined : integer(params.count, 'count', 1, KLINE_MINUTES.has(period) ? 320 : 640);
    if (KLINE_MINUTES.has(period) && adjust !== undefined && adjust !== 'none')
        throw new Error('parameter adjust must be none for minute K-lines');
    if (KLINE_MINUTES.has(period) && (start !== undefined || end !== undefined))
        throw new Error('parameter start/end are only supported for day/week/month K-lines');
    return {
        code: code.canonical,
        period,
        ...(adjust === undefined ? {} : { adjust }),
        ...(start === undefined ? {} : { start }),
        ...(end === undefined ? {} : { end }),
        ...(count === undefined ? {} : { count }),
    };
}
function normalizeTicks(params) {
    if (!isRecord(params))
        throw new Error('params must be an object');
    assertKnown(params, ['code']);
    const { code } = parseCodeParams(params);
    if (code.isIndex)
        throw new Error('parameter code must be a stock or ETF, not an index');
    if (code.market === 'BJ')
        throw new Error('parameter code: Tencent tick endpoint supports SH/SZ only');
    return { code: code.canonical };
}
function parseQuoteRows(text, requested) {
    const rows = [];
    for (const line of text.split(';')) {
        const match = /^v_(sh|sz)(\d{6})="([^"]*)"/.exec(line.trim());
        if (!match)
            continue;
        const symbol = `${match[1]}${match[2]}`;
        const code = requested.get(symbol);
        if (!code)
            continue;
        const values = match[3].split('~');
        if (values.length < 53)
            throw sourceError(`Tencent quote ${symbol} returned ${values.length} fields, expected at least 53`, 'tencent_invalid_response');
        const quoteTime = aShareQuoteTime(values[30]);
        if (quoteTime === null)
            throw sourceError(`Tencent quote ${symbol} has an unreadable timestamp ${JSON.stringify(values[30] ?? '')}`, 'tencent_invalid_response');
        const value = (index) => numberOrNull(values[index]);
        const row = {
            code: code.canonical,
            tencent_symbol: symbol,
            name: values[1] ?? '',
            price: value(3),
            last_close: value(4),
            open: value(5),
            change_amt: value(31),
            change_pct: value(32),
            high: value(33),
            low: value(34),
            amount_wan: value(37),
            turnover_pct: value(38),
            pe_ttm: value(39),
            amplitude_pct: value(43),
            float_mcap_yi: value(44),
            mcap_yi: value(45),
            pb: value(46),
            limit_up: value(47),
            limit_down: value(48),
            vol_ratio: value(49),
            pe_static: value(52),
            quote_time: quoteTime,
        };
        const stale = row.amount_wan === 0 && row.price !== null && row.price === row.last_close;
        row.is_stale = stale;
        row.stale_reason = stale
            ? (code.market === 'BJ' && /^(43|83|87)/.test(code.digits) ? 'possible migrated BJ legacy code' : 'zero turnover and price equals previous close')
            : null;
        rows.push(row);
    }
    return rows;
}
async function executeQuote(params, signal) {
    const codes = normalizeSecurityCodes(params.codes, 'codes', 50).map((code) => requireTencentSecurity(code, 'codes'));
    const requested = new Map(codes.map((code) => [code.tencentSymbol, code]));
    const text = await getText(`${QUOTE_URL}${codes.map((code) => code.tencentSymbol).join(',')}`, signal, 'gbk');
    const rows = parseQuoteRows(text, requested);
    if (rows.length === 0) {
        if (text.includes('v_pv_none_match'))
            throw new Error('Tencent returned no matching securities');
        throw sourceError('Tencent quote returned no usable rows', 'tencent_empty_response');
    }
    return { data: rows, schema: quoteOutput };
}
async function callKline(path, param, signal) {
    return { data: await callIfzqHosts({ path, param, label: 'K-line', isEmpty: (data) => Object.keys(data).length === 0 }, signal) };
}
function addDays(date, days) {
    const value = new Date(`${date}T00:00:00Z`);
    value.setUTCDate(value.getUTCDate() + days);
    return value.toISOString().slice(0, 10);
}
function todayUtc() {
    return new Date().toISOString().slice(0, 10);
}
/**
 * Tencent puts `{}` in the 7th column on ordinary sessions, including every index row (indices have
 * no qfqday key and no corporate actions); only a populated value is a real ex-dividend record.
 */
function hasCorporateActionRecord(value) {
    if (value === undefined || value === null || value === '')
        return false;
    if (Array.isArray(value))
        return value.length > 0;
    if (isRecord(value))
        return Object.keys(value).length > 0;
    return true;
}
function parseKlineRows(data, symbol, canonical, period, adjust, start, end) {
    const node = data[symbol];
    if (!isRecord(node))
        throw sourceError(`Tencent K-line ${symbol} response has no symbol node`, 'tencent_invalid_response');
    const key = adjust === 'none' ? period : `${adjust}${period}`;
    // Pre-listing week/month ranges come back as a placeholder object instead of an array.
    const placeholder = (value) => isRecord(value) && isRecord(value['-1']) && value['-1']['9'] === '1';
    const raw = node[key] ?? node[period];
    const items = placeholder(raw) ? [] : raw;
    if (!Array.isArray(items))
        throw sourceError(`Tencent K-line ${symbol} response has no ${key}/${period} array`, 'tencent_invalid_response');
    if (key !== period && Array.isArray(node[key]) && node[key].length === 0 && Array.isArray(node[period]) && node[period].length > 0) {
        throw sourceError(`Tencent K-line ${symbol} returned empty ${key} beside non-empty raw ${period}`, 'tencent_invalid_response');
    }
    const rows = [];
    const volume_unit = volumeUnitOf(canonical);
    for (const item of items) {
        if (!Array.isArray(item) || item.length < 6)
            throw sourceError(`Tencent K-line ${symbol} row shape changed`, 'tencent_invalid_response');
        const rawDate = String(item[0]);
        const date = /^\d{8}$/u.test(rawDate) ? `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}` : rawDate;
        // The new endpoint only honours the end date and hands back up to n bars ending there; older bars
        // are dropped locally. A bar newer than the requested end means another request's page.
        if (start !== undefined && end !== undefined) {
            if (date > end)
                throw sourceError(`Tencent K-line ${symbol} returned out-of-range date ${date}`, 'tencent_invalid_response');
            if (date < start)
                continue;
        }
        // A populated 7th column is an ex-dividend record. If the adjusted key is absent, those prices are raw.
        if (key !== period && !(key in node) && item.length > 6 && hasCorporateActionRecord(item[6])) {
            throw sourceError(`Tencent K-line ${symbol} ${date} has a corporate action record but no ${key} series; refusing to label raw prices as adjusted`, 'tencent_invalid_response');
        }
        const amountWan = item.length > 8 && item[8] !== '' && item[8] !== null && item[8] !== undefined ? requiredNumber(item[8], 'amount') : null;
        rows.push({
            code: canonical,
            tencent_symbol: symbol,
            adjust,
            date,
            open: requiredNumber(item[1], 'open'),
            high: requiredNumber(item[3], 'high'),
            low: requiredNumber(item[4], 'low'),
            close: requiredNumber(item[2], 'close'),
            volume: requiredNumber(item[5], 'volume'),
            volume_unit,
            amount: amountWan === null ? null : Math.round(amountWan * 10000 * 100) / 100,
            turnover_rate_pct: item.length > 7 ? numberOrNull(item[7]) : null,
        });
    }
    return rows;
}
async function executeKline(params, signal) {
    const code = requireTencentSecurity(parseSecurityCode(params.code, 'code'), 'code');
    const period = String(params.period ?? 'day');
    const adjust = String(params.adjust ?? (KLINE_MINUTES.has(period) ? 'none' : 'qfq'));
    const start = params.start;
    const end = params.end;
    const count = Number(params.count ?? (KLINE_MINUTES.has(period) ? 320 : 320));
    const symbol = code.tencentSymbol;
    if (KLINE_MINUTES.has(period)) {
        const result = await callKline('/appstock/app/kline/mkline', `${symbol},${period},,${count}`, signal);
        const node = result.data[symbol];
        if (!isRecord(node) || !Array.isArray(node[period]))
            throw sourceError(`Tencent minute K-line ${symbol} response has no ${period} array`, 'tencent_invalid_response');
        const rows = [];
        const seen = new Set();
        const volume_unit = volumeUnitOf(code.canonical);
        for (const item of node[period]) {
            if (!Array.isArray(item) || item.length < 6)
                throw sourceError(`Tencent minute K-line ${symbol} row shape changed`, 'tencent_invalid_response');
            const stamp = String(item[0]);
            if (seen.has(stamp))
                throw sourceError(`Tencent minute K-line ${symbol} contains duplicate ${stamp}`, 'tencent_invalid_response');
            seen.add(stamp);
            rows.push({
                code: code.canonical,
                tencent_symbol: symbol,
                adjust: 'none',
                datetime: stamp.length === 12 ? `${stamp.slice(0, 4)}-${stamp.slice(4, 6)}-${stamp.slice(6, 8)} ${stamp.slice(8, 10)}:${stamp.slice(10, 12)}` : stamp,
                open: requiredNumber(item[1], 'open'),
                high: requiredNumber(item[3], 'high'),
                low: requiredNumber(item[4], 'low'),
                close: requiredNumber(item[2], 'close'),
                volume: requiredNumber(item[5], 'volume'),
                volume_unit,
                turnover_rate_pct: item.length > 7 ? (numberOrNull(item[7]) === null ? null : numberOrNull(item[7]) / 100) : null,
            });
        }
        if (rows.length === 0)
            throw new Error(`Tencent minute K-line ${symbol} returned no rows`);
        return { data: rows, schema: klineOutput };
    }
    const last = end ?? todayUtc();
    const windows = [];
    if (start !== undefined) {
        const span = KLINE_SPAN_DAYS[period];
        let cursor = start;
        while (cursor <= last) {
            const stop = cursor <= last ? (addDays(cursor, span - 1) < last ? addDays(cursor, span - 1) : last) : last;
            windows.push([cursor, stop, 640]);
            cursor = addDays(stop, 1);
        }
    }
    else {
        windows.push(['', '', count]);
    }
    const all = [];
    const seen = new Set();
    for (const [windowStart, windowEnd, windowCount] of windows) {
        // Never the old fqkline/get: without start it splices cached history with today's realtime price
        // and can return one extra bar (upstream v3.11.1: hfq latest close was halved), and its hosts
        // intermittently answer HTTP 501.
        const result = await callKline('/appstock/app/newfqkline/get', `${symbol},${period},${windowStart},${windowEnd},${windowCount},${adjust === 'none' ? '' : adjust}`, signal);
        for (const row of parseKlineRows(result.data, symbol, code.canonical, period, adjust, windowStart || undefined, windowEnd || undefined)) {
            const key = row.date;
            if (seen.has(key))
                throw sourceError(`Tencent K-line ${symbol} contains duplicate ${key}`, 'tencent_invalid_response');
            seen.add(key);
            if (Number(row.open) <= 0 || Number(row.high) <= 0 || Number(row.low) <= 0 || Number(row.close) <= 0)
                throw sourceError(`Tencent ${adjust} K-line ${symbol} contains a non-positive price`, 'tencent_invalid_response');
            all.push(row);
        }
    }
    all.sort((left, right) => String(left.date).localeCompare(String(right.date)));
    if (all.length === 0)
        throw new Error(`Tencent K-line ${symbol} returned no rows`);
    return { data: all, schema: klineOutput };
}
function todayShanghai() {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
    const of = (type) => parts.find((part) => part.type === type)?.value ?? '';
    return `${of('year')}-${of('month')}-${of('day')}`;
}
function parseSnapshot(text, symbol) {
    const match = new RegExp(`v_${symbol}="([^"]*)"`).exec(text);
    if (!match)
        throw new Error(`Tencent quote returned no snapshot for ${symbol}`);
    const fields = match[1].split('~');
    if (fields.length < 36 || !/^\d{14}$/.test(fields[30] ?? ''))
        throw sourceError(`Tencent quote snapshot ${symbol} shape changed`, 'tencent_invalid_response');
    const parts = String(fields[35]).split('/');
    if (parts.length !== 3)
        throw sourceError(`Tencent quote snapshot ${symbol} amount field changed`, 'tencent_invalid_response');
    const date = `${fields[30].slice(0, 4)}-${fields[30].slice(4, 6)}-${fields[30].slice(6, 8)}`;
    return { date, clock: fields[30].slice(8), amount: requiredNumber(parts[2], 'amount') };
}
function tickTradeDate(value, symbol) {
    const text = String(value ?? '').trim();
    const match = /^(\d{4})(\d{2})(\d{2})$/.exec(text) ?? /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
    if (!match)
        throw sourceError(`Tencent ticks ${symbol} returned an unreadable trade date ${JSON.stringify(value)}`, 'tencent_invalid_response');
    const date = `${match[1]}-${match[2]}-${match[3]}`;
    const parsed = new Date(`${date}T00:00:00Z`);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date)
        throw sourceError(`Tencent ticks ${symbol} returned an invalid trade date ${JSON.stringify(value)}`, 'tencent_invalid_response');
    return date;
}
/** One page of the tick feed: up to 100 prints with source sequence <= cursor (newest page when cursor is null). */
async function fetchTickBatch(symbol, cursor, signal) {
    const url = new URL(TICK_URL);
    url.searchParams.set('code', symbol);
    url.searchParams.set('limit', String(TICK_BATCH));
    url.searchParams.set('direction', '1');
    if (cursor !== null)
        url.searchParams.set('id', String(cursor));
    const text = await getText(url.toString(), signal);
    let payload;
    try {
        payload = JSON.parse(text);
    }
    catch {
        throw sourceError(`Tencent ticks ${symbol} returned non-JSON, probably an error page`, 'tencent_invalid_response');
    }
    // `code` must be the integer 0: the source sends JSON false for bad requests and false would pass `== 0`.
    if (!isRecord(payload) || payload.code !== 0 || !isRecord(payload.data))
        throw sourceError(`Tencent ticks ${symbol} returned an unexpected payload`, 'tencent_invalid_response');
    const data = payload.data;
    const items = data.data;
    if (!Array.isArray(items) || !items.every((item) => typeof item === 'string'))
        throw sourceError(`Tencent ticks ${symbol} data.data is not a string list`, 'tencent_invalid_response');
    const rows = [];
    for (const raw of [...items].reverse()) { // the endpoint lists the newest print first
        const fields = raw.split('/');
        if (fields.length !== 7 || !/^\d+$/.test(fields[0]) || !/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(fields[1]) || !['B', 'S', 'M'].includes(fields[6])) {
            throw sourceError(`Tencent ticks ${symbol} row shape changed: ${JSON.stringify(raw).slice(0, 80)}`, 'tencent_invalid_response');
        }
        const seq = Number(fields[0]);
        if (!Number.isSafeInteger(seq))
            throw sourceError(`Tencent ticks ${symbol} has an unusable sequence ${fields[0]}`, 'tencent_invalid_response');
        rows.push({
            seq,
            time: fields[1],
            price: requiredNumber(fields[2], 'price'),
            change: requiredNumber(fields[3], 'change'),
            volume: requiredNumber(fields[4], 'volume'),
            amount: requiredNumber(fields[5], 'amount'),
            side: fields[6],
        });
    }
    for (let index = 1; index < rows.length; index += 1) {
        if (rows[index].seq <= rows[index - 1].seq || rows[index].time < rows[index - 1].time) {
            throw sourceError(`Tencent ticks ${symbol} batch has sequence or time going backwards`, 'tencent_invalid_response');
        }
    }
    if (cursor !== null && rows.length > 0 && rows[rows.length - 1].seq > cursor) {
        throw sourceError(`Tencent ticks ${symbol} asked for sequences up to ${cursor} but got ${rows[rows.length - 1].seq}; the interface may have changed`, 'tencent_invalid_response');
    }
    return { day: rows.length === 0 ? null : tickTradeDate(data.date, symbol), rows };
}
function stageTicks(rows) {
    return rows.map((row, index) => ({ ...row, step: index === 0 ? 1 : row.seq - rows[index - 1].seq }));
}
/** First whole-second boundary in a batch: index of the first print of a later second, or null if all prints share one second. */
function tickBoundary(rows) {
    for (let index = 1; index < rows.length; index += 1)
        if (rows[index].time > rows[index - 1].time)
            return index;
    return null;
}
/** End of the join anchor, exclusive: from the boundary, at least TICK_ANCHOR prints and cut at the next whole second. */
function tickAnchorEnd(rows, boundary) {
    for (let index = boundary + TICK_ANCHOR; index < rows.length; index += 1)
        if (rows[index].time > rows[index - 1].time)
            return index;
    return null;
}
function tickTradeKey(row) {
    return `${row.time}/${row.price}/${row.change}/${row.volume}/${row.amount}/${row.side}`;
}
/**
 * How an older batch joins in front of `rows`: result is `batch.slice(0, start + count)` followed by
 * `rows.slice(boundary + count)`. Joins only at a whole second whose prints are complete on both copies
 * and identical outside seq; the batch must also carry a later second, so that second is complete too.
 * Copies only split one print into adjacent seconds (#66), never inside a shared whole second.
 */
function tickJunction(rows, batch) {
    const boundary = tickBoundary(rows);
    if (boundary === null)
        return null;
    const end = tickAnchorEnd(rows, boundary);
    if (end === null)
        return null;
    const count = end - boundary;
    const start = batch.findIndex((row) => row.time >= rows[boundary].time);
    if (start <= 0 || batch.length <= start + count)
        return null;
    if (batch[start + count].time <= rows[end - 1].time)
        return null;
    for (let offset = 0; offset < count; offset += 1) {
        if (tickTradeKey(batch[start + offset]) !== tickTradeKey(rows[boundary + offset]))
            return null;
    }
    return { boundary, start, count };
}
/** Walk the copies from the newest print back to source sequence 0 and renumber the joined list from 0. */
async function fetchTickDay(symbol, signal) {
    const first = await fetchTickBatch(symbol, null, signal);
    const day = first.day;
    let rows = stageTicks(first.rows);
    let edge = rows.length;
    let edgeSeq = null;
    let calls = 1;
    while (rows.length > 0 && rows[0].seq > 0) {
        const boundary = tickBoundary(rows);
        const end = boundary === null ? null : tickAnchorEnd(rows, boundary);
        if (end === null) {
            throw sourceError(`Tencent ticks ${symbol} earliest row (${rows[0].time}) has sequence ${rows[0].seq}, not 0, and the rows behind it cannot form a whole-second anchor of ${TICK_ANCHOR}+ prints`, 'tencent_incomplete');
        }
        // Ask for the anchor's next print plus TICK_OVERLAP numbers in the newest copy's numbering, so a copy
        // whose sequence is a few numbers off still returns the anchor (and any post-close sequence gap is covered).
        const cursor = (end === edge ? (edgeSeq ?? rows[end].seq) : rows[end].seq) + TICK_OVERLAP;
        let sawEarlier = false;
        let junction = null;
        let batch = [];
        for (let attempt = 0; attempt <= TICK_RETRIES; attempt += 1) {
            if (calls >= TICK_MAX_CALLS)
                throw sourceError(`Tencent ticks ${symbol} still incomplete after ${TICK_MAX_CALLS} requests; the interface may have changed`, 'tencent_incomplete');
            const fetched = await fetchTickBatch(symbol, cursor, signal);
            calls += 1;
            if (fetched.rows.length > 0 && fetched.day !== day)
                throw sourceError(`Tencent ticks ${symbol} crossed trading day ${day} -> ${fetched.day} during fetch`, 'tencent_incomplete');
            batch = fetched.rows;
            const earliest = batch[0];
            // A copy that restarts at 0 counts as earlier only when it shares the earliest second (auction prints).
            const earlier = earliest !== undefined && (earliest.time < rows[0].time || (earliest.seq === 0 && earliest.time === rows[0].time));
            sawEarlier = sawEarlier || earlier;
            junction = earlier ? tickJunction(rows, batch) : null;
            if (junction !== null)
                break;
        }
        if (junction === null) {
            if (!sawEarlier)
                throw sourceError(`Tencent ticks ${symbol} earliest row (${rows[0].time}) has sequence ${rows[0].seq}, not 0, and retries returned no earlier print: the copy is missing its start, retry later`, 'tencent_incomplete');
            throw sourceError(`Tencent ticks ${symbol} cannot join any copy older than ${rows[0].time} (the copies differ in that segment), retry later`, 'tencent_incomplete');
        }
        const joined = junction;
        const newer = stageTicks(batch.slice(0, joined.start + joined.count));
        // The first row of the older tail keeps its step: its predecessor is the same print as the anchor's last row.
        edge = joined.start + joined.count;
        edgeSeq = batch[edge].seq;
        rows = newer.concat(rows.slice(joined.boundary + joined.count));
    }
    const renumbered = [];
    for (let index = 0; index < rows.length; index += 1) {
        const step = index === 0 ? 1 : rows[index].step;
        const seq = index === 0 ? 0 : renumbered[index - 1].seq + step;
        renumbered.push({ ...rows[index], seq, gap: step - 1 });
    }
    return { day, rows: renumbered };
}
async function executeTicks(params, signal) {
    const code = requireTencentSecurity(parseSecurityCode(params.code, 'code'), 'code');
    if (isLikelyIndex(code))
        throw new Error(`parameter code ${code.canonical} is an index; Tencent ticks require a stock or ETF`);
    const symbol = code.tencentSymbol;
    const before = parseSnapshot(await getText(`${QUOTE_URL}${symbol}`, signal, 'gbk'), symbol);
    if (before.amount === 0)
        throw new Error(`${symbol} has no turnover for ${before.date}`);
    const { day, rows } = await fetchTickDay(symbol, signal);
    if (rows.length === 0)
        throw new Error(`${symbol} returned no tick rows`);
    if (day !== before.date)
        throw sourceError(`Tencent ticks ${symbol} trade date ${day} does not match quote snapshot ${before.date}`, 'tencent_incomplete');
    const missingSeq = [];
    for (let index = 1; index < rows.length; index += 1) {
        if (rows[index].time < rows[index - 1].time)
            throw sourceError(`Tencent ticks ${symbol} time moved backwards at sequence ${rows[index].seq}`, 'tencent_invalid_response');
        if (rows[index].gap > 0) {
            if (rows[index].time <= TICK_SESSION_END)
                throw sourceError(`Tencent ticks ${symbol} has missing continuous-session sequence ${rows[index - 1].seq + 1}-${rows[index].seq - 1}`, 'tencent_incomplete');
            for (let seq = rows[index - 1].seq + 1; seq < rows[index].seq; seq += 1)
                missingSeq.push(seq);
        }
    }
    const after = parseSnapshot(await getText(`${QUOTE_URL}${symbol}`, signal, 'gbk'), symbol);
    if (after.date !== before.date)
        throw sourceError(`Tencent ticks crossed trading day ${before.date} -> ${after.date}`, 'tencent_incomplete');
    const sessionAmounts = rows.filter((row) => String(row.time) <= TICK_SESSION_END).map((row) => Number(row.amount));
    const continuousAmount = sessionAmounts.reduce((sum, amount) => sum + amount, 0);
    // Per-print amounts are rounded to yuan, so the slack is at most one yuan per print; a tiny turnover keeps
    // the old 0.1% + 1000 yuan floor. A wrongly spliced print or two usually blows past this, unlike 0.1%.
    // Only a closed day's snapshot can witness the joined prints: a past snapshot day is over, today needs 15:00+.
    // Restricting this to "today" let an incomplete copy pass silently for every previous trading day.
    const closed = after.date !== todayShanghai() || after.clock >= '150000';
    const tolerance = Math.min(sessionAmounts.length + 1, before.amount * 0.001 + 1000);
    if (closed && after.amount === before.amount && Math.abs(continuousAmount - before.amount) > tolerance) {
        throw sourceError(`Tencent ticks ${symbol} amount ${continuousAmount} does not match quote ${before.amount}`, 'tencent_incomplete');
    }
    return {
        data: {
            date: before.date,
            code: code.canonical,
            tencent_symbol: symbol,
            rows: rows.map((row) => ({ time: row.time, seq: row.seq, price: row.price, change: row.change, volume: row.volume, amount: row.amount, side: row.side })),
            missing_seq: missingSeq,
        },
        schema: ticksOutput,
    };
}
function normalizeOffshoreCodes(params, name, perCode) {
    if (!isRecord(params))
        throw new Error('params must be an object');
    const rawValues = Array.isArray(params.codes) ? params.codes : typeof params.codes === 'string' ? params.codes.split(',').map((item) => item.trim()).filter(Boolean) : undefined;
    if (!rawValues || rawValues.length === 0)
        throw new Error(`parameter ${name} must contain at least one code`);
    if (rawValues.length > 50)
        throw new Error(`parameter ${name} accepts at most 50 codes`);
    const symbols = [];
    for (const item of rawValues) {
        const symbol = perCode(item, name);
        if (!symbols.includes(symbol))
            symbols.push(symbol);
    }
    return { codes: symbols };
}
async function executeOffshoreQuote(params, signal, market) {
    const rows = await fetchOffshoreQuotes(market, params.codes, signal);
    return { data: rows, schema: market === 'hk' ? hkQuoteOutput : usQuoteOutput };
}
async function executeOffshoreIndexQuote(params, signal, market) {
    const rows = await fetchOffshoreIndexQuotes(market, params.codes, signal);
    return { data: rows, schema: market === 'hk' ? hkIndexQuoteOutput : usIndexQuoteOutput };
}
const offshoreKlinePaths = {
    hk: { qfq: '/appstock/app/hkfqkline/get', hfq: '/appstock/app/hkfqkline/get', none: '/appstock/app/kline/kline' },
    us: { qfq: '/appstock/app/usfqkline/get', none: '/appstock/app/kline/kline' },
};
async function callOffshoreKline(path, param, symbol, signal) {
    const data = await callIfzqHosts({
        path,
        param,
        label: `${symbol} K-line`,
        isEmpty: (node) => {
            const candidate = isRecord(node) ? node[symbol] : undefined;
            return !isRecord(candidate) || Object.keys(candidate).find((key) => Array.isArray(candidate[key])) === undefined;
        },
        isParamRejection: (payload) => /param/i.test(String(payload.msg ?? '')) || Number(payload.code) === 1 || Number(payload.code) === 11,
    }, signal);
    const node = data[symbol];
    if (!isRecord(node))
        throw sourceError(`Tencent K-line ${symbol} response has no symbol node`, 'tencent_invalid_response');
    const key = Object.keys(node).find((candidate) => Array.isArray(node[candidate]));
    if (key === undefined)
        throw sourceError(`Tencent K-line ${symbol} response has no series array`, 'tencent_invalid_response');
    return node[key];
}
/** Row: `[date, open, close, high, low, volume, …]`; field 6 is buyback/dividend text. */
function parseOffshoreKlineRows(items, canonical, tencentSymbol, period, adjust, market) {
    const rows = [];
    for (const item of items) {
        if (!Array.isArray(item) || item.length < 6)
            throw sourceError(`Tencent ${market} K-line ${tencentSymbol} row shape changed`, 'tencent_invalid_response');
        const date = String(item[0]);
        // Shape alone accepts 2026-13-99, so re-read through the real calendar.
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || (() => { const parsed = new Date(`${date}T00:00:00Z`); return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date; })()) {
            throw sourceError(`Tencent ${market} K-line ${tencentSymbol} has unreadable date ${JSON.stringify(date)}`, 'tencent_invalid_response');
        }
        const open = requiredNumber(item[1], 'open');
        const close = requiredNumber(item[2], 'close');
        const high = requiredNumber(item[3], 'high');
        const low = requiredNumber(item[4], 'low');
        const volume = requiredNumber(item[5], 'volume');
        if (open <= 0 || close <= 0 || high <= 0 || low <= 0 || high < low)
            throw sourceError(`Tencent ${market} K-line ${tencentSymbol} ${date} has an impossible price range`, 'tencent_invalid_response');
        const row = {
            code: canonical,
            tencent_symbol: tencentSymbol,
            adjust,
            period,
            date,
            open,
            high,
            low,
            close,
            volume,
        };
        if (market === 'hk') {
            // Adjusted series has two extra columns; unadjusted has seven, so both are null.
            row.turnover_pct = item.length > 7 ? numberOrNull(item[7]) : null;
            row.amount_wan_hkd = item.length > 8 ? numberOrNull(item[8]) : null;
        }
        rows.push(row);
    }
    if (rows.length === 0)
        throw sourceError(`Tencent ${market} K-line ${tencentSymbol} returned no rows`, 'tencent_empty_response');
    return rows;
}
function normalizeOffshoreKline(params, market) {
    if (!isRecord(params))
        throw new Error('params must be an object');
    // start/end are accepted only to reject them.
    assertKnown(params, ['code', 'period', 'adjust', 'count', 'start', 'end']);
    if (params.start !== undefined || params.end !== undefined)
        throw new Error('start/end are not supported: 实测 hkfqkline 忽略日期区间（带 2024-01-01..2024-03-01 与 count=640 仍回 640 条、最早到 2021-07-30），只有 count 生效');
    const code = market === 'hk' ? normalizeHkCode(params.code, 'code') : normalizeUsCode(params.code, 'code');
    const period = params.period === undefined ? 'day' : String(params.period).toLowerCase();
    if (!['day', 'week', 'month'].includes(period))
        throw new Error('parameter period must be day, week or month (腾讯港美股入口没有分钟线：实测 hk 的 mkline 连接失败、proxy 侧回 code -1)');
    const adjust = params.adjust === undefined ? 'qfq' : String(params.adjust).toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(offshoreKlinePaths[market], adjust)) {
        throw new Error(market === 'us'
            ? 'parameter adjust must be qfq or none for US K-lines (实测 usfqkline 把 hfq 请求映射成与不复权完全相同的价格序列，我们不承诺一个给不出后复权的入口)'
            : `parameter adjust ${adjust} is not available for HK K-lines (实测 hk 端点空 adjust 回 bad params，只有 qfq/hfq 与不带复权的 kline/kline 两条)`);
    }
    const count = params.count === undefined ? 320 : integer(params.count, 'count', 1, 640);
    return { code, period, adjust, count };
}
async function executeOffshoreKline(params, signal, market) {
    const code = String(params.code);
    const period = String(params.period);
    const adjust = String(params.adjust);
    const count = Number(params.count);
    // HK is hk + 5 digits; US suffix must be resolved by the snapshot.
    const tencentSymbol = market === 'hk' ? `hk${code}` : await resolveUsKlineSymbol(code, signal);
    const canonical = market === 'hk' ? code : tencentSymbol.slice(2);
    const path = offshoreKlinePaths[market][adjust];
    const param = `${tencentSymbol},${period},,,${count},${adjust === 'none' ? '' : adjust}`;
    const items = await callOffshoreKline(path, param, tencentSymbol, signal);
    return { data: parseOffshoreKlineRows(items, canonical, tencentSymbol, period, adjust, market), schema: market === 'hk' ? hkKlineOutput : usKlineOutput };
}
const US_PREPOST_MAX_CODES = 20;
/** The K-line endpoint only attaches `pandata` when a recent bar is requested; 10 is a stable floor. */
const US_PREPOST_BARS = 10;
function normalizeUsPrepostCodes(params) {
    if (!isRecord(params))
        throw new Error('params must be an object');
    assertKnown(params, ['codes']);
    const rawValues = Array.isArray(params.codes)
        ? params.codes
        : typeof params.codes === 'string'
            ? params.codes.split(',').map((item) => item.trim()).filter(Boolean)
            : undefined;
    if (!rawValues || rawValues.length === 0)
        throw new Error('parameter codes must contain at least one US ticker');
    if (rawValues.length > US_PREPOST_MAX_CODES)
        throw new Error(`parameter codes accepts at most ${US_PREPOST_MAX_CODES} tickers`);
    const codes = [];
    for (const item of rawValues) {
        const code = normalizeUsCode(item, 'codes');
        if (!codes.includes(code))
            codes.push(code);
    }
    return { codes };
}
function textOrNull(value) {
    if (value === undefined || value === null)
        return null;
    const text = String(value).trim();
    return text.length === 0 ? null : text;
}
function roundPrice(value) {
    return Number(value.toFixed(4));
}
/**
 * Exchange wall clock -> UTC. `pandata.time` is ET but `season` is only a display label
 * (`EST` even when DST is in force elsewhere); resolve DST through Intl instead of trusting it.
 */
function exchangeTimeToUtcMs(local) {
    const match = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(local);
    if (match === null)
        return null;
    const [year, month, day, hour, minute, second] = match.slice(1).map(Number);
    const target = Date.UTC(year, month - 1, day, hour, minute, second);
    if (!Number.isFinite(target))
        return null;
    const formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/New_York',
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    });
    let guess = target;
    for (let attempt = 0; attempt < 4; attempt += 1) {
        const parts = Object.fromEntries(formatter.formatToParts(new Date(guess)).map((part) => [part.type, part.value]));
        const rendered = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
        const delta = target - rendered;
        if (delta === 0)
            return guess;
        guess += delta;
    }
    return guess;
}
function emptyUsPrepostRow(code, reason) {
    return {
        code,
        tencent_symbol: null,
        name: null,
        currency: null,
        session: null,
        price: null,
        prev_close: null,
        change_amt: null,
        change_pct: null,
        volume_shares: null,
        session_time: null,
        session_time_zone: null,
        exchange_time_zone: null,
        quote_time_utc: null,
        regular_price: null,
        regular_prev_close: null,
        regular_quote_time: null,
        delay: false,
        available: false,
        reason,
        source: 'tencent',
    };
}
function parseUsPrepostRow(data, symbol, requested) {
    const node = data[symbol];
    if (!isRecord(node))
        throw sourceError(`Tencent pre/post ${symbol} response has no symbol node`, 'tencent_invalid_response');
    const qt = node.qt;
    if (!isRecord(qt))
        throw sourceError(`Tencent pre/post ${symbol} response has no qt node`, 'tencent_invalid_response');
    const fields = qt[symbol];
    if (!Array.isArray(fields) || fields.length < US_QUOTE_FIELDS) {
        throw sourceError(`Tencent pre/post ${symbol} quote row changed (${Array.isArray(fields) ? fields.length : 'non-array'} fields)`, 'tencent_invalid_response');
    }
    const regularQuoteTime = offshoreQuoteTime(fields[30]);
    if (regularQuoteTime === null)
        throw sourceError(`Tencent pre/post ${symbol} has an unreadable regular timestamp`, 'tencent_invalid_response');
    const code = textOrNull(fields[2]) ?? requested;
    const base = {
        code,
        tencent_symbol: symbol,
        name: textOrNull(fields[1]),
        currency: textOrNull(fields[35]),
        regular_price: numberOrNull(fields[3]),
        regular_prev_close: numberOrNull(fields[4]),
        regular_quote_time: regularQuoteTime,
        delay: fields[0] === 'delay',
        source: 'tencent',
    };
    const pandata = node.pandata;
    if (pandata !== undefined && pandata !== null && !isRecord(pandata)) {
        throw sourceError(`Tencent pre/post ${symbol} pandata is ${typeof pandata}, expected an object`, 'tencent_invalid_response');
    }
    if (!isRecord(pandata)) {
        return {
            ...base,
            session: null,
            price: null,
            prev_close: null,
            change_amt: null,
            change_pct: null,
            volume_shares: null,
            session_time: null,
            session_time_zone: null,
            exchange_time_zone: null,
            quote_time_utc: null,
            available: false,
            reason: 'no_extended_session',
        };
    }
    // Upstream labels the pre-market window `before`; the public contract is pre/after, so the alias
    // is normalized here instead of leaking an untranslated tag into Dataset rows.
    const rawTag = textOrNull(pandata.tag)?.toLowerCase();
    const tag = rawTag === 'before' ? 'pre' : rawTag;
    if (tag !== 'pre' && tag !== 'after') {
        throw sourceError(`Tencent pre/post ${symbol} returned an unknown session tag ${JSON.stringify(pandata.tag ?? null)}`, 'tencent_invalid_response');
    }
    const sessionTime = textOrNull(pandata.time);
    if (sessionTime === null)
        throw sourceError(`Tencent pre/post ${symbol} has an empty session time`, 'tencent_invalid_response');
    const utcMs = exchangeTimeToUtcMs(sessionTime);
    if (utcMs === null)
        throw sourceError(`Tencent pre/post ${symbol} has an unreadable session time ${JSON.stringify(sessionTime)}`, 'tencent_invalid_response');
    const last = numberOrNull(pandata.last);
    if (last !== null && last <= 0)
        throw sourceError(`Tencent pre/post ${symbol} returned a non-positive price`, 'tencent_invalid_response');
    const netChange = numberOrNull(pandata.netchange);
    const pct = numberOrNull(pandata.pct);
    const volume = numberOrNull(pandata.volume);
    if (volume !== null && (!Number.isSafeInteger(volume) || volume < 0)) {
        throw sourceError(`Tencent pre/post ${symbol} returned an invalid volume ${JSON.stringify(pandata.volume)}`, 'tencent_invalid_response');
    }
    return {
        ...base,
        session: tag,
        price: last,
        // `netchange` is quoted against the regular-session close, not necessarily yesterday's close.
        prev_close: last !== null && netChange !== null ? roundPrice(last - netChange) : null,
        change_amt: netChange,
        change_pct: pct,
        volume_shares: volume,
        session_time: sessionTime,
        session_time_zone: textOrNull(pandata.season),
        exchange_time_zone: 'America/New_York',
        quote_time_utc: new Date(utcMs).toISOString(),
        available: last !== null,
        reason: last === null ? 'empty_extended_price' : null,
    };
}
async function fetchUsPrepostRow(ticker, signal) {
    const symbol = await resolveUsKlineSymbol(ticker, signal);
    const data = await callIfzqHosts({
        path: '/appstock/app/usfqkline/get',
        param: `${symbol},day,,,${US_PREPOST_BARS},qfq`,
        label: `${symbol} pre/post`,
        isEmpty: (payload) => {
            const node = payload[symbol];
            return !isRecord(node) || !isRecord(node.qt);
        },
        isParamRejection: (payload) => /param/i.test(String(payload.msg ?? '')) || Number(payload.code) === 1 || Number(payload.code) === 11,
    }, signal);
    return parseUsPrepostRow(data, symbol, ticker);
}
async function executeUsPrepost(params, signal) {
    const rows = [];
    for (const ticker of params.codes) {
        try {
            rows.push(await fetchUsPrepostRow(ticker, signal));
        }
        catch (error) {
            // An unknown ticker is one bad row, not a broken batch; transport/shape errors still fail loudly.
            if (error.code === 'tencent_unknown_ticker') {
                rows.push(emptyUsPrepostRow(ticker, 'ticker_not_found'));
                continue;
            }
            throw error;
        }
    }
    if (rows.length === 0)
        throw sourceError('Tencent pre/post returned no rows', 'tencent_empty_response');
    return { data: rows, schema: usPrepostOutput };
}
const usPrepostOutput = {
    type: 'array',
    items: {
        type: 'object',
        properties: {
            code: { type: 'string' },
            tencent_symbol: { oneOf: [{ type: 'string' }, { type: 'null' }] },
            name: { oneOf: [{ type: 'string' }, { type: 'null' }] },
            currency: { oneOf: [{ type: 'string' }, { type: 'null' }] },
            session: { oneOf: [{ enum: ['pre', 'after'] }, { type: 'null' }] },
            price: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            prev_close: { oneOf: [{ type: 'number' }, { type: 'null' }], description: '盘前/盘后的涨跌基准（last − netchange），盘后时是当日正规收盘，不等于昨收' },
            change_amt: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            change_pct: { oneOf: [{ type: 'number' }, { type: 'null' }], description: '百分数原值（-0.24 表示 -0.24%）' },
            volume_shares: { oneOf: [{ type: 'number' }, { type: 'null' }], description: '延长时段成交量（股）' },
            session_time: { oneOf: [{ type: 'string' }, { type: 'null' }], description: '延长时段最后成交时间（美东当地时间）' },
            session_time_zone: { oneOf: [{ type: 'string' }, { type: 'null' }], description: '上游 season 原值（EST/EDT），只作展示；换算用 exchange_time_zone' },
            exchange_time_zone: { oneOf: [{ type: 'string' }, { type: 'null' }] },
            quote_time_utc: { oneOf: [{ type: 'string' }, { type: 'null' }], description: '由美东墙钟换算的 UTC ISO 时刻' },
            regular_price: { oneOf: [{ type: 'number' }, { type: 'null' }], description: '最近正规时段成交价，用于对照' },
            regular_prev_close: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            regular_quote_time: { oneOf: [{ type: 'string' }, { type: 'null' }], description: '正规时段最后成交时间（美东当地时间）' },
            delay: { type: 'boolean' },
            available: { type: 'boolean', description: '是否有延长时段成交；false 时 price 为 null，不补 0' },
            reason: { oneOf: [{ type: 'string' }, { type: 'null' }] },
            source: { type: 'string' },
        },
        additionalProperties: true,
    },
};
const hkQuoteOutput = {
    type: 'array',
    items: {
        type: 'object',
        properties: {
            code: { type: 'string' }, tencent_symbol: { type: 'string' }, name: { type: 'string' },
            english_name: { type: 'string' }, currency: { type: 'string' },
            price: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            last_close: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            open: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            high: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            low: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            change_amt: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            change_pct: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            amplitude_pct: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            volume_shares: { oneOf: [{ type: 'number' }, { type: 'null' }], description: '成交量（股，不是手）' },
            amount_hkd: { oneOf: [{ type: 'number' }, { type: 'null' }], description: '成交额（港元，元级）' },
            avg_price: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            turnover_pct: { oneOf: [{ type: 'number' }, { type: 'null' }], description: '换手率（百分数原值），分母是总股本' },
            total_shares: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            market_cap_yi_hkd: { oneOf: [{ type: 'number' }, { type: 'null' }], description: '总市值（**亿港元**）= 总股本 × 现价 ÷ 1e8；上游没有流通口径' },
            board_lot_shares: { oneOf: [{ type: 'number' }, { type: 'null' }], description: '每手股数（实测腾讯 100、汇丰 400）' },
            quote_time: { type: 'string' },
            is_stale: { type: 'boolean' },
            stale_reason: { oneOf: [{ type: 'string' }, { type: 'null' }] },
        },
        additionalProperties: true,
    },
};
const usQuoteOutput = {
    type: 'array',
    items: {
        type: 'object',
        properties: {
            code: { type: 'string' }, tencent_symbol: { type: 'string' }, exchange_code: { type: 'string' },
            name: { type: 'string' }, english_name: { type: 'string' }, currency: { type: 'string' },
            price: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            last_close: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            open: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            high: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            low: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            change_amt: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            change_pct: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            amplitude_pct: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            volume_shares: { oneOf: [{ type: 'number' }, { type: 'null' }], description: '成交量（股，不是手）' },
            amount_usd: { oneOf: [{ type: 'number' }, { type: 'null' }], description: '成交额（美元，元级）' },
            avg_price: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            turnover_pct: { oneOf: [{ type: 'number' }, { type: 'null' }], description: '换手率（百分数原值），分母是总股本（不是流通股本）' },
            total_shares: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            float_shares: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            float_market_cap_yi_usd: { oneOf: [{ type: 'number' }, { type: 'null' }], description: '流通市值（**亿美元**）= 流通股本 × 现价 ÷ 1e8' },
            market_cap_yi_usd: { oneOf: [{ type: 'number' }, { type: 'null' }], description: '总市值（**亿美元**）= 总股本 × 现价 ÷ 1e8' },
            quote_time: { type: 'string' },
            is_stale: { type: 'boolean' },
            stale_reason: { oneOf: [{ type: 'string' }, { type: 'null' }] },
        },
        additionalProperties: true,
    },
};
/**
 * Index output: point values only. Magnitude columns are unreadable (hkHSI 6/36/37 duplicate at
 * 10k; usIXIC 37 is 2.1e14, 38/44/45/62/63 empty). No currency.
 */
const offshoreIndexQuoteProperties = (symbolLabel) => ({
    code: { type: 'string' },
    tencent_symbol: { type: 'string' },
    name: { type: 'string' },
    english_name: { type: 'string' },
    price: { oneOf: [{ type: 'number' }, { type: 'null' }] },
    last_close: { oneOf: [{ type: 'number' }, { type: 'null' }] },
    open: { oneOf: [{ type: 'number' }, { type: 'null' }] },
    high: { oneOf: [{ type: 'number' }, { type: 'null' }] },
    low: { oneOf: [{ type: 'number' }, { type: 'null' }] },
    change_amt: { oneOf: [{ type: 'number' }, { type: 'null' }] },
    change_pct: { oneOf: [{ type: 'number' }, { type: 'null' }], description: '涨跌百分比原值（点位变化 ÷ 前收，与个股同一口径）' },
    amplitude_pct: { oneOf: [{ type: 'number' }, { type: 'null' }], description: '振幅（百分数原值）=（最高 − 最低）÷ 前收' },
    quote_time: { type: 'string', description: `${symbolLabel}当地时间，不是北京时间` },
});
const hkIndexQuoteOutput = {
    type: 'array',
    items: { type: 'object', properties: offshoreIndexQuoteProperties('香港'), additionalProperties: true },
};
const usIndexQuoteOutput = {
    type: 'array',
    items: { type: 'object', properties: offshoreIndexQuoteProperties('美东'), additionalProperties: true },
};
/** Columns `[date, open, close, high, low, volume]`, volume in shares. */
const offshoreKlineProperties = () => ({
    code: { type: 'string' }, tencent_symbol: { type: 'string' }, adjust: { type: 'string' },
    period: { type: 'string' }, date: { type: 'string' },
    open: { type: 'number' }, high: { type: 'number' }, low: { type: 'number' }, close: { type: 'number' },
    volume: { type: 'number', description: '成交量（股）；不是 A 股 K 线那套"手"' },
});
// HK adjusted series has two extra columns; its amount is in 10k HKD. US qfq/none return six
// columns, so the US table declares no amount field.
const hkKlineOutput = {
    type: 'array',
    items: {
        type: 'object',
        properties: {
            ...offshoreKlineProperties(),
            turnover_pct: { oneOf: [{ type: 'number' }, { type: 'null' }], description: '当日换手率（百分数原值，分母是总股本）；不复权序列为 null' },
            amount_wan_hkd: { oneOf: [{ type: 'number' }, { type: 'null' }], description: '成交额（万港元，不是港元）；不复权序列为 null' },
        },
        additionalProperties: true,
    },
};
const usKlineOutput = { type: 'array', items: { type: 'object', properties: offshoreKlineProperties(), additionalProperties: true } };
function createSource(options) {
    const schema = {
        capability: options.capability,
        time_contract: getDataTimeContract(options.capability),
        name: options.name,
        source: `http:tencent.${options.capability}`,
        data_key: buildDataKey('tencent', 'http', options.capability),
        source_label: 'tencent',
        paginated: options.paginated === true,
        cacheMaxAgeMs: options.cacheMaxAgeMs,
        ...(options.rowShape === undefined ? {} : { rowShape: options.rowShape }),
        summary: options.summary,
        description: options.description,
        input_schema: options.inputSchema,
        output_schema: options.outputSchema,
    };
    const normalize = (params) => {
        if (!isRecord(params))
            throw new Error('params must be an object');
        assertKnown(params, options.allowed);
        return options.normalize(params);
    };
    return {
        schema,
        normalizeParams: normalize,
        validateOutput: (data) => {
            if (options.capability === 'tencent_ticks')
                return isRecord(data) && Array.isArray(data.rows);
            return Array.isArray(data) && data.length > 0;
        },
        execute: async (request, signal) => options.execute(normalize(request.params), signal),
    };
}
/**
 * One daily series for a UI pane: always day/qfq, one request per symbol, no paging.
 * It runs the same executors and row parsers as `get_kline` (a second parser would drift), and it is
 * the only place that knows the desk shows 万股 for 科创板 while the main board reports 手.
 */
export async function fetchDailyBars(input, signal, count = 120) {
    const thscode = typeof input.thscode === 'string' ? input.thscode.trim() : '';
    const adjust = input.adjust ?? 'qfq';
    const upper = thscode.toUpperCase();
    const bars = (rows) => rows.map((row) => ({
        date: String(row.date),
        open: Number(row.open),
        high: Number(row.high),
        low: Number(row.low),
        close: Number(row.close),
        volume: Number(row.volume),
    }));
    if (upper.endsWith('.HK')) {
        const params = normalizeOffshoreKline({ code: thscode, period: 'day', adjust, count }, 'hk');
        const { data } = await executeOffshoreKline(params, signal, 'hk');
        return { thscode, adjust, bars: bars(data).slice(-count), volume_unit: 'share' };
    }
    if (/^[A-Z][A-Z0-9.]{0,9}\.[A-Z]{1,3}$/u.test(upper) && !/\.(SH|SZ|BJ)$/u.test(upper)) {
        const params = normalizeOffshoreKline({ code: thscode, period: 'day', adjust, count }, 'us');
        const { data } = await executeOffshoreKline(params, signal, 'us');
        return { thscode, adjust, bars: bars(data).slice(-count), volume_unit: 'share' };
    }
    const { data } = await executeKline({ code: thscode, period: 'day', adjust, count }, signal);
    // The endpoint answers count+1 rows; the pane asks for a window, so hand it exactly that.
    return { thscode, adjust, bars: bars(data).slice(-count), volume_unit: volumeUnitOf(thscode) };
}
export function createTencentSources() {
    return [
        createSource({
            capability: 'tencent_quote',
            cacheMaxAgeMs: 60_000,
            name: 'get_tencent_quote',
            summary: '腾讯实时行情、估值、涨跌停和 ETF 快照',
            description: '批量获取 SH/SZ 股票、指数或 ETF 的腾讯实时快照。输入 codes 为完整证券代码数组（如 600519.SH、000001.SZ、000001.SH、510300.SH），返回保留腾讯字段语义的行数组：价格、涨跌、成交额（万元）、换手率、PE/PB、市值和涨跌停价。quote_time 是交易所当地时间（北京时间）的最后成交时刻，不是抓取时刻；判断“数据是不是今天”要用它，不要用 captured_at 代替。44 为流通市值、45 为总市值；43 为振幅，不是 PB。腾讯返回成交额为 0 且最新价等于昨收时标记 is_stale=true，不把它当作当日有效成交。BJ 代码当前明确拒绝。',
            inputSchema: { type: 'object', properties: { codes: { type: 'array', minItems: 1, maxItems: 50, items: { type: 'string', description: '完整证券代码，如 600519.SH' } } }, required: ['codes'], additionalProperties: false },
            outputSchema: quoteOutput,
            paginated: false,
            rowShape: { rootArray: true },
            allowed: ['codes'],
            normalize: normalizeQuote,
            execute: executeQuote,
        }),
        createSource({
            capability: 'tencent_kline',
            cacheMaxAgeMs: 60_000,
            name: 'get_tencent_kline',
            summary: '腾讯日周月复权和分钟 K 线',
            description: '获取单只 SH/SZ 股票、指数或 ETF 的腾讯 K 线。period 为 day/week/month 或 m1/m5/m15/m30/m60；日周月可用 qfq/hfq/none，分钟线只能 none；start/end 仅日周月支持 YYYY-MM-DD，count 日周月最多 640、分钟最多 320。⛔ **成交量的单位分两套，行里用 `volume_unit` 显式标明**：科创板（688/689）是**股**（`share`），其余——沪深主板、创业板、B 股、ETF（含科创板 ETF 588xxx）、LOF、REITs、指数——是**手**（`lot`，1 手 = 100 股/份；本能力不覆盖可转债的 1 手 = 10 张）。日周月线、分钟线、复权与否都是同一规则；按「手」统一换算科创板会差 100 倍（上游 V3.10.1 用通达信盘后包逐股对账后确认，此前文档一律写「手」）。另：非科创板**最近一个交易日**的分钟量是整手、到下一个交易日才回填成精确股数（回填时点上游未测出），科创板分钟量当天就是精确股数——所以隔日的分钟合计与日线成交量会对不上一点点，那不是丢数据。⛔ **qfq/hfq 日线在盘后可能还没回填当日那根**（实测 2026-11-23 17:35：600519 的 qfqday 只到 11-20，同票 adjust=none 已有 11-23；688981 正常返回当日）——要当日收盘价请用 adjust:"none" 或 tencent_quote 快照，少一根是上游复权序列未回填，不是数据损坏。日周月线走新接口 newfqkline/get（旧 fqkline/get 在「最近 N 根」时会把缓存历史和当日实时价拼接，后复权最新一根价格错误且旧域名偶发 501）；日周月行带 `amount`（成交额，元，上游万元 ×10000；B 股为美元/港元）与 `turnover_rate_pct`（换手率百分数原值），分钟线没有 amount 字段、turnover_rate_pct 来自腾讯原始字段基点后除以 100。日周月请求带 start/end 时新接口只认截止日，早于 start 的行由本层裁掉；区间全在上市前时周月线返回占位对象按 0 行处理，复权 key 为空而原始价有数据时报错。内部会按参考 skill 的三个腾讯入口轮换，但不把入口拆成 capability。BJ 代码明确拒绝。',
            inputSchema: { type: 'object', properties: { code: { type: 'string', description: '单只完整证券代码，如 600519.SH' }, period: { type: 'string', enum: ['day', 'week', 'month', 'm1', 'm5', 'm15', 'm30', 'm60'] }, adjust: { type: 'string', enum: ['qfq', 'hfq', 'none'] }, start: { type: 'string', description: '日/周/月起始日期 YYYY-MM-DD' }, end: { type: 'string', description: '日/周/月结束日期 YYYY-MM-DD' }, count: { type: 'integer', minimum: 1, maximum: 640 } }, required: ['code'], additionalProperties: false },
            outputSchema: klineOutput,
            paginated: false,
            rowShape: { rootArray: true },
            allowed: ['code', 'period', 'adjust', 'start', 'end', 'count'],
            normalize: normalizeKline,
            execute: executeKline,
        }),
        createSource({
            capability: 'tencent_ticks',
            name: 'get_tencent_ticks',
            summary: '腾讯最近交易日分笔成交明细',
            description: '获取单只 SH/SZ 股票或 ETF 最近一个交易日的腾讯分笔成交。不是 Level-2 逐笔委托；约 3 秒一笔，volume 单位为手（科创板也是手，与 tencent_kline 按股/手分两套不同）、amount 单位为元，side 为 B/S/M。只有最近交易日，不支持历史、BJ 或指数。⛔ **seq 是本次调用从 0 起重新编的号**：腾讯后台的当日明细有多份、分笔略有不同（同一时刻有时一笔、有时拆成两笔），本能力从最新一笔往前翻、只在整秒分界处按内容拼接，所以同一交易日两次调用的笔数可能差几笔，不要把 seq 当交易所原始序号。明细自带的交易日与行情快照不一致会失败（开盘前腾讯可能还给着上一交易日）。收盘后（快照日期是上海当天且已收盘）会把连续竞价段成交额与腾讯行情快照核对，容差是「笔数 + 1」元（成交额很小时用 0.1% + 1000 元，取小的）；连续竞价缺号或成交额对不上会失败；盘后定价段跳过的序号写入 missing_seq，末尾缺的从序号上看不出。',
            inputSchema: { type: 'object', properties: { code: { type: 'string', description: '单只股票或 ETF 完整代码，如 000001.SZ 或 510300.SH' } }, required: ['code'], additionalProperties: false },
            outputSchema: ticksOutput,
            paginated: false,
            rowShape: { rowKey: 'rows' },
            allowed: ['code'],
            normalize: normalizeTicks,
            execute: executeTicks,
        }),
        createSource({
            capability: 'tencent_hk_quote',
            cacheMaxAgeMs: 60_000,
            name: 'get_tencent_hk_quote',
            summary: '腾讯港股实时快照（港元，无涨跌停）',
            description: '批量获取香港个股的腾讯快照（一次最多 50 只）。代码是**五位数字**（00700，也接受 700 / hk00700 / 00700.HK，内部左补零——实测上游对不补零的 hk700、hk0700 直接不回行）。⛔ 不接受恒生系指数（HSI/HSTECH 一类字母代码）：实测指数行的第 6/37 位与个股不同量纲（hkHSI 两列相等且是万元级，个股是"股"与"港元"），两种单位不许进同一列。currency 回 HKD；price / amount_hkd 是**港元（元级）**；market_cap_yi_hkd 是**亿港元**（实测等于 total_shares × price ÷ 1e8，腾讯 9,092,605,595 × 423 对 38,461.7217）。⛔ **港股没有涨跌停**，本表不提供 limit_up / limit_down，也不要拿 A 股那套规则推断。turnover_pct 的分母是**总股本**（实测 8,709,438 / 9,092,605,595 = 0.096% ≈ 给的 0.10），与美股口径不同。上游 44/45 两列实测恒等（都由总股本×现价得出），所以只给一个市值数，不许当成流通市值。avg_price = amount_hkd ÷ volume_shares（实测逐位相符）。board_lot_shares 是每手股数（实测腾讯 100、汇丰 400）。quote_time 是**交易所当地时间（HKT）**，不是北京时间。快照的 52 周高低两列与日线序列对不上（实测腾讯给 677.2/411 而近 252 个交易日是 683/411；汇丰给 168.916/94.532 而实际 169.7/100.4），窗口口径推不出来，**故不收录**——要区间高低请用 tencent_hk_kline 自己算；PE / PB / 股息率一类的其余列同样因口径未核验而不收录。不存在的代码（实测 hk99999）会被上游静默丢弃：返回行数少于请求行数就是那几个代码不存在或已退市，不是取数失败。成交额为 0 且现价等于昨收时标 is_stale=true（半日市与休市日会命中），不当作当日有效成交。',
            inputSchema: { type: 'object', properties: { codes: { type: 'array', minItems: 1, maxItems: 50, items: { type: 'string', description: '港股代码，如 00700 或 hk00700' } } }, required: ['codes'], additionalProperties: false },
            outputSchema: hkQuoteOutput,
            paginated: false,
            rowShape: { rootArray: true },
            allowed: ['codes'],
            normalize: (params) => normalizeOffshoreCodes(params, 'codes', normalizeHkCode),
            execute: (params, signal) => executeOffshoreQuote(params, signal, 'hk'),
        }),
        createSource({
            capability: 'tencent_us_quote',
            cacheMaxAgeMs: 60_000,
            name: 'get_tencent_us_quote',
            summary: '腾讯美股快照（美元，交易所当地时间）',
            description: '批量获取美股与在美上市 ADR 的腾讯快照（一次最多 50 只）。代码是字母 ticker（BRK.B 这类带点的级别码可用）。⛔ 写法上有两点是实测出来的：腾讯**快照只认不带交易所后缀的形式**（`usBABA.N` 整行不回、`usBABA` 回），所以两位以上的尾段（.OQ/.AM/.NS）在参数层直接剥掉；**单字母尾段分不清是级别码还是交易所码**（BRK.B 与 BABA.N 都是真实写法），就照原样先问一次、没回行再剥一段重问——猜错只多一轮请求，猜错第二次才是把数据挂到别的标的上。currency 回 USD，price / amount_usd 是**美元（元级）**，float_market_cap_yi_usd 与 market_cap_yi_usd 是**亿美元**（实测两列分别等于流通股本 / 总股本 × 现价 ÷ 1e8：苹果 14,585,108,878 → 48,669.05、14,594,180,000 → 48,699.32）。code 回上游给的带后缀身份（AAPL.OQ / BABA.N），exchange_code 单列后缀（实测只出现 OQ 与 N，是腾讯自有交易所编码，本表不翻译）。⛔ **这不是实时撮合价**：实测 2026-10-05（周一）北京清早取到的最新成交时间是 2026-10-02 16:00:01，收盘后不给新数；腾讯在 K 线响应内嵌的行情节点 0 号位标 `delay`。quote_time 是**交易所当地时间（美东）**，与北京时间差 12/13 小时，跨市场同日比较前先对齐。turnover_pct 的分母是**总股本**（实测 GOOGL 给 0.19 = 23,772,148 ÷ 12,229,934,831，BRK.B 给 0.20 = 4,193,461 ÷ 2,140,709,794；按流通股本算是 0.41 与 0.34，对不上——多级股票类别下两个分母能差一倍，苹果与阿里因为两者接近所以看不出区别）。avg_price = amount_usd ÷ volume_shares（实测 11,087,245,013 / 33,278,552 = 333.16 相符）。美股无涨跌停，不提供相关列。52 周高低两列口径与日线序列对不上（实测苹果 345.34/242.76，近 252 个交易日是 345.34/243.42），**不收录**；PE/PB 一类列因口径未核验同样不收录。盘前盘后行情本表不透出（实测只出现在 K 线响应的 pandata 节点）；需要延长时段请用 `tencent_us_prepost_quote`。不认识的 ticker 被上游静默丢弃，行数少于请求数即那几个代码无效。成交额为 0 且现价等于昨收时标 is_stale=true。',
            inputSchema: { type: 'object', properties: { codes: { type: 'array', minItems: 1, maxItems: 50, items: { type: 'string', description: '美股 ticker，如 AAPL 或 BRK.B' } } }, required: ['codes'], additionalProperties: false },
            outputSchema: usQuoteOutput,
            paginated: false,
            rowShape: { rootArray: true },
            allowed: ['codes'],
            normalize: (params) => normalizeOffshoreCodes(params, 'codes', normalizeUsCode),
            execute: (params, signal) => executeOffshoreQuote(params, signal, 'us'),
        }),
        createSource({
            capability: 'tencent_hk_index_quote',
            cacheMaxAgeMs: 60_000,
            name: 'get_tencent_hk_index_quote',
            summary: '腾讯港股指数实时点位（无量纲，不含成交与市值）',
            description: '批量获取港股**指数**的腾讯快照点位（一次最多 50 条）。代码是字母指数码，实测可用：HSI 恒生指数、HSTECH 恒生科技指数、HSCEI 国企指数、VHSI 恒指波动率指数（实测 24151.9 / 4184.74 / 8075.59 / 18.13，盘中逐秒在动）。⛔ **写法只能来自检索**（ticker_search 或自选股那一路），不许凭猜：猜错时上游可能静默回别的标的且不报错。⛔ 与 tencent_hk_quote 互斥——五位数字代码属于个股那一路，这里一律拒绝；个股表里也不接受字母指数，因为实测指数行的第 6/36/37 位两列相等且量级像万元，与个股的"股 / 港元"不是同一量纲。本表因此**只声明点位那一族可证明的列**：price / last_close / open / high / low / change_amt / change_pct / amplitude_pct / quote_time；成交量、成交额、换手率、市值**不收录**（口径推不出来，声明一列没把握的东西比少给一列更糟）。**也没有 currency 列**：上游在第 75 位确实给了 HKD，但指数点位是无量纲的数，给它标货币单位是替上游说话。quote_time 是**交易所当地时间（HKT）**。不标 is_stale——个股那条判据（成交额 0 且现价等于昨收）在指数行上不可用；要判断市场此刻开不开盘请看行情快照内嵌的市场状态或对照 tencent_*_quote 的个股行。不存在的代码被上游静默丢弃（实测 hkZVHSI 不回行），行数少于请求数即那几个代码无效，不是取数失败。',
            inputSchema: { type: 'object', properties: { codes: { type: 'array', minItems: 1, maxItems: 50, items: { type: 'string', description: '港股指数代码，如 HSI 或 HSTECH' } } }, required: ['codes'], additionalProperties: false },
            outputSchema: hkIndexQuoteOutput,
            paginated: false,
            rowShape: { rootArray: true },
            allowed: ['codes'],
            normalize: (params) => normalizeOffshoreCodes(params, 'codes', (value, name) => normalizeOffshoreIndexCode(value, name, 'hk')),
            execute: (params, signal) => executeOffshoreIndexQuote(params, signal, 'hk'),
        }),
        createSource({
            capability: 'tencent_us_index_quote',
            cacheMaxAgeMs: 60_000,
            name: 'get_tencent_us_index_quote',
            summary: '腾讯美股指数点位（无量纲，收盘值为真值）',
            description: '批量获取美股**指数**的腾讯快照点位（一次最多 50 条）。请求写法是**不带前导点的字母码**，实测可用三只：IXIC 纳斯达克（回 .IXIC 27599.89）、DJI 道琼斯（回 .DJI 51521.28）、INX 标普500（回 .INX 7818.93）；返回的 code 已剥掉那个前导点（IXIC / DJI / INX），tencent_symbol 原样回显上游写法供核对。⛔ **标普500 在这里的写法是 INX，不是 SPX**：实测 usSPX / usNDQ / usSOX / usRUT 都不回行，而 usSSPX 会静默回一只 ETF（SSPX.AM，价 31.47）——所以写法必须来自检索，猜写法不仅可能拿不到数，还可能拿到**别人的**数且不报错；本能力靠回显形状（点号在开头）把 ETF 那一类挡在行外。⛔ 与 tencent_us_quote 互斥：AAPL / AAPL.OQ 这类个股写法（点号在中间）在这里一律拒绝。本表只声明点位那一族可证明的列，成交量 / 成交额 / 换手率 / 市值不收录（实测指数行第 37 位给了 2.1e14、第 38/44/45/62/63 位为空）；**也没有 currency 列**（上游第 35 位给了 USD，但点位无量纲）。⛔ **同批指数的 quote_time 彼此不同**：实测同一份响应里 IXIC 是 18:34:12、DJI 是 16:42:37、INX 是 16:40:07——指数的收盘值在各成分结算后才定，晚的时刻不是"更新的数据"。quote_time 是**交易所当地时间（美东）**，与北京时间差 12/13 小时，跨市场同日比较前先对齐。不标 is_stale（判据依赖的成交列在本表不可用）。不认识的代码被上游静默丢弃，行数少于请求数即那几个代码无效。',
            inputSchema: { type: 'object', properties: { codes: { type: 'array', minItems: 1, maxItems: 50, items: { type: 'string', description: '美股指数代码，如 IXIC、DJI、INX（不带前导点）' } } }, required: ['codes'], additionalProperties: false },
            outputSchema: usIndexQuoteOutput,
            paginated: false,
            rowShape: { rootArray: true },
            allowed: ['codes'],
            normalize: (params) => normalizeOffshoreCodes(params, 'codes', (value, name) => normalizeOffshoreIndexCode(value, name, 'us')),
            execute: (params, signal) => executeOffshoreIndexQuote(params, signal, 'us'),
        }),
        createSource({
            capability: 'tencent_hk_kline',
            cacheMaxAgeMs: 60_000,
            name: 'get_tencent_hk_kline',
            summary: '腾讯港股日周月 K 线（成交量以股计）',
            description: '获取单只港股的腾讯日线/周线/月线。⛔ **没有分钟线**（实测 hk 走 mkline 连接失败、走 proxy 主机回 code -1），要港美股分时本能力覆盖不了。⛔ **不支持日期区间**：实测带 2024-01-01..2024-03-01 的 param 被上游忽略，返回仍是最近 640 条（最早到 2021-07-30），所以这里只有 count（1..640，默认 320），传 start/end 一律拒绝而不是静默忽略。adjust 默认 qfq，可用 qfq / hfq / none——none 不是"空着传"，实测 hkfqkline 空 adjust 回 bad params，不复权走另一个入口。volume 单位是**股**（实测腾讯 2026-10-05 给 8,709,438，与当日快照成交量逐位相同），不是 A 股 K 线那套"手"。turnover_pct 是当日换手率（实测成交量 ÷ 总股本相符）；amount_wan_hkd 是**万港元**（实测 366,702.882 万对快照 3,667,028,820.9 元，差整整 1e4）；不复权序列不给这两列（为 null）。行按上游顺序返回，日期畸形、价格非正或 high < low 一律 tencent_invalid_response，不补 0。指数代码不接受（与快照同一口径）。',
            inputSchema: { type: 'object', properties: { code: { type: 'string', description: '港股代码，如 00700' }, period: { type: 'string', enum: ['day', 'week', 'month'] }, adjust: { type: 'string', enum: ['qfq', 'hfq', 'none'] }, count: { type: 'integer', minimum: 1, maximum: 640 } }, required: ['code'], additionalProperties: false },
            outputSchema: hkKlineOutput,
            paginated: false,
            rowShape: { rootArray: true },
            allowed: ['code', 'period', 'adjust', 'count', 'start', 'end'],
            normalize: (params) => normalizeOffshoreKline(params, 'hk'),
            execute: (params, signal) => executeOffshoreKline(params, signal, 'hk'),
        }),
        createSource({
            capability: 'tencent_us_kline',
            cacheMaxAgeMs: 60_000,
            name: 'get_tencent_us_kline',
            summary: '腾讯美股日周月 K 线（前复权或不复权）',
            description: '获取单只美股（含 ADR）的腾讯日线/周线/月线。⛔ 没有分钟线，不接受指数；⛔ **不支持日期区间**（同港股：只有 count 1..640，默认 320，传 start/end 直接拒绝）。adjust 只接受 **qfq 与 none**：实测 hfq 请求会被上游映射成与不复权**完全相同**的价格序列（苹果 2025-06-26 hfq 给 201.43/201.00，与不复权逐位相同，而 qfq 给 200.46/200.04），所以本能力不提供 hfq——宁可不给，也不给一个名字骗人的序列。⛔ **美股 K 线只有 OHLCV**：实测 qfq 与 none 两个入口都只回六列，成交额与换手率在这里拿不到（多出来的列只出现在被本能力拒绝的 hfq 形态里，而 hfq 回的其实是不复权价格）——要美股成交额请走别的来源，行里也没有 amount / turnover 字段，不要当成缺数。K 线入口需要带交易所后缀的符号：实测裸 `usAAPL` 会回一列 2011 年起的陌生序列、`usAAPL.NS` 静默回 0 行，所以代码先由快照解析出真实后缀（AAPL.OQ）再打 K 线，每行的 tencent_symbol 原样回显解析结果供核对；ticker 认不出来时直接点名"腾讯不认识这个代码"。volume 单位是**股**；日期畸形、价格非正或 high < low 一律响亮失败。',
            inputSchema: { type: 'object', properties: { code: { type: 'string', description: '美股 ticker，如 AAPL 或 BRK.B' }, period: { type: 'string', enum: ['day', 'week', 'month'] }, adjust: { type: 'string', enum: ['qfq', 'none'] }, count: { type: 'integer', minimum: 1, maximum: 640 } }, required: ['code'], additionalProperties: false },
            outputSchema: usKlineOutput,
            paginated: false,
            rowShape: { rootArray: true },
            allowed: ['code', 'period', 'adjust', 'count', 'start', 'end'],
            normalize: (params) => normalizeOffshoreKline(params, 'us'),
            execute: (params, signal) => executeOffshoreKline(params, signal, 'us'),
        }),
        createSource({
            capability: 'tencent_us_prepost_quote',
            cacheMaxAgeMs: 30_000,
            name: 'get_tencent_us_prepost_quote',
            summary: '腾讯美股盘前/盘后最近成交（美东时间，含延迟标记）',
            description: '批量获取美股/ETF/ADR 的**盘前或盘后最近一笔成交**（一次最多 20 只；数据来自腾讯美股 K 线响应内嵌的 `pandata` 节点，普通的 `tencent_us_quote` 快照不透出延长时段）。返回 `session`（上游盘前标签是 `before`、本层归一为 `pre`，盘后为 `after`；输出只有 pre / after 两值）、`price`、`change_amt`、`change_pct`、`volume_shares`、`session_time`（美东墙钟）与 `quote_time_utc`。⛔ **`prev_close` 不是昨收**：它是 `last − netchange` 得到的涨跌基准，盘后时等于当日正规收盘；昨收另在 `regular_prev_close`，正规时段最后价在 `regular_price`。⛔ **只保留最近一段延长时段**：上游一次只给一个 `pandata`，不能同时承诺盘前和盘后；没有延长成交（例如盘中）时返回 `available=false` + `reason=no_extended_session`，**不拿正规时段价格冒充**。⛔ 没有 high/low、没有盘前盘后成交量以外的明细；`pct` 是百分数原值（-0.24 表示 -0.24%），不是比例。`delay` 直接取腾讯快照第 0 位（`delay`），免费公开源**不承诺实时**。未知 ticker 返回单行 `available=false` + `reason=ticker_not_found`，不静默丢行；网络/形状错误仍整批失败。交易所后缀先由快照解析，再打 K 线，`tencent_symbol` 回显解析结果。',
            inputSchema: { type: 'object', properties: { codes: { type: 'array', minItems: 1, maxItems: 20, items: { type: 'string', description: '美股 ticker，如 AAPL、BRK.B 或 BABA.N' } } }, required: ['codes'], additionalProperties: false },
            outputSchema: usPrepostOutput,
            paginated: false,
            rowShape: { rootArray: true },
            allowed: ['codes'],
            normalize: normalizeUsPrepostCodes,
            execute: executeUsPrepost,
        }),
    ];
}
