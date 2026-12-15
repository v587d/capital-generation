import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createOfficialSources } from '../lib/sources/official-http.js'
import { fetchSzseFundScaleHistory } from '../lib/sources/official-etf-shares.js'
import { outputSchemaViolations } from './output-contract.mjs'

const session = { id: 'official-source-test', header: { cwd: '/workspace/project' } }
const signal = new AbortController().signal
const sources = createOfficialSources()
const sourceMap = () => new Map(sources.map((source) => [source.schema.capability, source]))
const source = (capability) => {
  const found = sourceMap().get(capability)
  assert.ok(found, `missing capability ${capability}`)
  return found
}

/** Minimal Response double: the produce code only reads ok / status / text(). */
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

const execute = (capability, params) => source(capability).execute({ capability, params, session }, signal)

// Host lossless-JSON rule (mirrors test/describe-dataset.test.mjs): JSON.stringify cannot stand in,
// because it drops undefined properties silently.
function assertLosslessJson(value, path = '$') {
  if (value === null) return
  const type = typeof value
  if (type === 'string' || type === 'boolean') return
  if (type === 'number') {
    assert.ok(Number.isFinite(value), `${path} 必须是有限数字（宿主拒绝 NaN/Infinity）`)
    assert.ok(!Object.is(value, -0), `${path} 不能是 -0`)
    return
  }
  assert.notEqual(type, 'undefined', `${path} 是 undefined —— 宿主会判 value is not lossless JSON`)
  assert.equal(type, 'object', `${path} 的类型 ${type} 不可 JSON 序列化`)
  if (Array.isArray(value)) {
    assert.equal(Object.getPrototypeOf(value), Array.prototype, `${path} 必须是普通数组`)
    for (let index = 0; index < value.length; index += 1) {
      assert.ok(Object.prototype.hasOwnProperty.call(value, index), `${path}[${index}] 是数组空洞`)
      assertLosslessJson(value[index], `${path}[${index}]`)
    }
    return
  }
  assert.equal(Object.getPrototypeOf(value), Object.prototype, `${path} 必须是 plain 对象`)
  for (const [key, entry] of Object.entries(value)) assertLosslessJson(entry, `${path}.${key}`)
}

function assertDeclaredOutput(capability, data) {
  const violations = outputSchemaViolations(source(capability).schema.output_schema, data)
  assert.deepEqual(violations, [], `${capability} 返回值违反自己声明的 output_schema`)
  assert.ok(source(capability).validateOutput(data), `${capability} validateOutput 拒绝了自己的返回值`)
  assertLosslessJson(data)
}

// ---- fixtures ----

const ssePage = (rows, total = rows.length) => ({ pageHelp: { total, data: rows, pageSize: 2000, pageCount: 1 }, result: rows })

const sseRow = (code, name, vol, extra = {}) => ({ STAT_DATE: '2026-11-20', ETF_TYPE: '单市', SEC_CODE: code, SEC_NAME: name, NUM: '1', TOT_VOL: vol, ...extra })

const szseTable = ({ subname = '2026-11-20', pagecount = 1, recordcount = 1, pageno = 1, error = null, rows }) => ([
  { metadata: { catalogid: '1000_lf', tabkey: 'tab1', subname, pagecount, recordcount, pageno, pagesize: 20 }, data: rows, error },
  { metadata: { tabkey: 'tab2', subname: '', pagecount: 0, recordcount: 0 }, data: [], error: null },
])

const szseRow = (code, name, scale, extra = {}) => ({
  sys_key: `<a href='http://fund.szse.cn/marketdata/trade/index.html?code=${code}' target='_blank'><u>${code}</u></a>`,
  jjjcurl: `<a href='http://fund.szse.cn/disclosurelist/index.html?stock=${code}&name=${name}' target='_blank'><u>${name}</u></a>`,
  jjlb: 'ETF',
  tzlb: '股票基金',
  ssrq: '2006-04-24',
  dqgm: `<a href='javascript:void(0);' a-param='x'>${scale}</a>`,
  glrmc: '测试基金管理有限公司',
  zxjjjz: `<a href='javascript:void(0);'>查看</a>`,
  ...extra,
})

const FRR_CSV = '\r\n2026-11-20,,,,,,1.37,1.4,1.42\r\n2025-11-20,,,,,,1.5,1.6,1.7\r\n'
const FDR_CSV = '\r\n2026-11-20,,,,,,1.26,1.37,1.34\r\n'

const cfetsHandler = ({ frr = FRR_CSV, fdr = FDR_CSV } = {}) => (url) => response(url.includes('frr-chrt') ? frr : fdr)

