import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createTencentSources } from '../lib/sources/tencent-http.js'
import { parseSecurityCode, normalizeSecurityCodes } from '../lib/sources/security-code.js'

const session = { id: 'smoke-test', header: { cwd: '/workspace/project' } }
const signal = new AbortController().signal

function response(text) {
  const bytes = new TextEncoder().encode(text)
  return { ok: true, status: 200, arrayBuffer: async () => bytes.buffer }
}

function quoteText(symbol, values = {}) {
  const fields = Array.from({ length: 53 }, () => '')
  fields[1] = values.name ?? 'TEST'
  fields[3] = String(values.price ?? 10)
  fields[4] = String(values.lastClose ?? 9)
  fields[5] = String(values.open ?? 9.5)
  fields[30] = values.timestamp ?? '20260924100000'
  fields[31] = String(values.changeAmt ?? 1)
  fields[32] = String(values.changePct ?? 11.11)
  fields[33] = String(values.high ?? 10.5)
  fields[34] = String(values.low ?? 9.4)
  fields[35] = `10/1/${values.amount ?? 100}`
  fields[37] = String(values.amountWan ?? 100)
  fields[38] = '1.2'
  fields[39] = '12.3'
  fields[43] = '2.1'
  fields[44] = '100'
  fields[45] = '120'
  fields[46] = '1.1'
  fields[47] = '11'
  fields[48] = '8'
  fields[49] = '1.5'
  fields[52] = '13.1'
  return `v_${symbol}="${fields.join('~')}";`
}

function sourceMap() {
  return Object.fromEntries(createTencentSources().map((source) => [source.schema.capability, source]))
}

async function execute(source, params) {
  const normalized = source.normalizeParams(params)
  return source.execute({ capability: source.schema.capability, params: normalized, session }, signal)
}

test('security code normalization preserves exchange and rejects ambiguous bare 000xxx', () => {
  assert.deepEqual(parseSecurityCode('600519.SH'), {
    digits: '600519', market: 'SH', canonical: '600519.SH', tencentSymbol: 'sh600519', isIndex: false,
  })
  assert.equal(parseSecurityCode('000001.SH').isIndex, true)
  assert.equal(parseSecurityCode('000001.SZ').isIndex, false)
  assert.equal(parseSecurityCode('600519.XSHG').canonical, '600519.SH')
  assert.throws(() => parseSecurityCode('000001'), /explicit exchange/)
  assert.throws(() => parseSecurityCode('SZ600519'), /exchange conflicts/)
  assert.deepEqual(normalizeSecurityCodes(['600519.SH', '600519.XSHG', '000001.SZ']).map((code) => code.canonical), ['600519.SH', '000001.SZ'])
})

test('Tencent source registry uses ten non-conflicting capabilities and source label', () => {
  const sources = createTencentSources()
  assert.deepEqual(sources.map((source) => source.schema.capability), [
    'tencent_quote', 'tencent_kline', 'tencent_ticks',
    'tencent_hk_quote', 'tencent_us_quote',
    'tencent_hk_index_quote', 'tencent_us_index_quote',
    'tencent_hk_kline', 'tencent_us_kline', 'tencent_us_prepost_quote',
  ])
  assert.deepEqual(new Set(sources.map((source) => source.schema.source_label)), new Set(['tencent']))
  assert.equal(new Set(sources.map((source) => source.schema.data_key)).size, 10)
  for (const source of sources) {
    assert.ok(source.schema.input_schema)
    assert.ok(source.schema.output_schema)
    assert.match(source.schema.description, /腾讯/)
  }
  // HK/US are separate capabilities: seven tools, each with its own column layout.
  assert.equal(sources.filter((source) => /_(hk|us)_/.test(source.schema.capability)).length, 7)
})

/** HK snapshot positions come from live data; derived values preserve upstream arithmetic so column errors cannot hide. */
function hkQuoteText(symbol, values = {}) {
  const price = values.price ?? 423
  const lastClose = values.lastClose ?? 421.2
  const high = values.high ?? 423.6
  const low = values.low ?? 416.4
  const volume = values.volume ?? 8709438
  const amount = values.amount ?? 3667028820.9
  const totalShares = values.totalShares ?? 9092605595
  const round = (value, digits) => Number(value.toFixed(digits))
  const fields = Array.from({ length: 78 }, () => '')
  fields[1] = values.name ?? 'TESTHK'
  fields[2] = values.code ?? '00700'
  fields[3] = String(price)
  fields[4] = String(lastClose)
  fields[5] = String(values.open ?? 420)
  fields[6] = String(volume)
  fields[30] = values.timestamp ?? '2026-10-05 16:08:09'
  fields[31] = String(values.changeAmt ?? round(price - lastClose, 3))
  fields[32] = String(values.changePct ?? round(((price - lastClose) / lastClose) * 100, 2))
  fields[33] = String(high)
  fields[34] = String(low)
  fields[37] = String(amount)
  fields[43] = String(values.amplitude ?? round(((high - low) / lastClose) * 100, 2))
  fields[45] = String(values.marketCapYi ?? round((totalShares * price) / 1e8, 4))
  fields[46] = values.english ?? 'TENCENT'
  fields[59] = String(values.turnover ?? round((volume / totalShares) * 100, 2))
  fields[60] = String(values.boardLot ?? 100)
  fields[69] = String(totalShares)
  fields[73] = String(values.avgPrice ?? round(amount / volume, 3))
  fields[75] = values.currency ?? 'HKD'
  return `v_${symbol}="${fields.join('~')}";`
}

/** US positions differ from HK; currency is at 35 and the two market-cap columns genuinely differ. */
function usQuoteText(symbol, values = {}) {
  const price = values.price ?? 333.69
  const lastClose = values.lastClose ?? 330.32
  const high = values.high ?? 334.54
  const low = values.low ?? 330.61
  const volume = values.volume ?? 33278552
  const amount = values.amount ?? 11087245013
  const totalShares = values.totalShares ?? 14594180000
  const floatShares = values.floatShares ?? 14585108878
  const round = (value, digits) => Number(value.toFixed(digits))
  const fields = Array.from({ length: 73 }, () => '')
  fields[1] = values.name ?? 'TESTUS'
  fields[2] = values.code ?? 'AAPL.OQ'
  fields[3] = String(price)
  fields[4] = String(lastClose)
  fields[5] = String(values.open ?? 333.26)
  fields[6] = String(volume)
  fields[30] = values.timestamp ?? '2026-10-02 16:00:01'
  fields[31] = String(values.changeAmt ?? round(price - lastClose, 2))
  fields[32] = String(values.changePct ?? round(((price - lastClose) / lastClose) * 100, 2))
  fields[33] = String(high)
  fields[34] = String(low)
  fields[35] = values.currency ?? 'USD'
  fields[37] = String(amount)
  fields[38] = String(values.turnover ?? round((volume / totalShares) * 100, 2))
  fields[43] = String(values.amplitude ?? round(((high - low) / lastClose) * 100, 2))
  fields[44] = String(values.floatMarketCapYi ?? round((floatShares * price) / 1e8, 5))
  fields[45] = String(values.marketCapYi ?? round((totalShares * price) / 1e8, 5))
  fields[46] = values.english ?? 'Apple Inc.'
  fields[62] = String(totalShares)
  fields[63] = String(floatShares)
  fields[67] = String(values.avgPrice ?? round(amount / volume, 2))
  return `v_${symbol}="${fields.join('~')}";`
}

