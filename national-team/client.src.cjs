// Browser half of `@v587d/national-team`: one sidebar entry plus its `main` panel. Every number
// comes from this package's own route; a missing value prints "—" and never 0, and all charts are
// plain SVG (no chart library, no page globals). No turn-tail slot and no custom session events.
const { createElement: h, useEffect, useMemo, useRef, useState } = require('react')
const {
  IconDataOutlineRegular,
  IconRefreshOutlineRegular,
} = require('@deepseek-ai/dsh-client-ui-primitives')

const ENTRY_NAME = 'capital-national-team'
const NS = 'capital.nationalTeam'
const PANEL_ID = 'capital-national-team'
const ROUTE = '/capital-national-team'
const STYLE_ID = 'capital-national-team-css'
const STATUS_POLL_MS = 2000
const MAX_POINTS = 250
const DAY_MS = 86400000
const YI = 1e8
const NONE = '—'
const DEFAULT_RANGE = '3m'
const RANGE_OPTIONS = [
  { id: '3m', labelKey: 'range.3m' },
  { id: '6m', labelKey: 'range.6m' },
  { id: '1y', labelKey: 'range.1y' },
]
const ERROR_CODES = new Set([
  'invalid_query',
  'not_found',
  'sync_running',
  'store_unavailable',
  'upstream_unavailable',
  'internal',
  'unauthorized',
  'network',
  'unknown',
])
// Host-supplied Chinese labels → this page's dictionary. Anything unknown is shown verbatim.
const STRENGTH_LABELS = { 强: 'strength.veryStrong', 偏强: 'strength.strong', 中性: 'strength.neutral', 偏弱: 'strength.weak', 未校准: 'strength.uncalibrated' }

const zh = {
  panel: '国家队动向',
  title: '国家队动向',
  asOf: '数据截至',
  coverage: '覆盖',
  coverageMissing: '缺口 {n} 只',
  'range.label': '区间',
  'range.3m': '近3个月',
  'range.6m': '近6个月',
  'range.1y': '近一年',
  refresh: '刷新',
  refreshing: '刷新中…',
  sync: '同步数据',
  syncing: '同步中…',
  'sync.running': '已提交同步，回补结束后自动刷新。',
  'sync.fresh': '数据已是最新。',
  'sync.failed': '同步失败',
  retry: '重试',
  loading: '正在读取…',
  'progress.label': '历史回补进度',
  'state.confirmed': '已确认',
  'state.provisional': '预估',
  'state.backfilling': '回补中',
  'state.empty': '无数据',
  'state.error': '同步失败',
  'state.revised': '已修订 {n} 处',
  'basis.close': '按收盘价估算',
  'basis.nav': '按净值估算',
  'hint.direction': '当日池净额 = Σ（当日份额 − 上一交易日份额）× 当日不复权收盘价，20 只加总后取符号：正为净申购、负为净赎回。金额是估算值、含全部投资者。',
  'hint.strength': '当天净额绝对值 ÷ 前 20 个交易日净额绝对值的均值（不含当日）。≥1.5 强、≥0.8 偏强、≥0.35 中性、其余偏弱；副行「×0.60 倍」就是该比值，前 20 日有效样本不足 5 日显示「未校准」。',
  'hint.flowRate': '流入率(%) = 当日 Δ份额 ÷ 上一交易日份额 × 100%。正值为净申购、负值为净赎回；分母是上一交易日该 ETF 的份额（不是规模，也不含价格变动）。',
  'hint.close': '二级市场不复权收盘价（交易所收盘价），不是基金单位净值 NAV。净申赎金额（Δ份额 × 收盘价）与规模（份额 × 收盘价）都用它估算，因此带折溢价误差；净值口径在 P2。',
  'hint.breadth': '当日净申购的成员数 ÷ 当日有数据的成员数（共 20 只）。副行「流入 5 · 流出 15」是只数，不是金额占比，也不是指数组数。',
  'hint.persistence': '从最新交易日往前数连续同向（净申购或净赎回）的交易日数，遇到相反方向即停。固定回看 120 个交易日，与区间切换无关。',
  'hint.divergence': '逐个指数组比较「当日该组指数涨跌幅」与「当日该组净额符号」，符号相反记一次背离——各组跟着自己跟踪的指数比，不统一用沪深300。「有」= 至少一个组背离；副行是第一个背离组（组名、指数当日涨跌幅、资金方向）并标出共几组。两条腿都取当日，与区间切换无关。',
  'card.direction': '方向',
  'card.strength': '强度',
  'card.breadth': '广度',
  'card.persistence': '持续性',
  'card.divergence': '背离',
  'dir.inflow': '净申购',
  'dir.outflow': '净赎回',
  'dir.flat': '持平',
  'strength.veryStrong': '强',
  'strength.strong': '偏强',
  'strength.neutral': '中性',
  'strength.weak': '偏弱',
  'strength.uncalibrated': '未校准',
  'strength.multiple': '×{ratio} 倍',
  'breadth.text': '流入 {inflow} · 流出 {outflow}',
  'breadth.total': '共 {total} 只',
  'persistence.text': '连续 {n} 日',
  'persistence.none': '无连续同向',
  'divergence.has': '有',
  'divergence.none': '无',
  'divergence.more': '共 {n} 组背离',
  'chart.daily': '每日净申赎',
  'chart.cum': '累计净申赎',
  'chart.flow': '净申赎',
  'chart.flowTitle': '净申赎（单位：{unit}，截至 {asOf}）',
  'unit.yi': '亿元',
  'unit.sharesYi': '亿份',
  'chart.week': '按周聚合',
  'chart.empty': '区间内没有可绘制的数据',
  'tip.net': '净申赎',
  'tip.cum': '区间累计',
  'tip.week': '周合计',
  'table.groups': '分指数',
  'table.etfs': '单只明细',
  'table.empty': '暂无数据',
  'col.index': '指数',
  'col.net': '组净额(亿元)',
  'col.buy': '买入',
  'col.sell': '卖出',
  'col.breadth': '广度(净购/总数)',
  'col.cum5': '近5日',
  'col.cum20': '近20日',
  'col.cum60': '近60日',
  'col.count': '只数',
  'col.code': '代码',
  'col.name': '简称',
  'col.track': '跟踪指数',
  'col.shares': '份额(亿份)',
  'col.deltaShares': '份额变动(亿份)',
  'col.netAmount': '净申赎(亿元)',
  'col.flowRate': '流入率(%)',
  'col.scale': '规模(亿元)',
  'col.amount': '成交额(亿元)',
  'col.close': '收盘价',
  'sort.asc': '升序',
  'sort.desc': '降序',
  'sort.none': '未排序',
  'gap.hint': '该只当日没有官方份额，按缺口处理，不补前值。',
  'gap.badge': '缺口',
  'detail.back': '返回总览',
  'detail.loading': '正在读取单只明细…',
  'detail.error': '单只明细读取失败',
  'detail.empty': '该区间没有可用的份额序列',
  'detail.shares': '份额',
  'detail.net': '净申赎',
  'detail.flowRate': '流入率',
  'detail.asOf': '截至',
  'detail.chart': '份额与涨跌幅',
  'detail.axisNote': '左右轴量纲不同：左轴为份额（亿份），右轴为区间归一化涨跌幅（%）。',
  'detail.legendShares': '份额（亿份）',
  'detail.legendClose': '收盘价（%）',
  'detail.legendIndex': '指数（%）',
  'detail.recent': '最近 10 日净申赎',
  'detail.colDate': '日期',
  'detail.colDelta': '份额变动(亿份)',
  'detail.colNet': '净申赎(亿元)',
  'empty.title': '尚未同步',
  'empty.body': '还没有官方份额数据，先执行一次同步。',
  'error.title': '读取失败',
  'error.code': '错误码',
  'error.hint': '页面不会用 0 填补失败；上一次成功的结果会保留到下次成功。',
  'error.lastSync': '上次成功同步',
  'error.notSynced': '尚未成功同步',
  'error.invalid_query': '请求参数不被接受',
  'error.not_found': '池内没有该标的',
  'error.sync_running': '同步正在进行，请稍后再试',
  'error.store_unavailable': '数据存储不可用',
  'error.upstream_unavailable': '上游数据源暂时不可用',
  'error.internal': '服务内部错误',
  'error.unauthorized': '登录状态已失效，请先回到宿主窗口重新登录',
  'error.network': '网络请求失败',
  'error.unknown': '未知错误',
  'footer.summary': '份额来自交易所官方披露（T+1）；金额为估算值，不代表任何特定机构。',
  'footer.basisTitle': '估算口径',
  'footer.basisBody': '份额来自上交所/深交所官方披露（T+1 确认），金额为按当日不复权收盘价估算的净申购/赎回（P2 增加净值口径），含全部投资者，不代表任何特定机构账户的买卖。',
  'footer.holdersTitle': '持仓说明',
  'footer.holdersBody': '汇金持仓为 2025 年年报静态值（此后不再逐只披露）；机构占比为 2026-06-30 报告期。',
  'footer.disclaimerTitle': '免责',
  'footer.disclaimerBody': '深交所自 2026-11-30 起停发 ETF 实时申赎指标；盘中折溢价、内外盘与成交强度只用于推断，不是申赎数据。本页不构成投资建议。',
  'footer.trigger': '口径与免责',
}