// fund_jjgm (single-fund scale history): the report answers one tab1 table; pages are 20 rows.
const scaleTable = ({ recordcount = 0, pagecount = 0, pageno = 1, rows = [], error = null } = {}) => ([
  { metadata: { catalogid: 'fund_jjgm', name: '基金规模', tabkey: 'tab1', pagesize: 20, pageno, pagecount, recordcount }, data: rows, error },
])
const scaleRow = (date, code, name, size) => ({ size_date: date, fund_code: code, security_short_name: name, current_size: size })
const isoDay = (offset) => new Date(Date.UTC(2026, 5, 1) + offset * 86_400_000).toISOString().slice(0, 10)
const scaleParams = { fund_code: '159919', start_date: '2026-11-20', end_date: '2026-11-30' }

// ---- schema descriptors ----

test('官方源 schema：capability 全注册，data_key / source_label / rowShape / 缓存齐备', () => {
  assert.deepEqual(sources.map((entry) => entry.schema.capability).sort(), ['chinamoney_repo_fixing', 'cny_central_parity', 'nbs_macro', 'sse_etf_shares', 'szse_etf_shares', 'szse_fund_scale_history'])
  for (const entry of sources) {
    const { schema } = entry
    assert.match(schema.name, /^get_[a-z0-9_]+$/)
    assert.equal(schema.data_key, `official.http.${schema.capability}`)
    assert.equal(schema.source, `http:official.${schema.capability}`)
    assert.equal(schema.source_label, 'official')
    assert.equal(schema.paginated, false)
    assert.deepEqual(schema.rowShape, { rootArray: true })
    assert.ok(Number.isSafeInteger(schema.cacheMaxAgeMs) && schema.cacheMaxAgeMs > 0, '缺 cacheMaxAgeMs')
    assert.ok(schema.summary.length > 0 && schema.summary.length <= 50, `summary 超 50 字：${schema.summary.length}`)
    assert.ok(schema.description.includes('⛔'), 'description 要写清约束与坑')
    assert.equal(schema.input_schema.type, 'object')
    const expectedRequired = schema.capability === 'szse_fund_scale_history'
      ? ['fund_code', 'start_date', 'end_date']
      : schema.capability === 'nbs_macro'
        ? ['indicator', 'start_month']
        : schema.capability === 'cny_central_parity'
          ? ['start_date']
          : []
    assert.deepEqual([...schema.input_schema.required].sort(), [...expectedRequired].sort(), `${schema.capability} 的必填参数与契约不符`)
    for (const name of schema.input_schema.required) assert.ok(Object.hasOwn(schema.input_schema.properties, name), `${schema.capability} 的必填参数 ${name} 未声明`)
    assert.equal(schema.input_schema.additionalProperties, false)
    assert.equal(schema.output_schema.type, 'array')
  }
})

test('szse_etf_shares：description 把「只有最新一天」限定在基金列表快照口径，并交叉引用新能力', () => {
  const description = source('szse_etf_shares').schema.description
  assert.match(description, /基金列表快照/, '「没有历史」必须限定为基金列表快照口径，不能写成深市没有历史')
  assert.match(description, /这不等于深市没有历史/)
  assert.ok(description.includes('get_szse_fund_scale_history'), '要交叉引用单只逐日历史能力')
  assert.ok(source('szse_fund_scale_history').schema.description.includes('get_szse_etf_shares'), '新能力同样要说明与快照能力的区别')
})

test('normalizeParams 幂等：第二遍原样返回，且键名仍是模型声明过的那个（§10.7）', () => {
  const samples = {
    sse_etf_shares: [{}, { trade_date: '2026-11-20' }],
    szse_etf_shares: [{}, { trade_date: '2026-11-20' }],
    szse_fund_scale_history: [
      { fund_code: '159919', start_date: '2026-06-01', end_date: '2026-11-30' },
      { fund_code: ' 159919 ', start_date: '2026-06-01', end_date: '2026-06-01' },
    ],
    chinamoney_repo_fixing: [{}, { start_date: '2026-11-01', end_date: '2026-11-20' }, { end_date: '2026-11-20' }],
  }
  for (const [capability, paramsList] of Object.entries(samples)) {
    for (const params of paramsList) {
      const once = source(capability).normalizeParams(params)
      const twice = source(capability).normalizeParams(once)
      assert.deepEqual(twice, once, `${capability} 归一化不幂等：${JSON.stringify(params)}`)
      for (const key of Object.keys(once)) assert.ok(Object.hasOwn(params, key), `${capability} 归一化改了键名：${key}`)
    }
  }
})

