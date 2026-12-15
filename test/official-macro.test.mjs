import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createOfficialSources } from '../lib/sources/official-http.js'
import { outputSchemaViolations } from './output-contract.mjs'

const session = { id: 'official-macro-test', header: { cwd: '/workspace/project' } }
const signal = new AbortController().signal
const sources = createOfficialSources()
const sourceMap = () => new Map(sources.map((source) => [source.schema.capability, source]))

function response(body, status = 200) {
  const text = typeof body === 'string' ? body : JSON.stringify(body)
  return { ok: status < 400, status, text: async () => text }
}

async function withFetch(handler, run) {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url, init) => handler(String(url), init)
  try {
    return await run()
  } finally {
    globalThis.fetch = originalFetch
  }
}

const execute = (capability, params) => sourceMap().get(capability).execute({ capability, params, session }, signal)

function assertDeclared(capability, data) {
  const source = sourceMap().get(capability)
  assert.deepEqual(outputSchemaViolations(source.schema.output_schema, data), [])
  assert.equal(source.validateOutput(data), true)
}

const nbs = (capability, params) => sourceMap().get(capability).normalizeParams(params)

test('nbs_macro：沿目录定位叶子、解析长表并跳过空值期', async () => {
  const calls = []
  const handler = (url, init) => {
    const parsed = new URL(url)
    calls.push({ path: parsed.pathname, params: Object.fromEntries(parsed.searchParams.entries()), method: init?.method ?? 'GET', body: init?.body })
    if (parsed.pathname.endsWith('/new/queryIndexTreeAsync')) {
      const pid = parsed.searchParams.get('pid')
      if (pid === '') return response({ success: true, data: [{ _id: 'root', name: '月度数据', isLeaf: false }] })
      if (pid === 'root') return response({ success: true, data: [{ _id: 'industry', name: '工业', isLeaf: false }, { _id: 'price', name: '价格指数', isLeaf: false }] })
      if (pid === 'industry') return response({ success: true, data: [{ _id: 'leaf', name: '规上工业增加值增长速度', isLeaf: true }] })
    }
    if (parsed.pathname.endsWith('/new/queryIndicatorsByCid')) return response({ success: true, data: { list: [{ _id: 'i1' }, { _id: 'i2' }] } })
    if (parsed.pathname.endsWith('/stream/esData')) return response({ success: true, data: [
      { code: '202610MM', values: [{ value: '5.1', i_showname: '规模以上工业增加值同比增长(%)', du_name: '%' }, { value: '', i_showname: '空指标', du_name: '无' }] },
      { code: '202611MM', values: [{ value: '5.4', i_showname: '规模以上工业增加值同比增长(%)', du_name: '%' }] },
    ] })
    throw new Error(`unexpected ${url}`)
  }
  const params = nbs('nbs_macro', { indicator: 'industrial', start_month: '2026-10', end_month: '2026-11' })
  assert.deepEqual(nbs('nbs_macro', params), params, 'normalizeParams 必须幂等')
  const { data } = await withFetch(handler, () => execute('nbs_macro', params))
  assertDeclared('nbs_macro', data)
  assert.deepEqual(data.map((row) => [row.period, row.value, row.unit]), [['2026-10', 5.1, '%'], ['2026-11', 5.4, '%']])
  const body = JSON.parse(calls.find((call) => call.path.endsWith('/stream/esData')).body)
  assert.deepEqual(body.dts, ['202610MM-202611MM'])
  assert.deepEqual(body.indicatorIds, ['i1', 'i2'])
})

test('nbs_macro：返回期超出请求区间、重复指标与目录失配响亮失败', async () => {
  const base = (url) => new URL(url)
  const run = (handler, params = { indicator: 'industrial', start_month: '2026-10', end_month: '2026-11' }) => withFetch(handler, () => execute('nbs_macro', nbs('nbs_macro', params)))
  const tree = (url) => {
    const parsed = base(url)
    if (parsed.pathname.endsWith('/new/queryIndexTreeAsync')) {
      const pid = parsed.searchParams.get('pid')
      if (pid === '') return response({ success: true, data: [{ _id: 'root', name: '月度数据', isLeaf: false }] })
      if (pid === 'root') return response({ success: true, data: [{ _id: 'industry', name: '工业', isLeaf: false }] })
      return response({ success: true, data: [{ _id: 'leaf', name: '规上工业增加值增长速度', isLeaf: true }] })
    }
    if (parsed.pathname.endsWith('/new/queryIndicatorsByCid')) return response({ success: true, data: { list: [{ _id: 'i1' }] } })
    return null
  }
  await assert.rejects(() => run((url) => tree(url) ?? response({ success: true, data: [{ code: '202612MM', values: [] }] })), /outside/)

  const duplicate = (url) => tree(url) ?? response({ success: true, data: [
    { code: '202610MM', values: [{ value: '5.1', i_showname: 'X', du_name: '%' }] },
    { code: '202610MM', values: [{ value: '5.2', i_showname: 'X', du_name: '%' }] },
  ] })
  await assert.rejects(() => run(duplicate), /repeats/)

  await assert.rejects(() => run(tree, { indicator: 'real_estate', start_month: '2026-10' }), /no「房地产」/, '目录里找不到时报错并带可用名称')
  await assert.rejects(async () => nbs('nbs_macro', { indicator: 'cpi', start_month: '2026-10' }), /indicator must be one of/)
  await assert.rejects(async () => nbs('nbs_macro', { indicator: 'industrial', start_month: '2026-13' }), /YYYY-MM/)
  await assert.rejects(async () => nbs('nbs_macro', { indicator: 'industrial', start_month: '2026-11', end_month: '2026-10' }), /must not be later/)
})