test('tencent_hk_quote：代码左补零、时间戳两种分隔符都吃，量纲要能被算术核对', async () => {
  const sources = sourceMap()
  const originalFetch = globalThis.fetch
  let requested
  globalThis.fetch = async (url) => {
    requested = new URL(url)
    // One response can mix `/` and `-`; accept both or valid timestamps look malformed.
    return response(
      hkQuoteText('hk00700', { timestamp: '2026/10/05 16:08:09' })
      + hkQuoteText('hk00005', { code: '00005', name: 'HSBC', price: 149.9, lastClose: 149.5, open: 150, volume: 11889096, amount: 1767921135.3, changeAmt: 0.4, changePct: 0.27, high: 150.3, low: 147.6, amplitude: 1.81, marketCapYi: 25695.7715, english: 'HSBC HOLDINGS', turnover: 0.07, boardLot: 400, totalShares: 17141942291, avgPrice: 148.701 }),
    )
  }
  try {
    // `700` and `00700` name one symbol; only zero-padded HK codes receive a row.
    const result = await execute(sources.tencent_hk_quote, { codes: ['00700', '700', 'hk00005', '99999'] })
    assert.equal(requested.pathname.replace('/q=', ''), 'hk00700,hk00005,hk99999', '写法补齐去重；99999 形状合法照样请求出去，由上游决定有没有这只')
    assert.deepEqual(result.data.map((row) => row.code), ['00700', '00005'], '不存在的代码不编造行')
    const [tencent] = result.data
    assert.deepEqual([tencent.name, tencent.english_name, tencent.currency], ['TESTHK', 'TENCENT', 'HKD'])
    assert.equal(tencent.quote_time, '2026-10-05 16:08:09', '分隔符归一，但时间本身是交易所当地时间')
    assert.equal(tencent.volume_shares, 8709438)
    assert.equal(tencent.amount_hkd, 3667028820.9)
    assert.equal(tencent.board_lot_shares, 100)
    // Promised units must reconcile against the fixture; otherwise the description is false.
    assert.ok(Math.abs(tencent.market_cap_yi_hkd - (tencent.total_shares * tencent.price) / 1e8) < 0.01)
    assert.ok(Math.abs(tencent.avg_price - tencent.amount_hkd / tencent.volume_shares) < 0.01)
    assert.ok(Math.abs(tencent.turnover_pct - (tencent.volume_shares / tencent.total_shares) * 100) < 0.01)
    assert.ok(Math.abs(tencent.amplitude_pct - ((tencent.high - tencent.low) / tencent.last_close) * 100) < 0.02)
    assert.equal('week52_high' in tencent, false, '52 周高低与日线序列对不上，不收录')
    assert.equal(result.data[1].board_lot_shares, 400, '每手股数按行给，腾讯 100 / 汇丰 400')
    assert.equal(tencent.is_stale, false)
    assert.equal(sources.tencent_hk_quote.validateOutput(result.data), true)
  } finally { globalThis.fetch = originalFetch }
})

test('tencent_hk_quote：休市行保留 is_stale，指数与畸形快照一律拒绝', async () => {
  const sources = sourceMap()
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => response(hkQuoteText('hk00700', { amount: 0, price: 421.2, lastClose: 421.2 }))
  try {
    const [row] = (await execute(sources.tencent_hk_quote, { codes: ['00700'] })).data
    assert.equal(row.is_stale, true)
    assert.equal(row.stale_reason, 'zero turnover and price equals previous close')
    assert.equal(row.amount_hkd, 0, '0 是上游原值，不改写成 null')
  } finally { globalThis.fetch = originalFetch }

  for (const bad of [['HSI'], ['hk00700.HKX'], [''], ['007000'], ['999999']]) {
    await assert.rejects(() => execute(sources.tencent_hk_quote, { codes: bad }), /five-digit Hong Kong stock code/, '指数与畸形代码必须在出网前拒绝')
  }
  for (const broken of [
    `v_hk00700="${Array.from({ length: 40 }, () => '1').join('~')}";`,
    hkQuoteText('hk00700', { timestamp: '2026年10月5日' }),
    hkQuoteText('hk00700', { code: '700' }),
    hkQuoteText('hkHSI', { code: 'HSI' }),
  ]) {
    globalThis.fetch = async () => response(broken)
    await assert.rejects(
      () => execute(sources.tencent_hk_quote, { codes: ['00700'] }),
      (error) => ['tencent_invalid_response', 'tencent_empty_response'].includes(error?.code),
      '短串、畸形时间与指数形状都要响亮失败',
    )
  }
})

test('tencent_us_quote：交易所后缀由上游回答，换手率分母是总股本不是流通股本', async () => {
  const sources = sourceMap()
  const originalFetch = globalThis.fetch
  let requested
  globalThis.fetch = async (url) => {
    requested = new URL(url)
    return response(
      usQuoteText('usAAPL')
      // BRK.B distinguishes float from total shares; only total matches upstream turnover.
      + usQuoteText('usBRK.B', { code: 'BRK.B.N', price: 502.28, lastClose: 500, open: 501, volume: 4193461, amount: 2106289770, totalShares: 2140709794, floatShares: 1247613213, high: 503, low: 500 })
      + usQuoteText('usBABA', { code: 'BABA.N', price: 105.85 }),
    )
  }
  try {
    const result = await execute(sources.tencent_us_quote, { codes: ['aapl', 'BRK.B', 'AAPL.OQ', 'BABA'] })
    assert.equal(requested.pathname.replace('/q=', ''), 'usAAPL,usBRK.B,usBABA', '两位后缀直接剥掉（AAPL 与 AAPL.OQ 是同一只），单字母尾段照原样问上游')
    const rows = Object.fromEntries(result.data.map((row) => [row.code, row]))
    assert.deepEqual(Object.keys(rows), ['AAPL.OQ', 'BRK.B.N', 'BABA.N'])
    assert.equal(rows['AAPL.OQ'].exchange_code, 'OQ')
    assert.equal(rows['BABA.N'].exchange_code, 'N', '单字母后缀是真实形状（NYSE），不是畸形')
    assert.equal(rows['AAPL.OQ'].tencent_symbol, 'usAAPL.OQ')
    assert.equal(rows['AAPL.OQ'].currency, 'USD')
    for (const row of result.data) {
      assert.ok(Math.abs(row.market_cap_yi_usd - (row.total_shares * row.price) / 1e8) < 0.01)
      assert.ok(Math.abs(row.float_market_cap_yi_usd - (row.float_shares * row.price) / 1e8) < 0.01)
      assert.ok(Math.abs(row.turnover_pct - (row.volume_shares / row.total_shares) * 100) < 0.01, `${row.code} 的分母必须是总股本`)
    }
    // Using float shares would miss the multiplier-class sample; this pins the denominator in the description.
    const brk = rows['BRK.B.N']
    assert.ok(Math.abs(brk.turnover_pct - (brk.volume_shares / brk.float_shares) * 100) > 0.1)
  } finally { globalThis.fetch = originalFetch }

  globalThis.fetch = async () => response('v_pv_none_match="";')
  await assert.rejects(
    () => execute(sources.tencent_us_quote, { codes: ['ZZZZZZ'] }),
    (error) => error?.code === 'tencent_empty_response',
    '整批都不认识时要点名失败，不给空数组当成功',
  )
  for (const bad of [[''], ['12345'], ['A APL'], ['AAPL.'], ['GOOG,MSFT']]) {
    await assert.rejects(() => execute(sources.tencent_us_quote, { codes: bad }), /US equity ticker/)
  }
})