test('normalizeParams 拒绝非法日期：13 月、非补零、2 月 30 日、非字符串', () => {
  for (const bad of ['2026-13-01', '2026-1-3', '2026-02-30', '20261120', '', 20261120, null]) {
    assert.throws(() => source('sse_etf_shares').normalizeParams({ trade_date: bad }), /trade_date/, `sse 接受了 ${JSON.stringify(bad)}`)
    assert.throws(() => source('szse_etf_shares').normalizeParams({ trade_date: bad }), /trade_date/, `szse 接受了 ${JSON.stringify(bad)}`)
  }
  assert.throws(() => source('chinamoney_repo_fixing').normalizeParams({ start_date: '2026-13-01' }), /start_date/)
  assert.throws(() => source('chinamoney_repo_fixing').normalizeParams({ end_date: '2026-02-30' }), /end_date/)
})

test('normalizeParams 拒绝未声明参数，且 terms 由宽表列承担（不提供 term/kind 过滤）', () => {
  assert.throws(() => source('sse_etf_shares').normalizeParams({ term: 'fr007' }), /unsupported parameter: term/)
  assert.throws(() => source('szse_etf_shares').normalizeParams({ exchange: 'SH' }), /unsupported parameter: exchange/)
  assert.throws(() => source('chinamoney_repo_fixing').normalizeParams({ kind: 'FR' }), /unsupported parameter: kind/)
  assert.throws(() => source('szse_fund_scale_history').normalizeParams({ ...scaleParams, trade_date: '2026-11-20' }), /unsupported parameter: trade_date/)
  assert.throws(() => source('chinamoney_repo_fixing').normalizeParams({ start_date: '2026-11-20', end_date: '2026-11-01' }), /must not be later/)
})

test('szse_fund_scale_history：参数校验响亮失败（跨度 >183 天、日期格式、start>end、非 6 位代码）', () => {
  const normalize = (params) => source('szse_fund_scale_history').normalizeParams(params)
  const fullWindow = { fund_code: '159919', start_date: '2026-06-01', end_date: '2026-11-30' }
  assert.deepEqual(normalize(fullWindow), fullWindow, '实测有 124 行的整窗合法（起止相差 182 天）')
  assert.equal(normalize({ ...fullWindow, fund_code: ' 159919 ' }).fund_code, '159919', '代码两端空白要归一')
  assert.deepEqual(normalize({ ...fullWindow, start_date: '2026-05-31' }), { ...fullWindow, start_date: '2026-05-31' }, '起止相差 183 天（含）合法')
  assert.throws(() => normalize({ ...fullWindow, start_date: '2026-05-30' }), /spans 184 days.*limit is 183/)
  assert.throws(() => normalize({ ...fullWindow, start_date: '2026-05-15' }), /spans 199 days.*limit is 183/)
  for (const bad of ['2026-13-01', '2026-1-3', '2026-02-30', '20260601', '', null, 20260601]) {
    assert.throws(() => normalize({ ...fullWindow, start_date: bad }), /start_date/, `接受了 start_date=${JSON.stringify(bad)}`)
    assert.throws(() => normalize({ ...fullWindow, end_date: bad }), /end_date/, `接受了 end_date=${JSON.stringify(bad)}`)
  }
  assert.throws(() => normalize({ ...fullWindow, start_date: '2026-11-01', end_date: '2026-10-01' }), /must not be later/)
  for (const bad of ['15991', '1599194', 'abc123', '510300A', '', 159919, null]) {
    assert.throws(() => normalize({ ...fullWindow, fund_code: bad }), /fund_code/, `接受了 fund_code=${JSON.stringify(bad)}`)
  }
  assert.throws(() => normalize({ start_date: '2026-06-01', end_date: '2026-11-30' }), /fund_code/)
  assert.throws(() => normalize({ fund_code: '159919', end_date: '2026-11-30' }), /start_date/)
  assert.throws(() => normalize({ fund_code: '159919', start_date: '2026-06-01' }), /end_date/)
})

test('szse_fund_scale_history：参数层就拒的窗口不发请求', async () => {
  let calls = 0
  await withFetch(
    () => { calls += 1; throw new Error('参数层就该拒，不该发请求') },
    () => assert.rejects(
      () => execute('szse_fund_scale_history', { fund_code: '159919', start_date: '2026-05-15', end_date: '2026-11-30' }),
      /spans 199 days.*limit is 183/,
    ),
  )
  assert.equal(calls, 0)
})

// ---- sse_etf_shares ----