const en = {
  panel: 'National Team',
  title: 'National Team Flows',
  asOf: 'As of',
  coverage: 'Coverage',
  coverageMissing: '{n} gaps',
  'range.label': 'Range',
  'range.3m': 'Last 3 months',
  'range.6m': 'Last 6 months',
  'range.1y': 'Last year',
  refresh: 'Refresh',
  refreshing: 'Refreshing…',
  sync: 'Sync data',
  syncing: 'Syncing…',
  'sync.running': 'Sync submitted; the page refreshes when the backfill finishes.',
  'sync.fresh': 'Data is already up to date.',
  'sync.failed': 'Sync failed',
  retry: 'Retry',
  loading: 'Loading…',
  'progress.label': 'Backfill progress',
  'state.confirmed': 'Confirmed',
  'state.provisional': 'Provisional',
  'state.backfilling': 'Backfilling',
  'state.empty': 'No data',
  'state.error': 'Sync failed',
  'state.revised': '{n} revisions',
  'basis.close': 'Estimated at close',
  'basis.nav': 'Estimated at NAV',
  'hint.direction': 'Pool net = Σ(today shares − previous session shares) × today unadjusted close, summed over 20 ETFs, then signed: positive = net subscription, negative = net redemption. Amounts are estimates covering all investors.',
  'hint.strength': '|today net| ÷ mean |net| of the previous 20 sessions (excluding today). ≥1.5 strong, ≥0.8 firm, ≥0.35 neutral, else weak; the "×0.60" line is that ratio. Fewer than 5 usable sessions reads "uncalibrated".',
  'hint.close': 'Secondary-market closing price (unadjusted exchange close), not the fund NAV. Net creation/redemption amounts (Δshares × close) and scale (shares × close) are estimated with it, so they carry a premium/discount error; NAV basis is P2.',
  'hint.flowRate': 'Flow rate (%) = today Δshares ÷ previous-session shares × 100. Positive = net subscription, negative = net redemption; the denominator is the ETF\'s own share count, not its scale, and no price change is involved.',
  'hint.breadth': 'ETFs with net subscription ÷ ETFs that disclosed today (20 in the pool). The "In 5 · Out 15" line counts funds, not money share, and not index groups.',
  'hint.persistence': 'Consecutive sessions of the same sign (net subscription or net redemption) counted back from the latest session; stops at the first opposite day. Fixed 120-session lookback, independent of the range tabs.',
  'hint.divergence': 'Per index group, compare that group\'s own index change today with that group\'s net sign: opposite signs count as one divergence — each group is measured against its tracked index, not against a shared 沪深300. “Yes” means at least one group diverges; the line names the first one (group, index move, money direction) plus the group count. Both legs are today only, independent of the range tabs.',
  'card.direction': 'Direction',
  'card.strength': 'Strength',
  'card.breadth': 'Breadth',
  'card.persistence': 'Persistence',
  'card.divergence': 'Divergence',
  'dir.inflow': 'Net creation',
  'dir.outflow': 'Net redemption',
  'dir.flat': 'Flat',
  'strength.veryStrong': 'Very strong',
  'strength.strong': 'Strong',
  'strength.neutral': 'Neutral',
  'strength.weak': 'Weak',
  'strength.uncalibrated': 'Not calibrated',
  'strength.multiple': '×{ratio}',
  'breadth.text': 'In {inflow} · Out {outflow}',
  'breadth.total': '{total} in total',
  'persistence.text': '{n} day(s) running',
  'persistence.none': 'No same-direction run',
  'divergence.has': 'Yes',
  'divergence.none': 'None',
  'divergence.more': '{n} groups',
  'chart.daily': 'Daily net flow',
  'chart.cum': 'Cumulative net flow',
  'chart.flow': 'Net flow',
  'chart.flowTitle': 'Net flow (unit: {unit}, as of {asOf})',
  'unit.yi': 'CNY 100M',
  'unit.sharesYi': '100M shares',
  'chart.week': 'Aggregated weekly',
  'chart.empty': 'Nothing to plot in this range',
  'tip.net': 'Net flow',
  'tip.cum': 'Cumulative',
  'tip.week': 'Weekly total',
  'table.groups': 'By index',
  'table.etfs': 'By ETF',
  'table.empty': 'No rows',
  'col.index': 'Index',
  'col.net': 'Net (CNY 100M)',
  'col.buy': 'Buy',
  'col.sell': 'Sell',
  'col.breadth': 'Breadth (in/total)',
  'col.cum5': '5D',
  'col.cum20': '20D',
  'col.cum60': '60D',
  'col.count': 'ETFs',
  'col.code': 'Code',
  'col.name': 'Name',
  'col.track': 'Index',
  'col.shares': 'Shares (100M)',
  'col.deltaShares': 'Share change (100M)',
  'col.netAmount': 'Net (CNY 100M)',
  'col.flowRate': 'Flow rate (%)',
  'col.scale': 'Scale (CNY 100M)',
  'col.amount': 'Turnover (CNY 100M)',
  'col.close': 'Close',
  'sort.asc': 'ascending',
  'sort.desc': 'descending',
  'sort.none': 'not sorted',
  'gap.hint': 'No official shares for this day; kept as a gap, never filled with a previous value.',
  'gap.badge': 'gap',
  'detail.back': 'Back to overview',
  'detail.loading': 'Loading series…',
  'detail.error': 'Series failed to load',
  'detail.empty': 'No share series in this range',
  'detail.shares': 'Shares',
  'detail.net': 'Net flow',
  'detail.flowRate': 'Flow rate',
  'detail.asOf': 'As of',
  'detail.chart': 'Shares vs. change',
  'detail.axisNote': 'The two axes use different units: left is shares (100M), right is change normalized to the range start (%).',
  'detail.legendShares': 'Shares (100M)',
  'detail.legendClose': 'Close (%)',
  'detail.legendIndex': 'Index (%)',
  'detail.recent': 'Net flow, last 10 sessions',
  'detail.colDate': 'Date',
  'detail.colDelta': 'Share change (100M)',
  'detail.colNet': 'Net (CNY 100M)',
  'empty.title': 'Not synced yet',
  'empty.body': 'No official share data yet — run a sync first.',
  'error.title': 'Read failed',
  'error.code': 'Error code',
  'error.hint': 'Failures are never drawn as 0; the last good result stays until the next success.',
  'error.lastSync': 'Last successful sync',
  'error.notSynced': 'Never synced successfully',
  'error.invalid_query': 'Request parameters rejected',
  'error.not_found': 'That symbol is not in the pool',
  'error.sync_running': 'A sync is already running — try again later',
  'error.store_unavailable': 'Data storage unavailable',
  'error.upstream_unavailable': 'Upstream data source unavailable',
  'error.internal': 'Internal service error',
  'error.unauthorized': 'Session expired — sign back in to the host first',
  'error.network': 'Network request failed',
  'error.unknown': 'Unknown error',
  'footer.summary': 'Shares come from official exchange disclosures (T+1); amounts are estimates and name no specific institution.',
  'footer.basisTitle': 'Estimate basis',
  'footer.basisBody': 'Shares come from official SSE/SZSE disclosures (T+1 confirmed). Amounts are net creation/redemption estimated with the unadjusted closing price (NAV basis arrives in P2), cover all investors, and do not represent any specific institutional account.',
  'footer.holdersTitle': 'Holdings note',
  'footer.holdersBody': 'Central Huijin holdings are the static 2025 annual-report values (no per-ETF disclosure since); institution share is the 2026-06-30 reporting period.',
  'footer.disclaimerTitle': 'Disclaimer',
  'footer.disclaimerBody': 'SZSE stopped publishing real-time ETF creation/redemption metrics on 2026-11-30; intraday premium, order-flow and turnover intensity are inference only, not creation/redemption data. This page is not investment advice.',
  'footer.trigger': 'Basis & disclaimer',
}

