import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createChartStore, createRouteHandler, apply, ROUTE_PATH } from '../chart-ui/index.js'
import { fakeCtx } from './cordis-fake.mjs'

/**
 * Contract for the host half of `@v587d/capital-charts` (plain JS nested package, no types).
 * The route serves only registered files (no path components in the URL), and a profile without
 * webServer must still activate and wait rather than become a dead row.
 */

const CHART_ID = 'ch_11111111-2222-3333-4444-555555555555'

function fakeReq(url, method = 'GET') {
  return { url, method }
}

function fakeRes() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(name, value) { this.headers[name.toLowerCase()] = value },
    end(chunk) { this.body = chunk ?? '' },
  }
}

function makeStore(options = {}) {
  return createChartStore({ readFile: options.readFile ?? (() => '{"chart_id":"x"}') })
}

async function call(handler, url, method = 'GET') {
  const res = fakeRes()
  await handler(fakeReq(url, method), res)
  return res
}

test('图表登记表：publish 返回取数 URL，未知 id 不泄漏文件路径', () => {
  const store = makeStore()
  const url = store.publish({ chartId: CHART_ID, filePath: '/workspace/proj/capital-analysis/charts/x/series.json' })
  assert.equal(url, `${ROUTE_PATH}/${CHART_ID}.json`)
  assert.equal(store.filePathOf(CHART_ID), '/workspace/proj/capital-analysis/charts/x/series.json')
  assert.equal(store.filePathOf('ch_nope'), undefined)
})

test('图表登记表：非法 chart_id 或空路径必须响亮失败（否则就是一条永远 404 的 URL）', () => {
  const store = makeStore()
  assert.throws(() => store.publish({ chartId: '../etc/passwd', filePath: '/x' }), /chart_id is invalid/)
  assert.throws(() => store.publish({ chartId: 'ds_1', filePath: '/x' }), /chart_id is invalid/)
  assert.throws(() => store.publish({ chartId: CHART_ID, filePath: '' }), /filePath is required/)
})

test('图表登记表：容量有上限，超出按最旧淘汰', () => {
  const store = makeStore()
  for (let index = 0; index < 520; index += 1) store.publish({ chartId: `ch_${index}`, filePath: `/tmp/${index}.json` })
  assert.equal(store.size, 500)
  assert.equal(store.filePathOf('ch_0'), undefined, '最旧的应被淘汰')
  assert.equal(store.filePathOf('ch_519'), '/tmp/519.json')
})

test('路由：GET 已登记的图返回 200 + no-store 的 JSON', async () => {
  const store = makeStore({ readFile: () => '{"chart_id":"ch_1","series":[]}' })
  store.publish({ chartId: CHART_ID, filePath: '/anywhere/series.json' })
  const res = await call(createRouteHandler(store), `${ROUTE_PATH}/${CHART_ID}.json`)

  assert.equal(res.statusCode, 200)
  assert.equal(res.headers['content-type'], 'application/json; charset=utf-8')
  assert.equal(res.headers['cache-control'], 'no-store', '图表数据是会话内产物，不能进浏览器缓存')
  assert.equal(res.body, '{"chart_id":"ch_1","series":[]}')
})

test('路由：未登记 / 形态非法 / 错方法 / 错路径都给出明确状态码', async () => {
  const store = makeStore()
  store.publish({ chartId: CHART_ID, filePath: '/anywhere/series.json' })
  const handler = createRouteHandler(store)

  const missing = await call(handler, `${ROUTE_PATH}/ch_unknown.json`)
  assert.equal(missing.statusCode, 404)
  assert.equal(JSON.parse(missing.body).error, 'chart_not_published')

  const traversal = await call(handler, `${ROUTE_PATH}/${encodeURIComponent('../secret')}.json`)
  assert.equal(traversal.statusCode, 400)
  assert.equal(JSON.parse(traversal.body).error, 'invalid_chart_id')

  const wrongMethod = await call(handler, `${ROUTE_PATH}/${CHART_ID}.json`, 'POST')
  assert.equal(wrongMethod.statusCode, 405)

  const wrongPath = await call(handler, `${ROUTE_PATH}/${CHART_ID}`)
  assert.equal(wrongPath.statusCode, 404)

  const nested = await call(handler, `${ROUTE_PATH}/${CHART_ID}.json/extra`)
  assert.equal(nested.statusCode, 404, '多余路径段不得被当作合法请求')
})

test('路由：登记的文件读不到时按 404 处理，不抛到 webServer', async () => {
  const store = createChartStore({ readFile: () => { throw new Error('ENOENT') } })
  store.publish({ chartId: CHART_ID, filePath: '/gone/series.json' })
  const res = await call(createRouteHandler(store), `${ROUTE_PATH}/${CHART_ID}.json`)
  assert.equal(res.statusCode, 404)
  assert.equal(JSON.parse(res.body).error, 'chart_file_unreadable')
})


test('apply()：提供 capitalCharts 服务并注册 prefix 路由', () => {
  const routes = []
  const webServer = { register: (route) => { routes.push(route); return () => {} } }
  const harness = fakeCtx({ webServer })
  apply(harness.ctx)

  const service = harness.provided.get('capitalCharts')
  assert.ok(service, '必须提供 capitalCharts 服务给 preset 半边登记序列')
  assert.equal(typeof service.publish, 'function')

  assert.equal(routes.length, 1, '只应注册图表序列路由（报告旁路已删除）')
  assert.equal(routes[0].kind, 'prefix')
  assert.equal(routes[0].path, ROUTE_PATH)
  assert.equal(routes[0].auth, 'required', '认证由宿主 WebServer 路由策略强制执行')
  assert.equal(typeof routes[0].handler, 'function')
  assert.equal(harness.injected.length, 1, '取 webServer 只能经 inject——探测后直接拿属性会在桌面端炸')
  assert.deepEqual(harness.injected[0].deps, ['webServer'])
  assert.equal(service.publishReport, undefined, 'capitalCharts 不应再有 publishReport')
})

test('apply()：没有 webServer 的 profile 仍激活并等待（不是死行）', () => {
  const harness = fakeCtx({})
  apply(harness.ctx)

  const service = harness.provided.get('capitalCharts')
  assert.ok(service, '无 Web 载体时服务仍要提供')
  assert.equal(harness.injected.length, 1, '应通过 ctx.inject 等 webServer 出现')
  assert.deepEqual(harness.injected[0].deps, ['webServer'])
  assert.equal(service.publish({ chartId: 'ch_before', filePath: '/tmp/before.json' }), null, '路由未挂载时不得返回不可访问的 URL')

  // webServer appearing later must actually mount the route.
  const routes = []
  harness.injected[0].callback({ effect: (callback) => callback(), webServer: { register: (route) => { routes.push(route); return () => {} } } })
  assert.equal(routes.length, 1)
  assert.equal(routes[0].path, ROUTE_PATH)
  assert.equal(service.publish({ chartId: 'ch_after', filePath: '/tmp/after.json' }), `${ROUTE_PATH}/ch_after.json`)
})

test('apply()：注册的路由只依赖 webServer，不读取旧 connection 服务', () => {
  const routes = []
  const harness = fakeCtx({
    webServer: { register: (route) => { routes.push(route); return () => {} } },
  })
  apply(harness.ctx)
  assert.equal(routes.length, 1)
  assert.equal(routes[0].auth, 'required')
  assert.equal(harness.injected[0].deps.includes('connection'), false)
})