test('sse_etf_shares：行键名显式映射，上游 SEC_CODE/SEC_NAME/TOT_VOL/NUM 不透传（§10.6）', async () => {
  const data = await withFetch(
    () => response(ssePage([sseRow('510300', '沪深300ETF', '5518488.77', { ETF_TYPE: '跨市' })])),
    () => execute('sse_etf_shares', { trade_date: '2026-11-20' }),
  ).then((result) => result.data)
  assert.deepEqual(Object.keys(data[0]).sort(), ['etf_type', 'fund_code', 'fund_name', 'shares', 'trade_date'])
  assert.equal(data[0].trade_date, '2026-11-20')
  assert.equal(data[0].fund_code, '510300')
  assert.equal(data[0].fund_name, '沪深300ETF')
  assert.equal(data[0].etf_type, '跨市')
  for (const upstream of ['SEC_CODE', 'SEC_NAME', 'TOT_VOL', 'NUM', 'STAT_DATE', 'ETF_TYPE']) {
    assert.ok(!Object.hasOwn(data[0], upstream), `上游键名 ${upstream} 漏进了行`)
  }
  assertDeclaredOutput('sse_etf_shares', data)
})

test('sse_etf_shares：shares 由万份换算成份，字符串换算不吃浮点误差（5518488.77 → 55,184,887,700）', async () => {
  const data = await withFetch(
    () => response(ssePage([sseRow('510300', '沪深300ETF', '5518488.77'), sseRow('510010', '治理ETF', '12752.44'), sseRow('588000', '科创50', '10362866.82')])),
    () => execute('sse_etf_shares', {}),
  ).then((result) => result.data)
  assert.deepEqual(data.map((row) => row.shares), [55184887700, 127524400, 103628668200])
  for (const row of data) assert.ok(Number.isSafeInteger(row.shares), 'shares 必须是整数份')
  // 浮点乘法会把 5518488.77 判成 55184887699.99999，这条断言钉住「不许改回 * 1e4」
  assert.notEqual(5518488.77 * 1e4, data[0].shares)
})

test('sse_etf_shares：trade_date 省略时取上游标签日，不是本机今天（⛔ 不写死当日）', async () => {
  let requested = ''
  const data = await withFetch(
    (url) => { requested = url; return response(ssePage([sseRow('510300', '沪深300ETF', '100')])) },
    () => execute('sse_etf_shares', {}),
  ).then((result) => result.data)
  assert.equal(data[0].trade_date, '2026-11-20', 'trade_date 必须来自上游 STAT_DATE')
  assert.ok(!requested.includes('STAT_DATE'), `latest 模式不应传 STAT_DATE：${requested}`)
  assert.ok(requested.includes('isPagination=true'), '缺 isPagination=true 上游会回 total=0')
})

test('sse_etf_shares：非交易日/未来日回成功空数组，不伪装成失败也不是 0 行数', async () => {
  for (const day of ['2026-11-21', '2026-12-01', '2011-12-01']) {
    const data = await withFetch(() => response(ssePage([], 0)), () => execute('sse_etf_shares', { trade_date: day }))
    assert.deepEqual(data.data, [], `${day} 应回空数组`)
    assert.ok(source('sse_etf_shares').validateOutput(data.data), '空数组是合法结果')
    assertDeclaredOutput('sse_etf_shares', data.data)
  }
})

test('sse_etf_shares：latest 模式回 0 行是响亮失败（无日期查询本应解析到已发布日）', async () => {
  await withFetch(
    () => response(ssePage([], 0)),
    () => assert.rejects(() => execute('sse_etf_shares', {}), /latest-snapshot query returned 0 rows/),
  )
})

test('sse_etf_shares：行数 != pageHelp.total 时失败，不返回不完整快照', async () => {
  await withFetch(
    () => response(ssePage([sseRow('510300', '沪深300ETF', '100')], 927)),
    () => assert.rejects(() => execute('sse_etf_shares', { trade_date: '2026-11-20' }), /pageHelp\.total=927/),
  )
})

test('sse_etf_shares：同日代码重复失败，不把重复当完整快照', async () => {
  await withFetch(
    () => response(ssePage([sseRow('510300', 'A', '100'), sseRow('510300', 'A', '200')])),
    () => assert.rejects(() => execute('sse_etf_shares', { trade_date: '2026-11-20' }), /repeats 510300/),
  )
})

test('sse_etf_shares：返回日期与请求日期不一致失败（防上游改版换日）', async () => {
  await withFetch(
    () => response(ssePage([sseRow('510300', 'A', '100', { STAT_DATE: '2026-11-19' })])),
    () => assert.rejects(() => execute('sse_etf_shares', { trade_date: '2026-11-20' }), /returned 2026-11-19 for requested 2026-11-20/),
  )
})