const CSS = `
.cnt-page { display: flex; flex-direction: column; height: 100%; min-height: 0; overflow-y: auto; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); --cnt-card: var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-layer-1)); --cnt-up: var(--dsw-alias-state-error-primary); --cnt-down: var(--dsw-alias-state-success-primary); --cnt-flat: var(--dsw-alias-label-secondary); --cnt-grid: color-mix(in srgb, var(--dsw-alias-border-l2) 55%, transparent); }
.cnt-inner { display: flex; flex: 1; flex-direction: column; gap: 16px; width: 100%; max-width: 1180px; margin: 0 auto; padding: 24px 32px 32px; }
.cnt-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.cnt-headmain { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.cnt-title { margin: 0; font-size: 26px; line-height: 32px; font-weight: 650; letter-spacing: -.2px; }
.cnt-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 10px; min-width: 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); font-variant-numeric: tabular-nums; }
.cnt-metaitem { display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; }
.cnt-badge { display: inline-flex; align-items: center; height: 20px; padding: 0 8px; border-radius: 6px; background: var(--dsw-alias-bg-module-platform); color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 16px; white-space: nowrap; }
.cnt-badge[data-tone="ok"] { color: var(--dsw-alias-state-success-primary); }
.cnt-badge[data-tone="warn"] { color: var(--dsw-alias-state-warn-primary); }
.cnt-badge[data-tone="busy"] { color: var(--dsw-alias-state-business-primary); }
.cnt-badge[data-tone="danger"] { color: var(--dsw-alias-state-error-primary); }
.cnt-progress { display: flex; align-items: center; gap: 10px; min-width: 0; }
.cnt-progresstrack { position: relative; flex: 0 1 220px; height: 4px; border-radius: 2px; background: var(--dsw-alias-bg-module-platform); overflow: hidden; }
.cnt-progressfill { position: absolute; top: 0; bottom: 0; left: 0; border-radius: 2px; background: var(--dsw-alias-state-business-primary); transition: width .3s ease; }
.cnt-progresstext { flex: none; font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-tertiary); font-variant-numeric: tabular-nums; }
.cnt-headactions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; flex: none; }
.cnt-tabs { display: inline-flex; flex: none; align-items: center; gap: 2px; margin-left: auto; padding: 2px; border-radius: 10px; background: var(--dsw-alias-bg-module-platform); }
.cnt-tab { height: 30px; padding: 0 12px; border: none; border-radius: 8px; background: transparent; color: var(--dsw-alias-label-secondary); font-family: inherit; font-size: 12.5px; line-height: 20px; white-space: nowrap; cursor: pointer; }
.cnt-tab:hover { color: var(--dsw-alias-label-primary); }
.cnt-tab[aria-selected="true"] { background: var(--dsw-alias-bg-layer-3, var(--dsw-alias-bg-base)); color: var(--dsw-alias-label-primary); font-weight: 600; }
.cnt-weektag { padding: 0 5px; border-radius: 4px; background: var(--dsw-alias-bg-module-platform); color: var(--dsw-alias-label-tertiary); font-size: 10.5px; line-height: 15px; font-weight: 400; }
.cnt-btn { display: inline-flex; align-items: center; gap: 6px; flex: none; height: 34px; padding: 0 14px; border: .5px solid var(--dsw-alias-border-l1); border-radius: 10px; background: var(--dsw-alias-bg-module-platform); color: var(--dsw-alias-label-primary); font-family: inherit; font-size: 12.5px; line-height: 20px; font-weight: 500; cursor: pointer; }
.cnt-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.cnt-btn:disabled { opacity: .45; cursor: not-allowed; }
.cnt-btnprimary { border: .5px solid color-mix(in srgb, var(--dsw-alias-state-business-primary) 25%, transparent); background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 12%, transparent); color: var(--dsw-alias-state-business-primary); }
.cnt-btnprimary:hover:not(:disabled) { background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 20%, transparent); }
.cnt-page button:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 1px; }
.cnt-banner { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 12px; border: .5px solid var(--dsw-alias-border-l2); border-radius: 10px; background: var(--dsw-alias-bg-module-platform); font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.cnt-banner[data-tone="error"] { border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 30%, transparent); color: var(--dsw-alias-state-error-primary); }
.cnt-bannertext { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.cnt-bannercode { flex: none; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; color: var(--dsw-alias-label-tertiary); }
.cnt-cards { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 12px; }
.cnt-card { display: flex; flex-direction: column; min-width: 0; border: .5px solid var(--dsw-alias-border-l1); border-radius: 14px; background: var(--cnt-card); }
.cnt-statcard { gap: 4px; padding: 12px 14px; }
.cnt-cardlabel { display: flex; align-items: center; gap: 4px; font-size: 11px; line-height: 16px; letter-spacing: .2px; color: var(--dsw-alias-label-tertiary); }
.cnt-statcard { position: relative; }
.cnt-hint { display: inline-flex; vertical-align: middle; }
.cnt-hintbtn { width: 14px; height: 14px; padding: 0; border: .5px solid var(--dsw-alias-border-l3); border-radius: 50%; background: transparent; color: var(--dsw-alias-label-tertiary); font-family: inherit; font-size: 10px; line-height: 12px; font-weight: 600; cursor: help; }
.cnt-hintbtn:hover { border-color: var(--dsw-alias-label-secondary); color: var(--dsw-alias-label-primary); }
.cnt-hintbody { position: absolute; z-index: 3; top: calc(100% + 6px); left: 8px; right: 8px; padding: 8px 10px; border: .5px solid var(--dsw-alias-border-l2); border-radius: 10px; background: var(--dsw-alias-bg-layer-3, var(--cnt-card)); color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 16px; font-weight: 400; letter-spacing: 0; white-space: normal; opacity: 0; visibility: hidden; transition: opacity .12s ease; pointer-events: none; }
.cnt-hint:hover .cnt-hintbody, .cnt-hint:focus-within .cnt-hintbody { opacity: 1; visibility: visible; }
.cnt-table th .cnt-hint { margin-right: 4px; }
.cnt-table th .cnt-hintbody { left: auto; right: 0; width: max-content; max-width: 240px; text-align: left; }
.cnt-cardvalue { font-size: 19px; line-height: 26px; font-weight: 650; font-variant-numeric: tabular-nums; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.cnt-cardsub { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.cnt-up { color: var(--cnt-up); }
.cnt-down { color: var(--cnt-down); }
.cnt-flat { color: var(--cnt-flat); }
.cnt-cardhead { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 12px; padding: 12px 14px 0; }
.cnt-cardhead-table { padding-left: 10px; padding-right: 10px; }
.cnt-cardtitle { flex: none; font-size: 12.5px; line-height: 18px; font-weight: 600; }
.cnt-cardnote { margin-left: auto; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-tertiary); font-variant-numeric: tabular-nums; }
.cnt-chartbody { padding: 8px 12px 12px; }
.cnt-chartempty { padding: 30px 12px; text-align: center; font-size: 12.5px; line-height: 18px; color: var(--dsw-alias-label-tertiary); }
.cnt-chartsvg { display: block; width: 100%; height: auto; }
.cnt-chartwrap { position: relative; }
.cnt-flowplot { display: flex; flex-direction: column; }
.cnt-flowplot + .cnt-flowplot { margin-top: 10px; }
.cnt-subhead { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 14px; padding: 0 2px 2px; }
.cnt-subtitle { font-size: 12px; line-height: 18px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.cnt-subhead .cnt-legend { padding: 0; }
.cnt-cross { stroke: var(--dsw-alias-border-l3); stroke-width: 1; stroke-dasharray: 3 3; }
.cnt-dot-hover { fill: var(--dsw-alias-label-primary); }
.cnt-swatch-cum { background: var(--dsw-alias-state-business-primary); }
.cnt-hit { fill: transparent; pointer-events: all; }
.cnt-bandhover { fill: color-mix(in srgb, var(--dsw-alias-label-primary) 7%, transparent); }
.cnt-tip { position: absolute; z-index: 2; display: flex; flex-direction: column; gap: 2px; width: max-content; padding: 7px 10px; border: .5px solid var(--dsw-alias-border-l2); border-radius: 10px; background: var(--dsw-alias-bg-layer-3, var(--cnt-card)); font-size: 11.5px; line-height: 16px; font-variant-numeric: tabular-nums; white-space: nowrap; pointer-events: none; }
.cnt-tip[data-side="start"][data-vert="above"] { transform: translate(12px, calc(-100% - 14px)); }
.cnt-tip[data-side="start"][data-vert="below"] { transform: translate(12px, 16px); }
.cnt-tip[data-side="end"][data-vert="above"] { transform: translate(calc(-100% - 12px), calc(-100% - 14px)); }
.cnt-tip[data-side="end"][data-vert="below"] { transform: translate(calc(-100% - 12px), 16px); }
.cnt-tipdate { font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-tertiary); }
.cnt-tiprow { display: flex; align-items: baseline; justify-content: space-between; gap: 14px; }
.cnt-tiplabel { color: var(--dsw-alias-label-secondary); }
.cnt-tipvalue { font-weight: 600; white-space: nowrap; }
.cnt-tipnote { font-size: 10.5px; line-height: 14px; color: var(--dsw-alias-label-tertiary); }
.cnt-axis { fill: var(--dsw-alias-label-tertiary); font-size: 11px; font-variant-numeric: tabular-nums; }
.cnt-axisunit { fill: var(--dsw-alias-label-tertiary); font-size: 10.5px; }
.cnt-grid { stroke: var(--cnt-grid); stroke-width: 1; shape-rendering: crispEdges; }
.cnt-zero { stroke: var(--dsw-alias-border-l3); stroke-width: 1; }
.cnt-bar-up { fill: var(--cnt-up); }
.cnt-bar-down { fill: var(--cnt-down); }
.cnt-line { fill: none; stroke-width: 1.6; stroke-linejoin: round; stroke-linecap: round; }
.cnt-line-cum { stroke: var(--dsw-alias-state-business-primary); }
.cnt-line-shares { stroke: var(--dsw-alias-brand-primary); }
.cnt-line-close { stroke: var(--dsw-alias-label-primary); }
.cnt-line-index { stroke: var(--dsw-alias-state-warn-primary); }
.cnt-dot { fill: var(--dsw-alias-state-business-primary); }
.cnt-legend { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 14px; padding: 0 2px 8px; font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-secondary); }
.cnt-legenditem { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
.cnt-swatch { display: inline-block; width: 12px; height: 2px; border-radius: 1px; }
.cnt-swatch-shares { background: var(--dsw-alias-brand-primary); }
.cnt-swatch-close { background: var(--dsw-alias-label-primary); }
.cnt-swatch-index { background: var(--dsw-alias-state-warn-primary); }
.cnt-swatch-up { width: 8px; height: 8px; border-radius: 2px; background: var(--cnt-up); }
.cnt-swatch-down { width: 8px; height: 8px; border-radius: 2px; background: var(--cnt-down); }
.cnt-scroll { overflow-x: auto; }
.cnt-table { width: 100%; min-width: 840px; border-collapse: collapse; font-size: 12.5px; }
.cnt-table-wide { min-width: 1000px; }
.cnt-table th { position: relative; padding: 9px 10px; font-size: 11px; line-height: 16px; font-weight: 500; letter-spacing: .2px; color: var(--dsw-alias-label-tertiary); text-align: right; white-space: nowrap; border-bottom: .5px solid var(--dsw-alias-border-l2); }
.cnt-table td { padding: 9px 10px; text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; border-bottom: .5px solid var(--dsw-alias-border-l2); }
.cnt-table th:first-child, .cnt-table td:first-child, .cnt-table .cnt-thleft { text-align: left; }
.cnt-table tbody tr:last-child td { border-bottom: none; }
.cnt-sortbtn { display: inline-flex; align-items: center; gap: 3px; max-width: 100%; padding: 2px 0; border: none; border-radius: 4px; background: transparent; color: inherit; font-family: inherit; font-size: inherit; line-height: inherit; font-weight: inherit; cursor: pointer; }
.cnt-sortbtn:hover { color: var(--dsw-alias-label-primary); }
.cnt-sortmark { position: absolute; right: 2px; top: 50%; transform: translateY(-50%); font-size: 10px; line-height: 1; color: var(--dsw-alias-state-business-primary); }
.cnt-thleft .cnt-sortmark { position: static; margin-left: 3px; transform: none; }
.cnt-etfrow { cursor: pointer; }
.cnt-etfrow:hover td { background: var(--dsw-alias-interactive-bg-hover); }
.cnt-etfrow[data-gap="true"] td { color: var(--dsw-alias-label-secondary); }
.cnt-etfcode { padding: 0; border: none; background: transparent; color: var(--dsw-alias-label-primary); font-family: inherit; font-size: 12.5px; line-height: 18px; font-variant-numeric: tabular-nums; cursor: pointer; }
.cnt-cellwrap { display: inline-flex; align-items: center; gap: 6px; min-width: 0; max-width: 100%; }
.cnt-etfname { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.cnt-gapbadge { flex: none; padding: 0 5px; border-radius: 4px; background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 16%, transparent); color: var(--dsw-alias-state-warn-primary); font-size: 10px; line-height: 15px; }
.cnt-empty { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 44px 16px; border: .5px dashed var(--dsw-alias-border-l2); border-radius: 14px; text-align: center; }
.cnt-emptytitle { font-size: 14px; line-height: 20px; font-weight: 600; }
.cnt-emptybody { max-width: 420px; font-size: 12.5px; line-height: 19px; color: var(--dsw-alias-label-tertiary); }
.cnt-skeleton { display: flex; flex-direction: column; gap: 12px; }
.cnt-skeletoncards { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 12px; }
.cnt-skeletoncard { height: 74px; border-radius: 14px; background: var(--dsw-alias-bg-skeleton); opacity: .5; }
.cnt-skeletonblock { height: 260px; border-radius: 14px; background: var(--dsw-alias-bg-skeleton); opacity: .5; }
.cnt-skeletonblock-sm { height: 180px; border-radius: 14px; background: var(--dsw-alias-bg-skeleton); opacity: .5; }
.cnt-detail { display: flex; flex-direction: column; gap: 16px; }
.cnt-overview { display: flex; flex-direction: column; gap: 16px; }
.cnt-detailhead { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; }
.cnt-back { display: inline-flex; align-items: center; gap: 4px; height: 28px; padding: 0 10px 0 6px; border: none; border-radius: 8px; background: transparent; color: var(--dsw-alias-label-secondary); font-family: inherit; font-size: 12.5px; line-height: 20px; cursor: pointer; }
.cnt-back:hover { background: var(--dsw-alias-interactive-bg-hover-accent); color: var(--dsw-alias-label-primary); }
.cnt-detailtitle { display: flex; align-items: baseline; flex-wrap: wrap; gap: 8px; min-width: 0; font-size: 18px; line-height: 24px; font-weight: 650; }
.cnt-detailcode { font-size: 12.5px; font-weight: 500; color: var(--dsw-alias-label-tertiary); font-variant-numeric: tabular-nums; }
.cnt-detailmeta { margin-left: auto; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); font-variant-numeric: tabular-nums; }
.cnt-bignums { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.cnt-bignum { display: flex; flex-direction: column; gap: 3px; padding: 12px 14px; border: .5px solid var(--dsw-alias-border-l1); border-radius: 14px; background: var(--cnt-card); }
.cnt-bignumlabel { font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-tertiary); }
.cnt-bignumvalue { font-size: 18px; line-height: 24px; font-weight: 650; font-variant-numeric: tabular-nums; }
.cnt-titlerow { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; }
.cnt-basis { position: relative; display: inline-flex; }
.cnt-basisbtn { display: inline-flex; align-items: center; gap: 5px; height: 26px; padding: 0 10px; border: .5px solid color-mix(in srgb, var(--dsw-alias-state-business-primary) 35%, transparent); border-radius: 8px; background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 12%, transparent); color: var(--dsw-alias-state-business-primary); font-family: inherit; font-size: 12px; line-height: 18px; font-weight: 500; cursor: help; }
.cnt-basisbtn:hover { background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 20%, transparent); }
.cnt-basiscircle { display: inline-flex; align-items: center; justify-content: center; width: 13px; height: 13px; border: .5px solid currentColor; border-radius: 50%; font-size: 9px; line-height: 1; }
.cnt-basispanel { position: absolute; z-index: 4; top: calc(100% + 6px); left: 0; width: max-content; max-width: 520px; padding: 10px 12px; border: .5px solid var(--dsw-alias-border-l2); border-radius: 10px; background: var(--dsw-alias-bg-layer-3, var(--cnt-card)); opacity: 0; visibility: hidden; transition: opacity .12s ease; pointer-events: none; }
.cnt-basis:hover .cnt-basispanel, .cnt-basis:focus-within .cnt-basispanel { opacity: 1; visibility: visible; }
.cnt-basissummary { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.cnt-basissection { margin-top: 8px; }
.cnt-basistitle { font-size: 11.5px; line-height: 17px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.cnt-basisbody { margin-top: 2px; font-size: 11.5px; line-height: 17px; color: var(--dsw-alias-label-tertiary); }
@media (max-width: 1040px) { .cnt-cards, .cnt-skeletoncards { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
@media (max-width: 720px) { .cnt-inner { padding: 20px 16px 28px; } .cnt-head { flex-direction: column; } .cnt-cards, .cnt-skeletoncards { grid-template-columns: repeat(2, minmax(0, 1fr)); } .cnt-bignums { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
`

