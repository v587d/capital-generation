/**
 * `/capital-watchlist/*` route gates. Auth is the precondition for this package existing:
 * `webServer.register({kind:'prefix'})` performs no authentication, so without
 * `connection.requestRejection` any local process could read and write the user's watchlist by path.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apply, createRouteHandler, createWatchlistService, ROUTE_PATH, SEED_ITEMS } from '../watchlist/index.js'
import { fakeCtx } from './cordis-fake.mjs'
import { createFakeDomain, httpFixture, stubFuyao, withHoldable } from './watchlist-harness.mjs'
import { tencentHostDownUntil } from '../lib/sources/tencent-public-core.js'
import { TENCENT_600519 } from './trend-fixtures.mjs'

function harness(options = {}) {
  const fake = createFakeDomain()
  const service = createWatchlistService({
    openDomain: async () => fake.domain,
    resolveApiKey: async () => 'test-key',
    now: () => 1_790_586_000_000,
    ...(options.service ?? {}),
  })
  const handler = createRouteHandler(service, { authorize: options.authorize, readRelated: options.readRelated, logger: options.logger })
  return { service, fake, handler }
}

async function call(handler, input) {
  const { req, res } = httpFixture(input)
  await handler(req, res)
  return res
}

test('⛔ 缺 cookie（401）时绝不落到数据面：服务一次都没被调用', async () => {
  const stub = stubFuyao()
  let touched = 0
  const { handler } = harness({ authorize: () => 401 })
  const guarded = createRouteHandler({ list: async () => { touched += 1; return { ok: true, items: [] } } }, { authorize: () => 401 })
  try {
    const res = await call(guarded, { method: 'GET', url: '/capital-watchlist/list' })
    assert.equal(res.statusCode, 401)
    assert.equal(res.body, 'unauthorized')
    assert.equal(touched, 0, '被拒的请求不许读注册表，也不许泄露 thscode 是否存在')
    await call(handler, { method: 'POST', url: '/capital-watchlist/add', body: { thscode: '300750.SZ' } })
    assert.equal(stub.calls.length, 0)
  } finally {
    stub.restore()
  }
})

test('非受信 Host / Origin（403）与 authorizer 抛错都拒绝；抛错按 401 收口', async () => {
  const cases = [
    { authorize: () => 403, expected: 403, body: 'forbidden' },
    { authorize: () => { throw new Error('context destroyed') }, expected: 401, body: 'unauthorized' },
  ]
  for (const item of cases) {
    const handler = createRouteHandler({ list: async () => ({ ok: true, items: [{ thscode: '000001.SH' }] }) }, { authorize: item.authorize })
    const res = await call(handler, { method: 'GET', url: '/capital-watchlist/list' })
    assert.equal(res.statusCode, item.expected)
    assert.equal(res.body, item.body)
  }
})

test('没有认证面的载体（Electron / file://）不加围栏也不假装存在', async () => {
  const stub = stubFuyao()
  const { handler } = harness({ authorize: undefined })
  try {
    const res = await call(handler, { method: 'GET', url: '/capital-watchlist/list' })
    assert.equal(res.statusCode, 200, 'connection 缺席时按旧行为放行（host 侧本地进程本来就是可信边界）')
    assert.equal(res.json().items.length, SEED_ITEMS.length)
  } finally {
    stub.restore()
  }
})

test('只允许 GET / POST，其余 405；一律 no-store', async () => {
  const stub = stubFuyao()
  const { handler } = harness()
  try {
    for (const method of ['PUT', 'DELETE', 'PATCH']) {
      const res = await call(handler, { method, url: '/capital-watchlist/list', body: {} })
      assert.equal(res.statusCode, 405)
      assert.equal(res.json().code, 'method_not_allowed')
    }
    const res = await call(handler, { method: 'GET', url: '/capital-watchlist/list' })
    assert.equal(res.headers['cache-control'], 'no-store')
    assert.match(res.headers['content-type'], /application\/json/)
  } finally {
    stub.restore()
  }
})

test('未知子路径 404；前缀外的路径也不认领', async () => {
  const stub = stubFuyao()
  const { handler } = harness()
  try {
    const unknown = await call(handler, { method: 'GET', url: '/capital-watchlist/nope' })
    assert.equal(unknown.statusCode, 404)
    assert.equal(unknown.json().code, 'not_found')
    const outside = await call(handler, { method: 'GET', url: '/capital-watchlists/list' })
    assert.equal(outside.statusCode, 404, '前缀相似的路径不能被子路径匹配吞掉')
  } finally {
    stub.restore()
  }
})

test('GET /search：中文 query 可用；缺 q 是 400 invalid_query', async () => {
  const stub = stubFuyao()
  const { handler } = harness()
  try {
    const ok = await call(handler, { method: 'GET', url: `/capital-watchlist/search?q=${encodeURIComponent('宁德时代')}` })
    assert.equal(ok.statusCode, 200)
    assert.equal(ok.json().items[0].thscode, '300750.SZ')

    const missing = await call(handler, { method: 'GET', url: '/capital-watchlist/search' })
    assert.equal(missing.statusCode, 400)
    assert.equal(missing.json().code, 'invalid_query')

    const long = await call(handler, { method: 'GET', url: `/capital-watchlist/search?q=${'a'.repeat(65)}` })
    assert.equal(long.statusCode, 400, '越界入参在本地就被拒，不许转给上游')
  } finally {
    stub.restore()
  }
})

test('POST 的 JSON 体：合法就走业务，非法 JSON 是 400 而不是 500', async () => {
  const stub = stubFuyao()
  const { handler } = harness()
  try {
    const added = await call(handler, { method: 'POST', url: '/capital-watchlist/add', body: { thscode: '300750.SZ' } })
    assert.equal(added.statusCode, 200)
    assert.equal(added.json().item.name, '宁德时代')

    const broken = await call(handler, { method: 'POST', url: '/capital-watchlist/add', body: '{ not json' })
    assert.equal(broken.statusCode, 400)
    assert.equal(broken.json().code, 'invalid_query')

    const empty = await call(handler, { method: 'POST', url: '/capital-watchlist/refresh', body: undefined })
    assert.equal(empty.statusCode, 200, '空体对 refresh 是合法的（它没有入参）')
  } finally {
    stub.restore()
  }
})

test('业务失败用状态码表达：歧义与超限 409、未匹配 404', async () => {
  const stub = stubFuyao()
  const { handler } = harness()
  try {
    const ambiguous = await call(handler, { method: 'POST', url: '/capital-watchlist/add', body: { q: 'ETF' } })
    assert.equal(ambiguous.statusCode, 409)
    assert.equal(ambiguous.json().code, 'ambiguous')
    assert.equal(ambiguous.json().candidates.length, 2)

    const gone = await call(handler, { method: 'POST', url: '/capital-watchlist/add', body: { thscode: '000999.SZ' } })
    assert.equal(gone.statusCode, 404)
    assert.equal(gone.json().code, 'not_found')
  } finally {
    stub.restore()
  }
})
test('POST /pin：置顶那条排到最前；不在清单 404、裸代码 400，且一次网都不出', async () => {
  const stub = stubFuyao()
  const { handler } = harness()
  try {
    // Pin an offshore key: `remove` / `pin` stay zero-outbound, only `normalizeThscode`'s accepted shapes changed (§4.2).
    const pinned = await call(handler, { method: 'POST', url: '/capital-watchlist/pin', body: { thscode: 'INX.US' } })
    assert.equal(pinned.statusCode, 200)
    assert.equal(pinned.json().items[0].thscode, 'INX.US', '回包里就是新顺序（客户端照它贴）')
    assert.equal(typeof pinned.json().items[0].pinned_at, 'number')

    const again = await call(handler, { method: 'GET', url: '/capital-watchlist/list' })
    assert.equal(again.json().items[0].thscode, 'INX.US', '再读清单仍是置顶顺序')

    const missing = await call(handler, { method: 'POST', url: '/capital-watchlist/pin', body: { thscode: '600000.SH' } })
    assert.equal(missing.statusCode, 404)
    assert.equal(missing.json().code, 'not_found')

    const bare = await call(handler, { method: 'POST', url: '/capital-watchlist/pin', body: { thscode: '300750' } })
    assert.equal(bare.statusCode, 400)
    assert.equal(bare.json().code, 'invalid_query')
    assert.equal(stub.calls.length, 0, '置顶是纯本地动作：一次出网都不许有')

    const unpinned = await call(handler, { method: 'POST', url: '/capital-watchlist/pin', body: { thscode: 'INX.US', pinned: false } })
    assert.equal(unpinned.statusCode, 200)
    assert.equal(unpinned.json().pinned, false)
    assert.equal('pinned_at' in unpinned.json().items.find((item) => item.thscode === 'INX.US'), false)
    assert.equal(unpinned.json().items[0].thscode, '000001.SH', '取消置顶按插入顺序排回')
  } finally {
    stub.restore()
  }
})

test('POST /restore：撤销刚移除的行；没有墓碑 404、裸代码 400，且零出网', async () => {
  const stub = stubFuyao()
  const { service, fake, handler } = harness()
  try {
    await service.list()
    await service.pin({ thscode: 'INX.US' })
    const removed = await call(handler, { method: 'POST', url: '/capital-watchlist/remove', body: { thscode: 'INX.US' } })
    assert.equal(removed.json().removed, true)
    const restored = await call(handler, { method: 'POST', url: '/capital-watchlist/restore', body: { thscode: 'INX.US' } })
    assert.equal(restored.statusCode, 200)
    assert.equal(restored.json().item.thscode, 'INX.US')
    assert.equal(typeof restored.json().item.pinned_at, 'number', '撤销恢复原记录而不是新建一条')
    assert.equal(restored.json().items[0].thscode, 'INX.US')
    const again = await call(handler, { method: 'POST', url: '/capital-watchlist/restore', body: { thscode: 'INX.US' } })
    assert.equal(again.statusCode, 404)
    assert.equal(again.json().code, 'not_found')
    const bare = await call(handler, { method: 'POST', url: '/capital-watchlist/restore', body: { thscode: 'INX' } })
    assert.equal(bare.statusCode, 400)
    assert.equal(stub.calls.length, 0, '撤销移除是纯本地动作')
  } finally {
    stub.restore()
  }
})

test('POST /holding：标记与取消都只写那一格；非法比例 / 指数 / 合计超 120% 都是 400，不在清单 404，且一次网都不出', async () => {
  const stub = stubFuyao()
  const { service, fake, handler } = harness()
  try {
    await withHoldable(service, fake)

    const marked = await call(handler, { method: 'POST', url: '/capital-watchlist/holding', body: { thscode: '300750.SZ', weight_pct: 20 } })
    assert.equal(marked.statusCode, 200)
    assert.equal(marked.json().item.holding.weight_pct, 20)
    assert.equal(typeof marked.json().item.holding.marked_at, 'number')

    const listed = await call(handler, { method: 'GET', url: '/capital-watchlist/list' })
    const row = listed.json().items.find((item) => item.thscode === '300750.SZ')
    assert.equal(row.holding.weight_pct, 20, '/list 必须把持仓一起给面板——主 Agent 经 get_watchlist 读的就是同一格')

    const blank = await call(handler, { method: 'POST', url: '/capital-watchlist/holding', body: { thscode: '510300.SH', weight_pct: '' } })
    assert.equal(blank.json().item.holding.weight_pct, null, '留空 = 标了持仓、比例没填；不是 0')

    const cleared = await call(handler, { method: 'POST', url: '/capital-watchlist/holding', body: { thscode: '300750.SZ', clear: true } })
    assert.equal(cleared.statusCode, 200)
    assert.equal(cleared.json().item.holding, undefined, '取消持仓回包里就没有这一格，不是留一个假的 0')

    const outOfRange = await call(handler, { method: 'POST', url: '/capital-watchlist/holding', body: { thscode: '300750.SZ', weight_pct: 120 } })
    assert.equal(outOfRange.statusCode, 400)
    assert.equal(outOfRange.json().code, 'invalid_query', '越界比例是不被接受的入参，复用既有错误码，不另造一个')

    const bare = await call(handler, { method: 'POST', url: '/capital-watchlist/holding', body: { thscode: '000001', weight_pct: 10 } })
    assert.equal(bare.statusCode, 400)
    assert.equal(bare.json().code, 'invalid_query')

    const missing = await call(handler, { method: 'POST', url: '/capital-watchlist/holding', body: { thscode: '600000.SH', weight_pct: 10 } })
    assert.equal(missing.statusCode, 404)
    assert.equal(missing.json().code, 'not_found', '标记持仓不是添加自选：清单外的一只票不许被这一格凭空建出来')

    // The type gate also lives on the HTTP route: the panel not drawing a row is shape, the host rejecting it is the fence.
    const index = await call(handler, { method: 'POST', url: '/capital-watchlist/holding', body: { thscode: 'HSI.HK', weight_pct: 10 } })
    assert.equal(index.statusCode, 400)
    assert.equal(index.json().code, 'invalid_query')
    assert.equal(fake.records.get('HSI.HK').holding, undefined, '被拒的请求不许改动那一格')
    // Clearing checks no type: a legacy index holding must still be removable (no panel exit, host refuses it ⇒ locked).
    await fake.table.put('HSI.HK', { ...fake.records.get('HSI.HK'), holding: { weight_pct: 40, marked_at: 1_790_586_000_000 } })
    const legacy = await call(handler, { method: 'POST', url: '/capital-watchlist/holding', body: { thscode: 'HSI.HK', clear: true } })
    assert.equal(legacy.statusCode, 200)
    assert.equal(fake.records.get('HSI.HK').holding, undefined)

    // The aggregate gate also lives on HTTP: two 100% rows pass 120%, so a third is blocked for any
    // value, while "marked, left blank" costs nothing and stays allowed.
    await fake.table.put('300750.SZ', { ...fake.records.get('300750.SZ'), holding: { weight_pct: 100, marked_at: 1 } })
    await fake.table.put('600519.SH', { ...fake.records.get('600519.SH'), holding: { weight_pct: 100, marked_at: 1 } })
    const overBudget = await call(handler, { method: 'POST', url: '/capital-watchlist/holding', body: { thscode: '00700.HK', weight_pct: 10 } })
    assert.equal(overBudget.statusCode, 400)
    assert.equal(overBudget.json().code, 'invalid_query', '超合计上限同样是"这个入参不成立"，不另造错误码')
    assert.equal(fake.records.get('00700.HK').holding, undefined, '被拒的请求不许改动那一格')
    const unfilled = await call(handler, { method: 'POST', url: '/capital-watchlist/holding', body: { thscode: '00700.HK', weight_pct: null } })
    assert.equal(unfilled.statusCode, 200, '标了但没填 = 0 敞口，不因合计被拒')

    const viaGet = await call(handler, { method: 'GET', url: '/capital-watchlist/holding' })
    assert.equal(viaGet.statusCode, 404)
    assert.equal(viaGet.json().code, 'not_found', '这一条只认 POST：GET 落回"未知子路径"，不静默当成读')

    assert.equal(stub.calls.length, 0, '标记持仓是纯本地动作：一次出网都不许有')
  } finally {
    stub.restore()
  }
})

test('refresh 回包里 always 有 items / failures / refreshed_at 三件（面板按这个形状渲染）', async () => {
  const stub = stubFuyao()
  const { handler } = harness()
  try {
    const res = await call(handler, { method: 'POST', url: '/capital-watchlist/refresh', body: {} })
    const payload = res.json()
    assert.equal(res.statusCode, 200)
    assert.ok(Array.isArray(payload.items))
    assert.ok(Array.isArray(payload.failures))
    assert.equal(typeof payload.refreshed_at, 'number')
    assert.equal(payload.error, undefined, '全部成功时不带整批 error 字段')
  } finally {
    stub.restore()
  }
})

// Storage failures are read per call, never latched: a "record once at warm-up, then change the story" flag would
// pin an early mount race to a process-lifetime `store_unavailable`, so every 503 below comes from a real call.
test('域打不开时所有路径改口 store_unavailable，不返回空清单骗用户，也不烧出网配额', async () => {
  const stub = stubFuyao()
  const broken = () => Promise.reject(Object.assign(new Error('storage backend missing'), { code: 'backend-not-found' }))
  const { handler } = harness({ service: { openDomain: broken } })
  try {
    for (const input of [
      { method: 'GET', url: '/capital-watchlist/list' },
      { method: 'GET', url: '/capital-watchlist/search?q=%E5%AE%81%E5%BE%B7%E6%97%B6%E4%BB%A3' },
      { method: 'POST', url: '/capital-watchlist/add', body: { thscode: '300750.SZ' } },
      { method: 'POST', url: '/capital-watchlist/pin', body: { thscode: '000300.SH' } },
      { method: 'POST', url: '/capital-watchlist/restore', body: { thscode: '000300.SH' } },
      { method: 'POST', url: '/capital-watchlist/holding', body: { thscode: '000300.SH', weight_pct: 10 } },
      { method: 'POST', url: '/capital-watchlist/holding', body: { thscode: '000300.SH', clear: true } },
      { method: 'POST', url: '/capital-watchlist/refresh', body: {} },
    ]) {
      const res = await call(handler, input)
      assert.equal(res.statusCode, 503)
      assert.equal(res.json().code, 'store_unavailable')
      assert.match(res.json().cause, /backend-not-found/, '上游 code 要透出来，便于定位')
      assert.equal(res.json().items, undefined, '⛔ 不许把失败渲染成"清单是空的"')
    }
    assert.equal(stub.calls.length, 0, '存储不可用时不许再花一次出网配额（含 /search：它先碰域再出网）')
  } finally {
    stub.restore()
  }
})

test('响应里绝不出现密钥与上游原文', async () => {
  const stub = stubFuyao({ '/api/a-share-index/prices/snapshot': { status: 500, body: { code: 500, message: 'SECRET-UPSTREAM-TEXT', data: null } } })
  const { handler } = harness({ service: { resolveApiKey: async () => 'super-secret-key' } })
  try {
    const res = await call(handler, { method: 'POST', url: '/capital-watchlist/refresh', body: {} })
    const text = res.body
    assert.ok(!text.includes('super-secret-key'), '密钥永不进回包')
    assert.ok(!text.includes('SECRET-UPSTREAM-TEXT'), '上游原文不 echo')
    assert.ok(!text.includes('fuyao.aicubes.cn'), '端点也不进回包')
    assert.equal(JSON.parse(text).error.code, 'fuyao_unavailable')
  } finally {
    stub.restore()
  }
})

// Both host rows must take `webServer` through inject with real cordis semantics (test/cordis-fake.mjs);
// without an apply() case this class of failure only surfaces on a real host.
test('apply()：webServer 已就绪的载体（桌面端形状）当场挂上路由，不许炸在属性访问', () => {
  const routes = []
  const fake = createFakeDomain()
  const harness = fakeCtx({
    webServer: { register: (route) => { routes.push(route); return () => {} } },
    services: { storageDomain: { open: () => fake.domain } },
  })
  apply(harness.ctx)

  assert.ok(harness.provided.get('capitalWatchlist'), '必须提供 capitalWatchlist 服务')
  assert.deepEqual(harness.injected[0].deps, ['webServer'], '取 webServer 只能经 inject')
  assert.equal(routes.length, 1, '依赖已就绪时 inject 立刻起子 fiber，路由当场挂上')
  assert.equal(routes[0].kind, 'prefix')
  assert.equal(routes[0].path, ROUTE_PATH)
})

test('⛔ apply()：认证围栏必须真的接到注册出去的那颗 handler 上', async () => {
  // The fence cases above build their own `authorize`, so dropping the two apply() lines that pass
  // `connection.requestRejection` in would keep the suite green while the real route becomes unauthenticated.
  const routes = []
  const fake = createFakeDomain()
  const asked = []
  const harness = fakeCtx({
    webServer: { register: (route) => { routes.push(route); return () => {} } },
    connection: { requestRejection: (req) => { asked.push(req.url); return 401 } },
    services: { storageDomain: { open: () => fake.domain } },
  })
  apply(harness.ctx)
  assert.equal(routes.length, 1, 'webServer 就绪 ⇒ 路由当场挂上')

  const { req, res } = httpFixture({ method: 'GET', url: '/capital-watchlist/list' })
  await routes[0].handler(req, res)
  assert.deepEqual(asked, ['/capital-watchlist/list'], '每个请求都必须过 connection.requestRejection')
  assert.equal(res.statusCode, 401, '⛔ connection 判 401 却不生效 = 围栏没接上，这是个无认证端点')
  assert.equal(res.body, 'unauthorized')
  assert.equal(res.headers['cache-control'], 'no-store')

  // Write paths need one call too: `/holding` mutates the same cell `get_watchlist` reads to the main Agent.
  // The row must be holdable — an index would be refused by the type gate first, so the assertion would pass for the wrong reason.
  await fake.table.put('300750.SZ', { thscode: '300750.SZ', ticker: '300750', name: '宁德时代', exchange: 'SZ', asset_type: 'a-share', added_at: 1, source: 'user', quote: null })
  const write = httpFixture({ method: 'POST', url: '/capital-watchlist/holding', body: { thscode: '300750.SZ', weight_pct: 50 } })
  await routes[0].handler(write.req, write.res)
  assert.deepEqual(asked, ['/capital-watchlist/list', '/capital-watchlist/holding'], 'POST 也要过围栏')
  assert.equal(write.res.statusCode, 401)
  assert.equal(fake.records.get('300750.SZ')?.holding, undefined, '被拒的请求不许改动持仓那一格')
})

test('apply()：connection 判可放行时，围栏不许自己把请求拦死', async () => {
  const routes = []
  const fake = createFakeDomain()
  const stub = stubFuyao()
  const harness = fakeCtx({
    webServer: { register: (route) => { routes.push(route); return () => {} } },
    connection: { requestRejection: () => undefined },
    services: { storageDomain: { open: () => fake.domain } },
  })
  apply(harness.ctx)
  try {
    const { req, res } = httpFixture({ method: 'GET', url: '/capital-watchlist/list' })
    await routes[0].handler(req, res)
    assert.equal(res.statusCode, 200, 'requestRejection 回 undefined 就是放行')
    assert.equal(res.json().items.length, SEED_ITEMS.length, '放行之后走的还是同一条服务路径')
  } finally {
    stub.restore()
  }
})

test('apply()：webServer 缺席的载体（web profile 形状）仍激活，出现后才挂', () => {
  const fake = createFakeDomain()
  const harness = fakeCtx({ services: { storageDomain: { open: () => fake.domain } } })
  apply(harness.ctx)

  assert.ok(harness.provided.get('capitalWatchlist'), '没有 Web 载体时服务仍要提供（不许成死行）')
  assert.equal(harness.injected.length, 1)
  const routes = []
  harness.injected[0].callback({
    effect: (callback) => { callback(); return () => {} },
    webServer: { register: (route) => { routes.push(route); return () => {} } },
  })
  assert.equal(routes.length, 1)
  assert.equal(routes[0].path, ROUTE_PATH)
})

test('tencent_unavailable 的 HTTP 映射与 scope：两路上游的错误码各有各的状态位', async () => {
  // A new member of the closed error set needs its own status slot: folding it into `fuyao_unavailable`
  // sends users to configure a key that route never uses.
  const failing = (result) => createRouteHandler({ search: async () => result }, {})
  for (const [code, expected] of [['tencent_unavailable', 502], ['fuyao_unavailable', 502], ['rate_limited', 429], ['credential_missing', 503], ['invalid_query', 400]]) {
    const res = await call(failing({ ok: false, code, message: code, scope: 'all' }), { method: 'GET', url: '/capital-watchlist/search?q=腾讯' })
    assert.equal(res.statusCode, expected, `${code} 的对外状态位`)
    assert.equal(res.json().code, code)
    assert.equal(res.headers['cache-control'], 'no-store', '每条映射都要带 no-store：自选股回包不许缓存')
  }
})

test('refresh 即使半边失败也回 200 + items：error.scope 说清是哪一路（面板据此不占居中位）', async () => {
  const stub = stubFuyao({ '/api/a-share-index/prices/snapshot': { code: 4001, message: '请求频率超限', data: null } })
  const { handler, service } = harness()
  try {
    await service.add({ thscode: '00700.HK' })
    const res = await call(handler, { method: 'POST', url: '/capital-watchlist/refresh', body: {} })
    assert.equal(res.statusCode, 200, '整批失败也不清空列表、不换状态码：行还在，画上一次成功的值')
    const payload = res.json()
    assert.equal(payload.error.code, 'rate_limited')
    assert.equal(payload.error.scope, 'a-share', '⛔ 港美股这次是好的，回包不许说成整块不可用')
    assert.ok(payload.items.some((item) => item.thscode === '00700.HK' && item.quote !== null), '港那一路照常落地')
    assert.deepEqual(payload.failures.map((failure) => failure.thscode), ['000001.SH'])
  } finally {
    stub.restore()
  }
})

test('search 的回包带 partial 时状态码仍是 200：一路挂了不是"查询失败"', async () => {
  const stub = stubFuyao({ '/api/meta/tickers/search': { status: 503, body: {} } })
  const { handler } = harness()
  try {
    const res = await call(handler, { method: 'GET', url: '/capital-watchlist/search?q=%E8%85%BE%E8%AE%AF' })
    assert.equal(res.statusCode, 200)
    const payload = res.json()
    assert.equal(payload.ok, true)
    assert.deepEqual(payload.partial, [{ market: 'a-share', code: 'fuyao_unavailable' }])
    assert.ok(payload.items.some((item) => item.exchange === 'HK'), '候选照常给其余两路')
  } finally {
    stub.restore()
  }
})

test('/trend：只认清单里的标的，未收录的代码一个请求都不发', async () => {
  const stub = stubFuyao({ 'minute/query': TENCENT_600519 })
  const { service, handler } = harness()
  try {
    await service.list()
    const res = await call(handler, { method: 'GET', url: '/capital-watchlist/trend?thscode=600519.SH' })
    assert.equal(res.statusCode, 404)
    assert.equal(res.json().code, 'not_watched')
    // 路由若接受客户端自报的 asset_type，就成了任意行情代理；闸门必须在服务层、且先于出网。
    assert.equal(stub.calls.filter((entry) => entry.url.includes('minute/query')).length, 0)
  } finally {
    stub.restore()
  }
})

test('/trend：成功返回归一化序列，60s 内复用，refresh=1 才重取', async () => {
  const stub = stubFuyao({ 'minute/query': TENCENT_600519 })
  const { service, fake, handler } = harness()
  try {
    await withHoldable(service, fake)
    const first = await call(handler, { method: 'GET', url: '/capital-watchlist/trend?thscode=600519.SH' })
    assert.equal(first.statusCode, 200)
    const payload = first.json()
    assert.equal(payload.ok, true)
    assert.equal(payload.thscode, '600519.SH')
    assert.equal(payload.source, 'tencent')
    assert.equal(payload.market, 'a-share')
    assert.equal(payload.points.length, 242)
    assert.equal(payload.prev_close, 1453.9)
    assert.equal(payload.volume, 35116)
    assert.equal(payload.volume_unit, 'lot')
    assert.equal(payload.points[0][0], '09:30')
    assert.equal(payload.points[payload.points.length - 1][0], '15:00')

    const callsAfterFirst = stub.calls.filter((entry) => entry.url.includes('minute/query')).length
    assert.equal(callsAfterFirst, 1)

    const cached = await call(handler, { method: 'GET', url: '/capital-watchlist/trend?thscode=600519.SH' })
    assert.equal(cached.statusCode, 200)
    assert.equal(cached.json().points.length, 242)
    assert.equal(stub.calls.filter((entry) => entry.url.includes('minute/query')).length, 1, '60s 内第二次不再打上游')

    const busted = await call(handler, { method: 'GET', url: '/capital-watchlist/trend?thscode=600519.SH&refresh=1' })
    assert.equal(busted.statusCode, 200)
    assert.equal(stub.calls.filter((entry) => entry.url.includes('minute/query')).length, 2, 'refresh=1 跳过缓存')
  } finally {
    stub.restore()
  }
})

test('/trend：并发两次只打一次上游（单飞）', async () => {
  const stub = stubFuyao({ 'minte/query': TENCENT_600519, 'minute/query': TENCENT_600519 })
  const { service, fake, handler } = harness()
  try {
    await withHoldable(service, fake)
    const [a, b] = await Promise.all([
      call(handler, { method: 'GET', url: '/capital-watchlist/trend?thscode=600519.SH' }),
      call(handler, { method: 'GET', url: '/capital-watchlist/trend?thscode=600519.SH' }),
    ])
    assert.equal(a.statusCode, 200)
    assert.equal(b.statusCode, 200)
    assert.equal(stub.calls.filter((entry) => entry.url.includes('minute/query')).length, 1)
  } finally {
    stub.restore()
  }
})

test('/trend：画不出来的市场直接给空态理由，不发请求', async () => {
  const stub = stubFuyao()
  const { service, fake, handler } = harness()
  try {
    await withHoldable(service, fake)
    await fake.table.put('TCEHY.PS', { thscode: 'TCEHY.PS', ticker: 'TCEHY', name: '腾讯控股ADR', exchange: 'US', asset_type: 'us-stock', added_at: 1, source: 'user', quote: null })
    const res = await call(handler, { method: 'GET', url: '/capital-watchlist/trend?thscode=TCEHY.PS' })
    assert.equal(res.statusCode, 502)
    const payload = res.json()
    assert.equal(payload.code, 'trend_unavailable')
    assert.equal(payload.reason, 'market_unsupported')
    assert.equal(stub.calls.filter((entry) => entry.url.includes('eastmoney') || entry.url.includes('minute/query')).length, 0)
  } finally {
    stub.restore()
  }
})

test('/trend：代码格式与上游故障各有稳定错误码，不把整条路由打成 503', async () => {
  const stub = stubFuyao({ 'minute/query': JSON.stringify({ code: 0, data: {} }) })
  const warnings = []
  const { service, fake, handler } = harness({ logger: { warn: (line) => warnings.push(line) } })
  try {
    await withHoldable(service, fake)
    const bad = await call(handler, { method: 'GET', url: '/capital-watchlist/trend?thscode=not-a-code' })
    assert.equal(bad.statusCode, 400)
    assert.equal(bad.json().code, 'invalid_query')

    const failed = await call(handler, { method: 'GET', url: '/capital-watchlist/trend?thscode=600519.SH' })
    assert.equal(failed.statusCode, 502)
    // 三个入口全挂是上游故障，不能拿"该市场没有分时"的空态去骗人。
    assert.equal(failed.json().code, 'trend_upstream_unavailable')
    assert.equal(failed.json().reason, undefined)
    // 面板只有一句话，排障靠宿主日志：路由、标的、上游码三样都要留下；校验失败不算上游故障。
    assert.equal(warnings.length, 1, warnings.join(' / '))
    assert.match(warnings[0], /trend 600519\.SH → trend_upstream_unavailable/u)
    // 宿主级冷却表是进程共享的：这条用例把三个入口都拉黑了，别让后面的用例跟着吃哑炮。
    tencentHostDownUntil.clear()
  } finally {
    stub.restore()
  }
})

test('投研切片 GET /related：认证先于读取，取不到时回不可用而不是空数据', async () => {
  let touched = 0
  const guarded = createRouteHandler({ list: async () => ({ ok: true, items: [] }) }, {
    authorize: () => 401,
    readRelated: async () => { touched += 1; return { ok: true } },
  })
  const denied = await call(guarded, { method: 'GET', url: '/capital-watchlist/related?thscode=300803.SZ' })
  assert.equal(denied.statusCode, 401)
  assert.equal(touched, 0, '被拒的请求不许读投研切片')

  let seen
  const { handler } = harness({
    authorize: () => undefined,
    readRelated: async (input) => {
      seen = input
      return { ok: true, symbolKey: '300803.SZ', stock: null, todos: [], sources: [] }
    },
  })
  const response = await call(handler, { method: 'GET', url: '/capital-watchlist/related?thscode=300803.SZ&tz=Asia%2FShanghai' })
  assert.equal(response.statusCode, 200)
  assert.equal(response.json().symbolKey, '300803.SZ')
  assert.deepEqual(seen, { thscode: '300803.SZ', tz: 'Asia/Shanghai' })

  const failing = createRouteHandler({ list: async () => ({ ok: true, items: [] }) }, {
    authorize: () => undefined,
    readRelated: async () => { throw Object.assign(new Error('boom'), { code: 'board_unavailable' }) },
  })
  const fallback = await call(failing, { method: 'GET', url: '/capital-watchlist/related?thscode=300803.SZ' })
  assert.equal(fallback.statusCode, 200)
  assert.deepEqual(fallback.json(), { ok: false, code: 'board_unavailable' })

  const unwired = createRouteHandler({ list: async () => ({ ok: true, items: [] }) }, { authorize: () => undefined })
  const missing = await call(unwired, { method: 'GET', url: '/capital-watchlist/related?thscode=300803.SZ' })
  assert.deepEqual(missing.json(), { ok: false, code: 'related_unavailable' })
})

test('apply()：/related 读 capitalAutomation.symbolView，成功结果 60 秒内复用', async () => {
  const routes = []
  const fake = createFakeDomain()
  const calls = []
  const harness = fakeCtx({
    webServer: { register: (route) => { routes.push(route); return () => {} } },
    services: {
      storageDomain: { open: () => fake.domain },
      capitalAutomation: {
        symbolView: async (input) => {
          calls.push(input)
          return { ok: true, symbolKey: '300803.SZ', symbol: '300803.SZ', stock: null, todoCount: 0, todos: [], sources: [] }
        },
      },
    },
  })
  apply(harness.ctx)
  assert.equal(routes.length, 1)
  const first = httpFixture({ method: 'GET', url: '/capital-watchlist/related?thscode=300803.SZ&tz=Asia%2FShanghai' })
  await routes[0].handler(first.req, first.res)
  assert.equal(first.res.statusCode, 200)
  assert.equal(first.res.json().symbolKey, '300803.SZ')
  assert.deepEqual(calls, [{ symbol: '300803.SZ', tz: 'Asia/Shanghai' }])

  const again = httpFixture({ method: 'GET', url: '/capital-watchlist/related?thscode=300803.SZ&tz=Asia%2FShanghai' })
  await routes[0].handler(again.req, again.res)
  assert.equal(calls.length, 1, '同一标的 60 秒内不重复聚合')
})