test('sse_etf_shares：响应丢 pageHelp 或 TOT_VOL 非数字时失败', async () => {
  await withFetch(
    () => response({ result: null }),
    () => assert.rejects(() => execute('sse_etf_shares', {}), /lost pageHelp/),
  )
  await withFetch(
    () => response(ssePage([sseRow('510300', 'A', '—')])),
    () => assert.rejects(() => execute('sse_etf_shares', { trade_date: '2026-11-20' }), /not a non-negative 万份 value/),
  )
})

// ---- szse_etf_shares ----

test('szse_etf_shares：内嵌 HTML 三列解析 + 千分位份额换算（2,156,781.66 万份 → 21,567,816,600 份）', async () => {
  const data = await withFetch(
    () => response(szseTable({ recordcount: 1, rows: [szseRow('159919', '沪深300ETF嘉实', '2,156,781.66')] })),
    () => execute('szse_etf_shares', {}),
  ).then((result) => result.data)
  assert.equal(data.length, 1)
  assert.deepEqual(Object.keys(data[0]).sort(), ['fund_category', 'fund_code', 'fund_name', 'listing_date', 'manager', 'shares', 'trade_date'])
  assert.equal(data[0].trade_date, '2026-11-20', 'trade_date 取 metadata.subname')
  assert.equal(data[0].fund_code, '159919')
  assert.equal(data[0].fund_name, '沪深300ETF嘉实')
  assert.equal(data[0].shares, 21567816600)
  assert.equal(data[0].listing_date, '2006-04-24')
  assert.ok(!Object.hasOwn(data[0], 'sys_key'), 'HTML 原列不许透传')
  assertDeclaredOutput('szse_etf_shares', data)
})

test('szse_etf_shares：trade_date 与快照日期不一致时响亮失败（⛔ 深市无历史）', async () => {
  await withFetch(
    () => response(szseTable({ rows: [szseRow('159919', 'A', '1,000.00')] })),
    () => assert.rejects(() => execute('szse_etf_shares', { trade_date: '2023-01-03' }), /only the latest fund-list snapshot \(2026-11-20\), not 2023-01-03/),
  )
  const same = await withFetch(
    () => response(szseTable({ rows: [szseRow('159919', 'A', '1,000.00')] })),
    () => execute('szse_etf_shares', { trade_date: '2026-11-20' }),
  )
  assert.equal(same.data.length, 1)
})

test('szse_etf_shares：翻页取满并核对 recordcount（上游每页固定 20 条）', async () => {
  const pageOne = Array.from({ length: 2 }, (_, index) => szseRow(String(159001 + index), `F${index}`, '1,000.00'))
  const pageTwo = [szseRow('159003', 'F2', '2,000.00')]
  const requestedPages = []
  const data = await withFetch(
    (url) => {
      const pageNo = Number(new URL(url).searchParams.get('PAGENO'))
      requestedPages.push(pageNo)
      return response(szseTable({ pagecount: 2, recordcount: 3, pageno: pageNo, rows: pageNo === 1 ? pageOne : pageTwo }))
    },
    () => execute('szse_etf_shares', {}),
  ).then((result) => result.data)
  assert.deepEqual(requestedPages, [1, 2])
  assert.equal(data.length, 3)
  assert.deepEqual(data.map((row) => row.shares), [10000000, 10000000, 20000000])
})

test('szse_etf_shares：翻页途中快照日期/总数变化、页为空、行数不符都失败', async () => {
  await withFetch(
    (url) => {
      const pageNo = Number(new URL(url).searchParams.get('PAGENO'))
      const subname = pageNo === 1 ? '2026-11-20' : '2026-11-19'
      return response(szseTable({ subname, pagecount: 2, recordcount: 2, pageno: pageNo, rows: [szseRow(pageNo === 1 ? '159001' : '159002', 'A', '1,000.00')] }))
    },
    () => assert.rejects(() => execute('szse_etf_shares', {}), /snapshot changed while paging/),
  )
  await withFetch(
    (url) => {
      const pageNo = Number(new URL(url).searchParams.get('PAGENO'))
      return response(szseTable({ pagecount: 2, recordcount: 2, pageno: pageNo, rows: pageNo === 1 ? [szseRow('159001', 'A', '1,000.00')] : [] }))
    },
    () => assert.rejects(() => execute('szse_etf_shares', {}), /page 2\/2 is empty/),
  )
  await withFetch(
    () => response(szseTable({ pagecount: 1, recordcount: 5, rows: [szseRow('159001', 'A', '1,000.00')] })),
    () => assert.rejects(() => execute('szse_etf_shares', {}), /1 rows but recordcount=5/),
  )
})

