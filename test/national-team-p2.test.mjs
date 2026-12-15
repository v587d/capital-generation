import assert from 'node:assert/strict'
import test from 'node:test'

import { INDEX_GROUPS, POOL, POOL_CODES } from '../national-team/etf-catalog.js'
import { createService } from '../national-team/service.js'
import { memoryStore } from './national-team-harness.mjs'

const NOW = Date.parse('2026-12-04T10:00:00+08:00')
const DAY = 86_400_000
/** 280 trading days ending right before `NOW`: enough for the 252-session percentile window. */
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
const ASOF = DATES[DATES.length - 1]
const PREVIOUS = DATES[DATES.length - 2]

const sharesAt = (index) => 1_000_000_000 + index * 1_000_000
const closeAt = (index) => 4 + index * 0.001
const navAt = (index) => closeAt(index) + 0.05

const idleSync = { snapshot: () => ({ running: false, phase: 'idle', progress: { done: 1, total: 1 }, lastError: null }) }

/** Seeded store: shares/close per date; `navSkip` drops one `[code, date]` pairing to force a gap. */
async function seeded({ navSkip = null, holders = true, dates = DATES } = {}) {
  const store = memoryStore()
  const nav = []
  for (const etf of POOL) {
    await store.putSeriesRows(etf.code, dates.map((date, index) => [date, sharesAt(index), closeAt(index)]))
    const pairs = dates.map((date, index) => [date, navAt(index)])
    nav.push([etf.code, navSkip !== null && navSkip.code === etf.code ? pairs.filter((pair) => pair[0] !== navSkip.date) : pairs])
  }
  for (const [code, pairs] of nav) await store.putNavRows(code, pairs)
  if (holders) {
    await store.putCalibration({
      capturedAt: NOW,
      anchorReport: '2025-12-31',
      reason: null,
      totals: {
        '2024-12-31': Object.fromEntries(POOL_CODES.map((code) => [code, 800_000_000])),
        '2025-12-31': Object.fromEntries(POOL_CODES.map((code) => [code, 890_000_000])),
      },
      entries: POOL_CODES.map((code) => ({
        code,
        reports: [
          { report: '2024-12-31', investShare: 300_000_000, assetShare: 350_000_000, holdShare: 650_000_000, investRatePct: 37.5, assetRatePct: 43.75, ratePct: 81.25 },
          { report: '2025-12-31', investShare: 356_500_000, assetShare: 378_600_000, holdShare: 735_100_000, investRatePct: 40.05, assetRatePct: 42.54, ratePct: 82.59 },
        ],
        institutions: { asOf: '2026-06-30', insPositionPct: 42 },
      })),
    })
  }
  return store
}

const serviceOf = (store, extra = {}) => createService({ store, sync: idleSync, now: () => NOW, ...extra })

async function withCalendar(store, dates) {
  await store.putState({ ...(await store.readState()), calendar: dates })
  return store
}

test('价格口径：全窗口都有净值时整页按净值，缺一条就整页回落收盘价', async () => {
  const navPage = await serviceOf(await seeded()).overview('3m')
  assert.equal(navPage.basis, 'nav')
  const index = DATES.length - 1
  const etf = navPage.etfs.find((item) => item.code === '510300')
  assert.equal(etf.net, Math.round((sharesAt(index) - sharesAt(index - 1)) * navAt(index)))

  const closePage = await serviceOf(await seeded({ navSkip: { code: '510300', date: DATES[DATES.length - 100] } })).overview('3m')
  assert.equal(closePage.basis, 'close', '净值缺一条就整页回落，不能混口径')
  const fallback = closePage.etfs.find((item) => item.code === '510300')
  assert.equal(fallback.net, Math.round((sharesAt(index) - sharesAt(index - 1)) * closeAt(index)))

  const single = await serviceOf(await seeded()).series('510300', '3m')
  assert.equal(single.data.basis, 'nav', '单只序列与总览同一口径')
  assert.equal(single.data.nav.length, single.data.dates.length)
  assert.equal(single.data.latest.net, Math.round((sharesAt(index) - sharesAt(index - 1)) * navAt(index)))
})

