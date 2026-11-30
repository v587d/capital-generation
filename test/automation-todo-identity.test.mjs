import { test } from 'node:test'
import assert from 'node:assert/strict'

import {
  askSimilarity,
  asksMatch,
  materialKeyOf,
  stockSymbolKey,
  topicSkeleton,
} from '../automation/todo-identity.js'

test('标的归一：带不带交易所后缀、大小写、港股前导零都算同一只', () => {
  assert.equal(stockSymbolKey('300803'), '300803.SZ')
  assert.equal(stockSymbolKey('300803.SZ'), '300803.SZ')
  assert.equal(stockSymbolKey('300803.ss'), '300803.SH', '显式后缀优先，不被代码前缀覆盖')
  assert.equal(stockSymbolKey('00700'), '00700.HK')
  assert.equal(stockSymbolKey('00700.HK'), '00700.HK')
  assert.equal(stockSymbolKey('baba'), 'BABA')
  assert.equal(stockSymbolKey('BABA.N'), 'BABA')
  assert.equal(stockSymbolKey('000001.SS'), '000001.SH', 'IS 后缀归一为 SH，不得并进深市 000001')
})

test('同一件事的不同说法：骨架相似度把措辞差异抹平，不把不同问题并进来', () => {
  const same = asksMatch(
    { kind: 'confirm', symbol: '300803', title: '确认指南针100%持仓标记是否仍成立' },
    { kind: 'confirm', symbol: '300803.SZ', title: '自报的指南针 100% 仓位是否还成立' },
  )
  assert.equal(same, true)
  assert.equal(
    asksMatch(
      { kind: 'confirm', symbol: '300803.SZ', title: '确认指南针100%持仓标记是否仍成立' },
      { kind: 'confirm', symbol: '300803.SZ', title: '核对指南针公告清单' },
    ),
    false,
    '同一只票的不同问题不能合并',
  )
  assert.equal(
    asksMatch(
      { kind: 'confirm', symbol: '300803.SZ', title: '确认指南针100%持仓标记是否仍成立' },
      { kind: 'confirm', symbol: '000001.SZ', title: '确认指南针100%持仓标记是否仍成立' },
    ),
    false,
    '不同标的即使是同一句话也不合并',
  )
})

test('骨架：去掉问句框架词，保留持仓/价格这类内容词', () => {
  assert.equal(topicSkeleton('确认指南针是否仍是100%单一持仓？'), '指南针100单一持仓')
  assert.match(topicSkeleton('跟踪南向11-20净买入'), /南向1120净买入/)
})

test('verify/track：阈值或日期变了就是另一件事，不合并也不沿用旧决定', () => {
  const moved = asksMatch(
    { kind: 'verify', symbol: '300803.SZ', title: '指南针能否放量站上44.82元', trigger: '收盘站上44.82' },
    { kind: 'verify', symbol: '300803.SZ', title: '指南针能否放量站上43.76元', trigger: '收盘站上43.76' },
  )
  assert.equal(moved, false, '价位变了是新的条件')
  const rescheduled = asksMatch(
    { kind: 'track', symbol: '002129.SZ', title: 'TCL中环11-13前后能否复牌', dueAt: '2026-11-13' },
    { kind: 'track', symbol: '002129.SZ', title: 'TCL中环11-13前后能否复牌', dueAt: '2026-11-20' },
  )
  assert.equal(rescheduled, false, '复牌日推迟是实质变化')
  const same = asksMatch(
    { kind: 'track', symbol: '002129.SZ', title: 'TCL中环11-13前后能否复牌', dueAt: '2026-11-13' },
    { kind: 'track', symbol: '002129.SZ', title: 'TCL中环11-13前后能否复牌', dueAt: '2026-11-13' },
  )
  assert.equal(same, true)
})

test('materialKey：标题里的股票代码不是实质数字，阈值和日期才是', () => {
  assert.equal(materialKeyOf({ kind: 'confirm', symbol: '300803.SZ', title: '确认300803.SZ持仓占比100%' }), '100')
  assert.notEqual(
    materialKeyOf({ kind: 'confirm', symbol: '300803.SZ', title: '确认持仓占比100%' }),
    materialKeyOf({ kind: 'confirm', symbol: '300803.SZ', title: '确认持仓占比80%' }),
  )
  assert.equal(materialKeyOf({ kind: 'track', symbol: '002129.SZ', title: 'TCL中环复牌', dueAt: '2026-11-13' }), '2026-11-13')
})

test('strict：已确认的口径从 100% 变成 80% 必须重新出现', () => {
  const before = { kind: 'confirm', symbol: '300803.SZ', title: '确认指南针100%持仓是否仍成立' }
  const same = { kind: 'confirm', symbol: '300803.SZ', title: '确认指南针100%持仓标记是否还成立' }
  const changed = { kind: 'confirm', symbol: '300803.SZ', title: '确认指南针80%持仓是否仍成立' }
  assert.equal(asksMatch(before, same, { strict: true }), true)
  assert.equal(asksMatch(before, changed, { strict: true }), false)
  assert.equal(asksMatch(before, same), true)
  assert.equal(asksMatch(before, changed), true, '展示层仍合并同一件事，只是不再沿用旧决定')
})

test('相似度对措辞友好：同义改写高于不同问题', () => {
  const wording = askSimilarity(
    { title: '确认自选清单是否真有持仓' },
    { title: '确认自选股是否真有持仓' },
  )
  const different = askSimilarity(
    { title: '确认自选清单是否真有持仓' },
    { title: '跟踪南向11-20净买入' },
  )
  assert.ok(wording > 0.4)
  assert.ok(different < 0.2)
})