test('szse_etf_shares：ETF 过滤失效（jjlb 变 LOF）与表格级 error 都失败，不静默混入别的基金', async () => {
  await withFetch(
    () => response(szseTable({ rows: [szseRow('159001', 'A', '1,000.00', { jjlb: 'LOF' })] })),
    () => assert.rejects(() => execute('szse_etf_shares', {}), /jjlb="LOF".*ETF filter is no longer applied/),
  )
  // 实测形态：未知 CATALOGID 回一张 metadata.tabkey=null 的表，error 在表格上而不是 metadata 里
  await withFetch(
    () => response([{ metadata: { catalogid: null, tabkey: null, subname: null, pagesize: null, pageno: 0, pagecount: 0, recordcount: 0 }, data: [], error: 'noalert@显示报表数据失败' }]),
    () => assert.rejects(() => execute('szse_etf_shares', {}), /reported "noalert@显示报表数据失败"/),
  )
})

test('szse_etf_shares：HTML 形状改变时失败，不静默丢行；validateOutput 拒绝空数组', async () => {
  await withFetch(
    () => response(szseTable({ rows: [szseRow('159001', 'A', '1,000.00', { dqgm: '1,000.00' })] })),
    () => assert.rejects(() => execute('szse_etf_shares', {}), /dqgm HTML shape changed/),
  )
  assert.equal(source('szse_etf_shares').validateOutput([]), false, '深市快照永远非空，空数组应被护栏拒绝')
})

// ---- szse_fund_scale_history ----

test('szse_fund_scale_history：翻满 ceil(recordcount/20) 页、核对条数，输出按日期升序（上游降序）', async () => {
  const dates = Array.from({ length: 45 }, (_, index) => isoDay(44 - index))
  const pages = [dates.slice(0, 20), dates.slice(20, 40), dates.slice(40)]
  const requestedPages = []
  const requestedUrls = []
  const data = await withFetch(
    (url) => {
      const parsed = new URL(url)
      const pageNo = Number(parsed.searchParams.get('PAGENO'))
      requestedPages.push(pageNo)
      requestedUrls.push(parsed)
      return response(scaleTable({ recordcount: 45, pagecount: 3, pageno: pageNo, rows: pages[pageNo - 1].map((date) => scaleRow(date, '159919', '沪深300ETF嘉实', '2,139,051.66')) }))
    },
    () => execute('szse_fund_scale_history', { fund_code: '159919', start_date: '2026-06-01', end_date: '2026-07-15' }),
  ).then((result) => result.data)
  assert.deepEqual(requestedPages, [1, 2, 3], '必须按 ceil(recordcount/20) 翻满')
  assert.equal(requestedUrls[0].searchParams.get('CATALOGID'), 'fund_jjgm')
  assert.equal(requestedUrls[0].searchParams.get('TABKEY'), 'tab1')
  assert.equal(requestedUrls[0].searchParams.get('txtDm'), '159919')
  assert.equal(requestedUrls[0].searchParams.get('txtStart'), '2026-06-01')
  assert.equal(requestedUrls[0].searchParams.get('txtEnd'), '2026-07-15')
  assert.equal(data.length, 45)
  assert.deepEqual(data.map((row) => row.trade_date), [...dates].reverse(), '输出必须按日期升序（上游按日期降序返回）')
  assert.deepEqual([...new Set(data.map((row) => row.fund_code))], ['159919'])
  assert.deepEqual([...new Set(data.map((row) => row.fund_name))], ['沪深300ETF嘉实'])
  assertDeclaredOutput('szse_fund_scale_history', data)
})

test('szse_fund_scale_history：万份带千分位换算成份，字符串换算不吃浮点误差（2,139,051.66 → 21,390,516,600）', async () => {
  const data = await withFetch(
    () => response(scaleTable({ recordcount: 2, pagecount: 1, rows: [scaleRow('2026-11-27', '159919', '沪深300ETF嘉实', '5,518,488.77'), scaleRow('2026-11-30', '159919', '沪深300ETF嘉实', '2,139,051.66')] })),
    () => execute('szse_fund_scale_history', scaleParams),
  ).then((result) => result.data)
  assert.equal(data.length, 2)
  assert.deepEqual(Object.keys(data[0]).sort(), ['fund_code', 'fund_name', 'shares', 'trade_date'])
  assert.deepEqual(data.map((row) => row.trade_date), ['2026-11-27', '2026-11-30'])
  assert.deepEqual(data.map((row) => row.shares), [55184887700, 21390516600])
  for (const row of data) assert.ok(Number.isSafeInteger(row.shares), 'shares 必须是整数份')
  assert.equal(data[1].shares, 21390516600, '实测对账值：159919 2026-11-30')
  assert.notEqual(5518488.77 * 1e4, data[0].shares, '⛔ 不许改回浮点乘法（5,518,488.77×1e4 = 55,184,887,699.99999）')
  assertDeclaredOutput('szse_fund_scale_history', data)
})

