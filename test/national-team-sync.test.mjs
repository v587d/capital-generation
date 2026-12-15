import assert from 'node:assert/strict'
import test from 'node:test'

import { INDEX_GROUPS, POOL, POOL_BY_CODE } from '../national-team/etf-catalog.js'
import { HORIZON_DAYS, createSync, newListings, szseWindows } from '../national-team/sync.js'
import { emptyState } from '../national-team/store.js'
import { memoryStore, settle } from './national-team-harness.mjs'

const NOW = Date.parse('2026-12-01T10:00:00+08:00')
const CALENDAR = ['2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-30']
const CLOSE = { '2026-11-24': 4.0, '2026-11-25': 4.05, '2026-11-26': 4.1, '2026-11-27': 4.18, '2026-11-30': 4.183 }

/** Shares move by a per-code constant; `2026-11-30` is mutable so the revision path is testable. */
function sharesOn(date, code) {
  const base = 1_000_000_000 + Number(code.slice(-3)) * 1_000_000
  const day = { '2026-11-24': 0, '2026-11-25': 1_000_000, '2026-11-26': 2_000_000, '2026-11-27': 3_000_000, '2026-11-30': 4_000_000 }[date] ?? 0
  return base + day
}

function countingStore(store) {
  const writes = []
  return {
    writes,
    ...store,
    putSeriesRows(code, incoming) {
      writes.push({ code, rows: incoming.length })
      return store.putSeriesRows(code, incoming)
    },
  }
}

function fakeUpstream(overrides = {}) {
  const calendar = overrides.calendar ?? CALENDAR
  const calls = { sse: [], szse: [], closes: [], nav: [], quotes: 0, topHolders: [] }
  const ms = (date) => Date.parse(`${date}T00:00:00+08:00`)
  const upstream = {
    calls,
    async tradingCalendar() {
      return calendar
    },
    async sseSnapshot(date) {
      const target = date ?? calendar.at(-1)
      calls.sse.push(target)
      if (overrides.failSseDates?.includes(target)) throw new Error(`SSE down on ${target}`)
      if (overrides.emptySseDates?.includes(target)) return []
      return POOL.map((etf) => ({
        trade_date: target,
        fund_code: etf.code,
        fund_name: etf.name,
        shares: sharesOn(target, etf.code) + (overrides.shareDelta?.[`${target}|${etf.code}`] ?? 0),
      }))
    },
    async szseSnapshot() {
      return [{ trade_date: calendar.at(-1), fund_code: '159999', fund_name: 'A500ETF测试', shares: 1 }]
    },
    async szseHistory(code, start, end) {
      calls.szse.push({ code, start, end })
      if (overrides.szseHistory) return overrides.szseHistory(code, start, end)
      return {
        code,
        name: null,
        rows: calendar.filter((date) => date >= start && date <= end).map((date) => ({ trade_date: date, shares: sharesOn(date, code) })),
      }
    },
    async closes(thscode) {
      calls.closes.push(thscode)
      return new Map(calendar.map((date) => [date, CLOSE[date] ?? 4.2]))
    },
    async indexSeries() {
      return new Map(calendar.map((date) => [date, 4000 + calendar.indexOf(date)]))
    },
    async holdersCredential() {
      return overrides.credentialMissing !== true
    },
    async topHolders(thscode) {
      calls.topHolders.push(thscode)
      if (overrides.failHolders === true || overrides.failHoldersFor?.includes(thscode)) throw new Error('Fuyao 底仓接口不可用')
      return [
        { holder_name: '中央汇金投资有限责任公司', hold_share: 100_000, hold_rate_pct: 10, report_date_ms: ms('2025-12-31') },
        { holder_name: '中央汇金资产管理有限责任公司', hold_share: 50_000, hold_rate_pct: 5, report_date_ms: ms('2025-12-31') },
        { holder_name: '中央汇金投资有限责任公司', hold_share: 90_000, hold_rate_pct: 9, report_date_ms: ms('2024-12-31') },
        { holder_name: '某保险股份有限公司', hold_share: 1_000, hold_rate_pct: 0.1, report_date_ms: ms('2025-12-31') },
      ]
    },
    async institutions() {
      return [{ merge_scope: 'merged', report_date_ms: ms('2026-06-30'), ins_position: 42 }]
    },
    async navLatest(thscode) {
      calls.nav.push({ thscode, range: 'latest' })
      return [[calendar.at(-1), 4.2]]
    },
    async navRange(thscode) {
      calls.nav.push({ thscode, range: 'twoyear' })
      return calendar.map((date) => [date, 4.2])
    },
    async quotes(thscodes) {
      calls.quotes += 1
      return thscodes.map((thscode) => ({ code: thscode.slice(0, 6), tradeDate: calendar.at(-1), amountYuan: 1_000_000_000 }))
    },
  }
  return upstream
}

