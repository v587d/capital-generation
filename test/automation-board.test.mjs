import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createAutomationStore } from '../automation/store.js'
import { createBoardService, BoardError, todoEvidenceText, todoSourceText } from '../automation/board.js'
import { TODO_DECISION_CONFIRMED_DAYS } from '../automation/defaults.js'
import { tradingCalendar } from '../automation/calendar.js'
import { BUILTIN_TASK_ICONS } from '../automation/task-icons.js'
import { createFakeDomain } from './automation-harness.mjs'

const NOW = Date.parse('2026-11-04T02:00:00Z')
const TZ = 'Asia/Shanghai'
const PLAIN = '昨晚美国科技股继续下跌，市场怕的是它们之前涨得太贵。国内出了稳市场的新办法，但真正买股票的钱还没进来。今天开盘先看科技股能不能止跌，不然大盘还会被它们拖着走。'

async function makeStore() {
  const fake = createFakeDomain()
  const store = createAutomationStore({
    openDomain: async () => fake.domain,
    profile: { name: 'web' },
    now: () => NOW,
    calendar: tradingCalendar,
  })
  return { fake, store }
}

async function makeTask(store, overrides = {}) {
  const record = await store.createTask({
    title: '早间资讯',
    instruction: '给出结论',
    category: 'news',
    trigger: { kind: 'schedule', cadence: 'daily', time: '08:00', timezone: TZ, tradingDaysOnly: true },
    ...overrides,
  })
  return store.getTask(record.id)
}

async function addBrief(store, task, options = {}) {
  const run = await store.createRun({
    taskId: task.id,
    taskTitle: task.title,
    trigger: options.trigger ?? 'manual',
    occurrenceKey: `manual-${options.key ?? Math.random()}`,
    status: options.status ?? 'succeeded',
    sessionId: options.sessionId ?? `session-${options.key ?? Math.random()}`,
  })
  const finishedAt = options.finishedAt ?? '2026-11-04T00:40:32.876Z'
  await store.updateRun(run.id, { finishedAt, durationMs: 60_000 })
  if (options.status === undefined || options.status === 'succeeded') {
    await store.createBrief({ runId: run.id, taskId: task.id, sessionId: run.sessionId })
    await store.updateBrief(run.id, {
      status: 'ready',
      headline: options.headline ?? '科技股又跌了，救兵还没到',
      plain: PLAIN,
      items: options.items ?? [],
      stocks: options.stocks ?? [],
      gaps: options.gaps ?? [],
      coverage: 'full',
      generatedAt: finishedAt,
    })
  }
  return store.getRun(run.id)
}

function boardService(store, asks, options = {}) {
  return createBoardService({
    store,
    asks,
    scheduler: {
      status: () => ({ state: 'active', calendar: { available: true, coverageDays: 420 } }),
      displayNext: (task) => ({ kind: 'occurrence', scheduledFor: '2026-11-05T00:00:00.000Z', taskId: task.id }),
    },
    now: () => NOW,
    ...options,
  })
}

test('看板空态只看 brief；历史成功运行不补卡片', async () => {
  const { store } = await makeStore()
  const task = await makeTask(store)
  await store.createRun({
    taskId: task.id,
    taskTitle: task.title,
    trigger: 'manual',
    occurrenceKey: 'history-only',
    status: 'succeeded',
    sessionId: 'session-history',
  })
  const board = await boardService(store).board({ days: '14', tz: TZ })
  assert.equal(board.empty, true)
  assert.deepEqual(board.cards, [])
  assert.equal(board.stats.briefs, 0)
})

test('卡片只含有 brief 的成功运行；顶部统计/TODO/雷达/缺口都从 brief 聚合', async () => {
  const { store } = await makeStore()
  const task = await makeTask(store)
  const item = {
    kind: 'confirm',
    title: '指南针持仓标记是否仍有效',
    detail: '自报 100%，已 26 天未更新',
    symbol: '300803.SZ',
    dueLabel: '尽快',
    sourceQuote: '自选清单里 300803.SZ 指南针标记为持仓、占比 100%',
  }
  for (let index = 0; index < 5; index += 1) {
    await addBrief(store, task, {
      key: `repeat-${index}`,
      finishedAt: `2026-11-0${index < 3 ? 3 : 4}T0${index}:40:32.876Z`,
      items: [item],
      stocks: [{ symbol: '300803.SZ', name: '指南针', roles: index === 0 ? ['holding'] : ['risk'], note: '放量滞涨' }],
      gaps: [{
        kind: 'capability',
        topic: '港股成交额',
        detail: '数据源没有该字段；不是本次取数失败。',
        sourceQuote: '港股主板成交额没有数据源口径',
      }],
    })
  }
  const board = await boardService(store).board({ days: '14', tz: TZ })
  assert.equal(board.empty, false)
  assert.equal(board.cards.length, 5)
  assert.equal(board.todos.length, 1, '5 次运行提到同一持仓确认只保留 1 条')
  assert.equal(board.todos[0].seenCount, 5)
  assert.equal(board.todos[0].sources.length, 5)
  assert.equal(board.stocks.length, 1)
  assert.deepEqual(board.stocks[0].roles, ['holding', 'risk'])
  assert.equal(board.stocks[0].todoCount, 1)
  assert.equal(board.stocks[0].items.length, 1, '个股计数与展开条目共用同一份列表')
  assert.equal(board.gaps.length, 1)
  assert.equal(board.gaps[0].seenCount, 5)
  assert.equal(board.stocks[0].firstSeenAt, '2026-11-03T00:40:32.876Z', '个股新增按首次出现时间判断')
  assert.equal(board.gaps[0].firstSeenAt, '2026-11-03T00:40:32.876Z', '缺口新增按首次出现时间判断')
  assert.deepEqual(board.stats, {
    briefs: 5,
    briefsToday: 2,
    todos: 1,
    stocks: 1,
    stocksNewToday: 0,
    gaps: 1,
    gapsNewToday: 0,
    issues7d: 0,
    issuesToday: 0,
  })
})

test('合并 TODO 的来源列表按运行全部保留，不按 5 条截断', async () => {
  const { store } = await makeStore()
  const task = await makeTask(store)
  const item = {
    kind: 'confirm',
    title: '指南针持仓标记是否仍有效',
    symbol: '300803.SZ',
    dueLabel: '尽快',
    sourceQuote: '自选清单里 300803.SZ 指南针标记为持仓、占比 100%',
  }
  for (let index = 0; index < 6; index += 1) {
    await addBrief(store, task, {
      key: `source-${index}`,
      sessionId: `session-source-${index}`,
      finishedAt: `2026-11-03T0${index}:40:32.876Z`,
      items: [item],
    })
  }
  const board = await boardService(store).board({ days: '14', tz: TZ })
  assert.equal(board.todos.length, 1)
  assert.equal(board.todos[0].seenCount, 6)
  assert.equal(board.todos[0].sources.length, 6, '「N 次运行提到」必须与来源行数一致，不能只留 5 条')
  assert.equal(board.todos[0].sources[0].sessionId, 'session-source-5', '最新一次运行排在最前')
  assert.equal(board.todos[0].sources[5].sessionId, 'session-source-0')
})