test('szse_fund_scale_history：非交易区间 / 非深市代码回成功空数组（合法空，不报错、不重试）', async () => {
  for (const params of [scaleParams, { ...scaleParams, fund_code: '510300' }, { ...scaleParams, fund_code: '000000' }]) {
    let calls = 0
    const result = await withFetch(
      () => { calls += 1; return response(scaleTable({ recordcount: 0, pagecount: 0, rows: [] })) },
      () => execute('szse_fund_scale_history', params),
    )
    assert.deepEqual(result.data, [], `${params.fund_code} 应回成功空数组`)
    assert.equal(calls, 1, '合法空也要只问一次，不重试')
    assert.ok(source('szse_fund_scale_history').validateOutput([]), '合法空是空数组')
    assertDeclaredOutput('szse_fund_scale_history', result.data)
  }
})

test('szse_fund_scale_history：条数不符 / 空页 / 代码不一致 / 日期重复 / 表格错误都响亮失败', async () => {
  await withFetch(
    () => response(scaleTable({ recordcount: 3, pagecount: 1, rows: [scaleRow('2026-11-30', '159919', 'A', '1,000.00')] })),
    () => assert.rejects(() => execute('szse_fund_scale_history', scaleParams), /returned 1 rows but recordcount=3/),
  )
  await withFetch(
    (url) => {
      const pageNo = Number(new URL(url).searchParams.get('PAGENO'))
      const rows = pageNo === 1 ? Array.from({ length: 20 }, (_, index) => scaleRow(isoDay(20 - index), '159919', 'A', '1,000.00')) : []
      return response(scaleTable({ recordcount: 21, pagecount: 2, pageno: pageNo, rows }))
    },
    () => assert.rejects(() => execute('szse_fund_scale_history', scaleParams), /page 2\/2 is empty/),
  )
  await withFetch(
    () => response(scaleTable({ recordcount: 1, pagecount: 1, rows: [scaleRow('2026-11-30', '159920', 'A', '1,000.00')] })),
    () => assert.rejects(() => execute('szse_fund_scale_history', scaleParams), /returned 159920 for requested 159919/),
  )
  await withFetch(
    () => response(scaleTable({ recordcount: 2, pagecount: 1, rows: [scaleRow('2026-11-30', '159919', 'A', '1,000.00'), scaleRow('2026-11-30', '159919', 'A', '2,000.00')] })),
    () => assert.rejects(() => execute('szse_fund_scale_history', scaleParams), /repeats 2026-11-30/),
  )
  // 实测形态：超半年时上游回一张 recordcount=0 的表 + 表格级 error，不是空页
  await withFetch(
    () => response([{ metadata: { catalogid: 'fund_jjgm', tabkey: 'tab1', pagesize: 20, pageno: 1, pagecount: 0, recordcount: 0 }, data: [], error: '日期不合法，起止时间段超过半年。' }]),
    () => assert.rejects(() => execute('szse_fund_scale_history', scaleParams), /reported "日期不合法，起止时间段超过半年。"/),
  )
  await withFetch(
    () => response(scaleTable({ recordcount: 0, pagecount: 0, rows: [scaleRow('2026-11-30', '159919', 'A', '1,000.00')] })),
    () => assert.rejects(() => execute('szse_fund_scale_history', scaleParams), /recordcount=0 but page 1 has 1 rows/),
  )
})

test('official-etf-shares 叶子：只依赖 ../net/throttle.js，直接调用也守住窗口（host 绕过 DataSource 归一化）', async () => {
  const built = readFileSync(new URL('../lib/sources/official-etf-shares.js', import.meta.url), 'utf8')
  assert.deepEqual([...built.matchAll(/^import [^\n]*? from '([^']+)'/gm)].map((match) => match[1]), ['../net/throttle.js'],
    '叶子模块只能依赖零依赖的 ../net/throttle.js，否则宿主包会被拖进插件树')
  await withFetch(
    () => { throw new Error('参数层就该拒，不该发请求') },
    async () => {
      await assert.rejects(() => fetchSzseFundScaleHistory({ code: '159919', start: '2026-05-15', end: '2026-11-30' }, signal), /spans 199 days.*limit is 183/)
      await assert.rejects(() => fetchSzseFundScaleHistory({ code: '159919', start: '2026-11-01', end: '2026-10-01' }, signal), /reversed/)
      await assert.rejects(() => fetchSzseFundScaleHistory({ code: 'ABC', start: '2026-11-01', end: '2026-11-02' }, signal), /six-digit/)
    },
  )
  const history = await withFetch(
    () => response(scaleTable({ recordcount: 2, pagecount: 1, rows: [scaleRow('2026-11-30', '159919', '沪深300ETF嘉实', '2,139,051.66'), scaleRow('2026-11-27', '159919', '沪深300ETF嘉实', '2,156,961.66')] })),
    () => fetchSzseFundScaleHistory({ code: '159919', start: '2026-11-20', end: '2026-11-30' }, signal),
  )
  assert.deepEqual(history, {
    code: '159919',
    name: '沪深300ETF嘉实',
    rows: [{ trade_date: '2026-11-27', shares: 21569616600 }, { trade_date: '2026-11-30', shares: 21390516600 }],
  }, '宿主直接 import 的返回值形状就是 { code, name, rows }，且已按日期升序')
})