test('窗口切分：深交所单次查询不超过 183 天', () => {
  const dates = []
  for (let index = 0; index < 400; index += 1) {
    dates.push(new Date(Date.UTC(2025, 0, 1) + index * 86_400_000).toISOString().slice(0, 10))
  }
  const windows = szseWindows(dates)
  assert.ok(windows.length >= 3)
  for (const [start, end] of windows) {
    const span = (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000
    assert.ok(span <= 182, `${start}~${end} 跨 ${span} 天，超过 183 天上限`)
  }
  assert.equal(windows[0][0], dates[0])
  assert.equal(windows.at(-1)[1], dates.at(-1))
})

test('新上市：快照里没见过的代码进入待确认队列，池内代码不进', () => {
  const rows = [
    { fund_code: '999999', fund_name: '新A500ETF' },
    { fund_code: '510300', fund_name: '300ETF' },
    { fund_code: '888888', fund_name: '某债券ETF' },
  ]
  const pending = newListings(rows, new Set())
  assert.equal(pending[0].code, '999999', '名字命中宽基关键词的排在前面')
  assert.ok(pending.some((row) => row.code === '888888'))
  assert.equal(pending.some((row) => POOL_BY_CODE.has(row.code)), false)
  assert.deepEqual(newListings(rows, new Set(['999999'])).map((row) => row.code), ['888888'])
})

test('首次同步：写入池内全部代码、最后交易日与新上市队列，第二轮幂等且只重读最近两天', async () => {
  const store = memoryStore()
  const upstream = fakeUpstream()
  const sync = createSync({ store, upstream, now: () => NOW })
  sync.sync()
  await settle(sync)

  const state = await store.readState()
  assert.equal(state.lastTradeDate, CALENDAR.at(-1))
  assert.equal(state.backfill.to, CALENDAR.at(-1))
  assert.ok(state.revisions >= 0)
  assert.ok(state.pending.some((row) => row.code === '159999'), '深交所新代码应进入待确认队列')
  assert.ok(state.universe.includes('159999'))

  for (const etf of POOL) {
    const series = await store.readSeries(etf.code)
    assert.equal(series.rows.length, CALENDAR.length, `${etf.code} 应写满 ${CALENDAR.length} 个交易日`)
    assert.equal(series.rows.at(-1)[1], sharesOn(CALENDAR.at(-1), etf.code))
    assert.equal(series.rows.at(-1)[2], CLOSE[CALENDAR.at(-1)], `${etf.code} 收盘价应由 K 线补上`)
  }

  // Per trading day + one market-wide snapshot for the new-listing queue + one per annual report date
  // (fund total shares at 2024/2025 year-end, needed by 解释度).
  assert.equal(upstream.calls.sse.length, CALENDAR.length + 1 + 2, '第一轮按交易日逐日取 SSE 快照 + 全市场快照 + 两个报告日总份额')
  assert.equal(upstream.calls.sse[0], CALENDAR.at(-1), '首轮回补应从最新交易日开始，不是从一年前开始')
  upstream.calls.sse.length = 0
  sync.sync()
  await settle(sync)
  // Only the two most recent published sessions are re-read (newest first); older days are final.
  assert.deepEqual(upstream.calls.sse, ['2026-11-30', '2026-11-27'])
  const second = await store.readState()
  assert.equal(second.revisions, state.revisions, '未变化的重读不应记修订')
})

test('回补批量写：按交易日攒批，写入次数远少于逐日逐只', async () => {
  const store = countingStore(memoryStore())
  const sync = createSync({ store, upstream: fakeUpstream(), now: () => NOW })
  sync.sync()
  await settle(sync)

  const shCodes = POOL.filter((etf) => etf.exchange === 'SH').map((etf) => etf.code)
  const shWrites = store.writes.filter((write) => shCodes.includes(write.code))
  assert.equal(shWrites.length, shCodes.length, `${CALENDAR.length} 个交易日应攒成一批，而不是逐日写 ${shCodes.length * CALENDAR.length} 次`)
  for (const code of shCodes) {
    const rows = (await store.readSeries(code)).rows
    assert.equal(rows.length, CALENDAR.length)
    assert.equal(rows.at(-1)[1], sharesOn(CALENDAR.at(-1), code))
  }
})

test('SSE 写入失败：整批记缺口，已写入的代码保留，下一轮续跑补齐', async () => {
  const store = memoryStore()
  const shCodes = POOL.filter((etf) => etf.exchange === 'SH').map((etf) => etf.code)
  let failOnce = true
  const failingStore = {
    ...store,
    putSeriesRows(code, incoming) {
      if (failOnce && code === shCodes[0]) {
        failOnce = false
        throw new Error('storage down')
      }
      return store.putSeriesRows(code, incoming)
    },
  }
  const sync = createSync({ store: failingStore, upstream: fakeUpstream(), now: () => NOW })
  sync.sync()
  await settle(sync)
  const first = await store.readState()
  assert.ok(first.gaps.some((gap) => gap.reason === 'fetch_failed'), '写入失败不能静默吞掉')
  assert.equal((await store.readSeries(shCodes[0])).rows.length, 0)

  sync.sync()
  await settle(sync)
  for (const code of shCodes) assert.equal((await store.readSeries(code)).rows.length, CALENDAR.length)
})

test('陈旧缺口：数据已落库后不再显示，整日缺口按 SH 全量判定', async () => {
  const store = memoryStore()
  const staleDate = CALENDAR[0]
  const shCodes = POOL.filter((etf) => etf.exchange === 'SH').map((etf) => etf.code)
  const state = emptyState()
  state.lastRunAt = NOW - 1000
  state.lastTradeDate = CALENDAR.at(-1)
  state.calendar = CALENDAR
  state.gaps = [
    { code: '*', date: staleDate, reason: 'no_snapshot' },
    { code: '510300', date: staleDate, reason: 'not_in_snapshot' },
  ]
  await store.putState(state)
  // Seed every SH code so the stale date is no longer requested this run: only the resolution
  // check can drop these gaps.
  for (const code of shCodes) await store.putSeriesRows(code, [[staleDate, sharesOn(staleDate, code), null]])

  const sync = createSync({ store, upstream: fakeUpstream(), now: () => NOW })
  sync.sync()
  await settle(sync)
  const next = await store.readState()
  assert.equal(next.gaps.length, 0, `已落库的日期不应再显示缺口：${JSON.stringify(next.gaps)}`)
})

test('陈旧缺口：超出最后已披露日的缺口日也会重试，拿到数据后清除', async () => {
  const store = memoryStore()
  const gapDate = CALENDAR.at(-1)
  const state = emptyState()
  state.lastRunAt = NOW - 1000
  state.lastTradeDate = CALENDAR[0]
  state.calendar = CALENDAR
  state.gaps = [{ code: '*', date: gapDate, reason: 'no_snapshot' }]
  await store.putState(state)

  const upstream = fakeUpstream()
  const sync = createSync({ store, upstream, now: () => NOW })
  sync.sync()
  await settle(sync)
  assert.ok(upstream.calls.sse.includes(gapDate), '超出 cutoff 的缺口日也应重试')
  const next = await store.readState()
  assert.equal(next.gaps.some((gap) => gap.date === gapDate), false, `补到数据后缺口应清除：${JSON.stringify(next.gaps)}`)
})

test('整日缺口：SH 只补了一部分时不清除，避免半写入被当成已恢复', async () => {
  const store = memoryStore()
  const staleDate = CALENDAR[0]
  const state = emptyState()
  state.lastRunAt = NOW - 1000
  state.lastTradeDate = CALENDAR.at(-1)
  state.calendar = CALENDAR
  state.gaps = [{ code: '*', date: staleDate, reason: 'no_snapshot' }]
  await store.putState(state)
  await store.putSeriesRows('510300', [[staleDate, sharesOn(staleDate, '510300'), null]])
  const upstream = fakeUpstream()
  const original = upstream.sseSnapshot
  upstream.sseSnapshot = (date) => date === staleDate
    ? original(date).then((rows) => rows.filter((row) => row.fund_code === '510300'))
    : original(date)

  const sync = createSync({ store, upstream, now: () => NOW })
  sync.sync()
  await settle(sync)
  const next = await store.readState()
  assert.ok(next.gaps.some((gap) => gap.date === staleDate), '只有一只补上时，整日缺口仍应保留')
})

test('快照偶发空读：重试一次拿到数据，不记 no_snapshot 缺口', async () => {
  const store = memoryStore()
  const upstream = fakeUpstream()
  const target = CALENDAR.at(-1)
  const original = upstream.sseSnapshot
  let callsForTarget = 0
  upstream.sseSnapshot = async (date) => {
    if (date === target) callsForTarget += 1
    if (date === target && callsForTarget === 1) return []
    return original(date)
  }
  const sync = createSync({ store, upstream, now: () => NOW })
  sync.sync()
  await settle(sync)
  assert.equal(callsForTarget, 2, '空读应重试一次')
  const state = await store.readState()
  assert.equal(state.gaps.some((gap) => gap.reason === 'no_snapshot'), false, '瞬时空读不应记缺口')
  assert.equal((await store.readSeries('510300')).rows.some((row) => row[0] === target), true)
})

test('新交易日推进：日历出现周一后 cutoff 不得被旧的 lastTradeDate 钉住', async () => {
  const store = memoryStore()
  const tuesday = Date.parse('2026-12-15T08:30:00+08:00')
  const calendar = ['2026-12-10', '2026-12-11', '2026-12-14']
  const prior = emptyState()
  prior.lastRunAt = tuesday - 16 * 3_600_000
  prior.lastTradeDate = '2026-12-11'
  prior.calendar = ['2026-12-10', '2026-12-11']
  await store.putState(prior)
  for (const etf of POOL) {
    await store.putSeriesRows(etf.code, [
      ['2026-12-10', sharesOn('2026-12-10', etf.code), 4.1],
      ['2026-12-11', sharesOn('2026-12-11', etf.code), 4.2],
    ])
  }
  const upstream = fakeUpstream({ calendar })
  const sync = createSync({ store, upstream, now: () => tuesday })
  sync.sync()
  await settle(sync)

  assert.ok(upstream.calls.sse.includes('2026-12-14'), `周一已收盘且已披露，必须请求 12-14：${JSON.stringify(upstream.calls.sse)}`)
  const state = await store.readState()
  assert.equal(state.lastTradeDate, '2026-12-14', '同步后 lastTradeDate 必须推进到最新已披露交易日')
  assert.equal((await store.readSeries('510300')).rows.at(-1)[0], '2026-12-14')
  assert.equal((await store.readSeries('159919')).rows.at(-1)[0], '2026-12-14')
  assert.equal(state.gaps.some((gap) => gap.date === '2026-12-14'), false)
})

test('深市缺口：未返回的交易日进 gaps，补到数据后自动清除', async () => {
  const store = memoryStore()
  const target = CALENDAR.at(-1)
  const szCode = POOL.find((etf) => etf.exchange === 'SZ').code
  const upstream = fakeUpstream({
    szseHistory: async (code, start, end) => ({
      code,
      name: null,
      rows: CALENDAR
        .filter((date) => date >= start && date <= end)
        .filter((date) => !(code === szCode && date === target))
        .map((date) => ({ trade_date: date, shares: sharesOn(date, code) })),
    }),
  })
  const sync = createSync({ store, upstream, now: () => NOW })
  sync.sync()
  await settle(sync)
  const first = await store.readState()
  assert.ok(first.gaps.some((gap) => gap.code === szCode && gap.date === target && gap.reason === 'not_disclosed'),
    `深交所未返回的日期应进缺口：${JSON.stringify(first.gaps)}`)

  upstream.szseHistory = async (code, start, end) => ({
    code,
    name: null,
    rows: CALENDAR
      .filter((date) => date >= start && date <= end)
      .map((date) => ({ trade_date: date, shares: sharesOn(date, code) })),
  })
  sync.sync()
  await settle(sync)
  const second = await store.readState()
  assert.equal(second.gaps.some((gap) => gap.code === szCode && gap.date === target), false, '补到数据后缺口应清除')
})

test('底仓单只失败：标记 holdersFailed，下轮同步会重试而不是等 24h', async () => {
  const store = memoryStore()
  const upstream = fakeUpstream({ failHoldersFor: ['510300.SH'] })
  const sync = createSync({ store, upstream, now: () => NOW })
  sync.sync()
  await settle(sync)
  const calibration = await store.readCalibration()
  const failed = calibration.entries.find((entry) => entry.code === '510300')
  assert.equal(failed.holdersFailed, true)
  assert.equal(calibration.entries.find((entry) => entry.code === '510050').holdersFailed, false)
  assert.equal(upstream.calls.topHolders.length, POOL.length)
  const retryAt = NOW + 60_000
  const retry = createSync({ store, upstream: fakeUpstream(), now: () => retryAt })
  retry.sync()
  await settle(retry)
  const next = await store.readCalibration()
  assert.equal(next.entries.find((entry) => entry.code === '510300').holdersFailed, false, '失败项下一轮应重取成功')
})

test('跨周末：周一重读周五盘后预估并记修订，今日未披露不请求也不记缺口', async () => {
  const store = memoryStore()
  const monday = Date.parse('2026-12-07T10:00:00+08:00')
  const calendar = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-07']
  const calls = []
  let confirmed = false
  const upstream = {
    calls,
    async tradingCalendar() { return calendar },
    async sseSnapshot(date) {
      const target = date ?? '2026-12-04'
      calls.push(target)
      if (target === '2026-12-07') return []
      return POOL.map((etf) => ({
        fund_code: etf.code,
        fund_name: etf.name,
        shares: 1_000_000_000 + (confirmed && target === '2026-12-04' && etf.code === '510300' ? 500_000 : 0),
      }))
    },
    async szseSnapshot() { return [] },
    async szseHistory() { return { rows: [] } },
    async closes() { return new Map() },
    async indexSeries() { return new Map() },
    async holdersCredential() { return false },
    async topHolders() { return [] },
    async institutions() { return [] },
    async navLatest() { return [] },
    async navRange() { return [] },
    async quotes() { return [] },
  }
  await store.putState({
    lastRunAt: monday - 3_600_000,
    lastTradeDate: '2026-12-04',
    backfill: { from: '2026-12-01', to: '2026-12-04', done: 10, total: 10 },
    gaps: [], revisions: 0, universe: [], pending: [], sources: [],
  })
  for (const etf of POOL) await store.putSeriesRows(etf.code, [['2026-12-04', 1_000_000_000, 4]])

  const sync = createSync({ store, upstream, now: () => monday })
  confirmed = true
  sync.sync()
  await settle(sync)

  const state = await store.readState()
  assert.equal((await store.readSeries('510300')).rows.at(-1)[1], 1_000_500_000, '周五预估值应在周一被确认')
  assert.equal(state.revisions, 1)
  assert.equal(calls.includes('2026-12-07'), false, '不应请求尚未披露的今天')
  assert.ok(state.gaps.every((gap) => gap.date !== '2026-12-07'), '未披露的今天不应记缺口')
  assert.equal(state.backfill.to, '2026-12-04')
})

test('修订：预估值被交易所改成另一份时记一次修订，而不是静默覆盖', async () => {
  const store = memoryStore()
  const upstream = fakeUpstream()
  const sync = createSync({ store, upstream, now: () => NOW })
  sync.sync()
  await settle(sync)
  const before = (await store.readSeries('510300')).rows.at(-1)
  const stateBefore = await store.readState()

  upstream.sseSnapshot = ((original) => async (date) => {
    const rows = await original(date)
    const target = date ?? CALENDAR.at(-1)
    return rows.map((row) => (target === CALENDAR.at(-1) && row.fund_code === '510300' ? { ...row, shares: row.shares + 500_000 } : row))
  })(upstream.sseSnapshot)
  sync.sync()
  await settle(sync)
  const after = (await store.readSeries('510300')).rows.at(-1)
  assert.equal(after[1], before[1] + 500_000)
  const stateAfter = await store.readState()
  assert.ok(stateAfter.revisions > stateBefore.revisions, '修订计数必须增加')
})

test('上游失败：连续失败记入 gaps 与 sources，不抛到装配层，也不把缺口填成 0', async () => {
  const store = memoryStore()
  const upstream = fakeUpstream({ failSseDates: CALENDAR })
  const sync = createSync({ store, upstream, now: () => NOW })
  sync.sync()
  await settle(sync)
  const state = await store.readState()
  const snapshot = sync.snapshot()
  assert.ok(snapshot.lastError === null || typeof snapshot.lastError === 'string')
  assert.ok(state.gaps.length > 0, '失败日期应进入缺口列表')
  assert.ok(state.gaps.every((gap) => gap.reason === 'fetch_failed' || gap.reason === 'no_snapshot'))
  const series = await store.readSeries('510300')
  assert.equal(series.rows.length, 0, '失败不得写入 0 份额')
  assert.ok(state.sources.some((source) => source.name === 'sse'), '失败状态要按来源记录')
})

test('ensureFresh：存储新鲜时跳过，回补未完成时重新开跑', async () => {
  const store = memoryStore()
  const sync = createSync({ store, upstream: fakeUpstream(), now: () => NOW })
  const first = await sync.ensureFresh()
  assert.equal(first.skipped, false)
  await settle(sync)
  const second = await sync.ensureFresh()
  assert.equal(second.skipped, true)

  const state = await store.readState()
  await store.putState({ ...state, backfill: { ...state.backfill, done: 0, total: 10 } })
  const third = await sync.ensureFresh()
  assert.equal(third.skipped, false, '回补未完成时下一层应续跑')
  await settle(sync)
})

test('观察池：20 只、指数分组齐全、代码唯一且后缀与交易所一致', () => {
  assert.equal(POOL.length, 20)
  assert.equal(new Set(POOL.map((etf) => etf.code)).size, POOL.length)
  for (const etf of POOL) {
    const expected = /^(5|6)/.test(etf.code) ? 'SH' : 'SZ'
    assert.equal(etf.exchange, expected, `${etf.code} 交易所后缀不符`)
  }
  for (const group of INDEX_GROUPS) {
    assert.ok(POOL.some((etf) => etf.index === group.index), `指数组 ${group.index} 没有成员`)
  }
  assert.equal(HORIZON_DAYS, 252)
})

test('底仓：一轮写入汇金两户合并、机构占比与两个报告日总份额', async () => {
  const store = memoryStore()
  const upstream = fakeUpstream()
  const sync = createSync({ store, upstream, now: () => NOW })
  sync.sync()
  await settle(sync)

  const calibration = await store.readCalibration()
  assert.ok(calibration !== null, '底仓数据必须落库')
  assert.equal(calibration.anchorReport, '2025-12-31')
  assert.equal(calibration.reason, null)
  const entry = calibration.entries.find((item) => item.code === '510300')
  const annual = entry.reports.find((item) => item.report === '2025-12-31')
  assert.equal(annual.investShare, 1_000_000_000, '万份 ×10000 = 份')
  assert.equal(annual.assetShare, 500_000_000)
  assert.equal(annual.holdShare, 1_500_000_000)
  assert.equal(entry.institutions.insPositionPct, 42)
  assert.equal(calibration.totals['2025-12-31']['510300'], sharesOn('2025-12-31', '510300'), '报告日总份额来自当日交易所快照')
  assert.equal(calibration.totals['2024-12-31']['510300'], sharesOn('2024-12-31', '510300'))
  // 保险户与 2022 年报不进底仓。
  assert.equal(entry.reports.length, 2)
  assert.equal(entry.reports.some((item) => item.report === '2022-12-31'), false)
})

test('净值：首轮拉两年区间回补，第二轮已覆盖到最新日就不再请求', async () => {
  const store = memoryStore()
  const upstream = fakeUpstream()
  const sync = createSync({ store, upstream, now: () => NOW })
  sync.sync()
  await settle(sync)
  assert.equal(upstream.calls.nav.length, POOL.length)
  assert.equal(upstream.calls.nav.every((call) => call.range === 'twoyear'), true, '首轮回补要一次拿够两年')
  const nav = await store.readAllNav()
  assert.equal(nav.size, POOL.length)
  assert.deepEqual(nav.get('510300').rows.at(-1), [CALENDAR.at(-1), 4.2])

  sync.sync()
  await settle(sync)
  assert.equal(upstream.calls.nav.length, POOL.length, '已有最新净值时不再发请求')
})

test('成交额：盘中快照不落库，收盘后才覆盖，且只保留一个交易日', async () => {
  const intraday = fakeUpstream()
  intraday.quotes = async () => POOL.map((etf) => ({ code: etf.code, tradeDate: '2026-12-01', amountYuan: 5_000_000_000 }))
  const morningStore = memoryStore()
  const morning = createSync({ store: morningStore, upstream: intraday, now: () => NOW })
  morning.sync()
  await settle(morning)
  assert.equal(await morningStore.readQuotes(), null, '盘中半天成交额不得当成当日完整值')

  const eveningAt = Date.parse('2026-12-01T20:00:00+08:00')
  const eveningStore = memoryStore()
  const evening = createSync({ store: eveningStore, upstream: fakeUpstream(), now: () => eveningAt })
  evening.sync()
  await settle(evening)
  const quotes = await eveningStore.readQuotes()
  assert.equal(quotes.tradeDate, CALENDAR.at(-1))
  assert.equal(quotes.amountByCode['510300'], 1_000_000_000)
})

test('缺凭据：跳过底仓与净值两段，不产生整片必然失败的请求', async () => {
  const store = memoryStore()
  const upstream = fakeUpstream({ credentialMissing: true })
  const sync = createSync({ store, upstream, now: () => NOW })
  sync.sync()
  await settle(sync)
  assert.equal(upstream.calls.topHolders.length, 0, '没有 Fuyao 密钥时不应逐只试底仓')
  assert.equal(upstream.calls.nav.length, 0, '没有 Fuyao 密钥时不应逐只试净值')
  assert.equal(await store.readCalibration(), null)
  assert.equal(upstream.calls.quotes, 1, '成交额走腾讯公开快照，不依赖密钥')
})

test('升级后首次打开：存储虽新鲜但底仓/净值缓存为空时仍补一次', async () => {
  const store = memoryStore()
  const sync = createSync({ store, upstream: fakeUpstream(), now: () => NOW })
  // 模拟 P1 留下的「刚刚同步过、但没有 P2 缓存」的存储。
  await store.putState({ ...emptyState(), lastRunAt: NOW, lastTradeDate: CALENDAR.at(-1), backfill: { from: CALENDAR[0], to: CALENDAR.at(-1), done: 10, total: 10 } })
  const first = await sync.ensureFresh()
  assert.equal(first.skipped, false, '没有底仓/净值缓存时必须补一次')
  await settle(sync)
  const second = await sync.ensureFresh()
  assert.equal(second.skipped, true, 'P2 缓存补齐后回到 8 小时窗口判断')
})
