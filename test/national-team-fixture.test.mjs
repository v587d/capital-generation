import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { POOL } from '../national-team/etf-catalog.js'
import { createService } from '../national-team/service.js'
import { memoryStore } from './national-team-harness.mjs'

/**
 * 2026-11-30 fixture: official SSE/SZSE shares for 11-27 and 11-30 plus unadjusted closes.
 * Twelve of the rows carry the per-ETF net-redemption amounts reproduced from the reference
 * product's screenshot, so this test pins both the formula and the unit chain (份 × 元 → 元).
 */
const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/national-team-20261130.json', import.meta.url), 'utf8'))
const TEN_AM = Date.parse('2026-12-01T10:00:00+08:00')

async function seededStore(rows = FIXTURE.rows) {
  const store = memoryStore()
  for (const row of rows) {
    await store.putSeriesRows(row.code, [
      [FIXTURE.previous, row.sharesPrev, null],
      [FIXTURE.asOf, row.shares, row.close],
    ])
  }
  return store
}

test('对账：12 只 ETF 的 2026-11-30 净申赎与参考产品逐只一致', async () => {
  const service = createService({ store: await seededStore(), now: () => TEN_AM })
  const data = await service.overview('20d')
  const byCode = new Map(data.etfs.map((etf) => [etf.code, etf]))
  for (const [code, expected] of Object.entries(FIXTURE.expected)) {
    const etf = byCode.get(code)
    assert.ok(etf, `缺少 ${code}`)
    assert.equal(etf.gap, false)
    assert.ok(Math.abs(etf.net - expected * 1e8) <= 2e6, `${code} 净申赎 ${etf.net} 与期望 ${expected} 亿元不符`)
  }
  assert.equal(Object.keys(FIXTURE.expected).length, 12)
})

test('恒等式：买入+卖出=净额、分组之和=池净额、累计末值=逐日之和', async () => {
  const service = createService({ store: await seededStore(), now: () => TEN_AM })
  const data = await service.overview('20d')
  assert.equal(data.direction.buy + data.direction.sell, data.direction.net)
  const groupNet = data.groups.reduce((sum, group) => sum + group.net, 0)
  assert.equal(groupNet, data.direction.net)
  const sum = data.series.net.reduce((total, net) => total + net, 0)
  assert.equal(data.series.cum.at(-1), sum)
  assert.equal(data.direction.net, sum)
  assert.equal(data.etfs.reduce((total, etf) => total + (etf.net ?? 0), 0), data.direction.net)
})

test('覆盖与 asOf：只有 60% 以上池成员有数据的交易日才作为截止日', async () => {
  const service = createService({ store: await seededStore(), now: () => TEN_AM })
  const data = await service.overview('20d')
  assert.equal(data.asOf, '2026-11-30')
  assert.deepEqual(data.coverage, { n: 20, total: 20, missing: [] })

  // Latest day has 5 of 20 funds → step back to the previous complete day instead of showing it.
  const sparse = memoryStore()
  for (const etf of POOL.slice(0, 5)) {
    await sparse.putSeriesRows(etf.code, [[FIXTURE.asOf, 1_000_000, 1]])
  }
  for (const etf of POOL) {
    await sparse.putSeriesRows(etf.code, [[FIXTURE.previous, 1_000_000, 1]])
  }
  const fallback = await createService({ store: sparse, now: () => TEN_AM }).overview('20d')
  assert.equal(fallback.asOf, FIXTURE.previous)
  assert.equal(fallback.coverage.n, 20)
})

test('单只序列：首点没有前值给 null，最新点带份额与净额', async () => {
  const service = createService({ store: await seededStore(), now: () => TEN_AM })
  const result = await service.series('510300', '3m')
  assert.equal(result.ok, true)
  assert.deepEqual(result.data.dates, [FIXTURE.previous, FIXTURE.asOf])
  assert.equal(result.data.deltaShares[0], null)
  assert.equal(result.data.net[0], null)
  const row = FIXTURE.rows.find((item) => item.code === '510300')
  assert.equal(result.data.deltaShares[1], row.shares - row.sharesPrev)
  assert.ok(Math.abs(result.data.latest.net - FIXTURE.expected['510300'] * 1e8) <= 2e6)
  assert.equal(result.data.latest.asOf, FIXTURE.asOf)
})

test('池外代码：series 返回 not_found；空库 overview 不伪造 0', async () => {
  const service = createService({ store: memoryStore(), now: () => TEN_AM })
  const missing = await service.series('999999', '3m')
  assert.equal(missing.ok, false)
  assert.equal(missing.code, 'not_found')
  const empty = await service.overview('3m')
  assert.equal(empty.asOf, null)
  assert.equal(empty.state, 'empty')
  assert.deepEqual(empty.series, { dates: [], net: [], cum: [] })
  assert.equal(empty.direction, null)
})