test('顶部统计区分今天与总量：简报、个股/缺口新增、今日运行异常', async () => {
  const { store } = await makeStore()
  const task = await makeTask(store)
  const gap = (topic) => ({
    kind: 'capability',
    topic,
    detail: '换时间窗也取不到。',
    sourceQuote: '数据源没有该字段',
  })
  await addBrief(store, task, {
    key: 'stats-old',
    finishedAt: '2026-11-03T00:40:32.876Z',
    stocks: [{ symbol: '300803.SZ', name: '指南针', roles: ['holding'] }],
    gaps: [gap('港股成交额')],
  })
  await addBrief(store, task, {
    key: 'stats-today',
    finishedAt: '2026-11-04T00:40:32.876Z',
    stocks: [
      { symbol: '300803.SZ', name: '指南针', roles: ['holding'] },
      { symbol: '00700.HK', name: '腾讯控股', roles: ['watch'] },
    ],
    gaps: [gap('港股成交额'), gap('北向资金')],
  })
  const failed = await store.createRun({
    taskId: task.id,
    taskTitle: task.title,
    trigger: 'manual',
    occurrenceKey: 'stats-failed-today',
    status: 'failed',
    sessionId: 'session-stats-failed',
  })
  await store.updateRun(failed.id, { finishedAt: '2026-11-04T01:00:00.000Z' })

  const board = await boardService(store).board({ days: '14', tz: TZ })
  assert.equal(board.stats.briefs, 2)
  assert.equal(board.stats.briefsToday, 1, '今天简报只数今天的成功运行')
  assert.equal(board.stats.stocks, 2)
  assert.equal(board.stats.stocksNewToday, 1, '新增只数首次出现就在今天的个股')
  assert.equal(board.stats.gaps, 2)
  assert.equal(board.stats.gapsNewToday, 1, '新增只数首次出现就在今天的缺口')
  assert.equal(board.stats.issues7d, 1)
  assert.equal(board.stats.issuesToday, 1, '今天运行异常只看今天的失败运行')
})

test('个股雷达合并带与不带交易所后缀的同一代码，跟进条目也按同一标的计数', async () => {
  const { store } = await makeStore()
  const task = await makeTask(store)
  await addBrief(store, task, {
    key: 'alias-bare',
    finishedAt: '2026-11-03T00:40:32.876Z',
    items: [{
      kind: 'verify',
      title: '指南针能否站回 44.01',
      symbol: '300803',
      trigger: '收盘价站回 44.01',
      dueAt: '2026-11-07',
      sourceQuote: '指南针 300803 跌破 44.01 且成交额不低于 12.66 亿，才确认修复。',
    }],
    stocks: [{ symbol: '300803', name: '指南针', roles: ['watch', 'risk'], note: '无后缀写法' }],
  })
  await addBrief(store, task, {
    key: 'alias-suffixed',
    finishedAt: '2026-11-04T00:40:32.876Z',
    items: [{
      kind: 'confirm',
      title: '指南针持仓标记是否仍有效',
      symbol: '300803.SZ',
      dueLabel: '尽快',
      sourceQuote: '自选清单里 300803.SZ 指南针标记为持仓、占比 100%',
    }],
    stocks: [{ symbol: '300803.SZ', name: '指南针', roles: ['holding', 'event'], note: '带后缀写法' }],
  })
  const board = await boardService(store).board({ days: '14', tz: TZ })
  assert.equal(board.stocks.length, 1, '300803 与 300803.SZ 必须是同一只')
  assert.equal(board.stocks[0].symbol, '300803.SZ', '展示优先保留带交易所后缀的写法')
  assert.equal(board.stocks[0].symbolKey, '300803.SZ')
  assert.deepEqual(board.stocks[0].roles, ['holding', 'risk', 'event', 'watch'])
  assert.equal(board.stocks[0].note, '带后缀写法', '说明取最近一次运行')
  assert.equal(board.stocks[0].todoCount, 2, '两种写法的待跟进事项都归到同一只个股')
  assert.equal(board.stocks[0].items.length, 2, '计数必须等于展开条目数')
  assert.deepEqual(board.todos.map((item) => item.symbolKey), ['300803.SZ', '300803.SZ'], '待跟进事项也要带上规范化后的标的键')
  assert.equal(board.stats.stocks, 1)
})

test('个股跟进数始终等于展开条目数，且 TODO 面板不按条数截断', async () => {
  const { store } = await makeStore()
  const task = await makeTask(store)
  for (let batch = 0; batch < 10; batch += 1) {
    const items = Array.from({ length: 6 }, (_, index) => {
      const number = batch * 6 + index
      return {
        kind: 'track',
        title: `跟踪事项 ${number}`,
        symbol: '300803.SZ',
        sourceQuote: `指南针 300803.SZ 跟踪事项 ${number}`,
      }
    })
    await addBrief(store, task, {
      key: `stock-items-${batch}`,
      finishedAt: `2026-11-04T00:40:${String(batch).padStart(2, '0')}.000Z`,
      items,
      stocks: [{ symbol: '300803.SZ', name: '指南针', roles: ['watch'] }],
    })
  }
  const board = await boardService(store).board({ days: '14', tz: TZ })
  assert.equal(board.todos.length, 60, 'TODO 面板回全部条目，不设条数上限')
  assert.equal(board.stocks[0].todoCount, 60, '个股计数覆盖该标的的全部待跟进事项')
  assert.equal(board.stocks[0].items.length, 60, '个股展开条目与计数一致，覆盖全量')
  assert.ok(board.stocks[0].items.every((item) => typeof item.sessionId === 'string' && item.sessionId.length > 0), '每条都带来源 session')
})

test('数据缺口不按条数截断，面板拿回全部聚合', async () => {
  const { store } = await makeStore()
  const task = await makeTask(store)
  const gaps = Array.from({ length: 25 }, (_, index) => ({
    kind: 'capability',
    topic: `能力缺口 ${index + 1}`,
    detail: '数据源没有该字段。',
    sourceQuote: '数据源没有该字段',
  }))
  await addBrief(store, task, { key: 'gap-cap', gaps })
  const board = await boardService(store).board({ days: '14', tz: TZ })
  assert.equal(board.gaps.length, 25, '服务端不再截到 20 条')
  assert.equal(board.stats.gaps, 25)
})

test('个股雷达不把不同市场的同数字代码合并', async () => {
  const { store } = await makeStore()
  const task = await makeTask(store)
  await addBrief(store, task, {
    key: 'market-split',
    stocks: [
      { symbol: '000001.SS', name: '上证指数', roles: ['watch'] },
      { symbol: '000001.SZ', name: '平安银行', roles: ['holding'] },
      { symbol: '000001', name: '平安银行', roles: ['risk'] },
    ],
  })
  const board = await boardService(store).board({ days: '14', tz: TZ })
  assert.equal(board.stocks.length, 2, '000001.SS 与 000001.SZ 是不同市场')
  assert.deepEqual(board.stocks.map((stock) => stock.symbolKey).sort(), ['000001.SH', '000001.SZ'])
  const shenzhen = board.stocks.find((stock) => stock.symbolKey === '000001.SZ')
  assert.equal(shenzhen.symbol, '000001.SZ')
  assert.deepEqual(shenzhen.roles, ['holding', 'risk'], '不带后缀的深市代码与 .SZ 合并')
})

test('个股雷达超过 12 只仍返回完整列表，供前端默认 12 条后展开', async () => {
  const { store } = await makeStore()
  const task = await makeTask(store)
  const stocks = Array.from({ length: 15 }, (_, index) => ({
    symbol: `6000${String(index).padStart(2, '0')}.SH`,
    name: `测试股${index}`,
    roles: [index % 2 === 0 ? 'holding' : 'watch'],
  }))
  await addBrief(store, task, { key: 'many-stocks-a', stocks: stocks.slice(0, 8) })
  await addBrief(store, task, { key: 'many-stocks-b', finishedAt: '2026-11-04T03:40:32.876Z', stocks: stocks.slice(8) })
  const board = await boardService(store).board({ days: '14', tz: TZ })
  assert.equal(board.stocks.length, 15)
  assert.equal(board.stats.stocks, 15)
})