test('成交额：只在快照交易日等于 asOf 时给值，跨日一律 null', async () => {
  const store = await seeded()
  await store.putQuotes({ tradeDate: ASOF, capturedAt: NOW, amountByCode: { '510300': 4_100_000_000 } })
  const sameDay = await serviceOf(store).overview('3m')
  assert.equal(sameDay.quoteAsOf, ASOF)
  assert.equal(sameDay.etfs.find((item) => item.code === '510300').amount, 4_100_000_000)

  await store.putQuotes({ tradeDate: PREVIOUS, capturedAt: NOW, amountByCode: { '510300': 4_100_000_000 } })
  const stale = await serviceOf(store).overview('3m')
  assert.equal(stale.quoteAsOf, PREVIOUS)
  assert.equal(stale.etfs.find((item) => item.code === '510300').amount, null, '不同交易日不得把成交额标到 asOf')
  assert.equal(stale.etfs.find((item) => item.code === '510050').amount, null)
})

test('分位：当日/近5日/近20日各带样本数，样本不足 60 日时不给分位', async () => {
  const data = await serviceOf(await seeded()).overview('3m')
  for (const key of ['net', 'cum5', 'cum20']) {
    const entry = data.direction.percentile[key]
    assert.equal(typeof entry.n, 'number')
    assert.ok(entry.n >= 60, `${key} 样本 ${entry.n} 不足以给分位`)
    assert.ok(entry.pct === null || (entry.pct >= 0 && entry.pct <= 1), `${key} 分位越界：${entry.pct}`)
  }
  assert.equal(typeof data.direction.bp20, 'number', '20 日净额 ÷ 池规模应给 bp')
  // 结论句的日均：分母是真正参与累计的天数，够 20 天时就是 20。
  assert.equal(data.direction.avg20, Math.round(data.direction.net20 / 20), '日均 = 20 日累计 ÷ 20')
  for (const group of data.groups) assert.ok(group.percentile?.net !== undefined, '分指数表也要分位')
  for (const etf of data.etfs) assert.ok(etf.percentile?.net !== undefined, '单只行也要分位')

  const short = await serviceOf(await seeded({ dates: DATES.slice(-40) })).overview('3m')
  assert.equal(short.direction.percentile.net.pct, null)
  assert.ok(short.direction.percentile.net.n < 60)
})

test('底仓读模型：分母固定、锚定失效给文字状态、机构占比独立成列', async () => {
  const store = await seeded()
  const holders = await serviceOf(store, { holderCredential: async () => true }).holders()
  assert.equal(holders.available, true)
  assert.equal(holders.asOf, '2025-12-31')
  assert.equal(holders.institutionsAsOf, '2026-06-30')
  assert.deepEqual(holders.coverage, { n: 20, total: 20, missing: [] })

  const entry = holders.entries.find((item) => item.code === '510300')
  assert.equal(entry.reports.length, 2)
  const annual = entry.reports.find((item) => item.report === '2025-12-31')
  assert.equal(annual.holdShare, 735_100_000)
  assert.equal(annual.pct, 82.6, '报告期占比用报告日总份额算')
  assert.equal(annual.pctSource, 'total_share')
  assert.equal(entry.institutions.insPositionPct, 42)

  // 当日总份额 11.79 亿 > 年报持仓 7.35 亿 → 占比可算且分子固定。
  const expected = Math.round((735_100_000 / sharesAt(DATES.length - 1)) * 1000) / 10
  assert.equal(entry.current.pct, expected)
  assert.equal(entry.current.anchored, true)
  assert.equal(entry.current.note, null)

  // 把当日总份额压到年报持仓之下：必须停止计算占比，并给出「必然已减持」的状态。
  const small = await seeded()
  await small.putSeriesRows('510300', [[ASOF, 100_000_000, closeAt(DATES.length - 1)]])
  const shrunk = (await serviceOf(small).holders()).entries.find((item) => item.code === '510300')
  assert.equal(shrunk.current.pct, null)
  assert.equal(shrunk.current.anchored, false)
  assert.equal(shrunk.current.note, 'total_share_below_anchor')
})

