import assert from 'node:assert/strict'
import test from 'node:test'

import {
  amountOf,
  breadth,
  buildFlows,
  cumulate,
  indexChange,
  persistence,
  strength,
  strengthLabel,
  summarize,
  tail,
  windowSums,
} from '../national-team/flow-metrics.js'

const CALENDAR = ['2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-30']

test('金额：Δ份额 × 价格四舍五入到元，不可用组合给 null 而不是 0', () => {
  assert.equal(amountOf(1_000_000, 4.183), 4_183_000)
  assert.equal(amountOf(-1_973_700_000, 4.183), -8_255_987_100)
  assert.equal(amountOf(-0.6, 1), -1)
  assert.equal(amountOf(-0.4, 1), 0)
  assert.equal(amountOf(null, 1), null)
  assert.equal(amountOf(1, Number.NaN), null)
  assert.equal(amountOf(1, 0), 0)
})

test('对齐：缺前一日或价格缺失的票不参与当日，且不计成 0', () => {
  const rowsByCode = new Map([
    ['A', [['2026-11-27', 100, null], ['2026-11-30', 120, 2]]],
    ['B', [['2026-11-30', 50, 3]]],
    ['C', [['2026-11-27', 10, null], ['2026-11-30', 12, null]]],
  ])
  const { flows, byCode } = buildFlows(['A', 'B', 'C'], rowsByCode, CALENDAR)
  const day = flows.find((flow) => flow.date === '2026-11-30')
  assert.deepEqual({ buy: day.buy, sell: day.sell, net: day.net, covered: day.covered }, { buy: 40, sell: 0, net: 40, covered: 1 })
  assert.equal(byCode.get('B').size, 0)
  assert.equal(byCode.get('C').size, 0)
})

test('买卖拆分：买入只加正额、卖出只加负额，二者之和恒等于净额', () => {
  const rowsByCode = new Map([
    ['A', [['2026-11-27', 100, null], ['2026-11-30', 120, 2]]],
    ['B', [['2026-11-27', 100, null], ['2026-11-30', 90, 3]]],
  ])
  const { flows } = buildFlows(['A', 'B'], rowsByCode, CALENDAR)
  const day = flows.find((flow) => flow.date === '2026-11-30')
  assert.equal(day.buy, 40)
  assert.equal(day.sell, -30)
  assert.equal(day.net, 10)
  assert.equal(summarize([day]).net, day.buy + day.sell)
})

test('累计：末值等于逐日净额之和，空日不参与求和', () => {
  const rowsByCode = new Map([['A', [['2026-11-24', 100, null], ['2026-11-25', 110, 1], ['2026-11-26', 105, 1], ['2026-11-27', 130, 1], ['2026-11-30', 100, 1]]]])
  const { flows } = buildFlows(['A'], rowsByCode, CALENDAR)
  const cum = cumulate(flows)
  assert.equal(cum.at(-1), flows.reduce((sum, flow) => sum + flow.net, 0))
  assert.equal(cum.length, flows.length)
})

test('广度：按笔数计流入/流出/持平，总数为有数据的只数', () => {
  assert.deepEqual(breadth([10, -10, 0, 5]), { inflow: 2, outflow: 1, flat: 1, total: 4 })
  assert.deepEqual(breadth([]), { inflow: 0, outflow: 0, flat: 0, total: 0 })
})

test('持续性：从最后一天往前数连续同向，遇到 0 停止', () => {
  const flows = [10, -5, -3, 0, -2, -4].map((net) => ({ date: '', buy: 0, sell: 0, net, covered: 1 }))
  assert.deepEqual(persistence(flows), { sign: -1, days: 2 })
  assert.deepEqual(persistence([{ net: 0, covered: 1 }]), { sign: 0, days: 0 })
  assert.deepEqual(persistence([{ net: 3, covered: 1 }, { net: 1, covered: 1 }]), { sign: 1, days: 2 })
})

test('强度：样本不足或均值为 0 → null（页面显示未校准），够样本才给比值', () => {
  const flow = (net) => ({ date: '', buy: 0, sell: 0, net, covered: 1 })
  assert.equal(strength([flow(10), flow(-10), flow(5)]), null)
  assert.equal(strength([flow(0), flow(0), flow(0), flow(0), flow(0), flow(0)]), null)
  const five = [flow(-10), flow(10), flow(-10), flow(10), flow(-10), flow(20)]
  assert.equal(strength(five), 2)
  assert.equal(strengthLabel(2), '强')
  assert.equal(strengthLabel(0.1), '偏弱')
  assert.equal(strengthLabel(null), '未校准')
})

test('窗口累计：5/20/60 按有数据的交易日取尾部', () => {
  const flows = Array.from({ length: 30 }, (_, index) => ({ date: `2026-01-${String(index + 1).padStart(2, '0')}`, net: index, covered: 1 }))
  const sums = windowSums(flows)
  assert.equal(sums['5d'], 25 + 26 + 27 + 28 + 29)
  assert.equal(sums['20d'], flows.slice(-20).reduce((sum, flow) => sum + flow.net, 0))
  assert.equal(sums['60d'], flows.reduce((sum, flow) => sum + flow.net, 0))
  assert.equal(tail(flows, 5).length, 5)
})

test('指数涨跌：取窗口首尾收盘，缺值/无变化给 null', () => {
  const rows = [['2026-11-03', 100], ['2026-11-30', 102]]
  assert.equal(indexChange(rows, '2026-11-03', '2026-11-30'), 2)
  assert.equal(indexChange(rows, '2026-11-04', '2026-11-30'), 2)
  assert.equal(indexChange([], '2026-11-03', '2026-11-30'), null)
  assert.equal(indexChange([['2026-11-03', 100]], '2026-11-03', '2026-11-30'), null)
})