test('个股动态按自选面板排序：持仓 → 其余自选（面板顺序）→ 其他（最近提到倒序）', async () => {
  const { store } = await makeStore()
  const task = await makeTask(store)
  await addBrief(store, task, {
    key: 'tier-old',
    finishedAt: '2026-11-03T00:40:32.876Z',
    stocks: [
      { symbol: '601318.SH', name: '中国平安', roles: ['watch'] },
      { symbol: '600519.SH', name: '贵州茅台', roles: ['watch'] },
      { symbol: '300803.SZ', name: '指南针', roles: ['holding'] },
    ],
  })
  await addBrief(store, task, {
    key: 'tier-new',
    finishedAt: '2026-11-04T00:40:32.876Z',
    stocks: [
      { symbol: '000001.SZ', name: '平安银行', roles: ['risk'] },
      { symbol: '00700.HK', name: '腾讯控股', roles: ['watch'] },
      { symbol: '601318.SH', name: '中国平安', roles: ['watch'] },
    ],
  })
  const rows = [
    { thscode: '600519.SH', name: '贵州茅台' },
    { thscode: '300803.SZ', name: '指南针', holding: { weight_pct: 40, marked_at: NOW } },
    { thscode: '00700.HK', name: '腾讯控股' },
  ]
  const board = await boardService(store, undefined, {
    loadWatchlist: async () => ({ ok: true, items: rows }),
  }).board({ days: '14', tz: TZ })

  assert.deepEqual(
    board.stocks.map((stock) => stock.symbolKey),
    ['300803.SZ', '600519.SH', '00700.HK', '000001.SZ', '601318.SH'],
    '持仓先于其余自选，自选档跟面板顺序，其他个股按最近提到时间倒序',
  )
  assert.deepEqual(board.stocks[0].roles, ['holding'], '面板标了持仓就是持仓')
  assert.deepEqual(board.stocks[1].roles, ['watch'], '面板里未标持仓是关注')
  assert.deepEqual(board.stocks[3].roles, ['risk'], '不在自选清单但简报提到风险，保留风险标签')
  assert.deepEqual(board.stocks[4].roles, ['other'], '只被简报说成关注的非自选标的不能再挂关注')
  assert.equal(board.stats.stocks, 5)
})

test('个股动态：自选面板读不到时保留简报标签并按简报兜底排序', async () => {
  const { store } = await makeStore()
  const task = await makeTask(store)
  await addBrief(store, task, {
    key: 'fallback',
    finishedAt: '2026-11-04T00:40:32.876Z',
    stocks: [
      { symbol: '000001.SZ', name: '平安银行', roles: ['event'] },
      { symbol: '00700.HK', name: '腾讯控股', roles: ['watch'] },
      { symbol: '300803.SZ', name: '指南针', roles: ['holding'] },
    ],
  })
  const board = await boardService(store, undefined, {
    loadWatchlist: async () => {
      throw new Error('store down')
    },
  }).board({ days: '14', tz: TZ })

  assert.deepEqual(board.stocks.map((stock) => stock.symbolKey), ['300803.SZ', '00700.HK', '000001.SZ'])
  assert.deepEqual(board.stocks.map((stock) => stock.roles), [['holding'], ['watch'], ['event']], '读不到清单不改写标签')
})

test('个股动态：自选清单为空时不冒充关注，全部归入其他档', async () => {
  const { store } = await makeStore()
  const task = await makeTask(store)
  await addBrief(store, task, {
    key: 'empty-list-old',
    finishedAt: '2026-11-03T00:40:32.876Z',
    stocks: [{ symbol: '300803.SZ', name: '指南针', roles: ['holding'] }],
  })
  await addBrief(store, task, {
    key: 'empty-list-new',
    finishedAt: '2026-11-04T00:40:32.876Z',
    stocks: [{ symbol: '000001.SZ', name: '平安银行', roles: ['watch'] }],
  })
  const board = await boardService(store, undefined, {
    loadWatchlist: async () => ({ ok: true, items: [], seeded_at: 0, limit: 30 }),
  }).board({ days: '14', tz: TZ })

  assert.deepEqual(board.stocks.map((stock) => stock.symbolKey), ['000001.SZ', '300803.SZ'], '空清单只按最近提到时间排')
  assert.deepEqual(board.stocks.map((stock) => stock.roles), [['other'], ['other']], '清单为空时不能挂自选标签')
})

test('个股动态：港股指数用裸代码也能对上自选面板里的 HSI.HK', async () => {
  const { store } = await makeStore()
  const task = await makeTask(store)
  await addBrief(store, task, {
    key: 'hk-index',
    stocks: [
      { symbol: '000001.SZ', name: '平安银行', roles: ['risk'] },
      { symbol: 'HSI', name: '恒生指数', roles: ['event'] },
    ],
  })
  const board = await boardService(store, undefined, {
    loadWatchlist: async () => ({ ok: true, items: [{ thscode: 'HSI.HK', name: '恒生指数' }] }),
  }).board({ days: '14', tz: TZ })

  assert.deepEqual(board.stocks.map((stock) => stock.symbol), ['HSI', '000001.SZ'], '自选档在风险档之前')
  assert.deepEqual(board.stocks[0].roles, ['event', 'watch'], '指数在自选清单里就是关注')
})

test('个股动态：AAPL.O 与自选面板的 AAPL.OQ 是同一只', async () => {
  const { store } = await makeStore()
  const task = await makeTask(store)
  await addBrief(store, task, {
    key: 'us-suffix',
    stocks: [
      { symbol: 'AAPL', name: '苹果', roles: ['event'] },
      { symbol: 'AAPL.O', name: '苹果', roles: ['risk'] },
    ],
  })
  const board = await boardService(store, undefined, {
    loadWatchlist: async () => ({ ok: true, items: [{ thscode: 'AAPL.OQ', name: '苹果' }] }),
  }).board({ days: '14', tz: TZ })

  assert.equal(board.stocks.length, 1, '裸代码、.O 与面板的 .OQ 是同一只')
  assert.deepEqual(board.stocks[0].roles, ['risk', 'event', 'watch'], '.O 写法也能对上自选面板')
})

test('个股动态：港股 3 位写法补齐成 5 位后与自选面板合并', async () => {
  const { store } = await makeStore()
  const task = await makeTask(store)
  await addBrief(store, task, {
    key: 'hk-padding',
    stocks: [
      { symbol: '700.HK', name: '腾讯控股', roles: ['event'] },
      { symbol: '00700.HK', name: '腾讯控股', roles: ['risk'] },
    ],
  })
  const board = await boardService(store, undefined, {
    loadWatchlist: async () => ({ ok: true, items: [{ thscode: '00700.HK', name: '腾讯控股' }] }),
  }).board({ days: '14', tz: TZ })

  assert.equal(board.stocks.length, 1, '700.HK 与 00700.HK 是同一只')
  assert.equal(board.stocks[0].symbolKey, '00700.HK')
  assert.deepEqual(board.stocks[0].roles, ['risk', 'event', 'watch'], '补齐后对得上自选面板')
})

test('看板排序：活跃 TODO 永远排在已过期归档之前', async () => {
  const { store } = await makeStore()
  const task = await makeTask(store)
  await addBrief(store, task, {
    key: 'active-before-expired',
    items: [
      {
        kind: 'verify',
        title: '已过期的验证条件',
        symbol: '300803.SZ',
        trigger: '收盘站回 44.01',
        dueAt: '2026-11-03',
        sourceQuote: '过期条件。',
      },
      {
        kind: 'track',
        title: '还在跟踪的将来事项',
        dueAt: '2026-11-18',
        sourceQuote: '将来事项。',
      },
    ],
  })
  const board = await boardService(store).board({ days: '14', tz: TZ })
  assert.equal(board.todos.length, 2)
  assert.equal(board.todos[0].title, '还在跟踪的将来事项', '活跃项不能被过期归档挤到列表末尾')
  assert.equal(board.todos[1].title, '已过期的验证条件')
})

