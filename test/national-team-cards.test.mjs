/**
 * Headline cards are a latest-session snapshot: the 3m/6m/1y tabs may re-scale the two charts but
 * must not move 方向 / 强度 / 广度 / 持续性 / 背离. Persistence reads a fixed lookback instead of the
 * chart window, and divergence compares the same session's index move with the same session's flow.
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { INDEX_GROUPS, POOL } from '../national-team/etf-catalog.js'
import { createService } from '../national-team/service.js'
import { memoryStore } from './national-team-harness.mjs'

const TEN_AM = Date.parse('2026-12-01T10:00:00+08:00')
const DAY_MS = 86_400_000
const DAYS = 80
const CLOSE = 2

const DATES = Array.from({ length: DAYS }, (_, index) => new Date(Date.parse('2026-08-01T00:00:00Z') + index * DAY_MS).toISOString().slice(0, 10))

/** Every pool code gains 1M shares a day (net +2M yuan each, pool +40M); every index closes flat. */
async function seededStore({ indexTail = 99 } = {}) {
  const store = memoryStore()
  for (const etf of POOL) {
    const rows = DATES.map((date, index) => [date, 1_000_000_000 + index * 1_000_000, CLOSE])
    await store.putSeriesRows(etf.code, rows)
  }
  for (const group of INDEX_GROUPS) {
    // 沪深300 掉 1% on the last day; the rest rise 1% — divergence must list only the first.
    const last = group.index === '沪深300' ? indexTail : 101
    const rows = DATES.map((date, index) => [date, index === DATES.length - 1 ? last : 100])
    await store.putIndexSeries(group.indexCode, rows)
  }
  return store
}

test('区间 tab 只切图：五张头卡在 3m / 6m / 1y 下完全一致', async () => {
  const service = createService({ store: await seededStore(), now: () => TEN_AM })
  const short = await service.overview('3m')
  const medium = await service.overview('6m')
  const long = await service.overview('1y')

  assert.equal(short.series.dates.length, 63, '3m 图应正好 63 个交易日')
  assert.equal(medium.series.dates.length, DAYS - 1, '6m 图铺满已存历史（79 个交易日）')
  assert.notDeepEqual(short.series.dates, medium.series.dates, '区间确实改变了图表数据')

  assert.deepEqual(short.direction, medium.direction, '3m 与 6m 的头卡必须一致')
  assert.deepEqual(short.direction, long.direction, '3m 与 1y 的头卡必须一致')
  assert.deepEqual(short.groups, medium.groups, '分指数表的固定窗口列也不受区间影响')
})

test('持续性取固定回看：连续 79 日净申购不会因选了 3m 被截成 62 日', async () => {
  const service = createService({ store: await seededStore(), now: () => TEN_AM })
  for (const range of ['3m', '6m', '1y']) {
    const data = await service.overview(range)
    assert.equal(data.direction.persistence.sign, 1, `${range}: 方向应为净申购`)
    assert.equal(data.direction.persistence.days, DAYS - 1, `${range}: 连续天数应覆盖全部历史`)
  }
})

test('背离取当日：同一交易日的指数涨跌 vs 池净额，且只列真正背离的组', async () => {
  const service = createService({ store: await seededStore(), now: () => TEN_AM })
  for (const range of ['3m', '6m', '1y']) {
    const data = await service.overview(range)
    assert.equal(data.direction.divergence.length, 1, `${range}: 只有沪深300 当天是背离`)
    const [item] = data.direction.divergence
    assert.equal(item.index, '沪深300')
    assert.equal(item.indexChgPct, -1, '应取当日涨跌幅：100 → 99')
    assert.ok(item.flow > 0, '池净额当日为正')
    assert.equal(item.aligned, false)
    assert.equal(item.label, undefined, '文案由页面按语言生成，服务端不再下发中文标签')
    // 当日池净额 20 只 × 2M = 40M，与区间无关。
    assert.equal(data.direction.net, 40_000_000)
    assert.equal(data.direction.divergence[0].flow, 10_000_000, '沪深300 组 5 只 × 2M')
  }
})

test('一致时背离卡读「无」：指数同向上涨时列表为空', async () => {
  const service = createService({ store: await seededStore({ indexTail: 101 }), now: () => TEN_AM })
  const data = await service.overview('3m')
  assert.deepEqual(data.direction.divergence, [], '净申购 + 指数上涨 = 共振，不是背离')
})