const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value)
const FIXED2 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const FIXED3 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 3 })

function fill(template, values) {
  let text = String(template)
  for (const key of Object.keys(values)) text = text.split(`{${key}}`).join(String(values[key]))
  return text
}

/** Yuan → 亿 with two decimals; `signed` prefixes `+` on positives (magnitudes pass `false`). */
function yiText(value, signed = true) {
  if (!isFiniteNumber(value)) return NONE
  const text = FIXED2.format((value === 0 ? 0 : value) / YI)
  return signed && value > 0 ? `+${text}` : text
}

function sharesYiText(value, signed = true) {
  if (!isFiniteNumber(value)) return NONE
  const text = FIXED2.format((value === 0 ? 0 : value) / YI)
  return signed && value > 0 ? `+${text}` : text
}

function pctText(value) {
  if (!isFiniteNumber(value)) return NONE
  const text = FIXED2.format(value === 0 ? 0 : value)
  return value > 0 ? `+${text}%` : `${text}%`
}

function priceText(value) {
  return isFiniteNumber(value) ? FIXED3.format(value) : NONE
}

function countText(value) {
  return isFiniteNumber(value) ? String(value) : NONE
}

const toneOf = (value) => (isFiniteNumber(value) ? (value > 0 ? 'cnt-up' : value < 0 ? 'cnt-down' : 'cnt-flat') : 'cnt-flat')

function errorText(t, code) {
  return ERROR_CODES.has(code) ? t(`error.${code}`) : t('error.unknown')
}

function dateText(value) {
  return typeof value === 'string' && value.length >= 10 ? value.slice(0, 10) : NONE
}

function shortDate(value) {
  return typeof value === 'string' && value.length >= 10 ? value.slice(5, 10) : String(value)
}