test('个股待跟进不计入已过期条目', async () => {
  const { store } = await makeStore()
  const task = await makeTask(store)
  await addBrief(store, task, {
    key: 'expired-stock',
    finishedAt: '2026-11-03T00:40:32.876Z',
    items: [{
      kind: 'verify',
      title: '指南针收盘能否站回 44.01',
      detail: '收盘价站回 44.01 才算修复。',
      symbol: '300803.SZ',
      trigger: '收盘价站回 44.01',
      dueAt: '2026-11-03',
      sourceQuote: '指南针跌破 44.01 且成交额不低于 12.66 亿，才确认修复。',
    }],
    stocks: [{ symbol: '300803.SZ', name: '指南针', roles: ['holding'] }],
  })
  const board = await boardService(store).board({ days: '14', tz: TZ })
  assert.equal(board.todos.length, 1, '过期条目仍保留在 TODO 归档')
  assert.equal(board.stocks[0].todoCount, 0, '过期条目不计入个股待跟进')
  assert.equal(board.stocks[0].items.length, 0, '个股展开列表也不显示过期条目')
})

test('个股待跟进不计入隔天已触发的条目', async () => {
  const { store } = await makeStore()
  const task = await makeTask(store)
  const run = await addBrief(store, task, {
    key: 'triggered-stock',
    finishedAt: '2026-11-03T00:40:32.876Z',
    items: [{
      kind: 'verify',
      title: '指南针方向选择看两个价位',
      detail: '放量突破 45.45 或失守 44.16 才算方向信号。',
      symbol: '300803.SZ',
      trigger: '放量突破 45.45 或失守 44.16',
      dueAt: '2026-11-03',
      sourceQuote: '放量突破 45.45 或失守 44.16 才算方向信号。',
    }],
    stocks: [{ symbol: '300803.SZ', name: '指南针', roles: ['holding'] }],
  })
  const [item] = await boardService(store).openTodos({ days: '14', tz: TZ })
  await store.putTodoWatch({
    schemaVersion: 1,
    id: 'tw_triggered_stock',
    profileKey: store.profileKey,
    todoId: item.id,
    kind: 'verify',
    status: 'triggered',
    title: item.title,
    trigger: item.trigger,
    dueAt: item.dueAt,
    firstSeenAt: run.finishedAt,
    lastSeenAt: run.finishedAt,
    checkedAt: '2026-11-03T09:14:53.640Z',
    verdict: 'triggered',
    evidence: '收盘 43.40，失守 44.16。',
    evidenceRunId: run.id,
    notifiedAt: '2026-11-03T09:14:53.640Z',
    notifiedStatus: 'triggered',
    createdAt: '2026-11-03T09:14:53.640Z',
    updatedAt: '2026-11-03T09:14:53.640Z',
  })
  const board = await boardService(store).board({ days: '14', tz: TZ })
  assert.equal(board.todos[0].watch.status, 'triggered', '触发状态保留在历史里')
  assert.equal(board.stocks[0].todoCount, 0, '隔天已触发的条目不再计入个股待跟进')
  assert.equal(board.stocks[0].items.length, 0, '个股展开列表也不显示隔天触发项')
})

test('卡片保留任务图标：自定义任务用创建时的选择，内置模板用固定映射', async () => {
  const { store } = await makeStore()
  const custom = await makeTask(store, { title: '深研清单', category: 'research', icon: 'microscope' })
  await addBrief(store, custom, { key: 'custom-icon' })
  const builtin = (await store.listTasks()).find((task) => task.sourceBuiltinId === 'research-topics')
  assert.ok(builtin, '内置模板必须已落库')
  await addBrief(store, builtin, { key: 'builtin-icon' })
  const board = await boardService(store).board({ days: '14', tz: TZ })
  const customCard = board.cards.find((card) => card.taskId === custom.id)
  assert.equal(customCard.icon, 'microscope', '自定义任务必须沿用创建时选的图标')
  assert.equal(customCard.origin, 'custom', '自定义任务的色调按任务页的 custom 处理')
  const builtinCard = board.cards.find((card) => card.taskId === builtin.id)
  assert.equal(builtinCard.icon, BUILTIN_TASK_ICONS['research-topics'], '内置模板必须用固定图标')
  assert.equal(builtinCard.origin, 'builtin')
})

test('TODO 确认：按 profile 落库；同类说法在窗口内沿用决定，实质变化才重新出现', async () => {
  const { fake, store } = await makeStore()
  const task = await makeTask(store)
  const item = {
    kind: 'verify',
    title: '指南针能否站回 44.01',
    detail: '收盘价站回 44.01 才算修复；否则按短线破位处理。',
    symbol: '300803.SZ',
    trigger: '收盘价站回 44.01',
    dueAt: '2026-11-07',
    sourceQuote: '指南针跌破 44.01 且成交额不低于 12.66 亿，才确认修复。',
  }
  const stock = { symbol: '300803.SZ', name: '指南针', roles: ['holding'] }
  await addBrief(store, task, {
    key: 'ack-old',
    finishedAt: '2026-11-03T00:40:32.876Z',
    items: [item],
    stocks: [stock],
  })
  const service = boardService(store)
  const before = await service.board({ days: '14', tz: TZ })
  assert.equal(before.todos.length, 1)
  assert.equal(before.stocks[0].todoCount, 1)

  const ack = await service.confirmTodo(before.todos[0].id, '站回 44.01')
  assert.equal(ack.id, before.todos[0].id)
  const stored = [...fake.tables.get('todo_acks').values()]
  assert.equal(stored.length, 1)
  assert.equal(stored[0].profileKey, store.profileKey)
  assert.equal(stored[0].todoId, before.todos[0].id)

  const after = await service.board({ days: '14', tz: TZ })
  assert.equal(after.todos.length, 1, '确认后保留该版本，由页面显示已确认')
  assert.equal(after.todos[0].ackedAt, stored[0].confirmedAt)
  assert.equal(after.stats.todos, 0, '已确认不再计入今日 TODO')
  assert.equal(after.stocks[0].todoCount, 0, '个股跟进数同步扣除已确认条目')
  assert.equal(after.stocks[0].items.length, 0, '确认后展开列表也必须为空')
  assert.equal(after.gaps.length, 0)

  await service.confirmTodo(before.todos[0].id, '站回 44.01')
  assert.equal(fake.tables.get('todo_acks').size, 1, '重复确认同一项只保留一条记录')

  await addBrief(store, task, {
    key: 'ack-new',
    finishedAt: '2026-11-04T03:00:00.000Z',
    items: [item],
    stocks: [stock],
  })
  const again = await service.board({ days: '14', tz: TZ })
  assert.equal(again.todos.length, 1, '同一件事只保留一行')
  assert.equal(again.todos[0].ackedAt, stored[0].confirmedAt, '同一件事的新说法沿用决定，明天不再打扰')
  assert.equal(again.todos[0].decisionCoverage, 'subject', '覆盖来自“同一件事”，不只是用户看到的那一版')
  assert.match(again.todos[0].decisionUntil, /^\d{4}-\d{2}-\d{2}$/, '决定要带静默到期日，页面能说清到哪天')
  assert.equal(again.todos[0].lastSeenAt, '2026-11-04T03:00:00.000Z')
  assert.equal(again.stats.todos, 0, '被沿用决定的条目不再计入今日 TODO')
  assert.equal(again.stocks[0].todoCount, 0, '个股跟进数同样不再计入')

  await addBrief(store, task, {
    key: 'ack-changed',
    finishedAt: '2026-11-04T04:00:00.000Z',
    items: [{ ...item, title: '指南针能否站回 43.50', trigger: '收盘价站回 43.50' }],
    stocks: [stock],
  })
  const changed = await service.board({ days: '14', tz: TZ })
  const changedRow = changed.todos.find((row) => row.title.includes('43.50'))
  assert.ok(changedRow, '价位变了是新的条件，必须重新出现')
  assert.equal(changedRow.ackedAt, undefined)
  assert.equal(changedRow.decisionCoverage, undefined)
})

