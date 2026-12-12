import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import test from 'node:test'

import { ROUTE_PATH, createRouteHandler, sanitize } from '../national-team/route.js'

/** Minimal Node request/response pair; the handler only needs async iteration and `end`. */
async function invoke(handler, { method = 'GET', url = `${ROUTE_PATH}/overview`, body } = {}) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
  req.method = method
  req.url = url
  req.headers = {}
  const response = await new Promise((resolve, reject) => {
    const res = {
      statusCode: 200,
      headers: {},
      body: '',
      setHeader(name, value) {
        this.headers[name] = value
      },
      end(payload) {
        this.body = payload
        resolve(this)
      },
    }
    handler(req, res).catch(reject)
  })
  const text = String(response.body ?? '')
  return { status: response.statusCode, headers: response.headers, text, json: text.startsWith('{') ? JSON.parse(text) : null }
}

function fakeService(overrides = {}) {
  const calls = []
  return {
    calls,
    async overview(range) {
      calls.push(['overview', range])
      if (overrides.overview) return overrides.overview(range)
      return { asOf: '2026-11-30', coverage: { n: 20, total: 20, missing: [] }, series: { dates: [], net: [], cum: [] }, meta: { asOf: '2026-11-30', priceBasis: 'close' } }
    },
    async series(code, range) {
      calls.push(['series', code, range])
      return { ok: true, data: { code, range: { param: range } } }
    },
    async status() {
      calls.push(['status'])
      return { state: 'ready', lastSyncAt: 1, progress: { done: 1, total: 1 } }
    },
  }
}

test('认证围栏：401 在任何路径解析和 body 读取之前返回', async () => {
  const service = fakeService()
  const handler = createRouteHandler(service, { sync() {} }, { authorize: () => 401 })
  const response = await invoke(handler, { method: 'POST', url: `${ROUTE_PATH}/sync`, body: { secret: true } })
  assert.equal(response.status, 401)
  assert.equal(response.headers['cache-control'], 'no-store')
  assert.equal(service.calls.length, 0, '未认证请求不得触达服务层')
})

test('认证围栏：authorize 抛错按 401 失败关闭；放行后正常分发', async () => {
  const service = fakeService()
  const failing = createRouteHandler(service, { sync() {} }, { authorize: () => { throw new Error('boom') } })
  assert.equal((await invoke(failing)).status, 401)

  const open = createRouteHandler(service, { sync() {} }, { authorize: () => undefined })
  const response = await invoke(open, { url: `${ROUTE_PATH}/overview?range=6m` })
  assert.equal(response.status, 200)
  assert.equal(response.json.ok, true)
  assert.deepEqual(service.calls[0], ['overview', '6m'])
})

test('信封：meta 提到顶层、data 里不再重复；不允许 undefined / NaN 出网', async () => {
  const service = fakeService({
    overview: () => ({
      asOf: '2026-11-30',
      gapValue: undefined,
      broken: Number.NaN,
      nested: { missing: undefined, value: 1 },
      list: [undefined, Number.POSITIVE_INFINITY],
      meta: { asOf: '2026-11-30' },
    }),
  })
  const handler = createRouteHandler(service, { sync() {} })
  const response = await invoke(handler)
  assert.equal(response.status, 200)
  assert.deepEqual(response.json.meta, { asOf: '2026-11-30' })
  assert.equal(response.json.data.asOf, '2026-11-30')
  assert.equal(Object.hasOwn(response.json.data, 'meta'), false)
  assert.equal(response.json.data.gapValue, null, 'undefined 会丢字段，改成 null 让页面能区分')
  assert.equal(response.json.data.broken, null)
  assert.equal(response.json.data.nested.missing, null)
  assert.deepEqual(response.json.data.list, [null, null])
})

test('参数：code 非 6 位数字直接 400，未知路径 404，未知区间回落到默认值', async () => {
  const service = fakeService()
  const handler = createRouteHandler(service, { sync() {} })
  const bad = await invoke(handler, { url: `${ROUTE_PATH}/series?code=abc` })
  assert.equal(bad.status, 400)
  assert.equal(bad.json.code, 'invalid_query')
  assert.equal(service.calls.some((call) => call[0] === 'series'), false)

  const unknown = await invoke(handler, { url: `${ROUTE_PATH}/nope` })
  assert.equal(unknown.status, 404)
  assert.equal(unknown.json.code, 'not_found')

  const fallback = await invoke(handler, { url: `${ROUTE_PATH}/overview?range=9y` })
  assert.equal(fallback.status, 200)
  assert.deepEqual(service.calls.find((call) => call[0] === 'overview'), ['overview', '9y'])
})

