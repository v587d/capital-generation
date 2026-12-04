import assert from 'node:assert/strict'
import test from 'node:test'

import {
  HOLD_SHARE_UNIT,
  anchorOf,
  classifyHuijin,
  explainOf,
  pickInstitutions,
  reportPct,
  summarizeHolders,
} from '../national-team/holders-metrics.js'

/** Real `fund_top_holders` rows for 510300's 2025 annual report (hold_share unit = 万份). */
const MS_2025 = Date.parse('2025-12-31T00:00:00+08:00')
const MS_2024 = Date.parse('2024-12-31T00:00:00+08:00')
const ROWS = [
  { holder_name: '中央汇金资产管理有限责任公司', hold_share: 3_785_847.4974, hold_rate_pct: 42.62, report_date_ms: MS_2025, rank: 1 },
  { holder_name: '中央汇金投资有限责任公司', hold_share: 3_565_459.8859, hold_rate_pct: 40.14, report_date_ms: MS_2025, rank: 2 },
  { holder_name: '太平人寿保险有限公司', hold_share: 27_299.9551, hold_rate_pct: 0.31, report_date_ms: MS_2025, rank: 4 },
  { holder_name: '中央汇金投资有限责任公司', hold_share: 3_300_000, hold_rate_pct: 38.5, report_date_ms: MS_2024, rank: 1 },
  { holder_name: '中央汇金投资有限责任公司', hold_share: 9_999_999, hold_rate_pct: 1, report_date_ms: Date.parse('2022-12-31T00:00:00+08:00'), rank: 1 },
]

test('汇金识别：投资 / 资产管理两户，其他持有人不进底仓', () => {
  assert.equal(classifyHuijin('中央汇金投资有限责任公司'), 'invest')
  assert.equal(classifyHuijin('中央汇金资产管理有限责任公司'), 'asset')
  assert.equal(classifyHuijin('太平人寿保险有限公司'), null)
  assert.equal(classifyHuijin(null), null)
})

test('单位换算：万份 ×10000 = 份，510300 年报两户合计 735.1 亿份', () => {
  assert.equal(HOLD_SHARE_UNIT, 10_000)
  const [period] = summarizeHolders(ROWS, ['2025-12-31'])
  assert.equal(period.report, '2025-12-31')
  assert.equal(period.investShare, 35_654_598_859)
  assert.equal(period.assetShare, 37_858_474_974)
  assert.equal(period.holdShare, 73_513_073_833)
  assert.ok(Math.abs(period.holdShare / 1e8 - 735.13) < 0.01, `合计 ${period.holdShare / 1e8} 亿份与 735.1 不符`)
  assert.equal(period.ratePct, 82.76)
})

test('报告期过滤：只保留 §3.4 的三期，2022 年报与保险户都不进', () => {
  const periods = summarizeHolders(ROWS)
  assert.deepEqual(periods.map((item) => item.report), ['2024-12-31', '2025-12-31'])
  assert.equal(periods.every((item) => item.holdShare !== 9_999_999 * HOLD_SHARE_UNIT), true)
})

test('缺户处理：只有资管一户时合计等于该户，占比也只算已披露的那户', () => {
  const [period] = summarizeHolders([ROWS[0]], ['2025-12-31'])
  assert.equal(period.investShare, null)
  assert.equal(period.holdShare, period.assetShare)
  assert.equal(period.ratePct, 42.62)
})

test('机构占比：取最新报告期，合并口径优先于独立口径', () => {
  const picked = pickInstitutions([
    { merge_scope: 'separate', report_date_ms: Date.parse('2026-03-31T00:00:00+08:00'), ins_position: 30 },
    { merge_scope: 'merged', report_date_ms: Date.parse('2026-06-30T00:00:00+08:00'), ins_position: 42 },
    { merge_scope: 'separate', report_date_ms: Date.parse('2026-06-30T00:00:00+08:00'), ins_position: 38 },
  ])
  assert.deepEqual(picked, { asOf: '2026-06-30', insPositionPct: 42 })
  assert.deepEqual(pickInstitutions([]), { asOf: null, insPositionPct: null })
})

test('占份额比：分子固定，只有总份额跌破年报持仓时停止计算', () => {
  const stable = anchorOf(73_513_073_833, 88_830_000_000)
  assert.equal(stable.anchored, true)
  assert.equal(stable.pct, 82.8)
  assert.equal(stable.note, null)

  const broken = anchorOf(73_513_073_833, 55_731_000_000)
  assert.equal(broken.anchored, false)
  assert.equal(broken.pct, null, '锚定失效时不得给出占比')
  assert.equal(broken.note, 'total_share_below_anchor')

  assert.equal(anchorOf(null, 1e10).note, 'no_anchor')
  assert.equal(anchorOf(1e10, null).note, 'no_total_share')
})

test('解释度：汇金净增 ÷ 基金净增，缺总份额或口径不一致时给 null', () => {
  const ok = explainOf(73_513_073_833, 60_000_000_000, 88_830_000_000, 80_000_000_000)
  assert.equal(ok.deltaHoldShare, 13_513_073_833)
  assert.equal(ok.deltaTotalShare, 8_830_000_000)
  assert.ok(Math.abs(ok.value - 153.0) < 0.1)
  assert.equal(ok.meaningful, true)

  assert.equal(explainOf(1e10, 9e9, 1e9, 9e8).note, 'inconsistent_units')
  assert.equal(explainOf(1e10, 9e9, null, 9e8).note, 'missing_totals')

  // 净增太小：解释度被散户申赎主导，直接不给数值（否则会出现 -2000% 这种读数）。
  const noisy = explainOf(1e10, 9.9e9, 1.001e11, 1e11)
  assert.equal(noisy.meaningful, false)
  assert.equal(noisy.value, null)
  assert.equal(noisy.note, 'below_threshold')
  // 基金净增为负而汇金净增为正时，比值符号会误导；同样落在阈值内不给值。
  const opposite = explainOf(7.35e10, 6.22e10, 5.57e10, 8.93e10)
  assert.equal(opposite.value, null)
  assert.equal(opposite.meaningful, false)
})

test('报告期占比：优先用报告日总份额；算出来超过 100% 时回退到披露占比', () => {
  assert.deepEqual(reportPct(735_130_738_330, 888_300_000_000, 82.76), { pct: 82.8, source: 'total_share' })
  assert.deepEqual(reportPct(735_130_738_330, null, 82.76), { pct: 82.76, source: 'disclosed_rate' })
  // 单位错位会让占比超过 100%：此时用披露占比，绝不打印不可能的数字。
  assert.deepEqual(reportPct(735_130_738_330, 950_000_000, 82.76), { pct: 82.76, source: 'disclosed_rate' })
  assert.deepEqual(reportPct(null, null, null), { pct: null, source: null })
})