test('cny_central_parity：按 360 天切片、翻页并解析 date/pair/rate 长表', async () => {
  const requests = []
  const handler = (url) => {
    const parsed = new URL(url)
    requests.push(parsed)
    const start = parsed.searchParams.get('startDate')
    const page = Number(parsed.searchParams.get('pageNum'))
    if (start === '2024-01-01') {
      return response({
        head: { rep_code: '200' },
        data: { pageTotal: '2', total: '3', searchlist: ['USD/CNY', 'EUR/CNY'] },
        records: page === 1
          ? [{ date: '2024-01-02', values: ['7.1000', '7.8000'] }, { date: '2024-01-03', values: ['7.1100', ''] }]
          : [{ date: '2024-01-04', values: ['7.1200', '7.8100'] }],
      })
    }
    return response({
      head: { rep_code: '200' },
      data: { pageTotal: '1', total: '1', searchlist: ['USD/CNY', 'EUR/CNY'] },
      records: [{ date: '2024-12-26', values: ['7.1300', '7.8200'] }],
    })
  }
  const params = nbs('cny_central_parity', { start_date: '2024-01-01', end_date: '2024-12-31', pairs: ['USD/CNY', 'eur/cny', 'USD/CNY'] })
  assert.deepEqual(params.pairs, ['USD/CNY', 'EUR/CNY'])
  assert.deepEqual(nbs('cny_central_parity', params), params, 'normalizeParams 必须幂等')
  const { data } = await withFetch(handler, () => execute('cny_central_parity', params))
  assertDeclared('cny_central_parity', data)
  assert.equal(requests.length, 3, '2024 年跨两个 360 天窗口，第一个窗口两页')
  assert.deepEqual(requests.map((entry) => entry.searchParams.get('startDate')), ['2024-01-01', '2024-01-01', '2024-12-26'])
  assert.deepEqual(data.map((row) => [row.pair, row.date, row.rate]), [
    ['EUR/CNY', '2024-01-02', 7.8],
    ['EUR/CNY', '2024-01-04', 7.81],
    ['EUR/CNY', '2024-12-26', 7.82],
    ['USD/CNY', '2024-01-02', 7.1],
    ['USD/CNY', '2024-01-03', 7.11],
    ['USD/CNY', '2024-01-04', 7.12],
    ['USD/CNY', '2024-12-26', 7.13],
  ])
})

test('cny_central_parity：列名/总数/日期异常响亮失败，空区间返回空数组，参数枚举校验', async () => {
  const run = (params, handler) => withFetch(handler, () => execute('cny_central_parity', nbs('cny_central_parity', params)))
  const ok = (extra = {}) => response({
    head: { rep_code: '200' },
    data: { pageTotal: '1', total: '1', searchlist: ['USD/CNY'], ...(extra.data ?? {}) },
    records: extra.records ?? [{ date: '2026-12-14', values: ['7.1234'] }],
  })
  await assert.rejects(() => run({ start_date: '2026-12-14', end_date: '2026-12-14', pairs: ['USD/CNY'] }, () => ok({ data: { searchlist: ['EUR/CNY'] } })), /do not match requested/)
  await assert.rejects(() => run({ start_date: '2026-12-14', end_date: '2026-12-14', pairs: ['USD/CNY'] }, () => ok({ data: { total: '2' } })), /expected 2 rows/)
  await assert.rejects(() => run({ start_date: '2026-12-14', end_date: '2026-12-14', pairs: ['USD/CNY'] }, () => ok({ records: [{ date: '2026-12-15', values: ['7.1'] }] })), /outside/)
  await assert.rejects(() => run({ start_date: '2026-12-14', end_date: '2026-12-14', pairs: ['USD/CNY'] }, () => ok({ data: { total: '2' }, records: [
    { date: '2026-12-14', values: ['7.1'] }, { date: '2026-12-14', values: ['7.1'] },
  ] })), /repeats/)
  const empty = await run({ start_date: '2026-12-12', end_date: '2026-12-13', pairs: ['USD/CNY'] }, () => response({
    head: { rep_code: '200' }, data: { pageTotal: '0', total: '0', searchlist: [] }, records: [],
  }))
  assert.deepEqual(empty.data, [])
  await assert.rejects(async () => nbs('cny_central_parity', { start_date: '2026-12-01', pairs: [] }), /non-empty/)
  await assert.rejects(async () => nbs('cny_central_parity', { start_date: '2026-12-01', pairs: ['CNY/USD'] }), /unsupported pair/)
  await assert.rejects(async () => nbs('cny_central_parity', { start_date: '2026-12-02', end_date: '2026-12-01' }), /must not be later/)
})