// ---- chinamoney_repo_fixing ----

test('chinamoney_repo_fixing：宽表列序固定，date 升序，FDR 早于起点为 null 不是 0', async () => {
  const data = await withFetch(cfetsHandler(), () => execute('chinamoney_repo_fixing', {})).then((result) => result.data)
  assert.deepEqual(data.map((row) => row.date), ['2025-11-20', '2026-11-20'], '输出按日期升序（上游 CSV 是降序）')
  const older = data[0]
  assert.deepEqual(older, { date: '2025-11-20', fr001: 1.5, fr007: 1.6, fr014: 1.7, fdr001: null, fdr007: null, fdr014: null })
  const newest = data[1]
  assert.deepEqual(newest, { date: '2026-11-20', fr001: 1.37, fr007: 1.4, fr014: 1.42, fdr001: 1.26, fdr007: 1.37, fdr014: 1.34 })
  assert.equal(older.fdr001, null, '⛔ FDR 缺失是 null，不是 0')
  assertDeclaredOutput('chinamoney_repo_fixing', data)
})

test('chinamoney_repo_fixing：百分数原值不换算（1.37 就是 1.37%），start_date/end_date 是本地裁剪', async () => {
  const data = await withFetch(cfetsHandler(), () => execute('chinamoney_repo_fixing', { start_date: '2026-11-20', end_date: '2026-11-20' })).then((result) => result.data)
  assert.equal(data.length, 1)
  assert.equal(data[0].fr007, 1.4)
  assert.notEqual(data[0].fr007, 0.014, '⛔ 比例值口径在这里是错的')
})

test('chinamoney_repo_fixing：区间内没有交易日回成功空数组（合法空，不是失败）', async () => {
  const data = await withFetch(cfetsHandler(), () => execute('chinamoney_repo_fixing', { start_date: '2026-11-21', end_date: '2026-11-22' }))
  assert.deepEqual(data.data, [])
  assert.ok(source('chinamoney_repo_fixing').validateOutput([]), '空数组是合法结果')
})

test('chinamoney_repo_fixing：CSV 列数/中间列变化、空利率、重复日期、空文件都失败', async () => {
  await withFetch(
    cfetsHandler({ frr: '\r\n2026-11-20,,,,,,,1.4,1.42,1.5\r\n' }),
    () => assert.rejects(() => execute('chinamoney_repo_fixing', {}), /layout changed/),
  )
  await withFetch(
    cfetsHandler({ frr: '\r\n2026-11-20,,,,,x,1.4,1.5,1.6\r\n' }),
    () => assert.rejects(() => execute('chinamoney_repo_fixing', {}), /layout changed/),
  )
  await withFetch(
    cfetsHandler({ frr: '\r\n2026-11-20,,,,,,,1.4,1.42\r\n' }),
    () => assert.rejects(() => execute('chinamoney_repo_fixing', {}), /FR001 2026-11-20 is not a numeric percent value/),
  )
  await withFetch(
    cfetsHandler({ frr: '\r\n2026-11-20,,,,,,1.4,1.5,1.6\r\n2026-11-20,,,,,,1.4,1.5,1.6\r\n' }),
    () => assert.rejects(() => execute('chinamoney_repo_fixing', {}), /repeats 2026-11-20/),
  )
  await withFetch(
    cfetsHandler({ frr: '\r\n' }),
    () => assert.rejects(() => execute('chinamoney_repo_fixing', {}), /FR CSV returned no rows/),
  )
})

test('chinamoney_repo_fixing：上游 HTTP 失败响亮失败，不当空结果', async () => {
  await withFetch(
    () => response('not found', 404),
    () => assert.rejects(() => execute('chinamoney_repo_fixing', {}), /HTTP 404/),
  )
})