test('tencent_hk_kline：成交额是万港元，不复权少两列，上游拒参数不拉黑其他入口', async () => {
  const sources = sourceMap()
  const originalFetch = globalThis.fetch
  const urls = []
  let payload = null
  globalThis.fetch = async (url) => {
    urls.push(new URL(url))
    return response(JSON.stringify(payload))
  }
  try {
    payload = { code: 0, data: { hk00700: { qfqday: [['2026-10-02', '439', '439.8', '447', '438.6', '15335550.000', {}, '0.170', '677406.336'], ['2026-10-05', '420', '423', '423.6', '416.4', '8709438.000', {}, '0.100', '366702.882']] } } }
    const qfq = await execute(sources.tencent_hk_kline, { code: '00700', period: 'day', count: 2 })
    assert.match(urls[0].pathname, /\/appstock\/app\/hkfqkline\/get$/)
    assert.equal(decodeURIComponent(urls[0].searchParams.get('param')), 'hk00700,day,,,2,qfq')
    assert.deepEqual(qfq.data.map((row) => [row.date, row.close, row.volume]), [['2026-10-02', 439.8, 15335550], ['2026-10-05', 423, 8709438]])
    assert.equal(qfq.data[1].amount_wan_hkd, 366702.882)
    assert.equal(qfq.data[1].turnover_pct, 0.1)
    assert.equal(qfq.data[0].adjust, 'qfq')
    assert.equal(qfq.data[0].period, 'day')

    payload = { code: 0, data: { hk00700: { day: [['2026-10-05', '420', '423', '423.6', '416.4', '8709438.000', {}]] } } }
    urls.length = 0
    const raw = await execute(sources.tencent_hk_kline, { code: '00700', period: 'day', adjust: 'none', count: 1 })
    assert.match(urls[0].pathname, /\/appstock\/app\/kline\/kline$/, 'none 走不带复权的入口：实测 hkfqkline 空 adjust 回 bad params')
    assert.equal(decodeURIComponent(urls[0].searchParams.get('param')), 'hk00700,day,,,1,')
    assert.deepEqual([raw.data[0].turnover_pct, raw.data[0].amount_wan_hkd], [null, null], '七列序列没有这两项，给 null 而不是 0')

    // `code:1 / bad params` is a local request error, not an infrastructure failure.
    urls.length = 0
    payload = { code: 1, msg: 'bad params', data: [] }
    await assert.rejects(
      () => execute(sources.tencent_hk_kline, { code: '00700', period: 'day', adjust: 'hfq', count: 1 }),
      (error) => error?.code === 'tencent_invalid_param',
    )
    assert.equal(urls.length, 1, '参数性失败必须一次即停，不轮换主机、不把它们全部拉黑 120 秒')
  } finally { globalThis.fetch = originalFetch }

  for (const bad of [
    { code: 'HSI' }, { code: '00700', period: 'm5' }, { code: '00700', count: 0 }, { code: '00700', count: 641 },
    { code: '00700', start: '2024-01-01', end: '2024-03-01' }, { code: '00700', adjust: 'none2' }, { code: '00700', period: 'quarter' },
  ]) {
    await assert.rejects(() => execute(sources.tencent_hk_kline, bad), /./, `${JSON.stringify(bad)} 应当被拒绝`)
  }
  await assert.rejects(() => execute(sources.tencent_hk_kline, { code: '00700', start: '2024-01-01' }), /start\/end are not supported/, '静默忽略日期是最坏的一种失败')

  const shapes = [
    { code: 0, data: { hk00700: { day: [['2026-13-99', '1', '2', '3', '0.5', '10']] } } },
    { code: 0, data: { hk00700: { day: [['2026-10-05', '1', '2', '1.5', '3', '10']] } } },
    { code: 0, data: { hk00700: { day: [['2026-10-05', '0', '2', '3', '1', '10']] } } },
    { code: 0, data: { hk00700: { day: [['2026-10-05', '1', '2', '3']] } } },
  ]
  for (const payload2 of shapes) {
    globalThis.fetch = async () => response(JSON.stringify(payload2))
    await assert.rejects(
      () => execute(sources.tencent_hk_kline, { code: '00700', period: 'day', adjust: 'none', count: 5 }),
      (error) => ['tencent_invalid_response', 'tencent_empty_response', 'tencent_kline_unavailable'].includes(error?.code),
      '形状变了就失败：' + JSON.stringify(payload2).slice(0, 80),
    )
  }
})

test('tencent_us_kline：交易所后缀先由快照解析，hfq 一律拒绝（实测它回的是不复权价）', async () => {
  const sources = sourceMap()
  const originalFetch = globalThis.fetch
  const urls = []
  globalThis.fetch = async (url) => {
    const parsed = new URL(url)
    urls.push(parsed)
    // Bare or guessed suffixes return unrelated or empty data; the upstream identity response is authoritative.
    if (parsed.pathname === '/q=usAAPL' || url.includes('qt.gtimg.cn')) return response(usQuoteText('usAAPL', { code: 'AAPL.OQ' }))
    return response(JSON.stringify({ code: 0, data: { 'usAAPL.OQ': { qfqday: [['2026-10-02', '333.26', '333.69', '334.54', '330.61', '33278552.00']] } } }))
  }
  try {
    const result = await execute(sources.tencent_us_kline, { code: 'aapl', period: 'day', count: 1 })
    assert.ok(String(urls[0].pathname + urls[0].search).includes('usAAPL'), '第一发是快照解析')
    assert.equal(urls.length, 2, '裸 ticker 一次解析一次取数，不该有多余轮次')
    assert.match(urls[1].pathname, /\/appstock\/app\/usfqkline\/get$/)
    assert.equal(decodeURIComponent(urls[1].searchParams.get('param')), 'usAAPL.OQ,day,,,1,qfq', 'K 线用解析出来的带后缀身份')
    assert.deepEqual([result.data[0].code, result.data[0].tencent_symbol], ['AAPL.OQ', 'usAAPL.OQ'])
    assert.equal('amount_usd' in result.data[0], false, '美股 K 线实测只有六列，不声明恒为 null 的成交额')
    assert.equal('turnover_pct' in result.data[0], false)
    assert.equal(sources.tencent_us_kline.validateOutput(result.data), true)

    urls.length = 0
    globalThis.fetch = async (url) => {
      urls.push(new URL(url))
      return response('v_pv_none_match="";')
    }
    await assert.rejects(() => execute(sources.tencent_us_kline, { code: 'ZZZZZZ' }), /does not recognize US ticker ZZZZZZ/)
    assert.equal(urls.length, 1, '解析不出来就不打 K 线')
  } finally { globalThis.fetch = originalFetch }

  await assert.rejects(() => execute(sources.tencent_us_kline, { code: 'AAPL', adjust: 'hfq' }), /adjust must be qfq or none for US/)
  await assert.rejects(() => execute(sources.tencent_us_kline, { code: 'AAPL', period: 'm1' }), /day, week or month/)
  await assert.rejects(() => execute(sources.tencent_us_kline, { code: 'AAPL', start: '2026-01-01' }), /start\/end are not supported/)
})