test('底仓缺数据：未同步 / 缺密钥都显式给原因，不冒 0', async () => {
  const empty = await serviceOf(memoryStore(), { holderCredential: async () => false }).holders()
  assert.equal(empty.available, false)
  assert.equal(empty.reason, 'credential_missing')
  assert.deepEqual(empty.entries, [])

  const unsynced = await serviceOf(await seeded({ holders: false }), { holderCredential: async () => true }).holders()
  assert.equal(unsynced.available, false)
  assert.equal(unsynced.reason, 'not_synced')
  assert.equal(unsynced.coverage.missing.length, 20)

  // 有一半 ETF 没有年报持仓：整体仍可用，缺的进 missing，不写 0。
  const partial = memoryStore()
  for (const etf of POOL) await partial.putSeriesRows(etf.code, [[ASOF, 1_000_000_000, 4]])
  await partial.putCalibration({
    capturedAt: NOW,
    anchorReport: '2025-12-31',
    reason: null,
    totals: {},
    entries: POOL_CODES.slice(0, 10).map((code) => ({
      code,
      reports: [{ report: '2025-12-31', investShare: null, assetShare: null, holdShare: null, investRatePct: null, assetRatePct: null, ratePct: null }],
      institutions: { asOf: null, insPositionPct: null },
    })),
  })
  const some = await serviceOf(partial).holders()
  assert.equal(some.available, true)
  assert.equal(some.coverage.n, 10)
  assert.equal(some.entries.find((item) => item.code === POOL_CODES[0]).current.pct, null)
})

test('自检：一个市场整片份额两日不变时给出异常', async () => {
  const store = memoryStore()
  const last = DATES.length - 1
  for (const etf of POOL) {
    const frozen = etf.exchange === 'SH'
    const rows = DATES.map((date, index) => [date, frozen ? sharesAt(last) : sharesAt(index), closeAt(index)])
    await store.putSeriesRows(etf.code, rows)
  }
  const status = await serviceOf(store).status()
  assert.deepEqual(status.anomalies.map((item) => item.market), ['SH'])
  assert.equal(status.anomalies[0].date, ASOF)
  assert.equal(status.anomalies[0].reason, 'frozen_shares')
})

test('单只序列：缺披露日不跨缺口搭桥，顶部大数与最近 10 日表同口径', async () => {
  const dates = DATES.slice(-80)
  const gapPrevious = dates.length - 2
  const gapEarlier = dates.length - 6
  const store = memoryStore()
  for (const etf of POOL) {
    const rows = dates
      .filter((date, index) => !(etf.code === '510300' && (index === gapPrevious || index === gapEarlier)))
      .map((date, index) => [date, sharesAt(index), closeAt(index)])
    await store.putSeriesRows(etf.code, rows)
  }
  await withCalendar(store, dates)
  const single = await serviceOf(store).series('510300', '3m')
  const atGapPrevious = single.data.dates.indexOf(dates[gapPrevious])
  const atGapEarlier = single.data.dates.indexOf(dates[gapEarlier])
  assert.equal(single.data.net[atGapPrevious], null)
  assert.equal(single.data.net[atGapEarlier], null)
  assert.equal(single.data.net[atGapEarlier + 1], null, '缺口后的下一日不得用更早的份额搭桥')
  assert.equal(single.data.latest.net, single.data.net.at(-1), '顶部大数与序列末值必须同口径')
})

test('分指数分位：整组当天无成员披露时该日不进样本', async () => {
  const dates = DATES.slice(-80)
  const gap = dates[40]
  const groupCodes = POOL.filter((etf) => etf.index === INDEX_GROUPS[0].index).map((etf) => etf.code)
  const store = memoryStore()
  for (const etf of POOL) {
    const rows = dates
      .filter((date) => !(groupCodes.includes(etf.code) && date === gap))
      .map((date, index) => [date, sharesAt(index), closeAt(index)])
    await store.putSeriesRows(etf.code, rows)
  }
  await withCalendar(store, dates)
  const data = await serviceOf(store).overview('3m')
  // 缺披露当天和其后的前一个交易日无法配对，两天都不进样本。
  assert.equal(data.groups[0].percentile.net.n, 77)
  assert.equal(data.groups[1].percentile.net.n, 79)
})

test('一句话结论：日均分母只算真正有覆盖的交易日', async () => {
  const dates = DATES.slice(-12)
  const gap = dates[5]
  const store = memoryStore()
  for (const etf of POOL) {
    const rows = dates.filter((date) => date !== gap).map((date, index) => [date, sharesAt(index), closeAt(index)])
    await store.putSeriesRows(etf.code, rows)
  }
  await withCalendar(store, dates)
  const data = await serviceOf(store).overview('3m')
  // 缺口当天与次日无配对，11 个候选中只有 9 天真正参与累计。
  assert.equal(data.direction.avg20, Math.round(data.direction.net20 / 9))
})