test('TODO 跟踪状态随 board 返回：触发与待人工的条目排在前面', async () => {
  const { store } = await makeStore()
  const task = await makeTask(store)
  const triggered = {
    kind: 'verify',
    title: '指南针收盘站回 44.01',
    symbol: '300803.SZ',
    trigger: '收盘价站回 44.01',
    dueAt: '2026-11-07',
    sourceQuote: '指南针跌破 44.01 且成交额不低于 12.66 亿，才确认修复。',
  }
  const watching = {
    kind: 'verify',
    title: '腾讯能否守住 416',
    symbol: '00700.HK',
    trigger: '收盘失守 416',
    dueAt: '2026-11-07',
    sourceQuote: '腾讯今日低点 416.00，观察是否失守。',
  }
  const run = await addBrief(store, task, { key: 'watch-board', items: [watching, triggered] })
  const board = boardService(store)
  const before = await board.board({ days: '14', tz: TZ })
  const byTitle = new Map(before.todos.map((item) => [item.title, item]))
  const triggerItem = [...byTitle.values()].find((item) => item.title.includes('44.01'))
  const watchItem = byTitle.get('腾讯能否守住 416')
  await store.putTodoWatch({
    schemaVersion: 1,
    id: 'tw_x',
    profileKey: store.profileKey,
    todoId: triggerItem.id,
    kind: 'verify',
    status: 'triggered',
    title: triggerItem.title,
    trigger: triggerItem.trigger,
    dueAt: triggerItem.dueAt,
    firstSeenAt: run.finishedAt,
    lastSeenAt: run.finishedAt,
    checkedAt: '2026-11-04T03:00:00.000Z',
    verdict: 'triggered',
    evidence: '指南针今日收盘 44.55（1',
    source: 'capital-data ds_0baf6502（wind_stock_kline，captured_at 2026-11-04 03:00:00）；as-of 2026-11-04 收盘',
    evidenceRunId: run.id,
    createdAt: '2026-11-04T03:00:00.000Z',
    updatedAt: '2026-11-04T03:00:00.000Z',
  })
  await store.putTodoWatch({
    schemaVersion: 1,
    id: 'tw_y',
    profileKey: store.profileKey,
    todoId: watchItem.id,
    kind: 'verify',
    status: 'needs_human',
    title: watchItem.title,
    trigger: watchItem.trigger,
    dueAt: watchItem.dueAt,
    firstSeenAt: run.finishedAt,
    lastSeenAt: run.finishedAt,
    handoffReason: '缺少收盘价。',
    createdAt: '2026-11-04T03:00:00.000Z',
    updatedAt: '2026-11-04T03:00:00.000Z',
  })
  const after = await board.board({ days: '14', tz: TZ })
  assert.equal(after.todos[0].watch.status, 'triggered')
  assert.equal(after.todos[0].watch.evidence, '指南针今日收盘 44.55', '旧记录截断留下的半个括号要清掉')
  assert.equal(after.todos[0].watch.source, null, '只有数据集 ID 与采集时间的来源行不展示')
  assert.equal(after.todos[1].watch.status, 'needs_human')
  assert.equal(after.todos[1].watch.handoffReason, '缺少收盘价。')
  assert.equal(after.todos[0].watch.profileKey, undefined, 'watch 摘要不能带 profileKey')
  const all = await board.openTodos({ days: '14', tz: TZ })
  assert.equal(all.length, 2, 'watcher 与页面读取同一份完整投影')
})

test('按分类/游标分页，TODO 与统计仍覆盖整个筛选范围', async () => {
  const { store } = await makeStore()
  const news = await makeTask(store, { title: '早间资讯', category: 'news' })
  const market = await makeTask(store, { title: '午间快照', category: 'market' })
  for (let index = 0; index < 3; index += 1) {
    await addBrief(store, news, { key: `news-${index}`, finishedAt: `2026-11-04T0${index}:00:00.000Z` })
    await addBrief(store, market, { key: `market-${index}`, finishedAt: `2026-11-03T0${index}:00:00.000Z` })
  }
  const service = boardService(store)
  const first = await service.board({ days: '14', tz: TZ, category: 'news', limit: '2' })
  assert.equal(first.cards.length, 2)
  assert.equal(first.stats.briefs, 3, '统计不受分页影响')
  assert.ok(first.nextBefore)
  const second = await service.board({ days: '14', tz: TZ, category: 'news', limit: '2', before: first.nextBefore })
  assert.equal(second.cards.length, 1)
  assert.equal(second.nextBefore, null)
  await assert.rejects(() => service.board({ days: '14', tz: TZ, before: 'missing' }), (error) => error instanceof BoardError && error.code === 'invalid_cursor')
  await assert.rejects(() => service.board({ days: '3', tz: TZ }), (error) => error instanceof BoardError && error.code === 'invalid_query')
})

test('运行健康与今天运行异常跟随分类筛选，不能一部分筛选一部分全局', async () => {
  const { store } = await makeStore()
  const news = await makeTask(store, { title: '早间资讯', category: 'news' })
  const market = await makeTask(store, { title: '午间快照', category: 'market' })
  for (const [task, key] of [[news, 'news-fail'], [market, 'market-fail']]) {
    const run = await store.createRun({
      taskId: task.id,
      taskTitle: task.title,
      trigger: 'manual',
      occurrenceKey: key,
      status: 'failed',
    })
    await store.updateRun(run.id, { finishedAt: '2026-11-04T00:30:00.000Z' })
  }
  const service = boardService(store)
  const all = await service.board({ days: '14', tz: TZ })
  assert.equal(all.health.runs.failed, 2)
  assert.equal(all.stats.issuesToday, 2)
  const filtered = await service.board({ days: '14', tz: TZ, category: 'news' })
  assert.equal(filtered.health.runs.failed, 1, '运行健康只看当前分类')
  assert.equal(filtered.stats.issuesToday, 1, '今天运行异常也只看当前分类')
})

test('运行健康：7 天失败、简报状态与已补跑', async () => {
  const { store } = await makeStore()
  const task = await makeTask(store)
  await addBrief(store, task, { key: 'ok', finishedAt: '2026-11-04T00:40:32.876Z' })
  const failed = await store.createRun({
    taskId: task.id,
    taskTitle: task.title,
    trigger: 'manual',
    occurrenceKey: 'failed-one',
    status: 'failed',
    sessionId: 'session-failed',
  })
  await store.updateRun(failed.id, {
    finishedAt: '2026-11-03T00:30:00.000Z',
    errors: [{
      at: '2026-11-03T00:30:00.000Z',
      phase: 'session',
      severity: 'error',
      code: 'session_create_failed',
      message: '创建运行会话失败。',
    }],
  })
  await addBrief(store, task, { key: 'recovery', finishedAt: '2026-11-03T01:00:00.000Z' })
  const overlap = await store.createRun({
    taskId: task.id,
    taskTitle: task.title,
    trigger: 'scheduled',
    occurrenceKey: 'overlap-one',
    status: 'skipped_overlap',
  })
  await store.updateRun(overlap.id, { finishedAt: '2026-11-03T00:10:00.000Z', durationMs: 0 })
  const calendarSkipped = await store.createRun({
    taskId: task.id,
    taskTitle: task.title,
    trigger: 'scheduled',
    occurrenceKey: 'calendar-one',
    status: 'skipped_calendar_unavailable',
  })
  await store.updateRun(calendarSkipped.id, { finishedAt: '2026-11-03T00:20:00.000Z', durationMs: 0 })
  const board = await boardService(store).board({ days: '14', tz: TZ })
  assert.equal(board.health.runs.failed, 1)
  assert.equal(board.health.runs.skippedOverlap, 1)
  assert.equal(board.health.runs.calendarSkipped, 1)
  assert.equal(board.health.briefs.ready, 2)
  assert.equal(board.health.issueCount, 3, '跳过也是异常，不能从 issueCount 消失')
  assert.equal(board.health.recentIssues.length, 3)
  assert.ok(board.health.recentIssues.some((issue) => issue.status === 'skipped_overlap'))
  assert.ok(board.health.recentIssues.some((issue) => issue.status === 'skipped_calendar_unavailable'))
  const failedIssue = board.health.recentIssues.find((issue) => issue.status === 'failed')
  assert.equal(failedIssue.recoveredByRunId !== undefined, true)
  assert.equal(board.stats.issues7d, 3)
  assert.equal(board.stats.issuesToday, 0, '昨天的异常不计入今天运行异常')
})