function timeText(value) {
  if (!isFiniteNumber(value) || value <= 0) return NONE
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return NONE
  const pad = (part) => String(part).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function installStyles() {
  const doc = globalThis.document
  if (!doc || typeof doc.createElement !== 'function') return undefined
  if (doc.getElementById(STYLE_ID) !== null) return undefined
  const node = doc.createElement('style')
  node.id = STYLE_ID
  node.textContent = CSS
  const host = doc.head ?? doc.body
  if (host === undefined || typeof host.appendChild !== 'function') return undefined
  host.appendChild(node)
  return () => node.remove()
}

/**
 * One envelope for every route: `{ ok, data, meta }` on success, `{ ok:false, code, message }` on
 * failure. Accepts a bare payload too, so a `/status` that ships without the envelope still renders.
 */
async function requestJson(path, options = {}) {
  const { method = 'GET', query, body } = options
  let url = `${ROUTE}${path}`
  if (query !== undefined && query !== null) {
    const parts = []
    for (const key of Object.keys(query)) {
      const value = query[key]
      if (value === undefined || value === null) continue
      parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`)
    }
    if (parts.length > 0) url += `?${parts.join('&')}`
  }
  const init = { method, cache: 'no-store', credentials: 'same-origin' }
  if (method === 'POST') {
    init.headers = { 'content-type': 'application/json' }
    init.body = JSON.stringify(body ?? {})
  }
  let response
  try {
    response = await fetch(url, init)
  } catch {
    const failure = new Error('network')
    failure.code = 'network'
    throw failure
  }
  const text = await response.text()
  let payload = null
  try {
    payload = text.length > 0 ? JSON.parse(text) : null
  } catch {
    payload = null
  }
  const envelope = payload !== null && typeof payload === 'object' && !Array.isArray(payload) ? payload : null
  if (envelope !== null && envelope.ok === false) {
    const failure = new Error(typeof envelope.message === 'string' ? envelope.message : 'unknown')
    failure.code = typeof envelope.code === 'string' && envelope.code.length > 0 ? envelope.code : 'unknown'
    throw failure
  }
  if (response.ok !== true) {
    const failure = new Error('http')
    failure.code = response.status === 401 || response.status === 403 ? 'unauthorized' : 'upstream_unavailable'
    throw failure
  }
  return envelope !== null && 'data' in envelope ? envelope.data : envelope
}

function domainOf(values, includeZero) {
  let low = includeZero === true ? 0 : Number.POSITIVE_INFINITY
  let high = includeZero === true ? 0 : Number.NEGATIVE_INFINITY
  for (const value of values) {
    if (!isFiniteNumber(value)) continue
    if (value < low) low = value
    if (value > high) high = value
  }
  if (!(low <= high)) return null
  if (high === low) {
    const pad = Math.abs(high) * 0.1 || 1
    return [low - pad, high + pad]
  }
  const pad = (high - low) * 0.08
  return [low - pad, high + pad]
}

function tickIndices(count) {
  if (count <= 0) return []
  const step = Math.max(1, Math.ceil(count / 6))
  const out = []
  for (let index = 0; index < count; index += step) out.push(index)
  if (out[out.length - 1] !== count - 1) out.push(count - 1)
  return out
}

function linePath(values, xOf, yOf) {
  let path = ''
  let open = false
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index]
    if (!isFiniteNumber(value)) {
      open = false
      continue
    }
    path += `${open ? 'L' : 'M'}${xOf(index).toFixed(1)} ${yOf(value).toFixed(1)}`
    open = true
  }
  return path
}

/** Monday of the ISO week that contains `date`; unknown shapes fall back to the raw string. */
function weekKeyOf(date) {
  const stamp = Date.parse(`${date}T00:00:00Z`)
  if (!Number.isFinite(stamp)) return String(date)
  const weekday = new Date(stamp).getUTCDay()
  const offset = (weekday + 6) % 7
  return new Date(stamp - offset * DAY_MS).toISOString().slice(0, 10)
}

/** Bar/line data for the overview; beyond 250 sessions the bars aggregate to weeks. */
function buildFlowChart(series) {
  if (series === null || typeof series !== 'object') return null
  const dates = Array.isArray(series.dates) ? series.dates : null
  const net = Array.isArray(series.net) ? series.net : null
  if (dates === null || net === null || dates.length === 0 || net.length !== dates.length) return null
  const cum = Array.isArray(series.cum) && series.cum.length === dates.length ? series.cum : null
  if (dates.length <= MAX_POINTS) return { labels: dates, net, cum, weekly: false }
  const buckets = []
  for (let index = 0; index < dates.length; index += 1) {
    const key = weekKeyOf(dates[index])
    let bucket = buckets[buckets.length - 1]
    if (bucket === undefined || bucket.key !== key) {
      bucket = { key, label: dates[index], sum: 0, seen: false, cum: null }
      buckets.push(bucket)
    }
    const value = net[index]
    if (isFiniteNumber(value)) {
      bucket.sum += value
      bucket.seen = true
    }
    if (cum !== null && isFiniteNumber(cum[index])) bucket.cum = cum[index]
  }
  const labels = []
  const weeklyNet = []
  const weeklyCum = []
  let lastCum = null
  for (const bucket of buckets) {
    labels.push(bucket.label)
    weeklyNet.push(bucket.seen ? bucket.sum : null)
    if (bucket.cum !== null) lastCum = bucket.cum
    weeklyCum.push(lastCum)
  }
  return { labels, net: weeklyNet, cum: cum === null ? null : weeklyCum, weekly: true }
}

/** Range-relative % change per point; the first usable value is the baseline (0%). */
function normalizePct(values) {
  if (!Array.isArray(values) || values.length === 0) return null
  let base = null
  const out = new Array(values.length).fill(null)
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index]
    if (!isFiniteNumber(value) || value <= 0) continue
    if (base === null) base = value
    out[index] = (value / base - 1) * 100
  }
  return base === null ? null : out
}

function buildDetailModel(series) {
  if (series === null || typeof series !== 'object') return null
  const dates = Array.isArray(series.dates) ? series.dates : null
  const shares = Array.isArray(series.shares) ? series.shares : null
  if (dates === null || shares === null || dates.length === 0 || dates.length !== shares.length) return null
  const sharesYi = new Array(shares.length)
  for (let index = 0; index < shares.length; index += 1) {
    const value = shares[index]
    sharesYi[index] = isFiniteNumber(value) ? value / YI : null
  }
  return {
    labels: dates,
    sharesYi,
    closePct: normalizePct(series.close),
    indexPct: normalizePct(series.index),
  }
}

function strengthText(t, strength) {
  if (strength === null || typeof strength !== 'object') return NONE
  const label = typeof strength.label === 'string' ? strength.label : ''
  if (label.length > 0) {
    const key = STRENGTH_LABELS[label]
    return key === undefined ? label : t(key)
  }
  return NONE
}

/** Server sends both legs of the latest session; the wording is built here so it follows the locale. */
function divergenceText(t, divergence) {
  const list = Array.isArray(divergence) ? divergence.filter((item) => item !== null && typeof item === 'object') : []
  if (list.length === 0) return { label: t('divergence.none'), detail: NONE }
  const first = list[0]
  const name = typeof first.index === 'string' && first.index.length > 0 ? first.index : NONE
  const direction = isFiniteNumber(first.flow) ? (first.flow > 0 ? t('dir.inflow') : t('dir.outflow')) : NONE
  const more = list.length > 1 ? ` · ${fill(t('divergence.more'), { n: list.length })}` : ''
  return { label: t('divergence.has'), detail: `${name} ${pctText(first.indexChgPct)} · ${direction}${more}` }
}

const GROUP_COLUMNS = [
  { key: 'index', labelKey: 'col.index', left: true },
  { key: 'net', labelKey: 'col.net' },
  { key: 'buy', labelKey: 'col.buy' },
  { key: 'sell', labelKey: 'col.sell' },
  { key: 'breadth', labelKey: 'col.breadth' },
  { key: 'cum5', labelKey: 'col.cum5' },
  { key: 'cum20', labelKey: 'col.cum20' },
  { key: 'cum60', labelKey: 'col.cum60' },
  { key: 'count', labelKey: 'col.count' },
]

function groupSortValue(group, key) {
  if (key === 'index') return String(group.index ?? '')
  if (key === 'breadth') return isFiniteNumber(group.inflow) && isFiniteNumber(group.count) && group.count > 0 ? group.inflow / group.count : null
  const value = group[key]
  return isFiniteNumber(value) ? value : null
}

function sortGroups(groups, sort) {
  const list = Array.isArray(groups) ? groups.filter((group) => group !== null && typeof group === 'object') : []
  if (sort.key === null) return list
  const direction = sort.dir
  return list.slice().sort((left, right) => {
    const a = groupSortValue(left, sort.key)
    const b = groupSortValue(right, sort.key)
    if (a === null && b === null) return 0
    if (a === null) return 1
    if (b === null) return -1
    if (typeof a === 'string' || typeof b === 'string') return String(a).localeCompare(String(b), 'zh-Hans-CN') * direction
    return (a - b) * direction
  })
}

const RANGE_IDS = RANGE_OPTIONS.map((option) => option.id)

/** Range lives on the charts it re-scales: segmented tabs in the net-flow card head. */
function RangeTabs({ range, onChange, t }) {
  const move = (step) => {
    const next = RANGE_IDS[(RANGE_IDS.indexOf(range) + step + RANGE_IDS.length) % RANGE_IDS.length]
    if (next !== undefined && next !== range) onChange(next)
  }
  const onKeyDown = (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    move(event.key === 'ArrowRight' ? 1 : -1)
  }
  return h('div', { className: 'cnt-tabs', role: 'tablist', 'aria-label': t('range.label'), onKeyDown },
    RANGE_OPTIONS.map((option) => {
      const selected = range === option.id
      return h('button', {
        key: option.id,
        type: 'button',
        role: 'tab',
        className: 'cnt-tab',
        'aria-selected': selected ? 'true' : 'false',
        tabIndex: selected ? 0 : -1,
        onClick: () => onChange(option.id),
      }, t(option.labelKey))
    }))
}

function Hint({ label, hint }) {
  return h('span', { className: 'cnt-hint' },
    h('button', { type: 'button', className: 'cnt-hintbtn', 'aria-label': `${label}：${hint}` }, '?'),
    h('span', { className: 'cnt-hintbody', 'aria-hidden': 'true' }, hint))
}

function StatCard({ label, value, sub, tone, hint }) {
  return h('div', { className: 'cnt-card cnt-statcard' },
    h('div', { className: 'cnt-cardlabel' },
      h('span', null, label),
      hint === undefined || hint === null ? null : h(Hint, { label, hint })),
    h('div', { className: tone === undefined ? 'cnt-cardvalue' : `cnt-cardvalue ${tone}` }, value),
    h('div', { className: 'cnt-cardsub', title: sub }, sub))
}

function DirectionCards({ direction, t }) {
  const net = isFiniteNumber(direction?.net) ? direction.net : null
  const directionLabel = net === null ? NONE : net > 0 ? t('dir.inflow') : net < 0 ? t('dir.outflow') : t('dir.flat')
  const strength = direction?.strength ?? null
  const multiple = isFiniteNumber(strength?.ratio) ? fill(t('strength.multiple'), { ratio: FIXED2.format(strength.ratio) }) : NONE
  const breadth = direction?.breadth ?? null
  const hasBreadth = isFiniteNumber(breadth?.inflow) && isFiniteNumber(breadth?.outflow)
  const breadthLabel = hasBreadth ? fill(t('breadth.text'), { inflow: breadth.inflow, outflow: breadth.outflow }) : NONE
  const breadthSub = isFiniteNumber(breadth?.total) ? fill(t('breadth.total'), { total: breadth.total }) : NONE
  const persistence = direction?.persistence ?? null
  const days = isFiniteNumber(persistence?.days) ? persistence.days : null
  const sign = isFiniteNumber(persistence?.sign) ? persistence.sign : 0
  const persistenceLabel = days === null || days <= 0 || sign === 0 ? t('persistence.none') : fill(t('persistence.text'), { n: days })
  const persistenceSub = sign > 0 ? t('dir.inflow') : sign < 0 ? t('dir.outflow') : NONE
  const divergence = divergenceText(t, direction?.divergence)
  return h('div', { className: 'cnt-cards' },
    h(StatCard, { label: t('card.direction'), value: directionLabel, sub: `${yiText(net)} ${t('unit.yi')}`, tone: toneOf(net), hint: t('hint.direction') }),
    h(StatCard, { label: t('card.strength'), value: strengthText(t, strength), sub: multiple, hint: t('hint.strength') }),
    h(StatCard, { label: t('card.breadth'), value: breadthLabel, sub: breadthSub, hint: t('hint.breadth') }),
    h(StatCard, { label: t('card.persistence'), value: persistenceLabel, sub: persistenceSub, hint: t('hint.persistence') }),
    h(StatCard, { label: t('card.divergence'), value: divergence.label, sub: divergence.detail, hint: t('hint.divergence') }))
}

const BAR_VIEW = { width: 960, height: 224, left: 72, right: 20, top: 12, bottom: 28 }
const CUM_VIEW = { width: 960, height: 208, left: 72, right: 20, top: 12, bottom: 28 }
const DETAIL_VIEW = { width: 960, height: 300, left: 78, right: 66, top: 18, bottom: 28 }

const TIP_SIDE_MAX = 230
const TIP_ABOVE_MIN = 100

/** Pointer-anchored readout for one bar; keeps the bar itself unobstructed (no pointer events). */
function NetTooltip({ tip, chart, t }) {
  const net = chart.net[tip.index]
  const cum = chart.cum === null ? null : chart.cum[tip.index]
  const unit = t('unit.yi')
  return h('div', {
    className: 'cnt-tip',
    style: { left: `${tip.x.toFixed(1)}px`, top: `${tip.y.toFixed(1)}px` },
    'data-side': tip.x > tip.width - TIP_SIDE_MAX ? 'end' : 'start',
    'data-vert': tip.y >= TIP_ABOVE_MIN ? 'above' : 'below',
    'aria-hidden': 'true',
  },
  h('div', { className: 'cnt-tipdate' }, dateText(chart.labels[tip.index])),
  h('div', { className: 'cnt-tiprow' },
    h('span', { className: 'cnt-tiplabel' }, t('tip.net')),
    h('span', { className: `cnt-tipvalue ${toneOf(net)}` }, `${yiText(net)} ${unit}`)),
  cum === null ? null : h('div', { className: 'cnt-tiprow' },
    h('span', { className: 'cnt-tiplabel' }, t('tip.cum')),
    h('span', { className: `cnt-tipvalue ${toneOf(cum)}` }, `${yiText(cum)} ${unit}`)),
  chart.weekly ? h('div', { className: 'cnt-tipnote' }, t('tip.week')) : null)
}

function NetBarsChart({ chart, hovered, onHover, t }) {
  const values = chart.net
  const count = values.length
  const domain = domainOf(values, true)
  if (count === 0 || domain === null) return h('div', { className: 'cnt-chartempty' }, t('chart.empty'))
  const [low, high] = domain
  const plotWidth = BAR_VIEW.width - BAR_VIEW.left - BAR_VIEW.right
  const plotHeight = BAR_VIEW.height - BAR_VIEW.top - BAR_VIEW.bottom
  const band = plotWidth / count
  const barWidth = Math.max(1, Math.min(16, band * 0.66))
  const scaleY = (value) => BAR_VIEW.top + ((high - value) / (high - low)) * plotHeight
  const zeroY = scaleY(0)
  const ticks = tickIndices(count)
  const gridValues = [0, 1, 2, 3, 4].map((step) => high - ((high - low) * step) / 4)
  const lastTickX = BAR_VIEW.left + plotWidth
  const unit = t('unit.yi')
  const crossX = hovered === null ? null : (BAR_VIEW.left + hovered * band + band / 2).toFixed(1)
  return h('div', { className: 'cnt-flowplot' },
    h('div', { className: 'cnt-subhead' },
      h('span', { className: 'cnt-subtitle' }, t('chart.daily')),
      chart.weekly ? h('span', { className: 'cnt-weektag' }, t('chart.week')) : null,
      h('div', { className: 'cnt-legend' },
        h('span', { className: 'cnt-legenditem' }, h('span', { className: 'cnt-swatch cnt-swatch-up' }), t('dir.inflow')),
        h('span', { className: 'cnt-legenditem' }, h('span', { className: 'cnt-swatch cnt-swatch-down' }), t('dir.outflow')))),
    h('svg', {
      className: 'cnt-chartsvg',
      viewBox: `0 0 ${BAR_VIEW.width} ${BAR_VIEW.height}`,
      role: 'img',
      'aria-label': `${t('chart.daily')} · ${unit}`,
      preserveAspectRatio: 'xMidYMid meet',
    },
    gridValues.map((value, order) => {
      const y = scaleY(value)
      return h('g', { key: `cnt-bar-grid-${order}` },
        h('line', { className: 'cnt-grid', x1: BAR_VIEW.left, x2: lastTickX, y1: y, y2: y }),
        h('text', { className: 'cnt-axis', x: BAR_VIEW.left - 8, y: y + 3.5, textAnchor: 'end' }, yiText(value)))
    }),
    hovered === null ? null : h('rect', {
      className: 'cnt-bandhover',
      x: (BAR_VIEW.left + hovered * band).toFixed(1),
      y: BAR_VIEW.top,
      width: band.toFixed(1),
      height: plotHeight.toFixed(1),
    }),
    values.map((value, index) => {
      if (!isFiniteNumber(value)) return null
      const y = scaleY(value)
      const top = Math.min(y, zeroY)
      const height = Math.max(0.5, Math.abs(zeroY - y))
      return h('rect', {
        key: `cnt-bar-${index}`,
        className: value >= 0 ? 'cnt-bar-up' : 'cnt-bar-down',
        x: (BAR_VIEW.left + index * band + (band - barWidth) / 2).toFixed(1),
        y: top.toFixed(1),
        width: barWidth.toFixed(1),
        height: height.toFixed(1),
      })
    }),
    h('line', { className: 'cnt-zero', x1: BAR_VIEW.left, x2: lastTickX, y1: zeroY, y2: zeroY }),
    crossX === null ? null : h('line', { className: 'cnt-cross', x1: crossX, x2: crossX, y1: BAR_VIEW.top, y2: BAR_VIEW.top + plotHeight }),
    ticks.map((index) => {
      const anchor = index === 0 ? 'start' : index === count - 1 ? 'end' : 'middle'
      const x = index === 0 ? BAR_VIEW.left : index === count - 1 ? lastTickX : BAR_VIEW.left + index * band + band / 2
      return h('text', { key: `cnt-bar-tick-${index}`, className: 'cnt-axis', x, y: BAR_VIEW.height - 8, textAnchor: anchor }, shortDate(chart.labels[index]))
    }),
    // Bands (not the 1–16px bars) are the hit targets, so the whole column is hoverable.
    values.map((value, index) => h('rect', {
      key: `cnt-hit-${index}`,
      className: 'cnt-hit',
      x: (BAR_VIEW.left + index * band).toFixed(2),
      y: BAR_VIEW.top,
      width: band.toFixed(2),
      height: plotHeight.toFixed(2),
      onMouseMove: (event) => onHover(index, event),
    }))))
}

function CumLineChart({ chart, hovered, onHover, t }) {
  const values = chart.cum
  if (values === null) return h('div', { className: 'cnt-chartempty' }, t('chart.empty'))
  const count = values.length
  const domain = domainOf(values, true)
  if (count === 0 || domain === null) return h('div', { className: 'cnt-chartempty' }, t('chart.empty'))
  const [low, high] = domain
  const plotWidth = CUM_VIEW.width - CUM_VIEW.left - CUM_VIEW.right
  const plotHeight = CUM_VIEW.height - CUM_VIEW.top - CUM_VIEW.bottom
  const band = plotWidth / count
  const xOf = (index) => CUM_VIEW.left + index * band + band / 2
  const scaleY = (value) => CUM_VIEW.top + ((high - value) / (high - low)) * plotHeight
  const zeroY = scaleY(0)
  const ticks = tickIndices(count)
  const gridValues = [0, 1, 2, 3, 4].map((step) => high - ((high - low) * step) / 4)
  const lastTickX = CUM_VIEW.left + plotWidth
  const unit = t('unit.yi')
  const path = linePath(values, xOf, scaleY)
  let lastIndex = -1
  for (let index = values.length - 1; index >= 0; index -= 1) {
    if (isFiniteNumber(values[index])) {
      lastIndex = index
      break
    }
  }
  const crossX = hovered === null ? null : xOf(hovered)
  const hoverY = hovered === null || !isFiniteNumber(values[hovered]) ? null : scaleY(values[hovered])
  return h('div', { className: 'cnt-flowplot' },
    h('div', { className: 'cnt-subhead' },
      h('span', { className: 'cnt-subtitle' }, t('chart.cum'))),
    h('svg', {
      className: 'cnt-chartsvg',
      viewBox: `0 0 ${CUM_VIEW.width} ${CUM_VIEW.height}`,
      role: 'img',
      'aria-label': `${t('chart.cum')} · ${unit}`,
      preserveAspectRatio: 'xMidYMid meet',
    },
    gridValues.map((value, order) => {
      const y = scaleY(value)
      return h('g', { key: `cnt-cum-grid-${order}` },
        h('line', { className: 'cnt-grid', x1: CUM_VIEW.left, x2: lastTickX, y1: y, y2: y }),
        h('text', { className: 'cnt-axis', x: CUM_VIEW.left - 8, y: y + 3.5, textAnchor: 'end' }, yiText(value)))
    }),
    hovered === null ? null : h('rect', {
      className: 'cnt-bandhover',
      x: (CUM_VIEW.left + hovered * band).toFixed(1),
      y: CUM_VIEW.top,
      width: band.toFixed(1),
      height: plotHeight.toFixed(1),
    }),
    h('line', { className: 'cnt-zero', x1: CUM_VIEW.left, x2: lastTickX, y1: zeroY, y2: zeroY }),
    path === '' ? null : h('path', { className: 'cnt-line cnt-line-cum', d: path }),
    lastIndex < 0 ? null : h('circle', { className: 'cnt-dot', cx: xOf(lastIndex).toFixed(1), cy: scaleY(values[lastIndex]).toFixed(1), r: 2.6 }),
    crossX === null ? null : h('line', { className: 'cnt-cross', x1: crossX.toFixed(1), x2: crossX.toFixed(1), y1: CUM_VIEW.top, y2: CUM_VIEW.top + plotHeight }),
    hoverY === null ? null : h('circle', { className: 'cnt-dot cnt-dot-hover', cx: crossX.toFixed(1), cy: hoverY.toFixed(1), r: 3.2 }),
    ticks.map((index) => {
      const anchor = index === 0 ? 'start' : index === count - 1 ? 'end' : 'middle'
      const x = index === 0 ? CUM_VIEW.left : index === count - 1 ? lastTickX : xOf(index)
      return h('text', { key: `cnt-cum-tick-${index}`, className: 'cnt-axis', x, y: CUM_VIEW.height - 8, textAnchor: anchor }, shortDate(chart.labels[index]))
    }),
    values.map((value, index) => h('rect', {
      key: `cnt-cum-hit-${index}`,
      className: 'cnt-hit',
      x: (CUM_VIEW.left + index * band).toFixed(2),
      y: CUM_VIEW.top,
      width: band.toFixed(2),
      height: plotHeight.toFixed(2),
      onMouseMove: (event) => onHover(index, event),
    }))))
}

/** Both plots share one hovered session: a bar, a crosshair and a tooltip read the same day. */
function FlowCharts({ chart, t }) {
  const [tip, setTip] = useState(null)
  const wrapRef = useRef(null)
  // A new range rebuilds the point list, so any held index must go before it points at another day.
  useEffect(() => { setTip(null) }, [chart])
  const track = (index, event) => {
    const node = wrapRef.current
    if (node === null || typeof node.getBoundingClientRect !== 'function') return
    const box = node.getBoundingClientRect()
    if (!(box.width > 0) || !(box.height > 0)) return
    const x = event.clientX - box.left
    const y = event.clientY - box.top
    // Sub-2px moves keep the same object, so React bails out instead of re-rendering 250 bands.
    setTip((current) => (
      current !== null && current.index === index && Math.abs(current.x - x) < 2 && Math.abs(current.y - y) < 2
        ? current
        : { index, x, y, width: box.width, height: box.height }
    ))
  }
  const hovered = tip === null ? null : tip.index
  return h('div', { className: 'cnt-chartwrap cnt-flowwrap', ref: wrapRef, onMouseLeave: () => setTip(null) },
    h(NetBarsChart, { chart, hovered, onHover: track, t }),
    h(CumLineChart, { chart, hovered, onHover: track, t }),
    tip === null ? null : h(NetTooltip, { tip, chart, t }))
}

function DetailChart({ model, t }) {
  const count = model.labels.length
  const shareDomain = domainOf(model.sharesYi, false)
  const pctDomain = domainOf([...(model.closePct ?? []), ...(model.indexPct ?? [])], true)
  if (count === 0 || shareDomain === null || pctDomain === null) return h('div', { className: 'cnt-chartempty' }, t('detail.empty'))
  const [shareLow, shareHigh] = shareDomain
  const [pctLow, pctHigh] = pctDomain
  const plotWidth = DETAIL_VIEW.width - DETAIL_VIEW.left - DETAIL_VIEW.right
  const plotHeight = DETAIL_VIEW.height - DETAIL_VIEW.top - DETAIL_VIEW.bottom
  const band = plotWidth / count
  const xOf = (index) => DETAIL_VIEW.left + index * band + band / 2
  const shareY = (value) => DETAIL_VIEW.top + ((shareHigh - value) / (shareHigh - shareLow)) * plotHeight
  const pctY = (value) => DETAIL_VIEW.top + ((pctHigh - value) / (pctHigh - pctLow)) * plotHeight
  const ticks = tickIndices(count)
  const lastTickX = DETAIL_VIEW.left + plotWidth
  const gridValues = [0, 1, 2, 3, 4].map((step) => step / 4)
  const sharePath = linePath(model.sharesYi, xOf, shareY)
  const closePath = model.closePct === null ? '' : linePath(model.closePct, xOf, pctY)
  const indexPath = model.indexPct === null ? '' : linePath(model.indexPct, xOf, pctY)
  return h('svg', {
    className: 'cnt-chartsvg',
    viewBox: `0 0 ${DETAIL_VIEW.width} ${DETAIL_VIEW.height}`,
    role: 'img',
    'aria-label': t('detail.axisNote'),
    preserveAspectRatio: 'xMidYMid meet',
  },
  h('text', { className: 'cnt-axisunit', x: 2, y: 11 }, t('detail.legendShares')),
  h('text', { className: 'cnt-axisunit', x: lastTickX, y: 11, textAnchor: 'end' }, '%'),
  gridValues.map((fraction, order) => {
    const y = DETAIL_VIEW.top + fraction * plotHeight
    const shareValue = shareHigh - fraction * (shareHigh - shareLow)
    const pctValue = pctHigh - fraction * (pctHigh - pctLow)
    return h('g', { key: `cnt-detail-grid-${order}` },
      h('line', { className: 'cnt-grid', x1: DETAIL_VIEW.left, x2: lastTickX, y1: y, y2: y }),
      h('text', { className: 'cnt-axis', x: DETAIL_VIEW.left - 8, y: y + 3.5, textAnchor: 'end' }, FIXED2.format(shareValue)),
      h('text', { className: 'cnt-axis', x: lastTickX + 8, y: y + 3.5 }, `${pctValue > 0 ? '+' : ''}${FIXED2.format(pctValue)}%`))
  }),
  sharePath === '' ? null : h('path', { className: 'cnt-line cnt-line-shares', d: sharePath }),
  indexPath === '' ? null : h('path', { className: 'cnt-line cnt-line-index', d: indexPath }),
  closePath === '' ? null : h('path', { className: 'cnt-line cnt-line-close', d: closePath }),
  ticks.map((index) => {
    const anchor = index === 0 ? 'start' : index === count - 1 ? 'end' : 'middle'
    const x = index === 0 ? DETAIL_VIEW.left : index === count - 1 ? lastTickX : xOf(index)
    return h('text', { key: `cnt-detail-tick-${index}`, className: 'cnt-axis', x, y: DETAIL_VIEW.height - 8, textAnchor: anchor }, shortDate(model.labels[index]))
  }))
}

function SortHeader({ column, sort, onSort, t }) {
  const active = sort.key === column.key
  const ascending = active && sort.dir > 0
  const ariaSort = active ? (ascending ? 'ascending' : 'descending') : 'none'
  const hint = active ? (ascending ? t('sort.asc') : t('sort.desc')) : t('sort.none')
  return h('th', { scope: 'col', className: column.left === true ? 'cnt-thleft' : undefined, 'aria-sort': ariaSort },
    h('button', {
      type: 'button',
      className: 'cnt-sortbtn',
      'aria-label': `${t(column.labelKey)} ${hint}`,
      onClick: () => onSort(column.key),
    },
    h('span', null, t(column.labelKey)),
    h('span', { className: 'cnt-sortmark', 'aria-hidden': 'true' }, active ? (ascending ? '↑' : '↓') : '')))
}

function GroupTable({ groups, t }) {
  const [sort, setSort] = useState({ key: null, dir: 0 })
  const rows = useMemo(() => sortGroups(groups, sort), [groups, sort])
  const onSort = (key) => {
    setSort((current) => {
      if (current.key === key) return current.dir > 0 ? { key, dir: -1 } : { key, dir: 1 }
      return { key, dir: key === 'index' ? 1 : -1 }
    })
  }
  return h('section', { className: 'cnt-card' },
    h('div', { className: 'cnt-cardhead cnt-cardhead-table' },
      h('span', { className: 'cnt-cardtitle' }, t('table.groups'))),
    h('div', { className: 'cnt-scroll' },
      h('table', { className: 'cnt-table' },
        h('thead', null,
          h('tr', null, GROUP_COLUMNS.map((column) => h(SortHeader, { key: column.key, column, sort, onSort, t })))),
        h('tbody', null,
          rows.length === 0
            ? h('tr', null, h('td', { colSpan: GROUP_COLUMNS.length }, t('table.empty')))
            : rows.map((group) => h('tr', { key: String(group.index ?? '') },
              h('td', null, group.index ?? NONE),
              h('td', { className: toneOf(group.net) }, yiText(group.net)),
              h('td', { className: toneOf(group.buy) }, yiText(group.buy)),
              h('td', { className: toneOf(group.sell) }, yiText(group.sell)),
              h('td', null, isFiniteNumber(group.inflow) && isFiniteNumber(group.count) ? `${group.inflow}/${group.count}` : NONE),
              h('td', { className: toneOf(group.cum5) }, yiText(group.cum5)),
              h('td', { className: toneOf(group.cum20) }, yiText(group.cum20)),
              h('td', { className: toneOf(group.cum60) }, yiText(group.cum60)),
              h('td', null, countText(group.count))))))))
}

function EtfTable({ etfs, onOpen, t }) {
  const rows = Array.isArray(etfs) ? etfs.filter((etf) => etf !== null && typeof etf === 'object' && typeof etf.code === 'string') : []
  return h('section', { className: 'cnt-card' },
    h('div', { className: 'cnt-cardhead cnt-cardhead-table' },
      h('span', { className: 'cnt-cardtitle' }, t('table.etfs'))),
    h('div', { className: 'cnt-scroll' },
      h('table', { className: 'cnt-table cnt-table-wide' },
        h('thead', null,
          h('tr', null,
            h('th', { scope: 'col', className: 'cnt-thleft' }, t('col.code')),
            h('th', { scope: 'col' }, t('col.name')),
            h('th', { scope: 'col' }, t('col.track')),
            h('th', { scope: 'col' }, t('col.shares')),
            h('th', { scope: 'col' }, t('col.deltaShares')),
            h('th', { scope: 'col' }, t('col.netAmount')),
            h('th', { scope: 'col' }, h(Hint, { label: t('col.flowRate'), hint: t('hint.flowRate') }), t('col.flowRate')),
            h('th', { scope: 'col' }, t('col.scale')),
            h('th', { scope: 'col' }, t('col.amount')),
            h('th', { scope: 'col' }, h(Hint, { label: t('col.close'), hint: t('hint.close') }), t('col.close')))),
        h('tbody', null,
          rows.length === 0
            ? h('tr', null, h('td', { colSpan: 10 }, t('table.empty')))
            : rows.map((etf) => {
              const gap = etf.gap === true
              const open = () => onOpen(etf.code)
              return h('tr', {
                key: etf.code,
                className: 'cnt-etfrow',
                'data-gap': gap ? 'true' : undefined,
                title: gap ? t('gap.hint') : undefined,
                onClick: open,
              },
              h('td', null, h('button', {
                type: 'button',
                className: 'cnt-etfcode',
                onClick: (event) => {
                  event.stopPropagation()
                  open()
                },
              }, etf.code)),
              h('td', null,
                h('div', { className: 'cnt-cellwrap' },
                  h('span', { className: 'cnt-etfname', title: typeof etf.name === 'string' ? etf.name : undefined }, typeof etf.name === 'string' ? etf.name : NONE),
                  gap ? h('span', { className: 'cnt-gapbadge' }, t('gap.badge')) : null)),
              h('td', null, typeof etf.index === 'string' ? etf.index : NONE),
              h('td', null, sharesYiText(etf.shares, false)),
              h('td', { className: toneOf(etf.deltaShares) }, gap ? NONE : sharesYiText(etf.deltaShares)),
              h('td', { className: toneOf(etf.net) }, gap ? NONE : yiText(etf.net)),
              h('td', { className: toneOf(etf.flowRatePct) }, gap ? NONE : pctText(etf.flowRatePct)),
              h('td', null, yiText(etf.scale, false)),
              h('td', null, yiText(etf.amount, false)),
              h('td', null, priceText(etf.close)))
            })))))
}

function Overview({ data, range, onRangeChange, onOpenEtf, t }) {
  const series = data.series ?? null
  const chart = useMemo(() => buildFlowChart(series), [series])
  const asOf = typeof data.asOf === 'string' ? data.asOf : null
  const flowTitle = asOf === null ? t('chart.flow') : fill(t('chart.flowTitle'), { unit: t('unit.yi'), asOf })
  return h('div', { className: 'cnt-overview' },
    h(DirectionCards, { direction: data.direction ?? null, t }),
    h('section', { className: 'cnt-card' },
      h('div', { className: 'cnt-cardhead' },
        h('span', { className: 'cnt-cardtitle' }, flowTitle),
        h(RangeTabs, { range, onChange: onRangeChange, t })),
      h('div', { className: 'cnt-chartbody' },
        chart === null ? h('div', { className: 'cnt-chartempty' }, t('chart.empty')) : h(FlowCharts, { chart, t }))),
    h(GroupTable, { groups: data.groups, t }),
    h(EtfTable, { etfs: data.etfs, onOpen: onOpenEtf, t }))
}

function DetailRecent({ data, t }) {
  const rows = useMemo(() => {
    if (data === null || typeof data !== 'object') return []
    const dates = Array.isArray(data.dates) ? data.dates : null
    if (dates === null) return []
    const delta = Array.isArray(data.deltaShares) ? data.deltaShares : []
    const net = Array.isArray(data.net) ? data.net : []
    const start = Math.max(0, dates.length - 10)
    const out = []
    for (let index = dates.length - 1; index >= start; index -= 1) out.push({ date: dates[index], delta: delta[index], net: net[index] })
    return out
  }, [data])
  return h('section', { className: 'cnt-card' },
    h('div', { className: 'cnt-cardhead cnt-cardhead-table' }, h('span', { className: 'cnt-cardtitle' }, t('detail.recent'))),
    h('div', { className: 'cnt-scroll' },
      h('table', { className: 'cnt-table' },
        h('thead', null,
          h('tr', null,
            h('th', { scope: 'col', className: 'cnt-thleft' }, t('detail.colDate')),
            h('th', { scope: 'col' }, t('detail.colDelta')),
            h('th', { scope: 'col' }, t('detail.colNet')))),
        h('tbody', null,
          rows.length === 0
            ? h('tr', null, h('td', { colSpan: 3 }, t('table.empty')))
            : rows.map((row) => h('tr', { key: row.date },
              h('td', null, row.date ?? NONE),
              h('td', { className: toneOf(row.delta) }, sharesYiText(row.delta)),
              h('td', { className: toneOf(row.net) }, yiText(row.net))))))))
}

function DetailView({ selected, series, onBack, onRetry, range, onRangeChange, t }) {
  const data = series.status === 'ready' ? series.data : null
  const model = useMemo(() => buildDetailModel(data), [data])
  const latest = data?.latest ?? null
  const shares = isFiniteNumber(latest?.shares) ? latest.shares : null
  const net = isFiniteNumber(latest?.net) ? latest.net : null
  const flowRate = isFiniteNumber(latest?.flowRatePct) ? latest.flowRatePct : null
  const asOf = typeof latest?.asOf === 'string' ? latest.asOf : (model !== null && model.labels.length > 0 ? model.labels[model.labels.length - 1] : null)
  const name = typeof data?.name === 'string' ? data.name : null
  const index = typeof data?.index === 'string' ? data.index : null
  return h('div', { className: 'cnt-detail' },
    h('div', { className: 'cnt-detailhead' },
      h('button', { type: 'button', className: 'cnt-back', onClick: onBack }, '‹ ', t('detail.back')),
      h('div', { className: 'cnt-detailtitle' },
        h('span', null, name === null ? selected : name),
        h('span', { className: 'cnt-detailcode' }, selected)),
      h('div', { className: 'cnt-detailmeta' },
        [index, asOf === null ? null : `${t('detail.asOf')} ${asOf}`].filter((part) => part !== null).join(' · ')),
      h(RangeTabs, { range, onChange: onRangeChange, t })),
    h('div', { className: 'cnt-bignums' },
      h('div', { className: 'cnt-bignum' },
        h('div', { className: 'cnt-bignumlabel' }, t('detail.shares')),
        h('div', { className: 'cnt-bignumvalue' }, shares === null ? NONE : `${sharesYiText(shares, false)} ${t('unit.sharesYi')}`)),
      h('div', { className: 'cnt-bignum' },
        h('div', { className: 'cnt-bignumlabel' }, t('detail.net')),
        h('div', { className: `cnt-bignumvalue ${toneOf(net)}` }, yiText(net))),
      h('div', { className: 'cnt-bignum' },
        h('div', { className: 'cnt-bignumlabel' }, t('detail.flowRate')),
        h('div', { className: `cnt-bignumvalue ${toneOf(flowRate)}` }, pctText(flowRate)))),
    series.status === 'loading'
      ? h('div', { className: 'cnt-skeleton', 'aria-busy': 'true', 'aria-label': t('detail.loading') },
        h('div', { className: 'cnt-skeletonblock' }),
        h('div', { className: 'cnt-skeletonblock-sm' }))
      : series.status === 'error'
        ? h('div', { className: 'cnt-banner', 'data-tone': 'error', role: 'alert' },
          h('span', { className: 'cnt-bannertext' }, `${t('detail.error')}: ${errorText(t, series.code)}`),
          h('button', { type: 'button', className: 'cnt-btn', onClick: onRetry }, t('retry')))
        : model === null
          ? h('div', { className: 'cnt-empty' }, h('div', { className: 'cnt-emptytitle' }, t('detail.empty')))
          : h('section', { className: 'cnt-card' },
            h('div', { className: 'cnt-cardhead' },
              h('span', { className: 'cnt-cardtitle' }, t('detail.chart')),
              h('span', { className: 'cnt-cardnote' }, t('detail.axisNote'))),
            h('div', { className: 'cnt-chartbody' },
              h('div', { className: 'cnt-legend' },
                h('span', { className: 'cnt-legenditem' }, h('span', { className: 'cnt-swatch cnt-swatch-shares' }), t('detail.legendShares')),
                h('span', { className: 'cnt-legenditem' }, h('span', { className: 'cnt-swatch cnt-swatch-close' }), t('detail.legendClose')),
                h('span', { className: 'cnt-legenditem' }, h('span', { className: 'cnt-swatch cnt-swatch-index' }), t('detail.legendIndex'))),
              h(DetailChart, { model, t }))),
    series.status === 'ready' ? h(DetailRecent, { data, t }) : null)
}

function BasisNote({ t }) {
  const sections = [
    { id: 'basis', titleKey: 'footer.basisTitle', bodyKey: 'footer.basisBody' },
    { id: 'holders', titleKey: 'footer.holdersTitle', bodyKey: 'footer.holdersBody' },
    { id: 'disclaimer', titleKey: 'footer.disclaimerTitle', bodyKey: 'footer.disclaimerBody' },
  ]
  return h('span', { className: 'cnt-basis' },
    h('button', {
      type: 'button',
      className: 'cnt-basisbtn',
      'aria-label': `${t('footer.trigger')}：${t('footer.summary')}`,
    },
    h('span', { className: 'cnt-basiscircle', 'aria-hidden': 'true' }, '?'),
    h('span', null, t('footer.trigger'))),
    h('div', { className: 'cnt-basispanel', 'aria-hidden': 'true' },
      h('div', { className: 'cnt-basissummary' }, t('footer.summary')),
      sections.map((section) => h('div', { key: section.id, className: 'cnt-basissection' },
        h('div', { className: 'cnt-basistitle' }, t(section.titleKey)),
        h('div', { className: 'cnt-basisbody' }, t(section.bodyKey))))))
}

function Skeleton({ t }) {
  return h('div', { className: 'cnt-skeleton', 'aria-busy': 'true', 'aria-label': t('loading') },
    h('div', { className: 'cnt-skeletoncards' }, [0, 1, 2, 3, 4].map((index) => h('div', { key: index, className: 'cnt-skeletoncard' }))),
    h('div', { className: 'cnt-skeletonblock' }),
    h('div', { className: 'cnt-skeletonblock-sm' }))
}

function EmptyState({ onSync, syncing, t }) {
  return h('div', { className: 'cnt-empty' },
    h('div', { className: 'cnt-emptytitle' }, t('empty.title')),
    h('div', { className: 'cnt-emptybody' }, t('empty.body')),
    h('button', { type: 'button', className: 'cnt-btn cnt-btnprimary', disabled: syncing, onClick: onSync }, syncing ? t('syncing') : t('sync')))
}

function ErrorState({ code, message, lastSyncAt, onRetry, t }) {
  return h('div', { className: 'cnt-empty' },
    h('div', { className: 'cnt-emptytitle' }, t('error.title')),
    h('div', { className: 'cnt-emptybody' }, errorText(t, code)),
    h('div', { className: 'cnt-emptybody' },
      [typeof message === 'string' && message.length > 0 && message !== code ? message : null,
        `${t('error.lastSync')}: ${timeText(lastSyncAt)}`].filter((part) => part !== null).join(' · ')),
    h('div', { className: 'cnt-emptybody' }, t('error.hint')),
    h('button', { type: 'button', className: 'cnt-btn cnt-btnprimary', onClick: onRetry }, t('retry')))
}

function ProgressBar({ progress, t }) {
  if (progress === null || typeof progress !== 'object') return null
  const done = isFiniteNumber(progress.done) ? progress.done : 0
  const total = isFiniteNumber(progress.total) ? progress.total : 0
  const percent = total > 0 ? Math.max(0, Math.min(100, (done / total) * 100)) : 0
  return h('div', { className: 'cnt-progress' },
    h('div', {
      className: 'cnt-progresstrack',
      role: 'progressbar',
      'aria-label': t('progress.label'),
      'aria-valuemin': 0,
      'aria-valuemax': total > 0 ? total : 100,
      'aria-valuenow': total > 0 ? done : 0,
    }, h('div', { className: 'cnt-progressfill', style: { width: `${percent.toFixed(1)}%` } })),
    h('span', { className: 'cnt-progresstext' }, `${t('progress.label')} ${total > 0 ? `${done}/${total}` : NONE}`))
}

function Page({ t }) {
  const [range, setRange] = useState(DEFAULT_RANGE)
  const [overview, setOverview] = useState({ status: 'loading', data: null, code: null, message: null })
  const [live, setLive] = useState({ state: null, progress: null, lastSyncAt: null, revisions: null, reason: null })
  const [selected, setSelected] = useState(null)
  const [series, setSeries] = useState({ status: 'idle', data: null, code: null, message: null })
  const [reloadToken, setReloadToken] = useState(0)
  const [detailToken, setDetailToken] = useState(0)
  const [syncing, setSyncing] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [notice, setNotice] = useState(null)
  const alive = useRef(true)
  const overviewSeq = useRef(0)
  const seriesSeq = useRef(0)
  const backfillReloaded = useRef(false)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    const sequence = (overviewSeq.current += 1)
    ;(async () => {
      try {
        const data = await requestJson('/overview', { query: { range } })
        if (cancelled || sequence !== overviewSeq.current || !alive.current) return
        setOverview({ status: 'ready', data: data === null ? {} : data, code: null, message: null })
      } catch (failure) {
        if (cancelled || sequence !== overviewSeq.current || !alive.current) return
        // Keep the last good payload visible; the banner names the failure instead of zeroing it.
        setOverview((current) => ({ status: current.data === null ? 'error' : 'ready', data: current.data, code: failure.code ?? 'unknown', message: typeof failure.message === 'string' ? failure.message : null }))
      } finally {
        if (!cancelled && alive.current) setRefreshing(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [range, reloadToken])

  useEffect(() => {
    if (selected === null) {
      setSeries({ status: 'idle', data: null, code: null, message: null })
      return undefined
    }
    let cancelled = false
    const sequence = (seriesSeq.current += 1)
    setSeries((current) => ({
      status: 'loading',
      data: current.data !== null && current.data.code === selected ? current.data : null,
      code: null,
      message: null,
    }))
    ;(async () => {
      try {
        const data = await requestJson('/series', { query: { code: selected, range } })
        if (cancelled || sequence !== seriesSeq.current || !alive.current) return
        setSeries({ status: 'ready', data: data === null ? {} : data, code: null, message: null })
      } catch (failure) {
        if (cancelled || sequence !== seriesSeq.current || !alive.current) return
        setSeries({ status: 'error', data: null, code: failure.code ?? 'unknown', message: typeof failure.message === 'string' ? failure.message : null })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [selected, range, detailToken])

  const data = overview.data
  const effectiveState = live.state ?? (typeof data?.state === 'string' ? data.state : null)
  const shouldPoll = effectiveState !== null && effectiveState !== 'ready'

  useEffect(() => {
    if (!shouldPoll) return undefined
    let cancelled = false
    const tick = async () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      try {
        const status = await requestJson('/status')
        if (cancelled || !alive.current) return
        const sources = Array.isArray(status?.sources) ? status.sources : []
        let reason = null
        for (const source of sources) {
          if (source !== null && typeof source === 'object' && typeof source.lastError === 'string' && source.lastError.length > 0) {
            reason = source.lastError
            break
          }
        }
        const next = {
          state: typeof status?.state === 'string' ? status.state : null,
          progress: status?.progress ?? null,
          lastSyncAt: isFiniteNumber(status?.lastSyncAt) ? status.lastSyncAt : null,
          revisions: isFiniteNumber(status?.revisions) ? status.revisions : null,
          reason,
        }
        setLive((current) => (sameLive(current, next) ? current : next))
        if (next.state === 'ready' && !backfillReloaded.current) {
          backfillReloaded.current = true
          setReloadToken((value) => value + 1)
        }
      } catch {
        // A status probe failing must not blank the page; the overview banner still names real errors.
      }
    }
    void tick()
    const timer = setInterval(tick, STATUS_POLL_MS)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [shouldPoll])

  const refresh = () => {
    if (refreshing) return
    setRefreshing(true)
    setNotice(null)
    backfillReloaded.current = false
    setReloadToken((value) => value + 1)
  }

  const sync = async () => {
    if (syncing) return
    setSyncing(true)
    setNotice(null)
    try {
      const result = await requestJson('/sync', { method: 'POST', body: {} })
      if (!alive.current) return
      const running = result !== null && typeof result === 'object' && result.running === true
      setNotice({ tone: 'info', text: running ? t('sync.running') : t('sync.fresh') })
      backfillReloaded.current = false
      setLive({ state: running ? 'backfilling' : null, progress: null, lastSyncAt: null, revisions: null, reason: null })
      setReloadToken((value) => value + 1)
    } catch (failure) {
      if (!alive.current) return
      setNotice({ tone: 'error', text: `${t('sync.failed')}: ${errorText(t, failure.code ?? 'unknown')}` })
    } finally {
      if (alive.current) setSyncing(false)
    }
  }

  const coverage = data?.coverage ?? null
  // `/status` is the live source; before the first poll the overview still carries lastSyncAt.
  const lastSyncAt = live.lastSyncAt ?? (isFiniteNumber(data?.lastSyncAt) ? data.lastSyncAt : null)
  const revisions = isFiniteNumber(live.revisions) ? live.revisions : isFiniteNumber(data?.revisions) ? data.revisions : null
  const progress = live.progress ?? data?.progress ?? null
  const badge = stateBadge(data, live, t)
  const missing = Array.isArray(coverage?.missing) ? coverage.missing.length : null
  const basisKey = data?.basis === 'nav' ? 'basis.nav' : data?.basis === 'close' ? 'basis.close' : null
  const body = (() => {
    if (overview.status === 'loading' && data === null) return h(Skeleton, { t })
    if (overview.status === 'error' && data === null) return h(ErrorState, { code: overview.code, message: overview.message, lastSyncAt, onRetry: refresh, t })
    if (data === null) return null
    if (data.state === 'empty') return h(EmptyState, { onSync: sync, syncing, t })
    if (selected !== null) {
      return h(DetailView, {
        selected,
        series,
        onBack: () => setSelected(null),
        onRetry: () => setDetailToken((value) => value + 1),
        range,
        onRangeChange: setRange,
        t,
      })
    }
    return h(Overview, { data, range, onRangeChange: setRange, onOpenEtf: setSelected, t })
  })()
  const overviewError = overview.code !== null && data !== null
  const syncError = data !== null && data.state === 'error' && overview.code === null
  return h('div', { className: 'cnt-page' },
    h('div', { className: 'cnt-inner' },
      h('header', { className: 'cnt-head' },
        h('div', { className: 'cnt-headmain' },
          h('div', { className: 'cnt-titlerow' },
            h('h1', { className: 'cnt-title' }, t('title')),
            h(BasisNote, { t })),
          h('div', { className: 'cnt-meta' },
            h('span', { className: 'cnt-metaitem' }, `${t('asOf')} ${dateText(data?.asOf)}`),
            h('span', { className: 'cnt-metaitem' },
              `${t('coverage')} ${isFiniteNumber(coverage?.n) && isFiniteNumber(coverage?.total) ? `${coverage.n}/${coverage.total}` : NONE}`),
            missing !== null && missing > 0 ? h('span', { className: 'cnt-badge', 'data-tone': 'warn' }, fill(t('coverageMissing'), { n: missing })) : null,
            badge === null ? null : h('span', { className: 'cnt-badge', 'data-tone': badge.tone }, badge.label),
            revisions !== null && revisions > 0 ? h('span', { className: 'cnt-badge' }, fill(t('state.revised'), { n: revisions })) : null,
            basisKey === null ? null : h('span', { className: 'cnt-metaitem' }, t(basisKey))),
          effectiveState === 'backfilling' ? h(ProgressBar, { progress, t }) : null),
        h('div', { className: 'cnt-headactions' },
          h('button', { type: 'button', className: 'cnt-btn', disabled: syncing, onClick: () => { void sync() } }, syncing ? t('syncing') : t('sync')),
          h('button', { type: 'button', className: 'cnt-btn cnt-btnprimary', disabled: refreshing, onClick: refresh },
            h(IconRefreshOutlineRegular, { size: 14 }),
            refreshing ? t('refreshing') : t('refresh')))),
      notice === null ? null : h('div', { className: 'cnt-banner', 'data-tone': notice.tone === 'error' ? 'error' : 'info', role: notice.tone === 'error' ? 'alert' : 'status' },
        h('span', { className: 'cnt-bannertext' }, notice.text),
        notice.code === undefined ? null : h('span', { className: 'cnt-bannercode' }, notice.code)),
      overviewError ? h('div', { className: 'cnt-banner', 'data-tone': 'error', role: 'alert' },
        h('span', { className: 'cnt-bannertext' }, `${t('error.title')}: ${errorText(t, overview.code)}${typeof overview.message === 'string' && overview.message.length > 0 && overview.message !== overview.code ? ` · ${overview.message}` : ''} · ${t('error.lastSync')}: ${timeText(lastSyncAt)}`),
        h('span', { className: 'cnt-bannercode' }, overview.code),
        h('button', { type: 'button', className: 'cnt-btn', onClick: refresh }, t('retry'))) : null,
      syncError ? h('div', { className: 'cnt-banner', 'data-tone': 'error', role: 'alert' },
        h('span', { className: 'cnt-bannertext' }, `${t('state.error')}${typeof live.reason === 'string' && live.reason.length > 0 ? ` · ${live.reason}` : ''} · ${t('error.lastSync')}: ${timeText(lastSyncAt)}`),
        h('button', { type: 'button', className: 'cnt-btn', onClick: () => { void sync() } }, t('sync'))) : null,
      body))
}

function sameLive(left, right) {
  if (left.state !== right.state || left.revisions !== right.revisions || left.lastSyncAt !== right.lastSyncAt || left.reason !== right.reason) return false
  if (left.progress === right.progress) return true
  if (left.progress === null || right.progress === null || typeof left.progress !== 'object' || typeof right.progress !== 'object') return false
  return left.progress.done === right.progress.done && left.progress.total === right.progress.total
}

function stateBadge(data, live, t) {
  const state = live.state ?? (typeof data?.state === 'string' ? data.state : null)
  if (state === 'backfilling') return { tone: 'busy', label: t('state.backfilling') }
  if (state === 'empty') return { tone: 'warn', label: t('state.empty') }
  if (state === 'error') return { tone: 'danger', label: t('state.error') }
  if (data?.provisional === true) return { tone: 'warn', label: t('state.provisional') }
  if (state === 'ready') return { tone: 'ok', label: t('state.confirmed') }
  return null
}

function NationalTeamIcon({ size = 18 }) {
  return h(IconDataOutlineRegular, { size })
}

function apply(ctx) {
  ctx.effect(installStyles, `${ENTRY_NAME}: styles`)
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), `${ENTRY_NAME}: dictionaries`)
  const t = ctx.locale.bind(NS)
  ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID, locale: NS }, Page))
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: PANEL_ID,
    order: 13,
    locale: NS,
    label: () => t('panel'),
  }, NationalTeamIcon))
  ctx.logger?.info?.(`${ENTRY_NAME}: 客户端半边已挂载（侧栏入口 + 总览面板）`)
}

exports.name = ENTRY_NAME
exports.inject = ['slots', 'locale']
exports.apply = apply
exports.FlowCharts = FlowCharts
exports.Overview = Overview
exports.DetailView = DetailView
exports.BasisNote = BasisNote
