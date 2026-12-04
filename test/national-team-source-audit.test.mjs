import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import { DESK_CAPABILITIES } from '../national-team/capability-bridge.js'
import { createFuyaoRestSources } from '../lib/sources/fuyao-rest.js'
import { createTencentSources } from '../lib/sources/tencent-http.js'

/**
 * 数据来源审计（design §4.2 / §6.6）：页面与 host 半的每个数值都只能来自本仓 DataSource 能力。
 * 页面包不允许出现上游 URL，也不允许自己发 HTTP 请求；用到能力名必须已注册、且都写在本仓清单里。
 */
const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const HOST_FILES = [
  'index.js',
  'service.js',
  'store.js',
  'sync.js',
  'route.js',
  'upstream.js',
  'capability-bridge.js',
  'holders-metrics.js',
  'flow-metrics.js',
  'etf-catalog.js',
  'time.js',
]
const read = (relative) => readFileSync(join(ROOT, relative), 'utf8')

test('host 半不出现上游地址，也不自己发 HTTP 请求', () => {
  for (const file of HOST_FILES) {
    const source = read(`national-team/${file}`)
    const code = source.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/\/\/.*$/gmu, '')
    assert.equal(code.includes('://'), false, `national-team/${file} 出现 URL：数据必须走能力层`)
    for (const forbidden of ['fetch(', 'XMLHttpRequest', 'node:https', 'undici']) {
      assert.equal(source.includes(forbidden), false, `national-team/${file} 不得直连上游（${forbidden}）`)
    }
  }
})

test('浏览器包只请求自己的路由，不含第三方地址', () => {
  const client = read('national-team/client.js')
  assert.equal(/https?:\/\//u.test(client), false, '客户端 bundle 不得包含第三方 URL')
  const source = read('national-team/client.src.cjs')
  assert.equal(/https?:\/\//u.test(source), false, '客户端源码不得包含第三方 URL')
  assert.match(source, /const ROUTE = '\/capital-national-team'/u, '客户端只能请求自己的前缀路由')
})

test('能力清单：每个能力都已注册，且都真的被 bridge 调用', () => {
  const registered = new Set([...createFuyaoRestSources(async () => 'unused'), ...createTencentSources()]
    .map((source) => source.schema.capability))
  const bridge = read('national-team/capability-bridge.js')
  const used = new Set([...bridge.matchAll(/execute\('([a-z0-9_]+)'/gu)].map((match) => match[1]))
  assert.deepEqual([...used].sort(), [...DESK_CAPABILITIES].sort(), 'bridge 调用的能力必须与 DESK_CAPABILITIES 一一对应')
  for (const capability of DESK_CAPABILITIES) {
    assert.ok(registered.has(capability), `${capability} 不在本仓能力注册表里`)
  }
})

test('能力名不硬编码在页面文案里：口径说明只讲数据来源，不讲内部能力名', () => {
  const source = read('national-team/client.src.cjs')
  for (const capability of DESK_CAPABILITIES) {
    assert.equal(source.includes(capability), false, `客户端文案不应出现内部能力名 ${capability}`)
  }
  for (const token of ['tencent_', 'fuyao', 'ftshare', 'DataSource', 'capability']) {
    assert.equal(source.includes(token), false, `客户端不应出现实现层标识 ${token}`)
  }
})