test('看板卡片带上该 run 的最新追问，不被别的 run 串走', async () => {
  const { store } = await makeStore()
  const task = await makeTask(store)
  const run = await addBrief(store, task, { key: 'ask-card' })
  let wanted
  const asks = {
    async latestForRuns(runIds) {
      wanted = runIds
      return new Map([[run.id, {
        id: 'ask_card',
        runId: run.id,
        sessionId: run.sessionId,
        question: '成交量怎么看？',
        status: 'ready',
        preview: '先看成交量。',
        error: null,
        createdAt: '2026-11-04T00:41:00.000Z',
        finishedAt: '2026-11-04T00:42:00.000Z',
      }]])
    },
  }
  const board = await boardService(store, asks).board({ days: '14', tz: TZ })
  assert.deepEqual(wanted, [run.id])
  assert.equal(board.cards[0].ask.id, 'ask_card')
  assert.equal(board.cards[0].ask.preview, '先看成交量。')
  assert.equal(board.cards[0].ask.sessionId, run.sessionId)
})

test('TODO 依据：旧记录里的数据集 ID 与 as-of 不进入展示', () => {
  const evidence = '11-12收盘：000688.SH科创50收1309.84、+0.73%；沪深两市（Xshg+Xshe）上涨838、下跌4320、平盘67，涨跌家数比0.19；涨停家数11-10为95、11-11为84、11-12为37；当日封板率81.55%→51.39%（-30.16pp）；连板留存R1=7/20=35.00%（1'
  assert.equal(
    todoEvidenceText(evidence),
    '11-12收盘：000688.SH科创50收1309.84、+0.73%；沪深两市（Xshg+Xshe）上涨838、下跌4320、平盘67，涨跌家数比0.19；涨停家数11-10为95、11-11为84、11-12为37；当日封板率81.55%→51.39%（-30.16pp）；连板留存R1=7/20=35.00%',
    '截断留下的半个括号不能出现在依据里',
  )
  assert.equal(todoEvidenceText('11-12收43.40；as-of 2026-11-12 收盘'), '11-12收43.40；截至 2026-11-12 收盘')
  assert.equal(
    todoSourceText('capital-data ds_0baf6502（wind_stock_kline，captured_at 2026-11-12 17:04:35）+ ds_f8225eab（fuyao history，17:03:57）；as-of 2026-11-12 收盘'),
    null,
    '只有数据集 ID 和采集时间的来源行不如不显示',
  )
  assert.equal(todoSourceText('Wind 日线，as-of 11-12 收盘'), 'Wind 日线，截至 11-12 收盘')
})

async function putTestWatch(store, item, overrides = {}) {
  const at = item.firstSeenAt ?? '2026-11-03T00:40:32.876Z'
  await store.putTodoWatch({
    schemaVersion: 1,
    id: overrides.id ?? `tw_${Math.random().toString(36).slice(2, 12)}`,
    profileKey: store.profileKey,
    todoId: item.id,
    kind: item.kind === 'track' ? 'verify' : item.kind,
    status: 'watching',
    title: item.title,
    ...(item.symbol === undefined ? {} : { symbol: item.symbol }),
    ...(item.trigger === undefined ? {} : { trigger: item.trigger }),
    ...(item.dueAt === undefined ? {} : { dueAt: item.dueAt }),
    firstSeenAt: at,
    lastSeenAt: at,
    createdAt: at,
    updatedAt: at,
    ...overrides,
  })
}

test('已确认必须写清事实；事实随看板返回并只在 24 小时内作为已知条件', async () => {
  const { store } = await makeStore()
  const task = await makeTask(store)
  const item = {
    kind: 'verify',
    title: '午后成交能否站上 1.4 万亿',
    symbol: '000001.SH',
    trigger: '午后成交额站上 1.4 万亿',
    confirmOptions: ['站上 1.4 万亿', '未站上 1.4 万亿'],
    sourceQuote: '午后成交额要上 1.4 万亿才算放量',
  }
  await addBrief(store, task, { key: 'fact-ack', items: [item] })
  const service = boardService(store)
  const before = await service.board({ days: '14', tz: TZ })
  assert.deepEqual(before.todos[0].confirmOptions, ['站上 1.4 万亿', '未站上 1.4 万亿'], '备选答案随 TODO 返回')
  await assert.rejects(() => service.confirmTodo(before.todos[0].id), (error) => error.code === 'fact_required')
  await assert.rejects(() => service.confirmTodo(before.todos[0].id, '   '), (error) => error.code === 'fact_required')

  const ack = await service.confirmTodo(before.todos[0].id, '站上 1.4 万亿')
  assert.equal(ack.fact, '站上 1.4 万亿')
  const after = await service.board({ days: '14', tz: TZ })
  assert.equal(after.todos[0].fact, '站上 1.4 万亿', '已确认行要能看见确认了什么')

  const facts = await service.confirmedFacts({ now: NOW + 60 * 60_000 })
  assert.equal(facts.length, 1)
  assert.equal(facts[0].title, '午后成交能否站上 1.4 万亿')
  assert.equal(facts[0].fact, '站上 1.4 万亿')
  assert.equal((await service.confirmedFacts({ now: NOW + 24 * 60 * 60_000 + 1 })).length, 0, '超过 24 小时不再注入')
  await service.decideTodo(before.todos[0].id, 'defer')
  assert.equal((await service.confirmedFacts({ now: NOW + 60 * 60_000 })).length, 0, '改判忽略后事实不再注入')
})

test('AI 跟踪条目统一七天：期间留在今天，七天后归档', async () => {
  const { store } = await makeStore()
  const task = await makeTask(store)
  await addBrief(store, task, {
    key: 'track-seven-days',
    items: [{ kind: 'track', title: '持续跟踪政策进展', sourceQuote: '后续继续跟踪政策进展' }],
  })
  const nowService = boardService(store, undefined, { now: () => NOW + 2 * 86_400_000 })
  const active = await nowService.board({ days: '14', tz: TZ })
  assert.equal(active.stats.todos, 1, '七天内仍计入今日 TODO')
  assert.equal(active.todos[0].watch.status, 'tracking')
  assert.ok(active.todos[0].watch.trackedUntil)
  const expiredService = boardService(store, undefined, { now: () => NOW + 8 * 86_400_000 })
  const expired = await expiredService.board({ days: '14', tz: TZ })
  assert.equal(expired.todos[0].watch.status, 'expired', '七天后状态转过期，页面不再把它当作今天的待办')
  assert.equal(expired.todos[0].watch.expiredReason, 'tracked_end')
})

