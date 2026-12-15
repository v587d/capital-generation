import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createEastmoneySources } from '../lib/sources/eastmoney-http.js'
import { outputSchemaViolations } from './output-contract.mjs'

const signal = new AbortController().signal
const session = { id: 'eastmoney-suspension', header: { cwd: '/workspace/proj' } }
const source = createEastmoneySources().find((entry) => entry.schema.capability === 'eastmoney_suspension_list')

function response(payload, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => payload }
}

async function run(params, pages) {
  const originalFetch = globalThis.fetch
  const requests = []
  globalThis.fetch = async (url) => {
    const parsed = new URL(String(url))
    requests.push(parsed)
    const number = Number(parsed.searchParams.get('pageNumber'))
    return response(typeof pages === 'function' ? pages(number, parsed) : pages)
  }
  try {
    const normalized = source.normalizeParams(params)
    assert.deepEqual(source.normalizeParams(normalized), normalized, 'normalizeParams 必须幂等')
    const output = await source.execute({ capability: source.schema.capability, params: normalized, session }, signal)
    assert.deepEqual(outputSchemaViolations(source.schema.output_schema, output.data), [])
    assert.equal(source.validateOutput(output.data), true)
    return { data: output.data, requests }
  } finally {
    globalThis.fetch = originalFetch
  }
}

const dc = (rows, extra = {}) => ({ success: true, code: 0, result: { pages: 1, count: rows.length, data: rows, ...extra } })
const row = (code, begin, endTime, extra = {}) => ({
  SECUCODE: `${code}.SH`, SECURITY_CODE: code, SECURITY_NAME_ABBR: `ST${code}`,
  SUSPEND_START_DATE: `${begin} 00:00:00`, SUSPEND_START_TIME: `${begin} 09:30:00`,
  SUSPEND_END_TIME: endTime, SUSPEND_EXPIRE: '1天', SUSPEND_REASON: '筹划重大资产重组',
  PREDICT_RESUME_DATE: '2026-12-20 00:00:00', TRADE_MARKET: '上交所', MARKET: '全部', DATETIME: '2026-12-14',
  ...extra,
})

test('eastmoney_suspension_list 解析并筛掉未来才开始和已经结束的停牌', async () => {
  const active = row('600001', '2026-12-01', null)
  const future = row('600002', '2026-12-20', null)
  const ended = row('600003', '2026-11-01', '2026-12-10 15:00:00')
  const { data, requests } = await run({ date: '2026-12-14' }, dc([active, future, ended]))
  assert.equal(data.date, '2026-12-14')
  assert.equal(data.total, 1)
  assert.equal(data.item.length, 1)
  assert.equal(data.item[0].thscode, '600001.SH')
  assert.equal(data.item[0].name, 'ST600001')
  assert.equal(data.item[0].suspend_start_date, '2026-12-01')
  assert.equal(data.item[0].suspend_from, '2026-12-01 09:30:00')
  assert.equal(data.item[0].reason, '筹划重大资产重组')
  assert.equal(data.item[0].expected_resume, '2026-12-20')
  assert.equal(data.item[0].trade_market, '上交所')
  assert.match(requests[0].searchParams.get('filter') ?? '', /\(MARKET="全部"\)\(DATETIME='2026-12-14'\)/)
  assert.equal(requests[0].searchParams.get('reportName'), 'RPT_CUSTOM_SUSPEND_DATA_INTERFACE')
})

test('eastmoney_suspension_list 内部翻满并核对总数、重复与结构异常', async () => {
  const first = row('600001', '2026-12-01', null)
  const second = row('600002', '2026-12-02', null)
  const paged = (number) => ({ success: true, code: 0, result: { pages: 2, count: 2, data: number === 1 ? [first] : [second] } })
  const { data, requests } = await run({ date: '2026-12-14' }, paged)
  assert.equal(requests.length, 2)
  assert.deepEqual(data.item.map((entry) => entry.ticker), ['600001', '600002'])

  await assert.rejects(
    () => run({ date: '2026-12-14' }, (number) => ({ success: true, code: 0, result: { pages: 2, count: 2, data: number === 1 ? [first] : [first] } })),
    /repeats/,
  )
  await assert.rejects(
    () => run({ date: '2026-12-14' }, (number) => ({ success: true, code: 0, result: { pages: 2, count: 2, data: number === 1 ? [first] : [] } })),
    /empty page/,
  )
  await assert.rejects(
    () => run({ date: '2026-12-14' }, (number) => ({ success: true, code: 0, result: { pages: 2, count: number === 1 ? 2 : 3, data: number === 1 ? [first] : [second] } })),
    /totals changed/,
  )
  await assert.rejects(
    () => run({ date: '2026-12-14' }, dc([row('600001', '2026-12-01', null, { SUSPEND_START_DATE: null })])),
    /no usable SUSPEND_START_DATE/,
  )
  await assert.rejects(() => run({ date: '2026-02-30' }, dc([])), /valid YYYY-MM-DD/)
})

test('eastmoney_suspension_list 空结果合法、默认取北京时间今天', async () => {
  const { data, requests } = await run({}, { success: false, code: 9201, message: '返回数据为空' })
  assert.equal(data.total, 0)
  assert.deepEqual(data.item, [])
  assert.match(data.date, /^\d{4}-\d{2}-\d{2}$/)
  assert.ok((requests[0].searchParams.get('filter') ?? '').includes(`DATETIME='${data.date}'`))
})