test('tencent_us_prepost_quote：只取 pandata 的延长时段，prev_close 用 netchange 反推而不是昨收', async () => {
  const sources = sourceMap()
  const originalFetch = globalThis.fetch
  const urls = []
  let payload
  const fields = usQuoteText('usAAPL', { code: 'AAPL.OQ' }).match(/"([^"]*)"/)[1].split('~')
  fields[0] = 'delay'
  fields[1] = '苹果'
  fields[2] = 'AAPL.OQ'
  fields[3] = '356.27'
  fields[4] = '354.88'
  fields[30] = '2026-11-13 16:00:01'
  fields[35] = 'USD'
  const node = (pandata) => ({
    qfqday: [['2026-11-13', '357.96', '356.27', '360.83', '355.75', '40027467']],
    qt: { 'usAAPL.OQ': fields },
    ...(pandata === undefined ? {} : { pandata }),
  })
  globalThis.fetch = async (url) => {
    const parsed = new URL(url)
    urls.push(parsed)
    if (parsed.pathname === '/q=usAAPL') return response(usQuoteText('usAAPL', { code: 'AAPL.OQ' }))
    return response(JSON.stringify({ code: 0, data: { 'usAAPL.OQ': payload } }))
  }
  try {
    payload = node({
      last: '355.40', volume: '40027467', pct: '-0.24', netchange: '-0.87',
      time: '2026-11-13 20:15:00', tag: 'after', season: 'EST',
    })
    const result = await execute(sources.tencent_us_prepost_quote, { codes: ['aapl', 'AAPL.OQ'] })
    assert.deepEqual(urls.map((url) => url.pathname), ['/q=usAAPL', '/appstock/app/usfqkline/get'])
    assert.equal(decodeURIComponent(urls[1].searchParams.get('param')), 'usAAPL.OQ,day,,,10,qfq')
    const [row] = result.data
    assert.equal(row.session, 'after')
    assert.equal(row.price, 355.4)
    assert.equal(row.prev_close, 356.27, '盘后的涨跌基准是当日正规收盘 356.27，不是 qt 的昨收 354.88')
    assert.equal(row.regular_prev_close, 354.88)
    assert.equal(row.regular_price, 356.27)
    assert.equal(row.change_pct, -0.24)
    assert.equal(row.volume_shares, 40027467)
    assert.equal(row.session_time, '2026-11-13 20:15:00')
    assert.equal(row.quote_time_utc, '2026-11-14T01:15:00.000Z')
    assert.equal(row.delay, true)
    assert.equal(row.available, true)
    assert.equal(sources.tencent_us_prepost_quote.validateOutput(result.data), true)

    payload = node({
      last: '355.00', volume: '1000', pct: '-0.14', netchange: '-0.50',
      time: '2026-11-13 08:00:00', tag: 'before', season: 'EST',
    })
    const [pre] = (await execute(sources.tencent_us_prepost_quote, { codes: ['AAPL'] })).data
    assert.equal(pre.session, 'pre', '上游盘前标签是 before，输出必须归一成 pre')
    assert.equal(pre.prev_close, 355.5)
    assert.equal(pre.quote_time_utc, '2026-11-13T13:00:00.000Z')

    payload = node({
      last: '355.20', volume: '1000', pct: '-0.08', netchange: '-0.30',
      time: '2026-11-13 08:05:00', tag: 'pre', season: 'EST',
    })
    const [canonical] = (await execute(sources.tencent_us_prepost_quote, { codes: ['AAPL'] })).data
    assert.equal(canonical.session, 'pre', '规范标签 pre 仍照常接受')

    payload = node(undefined)
    const [empty] = (await execute(sources.tencent_us_prepost_quote, { codes: ['AAPL'] })).data
    assert.equal(empty.available, false)
    assert.equal(empty.reason, 'no_extended_session')
    assert.equal(empty.price, null, '没有延长成交时不能拿 regular_price 冒充')

    payload = node({ last: '355.40', volume: '1', pct: '-0.24', netchange: '-0.87', time: '2026-11-13 20:15:00', tag: 'overnight', season: 'EST' })
    await assert.rejects(
      () => execute(sources.tencent_us_prepost_quote, { codes: ['AAPL'] }),
      (error) => error?.code === 'tencent_invalid_response',
      '未实测的 tag 必须响亮失败，不能把 overnight 标成 after',
    )

    payload = node({ last: '355.40', volume: '1', pct: '-0.24', netchange: '-0.87', time: 'not-a-time', tag: 'after', season: 'EST' })
    await assert.rejects(() => execute(sources.tencent_us_prepost_quote, { codes: ['AAPL'] }), /unreadable session time/)

    globalThis.fetch = async () => response('v_pv_none_match="";')
    const [unknown] = (await execute(sources.tencent_us_prepost_quote, { codes: ['ZZZZZZ'] })).data
    assert.equal(unknown.available, false)
    assert.equal(unknown.reason, 'ticker_not_found')
    assert.equal(unknown.tencent_symbol, null)
  } finally { globalThis.fetch = originalFetch }

  for (const bad of [[], [''], Array.from({ length: 21 }, (_, index) => `T${index}`)]) {
    await assert.rejects(() => execute(sources.tencent_us_prepost_quote, { codes: bad }), /codes/)
  }
})

test('港美股与 A 股快照不共用字段表：同一位序在两个市场是不同含义', () => {
  const sources = sourceMap()
  const declared = (capability) => Object.keys(sources[capability].schema.output_schema.items.properties)
  // HK and US layouts differ even where column names overlap; each market needs its own mapping.
  assert.ok(declared('tencent_hk_quote').includes('board_lot_shares'))
  assert.equal(declared('tencent_hk_quote').includes('limit_up'), false, '港股没有涨跌停')
  assert.equal(declared('tencent_us_quote').includes('limit_up'), false, '美股没有涨跌停')
  assert.ok(declared('tencent_us_quote').includes('float_shares'))
  assert.equal(declared('tencent_hk_quote').includes('float_shares'), false, '港股上游只给一个股本数')
  assert.deepEqual(declared('tencent_us_kline'), ['code', 'tencent_symbol', 'adjust', 'period', 'date', 'open', 'high', 'low', 'close', 'volume'])
  assert.ok(declared('tencent_hk_kline').includes('amount_wan_hkd'), '成交额列名带单位，避免与美股/ A 股跨表相加')
  assert.equal(declared('tencent_hk_kline').includes('amount_usd'), false)
  // Index amount columns are uninterpretable, so only point-family fields are declared.
  for (const capability of ['tencent_hk_index_quote', 'tencent_us_index_quote']) {
    const columns = declared(capability)
    for (const forbidden of ['volume_shares', 'amount_hkd', 'amount_usd', 'turnover_pct', 'market_cap_yi_hkd', 'market_cap_yi_usd', 'float_shares', 'is_stale', 'currency']) {
      assert.equal(columns.includes(forbidden), false, `${capability} 不许声明 ${forbidden}：指数行上这一列的口径没有被证明过`)
    }
    for (const required of ['price', 'last_close', 'change_pct', 'quote_time']) {
      assert.ok(columns.includes(required), `${capability} 必须给出 ${required}`)
    }
  }
  assert.equal(
    JSON.stringify(declared('tencent_hk_index_quote')) === JSON.stringify(declared('tencent_hk_quote')),
    false, '指数表不得与原样照抄个股表',
  )
})