test('TODO 合并：同一件事的不同说法只占一行，标的写法漂移也能对上', async () => {
  const { store } = await makeStore()
  const task = await makeTask(store)
  const stock = { symbol: '300803.SZ', name: '指南针', roles: ['holding'] }
  await addBrief(store, task, {
    key: 'merge-1',
    finishedAt: '2026-11-03T00:40:32.876Z',
    items: [{ kind: 'confirm', title: '确认指南针100%持仓标记是否仍成立', detail: '面板标记已 5 天', symbol: '300803.SZ', sourceQuote: '面板 100% 持仓' }],
    stocks: [stock],
  })
  await addBrief(store, task, {
    key: 'merge-2',
    finishedAt: '2026-11-03T02:00:00.000Z',
    items: [{ kind: 'confirm', title: '自报的指南针 100% 仓位是否还成立', symbol: '300803', sourceQuote: '自报 100% 仓位' }],
    stocks: [stock],
  })
  await addBrief(store, task, {
    key: 'merge-3',
    finishedAt: '2026-11-04T00:30:00.000Z',
    items: [{ kind: 'confirm', title: '确认指南针是否仍是100%单一持仓', symbol: '300803.SZ', sourceQuote: '面板 100% 单一持仓' }],
    stocks: [stock],
  })
  const board = await boardService(store).board({ days: '14', tz: TZ })
  assert.equal(board.todos.length, 1, '三个说法合成一行')
  const [row] = board.todos
  assert.equal(row.mergedCount, 2, '精确版本有两条，一条来自 300803、一条来自 300803.SZ')
  assert.equal(row.seenCount, 3, '提及次数按运行去重后仍为 3')
  assert.equal(row.title, '确认指南针是否仍是100%单一持仓', '展示最新一次的说法')
  assert.equal(row.symbol, '300803.SZ')
  assert.equal(row.symbolKey, '300803.SZ')
  assert.equal(row.firstSeenAt, '2026-11-03T00:40:32.876Z')
  assert.equal(row.lastSeenAt, '2026-11-04T00:30:00.000Z')
  assert.equal(row.variants.length, 1)
  assert.match(row.variants[0].title, /自报的指南针/)
  assert.equal(board.stats.todos, 1)
  assert.equal(board.stocks[0].todoCount, 1, '个股待跟进数与展开条目共用合并后的行')
})

test('TODO 决定跨版本：确认一个说法后，另一个说法在窗口内不再出现', async () => {
  const { store } = await makeStore()
  const task = await makeTask(store)
  await addBrief(store, task, {
    key: 'subject-1',
    finishedAt: '2026-11-03T00:40:32.876Z',
    items: [{ kind: 'confirm', title: '确认指南针100%持仓标记是否仍成立', symbol: '300803.SZ', sourceQuote: '面板 100% 持仓' }],
  })
  const service = boardService(store)
  const before = await service.board({ days: '14', tz: TZ })
  await service.confirmTodo(before.todos[0].id, '站回 44.01')

  await addBrief(store, task, {
    key: 'subject-2',
    finishedAt: '2026-11-04T00:40:32.876Z',
    items: [{ kind: 'confirm', title: '自报的指南针 100% 仓位是否还成立', symbol: '300803', sourceQuote: '自报 100% 仓位' }],
  })
  const after = await service.board({ days: '14', tz: TZ })
  assert.equal(after.todos.length, 1)
  assert.ok(after.todos[0].ackedAt, '同一件事沿用已确认决定')
  assert.equal(after.todos[0].decisionCoverage, 'subject')
  assert.equal(after.stats.todos, 0, '不再计入今日 TODO')
  assert.equal((await service.openTodos({ days: '14', tz: TZ })).length, 0, '核验候选里也不再出现')
})

test('TODO 决定窗口：到期后同一件事重新出现，用户仍能再处理', async () => {
  const { store } = await makeStore()
  const task = await makeTask(store)
  await addBrief(store, task, {
    key: 'window-1',
    finishedAt: '2026-11-03T00:40:32.876Z',
    items: [{ kind: 'confirm', title: '确认指南针100%持仓标记是否仍成立', symbol: '300803.SZ', sourceQuote: '面板 100% 持仓' }],
  })
  const service = boardService(store)
  const before = await service.board({ days: '14', tz: TZ })
  await service.confirmTodo(before.todos[0].id, '站回 44.01')

  const later = NOW + (TODO_DECISION_CONFIRMED_DAYS + 1) * 86_400_000
  const laterBoard = boardService(store, undefined, { now: () => later })
  await addBrief(store, task, {
    key: 'window-2',
    finishedAt: new Date(later - 3_600_000).toISOString(),
    items: [{ kind: 'confirm', title: '确认指南针100%持仓标记是否仍成立', symbol: '300803.SZ', sourceQuote: '面板 100% 持仓' }],
  })
  const after = await service.board({ days: '14', tz: TZ })
  assert.ok(after.todos[0].ackedAt, '窗口内仍然沿用决定')
  const reopened = await laterBoard.board({ days: '14', tz: TZ })
  assert.equal(reopened.todos.length, 1)
  assert.equal(reopened.todos[0].ackedAt, undefined, '窗口到期后重新待处理')
  assert.equal(reopened.stats.todos, 1)
})

test('TODO 决策记忆：把决定 join 回当天的说法，过期记录不喂给生成侧', async () => {
  const { fake, store } = await makeStore()
  const task = await makeTask(store)
  await addBrief(store, task, {
    key: 'memory-1',
    finishedAt: '2026-11-03T00:40:32.876Z',
    items: [
      { kind: 'confirm', title: '确认指南针100%持仓标记是否仍成立', detail: '面板标记已 5 天', symbol: '300803.SZ', sourceQuote: '面板 100% 持仓' },
      { kind: 'verify', title: '指南针能否站回 44.01', symbol: '300803.SZ', trigger: '收盘价站回 44.01', dueAt: '2026-11-07', sourceQuote: '收盘站回 44.01 才算修复' },
    ],
  })
  const service = boardService(store)
  const before = await service.board({ days: '14', tz: TZ })
  const confirmRow = before.todos.find((row) => row.kind === 'confirm')
  const verifyRow = before.todos.find((row) => row.kind === 'verify')
  await service.confirmTodo(confirmRow.id, '持仓标记仍有效')
  await service.decideTodo(verifyRow.id, 'defer')

  const memory = await service.decisionMemory({ now: NOW })
  assert.equal(memory.length, 2)
  const confirmDecision = memory.find((entry) => entry.decision === 'confirmed')
  const deferredDecision = memory.find((entry) => entry.decision === 'deferred')
  assert.equal(confirmDecision.title, '确认指南针100%持仓标记是否仍成立')
  assert.equal(confirmDecision.symbol, '300803.SZ')
  assert.equal(confirmDecision.detail, '面板标记已 5 天')
  assert.equal(confirmDecision.decidedAt, before.todos[0].ackedAt ?? confirmDecision.decidedAt)
  assert.equal(deferredDecision.kind, 'verify')
  assert.equal(memory.some((entry) => entry.todoId !== undefined), false, '记忆不带内部 id')

  // 把这条决定改到 100 天前：超出记忆窗口后不能再影响生成侧。
  for (const [key, record] of fake.tables.get('todo_acks')) {
    fake.tables.get('todo_acks').set(key, { ...record, confirmedAt: '2026-07-01T00:00:00.000Z' })
  }
  assert.equal((await service.decisionMemory({ now: NOW })).length, 0)
})

test('TODO 撤回决定：恢复待处理，并让跟踪态回到人工处理', async () => {
  const { store } = await makeStore()
  const task = await makeTask(store)
  await addBrief(store, task, {
    key: 'reopen-1',
    finishedAt: '2026-11-03T00:40:32.876Z',
    items: [{ kind: 'confirm', title: '确认指南针100%持仓标记是否仍成立', symbol: '300803.SZ', sourceQuote: '面板 100% 持仓' }],
  })
  const service = boardService(store)
  const before = await service.board({ days: '14', tz: TZ })
  const row = before.todos[0]
  await putTestWatch(store, row, { status: 'watching' })
  await service.confirmTodo(row.id, '条件成立')
  assert.equal((await store.listTodoWatches())[0].status, 'resolved')

  const result = await service.decideTodo(row.id, 'reopen')
  assert.equal(result.action, 'reopen')
  assert.equal((await store.listTodoAcks()).length, 0, '决定被撤回')
  const watch = (await store.listTodoWatches())[0]
  assert.equal(watch.status, 'needs_human', '跟踪态回到等你处理')
  assert.match(watch.handoffReason, /撤回/)
  const after = await service.board({ days: '14', tz: TZ })
  assert.equal(after.todos[0].ackedAt, undefined)
  assert.equal(after.stats.todos, 1)
  await assert.rejects(service.decideTodo(row.id, 'reopen'), (error) => error.code === 'todo_not_decided')
})