test('单只：池外代码映射 404；服务层异常映射 500 且不含堆栈', async () => {
  const service = fakeService()
  service.series = async () => ({ ok: false, code: 'not_found', message: '不在观察池内' })
  const handler = createRouteHandler(service, { sync() {} })
  const missing = await invoke(handler, { url: `${ROUTE_PATH}/series?code=999999` })
  assert.equal(missing.status, 404)
  assert.equal(missing.json.code, 'not_found')

  const broken = fakeService()
  broken.overview = async () => ({ asOf: '2026-11-30', meta: {} })
  const erroring = createRouteHandler({ ...broken, overview: async () => { throw new Error('存储未挂载') } }, { sync() {} })
  const response = await invoke(erroring)
  assert.equal(response.status, 500)
  assert.equal(response.json.ok, false)
  assert.equal(response.json.message, '存储未挂载')
  assert.equal(Object.hasOwn(response.json, 'stack'), false)
})

test('同步：POST /sync 走 ensureFresh(0) 强制增量，GET 读取会顺手触发同步但不阻塞响应', async () => {
  const service = fakeService()
  let ensureCalls = 0
  const sync = { sync() {}, async ensureFresh(maxAge) { ensureCalls += 1; assert.equal(maxAge, 0); return { running: true, skipped: false } } }
  const handler = createRouteHandler(service, sync)
  const response = await invoke(handler, { method: 'POST', url: `${ROUTE_PATH}/sync`, body: {} })
  assert.equal(response.status, 200)
  assert.deepEqual(response.json.data, { running: true, skipped: false })
  assert.equal(ensureCalls, 1)

  ensureCalls = 0
  const read = await invoke(handler, { url: `${ROUTE_PATH}/status` })
  assert.equal(read.status, 200)
  assert.equal(read.json.data.state, 'ready')
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(ensureCalls, 1, '打开页面是唯一的同步触发点')
})

test('sanitize：只把非有限数与 undefined 变成 null，不动合法值', () => {
  assert.deepEqual(sanitize({ a: Number.NaN, b: undefined, c: 0, d: null, e: [1, undefined] }), { a: null, b: null, c: 0, d: null, e: [1, null] })
})

test('同步：请求体超过上限返回 400，不让读取异常变成 500', async () => {
  const handler = createRouteHandler(fakeService(), { sync() {}, ensureFresh: async () => ({ running: false }) })
  const response = await invoke(handler, { method: 'POST', url: `${ROUTE_PATH}/sync`, body: { blob: 'x'.repeat(9000) } })
  assert.equal(response.status, 400)
  assert.equal(response.json.code, 'invalid_query')
})

test('底仓接口：同样先过认证围栏，服务层没有 holders 时给 503', async () => {
  const service = fakeService()
  const fenced = createRouteHandler(service, { sync() {} }, { authorize: () => 401 })
  const denied = await invoke(fenced, { url: `${ROUTE_PATH}/holders` })
  assert.equal(denied.status, 401)

  const missing = await invoke(createRouteHandler(service, { sync() {} }), { url: `${ROUTE_PATH}/holders` })
  assert.equal(missing.status, 503)
  assert.equal(missing.json.ok, false)
  assert.equal(missing.json.code, 'store_unavailable')

  const withHolders = {
    ...service,
    async holders() {
      return { available: false, reason: 'credential_missing', anchorReport: '2025-12-31', asOf: null, institutionsAsOf: null, coverage: { n: 0, total: 20, missing: ['510300'] }, entries: [] }
    },
  }
  const ok = await invoke(createRouteHandler(withHolders, { sync() {} }), { url: `${ROUTE_PATH}/holders` })
  assert.equal(ok.status, 200)
  assert.equal(ok.json.ok, true)
  assert.equal(ok.json.data.reason, 'credential_missing')
  assert.equal(ok.headers['cache-control'], 'no-store')
})

test('页面打开：/holders 与 /overview、/status 一样顺手触发一次后台增量同步', async () => {
  const calls = []
  const sync = { ensureFresh: async (maxAge) => { calls.push(maxAge); return { running: true, skipped: false } } }
  const service = {
    ...fakeService(),
    async holders() { return { available: false } },
  }
  const handler = createRouteHandler(service, sync)
  await invoke(handler, { url: `${ROUTE_PATH}/holders` })
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(calls, [undefined])
})
