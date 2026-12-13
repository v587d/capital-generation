import assert from 'node:assert/strict'
import test from 'node:test'

import { POOL, POOL_CODES } from '../national-team/etf-catalog.js'
import { extremeDays } from '../national-team/flow-metrics.js'
import { reductionFloorOf } from '../national-team/holders-metrics.js'
import { createService } from '../national-team/service.js'
import { autoSyncDue } from '../national-team/sync.js'
import { memoryStore } from './national-team-harness.mjs'

const at = (text) => Date.parse(`${text}+08:00`)
const DAY = 86_400_000

test('定时同步：工作日 08:40 / 16:30 北京时间的槽位到了且上次未覆盖才到期', () => {
  assert.equal(autoSyncDue(at('2026-12-07T16:31:00'), at('2026-12-08T08:00:00')), false, '08:40 之前没有到期槽位')
  assert.equal(autoSyncDue(at('2026-12-07T16:31:00'), at('2026-12-08T09:00:00')), true, '08:40 槽位已过，上次在前一天收盘后')
  assert.equal(autoSyncDue(at('2026-12-08T08:45:00'), at('2026-12-08T09:00:00')), false, '本槽位已同步过')
  assert.equal(autoSyncDue(at('2026-12-08T09:00:00'), at('2026-12-08T17:00:00')), true, '16:30 收盘槽位还没同步')
  assert.equal(autoSyncDue(at('2026-12-08T16:35:00'), at('2026-12-08T17:00:00')), false, '收盘后已同步过')
  assert.equal(autoSyncDue(at('2026-12-11T16:35:00'), at('2026-12-14T09:00:00')), true, '周五收盘后到周一早上：周一 08:40 槽位要补')
  assert.equal(autoSyncDue(at('2026-12-12T16:35:00'), at('2026-12-12T20:00:00')), false, '周六不跑')
  assert.equal(autoSyncDue(at('2026-12-13T09:00:00'), at('2026-12-13T10:00:00')), false, '周日不跑')
  assert.equal(autoSyncDue(0, at('2026-12-08T09:00:00')), true, '从未同步过时工作日槽位到期')
})

test('减持下限：只在当日总份额低于年报持仓时给出，且为下限而非剩余估计', () => {
  assert.equal(reductionFloorOf(735_100_000, 556_600_000), 178_500_000)
  assert.equal(reductionFloorOf(735_100_000, 735_100_000), null, '等于年报持仓时还没有可证明的减持')
  assert.equal(reductionFloorOf(735_100_000, 900_000_000), null, '总份额高于年报持仓时不下结论')
  assert.equal(reductionFloorOf(null, 556_600_000), null)
  assert.equal(reductionFloorOf(0, 556_600_000), null)
  assert.equal(reductionFloorOf(735_100_000, null), null)
})

test('极端日：只列出自身落在近一年前后 5% 的交易日，并按日期倒序', () => {
  const dates = []
  for (let step = 0, count = 0; count < 300; step += 1) {
    const stamp = Date.parse('2025-06-02T00:00:00Z') + step * DAY
    const weekday = new Date(stamp).getUTCDay()
    if (weekday === 0 || weekday === 6) continue
    dates.push(new Date(stamp).toISOString().slice(0, 10))
    count += 1
  }
  const flows = dates.map((date, index) => ({
    date,
    net: 1e8 + ((index * 37) % 11) * 1e6,
    covered: 1,
  }))
  flows[299] = { ...flows[299], net: 1e10 }
  flows[290] = { ...flows[290], net: -1e10 }
  const days = extremeDays(flows)
  assert.ok(days.length >= 2)
  assert.equal(days[0].date, dates[299], '最近的极端日在最前')
  assert.ok(days[0].pct >= 0.95)
  const low = days.find((item) => item.date === dates[290])
  assert.ok(low, '大额赎回日要被列出')
  assert.ok(low.pct <= 0.05)
  assert.ok(days.every((item) => item.n >= 60))
  for (let index = 1; index < days.length; index += 1) assert.ok(days[index - 1].date > days[index].date, '倒序')
  assert.ok(days.length <= 8, '最多 8 条')
})

test('极端日：样本不足 60 日的交易日不给分位，也不进列表', () => {
  const flows = Array.from({ length: 40 }, (_, index) => ({ date: `2026-01-${String(index + 1).padStart(2, '0')}`, net: index === 39 ? 1e10 : 1e8, covered: 1 }))
  assert.deepEqual(extremeDays(flows), [])
})

const DATES = (() => {
  const out = []
  for (let step = 0; out.length < 280; step += 1) {
    const stamp = Date.parse('2025-10-01T00:00:00Z') + step * DAY
    const weekday = new Date(stamp).getUTCDay()
    if (weekday === 0 || weekday === 6) continue
    out.push(new Date(stamp).toISOString().slice(0, 10))
  }
  return out
})()
const NOW = Date.parse('2026-12-04T10:00:00+08:00')
const idleSync = { snapshot: () => ({ running: false, phase: 'idle', progress: { done: 1, total: 1 }, lastError: null }) }

async function seeded({ navSkip = false } = {}) {
  const store = memoryStore()
  for (const etf of POOL) {
    const rows = DATES.map((date, index) => [date, 1_000_000_000 + index * 1_000_000, 4 + index * 0.001])
    await store.putSeriesRows(etf.code, rows)
    const pairs = DATES.map((date, index) => [date, 4 + index * 0.001 + 0.05])
    // The gap sits inside the 272-session lookback the basis check reads, so the page must fall back.
    const gapAt = DATES.length - 100
    await store.putNavRows(etf.code, navSkip && etf.code === '510300' ? pairs.filter((_, index) => index !== gapAt) : pairs)
  }
  return store
}

test('总览读模型：基础字段齐全，净值缺一条时给出 nav_partial 提示', async () => {
  const navPage = await createService({ store: await seeded(), sync: idleSync, now: () => NOW }).overview('3m')
  assert.equal(navPage.basis, 'nav')
  assert.equal(navPage.basisNote, null)
  assert.ok(Array.isArray(navPage.extremes))
  assert.equal(typeof navPage.direction.divergenceRecent.count, 'number')
  assert.equal(typeof navPage.direction.divergenceRecent.sample, 'number')
  assert.equal(navPage.meta.basisNote, null)

  const partial = await createService({ store: await seeded({ navSkip: true }), sync: idleSync, now: () => NOW }).overview('3m')
  assert.equal(partial.basis, 'close')
  assert.equal(partial.basisNote, 'nav_partial', '净值只缺一条也要告诉用户口径回落了')
  assert.equal(partial.meta.basisNote, 'nav_partial')
  assert.equal(POOL_CODES.length, 20)
})