test('TODO 合并行沿用任一版本的跟踪态，不重复建 watch', async () => {
  const { store } = await makeStore()
  const task = await makeTask(store)
  await addBrief(store, task, {
    key: 'watch-1',
    finishedAt: '2026-11-03T00:40:32.876Z',
    items: [{ kind: 'verify', title: '指南针能否站回 44.01', symbol: '300803.SZ', trigger: '收盘价站回 44.01', dueAt: '2026-11-07', sourceQuote: '收盘站回 44.01 才算修复' }],
  })
  await addBrief(store, task, {
    key: 'watch-2',
    finishedAt: '2026-11-04T00:40:32.876Z',
    items: [{ kind: 'verify', title: '指南针还能站回 44.01 吗', symbol: '300803', trigger: '收盘价站回 44.01', dueAt: '2026-11-07', sourceQuote: '收盘站回 44.01 才算修复' }],
  })
  const board = await boardService(store).board({ days: '14', tz: TZ })
  const opened = await boardService(store).openTodos({ days: '14', tz: TZ })
  assert.equal(opened.length, 1, '一条待验证条件只出现一次')
  const older = opened[0].variants?.[0]?.id
  await putTestWatch(store, { ...opened[0], id: older ?? opened[0].id }, { id: 'tw_sticky', status: 'watching' })
  const after = await boardService(store).board({ days: '14', tz: TZ })
  const row = after.todos[0]
  assert.equal(row.watch.status, 'watching', '合并行展示同级版本的跟踪态')
  assert.ok(row.id === (older ?? opened[0].id) || row.watchSourceId === (older ?? opened[0].id), '跟踪态来自同级版本而不是重建')
  assert.equal((await store.listTodoWatches()).length, 1, '折叠后的行只对应一条 watch')
  assert.equal(board.todos.length, 1)
})

test('TODO 撤回决定：换过说法的同一件事也一起放开', async () => {
  const { store } = await makeStore()
  const task = await makeTask(store)
  await addBrief(store, task, {
    key: 'reopen-cross-1',
    finishedAt: '2026-11-03T00:40:32.876Z',
    items: [{ kind: 'confirm', title: '确认指南针100%持仓标记是否仍成立', symbol: '300803.SZ', sourceQuote: '面板 100% 持仓' }],
  })
  const service = boardService(store)
  const first = await service.board({ days: '14', tz: TZ })
  await service.confirmTodo(first.todos[0].id, '站回 44.01')

  await addBrief(store, task, {
    key: 'reopen-cross-2',
    finishedAt: '2026-11-04T00:40:32.876Z',
    items: [{ kind: 'confirm', title: '自报的指南针 100% 仓位是否还成立', symbol: '300803', sourceQuote: '自报 100% 仓位' }],
  })
  const covered = await service.board({ days: '14', tz: TZ })
  assert.equal(covered.todos.length, 1)
  assert.ok(covered.todos[0].ackedAt, '新说法仍沿用决定')

  await service.decideTodo(covered.todos[0].id, 'reopen')
  assert.equal((await store.listTodoAcks()).length, 0, '撤回要连同类说法的决定一起清掉')
  const open = await service.board({ days: '14', tz: TZ })
  assert.equal(open.todos.length, 1)
  assert.equal(open.todos[0].ackedAt, undefined, '整件事回到待处理')
  assert.equal(open.stats.todos, 1)
})

test('标的切片：同一套聚合只取一只票，已决与过期待办不出现，来源按运行倒序', async () => {
  const { store } = await makeStore()
  const task = await makeTask(store, { title: '午间快照' })
  await addBrief(store, task, {
    key: 'symbol-1',
    finishedAt: '2026-11-03T00:40:32.876Z',
    items: [
      { kind: 'verify', title: '指南针全天成交额能否补到13.61亿元', symbol: '300803.SZ', dueAt: '2026-11-05', sourceQuote: '量能 0.87' },
      { kind: 'track', title: '指南针若仍无公告则降为可移出候选', symbol: '300803', dueAt: '2026-11-06', sourceQuote: '10-22 至 11-21 只有一条三季报' },
      { kind: 'track', title: '茅台的独立跟踪', symbol: '600519.SH', sourceQuote: '茅台批价' },
    ],
    stocks: [
      { symbol: '300803.SZ', name: '指南针', roles: ['holding'], note: '放量滞涨' },
      { symbol: '600519.SH', name: '贵州茅台', roles: ['watch'], note: '批价回升' },
    ],
  })
  await addBrief(store, task, {
    key: 'symbol-old-track',
    finishedAt: '2026-10-20T00:40:32.876Z',
    items: [{ kind: 'track', title: '超过七天不再显示的跟踪', symbol: '300803.SZ', sourceQuote: '旧条件' }],
  })
  const second = await makeTask(store, { title: '每日复盘' })
  await addBrief(store, second, {
    key: 'symbol-2',
    finishedAt: '2026-11-04T00:40:32.876Z',
    items: [{ kind: 'track', title: '指南针主力资金是否转正', symbol: '300803.SZ', sourceQuote: '主力净流出' }],
    stocks: [{ symbol: '300803.SZ', name: '指南针', roles: ['holding'], note: '主力仍净流出' }],
  })
  const service = boardService(store)
  const view = await service.symbolView({ symbol: '300803', tz: TZ })
  assert.equal(view.symbolKey, '300803.SZ', '裸代码也要归一到同一只票')
  assert.equal(view.name, '指南针')
  assert.equal(view.stock.note, '主力仍净流出', '最新一条个股动态')
  assert.equal(view.todoCount, 3, '过期条件与其它标的不计入待办数')
  assert.deepEqual(
    view.todos.map((item) => item.title).sort(),
    ['指南针主力资金是否转正', '指南针全天成交额能否补到13.61亿元', '指南针若仍无公告则降为可移出候选'].sort(),
  )
  assert.ok(view.todos.every((item) => typeof item.sessionId === 'string'), '每条待办都带来源 session')
  assert.equal(view.sources.length, 2)
  assert.equal(view.sources[0].taskTitle, '每日复盘', '来源按运行时间倒序')
  assert.equal(view.sources[0].sessionId, 'session-symbol-2')
  assert.equal(view.sources[1].taskTitle, '午间快照')

  await service.confirmTodo(view.todos.find((item) => item.title.includes('全天成交额')).id, '成交额补到 13.61 亿元')
  const after = await service.symbolView({ symbol: '300803.SZ', tz: TZ })
  assert.equal(after.todoCount, 2, '已确认的待办不再占切片')
})

test('标的切片：空标的拒绝；没有记录的代码返回空切片而不是错误', async () => {
  const { store } = await makeStore()
  const service = boardService(store)
  await assert.rejects(() => service.symbolView({ symbol: '   ' }), (error) => error.code === 'invalid_query')
  const view = await service.symbolView({ symbol: '999999.SZ', tz: TZ })
  assert.equal(view.ok, true)
  assert.equal(view.stock, null)
  assert.equal(view.todoCount, 0)
  assert.deepEqual(view.todos, [])
  assert.deepEqual(view.sources, [])
})

test('标的切片：港股指数 HSI.HK 与简报里的 HSI 视为同一只', async () => {
  const { store } = await makeStore()
  const task = await makeTask(store)
  await addBrief(store, task, {
    key: 'hsi',
    finishedAt: '2026-11-04T00:40:32.876Z',
    items: [{ kind: 'track', title: '恒指能否收回 20 日线', symbol: 'HSI', sourceQuote: '港股指数' }],
    stocks: [{ symbol: 'HSI', name: '恒生指数', roles: ['watch'], note: '单日 −1.55%' }],
  })
  const view = await boardService(store).symbolView({ symbol: 'HSI.HK', tz: TZ })
  assert.equal(view.stock.note, '单日 −1.55%')
  assert.equal(view.todos.length, 1)
  assert.equal(view.todos[0].title, '恒指能否收回 20 日线')
})