test('tencent_quote parses GBK-text-compatible snapshot fields and preserves stale signal', async () => {
  const sources = sourceMap()
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => response(
    quoteText('sh600519', { amountWan: 0, price: 10, lastClose: 10 }) + quoteText('sz000001', { amountWan: 100, name: 'TEST2' }),
  )
  try {
    const result = await execute(sources.tencent_quote, { codes: ['600519.SH', '000001.SZ'] })
    assert.equal(result.data.length, 2)
    assert.equal(result.data[0].code, '600519.SH')
    assert.equal(result.data[0].is_stale, true)
    assert.equal(result.data[0].quote_time, '2026-09-24 10:00:00', 'A 股快照必须带北京时间，时点不能靠 captured_at 猜')
    assert.equal(result.data[1].name, 'TEST2')
    assert.equal(sources.tencent_quote.validateOutput(result.data), true)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('tencent_kline rotates empty host and parses raw daily rows', async () => {
  const sources = sourceMap()
  const originalFetch = globalThis.fetch
  let calls = 0
  const urls = []
  globalThis.fetch = async (url) => {
    calls += 1
    urls.push(new URL(String(url)))
    if (calls === 1) return response(JSON.stringify({ code: 0, data: {} }))
    return response(JSON.stringify({
      code: 0,
      data: { sh600519: { day: [
        ['2026-09-22', '10', '10.5', '10.8', '9.9', '123', '', '0.61', '22509.2649'],
        ['2026-09-23', '10.5', '10.6', '10.9', '10.2', '456', '', '0.72', '23456.78'],
      ] } },
    }))
  }
  try {
    const result = await execute(sources.tencent_kline, { code: '600519.SH', period: 'day', adjust: 'none', count: 2 })
    assert.equal(calls, 2)
    assert.match(urls[1].pathname, /\/appstock\/app\/newfqkline\/get$/, '必须走新接口：旧 fqkline 的后复权最新一根会错')
    assert.deepEqual(result.data.map((row) => row.date), ['2026-09-22', '2026-09-23'])
    assert.equal(result.data[0].volume, 123)
    assert.equal(result.data[0].adjust, 'none')
    assert.equal(result.data[0].amount, 225092649.0, '上游万元 ×10000 换成元')
    assert.equal(result.data[0].turnover_rate_pct, 0.61)
    assert.equal(result.data[1].amount, 234567800)
    assert.equal(sources.tencent_kline.validateOutput(result.data), true)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('tencent_kline 新接口只认截止日：早于 start 的行本地裁掉，晚于 end 或复权缺失却给原始价响亮失败', async () => {
  const sources = sourceMap()
  const originalFetch = globalThis.fetch
  let url
  const daily = (payload) => async (requested) => { url = new URL(String(requested)); return response(JSON.stringify(payload)) }
  try {
    globalThis.fetch = daily({ code: 0, data: { sh600519: { qfqday: [
      ['2026-09-20', '9', '9.5', '9.8', '8.9', '100', '', '0.50', '10000'],
      ['2026-09-22', '10', '10.5', '10.8', '9.9', '123', '', '0.61', '22509.2649'],
    ] } } })
    const result = await execute(sources.tencent_kline, { code: '600519.SH', period: 'day', adjust: 'qfq', start: '2026-09-21', end: '2026-09-23' })
    assert.match(url.searchParams.get('param') ?? '', /^sh600519,day,2026-09-21,2026-09-23,640,qfq$/)
    assert.deepEqual(result.data.map((row) => row.date), ['2026-09-22'])
    assert.equal(result.data[0].amount, 225092649)

    globalThis.fetch = daily({ code: 0, data: { sh600519: { qfqday: [['2026-09-24', '10', '10.5', '10.8', '9.9', '123', '', '0.61', '22509']] } } })
    await assert.rejects(
      () => execute(sources.tencent_kline, { code: '600519.SH', period: 'day', adjust: 'qfq', start: '2026-09-21', end: '2026-09-23' }),
      /out-of-range date 2026-09-24/,
    )

    globalThis.fetch = daily({ code: 0, data: { sh600519: { day: [['2026-09-22', '10', '10.5', '10.8', '9.9', '123', { fh: '10派1' }, '0.61', '22509']] } } })
    await assert.rejects(
      () => execute(sources.tencent_kline, { code: '600519.SH', period: 'day', adjust: 'qfq', start: '2026-09-21', end: '2026-09-23' }),
      /has a corporate action record but no qfqday series/,
    )

    // 从未除权的标的只返回 raw key：复权价与原始价相同，可以接受。
    globalThis.fetch = daily({ code: 0, data: { sh600519: { day: [['2026-09-22', '10', '10.5', '10.8', '9.9', '123', '', '0.61', '22509']] } } })
    const unadjustedEver = await execute(sources.tencent_kline, { code: '600519.SH', period: 'day', adjust: 'qfq', start: '2026-09-21', end: '2026-09-23' })
    assert.equal(unadjustedEver.data[0].close, 10.5)

    // 上市前周月线占位对象按 0 行处理，随后给出「区间内 0 根」而不是格式错误。
    globalThis.fetch = daily({ code: 0, data: { sh600519: { hfqweek: { '-1': { 9: '1' } } } } })
    await assert.rejects(
      () => execute(sources.tencent_kline, { code: '600519.SH', period: 'week', adjust: 'hfq', start: '1990-01-01', end: '1990-12-31' }),
      /returned no rows/,
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('tencent_kline 指数：只回 day 且第 7 列是 {} 占位，qfq 按原始点位返回而不是误报复权缺失', async () => {
  const sources = sourceMap()
  const originalFetch = globalThis.fetch
  const urls = []
  globalThis.fetch = async (requested) => {
    urls.push(new URL(String(requested)))
    return response(JSON.stringify({
      code: 0,
      msg: '',
      data: { sh000001: { day: [
        ['2026-12-11', '3616.70', '3629.10', '3634.02', '3604.43', '558403534.00', {}, '1.15', '85187848.35', '0.00', '0.00'],
        ['2026-12-14', '3630.06', '3632.59', '3648.41', '3622.70', '517912118.00', {}, '1.06', '71443349.85', '0.00', '0.00'],
      ] } },
    }))
  }
  try {
    const result = await execute(sources.tencent_kline, { code: '000001.SH', period: 'day', adjust: 'qfq', count: 2 })
    assert.match(urls[0].pathname, /\/appstock\/app\/newfqkline\/get$/)
    assert.match(urls[0].searchParams.get('param') ?? '', /^sh000001,day,,,2,qfq$/)
    assert.deepEqual(result.data.map((row) => row.date), ['2026-12-11', '2026-12-14'])
    assert.equal(result.data[1].close, 3632.59)
    assert.equal(result.data[1].adjust, 'qfq')
    assert.equal(result.data[1].volume_unit, 'lot')
    assert.equal(sources.tencent_kline.validateOutput(result.data), true)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('tencent_kline 成交量单位：科创板（688/689）是股，其余是手，行里必须显式声明（上游 V3.10.1 对账）', async () => {
  const sources = sourceMap()
  const originalFetch = globalThis.fetch
  const daily = (symbol, volume) => response(JSON.stringify({
    code: 0,
    data: { [symbol]: { day: [['2026-09-22', '10', '10.5', '10.8', '9.9', String(volume), '', '0.00', '100']] } },
  }))
  const minute = (symbol, volume) => response(JSON.stringify({
    code: 0,
    data: { [symbol]: { m5: [['202609221000', '10', '10.5', '10.8', '9.9', String(volume)]] } },
  }))
  try {
    // The split is by instrument, not by market: 588000 (科创板 ETF) and indices stay in 手.
    for (const [code, symbol, unit] of [
      ['688981.SH', 'sh688981', 'share'],
      ['689009.SH', 'sh689009', 'share'],
      ['600519.SH', 'sh600519', 'lot'],
      ['588000.SH', 'sh588000', 'lot'],
      ['000001.SH', 'sh000001', 'lot'],
    ]) {
      globalThis.fetch = async () => daily(symbol, 123)
      const result = await execute(sources.tencent_kline, { code, period: 'day', adjust: 'none', count: 1 })
      assert.equal(result.data[0].volume, 123, '上游数值原样保留，不替它换算')
      assert.equal(result.data[0].volume_unit, unit, `${code} 的日线单位必须是 ${unit}`)
    }
    for (const [code, symbol, unit] of [['688981.SH', 'sh688981', 'share'], ['600519.SH', 'sh600519', 'lot']]) {
      globalThis.fetch = async () => minute(symbol, 456)
      const result = await execute(sources.tencent_kline, { code, period: 'm5', count: 1 })
      assert.equal(result.data[0].volume, 456)
      assert.equal(result.data[0].volume_unit, unit, `${code} 的分钟线单位必须是 ${unit}`)
    }
  } finally {
    globalThis.fetch = originalFetch
  }
  // Conversion is the caller's job; the contract has to say so, not just the field.
  const described = sources.tencent_kline.schema.description
  assert.match(described, /volume_unit/)
  assert.match(described, /科创板/)
})

test('tencent_kline 取消原样抛出：不拉黑任何入口、不降级成 tencent_kline_unavailable（§4.2）', async () => {
  const sources = sourceMap()
  const originalFetch = globalThis.fetch
  const aborted = new Error('This operation was aborted')
  aborted.name = 'AbortError'
  globalThis.fetch = async () => { throw aborted }
  try {
    await assert.rejects(
      execute(sources.tencent_kline, { code: '600519.SH', period: 'day', adjust: 'none', count: 2 }),
      (error) => error.name === 'AbortError',
    )
  } finally {
    globalThis.fetch = originalFetch
  }
  // A caller cancellation must not blacklist the host used by the next normal request.
  let calls = 0
  globalThis.fetch = async () => {
    calls += 1
    return response(JSON.stringify({ code: 0, data: { sh600519: { day: [['2026-09-22', '10', '10.5', '10.8', '9.9', '123', '', '0.00', '100']] } } }))
  }
  try {
    const result = await execute(sources.tencent_kline, { code: '600519.SH', period: 'day', adjust: 'none', count: 1 })
    assert.equal(calls, 1, '取消不该造成连带拉黑后的换机或整表不可用')
    assert.deepEqual(result.data.map((row) => row.date), ['2026-09-22'])
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('腾讯出口只有一条节流链：并发调用被串开，不重叠打到上游', async () => {
  const sources = sourceMap()
  const originalFetch = globalThis.fetch
  let inFlight = 0
  let maxConcurrent = 0
  const startedAt = []
  globalThis.fetch = async () => {
    inFlight += 1
    maxConcurrent = Math.max(maxConcurrent, inFlight)
    startedAt.push(Date.now())
    await new Promise((resolve) => setTimeout(resolve, 5))
    inFlight -= 1
    return response(quoteText('sh600519'))
  }
  try {
    // The framework may run same-message calls concurrently, so host delays alone are not rate control.
    await Promise.all([
      execute(sources.tencent_quote, { codes: ['600519.SH'] }),
      execute(sources.tencent_quote, { codes: ['600519.SH'] }),
      execute(sources.tencent_quote, { codes: ['600519.SH'] }),
    ])
    assert.equal(maxConcurrent, 1, '腾讯出口必须串行：同一时刻只允许一个请求在飞')
    assert.equal(startedAt.length, 3)
    for (const gap of [startedAt[1] - startedAt[0], startedAt[2] - startedAt[1]]) {
      assert.ok(gap >= 110, `相邻两次请求之间必须留出一个最小间隔，实测 ${gap}ms`)
    }
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('腾讯出口：信号已取消时不排队，直接原样抛 AbortError（§4.2）', async () => {
  const sources = sourceMap()
  const originalFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = async () => { calls += 1; return response(quoteText('sh600519')) }
  const controller = new AbortController()
  controller.abort()
  try {
    await assert.rejects(
      sources.tencent_quote.execute(
        { capability: 'tencent_quote', params: { codes: ['600519.SH'] }, session },
        controller.signal,
      ),
      (error) => error.name === 'AbortError',
    )
    assert.equal(calls, 0, '已取消的调用不得排进节流链（队首挂住时会把这次取消吞掉）')
  } finally {
    globalThis.fetch = originalFetch
  }
})

// 腾讯分笔：v3.10.5 起从最新一笔往前翻，腾讯的几份副本只在整秒分界处拼接（#66）。
const TICK_TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())

function hms(seconds) {
  const pad = (value) => String(value).padStart(2, '0')
  return `${pad(Math.floor(seconds / 3600))}:${pad(Math.floor((seconds % 3600) / 60))}:${pad(seconds % 60)}`
}

/** 一份明细：09:30:00 起每 3 秒一笔、金额 1000+i；split 把第 i 笔拆成早一秒的 600 与当时的 rest。 */
function tickBook(count, { split = new Set(), drop = new Set(), side = 'S' } = {}) {
  const prints = []
  for (let index = 0; index < count; index += 1) {
    const clock = 9 * 3600 + 30 * 60 + 3 * index
    const amount = 1000 + index
    if (split.has(index)) prints.push([clock - 1, 600], [clock, amount - 600])
    else prints.push([clock, amount])
  }
  return prints
    .map(([clock, amount], seq) => ({ seq, clock, amount }))
    .filter(({ seq }) => !drop.has(seq))
    .map(({ seq, clock, amount }) => `${seq}/${hms(clock)}/11.70/0.00/1/${amount}/${side}`)
}

function numberedTicks(trades) {
  return trades.map(({ time, volume, amount, side = 'S' }, seq) => `${seq}/${time}/11.70/0.00/${volume}/${amount}/${side}`)
}

function tickTrades(records) {
  return records.map((record) => {
    const fields = record.split('/')
    return { time: fields[1], volume: Number(fields[4]), amount: Number(fields[5]), side: fields[6] }
  })
}

/** `volumes` 这几笔落在 start 起的同一秒里，其余每 3 秒一笔。 */
function sameSecondTicks(volumes, { count = 250, start = 149 } = {}) {
  const second = hms(9 * 3600 + 30 * 60 + 3 * start)
  return numberedTicks(Array.from({ length: count }, (_, index) => {
    if (index >= start && index < start + volumes.length) {
      const volume = volumes[index - start]
      return { time: second, volume, amount: 100 * volume }
    }
    return { time: hms(9 * 3600 + 30 * 60 + 3 * index), volume: 1, amount: 1000 + index }
  }))
}

function quoteAmountOf(records) {
  return records.reduce((sum, record) => {
    const fields = record.split('/')
    return fields[1] <= '15:00:59' ? sum + Number(fields[5]) : sum
  }, 0)
}

function tickQuotes(amount, timestamp = '20260922100000') {
  return [quoteText('sz000001', { timestamp, amount }), quoteText('sz000001', { timestamp, amount })]
}

/**
 * Stub the two endpoints. `replicas[k]` answers the k-th tick request (default round-robin): an array is a
 * copy served by seq/limit/id like the real getMingxiV2, a string is a raw body, an object a raw payload.
 */
function tickServer({ replicas, pick = (index) => index % replicas.length, quotes, date = '20260922' }) {
  let tickCalls = 0
  let quoteCalls = 0
  const requests = []
  return {
    requests,
    fetch: async (url) => {
      const text = String(url)
      if (text.includes('qt.gtimg.cn')) {
        const body = quotes[Math.min(quoteCalls, quotes.length - 1)]
        quoteCalls += 1
        return response(body)
      }
      const params = new URL(text).searchParams
      requests.push(Object.fromEntries(params))
      const replica = replicas[pick(tickCalls)]
      const day = Array.isArray(date) ? date[Math.min(tickCalls, date.length - 1)] : date
      tickCalls += 1
      if (typeof replica === 'string') return response(replica)
      if (!Array.isArray(replica)) return response(JSON.stringify(replica))
      const cursor = params.get('id')
      const pool = cursor === null ? replica : replica.filter((record) => Number(record.split('/')[0]) <= Number(cursor))
      return response(JSON.stringify({ code: 0, msg: '', data: { data: pool.slice(-Number(params.get('limit'))).reverse(), date: day } }))
    },
  }
}

async function withTickServer(options, callback) {
  const server = tickServer(options)
  const originalFetch = globalThis.fetch
  globalThis.fetch = server.fetch
  try {
    return await callback(server)
  } finally {
    globalThis.fetch = originalFetch
  }
}

test('tencent_ticks：按序号从最新一笔往前翻到第 0 笔，seq 从 0 重新编号', async () => {
  const sources = sourceMap()
  const ticks = tickBook(250)
  await withTickServer({ replicas: [ticks], quotes: tickQuotes(281_125) }, async (server) => {
    const result = await execute(sources.tencent_ticks, { code: '000001.SZ' })
    assert.equal(result.data.date, '2026-09-22')
    assert.equal(result.data.rows.length, 250)
    assert.deepEqual(result.data.rows.map((row) => row.seq), Array.from({ length: 250 }, (_, index) => index))
    assert.deepEqual(result.data.rows.map((row) => row.amount), Array.from({ length: 250 }, (_, index) => 1000 + index))
    assert.deepEqual(result.data.missing_seq, [])
    assert.equal(sources.tencent_ticks.validateOutput(result.data), true)
    // id 依次是「不带」（最新一批）/ 176 / 103 / 30：接头区后面那一笔的序号 + 20 余量。
    assert.deepEqual(server.requests.map((params) => params.id ?? null), [null, '176', '103', '30'])
    assert.deepEqual(server.requests[0], { code: 'sz000001', limit: '100', direction: '1' })
  })
})

test('tencent_ticks：副本把同一笔拆成两笔时在整秒分界处接头，不重不漏', async () => {
  const sources = sourceMap()
  const a = tickBook(250)
  const b = tickBook(250, { split: new Set([100]) })
  const expected = quoteAmountOf(a)
  await withTickServer({ replicas: [a, b], quotes: tickQuotes(expected) }, async (server) => {
    const result = await execute(sources.tencent_ticks, { code: '000001.SZ' })
    assert.equal(result.data.rows.length, 251)
    assert.deepEqual(result.data.rows.map((row) => row.seq), Array.from({ length: 251 }, (_, index) => index))
    assert.equal(result.data.rows.reduce((sum, row) => sum + row.amount, 0), expected)
    assert.ok(result.data.rows.some((row) => row.amount === 600))
    assert.ok(!result.data.rows.some((row) => row.amount === 1100))
    assert.equal(server.requests.length, 4)
  })
})

test('tencent_ticks：新一批落到的副本接不上就重取，换回能接上的继续', async () => {
  const sources = sourceMap()
  const a = tickBook(250)
  const b = tickBook(250, { split: new Set([152]) })
  await withTickServer({ replicas: [a, b], quotes: tickQuotes(281_125) }, async (server) => {
    const result = await execute(sources.tencent_ticks, { code: '000001.SZ' })
    assert.equal(result.data.rows.length, 250)
    assert.deepEqual(result.data.rows.map((row) => row.amount), Array.from({ length: 250 }, (_, index) => 1000 + index))
    assert.deepEqual(server.requests.map((params) => params.id ?? null), [null, '176', '176', '103', '30'])
  })
})

test('tencent_ticks：同一秒里几笔的次序与分法不同，不在一秒中间硬接', async () => {
  const sources = sourceMap()
  const a = sameSecondTicks([1, 2, 2, 2, 2, 2, 3])
  const b = sameSecondTicks([3, 2, 2, 2, 2, 2, 1])
  const expected = quoteAmountOf(a)
  await withTickServer({ replicas: [a, b], quotes: tickQuotes(expected) }, async () => {
    const result = await execute(sources.tencent_ticks, { code: '000001.SZ' })
    assert.equal(result.data.rows.length, 250)
    assert.equal(result.data.rows.reduce((sum, row) => sum + row.amount, 0), expected)
    assert.deepEqual(result.data.rows.slice(149, 156).map((row) => row.volume), [3, 2, 2, 2, 2, 2, 1])
  })
})

test('tencent_ticks：分界那一秒要两份都完整（拆到前一秒 / 挪进这一秒末尾都接不上，重取）', async () => {
  const sources = sourceMap()
  const a = sameSecondTicks([1, 1, 1, 1, 1, 3], { start: 151 })
  const trades = tickTrades(a)
  const t151 = a[151].split('/')[1]
  const t150 = a[150].split('/')[1]
  const first = trades.map((trade) => ({ ...trade }))
  first[156] = { time: t151, volume: 1, amount: 100 }
  first.splice(151, 0, { time: hms(9 * 3600 + 30 * 60 + 3 * 151 - 1), volume: 2, amount: 200 })
  const second = trades.map((trade) => ({ ...trade }))
  second[150] = { ...second[150], amount: second[150].amount - 100 }
  second.splice(157, 0, { time: t151, volume: 1, amount: 100 })
  const expected = quoteAmountOf(a)
  for (const replica of [numberedTicks(first), numberedTicks(second)]) {
    await withTickServer({ replicas: [a, replica], quotes: tickQuotes(expected) }, async (server) => {
      const result = await execute(sources.tencent_ticks, { code: '000001.SZ' })
      assert.equal(result.data.rows.reduce((sum, row) => sum + row.amount, 0), expected)
      assert.deepEqual(result.data.rows.slice(151, 157).map((row) => row.volume), [1, 1, 1, 1, 1, 3])
      assert.equal(server.requests.length, 5)
    })
  }
})

test('tencent_ticks：最新 100 笔凑不出整秒接头区时响亮失败，不拿一两笔硬接', async () => {
  const sources = sourceMap()
  const ticks = sameSecondTicks([...Array(99).fill(1)], { count: 200, start: 100 })
  await withTickServer({ replicas: [ticks], quotes: tickQuotes(999_999) }, async () => {
    await assert.rejects(() => execute(sources.tencent_ticks, { code: '000001.SZ' }), /whole-second anchor/)
  })
})

test('tencent_ticks：开头那一秒有两笔时，第 0 笔与第 1 笔同一秒也算翻到头', async () => {
  const sources = sourceMap()
  const ticks = [
    '0/09:25:00/11.70/0.00/1/500/M',
    '1/09:25:00/11.70/0.00/1/600/M',
    ...Array.from({ length: 99 }, (_, index) => `${index + 2}/${hms(9 * 3600 + 30 * 60 + 3 * (index + 2))}/11.70/0.00/1/${1000 + index + 2}/S`),
  ]
  await withTickServer({ replicas: [ticks], quotes: tickQuotes(quoteAmountOf(ticks)) }, async (server) => {
    const result = await execute(sources.tencent_ticks, { code: '000001.SZ' })
    assert.equal(result.data.rows.length, 101)
    assert.deepEqual(result.data.rows.slice(0, 3).map((row) => row.seq), [0, 1, 2])
    assert.equal(server.requests.length, 2)
  })
})

test('tencent_ticks：没有一份副本能给出更早的明细时响亮失败', async () => {
  const sources = sourceMap()
  await withTickServer({ replicas: [tickBook(100).slice(1)], quotes: tickQuotes(999_999) }, async () => {
    await assert.rejects(() => execute(sources.tencent_ticks, { code: '000001.SZ' }), /retries returned no earlier print/)
  })
  await withTickServer({ replicas: [['1/09:25:00/11.70/0.00/10/11700/S']], quotes: tickQuotes(11700) }, async () => {
    await assert.rejects(() => execute(sources.tencent_ticks, { code: '000001.SZ' }), /not 0, and the rows behind it cannot form a whole-second anchor/)
  })
})

test('tencent_ticks：同一批里 seq 或时间倒退是格式错误（v3.10.5 起不再容忍时间戳回退）', async () => {
  const sources = sourceMap()
  const cases = [
    ['0/09:25:00/11.70/0.00/10/11700/S', '0/09:30:03/11.71/0.01/5/5855/B'],
    ['0/09:30:00/11.70/0.00/10/11700/S', '1/09:25:03/11.71/0.01/5/5855/B'],
  ]
  for (const replica of cases) {
    await withTickServer({ replicas: [replica], quotes: tickQuotes(17555) }, async () => {
      await assert.rejects(() => execute(sources.tencent_ticks, { code: '000001.SZ' }), /sequence or time going backwards/)
    })
  }
})

test('tencent_ticks：盘后跳号写入 missing_seq，连续竞价缺号失败（含接头附近）', async () => {
  const sources = sourceMap()
  const afterHours = ['0/09:25:00/11.70/0.00/10/11700/S', '1/09:30:03/11.71/0.01/5/5855/B', '5/15:20:00/11.71/0.00/1/1171/M']
  await withTickServer({ replicas: [afterHours], quotes: tickQuotes(17555) }, async () => {
    const result = await execute(sources.tencent_ticks, { code: '000001.SZ' })
    assert.deepEqual(result.data.rows.map((row) => row.seq), [0, 1, 5])
    assert.deepEqual(result.data.missing_seq, [2, 3, 4])
  })
  for (const gap of [150, 151, 156]) {
    const ticks = tickBook(251, { drop: new Set([gap]) })
    await withTickServer({ replicas: [ticks], quotes: tickQuotes(999_999) }, async () => {
      await assert.rejects(() => execute(sources.tencent_ticks, { code: '000001.SZ' }), /missing continuous-session sequence/)
    })
  }
})

test('tencent_ticks：收盘后连续竞价段成交额容差是「笔数 + 1」元', async () => {
  const sources = sourceMap()
  const ticks = tickBook(250)
  const total = quoteAmountOf(ticks)
  const timestamp = `${TICK_TODAY.replaceAll('-', '')}150000`
  const day = TICK_TODAY.replaceAll('-', '')
  for (const [diff, passes] of [[251, true], [-251, true], [252, false], [-252, false]]) {
    await withTickServer({ replicas: [ticks], quotes: tickQuotes(total - diff, timestamp), date: day }, async () => {
      const run = execute(sources.tencent_ticks, { code: '000001.SZ' })
      if (passes) assert.equal((await run).data.rows.length, 250)
      else await assert.rejects(() => run, /does not match quote/)
    })
  }
})

test('tencent_ticks：成交额很小时容差用 0.1% + 1000 元的下限（1200 笔 × 1 元，差 1001 元仍失败）', async () => {
  const sources = sourceMap()
  const tiny = Array.from({ length: 1200 }, (_, index) => `${index}/${hms(9 * 3600 + 30 * 60 + index)}/0.01/0.00/1/1/S`)
  const timestamp = `${TICK_TODAY.replaceAll('-', '')}150000`
  await withTickServer({ replicas: [tiny], quotes: tickQuotes(199, timestamp), date: TICK_TODAY.replaceAll('-', '') }, async () => {
    await assert.rejects(() => execute(sources.tencent_ticks, { code: '000001.SZ' }), /does not match quote/)
  })
})

test('tencent_ticks：明细交易日必须与行情快照一致；翻页途中换日就失败', async () => {
  const sources = sourceMap()
  await withTickServer({ replicas: [tickBook(2)], quotes: tickQuotes(999_999), date: '20260921' }, async () => {
    await assert.rejects(() => execute(sources.tencent_ticks, { code: '000001.SZ' }), /trade date 2026-09-21 does not match quote snapshot 2026-09-22/)
  })
  await withTickServer({ replicas: [tickBook(250)], quotes: tickQuotes(999_999), date: ['20260922', '20260923'] }, async () => {
    await assert.rejects(() => execute(sources.tencent_ticks, { code: '000001.SZ' }), /crossed trading day 2026-09-22 -> 2026-09-23/)
  })
})

test('tencent_ticks：新接口的报文形状与记录字段变化一律响亮失败', async () => {
  const sources = sourceMap()
  const one = ['0/09:25:00/11.70/0.00/10/11700/S']
  const badRecords = [
    ['0/09:25:00/11.70/0.00/10/11700'],
    ['0/09:25:00/11.70/0.00/10/11700/S/x'],
    ['0/09:25:00/11.70/0.00/10/11700/X'],
    ['a/09:25:00/11.70/0.00/10/11700/S'],
    ['0/09:25/11.70/0.00/10/11700/S'],
    ['0/09:60:00/11.70/0.00/10/11700/S'],
    ['0/24:00:00/11.70/0.00/10/11700/S'],
    ['0/09:25:00//0.00/10/11700/S'],
  ]
  const badPayloads = [
    JSON.stringify({ code: -1, msg: '参数错误' }),
    JSON.stringify({ code: 0, data: null }),
    JSON.stringify({ code: 0, data: { data: 'x' } }),
    JSON.stringify({ code: 0, data: { data: [1, 2] } }),
    JSON.stringify({ code: 0, data: { data: one, date: 'bad' } }),
    JSON.stringify({ code: 0, data: { data: one } }),
    JSON.stringify({ code: false, data: { data: one, date: '20260922' } }),
    JSON.stringify({ code: '0', data: { data: one, date: '20260922' } }),
    '[]',
    '<html>error</html>',
  ]
  for (const replica of [...badRecords, ...badPayloads]) {
    await withTickServer({ replicas: [replica], quotes: tickQuotes(11700) }, async () => {
      await assert.rejects(() => execute(sources.tencent_ticks, { code: '000001.SZ' }), /Tencent ticks|source returned an invalid/)
    })
  }
  // 要序号不超过 id 的明细、给的却更新：接口不认 id 了，照旧拼会把同一段重复接上。
  const ticks = tickBook(250)
  const stale = JSON.stringify({ code: 0, msg: '', data: { data: ticks.slice(-100).reverse(), date: '20260922' } })
  await withTickServer({ replicas: [ticks, stale], quotes: tickQuotes(999_999) }, async () => {
    await assert.rejects(() => execute(sources.tencent_ticks, { code: '000001.SZ' }), /interface may have changed/)
  })
})

test('tencent_ticks：有成交却拿不到逐笔、或快照本身没有成交，都要响亮失败', async () => {
  const sources = sourceMap()
  await withTickServer({ replicas: [[]], quotes: tickQuotes(11700) }, async () => {
    await assert.rejects(() => execute(sources.tencent_ticks, { code: '000001.SZ' }), /returned no tick rows/)
  })
  await withTickServer({ replicas: [tickBook(2)], quotes: tickQuotes(0) }, async () => {
    await assert.rejects(() => execute(sources.tencent_ticks, { code: '000001.SZ' }), /has no turnover/)
  })
  await withTickServer({ replicas: [tickBook(2)], quotes: [quoteText('sz000002'), quoteText('sz000002')] }, async () => {
    await assert.rejects(() => execute(sources.tencent_ticks, { code: '000001.SZ' }), /returned no snapshot/)
  })
})

test('tencent_ticks：BJ 与指数在参数层拒绝，不出网', async () => {
  const sources = sourceMap()
  const originalFetch = globalThis.fetch
  let calls = 0
  globalThis.fetch = async () => { calls += 1; return response('') }
  try {
    await assert.rejects(() => execute(sources.tencent_ticks, { code: '430047.BJ' }), /SH\/SZ only|BJ/)
    await assert.rejects(() => execute(sources.tencent_ticks, { code: '000001.SH' }), /not an index/)
    assert.equal(calls, 0)
  } finally {
    globalThis.fetch = originalFetch
  }
})