test('底仓：同步过但底仓缓存缺失时报读取失败，未同步才报尚未同步', async () => {
  const store = await seeded({ holders: false })
  await store.putState({
    lastRunAt: NOW, lastTradeDate: ASOF,
    backfill: { from: DATES[0], to: ASOF, done: 1, total: 1 },
    gaps: [], revisions: 0, universe: [], pending: [], sources: [],
  })
  const holders = await serviceOf(store, { holderCredential: async () => true }).holders()
  assert.equal(holders.reason, 'upstream_failed')
})

test('分指数广度：分母用当日实际披露成员数，covered 随行返回', async () => {
  const store = memoryStore()
  const groupCodes = POOL.filter((etf) => etf.index === INDEX_GROUPS[0].index).map((etf) => etf.code)
  const dropped = new Set(groupCodes.slice(0, 2))
  for (const etf of POOL) {
    const rows = DATES
      .map((date, index) => ({ date, index, shares: sharesAt(index), close: closeAt(index) }))
      .filter((row) => !(dropped.has(etf.code) && row.date === ASOF))
      .map((row) => [row.date, row.shares, row.close])
    await store.putSeriesRows(etf.code, rows)
  }
  await withCalendar(store, DATES)
  const data = await serviceOf(store).overview('3m')
  const partial = data.groups.find((group) => group.index === INDEX_GROUPS[0].index)
  assert.equal(partial.count, 5)
  assert.equal(partial.covered, 3, '当天只披露 3 只时，广度分母应为 3 而不是 5')
  assert.ok(partial.inflow === null || partial.inflow <= partial.covered)
  const full = data.groups.find((group) => group.index === INDEX_GROUPS[1].index)
  assert.equal(full.covered, full.count)
})

test('时效判断：落后于已完成交易日才算陈旧，周末和夜间不误报', async () => {
  const store = memoryStore()
  const tuesday = Date.parse('2026-12-15T08:30:00+08:00')
  await store.putState({
    ...(await store.readState()),
    lastRunAt: tuesday - 16 * 3_600_000,
    lastTradeDate: '2026-12-11',
    calendar: ['2026-12-10', '2026-12-11', '2026-12-14'],
  })
  const service = createService({ store, sync: idleSync, now: () => tuesday })
  assert.equal((await service.status()).stale, true, '周一 12-14 已收盘，仍停在 12-11 应提示陈旧')
  await store.putState({ ...(await store.readState()), lastTradeDate: '2026-12-14' })
  assert.equal((await service.status()).stale, false, '已同步到最新已完成交易日不应提示陈旧')

  const saturday = Date.parse('2026-12-12T18:00:00+08:00')
  await store.putState({
    ...(await store.readState()),
    lastRunAt: saturday - 12 * 3_600_000,
    lastTradeDate: '2026-12-11',
    calendar: ['2026-12-10', '2026-12-11'],
  })
  const weekend = createService({ store, sync: idleSync, now: () => saturday })
  assert.equal((await weekend.status()).stale, false, '周末没有新交易日，不应按 8 小时墙钟误报')
})

test('底仓失败标记：service 原样透传 holdersFailed，供页面区分未披露与取数失败', async () => {
  const store = memoryStore()
  for (const etf of POOL) await store.putSeriesRows(etf.code, [[ASOF, 1_000_000_000, 4]])
  await store.putCalibration({
    capturedAt: NOW,
    anchorReport: '2025-12-31',
    reason: null,
    totals: {},
    entries: [
      { code: POOL_CODES[0], reports: [], institutions: { asOf: null, insPositionPct: null }, holdersFailed: true },
      { code: POOL_CODES[1], reports: [], institutions: { asOf: null, insPositionPct: null }, holdersFailed: false },
    ],
  })
  const holders = await serviceOf(store, { holderCredential: async () => true }).holders()
  assert.equal(holders.entries.find((entry) => entry.code === POOL_CODES[0]).holdersFailed, true)
  assert.equal(holders.entries.find((entry) => entry.code === POOL_CODES[1]).holdersFailed, false)
})

test('同步进行中：overview 报 backfilling，页面才会轮询进度并在收尾后自动刷新', async () => {
  const store = await seeded()
  const service = createService({
    store,
    sync: { snapshot: () => ({ running: true, phase: 'nav', progress: { done: 3, total: 9 }, lastError: null }) },
    now: () => NOW,
  })
  const data = await service.overview('3m')
  assert.equal(data.state, 'backfilling')
  assert.deepEqual(data.progress, { done: 3, total: 9 })
  const idle = await serviceOf(store).overview('3m')
  assert.equal(idle.state, 'ready')
})
