import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { apply as applyIps, DOMAIN_NAME, ROUTE_PATH } from '../ips/index.js'
import { apply as applyPolicy } from '../lib/policy-entry.js'
import { fakeCtx } from './cordis-fake.mjs'
import { createFakeDomain, httpFixture } from './ips-harness.mjs'

test('apply()：提供 capitalIps，webServer 经 inject 挂上 auth required 的 /capital-ips 路由', async () => {
  const routes = []
  const fake = createFakeDomain()
  const harness = fakeCtx({
    webServer: { register: (route) => { routes.push(route); return () => {} } },
    services: { storageDomain: { open: () => fake.domain } },
  })
  applyIps(harness.ctx)
  assert.ok(harness.provided.get('capitalIps'), '必须提供 capitalIps 服务')
  assert.deepEqual(harness.injected[0].deps, ['webServer'])
  assert.equal(routes.length, 1)
  assert.equal(routes[0].kind, 'prefix')
  assert.equal(routes[0].path, ROUTE_PATH)
  assert.equal(routes[0].auth, 'required')
  const { req, res } = httpFixture({ method: 'GET', url: '/capital-ips/overview' })
  await routes[0].handler(req, res)
  assert.equal(res.statusCode, 200)
  assert.equal(res.json().ok, true)
  assert.equal(DOMAIN_NAME, 'capital_ips')
})

test('apply()：webServer 缺席时服务仍提供，出现后再挂路由', () => {
  const fake = createFakeDomain()
  const harness = fakeCtx({ services: { storageDomain: { open: () => fake.domain } } })
  applyIps(harness.ctx)
  assert.ok(harness.provided.get('capitalIps'))
  assert.equal(harness.injected.length, 1)
  const routes = []
  harness.injected[0].callback({
    effect: (callback) => { callback(); return () => {} },
    webServer: { register: (route) => { routes.push(route); return () => {} } },
  })
  assert.equal(routes.length, 1)
  assert.equal(routes[0].path, '/capital-ips')
  assert.equal(routes[0].auth, 'required')
})

test('cordis.patch.yml：capital-ips 行用字面量 ./ips/index.js，既有 capital-policy 行不被覆盖', () => {
  const text = readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
  assert.match(text, /id:\s*capital-ips\s*\n\s*name:\s*'\.\/ips\/index\.js'/)
  assert.match(text, /id:\s*capital-policy\s*\n\s*name:\s*'@v587d\/capital-generation\/policy'/)
  // Both rows coexist; names are literals (no !!js in the name fields).
  const rows = [...text.matchAll(/-\s*id:\s*([a-z0-9-]+)\s*\n\s*name:\s*'([^']+)'/g)].map((match) => match.slice(1))
  const ipsRows = rows.filter(([id]) => id === 'capital-ips')
  const policyRows = rows.filter(([id]) => id === 'capital-policy')
  assert.equal(ipsRows.length, 1)
  assert.equal(policyRows.length, 1)
  assert.equal(ipsRows[0][1], './ips/index.js')
  assert.equal(policyRows[0][1], '@v587d/capital-generation/policy')
  // Existing policy entry still applies without errors on the fake host ctx.
  const policyHarness = fakeCtx({
    services: {
      tools: { register: () => () => {}, guard: () => () => {} },
      root: {},
    },
  })
  assert.doesNotThrow(() => applyPolicy(policyHarness.ctx))
})
