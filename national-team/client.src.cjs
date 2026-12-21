// Browser half of `@v587d/national-team`: one sidebar entry plus its `main` panel. Every number
// comes from this package's own route; a missing value prints "—" and never 0, and all charts are
// plain SVG (no chart library, no page globals). No turn-tail slot and no custom session events.
const { createElement: h, useEffect, useMemo, useRef, useState } = require('react')
/** Collapsible DSH sidebar section shared by every Capital Generation panel. */
const SIDEBAR_ICON = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjIuNCAyLjQgMTkuMiAxOS4yIiBmaWxsPSJub25lIj4KICA8ZGVmcz4KICAgIDxsaW5lYXJHcmFkaWVudCBpZD0iY2ciIHgxPSI0IiB5MT0iMyIgeDI9IjIwIiB5Mj0iMjEiIGdyYWRpZW50VW5pdHM9InVzZXJTcGFjZU9uVXNlIj4KICAgICAgPHN0b3Agc3RvcC1jb2xvcj0iIzJGQzBGRiIvPgogICAgICA8c3RvcCBvZmZzZXQ9Ii4zNiIgc3RvcC1jb2xvcj0iIzJBOURGRiIvPgogICAgICA8c3RvcCBvZmZzZXQ9Ii42MiIgc3RvcC1jb2xvcj0iIzVENkJGRiIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEiIHN0b3AtY29sb3I9IiNBMzVFRkYiLz4KICAgIDwvbGluZWFyR3JhZGllbnQ+CiAgPC9kZWZzPgogIDxwYXRoIGQ9Ik0xOS4yIDguMiAxMiAzLjkgNC44IDguMnY3LjZMMTIgMjAuMWw3LjItNC4zdi0zLjdoLTUuMiIgc3Ryb2tlPSJ1cmwoI2NnKSIgc3Ryb2tlLXdpZHRoPSIyLjgiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgo8L3N2Zz4K'
const SIDEBAR_GROUP = { id: 'capitalGeneration', label: 'Capital Generation', order: 11, icon: SIDEBAR_ICON }
/** Carry the group on the label thunk too for an already-loaded slot registry without `group`. */
const withSidebarGroup = label => Object.assign(label, { sidebarGroup: SIDEBAR_GROUP })
const { IconRefreshOutlineRegular, Modal, SegmentedControl } = require('@deepseek-ai/dsh-client-ui-primitives')

const ENTRY_NAME = 'capital-national-team'
const NS = 'capital.nationalTeam'
const PANEL_ID = 'capital-national-team'
const ROUTE = '/capital-national-team'
const WATCHLIST_ROUTE = '/capital-watchlist/list'
const STYLE_ID = 'capital-national-team-css'
const STATUS_POLL_MS = 2000
/** Slow heartbeat while the page is idle: detects background auto-sync without hammering status. */
const STATUS_HEARTBEAT_MS = 60000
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
  panel: '宽基ETF动向',
  title: '宽基ETF动向',
  asOf: '数据截至',
  coverage: '覆盖',
  coverageMissing: '缺口 {n} 只',
  'range.label': '区间',
  'range.3m': '近3个月',
  'range.6m': '近6个月',
  'range.1y': '近一年',
  refresh: '刷新',
  refreshing: '刷新中…',
  sync: '手动更新数据',
  syncing: '正在更新…',
  'sync.running': '已开始更新，历史数据补齐后自动刷新。',
  'sync.fresh': '数据已是最新。',
  'sync.failed': '更新失败',
  'sync.last': '上次更新 {time}',
  'sync.manual': '份额 T+1 披露，可手动更新',
  'sync.stale': '数据可能不是最新，建议手动更新',
  'sync.working': '正在更新，完成后自动刷新',
  'sync.viewQuality': '查看数据状态',
  'sync.sourceIssue': '份额数据源可能未更新',
  retry: '重试',
  loading: '正在读取…',
  'progress.label': '历史数据补齐',
  'state.confirmed': '已确认',
  'state.provisional': '预估',
  'state.backfilling': '补齐历史中',
  'state.empty': '无数据',
  'state.error': '更新失败',
  'state.revised': '已修订 {n} 处',
  'basis.close': '按收盘价估算',
  'basis.nav': '按净值估算',
  'summary.label': '一句话结论',
  'summary.asOf': '数据截至 {date}',
  'summary.today': '当日{direction} {net} 亿元',
  'summary.cum20': '近 20 个交易日累计 {cum20} 亿元（日均 {avg20} 亿元）',
  'summary.cum20Na': '近 20 个交易日累计 {cum20} 亿元',
  'summary.scalePct': '相当于这 20 只 ETF 合计规模的 {pct}%',
  'summary.rank': '在近一年 {n} 个可比交易日中处于 {pct} 分位',
  'summary.rankNa': '近一年可比样本不足（{n} 个交易日）',
  'summary.join': '，',
  'summary.end': '。',
  'summary.quoteMismatch': '成交额快照为 {date}，与份额日不同，单只表暂不展示成交额。',
  'summary.partial': '当日仅有 {n}/{total} 只 ETF 披露份额，结论与累计仅基于已披露成员。',
  'summary.caveat': '估算值，含全部投资者与一级市场申赎（含做市商、套利），不代表国家队或任何特定机构的买卖。',
  'basis.navPartial': '部分日期缺净值，金额按收盘价估算',
  'backfill.title': '正在补齐历史数据',
  'backfill.body': '先落最近交易日的数据，其余历史在后台补齐；完成后自动刷新，无需重复点击。',
  'list.sep': '、',
  'state.lastSync': '最近成功更新',
  'state.gapCount': '缺口 {n} 条',
  'state.anomaly': '{market} 份额连续两日未变',
  'state.anomalyOk': '份额自检正常',
  'state.quote': '成交额快照 {date}',
  'state.marketSH': '沪市',
  'state.marketSZ': '深市',
  'hint.direction.close': '当日净额 = 20 只 ETF 各自的（今日份额 − 上一交易日份额）× 当日不复权收盘价，再加总：正数为净申购、负数为净赎回。金额为估算值，含全部投资者，也含做市商与套利的一级市场申赎。',
  'hint.direction.nav': '当日净额 = 20 只 ETF 各自的（今日份额 − 上一交易日份额）× 当日基金单位净值，再加总：正数为净申购、负数为净赎回。金额为估算值，含全部投资者，也含做市商与套利的一级市场申赎。',
  'hint.extremes': '分位是该日净额在近 252 个交易日中的位置：落在前 5% 为大额净申购日，落在后 5% 为大额净赎回日。列出最近 8 个这样的交易日，并附上沪深300当日涨跌，方便对照「上一次同等量级是什么时候、当时指数怎样」。只描述历史位置，不代表之后的走势。',
  'hint.strength': '当天净额绝对值 ÷ 前 20 个交易日净额绝对值的均值（不含当天）。≥1.5 强、≥0.8 偏强、≥0.35 中性，其余偏弱；下面的「×0.60 倍」就是这个比值，历史不足 5 天时显示「未校准」；再后面的分位是当日净额在最近 252 个交易日中的位置，样本不足 60 日不给。',
  'hint.flowRate': '流入率(%) = 当日份额变动 ÷ 上一交易日份额 × 100%。正值为净申购、负值为净赎回；分母是上一交易日该 ETF 的份额，不是规模。',
  'hint.close': '二级市场收盘价（交易所收盘价），不是基金单位净值。单只规模与结论中的池规模始终按收盘价计算；只有净申赎金额采用页头标示的估算口径。',
  'hint.breadth': '今天净申购的只数 ÷ 今天有数据的只数（正常为 20 只，缺失日按实际披露只数）。下面的「流入 5 · 流出 15」是只数，不是金额占比。',
  'hint.persistence': '从最新交易日往前数，连续净申购（或连续净赎回）的交易日数，遇到反向即停；最多回看最近 120 个交易日。',
  'hint.divergence': '把每个指数组的「指数当日涨跌」与「该组当日资金方向」放在一起看：指数跌但净申购、或指数涨但净赎回，就算一次背离。各组比的是自己跟踪的指数，不统一用沪深300。「有」= 至少一组背离，下面给出第一个背离组和总组数。',
  'hint.summary': '当日 = 最近一个已披露份额的交易日；20 个交易日累计 = 这 20 天每日净额的加总，括号里是它的日均（累计 ÷ 实际参与累计的交易日数，最多 20 天）；合计规模 = 这 20 只 ETF 当日份额 × 当日收盘价加总，始终固定收盘价口径，用它做分母，池子变大时金额才可比；分位 = 该累计值在最近 252 个交易日同口径数值中的位置，越高越偏流入——20 日累计要凑满 20 天才能算，可比样本必然少于 252 个交易日，句中给出的样本数就是真实参与比较的天数；表中的其它分位同此口径，样本数随值显示。',
  'hint.amount': '成交额来自最新行情快照（万元换算为亿元）。本页没有历史成交额数据，只在快照交易日与份额日期一致时显示，否则为「—」。',
  'hint.holder': '汇金 2025 年报披露的持有份额，静态值，最后一次披露，之后不会更新。「至少减持」= 年报持仓 − 当日总份额：汇金当前持仓不超过基金总份额，所以只要当日总份额已低于年报持仓，汇金至少已减持这么多。这是下限，本页不推算还剩多少。',
  'card.direction': '方向',
  'card.strength': '强度',
  'card.breadth': '广度',
  'card.persistence': '持续性',
  'card.divergence': '背离',
  'card.percentileN': '分位 {pct}（{n} 日）',
  'card.percentileNote': '分位 {pct}（近一年 {n} 日）',
  'card.percentileNa': '分位样本不足',
  'percentile.samples': '{pct}（{n} 日）',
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
  'breadth.total': '当日有数据 {total} 只',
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
  'chart.keyboard': '每日与累计净申赎，使用左右方向键查看交易日',
  'tip.net': '净申赎',
  'tip.cum': '区间累计',
  'tip.week': '周合计',
  'table.groups': '集中在哪些指数',
  'table.etfs': 'ETF 明细',
  'table.empty': '暂无数据',
  'table.filter': '{index} · {n}/{total} 只',
  'table.clearFilter': '清除筛选',
  'table.filterAction': '筛选该指数 ETF',
  'table.trend': '趋势与对比',
  'quality.title': '数据质量',
  close: '关闭',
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
  'col.amountHint': '成交额',
  'col.percentile': '当日分位',
  'col.holder': '汇金持仓',
  'extremes.title': '近一年极端日',
  'extremes.colDate': '日期',
  'extremes.colNet': '净申赎(亿元)',
  'extremes.colPct': '近一年分位',
  'extremes.colBenchmark': '沪深300 当日',
  'extremes.empty': '近一年没有落在前后 5% 的交易日。',
  'watch.title': '我的自选中的池内 ETF',
  'watch.sub': '取自「自选股」列表中属于本池的 ETF；近 5 日合计来自下方的近 10 日矩阵。',
  'watch.empty': '自选股中暂无本池内的 ETF。',
  'watch.colRecent': '近5日净申赎(亿元)',
  'divergence.recent': '近 5 日 {count} 次（共 {sample} 组日可比）',
  'holders.moved': '汇金底仓为 2025 年报静态值，不再更新；逐只明细见单只详情。',
  'holders.none': '该基金不在汇金 2025 年报前十名持有人之中，因此没有汇金底仓数据。',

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
  'detail.chart': '份额与涨跌幅',
  'detail.axisNote': '左右轴刻度不同：左轴是份额（亿份），右轴是相对区间起点的涨跌幅（%）。',
  'detail.legendShares': '份额（亿份）',
  'detail.legendClose': '收盘价（%）',
  'detail.legendIndex': '指数（%）',
  'detail.recent': '最近 10 日净申赎',
  'detail.colDate': '日期',
  'detail.colDelta': '份额变动(亿份)',
  'detail.colNet': '净申赎(亿元)',
  'detail.matrix': '近 10 日净申赎矩阵',
  'detail.matrixUnit': '单位：亿元',
  'detail.matrixNote': '行=交易日，列=池内 ETF；空白=当日未披露。',
  'detail.anchor': '汇金底仓',
  'detail.anchorShare': '2025 年报持股',
  'detail.anchorPct': '年报占比',
  'detail.colHolding': '持股(亿份)',
  'detail.colRate': '占报告期总份额',
  'detail.instPct': '机构占比',
  'detail.anchorBroken': '当日总份额已低于 2025 年报持仓，汇金至少减持 {n} 亿份（下限，不推算剩余）',
  'detail.anchorReportNote': '2024 年报 / 2025 中报 / 2025 年报；2026 年起定期报告不再披露前十大持有人。',
  'holders.broken': '至少减持 {n} 亿份',
  'holders.brokenHint': '当日总份额已低于 2025 年报持仓，汇金至少已减持这么多（下限）；本页不推算还剩多少。',
  'holders.explain': '解释度 {value}%',
  'holders.explainNote': '汇金净增 {hold} 亿份 ÷ 基金净增 {total} 亿份',
  'holders.explainMissing': '缺报告期总份额，不给解释度',
  'holders.explainInconsistent': '持仓与总份额口径不一致，不给解释度',
  'holders.explainWeak': '基金份额变动不足底仓 5%，不给解释度',
  'holders.explainCaveat': '{text}（{note}）',
  'holders.fetchFailed': '该基金的汇金底仓本次读取失败，稍后会自动重试。',
  'holders.unavailable.credential_missing': '未配置 Fuyao 密钥，底仓与机构占比暂不可用；到插件设置里填写密钥后重新同步。',
  'holders.unavailable.not_synced': '底仓数据尚未同步，同步完成后自动出现。',
  'holders.unavailable.upstream_failed': '底仓数据上次读取失败，稍后会自动重试。',
  'holders.instNote': '全部机构，不是汇金',
  'gaps.title': '数据缺口',
  'gaps.empty': '最近 30 天没有缺口',
  'gaps.colCode': '代码',
  'gaps.allCodes': '全部',
  'gaps.allNote': '「全部」指整日或全市场级缺口，不是某只 ETF 缺代码。',
  'gaps.colDate': '日期',
  'gaps.colReason': '原因',
  'gaps.reason.no_snapshot': '交易所当日无快照',
  'gaps.reason.not_in_snapshot': '不在当日快照内',
  'gaps.reason.not_disclosed': '交易所当日未披露',
  'gaps.reason.fetch_failed': '取数失败',
  'pending.title': '待确认的新 ETF',
  'pending.note': '交易所快照里出现但不在当前 20 只池内；不会自动入池，需人工确认后更新名单。',
  'empty.title': '尚未更新数据',
  'empty.body': '还没有官方份额数据，先手动更新一次。',
  'error.title': '读取失败',
  'error.hint': '取不到数据时不会用 0 冒充；上一次成功的结果会保留到下次成功。',
  'error.lastSync': '上次成功更新',
  'error.invalid_query': '请求参数不被接受',
  'error.not_found': '池内没有该标的',
  'error.sync_running': '数据更新正在进行，请稍后再试',
  'error.store_unavailable': '本地数据读取失败',
  'error.upstream_unavailable': '数据源暂时不可用',
  'error.internal': '服务内部错误',
  'error.unauthorized': '登录状态已失效，请重新登录后再试',
  'error.network': '网络请求失败',
  'error.unknown': '未知错误',
  'footer.summary': '份额来自交易所官方披露（T+1）；金额为估算值，含全部投资者，不代表任何特定机构。',
  'footer.basisTitle': '估算口径',
  'footer.basisBody': '份额来自上交所/深交所官方披露（T+1 确认），金额为按当日收盘价或单位净值估算的净申购/赎回，含全部投资者，不代表任何特定机构账户的买卖。成交额取自最新行情快照，只在快照交易日与份额日一致时展示；底仓为年报静态值。本页所有数值来自交易所官方披露与本插件内置的行情数据接口，不直连第三方页面。',
  'footer.holdersTitle': '持仓说明',
  'footer.holdersBody': '汇金持仓为 2025 年年报静态值，2026 年起定期报告不再披露前十大持有人，此后不会更新。当日总份额低于年报持仓时，只给「至少减持」的下限，不推算还剩多少。机构占比为最新报告期，指全部机构而不是汇金。',
  'footer.poolTitle': '池子规则',
  'footer.poolBody': '20 只代表性 ETF，按跟踪指数分组，组内取规模前几名；名单只由交易所份额与指数覆盖决定，与汇金持仓无关。未纳入中证800、上证180、MSCI A50、深证100 等其他宽基。',
  'footer.disclaimerTitle': '免责',
  'footer.disclaimerBody': '深交所自 2026-11-30 起停发 ETF 实时申赎指标；本页不做盘中估算，也不把折溢价、内外盘当作申赎。历史分位只描述力度在近一年中的位置，不构成买卖信号。本页不构成投资建议。',
  'footer.layersTitle': '三层数据',
  'footer.layersBody': 'L1 实名·年度：基金年报前十名持有人里的汇金持仓，静态值、滞后到次年 3 月；L2 无名·季度：季报机构占比，只说「全部机构」、不知道是谁；L3 代理·每日：交易所份额变动 × 价格，只说全体持有人合计的净申赎，不能归因任何机构。三层不得互相替代。',
  'footer.trigger': '口径与免责',
}

const en = {
  panel: 'Broad ETF Flows',
  title: 'Broad ETF Flows',
  asOf: 'As of',
  coverage: 'Coverage',
  coverageMissing: '{n} gaps',
  'range.label': 'Range',
  'range.3m': 'Last 3 months',
  'range.6m': 'Last 6 months',
  'range.1y': 'Last year',
  refresh: 'Refresh',
  refreshing: 'Refreshing…',
  sync: 'Update data manually',
  syncing: 'Updating…',
  'sync.running': 'Update started; the page refreshes once the history finishes loading.',
  'sync.fresh': 'Data is already up to date.',
  'sync.failed': 'Update failed',
  'sync.last': 'Last updated {time}',
  'sync.manual': 'Shares are disclosed T+1; update manually when needed',
  'sync.stale': 'Data may be stale — update manually',
  'sync.working': 'Updating; the page refreshes when done',
  'sync.viewQuality': 'View data status',
  'sync.sourceIssue': 'The share data source may not have updated',
  retry: 'Retry',
  loading: 'Loading…',
  'progress.label': 'History load',
  'state.confirmed': 'Confirmed',
  'state.provisional': 'Provisional',
  'state.backfilling': 'Loading history',
  'state.empty': 'No data',
  'state.error': 'Sync failed',
  'state.revised': '{n} revisions',
  'basis.close': 'Estimated at close',
  'basis.nav': 'Estimated at NAV',
  'summary.label': 'Summary',
  'summary.asOf': 'as of {date}',
  'summary.today': '{direction} of CNY {net} 100M today',
  'summary.cum20': 'CNY {cum20} 100M over the past 20 sessions (CNY {avg20} 100M a day)',
  'summary.cum20Na': 'CNY {cum20} 100M over the past 20 sessions',
  'summary.scalePct': 'that equals {pct}% of the 20 ETFs’ combined size',
  'summary.rank': 'the {pct} percentile among {n} comparable sessions of the past year',
  'summary.rankNa': 'the percentile needs more history ({n} sessions so far)',
  'summary.join': '; ',
  'summary.end': '.',
  'summary.quoteMismatch': 'The turnover snapshot is {date}, a different session from the share date, so the per-ETF table hides turnover.',
  'summary.partial': 'Only {n}/{total} ETFs disclosed shares for this session; the summary and totals cover disclosed members only.',
  'summary.caveat': 'Estimates covering all investors, including primary-market creations and redemptions (market makers, arbitrage). Not the trades of the national team or any specific institution.',
  'basis.navPartial': 'Some dates lack NAV; amounts fall back to the close',
  'backfill.title': 'Loading historical data',
  'backfill.body': 'Recent sessions land first and the rest fills in the background; the page refreshes automatically when done.',
  'list.sep': ', ',
  'state.lastSync': 'Last successful sync',
  'state.gapCount': '{n} gaps',
  'state.anomaly': '{market} shares unchanged for two sessions',
  'state.anomalyOk': 'Share check normal',
  'state.quote': 'Turnover snapshot {date}',
  'state.marketSH': 'SSE',
  'state.marketSZ': 'SZSE',
  'hint.direction.close': 'Daily net = the sum over 20 ETFs of (today shares − previous-session shares) × today unadjusted close: positive = net subscription, negative = net redemption. Amounts are estimates covering all investors, including market-maker and arbitrage creations and redemptions.',
  'hint.direction.nav': 'Daily net = the sum over 20 ETFs of (today shares − previous-session shares) × today fund unit NAV: positive = net subscription, negative = net redemption. Amounts are estimates covering all investors, including market-maker and arbitrage creations and redemptions.',
  'hint.extremes': 'The percentile is where the day\'s net sits among the last 252 sessions: the top 5% are large subscription days, the bottom 5% large redemption days. The latest 8 such days are listed with that day\'s CSI 300 move, to compare with the last comparable day. This describes history only; it is not a forecast.',
  'hint.strength': '|today net| ÷ the mean |net| of the previous 20 sessions (excluding today). ≥1.5 strong, ≥0.8 firm, ≥0.35 neutral, otherwise weak; the "×0.60" line is that ratio (fewer than 5 sessions reads "uncalibrated"), and the percentile after it places today’s net among the past 252 sessions (no percentile below 60 sessions).',
  'hint.close': 'Secondary-market closing price (exchange close), not the fund NAV. Per-ETF scale and the pool scale in the summary always use closing prices; only net creation/redemption amounts use the estimate basis named in the header.',
  'hint.flowRate': 'Flow rate (%) = today share change ÷ previous-session shares × 100. Positive = net subscription, negative = net redemption; the denominator is the ETF share count, not its scale.',
  'hint.breadth': 'ETFs with net subscription today ÷ ETFs that disclosed today (normally 20; on a partial day, the count actually reported). The "In 5 · Out 15" line counts ETFs, not money share.',
  'hint.persistence': 'Sessions of the same direction (net subscription or net redemption) counted back from the latest session, stopping at the first reversal; at most the last 120 sessions.',
  'hint.divergence': 'For each index group, compare its own index move today with the group\'s money direction today: index down but net subscription, or index up but net redemption, counts as one divergence. Each group is measured against its own tracked index, not a shared 沪深300. “Yes” means at least one group diverges; the line names the first group and the total count.',
  'hint.summary': 'Day = the latest session with disclosed shares. The 20-session total adds up each day’s net flow; the parenthetical is its daily average (total ÷ actual sessions in the total, up to 20). Combined size = the 20 ETFs’ shares × that day’s close, always on the closing-price basis, used as the denominator so amounts stay comparable as the pool grows. The percentile places that total among the same measure over the past 252 sessions (higher = more inflow); a 20-session total needs 20 sessions of lead-in, so the comparable sample is always smaller than 252 and the number in the sentence is the real sample; every other percentile on this page uses the same window with its own sample size shown.',
  'hint.amount': 'Turnover comes from the latest quote snapshot (10k CNY → 100M CNY). There is no historical turnover series, so it is only shown when the snapshot session equals the share date; otherwise “—”.',
  'hint.holder': 'Huijin\'s shares from the 2025 annual report: a static value, the last disclosure, never updated after. "At least reduced" = annual holding − today\'s total shares. Huijin\'s current holding cannot exceed the fund\'s total, so once the total falls below the annual holding, Huijin has reduced by at least that much. This is a floor; the page does not estimate what remains.',
  'card.direction': 'Direction',
  'card.strength': 'Strength',
  'card.breadth': 'Breadth',
  'card.persistence': 'Persistence',
  'card.divergence': 'Divergence',
  'card.percentileN': 'percentile {pct} ({n} sessions)',
  'card.percentileNote': 'percentile {pct} ({n} sessions, past year)',
  'card.percentileNa': 'percentile needs more history',
  'percentile.samples': '{pct} ({n} sessions)',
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
  'breadth.total': '{total} reported today',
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
  'chart.keyboard': 'Daily and cumulative net flow; use Left and Right Arrow to inspect sessions',
  'tip.net': 'Net flow',
  'tip.cum': 'Cumulative',
  'tip.week': 'Weekly total',
  'table.groups': 'Where flows are concentrated',
  'table.etfs': 'ETF details',
  'table.empty': 'No rows',
  'table.filter': '{index} · {n}/{total} ETFs',
  'table.clearFilter': 'Clear filter',
  'table.filterAction': 'Filter ETFs in this index',
  'table.trend': 'Trends and comparison',
  'quality.title': 'Data quality',
  close: 'Close',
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
  'col.amountHint': 'Turnover',
  'col.percentile': 'Percentile',
  'col.holder': 'Huijin holding',
  'extremes.title': 'Extreme days in the past year',
  'extremes.colDate': 'Date',
  'extremes.colNet': 'Net (CNY 100M)',
  'extremes.colPct': 'Past-year percentile',
  'extremes.colBenchmark': 'CSI 300 that day',
  'extremes.empty': 'No session in the past year falls in the top or bottom 5%.',
  'watch.title': 'Pool ETFs in my watchlist',
  'watch.sub': 'ETFs from your watchlist that belong to this pool; the 5-day total comes from the 10-day matrix below.',
  'watch.empty': 'No pool ETF is in your watchlist yet.',
  'watch.colRecent': '5-day net (CNY 100M)',
  'divergence.recent': '{count} in the last 5 sessions (of {sample} comparable group-days)',
  'holders.moved': 'Huijin holdings are the static 2025 annual-report values and are no longer updated; see each ETF\'s detail page.',
  'holders.none': 'Huijin is not among this fund\'s 2025 annual top-10 holders, so no Huijin holding is shown.',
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
  'detail.chart': 'Shares vs. change',
  'detail.axisNote': 'The two axes use different scales: left is shares (100M), right is change relative to the range start (%).',
  'detail.legendShares': 'Shares (100M)',
  'detail.legendClose': 'Close (%)',
  'detail.legendIndex': 'Index (%)',
  'detail.recent': 'Net flow, last 10 sessions',
  'detail.colDate': 'Date',
  'detail.colDelta': 'Share change (100M)',
  'detail.colNet': 'Net (CNY 100M)',
  'detail.matrix': 'Net flow matrix, last 10 sessions',
  'detail.matrixUnit': 'CNY 100M',
  'detail.matrixNote': 'Rows are sessions, columns are pool ETFs; blank means not disclosed that day.',
  'detail.anchor': 'Huijin anchor',
  'detail.anchorShare': '2025 annual-report holding',
  'detail.anchorPct': 'Share of that year\'s total',
  'detail.colHolding': 'Holding (100M shares)',
  'detail.colRate': 'Share of report-date total',
  'detail.instPct': 'Institution share',
  'detail.anchorBroken': 'Today\'s total is below the annual-report holding, so Huijin has reduced by at least {n} (100M shares); a floor, the remainder is not estimated',
  'detail.anchorReportNote': '2024 annual / 2025 interim / 2025 annual. Regular reports no longer disclose top holders from 2026.',
  'holders.broken': 'at least {n} (100M shares) reduced',
  'holders.brokenHint': 'Today\'s total shares are below the 2025 annual-report holding, so Huijin has reduced by at least this much (a floor); this page does not estimate what is left.',
  'holders.explain': 'Explained {value}%',
  'holders.explainNote': 'Huijin added {hold} 100M shares ÷ fund added {total} 100M shares',
  'holders.explainMissing': 'No report-period total, so no explain ratio',
  'holders.explainInconsistent': 'Holding and total share calibers disagree, so no explain ratio',
  'holders.explainWeak': 'The fund moved less than 5% of the anchor, so no explain ratio is shown',
  'holders.explainCaveat': '{text} ({note})',
  'holders.fetchFailed': 'This fund\'s Huijin anchor failed to load; it retries automatically.',
  'holders.unavailable.credential_missing': 'No Fuyao key is configured, so the anchor and institution share are unavailable; save a key in the plugin settings and sync again.',
  'holders.unavailable.not_synced': 'The anchor data has not been synced yet; it appears after a sync.',
  'holders.unavailable.upstream_failed': 'The last anchor read failed; it retries automatically.',
  'holders.instNote': 'all institutions, not specifically Huijin',
  'gaps.title': 'Data gaps',
  'gaps.empty': 'No gaps in the last 30 days',
  'gaps.colCode': 'Code',
  'gaps.allCodes': 'All',
  'gaps.allNote': '"All" means a whole-day or market-wide gap, not a missing fund code.',
  'gaps.colDate': 'Date',
  'gaps.colReason': 'Reason',
  'gaps.reason.no_snapshot': 'exchange published no snapshot',
  'gaps.reason.not_in_snapshot': 'not in that day\'s snapshot',
  'gaps.reason.not_disclosed': 'not disclosed by the exchange',
  'gaps.reason.fetch_failed': 'fetch failed',
  'pending.title': 'New ETFs awaiting review',
  'pending.note': 'Seen in exchange snapshots but not in the current 20-ETF pool; they are never auto-added and need a manual roster update.',
  'empty.title': 'Not synced yet',
  'empty.body': 'No official share data yet — run a sync first.',
  'error.title': 'Read failed',
  'error.hint': 'Missing data is never shown as 0; the last good result stays until the next success.',
  'error.lastSync': 'Last successful sync',
  'error.invalid_query': 'Request parameters rejected',
  'error.not_found': 'That symbol is not in the pool',
  'error.sync_running': 'A sync is already running — try again later',
  'error.store_unavailable': 'Local data could not be read',
  'error.upstream_unavailable': 'Data source temporarily unavailable',
  'error.internal': 'Internal service error',
  'error.unauthorized': 'Session expired — please sign in again and retry',
  'error.network': 'Network request failed',
  'error.unknown': 'Unknown error',
  'footer.summary': 'Shares come from official exchange disclosures (T+1); amounts are estimates covering all investors and name no specific institution.',
  'footer.basisTitle': 'Estimate basis',
  'footer.basisBody': 'Shares come from official SSE/SZSE disclosures (T+1 confirmed). Amounts are net creation/redemption estimated with the closing price or unit NAV, cover all investors, and represent no specific institutional account. Turnover comes from the latest quote snapshot and is shown only when its session matches the share date; the anchor is a static annual-report value. Every number on this page comes from official exchange disclosures or the plugin\'s bundled market-data interface — never from a third-party page.',
  'footer.holdersTitle': 'Holdings note',
  'footer.holdersBody': 'Central Huijin holdings are static 2025 annual-report values; from 2026 regular reports no longer disclose top holders, so they will not be updated. When today\'s total falls below the annual holding, only an "at least reduced" floor is shown, never the remainder. Institution share is the latest reporting period and covers all institutions, not Huijin.',
  'footer.poolTitle': 'Pool rules',
  'footer.poolBody': '20 representative ETFs grouped by tracked index, taking the largest few in each group by scale. Membership depends only on exchange shares and index coverage, not on Huijin holdings. CSI 800, SSE 180, MSCI China A50, SZSE 100 and other broad indices are not included.',
  'footer.disclaimerTitle': 'Disclaimer',
  'footer.disclaimerBody': 'SZSE stopped publishing real-time ETF creation/redemption metrics on 2026-11-30. This page makes no intraday estimate and never treats premium or order flow as creation/redemption. Historical percentiles only describe where today\'s strength sits in the past year; they are not buy or sell signals. Not investment advice.',
  'footer.layersTitle': 'Three data layers',
  'footer.layersBody': 'L1 named, annual: Huijin holdings from the top-10 holder table in the annual report — static, arriving by March of the following year. L2 anonymous, quarterly: institution share from the quarterly report, which says “all institutions” and never who. L3 proxy, daily: exchange share change × price, which only shows the net of all holders and cannot be attributed to any institution. The three layers never substitute for one another.',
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
.cnt-headactions { display: flex; align-items: center; flex-wrap: wrap; justify-content: flex-end; gap: 8px; flex: none; }
.cnt-sync { display: flex; flex-direction: column; align-items: flex-end; gap: 5px; flex: none; }
.cnt-syncmeta { max-width: 320px; font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-tertiary); text-align: right; font-variant-numeric: tabular-nums; }
.cnt-syncmeta[data-tone="warn"] { color: var(--dsw-alias-state-warn-primary); }
.cnt-syncmeta[data-tone="busy"] { color: var(--dsw-alias-state-business-primary); }
.cnt-rangecontrol { flex: none; margin-left: auto; }
.cnt-sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
.cnt-weektag { padding: 0 5px; border-radius: 4px; background: var(--dsw-alias-bg-module-platform); color: var(--dsw-alias-label-tertiary); font-size: 10.5px; line-height: 15px; font-weight: 400; }
.cnt-btn { display: inline-flex; align-items: center; gap: 6px; flex: none; height: 34px; padding: 0 14px; border: .5px solid var(--dsw-alias-border-l1); border-radius: 10px; background: var(--dsw-alias-bg-module-platform); color: var(--dsw-alias-label-primary); font-family: inherit; font-size: 12.5px; line-height: 20px; font-weight: 500; cursor: pointer; }
.cnt-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.cnt-btn:disabled { opacity: .45; cursor: not-allowed; }
.cnt-btnprimary { border: .5px solid color-mix(in srgb, var(--dsw-alias-state-business-primary) 25%, transparent); background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 12%, transparent); color: var(--dsw-alias-state-business-primary); }
.cnt-btnprimary:hover:not(:disabled) { background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 20%, transparent); }
.cnt-page button:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 1px; }
.cnt-banner { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 12px; border: .5px solid var(--dsw-alias-border-l2); border-radius: 10px; background: var(--dsw-alias-bg-module-platform); font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); }
.cnt-banner[data-tone="error"] { border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 30%, transparent); color: var(--dsw-alias-state-error-primary); }
.cnt-banner[data-tone="warn"] { border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 30%, transparent); color: var(--dsw-alias-state-warn-primary); }
.cnt-bannertext { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.cnt-snapshot { display: grid; grid-template-columns: minmax(300px, 1.15fr) minmax(0, 2fr); gap: 12px; align-items: stretch; }
.cnt-cards { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.cnt-card { display: flex; flex-direction: column; min-width: 0; border: .5px solid var(--dsw-alias-border-l1); border-radius: 14px; background: var(--cnt-card); }
.cnt-statcard { gap: 4px; padding: 12px 14px; }
.cnt-cardlabel { display: flex; align-items: center; gap: 4px; font-size: 11px; line-height: 16px; letter-spacing: .2px; color: var(--dsw-alias-label-tertiary); }
.cnt-statcard { position: relative; }
.cnt-hint { position: relative; display: inline-flex; vertical-align: middle; }
.cnt-hintbtn { position: relative; width: 14px; height: 14px; padding: 0; border: .5px solid var(--dsw-alias-border-l3); border-radius: 50%; background: transparent; color: var(--dsw-alias-label-tertiary); font-family: inherit; font-size: 10px; line-height: 12px; font-weight: 600; cursor: help; }
.cnt-hintbtn::after { content: ''; position: absolute; inset: -5px; }
.cnt-hintbtn:hover { border-color: var(--dsw-alias-label-secondary); color: var(--dsw-alias-label-primary); }
.cnt-hintbody { position: absolute; z-index: 3; top: calc(100% + 6px); left: 0; width: max-content; max-width: min(300px, 70vw); padding: 8px 10px; border: .5px solid var(--dsw-alias-border-l2); border-radius: 10px; background: var(--dsw-alias-bg-layer-3, var(--cnt-card)); color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 16px; font-weight: 400; letter-spacing: 0; white-space: normal; opacity: 0; visibility: hidden; transition: opacity .12s ease; pointer-events: none; }
.cnt-hint[data-open="true"] .cnt-hintbody { opacity: 1; visibility: visible; }
.cnt-statcard .cnt-hint, .cnt-table th .cnt-hint { position: static; }
.cnt-statcard .cnt-hintbody { left: 8px; right: 8px; width: auto; max-width: none; }
.cnt-table th .cnt-hint { margin-right: 4px; }
.cnt-table th .cnt-hintbody { left: auto; right: 0; width: max-content; max-width: 240px; text-align: left; }
.cnt-summary .cnt-hintbody { left: auto; right: 0; width: max-content; max-width: min(460px, 60vw); }
.cnt-cardvalue { font-size: 19px; line-height: 26px; font-weight: 650; font-variant-numeric: tabular-nums; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.cnt-cardsub { min-height: 36px; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; white-space: normal; overflow-wrap: anywhere; }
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
.cnt-chartwrap:focus-visible { outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; border-radius: 8px; }
.cnt-chartscroll { max-width: 100%; overflow-x: auto; overscroll-behavior-x: contain; }
.cnt-chartselection { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 14px; min-height: 22px; padding: 0 2px 8px; font-size: 11.5px; line-height: 18px; color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; }
.cnt-selectiondate { color: var(--dsw-alias-label-primary); font-weight: 600; }
.cnt-selectionitem { display: inline-flex; gap: 5px; white-space: nowrap; }
.cnt-sectiontitle { margin: 0; padding: 0 2px; font-size: 13px; line-height: 20px; font-weight: 600; color: var(--dsw-alias-label-secondary); }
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
.cnt-scroll { max-width: 100%; overflow-x: auto; overscroll-behavior-x: contain; }
.cnt-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
.cnt-table-groups { min-width: 840px; }
.cnt-table-wide { min-width: 1000px; }
.cnt-table-wide th:first-child, .cnt-table-wide td:first-child, .cnt-matrix th:first-child, .cnt-matrix td:first-child { position: sticky; left: 0; z-index: 1; background: var(--cnt-card); }
.cnt-table-wide th:first-child, .cnt-matrix th:first-child { z-index: 2; }
.cnt-table th { position: relative; padding: 9px 10px; font-size: 11px; line-height: 16px; font-weight: 500; letter-spacing: .2px; color: var(--dsw-alias-label-tertiary); text-align: right; white-space: nowrap; border-bottom: .5px solid var(--dsw-alias-border-l2); }
.cnt-table td { padding: 9px 10px; text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; border-bottom: .5px solid var(--dsw-alias-border-l2); }
.cnt-table th:first-child, .cnt-table td:first-child, .cnt-table .cnt-thleft { text-align: left; }
.cnt-table tbody tr:last-child td { border-bottom: none; }
.cnt-sortbtn { display: inline-flex; align-items: center; gap: 3px; max-width: 100%; padding: 2px 0; border: none; border-radius: 4px; background: transparent; color: inherit; font-family: inherit; font-size: inherit; line-height: inherit; font-weight: inherit; cursor: pointer; }
.cnt-sortbtn:hover { color: var(--dsw-alias-label-primary); }
.cnt-sortmark { position: absolute; right: 2px; top: 50%; transform: translateY(-50%); font-size: 10px; line-height: 1; color: var(--dsw-alias-state-business-primary); }
.cnt-thleft .cnt-sortmark { position: static; margin-left: 3px; transform: none; }
.cnt-etfrow, .cnt-grouprow { cursor: pointer; }
.cnt-etfrow:hover td, .cnt-grouprow:hover td { background: var(--dsw-alias-interactive-bg-hover); }
.cnt-grouprow[data-selected="true"] td { background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 8%, transparent); }
.cnt-groupfilter { padding: 2px 0; border: none; border-radius: 4px; background: transparent; color: var(--dsw-alias-label-primary); font: inherit; text-align: left; cursor: pointer; }
.cnt-groupfilter[aria-pressed="true"] { color: var(--dsw-alias-state-business-primary); font-weight: 600; }
.cnt-filterstatus { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 6px; margin-left: auto; color: var(--dsw-alias-state-business-primary); font-size: 11.5px; line-height: 18px; }
.cnt-filterclear { padding: 2px 5px; border: none; border-radius: 5px; background: var(--dsw-alias-bg-module-platform); color: var(--dsw-alias-label-primary); font: inherit; cursor: pointer; }
.cnt-etfrow[data-gap="true"] td { color: var(--dsw-alias-label-secondary); }
.cnt-etfcode { padding: 0; border: none; background: transparent; color: var(--dsw-alias-label-primary); font-family: inherit; font-size: 12.5px; line-height: 18px; font-variant-numeric: tabular-nums; cursor: pointer; }
.cnt-cellwrap { display: inline-flex; align-items: center; gap: 6px; min-width: 0; max-width: 100%; }
.cnt-etfname { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.cnt-gapbadge { flex: none; padding: 0 5px; border-radius: 4px; background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 16%, transparent); color: var(--dsw-alias-state-warn-primary); font-size: 10px; line-height: 15px; }
.cnt-empty { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 44px 16px; border: .5px dashed var(--dsw-alias-border-l2); border-radius: 14px; text-align: center; }
.cnt-emptytitle { font-size: 14px; line-height: 20px; font-weight: 600; }
.cnt-emptybody { max-width: 420px; font-size: 12.5px; line-height: 19px; color: var(--dsw-alias-label-tertiary); }
.cnt-skeleton { display: flex; flex-direction: column; gap: 12px; }
.cnt-skeletoncards { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.cnt-skeletoncard { height: 74px; border-radius: 14px; background: var(--dsw-alias-bg-skeleton); opacity: .5; }
.cnt-skeletonblock { height: 260px; border-radius: 14px; background: var(--dsw-alias-bg-skeleton); opacity: .5; }
.cnt-skeletonblock-sm { height: 180px; border-radius: 14px; background: var(--dsw-alias-bg-skeleton); opacity: .5; }
.cnt-detail { display: flex; flex-direction: column; gap: 16px; }
.cnt-overview { display: flex; flex-direction: column; gap: 16px; }
.cnt-detailhead { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; }
.cnt-back { display: inline-flex; align-items: center; gap: 4px; height: 34px; padding: 0 10px 0 6px; border: none; border-radius: 10px; background: transparent; color: var(--dsw-alias-label-secondary); font-family: inherit; font-size: 12.5px; line-height: 20px; cursor: pointer; }
.cnt-back:hover { background: var(--dsw-alias-interactive-bg-hover-accent); color: var(--dsw-alias-label-primary); }
.cnt-detailtitle { display: flex; align-items: baseline; flex-wrap: wrap; gap: 8px; min-width: 0; font-size: 18px; line-height: 24px; font-weight: 650; }
.cnt-detailcode { font-size: 12.5px; font-weight: 500; color: var(--dsw-alias-label-tertiary); font-variant-numeric: tabular-nums; }
.cnt-detailtrack { font-size: 12.5px; font-weight: 500; color: var(--dsw-alias-label-tertiary); }
.cnt-bignums { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.cnt-bignum { display: flex; flex-direction: column; gap: 3px; padding: 12px 14px; border: .5px solid var(--dsw-alias-border-l1); border-radius: 14px; background: var(--cnt-card); }
.cnt-bignumlabel { font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-tertiary); }
.cnt-bignumvalue { font-size: 18px; line-height: 24px; font-weight: 650; font-variant-numeric: tabular-nums; }
.cnt-titlerow { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; }
.cnt-basis { position: relative; display: inline-flex; }
.cnt-basisbtn { display: inline-flex; align-items: center; gap: 5px; height: 34px; padding: 0 12px; border: .5px solid color-mix(in srgb, var(--dsw-alias-state-business-primary) 35%, transparent); border-radius: 10px; background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 12%, transparent); color: var(--dsw-alias-state-business-primary); font-family: inherit; font-size: 12.5px; line-height: 20px; font-weight: 500; cursor: help; }
.cnt-basisbtn:hover { background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 20%, transparent); }
.cnt-basiscircle { display: inline-flex; align-items: center; justify-content: center; width: 13px; height: 13px; border: .5px solid currentColor; border-radius: 50%; font-size: 9px; line-height: 1; }
.cnt-basispanel { width: 100%; max-width: 560px; color: var(--dsw-alias-label-primary); }
.cnt-basissummary { font-size: 12.5px; line-height: 19px; color: var(--dsw-alias-label-secondary); }
.cnt-basissection { margin-top: 12px; }
.cnt-basistitle { font-size: 12px; line-height: 18px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.cnt-basisbody { margin-top: 3px; font-size: 12px; line-height: 19px; color: var(--dsw-alias-label-secondary); }
.cnt-summary { display: flex; flex-direction: column; justify-content: center; gap: 10px; min-width: 0; padding: 14px 16px; border: .5px solid var(--dsw-alias-border-l1); border-radius: 14px; background: var(--cnt-card); }
.cnt-summary[data-tone="up"] { border-color: color-mix(in srgb, var(--cnt-up) 35%, var(--dsw-alias-border-l1)); }
.cnt-summary[data-tone="down"] { border-color: color-mix(in srgb, var(--cnt-down) 35%, var(--dsw-alias-border-l1)); }
.cnt-summaryhead { display: flex; align-items: center; gap: 6px; color: var(--dsw-alias-label-tertiary); font-size: 11px; line-height: 16px; }
.cnt-summarydate { margin-left: auto; font-variant-numeric: tabular-nums; white-space: nowrap; }
.cnt-summaryvalue { font-size: 24px; line-height: 32px; font-weight: 650; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.cnt-summaryfacts { display: flex; flex-direction: column; gap: 3px; font-size: 11.5px; line-height: 17px; color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; }
.cnt-summarypartial { color: var(--dsw-alias-state-warn-primary); }
.cnt-empty .cnt-progress { width: 100%; max-width: 420px; justify-content: center; }
.cnt-summarytext { min-width: 0; }
.cnt-datastatus { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 14px; padding: 7px 12px; border: .5px solid var(--dsw-alias-border-l1); border-radius: 10px; background: color-mix(in srgb, var(--dsw-alias-bg-module-platform) 55%, transparent); font-size: 11.5px; line-height: 17px; color: var(--dsw-alias-label-tertiary); font-variant-numeric: tabular-nums; }
.cnt-datastatusitem { white-space: nowrap; }
.cnt-cellnote { margin-top: 1px; font-size: 10.5px; line-height: 15px; color: var(--dsw-alias-label-tertiary); }
.cnt-broken { display: inline-flex; align-items: center; height: 18px; padding: 0 6px; border-radius: 5px; background: color-mix(in srgb, var(--dsw-alias-state-warning-primary, var(--cnt-up)) 16%, transparent); color: var(--dsw-alias-state-warning-primary, var(--cnt-up)); font-size: 10.5px; line-height: 14px; white-space: nowrap; }
.cnt-cardbodynote { padding: 0 14px 12px; font-size: 11.5px; line-height: 18px; color: var(--dsw-alias-label-tertiary); }
.cnt-anchor { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; padding: 0 14px 12px; }
.cnt-matrix { min-width: max-content; }
.cnt-matrix th, .cnt-matrix td { font-size: 11px; white-space: nowrap; }
.cnt-matrix th { font-weight: 500; }
.cnt-quality { display: flex; flex-direction: column; gap: 12px; scroll-margin-top: 16px; }
.cnt-summarycaveat { color: var(--dsw-alias-label-tertiary); font-size: 12px; }
@media (max-width: 1120px) { .cnt-snapshot { grid-template-columns: 1fr; } }
@media (max-width: 1040px) { .cnt-cards, .cnt-skeletoncards { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 720px) {
  .cnt-inner { padding: 20px 16px 28px; }
  .cnt-head { flex-direction: column; }
  .cnt-sync { width: 100%; align-items: flex-start; }
  .cnt-headactions { justify-content: flex-start; }
  .cnt-syncmeta { max-width: 100%; text-align: left; }
  .cnt-cards, .cnt-skeletoncards { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .cnt-bignums { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .cnt-flowwrap, .cnt-detailchartwrap { min-width: 720px; }
  .cnt-flowwrap .cnt-axis, .cnt-detailchartwrap .cnt-axis { font-size: 16px; }
  .cnt-flowwrap .cnt-axisunit, .cnt-detailchartwrap .cnt-axisunit { font-size: 15px; }
  .cnt-summaryvalue { font-size: 22px; line-height: 30px; }
  .cnt-cardnote { white-space: normal; overflow: visible; text-overflow: clip; }
}
@media (max-width: 380px) { .cnt-summaryvalue { font-size: 20px; line-height: 28px; } .cnt-cardvalue { font-size: 17px; } }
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

const TIME_FORMAT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
})

/** Beijing time: share sessions are Beijing-market facts, so the client's local zone must not shift them. */
function timeText(value) {
  if (!isFiniteNumber(value) || value <= 0) return NONE
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return NONE
  const parts = TIME_FORMAT.formatToParts(date)
  const of = (type) => parts.find((part) => part.type === type)?.value ?? ''
  return `${of('year')}-${of('month')}-${of('day')} ${of('hour')}:${of('minute')}`
}

/** 0..1 → `87%`; a `null` percentile renders as an em dash and never as a low score. */
function percentileText(value) {
  return isFiniteNumber(value) ? `${Math.round(value * 100)}%` : NONE
}

/** Percentile sub-line used by cards: percentage plus the sample count it was computed from. */
function percentileSub(t, entry) {
  if (entry === null || entry === undefined) return t('card.percentileNa')
  if (isFiniteNumber(entry.pct) && isFiniteNumber(entry.n)) {
    return fill(t('card.percentileN'), { pct: percentileText(entry.pct), n: entry.n })
  }
  return t('card.percentileNa')
}

function gapReasonText(t, reason) {
  return ['no_snapshot', 'not_in_snapshot', 'not_disclosed', 'fetch_failed'].includes(reason) ? t(`gaps.reason.${reason}`) : String(reason ?? NONE)
}

function marketText(t, market) {
  return market === 'SH' ? t('state.marketSH') : market === 'SZ' ? t('state.marketSZ') : String(market ?? NONE)
}

/** 亿份 with two decimals; the column header carries the unit, the cell never repeats it. */
function sharesYi(value) {
  return isFiniteNumber(value) ? FIXED2.format(value === 0 ? 0 : value / YI) : NONE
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

function sortEtfs(etfs, sort) {
  if (sort.key === null) return etfs
  return etfs.map((etf, order) => ({ etf, order })).sort((left, right) => {
    const a = isFiniteNumber(left.etf[sort.key]) ? left.etf[sort.key] : null
    const b = isFiniteNumber(right.etf[sort.key]) ? right.etf[sort.key] : null
    if (a === null && b === null) return left.order - right.order
    if (a === null) return 1
    if (b === null) return -1
    return (a - b) * sort.dir || left.order - right.order
  }).map((entry) => entry.etf)
}

const EMPTY_ETF_VIEW = { index: 'all', sort: { key: null, dir: 0 } }

/** Range lives on the charts it re-scales and uses the host's keyboard-complete control. */
function RangeTabs({ id, range, onChange, t }) {
  return h('div', { className: 'cnt-rangecontrol' }, h(SegmentedControl, {
    id,
    value: range,
    options: RANGE_OPTIONS.map((option) => ({ value: option.id, label: t(option.labelKey) })),
    label: t('range.label'),
    onChange,
  }))
}

let hintSerial = 0

function Hint({ label, hint }) {
  const [open, setOpen] = useState(false)
  const idRef = useRef(null)
  const rootRef = useRef(null)
  if (idRef.current === null) {
    hintSerial += 1
    idRef.current = `cnt-hint-${hintSerial}`
  }
  const close = () => setOpen(false)
  useEffect(() => {
    if (!open || typeof document === 'undefined') return undefined
    const onPointerDown = (event) => {
      if (rootRef.current?.contains(event.target) !== true) close()
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open])
  return h('span', {
    ref: rootRef,
    className: 'cnt-hint',
    'data-open': open ? 'true' : 'false',
    onBlur: (event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) close()
    },
    onKeyDown: (event) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      close()
      event.currentTarget.querySelector('button')?.focus()
    },
  },
  h('button', {
    type: 'button',
    className: 'cnt-hintbtn',
    'aria-label': `${label}：${hint}`,
    'aria-expanded': open ? 'true' : 'false',
    'aria-controls': idRef.current,
    onClick: () => setOpen((current) => !current),
  }, '?'),
  h('span', { id: idRef.current, className: 'cnt-hintbody', 'aria-hidden': 'true' }, hint))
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
  const strength = direction?.strength ?? null
  const multiple = isFiniteNumber(strength?.ratio) ? fill(t('strength.multiple'), { ratio: FIXED2.format(strength.ratio) }) : NONE
  // 强度卡的副行补当日力度分位（§3.3）：倍数与分位同屏，样本数一起给。
  const strengthPercentile = direction?.percentile?.net ?? null
  const strengthSub = strengthPercentile === null ? multiple : `${multiple} · ${percentileSub(t, strengthPercentile)}`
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
  const recent = direction?.divergenceRecent ?? null
  const recentText = recent !== null && isFiniteNumber(recent.count) && isFiniteNumber(recent.sample) && recent.sample > 0
    ? fill(t('divergence.recent'), { count: recent.count, sample: recent.sample })
    : null
  const divergenceSub = recentText === null ? divergence.detail : `${divergence.detail} · ${recentText}`
  return h('div', { className: 'cnt-cards' },
    h(StatCard, { label: t('card.strength'), value: strengthText(t, strength), sub: strengthSub, hint: t('hint.strength') }),
    h(StatCard, { label: t('card.breadth'), value: breadthLabel, sub: breadthSub, hint: t('hint.breadth') }),
    h(StatCard, { label: t('card.persistence'), value: persistenceLabel, sub: persistenceSub, hint: t('hint.persistence') }),
    h(StatCard, { label: t('card.divergence'), value: divergence.label, sub: divergenceSub, hint: t('hint.divergence') }))
}

/** 事实句，不做建议：方向与量级 + 近 20 个交易日累计（含日均）+ 占池规模比例 + 该累计在近一年的位置。 */
function SummaryLine({ data, t }) {
  const direction = data?.direction ?? null
  if (direction === null || !isFiniteNumber(direction.net)) return null
  const parts = []
  const label = direction.net > 0 ? t('dir.inflow') : direction.net < 0 ? t('dir.outflow') : t('dir.flat')
  parts.push(fill(t('summary.today'), { direction: label, net: yiText(Math.abs(direction.net), false) }))
  if (isFiniteNumber(direction.net20)) {
    parts.push(isFiniteNumber(direction.avg20)
      ? fill(t('summary.cum20'), { cum20: yiText(direction.net20), avg20: yiText(direction.avg20) })
      : fill(t('summary.cum20Na'), { cum20: yiText(direction.net20) }))
  }
  // 接口给万分比（bp），结论句讲百分比：散户读「相当于池子的 17.75%」不用换算。
  if (isFiniteNumber(direction.bp20)) parts.push(fill(t('summary.scalePct'), { pct: FIXED2.format(Math.abs(direction.bp20) / 100) }))
  const rank = direction.percentile?.cum20 ?? null
  if (rank !== null && isFiniteNumber(rank.pct)) parts.push(fill(t('summary.rank'), { pct: percentileText(rank.pct), n: rank.n }))
  else if (rank !== null && isFiniteNumber(rank.n)) parts.push(fill(t('summary.rankNa'), { n: rank.n }))
  const basis = data?.basis === 'nav' ? 'nav' : 'close'
  const hint = `${t(`hint.direction.${basis}`)} ${t('hint.summary')}`
  const coverage = data?.coverage ?? null
  const partial = isFiniteNumber(coverage?.n) && isFiniteNumber(coverage?.total) && coverage.n < coverage.total
  return h('section', { className: 'cnt-summary', 'data-tone': direction.net > 0 ? 'up' : direction.net < 0 ? 'down' : 'flat' },
    h('div', { className: 'cnt-summaryhead' },
      h('span', null, t('summary.label')),
      h(Hint, { label: t('summary.label'), hint }),
      // 当日金额指向份额日，不是墙钟今天；右上角把日期摆出来，免得被误读成当天实时。
      data?.asOf ? h('span', { className: 'cnt-summarydate' }, fill(t('summary.asOf'), { date: dateText(data.asOf) })) : null),
    h('div', { className: `cnt-summaryvalue ${toneOf(direction.net)}` }, parts[0]),
    h('div', { className: 'cnt-summaryfacts' },
      parts.slice(1).map((part, index) => h('div', { key: index, className: 'cnt-summarytext' }, part)),
      partial ? h('div', { className: 'cnt-summarytext cnt-summarypartial' }, fill(t('summary.partial'), { n: coverage.n, total: coverage.total })) : null,
      h('div', { className: 'cnt-summarytext cnt-summarycaveat' }, t('summary.caveat'))))
}

/** 数据状态条：同步时间、缺口、修订、份额自检、成交额快照日；异常说的是「源可能没更新」。 */
function DataStatusBar({ status, data, t }) {
  const lastSyncAt = isFiniteNumber(status?.lastSyncAt) ? status.lastSyncAt : (isFiniteNumber(data?.lastSyncAt) ? data.lastSyncAt : null)
  const gaps = Array.isArray(status?.gaps) ? status.gaps.length : null
  const anomalies = Array.isArray(status?.anomalies) ? status.anomalies : null
  const revisions = isFiniteNumber(status?.revisions) ? status.revisions : (isFiniteNumber(data?.revisions) ? data.revisions : null)
  const quoteAsOf = typeof data?.quoteAsOf === 'string' ? data.quoteAsOf : null
  const asOf = typeof data?.asOf === 'string' ? data.asOf : null
  const items = [`${t('state.lastSync')} ${timeText(lastSyncAt)}`]
  if (gaps !== null) items.push(fill(t('state.gapCount'), { n: gaps }))
  if (revisions !== null) items.push(fill(t('state.revised'), { n: revisions }))
  if (anomalies !== null) {
    items.push(anomalies.length === 0
      ? t('state.anomalyOk')
      : anomalies.map((item) => fill(t('state.anomaly'), { market: marketText(t, item?.market) })).join(t('list.sep')))
  }
  if (quoteAsOf !== null && quoteAsOf !== asOf) items.push(fill(t('state.quote'), { date: quoteAsOf }))
  return h('div', { className: 'cnt-datastatus' }, items.map((text, index) => h('span', { key: index, className: 'cnt-datastatusitem' }, text)))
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
      onClick: (event) => onHover(index, event, true),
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
      onClick: (event) => onHover(index, event, true),
    }))))
}

/** Both plots share one hovered session: a bar, a crosshair and a tooltip read the same day. */
function ChartSelection({ chart, index, t }) {
  const safeIndex = index >= 0 && index < chart.labels.length ? index : chart.labels.length - 1
  if (safeIndex < 0) return null
  const net = chart.net[safeIndex]
  const cum = chart.cum === null ? null : chart.cum[safeIndex]
  return h('div', { className: 'cnt-chartselection', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' },
    h('span', { className: 'cnt-selectiondate' }, dateText(chart.labels[safeIndex])),
    h('span', { className: 'cnt-selectionitem' }, `${t('tip.net')} `, h('span', { className: toneOf(net) }, `${yiText(net)} ${t('unit.yi')}`)),
    cum === null ? null : h('span', { className: 'cnt-selectionitem' }, `${t('tip.cum')} `, h('span', { className: toneOf(cum) }, `${yiText(cum)} ${t('unit.yi')}`)))
}

function scrollChartIndexIntoView(node, index, count) {
  if (node === null || count <= 0 || !(node.scrollWidth > node.clientWidth)) return
  const contentWidth = node.scrollWidth
  const viewportWidth = node.clientWidth
  const left = (BAR_VIEW.left / BAR_VIEW.width) * contentWidth
  const plotWidth = ((BAR_VIEW.width - BAR_VIEW.left - BAR_VIEW.right) / BAR_VIEW.width) * contentWidth
  const center = left + ((index + 0.5) * plotWidth) / count
  const target = Math.max(0, Math.min(contentWidth - viewportWidth, center - viewportWidth / 2))
  if (typeof node.scrollTo === 'function') node.scrollTo({ left: target, behavior: 'auto' })
  else node.scrollLeft = target
}

function FlowCharts({ chart, t }) {
  const [tip, setTip] = useState(null)
  const [selected, setSelected] = useState(chart.labels.length - 1)
  const wrapRef = useRef(null)
  const scrollRef = useRef(null)
  useEffect(() => {
    setTip(null)
    setSelected(chart.labels.length - 1)
  }, [chart])
  useEffect(() => {
    scrollChartIndexIntoView(scrollRef.current, selected, chart.labels.length)
  }, [selected, chart])
  const track = (index, event, pin = false) => {
    if (pin) setSelected(index)
    const node = wrapRef.current
    if (node === null || typeof node.getBoundingClientRect !== 'function') return
    const box = node.getBoundingClientRect()
    if (!(box.width > 0) || !(box.height > 0)) return
    const x = event.clientX - box.left
    const y = event.clientY - box.top
    setTip((current) => (
      current !== null && current.index === index && Math.abs(current.x - x) < 2 && Math.abs(current.y - y) < 2
        ? current
        : { index, x, y, width: box.width, height: box.height }
    ))
  }
  const hovered = tip === null ? selected : tip.index
  const onKeyDown = (event) => {
    let next = null
    if (event.key === 'ArrowLeft') next = Math.max(0, selected - 1)
    if (event.key === 'ArrowRight') next = Math.min(chart.labels.length - 1, selected + 1)
    if (event.key === 'Home') next = 0
    if (event.key === 'End') next = chart.labels.length - 1
    if (next === null) return
    event.preventDefault()
    setTip(null)
    setSelected(next)
  }
  return h('div', { className: 'cnt-flowcharts' },
    h(ChartSelection, { chart, index: selected, t }),
    h('div', { className: 'cnt-chartscroll', ref: scrollRef },
      h('div', {
        className: 'cnt-chartwrap cnt-flowwrap',
        ref: wrapRef,
        tabIndex: 0,
        role: 'group',
        'aria-label': t('chart.keyboard'),
        onKeyDown,
        onMouseLeave: () => setTip(null),
      },
      h(NetBarsChart, { chart, hovered, onHover: track, t }),
      h(CumLineChart, { chart, hovered, onHover: track, t }),
      tip === null ? null : h(NetTooltip, { tip, chart, t }))))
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

function SortHeader({ column, sort, onSort, t, prefix }) {
  const active = sort.key === column.key
  const ascending = active && sort.dir > 0
  const ariaSort = active ? (ascending ? 'ascending' : 'descending') : 'none'
  const hint = active ? (ascending ? t('sort.asc') : t('sort.desc')) : t('sort.none')
  return h('th', { scope: 'col', className: column.left === true ? 'cnt-thleft' : undefined, 'aria-sort': ariaSort },
    prefix ?? null,
    h('button', {
      type: 'button',
      className: 'cnt-sortbtn',
      'aria-label': `${t(column.labelKey)} ${hint}`,
      onClick: () => onSort(column.key),
    },
    h('span', null, t(column.labelKey)),
    h('span', { className: 'cnt-sortmark', 'aria-hidden': 'true' }, active ? (ascending ? '↑' : '↓') : '')))
}

/** 分位与金额同屏时必须带窗口与样本数（§5.3）：组净额下面挂一行小字。 */
function groupPercentileNote(percentile, t) {
  const entry = percentile?.net ?? null
  if (entry === null || !isFiniteNumber(entry.pct) || !isFiniteNumber(entry.n)) return null
  return h('div', { className: 'cnt-cellnote' }, fill(t('card.percentileNote'), { pct: percentileText(entry.pct), n: entry.n }))
}

function GroupTable({ groups, selectedIndex, onSelectIndex, t }) {
  const [sort, setSort] = useState({ key: null, dir: 0 })
  const rows = useMemo(() => sortGroups(groups, sort), [groups, sort])
  const onSort = (key) => {
    setSort((current) => {
      if (current.key === key) return current.dir > 0 ? { key, dir: -1 } : { key, dir: 1 }
      return { key, dir: key === 'index' ? 1 : -1 }
    })
  }
  return h('section', { className: 'cnt-card cnt-groupcard' },
    h('div', { className: 'cnt-cardhead cnt-cardhead-table' },
      h('span', { className: 'cnt-cardtitle' }, t('table.groups'))),
    h('div', { className: 'cnt-scroll' },
      h('table', { className: 'cnt-table cnt-table-groups' },
        h('thead', null,
          h('tr', null, GROUP_COLUMNS.map((column) => h(SortHeader, { key: column.key, column, sort, onSort, t })))),
        h('tbody', null,
          rows.length === 0
            ? h('tr', null, h('td', { colSpan: GROUP_COLUMNS.length }, t('table.empty')))
            : rows.map((group) => {
              const index = String(group.index ?? NONE)
              const selected = selectedIndex === index
              return h('tr', {
                key: index,
                className: 'cnt-grouprow',
                'data-selected': selected ? 'true' : undefined,
                onClick: () => onSelectIndex(index),
              },
              h('td', null, h('button', {
                type: 'button',
                className: 'cnt-groupfilter',
                'aria-pressed': selected ? 'true' : 'false',
                'aria-label': `${index}：${t('table.filterAction')}`,
                onClick: (event) => {
                  event.stopPropagation()
                  onSelectIndex(index)
                },
              }, index)),
              h('td', { className: toneOf(group.net) },
                h('div', null, yiText(group.net)),
                groupPercentileNote(group.percentile, t)),
              h('td', { className: toneOf(group.buy) }, yiText(group.buy)),
              h('td', { className: toneOf(group.sell) }, yiText(group.sell)),
              h('td', null, (() => {
                const covered = isFiniteNumber(group.covered) ? group.covered : group.count
                return isFiniteNumber(group.inflow) && isFiniteNumber(covered) && covered > 0 ? `${group.inflow}/${covered}` : NONE
              })()),
              h('td', { className: toneOf(group.cum5) }, yiText(group.cum5)),
              h('td', { className: toneOf(group.cum20) }, yiText(group.cum20)),
              h('td', { className: toneOf(group.cum60) }, yiText(group.cum60)),
              h('td', null, countText(group.count)))
            })))))
}

/** 单只表的汇金持仓备注：2025 年报静态持股；当日总份额低于年报持仓时只给「至少减持」下限。 */
function holderCell(holder, t) {
  if (holder === null || holder === undefined || !isFiniteNumber(holder.share)) return NONE
  const share = `${sharesYi(holder.share)} ${t('unit.sharesYi')}`
  if (holder.anchored === false && isFiniteNumber(holder.reductionFloorShares)) {
    return h('span', { className: 'cnt-cellwrap' },
      h('span', null, share),
      h('span', { className: 'cnt-broken', title: t('holders.brokenHint') }, fill(t('holders.broken'), { n: sharesYi(holder.reductionFloorShares) })))
  }
  return h('span', null, share)
}

function EtfTable({ etfs, onOpen, view, onViewChange, t }) {
  const allRows = Array.isArray(etfs) ? etfs.filter((etf) => etf !== null && typeof etf === 'object' && typeof etf.code === 'string') : []
  const filtered = view.index === 'all' ? allRows : allRows.filter((etf) => etf.index === view.index)
  const rows = sortEtfs(filtered, view.sort)
  const onSort = (key) => {
    const sort = view.sort.key === key
      ? { key, dir: view.sort.dir > 0 ? -1 : 1 }
      : { key, dir: -1 }
    onViewChange({ ...view, sort })
  }
  const sortable = (key, labelKey, prefix) => h(SortHeader, {
    column: { key, labelKey },
    sort: view.sort,
    onSort,
    t,
    prefix,
  })
  return h('section', { className: 'cnt-card cnt-etfcard' },
    h('div', { className: 'cnt-cardhead cnt-cardhead-table' },
      h('span', { className: 'cnt-cardtitle' }, t('table.etfs')),
      view.index === 'all' ? null : h('span', { className: 'cnt-filterstatus' },
        h('span', null, fill(t('table.filter'), { index: view.index, n: filtered.length, total: allRows.length })),
        h('button', { type: 'button', className: 'cnt-filterclear', onClick: () => onViewChange({ ...view, index: 'all' }) }, t('table.clearFilter')))),
    h('div', { className: 'cnt-scroll' },
      h('table', { className: 'cnt-table cnt-table-wide' },
        h('thead', null,
          h('tr', null,
            h('th', { scope: 'col', className: 'cnt-thleft' }, t('col.code')),
            h('th', { scope: 'col', className: 'cnt-thleft' }, t('col.name')),
            h('th', { scope: 'col', className: 'cnt-thleft' }, t('col.track')),
            h('th', { scope: 'col' }, t('col.shares')),
            sortable('deltaShares', 'col.deltaShares'),
            sortable('net', 'col.netAmount'),
            sortable('flowRatePct', 'col.flowRate', h(Hint, { label: t('col.flowRate'), hint: t('hint.flowRate') })),
            h('th', { scope: 'col' }, t('col.percentile')),
            h('th', { scope: 'col' }, t('col.scale')),
            h('th', { scope: 'col' }, h(Hint, { label: t('col.amountHint'), hint: t('hint.amount') }), t('col.amount')),
            h('th', { scope: 'col', className: 'cnt-thleft' }, h(Hint, { label: t('col.holder'), hint: t('hint.holder') }), t('col.holder')),
            h('th', { scope: 'col' }, h(Hint, { label: t('col.close'), hint: t('hint.close') }), t('col.close')))),
        h('tbody', null,
          rows.length === 0
            ? h('tr', null, h('td', { colSpan: 12 }, t('table.empty')))
            : rows.map((etf) => {
              const gap = etf.gap === true
              const open = () => onOpen(etf.code)
              return h('tr', {
                key: etf.code,
                className: 'cnt-etfrow',
                'data-gap': gap ? 'true' : undefined,
                onClick: open,
              },
              h('td', null, h('button', {
                type: 'button',
                className: 'cnt-etfcode',
                'aria-label': `${t('table.etfs')} ${etf.code} ${typeof etf.name === 'string' ? etf.name : ''}`,
                onClick: (event) => {
                  event.stopPropagation()
                  open()
                },
              }, etf.code)),
              h('td', { className: 'cnt-thleft' },
                h('div', { className: 'cnt-cellwrap' },
                  h('span', { className: 'cnt-etfname', title: typeof etf.name === 'string' ? etf.name : undefined }, typeof etf.name === 'string' ? etf.name : NONE),
                  gap ? h('span', { className: 'cnt-gapbadge' }, t('gap.badge')) : null)),
              h('td', { className: 'cnt-thleft' }, typeof etf.index === 'string' ? etf.index : NONE),
              h('td', null, sharesYiText(etf.shares, false)),
              h('td', { className: toneOf(etf.deltaShares) }, gap ? NONE : sharesYiText(etf.deltaShares)),
              h('td', { className: toneOf(etf.net) }, gap ? NONE : yiText(etf.net)),
              h('td', { className: toneOf(etf.flowRatePct) }, gap ? NONE : pctText(etf.flowRatePct)),
              h('td', null, percentileText(etf.percentile?.net?.pct)),
              h('td', null, yiText(etf.scale, false)),
              h('td', null, yiText(etf.amount, false)),
              h('td', { className: 'cnt-thleft' }, holderCell(etf.holder, t)),
              h('td', null, priceText(etf.close)))
            })))))
}

/** 缺口面板：哪只、哪一天、为什么缺；不靠近邻值填充（§5.4「覆盖不足」）。 */
function GapsPanel({ status, t }) {
  if (status === null || status === undefined) return null
  const gaps = Array.isArray(status.gaps) ? status.gaps : []
  if (gaps.length === 0) return null
  const shown = gaps.slice(0, 12)
  return h('section', { className: 'cnt-card cnt-gapscard' },
    h('div', { className: 'cnt-cardhead cnt-cardhead-table' },
      h('span', { className: 'cnt-cardtitle' }, t('gaps.title')),
      gaps.length > shown.length ? h('span', { className: 'cnt-cardnote' }, `${shown.length}/${gaps.length}`) : null),
    h('div', { className: 'cnt-scroll' },
      h('table', { className: 'cnt-table' },
        h('thead', null,
          h('tr', null,
            h('th', { scope: 'col', className: 'cnt-thleft' }, t('gaps.colCode')),
            h('th', { scope: 'col' }, t('gaps.colDate')),
            h('th', { scope: 'col', className: 'cnt-thleft' }, t('gaps.colReason')))),
        h('tbody', null,
          shown.length === 0
            ? h('tr', null, h('td', { colSpan: 3 }, t('gaps.empty')))
            : shown.map((gap, index) => h('tr', { key: `${gap.code}|${gap.date}|${index}` },
              h('td', null, gap.code === '*' ? t('gaps.allCodes') : gap.code),
              h('td', null, typeof gap.date === 'string' ? gap.date : NONE),
              h('td', { className: 'cnt-thleft' }, gapReasonText(t, gap.reason)))))),
      shown.some((gap) => gap.code === '*') ? h('div', { className: 'cnt-cardbodynote' }, t('gaps.allNote')) : null))
}

/** 新上市 ETF 待确认队列：快照里出现但不在池内，不自动入池。 */
function PendingPanel({ pending, t }) {
  const rows = Array.isArray(pending)
    ? pending.filter((item) => item !== null && typeof item === 'object' && typeof item.code === 'string').slice(0, 12)
    : []
  if (rows.length === 0) return null
  const text = rows
    .map((row) => (typeof row.name === 'string' && row.name.length > 0 ? `${row.code} ${row.name}` : row.code))
    .join(t('list.sep'))
  return h('section', { className: 'cnt-card cnt-pendingcard' },
    h('div', { className: 'cnt-cardhead' }, h('span', { className: 'cnt-cardtitle' }, t('pending.title'))),
    h('div', { className: 'cnt-cardbodynote' }, t('pending.note')),
    h('div', { className: 'cnt-cardbodynote' }, text))
}

function explainNote(explain, t) {
  if (explain === null || explain === undefined) return null
  if (isFiniteNumber(explain.value)) {
    const text = fill(t('holders.explain'), { value: FIXED2.format(explain.value) })
    return explain.meaningful === false ? fill(t('holders.explainCaveat'), { text, note: t('holders.explainWeak') }) : text
  }
  if (explain.note === 'missing_totals') return t('holders.explainMissing')
  if (explain.note === 'below_threshold') return t('holders.explainWeak')
  if (explain.note === 'inconsistent_units') return t('holders.explainInconsistent')
  return null
}

/** 近 10 日矩阵：行=交易日、列=池内 ETF，值=净申赎金额（亿元）；空白表示当日未披露。 */
function MatrixTable({ matrix, t }) {
  const dates = Array.isArray(matrix?.dates) ? matrix.dates : []
  const codes = Array.isArray(matrix?.codes) ? matrix.codes : []
  const cells = Array.isArray(matrix?.net) ? matrix.net : []
  if (dates.length === 0 || codes.length === 0) return null
  return h('section', { className: 'cnt-card' },
    h('div', { className: 'cnt-cardhead' },
      h('span', { className: 'cnt-cardtitle' }, t('detail.matrix')),
      h('span', { className: 'cnt-cardnote' }, `${t('detail.matrixUnit')} · ${t('detail.matrixNote')}`)),
    h('div', { className: 'cnt-scroll' },
      h('table', { className: 'cnt-table cnt-matrix' },
        h('thead', null,
          h('tr', null,
            h('th', { scope: 'col', className: 'cnt-thleft' }, t('detail.colDate')),
            codes.map((code) => h('th', { key: code, scope: 'col' }, code)))),
        h('tbody', null, dates.map((date, rowIndex) => h('tr', { key: date },
          h('td', { className: 'cnt-thleft' }, date),
          codes.map((code, columnIndex) => {
            const value = cells[rowIndex]?.[columnIndex]
            return h('td', { key: code, className: toneOf(value) }, isFiniteNumber(value) ? FIXED2.format(value / YI) : NONE)
          })))))))
}

/** 单只详情的汇金底仓卡：三期年报持仓、年报占比、机构占比；2026 年起不再更新，当日只给「至少减持」下限。 */
function DetailAnchor({ entry, holders, t }) {
  // 首屏还没读到底仓时不占位；真失败或缺密钥要说出原因，不能让整张卡静默消失。
  if (holders === null || holders === undefined || holders.status === 'idle') return null
  const note = (text) => h('section', { className: 'cnt-card' },
    h('div', { className: 'cnt-cardhead' },
      h('span', null, h('span', { className: 'cnt-cardtitle' }, t('detail.anchor')), h(Hint, { label: t('detail.anchor'), hint: t('hint.holder') }))),
    h('div', { className: 'cnt-cardbodynote' }, text))
  if (holders.status === 'error' || holders.data === null || holders.data === undefined) return note(t('holders.unavailable.upstream_failed'))
  if (holders.data.available !== true) {
    const reason = holders.data.reason === 'credential_missing' ? 'credential_missing' : holders.data.reason === 'not_synced' ? 'not_synced' : 'upstream_failed'
    return note(t(`holders.unavailable.${reason}`))
  }
  const reports = entry === null || entry === undefined ? [] : (Array.isArray(entry.reports) ? entry.reports : []).filter((item) => isFiniteNumber(item?.holdShare))
  if (reports.length === 0) return note(entry?.holdersFailed === true ? t('holders.fetchFailed') : t('holders.none'))
  const annual = reports.find((item) => item.report === '2025-12-31') ?? null
  const current = entry.current ?? null
  const inst = entry.institutions ?? null
  const reduced = current !== null && current.anchored === false && isFiniteNumber(current.reductionFloorShares)
  const explanation = explainNote(entry.explain, t)
  return h('section', { className: 'cnt-card' },
    h('div', { className: 'cnt-cardhead' },
      h('span', null, h('span', { className: 'cnt-cardtitle' }, t('detail.anchor')), h(Hint, { label: t('detail.anchor'), hint: t('hint.holder') })),
      h('span', { className: 'cnt-cardnote' }, t('detail.anchorReportNote'))),
    h('div', { className: 'cnt-anchor' },
      h('div', { className: 'cnt-bignum' },
        h('div', { className: 'cnt-bignumlabel' }, t('detail.anchorShare')),
        h('div', { className: 'cnt-bignumvalue' }, annual === null ? NONE : `${sharesYi(annual.holdShare)} ${t('unit.sharesYi')}`)),
      h('div', { className: 'cnt-bignum' },
        h('div', { className: 'cnt-bignumlabel' }, t('detail.anchorPct')),
        h('div', { className: 'cnt-bignumvalue' }, annual !== null && isFiniteNumber(annual.pct) ? `${FIXED2.format(annual.pct)}%` : NONE)),
      h('div', { className: 'cnt-bignum' },
        h('div', { className: 'cnt-bignumlabel' }, t('detail.instPct')),
        h('div', { className: 'cnt-bignumvalue', title: t('holders.instNote') }, isFiniteNumber(inst?.insPositionPct) ? `${FIXED2.format(inst.insPositionPct)}%` : NONE))),
    h('div', { className: 'cnt-scroll' },
      h('table', { className: 'cnt-table' },
        h('thead', null,
          h('tr', null,
            h('th', { scope: 'col', className: 'cnt-thleft' }, t('detail.colDate')),
            h('th', { scope: 'col' }, t('detail.colHolding')),
            h('th', { scope: 'col' }, t('detail.colRate')))),
        h('tbody', null, reports.map((item) => h('tr', { key: item.report },
          h('td', { className: 'cnt-thleft' }, item.report),
          h('td', null, sharesYi(item.holdShare)),
          h('td', null, isFiniteNumber(item.pct) ? `${FIXED2.format(item.pct)}%` : NONE)))))),
    reduced ? h('div', { className: 'cnt-cardbodynote' }, fill(t('detail.anchorBroken'), { n: sharesYi(current.reductionFloorShares) })) : null,
    explanation === null ? null : h('div', { className: 'cnt-cardbodynote' }, explanation))
}

/** 极端日：近一年净额落在前后 5% 的交易日（描述历史位置，不是信号），附沪深300当日涨跌以便对照。 */
function ExtremesCard({ extremes, t }) {
  const rows = Array.isArray(extremes) ? extremes.filter((item) => item !== null && typeof item === 'object') : []
  return h('section', { className: 'cnt-card' },
    h('div', { className: 'cnt-cardhead' },
      h('span', null, h('span', { className: 'cnt-cardtitle' }, t('extremes.title')), h(Hint, { label: t('extremes.title'), hint: t('hint.extremes') }))),
    rows.length === 0
      ? h('div', { className: 'cnt-cardbodynote' }, t('extremes.empty'))
      : h('div', { className: 'cnt-scroll' },
        h('table', { className: 'cnt-table' },
          h('thead', null, h('tr', null,
            h('th', { scope: 'col', className: 'cnt-thleft' }, t('extremes.colDate')),
            h('th', { scope: 'col' }, t('extremes.colNet')),
            h('th', { scope: 'col' }, t('extremes.colPct')),
            h('th', { scope: 'col' }, t('extremes.colBenchmark')))),
          h('tbody', null, rows.map((row) => h('tr', { key: row.date },
            h('td', { className: 'cnt-thleft' }, dateText(row.date)),
            h('td', { className: toneOf(row.net) }, yiText(row.net)),
            h('td', null, isFiniteNumber(row.pct) ? fill(t('percentile.samples'), { pct: percentileText(row.pct), n: isFiniteNumber(row.n) ? row.n : NONE }) : NONE),
            h('td', { className: toneOf(row.benchmarkChgPct) }, pctText(row.benchmarkChgPct))))))))
}

/** 自选股里属于本池的 ETF：当日净申赎与近 5 日合计（来自近 10 日矩阵的最后 5 行）。 */
function WatchCard({ watch, etfs, matrix, t }) {
  if (!Array.isArray(watch)) return null
  const pool = Array.isArray(etfs) ? etfs : []
  const codes = Array.isArray(matrix?.codes) ? matrix.codes : []
  const recentRows = (Array.isArray(matrix?.net) ? matrix.net : []).slice(-5)
  const rows = pool.filter((etf) => watch.includes(etf.code)).map((etf) => {
    const column = codes.indexOf(etf.code)
    let recent = null
    if (column >= 0) {
      for (const row of recentRows) {
        const value = row?.[column]
        if (isFiniteNumber(value)) recent = (recent ?? 0) + value
      }
    }
    return { code: etf.code, name: etf.name, net: etf.net, recent }
  })
  return h('section', { className: 'cnt-card' },
    h('div', { className: 'cnt-cardhead' },
      h('span', null,
        h('span', { className: 'cnt-cardtitle' }, t('watch.title')))),
    h('div', { className: 'cnt-cardbodynote' }, t('watch.sub')),
    rows.length === 0
      ? h('div', { className: 'cnt-cardbodynote' }, t('watch.empty'))
      : h('div', { className: 'cnt-scroll' },
        h('table', { className: 'cnt-table' },
          h('thead', null, h('tr', null,
            h('th', { scope: 'col', className: 'cnt-thleft' }, t('col.code')),
            h('th', { scope: 'col' }, t('col.name')),
            h('th', { scope: 'col' }, t('col.netAmount')),
            h('th', { scope: 'col' }, t('watch.colRecent')))),
          h('tbody', null, rows.map((row) => h('tr', { key: row.code },
            h('td', { className: 'cnt-thleft' }, row.code),
            h('td', null, typeof row.name === 'string' ? row.name : NONE),
            h('td', { className: toneOf(row.net) }, yiText(row.net, false)),
            h('td', { className: toneOf(row.recent) }, yiText(row.recent, false))))))))
}

function Overview({ data, range, onRangeChange, onOpenEtf, watch, status, etfView, onEtfViewChange, t }) {
  const series = data.series ?? null
  const chart = useMemo(() => buildFlowChart(series), [series])
  const [localView, setLocalView] = useState(EMPTY_ETF_VIEW)
  const view = etfView ?? localView
  const setView = onEtfViewChange ?? setLocalView
  const asOf = typeof data.asOf === 'string' ? data.asOf : null
  const flowTitle = asOf === null ? t('chart.flow') : fill(t('chart.flowTitle'), { unit: t('unit.yi'), asOf })
  const selectIndex = (index) => setView({ ...view, index: view.index === index ? 'all' : index })
  return h('div', { className: 'cnt-overview' },
    h('div', { className: 'cnt-snapshot' },
      h(SummaryLine, { data, t }),
      h(DirectionCards, { direction: data.direction ?? null, t })),
    h(GroupTable, { groups: data.groups, selectedIndex: view.index, onSelectIndex: selectIndex, t }),
    h(EtfTable, { etfs: data.etfs, onOpen: onOpenEtf, view, onViewChange: setView, t }),
    h(WatchCard, { watch, etfs: data.etfs, matrix: data.matrix, t }),
    h('h2', { className: 'cnt-sectiontitle' }, t('table.trend')),
    h('section', { className: 'cnt-card cnt-flowcard' },
      h('div', { className: 'cnt-cardhead' },
        h('span', { className: 'cnt-cardtitle' }, flowTitle),
        h(RangeTabs, { id: 'cnt-flow-range', range, onChange: onRangeChange, t })),
      RANGE_OPTIONS.map((option) => {
        const active = option.id === range
        return h('div', {
          key: option.id,
          className: 'cnt-chartbody',
          id: `cnt-flow-range-${option.id}-panel`,
          role: 'tabpanel',
          'aria-labelledby': `cnt-flow-range-${option.id}`,
          hidden: !active,
        }, active
          ? (chart === null ? h('div', { className: 'cnt-chartempty' }, t('chart.empty')) : h(FlowCharts, { chart, t }))
          : h('span', { className: 'cnt-sr-only' }, t(option.labelKey)))
      })),
    h(MatrixTable, { matrix: data.matrix, t }),
    h(ExtremesCard, { extremes: data.extremes, t }),
    h('section', { className: 'cnt-quality', id: 'cnt-data-quality', 'aria-label': t('quality.title') },
      h('h2', { className: 'cnt-sectiontitle' }, t('quality.title')),
      h(DataStatusBar, { status, data, t }),
      h(GapsPanel, { status, t }),
      h(PendingPanel, { pending: data.pending, t })),
    h('div', { className: 'cnt-cardbodynote' }, t('holders.moved')))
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

function holderEntryOf(holders, code) {
  if (holders === null || holders === undefined || holders.status !== 'ready') return null
  const entries = Array.isArray(holders.data?.entries) ? holders.data.entries : []
  return entries.find((entry) => entry.code === code) ?? null
}

function DetailView({ selected, series, onBack, onRetry, range, onRangeChange, holders, t }) {
  const data = series.status === 'ready' ? series.data : null
  const model = useMemo(() => buildDetailModel(data), [data])
  const latest = data?.latest ?? null
  const shares = isFiniteNumber(latest?.shares) ? latest.shares : null
  const net = isFiniteNumber(latest?.net) ? latest.net : null
  const flowRate = isFiniteNumber(latest?.flowRatePct) ? latest.flowRatePct : null
  const name = typeof data?.name === 'string' ? data.name : null
  const index = typeof data?.index === 'string' ? data.index : null
  return h('div', { className: 'cnt-detail' },
    h('div', { className: 'cnt-detailhead' },
      h('button', { type: 'button', className: 'cnt-back', onClick: onBack }, '‹ ', t('detail.back')),
      h('div', { className: 'cnt-detailtitle' },
        h('span', null, name === null ? selected : name),
        h('span', { className: 'cnt-detailcode' }, selected),
        index === null ? null : h('span', { className: 'cnt-detailtrack' }, index)),
      h(RangeTabs, { id: 'cnt-detail-range', range, onChange: onRangeChange, t })),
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
    RANGE_OPTIONS.map((option) => {
      const active = option.id === range
      return h('div', {
        key: option.id,
        className: 'cnt-detailpanel',
        id: `cnt-detail-range-${option.id}-panel`,
        role: 'tabpanel',
        'aria-labelledby': `cnt-detail-range-${option.id}`,
        hidden: !active,
      }, !active
        ? h('span', { className: 'cnt-sr-only' }, t(option.labelKey))
        : series.status === 'loading'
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
                  h('div', { className: 'cnt-chartscroll' }, h('div', { className: 'cnt-detailchartwrap' }, h(DetailChart, { model, t }))))))
    }),
    series.status === 'ready' ? h(DetailRecent, { data, t }) : null,
    h(DetailAnchor, { entry: holderEntryOf(holders, selected), holders, t }))
}

function BasisNote({ t }) {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef(null)
  const close = () => {
    setOpen(false)
    triggerRef.current?.focus?.({ preventScroll: true })
  }
  const sections = [
    { id: 'basis', titleKey: 'footer.basisTitle', bodyKey: 'footer.basisBody' },
    { id: 'holders', titleKey: 'footer.holdersTitle', bodyKey: 'footer.holdersBody' },
    { id: 'pool', titleKey: 'footer.poolTitle', bodyKey: 'footer.poolBody' },
    { id: 'layers', titleKey: 'footer.layersTitle', bodyKey: 'footer.layersBody' },
    { id: 'disclaimer', titleKey: 'footer.disclaimerTitle', bodyKey: 'footer.disclaimerBody' },
  ]
  return h('span', { className: 'cnt-basis' },
    h('button', {
      ref: triggerRef,
      type: 'button',
      className: 'cnt-basisbtn',
      'aria-label': `${t('footer.trigger')}：${t('footer.summary')}`,
      'aria-haspopup': 'dialog',
      'aria-expanded': open ? 'true' : 'false',
      'aria-controls': 'cnt-basis-dialog',
      onClick: () => setOpen(true),
    },
    h('span', { className: 'cnt-basiscircle', 'aria-hidden': 'true' }, '?'),
    h('span', null, t('footer.trigger'))),
    open ? h(Modal, {
      open: true,
      onClose: close,
      title: t('footer.trigger'),
      closeLabel: t('close'),
      className: 'cnt-basismodal',
      contentClassName: 'cnt-basismodal-content',
    }, h('div', { className: 'cnt-basispanel', id: 'cnt-basis-dialog' },
      h('div', { className: 'cnt-basissummary' }, t('footer.summary')),
      sections.map((section) => h('div', { key: section.id, className: 'cnt-basissection' },
        h('div', { className: 'cnt-basistitle' }, t(section.titleKey)),
        h('div', { className: 'cnt-basisbody' }, t(section.bodyKey)))))) : null)
}

function Skeleton({ t }) {
  return h('div', { className: 'cnt-skeleton', 'aria-busy': 'true', 'aria-label': t('loading') },
    h('div', { className: 'cnt-skeletoncards' }, [0, 1, 2, 3].map((index) => h('div', { key: index, className: 'cnt-skeletoncard' }))),
    h('div', { className: 'cnt-skeletonblock' }),
    h('div', { className: 'cnt-skeletonblock-sm' }))
}

function EmptyState({ onSync, syncing, t }) {
  return h('div', { className: 'cnt-empty' },
    h('div', { className: 'cnt-emptytitle' }, t('empty.title')),
    h('div', { className: 'cnt-emptybody' }, t('empty.body')),
    h(UpdateButton, { busy: syncing, onSync, t }))
}

function BackfillState({ progress, t }) {
  return h('div', { className: 'cnt-empty' },
    h('div', { className: 'cnt-emptytitle' }, t('backfill.title')),
    h('div', { className: 'cnt-emptybody' }, t('backfill.body')),
    h(ProgressBar, { progress, t }))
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

function liveSnapshotOf(status) {
  const sources = Array.isArray(status?.sources) ? status.sources : []
  let reason = null
  for (const source of sources) {
    if (source !== null && typeof source === 'object' && typeof source.lastError === 'string' && source.lastError.length > 0) {
      reason = source.lastError
      break
    }
  }
  return {
    state: typeof status?.state === 'string' ? status.state : null,
    progress: status?.progress ?? null,
    lastSyncAt: isFiniteNumber(status?.lastSyncAt) ? status.lastSyncAt : null,
    revisions: isFiniteNumber(status?.revisions) ? status.revisions : null,
    reason,
  }
}

function effectiveStateOf(data, live, liveStatus) {
  return live.state ?? liveStatus?.state ?? (typeof data?.state === 'string' ? data.state : null)
}

function syncBusy(syncing, effectiveState) {
  return syncing || effectiveState === 'backfilling'
}

function UpdateButton({ busy, onSync, t, describedBy }) {
  return h('button', {
    type: 'button',
    className: 'cnt-btn cnt-btnprimary',
    disabled: busy,
    'aria-describedby': describedBy,
    onClick: () => { void onSync() },
  }, busy ? t('syncing') : t('sync'))
}

function SyncActions({ syncing, updating, refreshing, lastSyncAt, stale, onSync, onRefresh, t }) {
  const busy = syncing || updating
  // Staleness is a session fact from `/status` (a newer completed day exists), not wall-clock age.
  const isStale = !busy && stale === true
  const note = busy
    ? t('sync.working')
    : isStale
      ? t('sync.stale')
      : isFiniteNumber(lastSyncAt)
        ? fill(t('sync.last'), { time: timeText(lastSyncAt) })
        : t('sync.manual')
  return h('div', { className: 'cnt-sync' },
    h('div', { className: 'cnt-headactions' },
      h(UpdateButton, { busy, onSync, t, describedBy: 'cnt-sync-note' }),
      h('button', {
        type: 'button',
        className: 'cnt-btn',
        disabled: refreshing,
        onClick: onRefresh,
      },
      h(IconRefreshOutlineRegular, { size: 14 }),
      refreshing ? t('refreshing') : t('refresh'))),
    h('div', {
      className: 'cnt-syncmeta',
      id: 'cnt-sync-note',
      'data-tone': busy ? 'busy' : isStale ? 'warn' : undefined,
      role: busy || isStale ? 'status' : undefined,
    }, note))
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
  const [holders, setHolders] = useState({ status: 'idle', data: null, code: null })
  const [watch, setWatch] = useState({ status: 'idle', codes: null })
  const [liveStatus, setLiveStatus] = useState(null)
  const [etfView, setEtfView] = useState(EMPTY_ETF_VIEW)
  const alive = useRef(true)
  const pageRef = useRef(null)
  const overviewScroll = useRef(0)
  const overviewSeq = useRef(0)
  const seriesSeq = useRef(0)
  const statusRef = useRef(null)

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

  // 自选股只读其列表里属于本池的代码；读不到就整块隐藏，不影响宽基数据。
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const response = await fetch(WATCHLIST_ROUTE, { method: 'GET', cache: 'no-store', credentials: 'same-origin' })
        const payload = response.ok ? await response.json().catch(() => null) : null
        if (payload?.ok !== true) throw new Error('watchlist')
        const items = Array.isArray(payload.items) ? payload.items : []
        const codes = items
          .map((item) => (typeof item?.thscode === 'string' ? item.thscode.split('.')[0] : null))
          .filter((code) => code !== null)
        if (!cancelled && alive.current) setWatch({ status: 'ready', codes })
      } catch {
        if (!cancelled && alive.current) setWatch({ status: 'error', codes: null })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [reloadToken])

  // 底仓与数据状态各自独立：任一接口失败都不能把主表清空，缺的就显示「—」和原因。
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const data = await requestJson('/holders')
        if (!cancelled && alive.current) setHolders({ status: 'ready', data: data ?? {}, code: null })
      } catch (failure) {
        if (!cancelled && alive.current) setHolders({ status: 'error', data: null, code: failure.code ?? 'unknown' })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [reloadToken])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const data = await requestJson('/status')
        if (cancelled || !alive.current || data === null || typeof data !== 'object') return
        statusRef.current = statusStampOf(data)
        setLiveStatus(data)
        const next = liveSnapshotOf(data)
        setLive((current) => (sameLive(current, next) ? current : next))
      } catch {
        // 状态探针失败不清空页面；缺口与自检只是补充信息。
      }
    })()
    return () => {
      cancelled = true
    }
  }, [reloadToken])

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

  useEffect(() => {
    if (selected === null && overviewScroll.current > 0 && pageRef.current !== null) {
      pageRef.current.scrollTop = overviewScroll.current
    }
  }, [selected])

  const data = overview.data
  const effectiveState = effectiveStateOf(data, live, liveStatus)
  const updateBusy = syncBusy(syncing, effectiveState)
  const shouldPoll = effectiveState !== null && effectiveState !== 'ready'

  // Poll fast while syncing; keep a slow heartbeat when ready so a scheduled 08:40/16:30 sync
  // (or a manual sync from another tab) becomes visible without a page reload.
  useEffect(() => {
    let cancelled = false
    const tick = async () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      try {
        const status = await requestJson('/status')
        if (cancelled || !alive.current || status === null || typeof status !== 'object') return
        const prev = statusRef.current
        const reload = statusNeedsReload(prev, status)
        statusRef.current = statusStampOf(status)
        setLiveStatus(status)
        const next = liveSnapshotOf(status)
        setLive((current) => (sameLive(current, next) ? current : next))
        if (reload) setReloadToken((value) => value + 1)
      } catch {
        // A status probe failing must not blank the page; the overview banner still names real errors.
      }
    }
    if (shouldPoll) void tick()
    const timer = setInterval(tick, shouldPoll ? STATUS_POLL_MS : STATUS_HEARTBEAT_MS)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [shouldPoll])

  const refresh = () => {
    if (refreshing) return
    setRefreshing(true)
    setNotice(null)
    setReloadToken((value) => value + 1)
  }

  const sync = async () => {
    if (updateBusy) return
    setSyncing(true)
    setNotice(null)
    try {
      const result = await requestJson('/sync', { method: 'POST', body: {} })
      if (!alive.current) return
      const running = result !== null && typeof result === 'object' && result.running === true
      setNotice({ tone: 'info', text: running ? t('sync.running') : t('sync.fresh') })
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
    if (data.state === 'empty') return h(EmptyState, { onSync: sync, syncing: updateBusy, t })
    if (data.asOf === null && effectiveState === 'backfilling') return h(BackfillState, { progress, t })
    if (selected !== null) {
      return h(DetailView, {
        selected,
        series,
        onBack: () => setSelected(null),
        onRetry: () => setDetailToken((value) => value + 1),
        range,
        onRangeChange: setRange,
        holders,
        t,
      })
    }
    return h(Overview, {
      data,
      range,
      onRangeChange: setRange,
      onOpenEtf: (code) => {
        overviewScroll.current = pageRef.current?.scrollTop ?? 0
        setSelected(code)
      },
      watch: watch.status === 'ready' ? watch.codes : null,
      status: liveStatus,
      etfView,
      onEtfViewChange: setEtfView,
      t,
    })
  })()
  const overviewError = overview.code !== null && data !== null
  const syncError = data !== null && data.state === 'error' && overview.code === null
  const sourceIssue = Array.isArray(liveStatus?.anomalies) && liveStatus.anomalies.length > 0
  return h('div', { className: 'cnt-page', ref: pageRef },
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
            basisKey === null ? null : h('span', { className: 'cnt-metaitem' }, t(basisKey)),
            data?.basisNote === 'nav_partial' ? h('span', { className: 'cnt-badge', 'data-tone': 'warn' }, t('basis.navPartial')) : null),
          effectiveState === 'backfilling' ? h(ProgressBar, { progress, t }) : null),
        h(SyncActions, {
          syncing,
          updating: effectiveState === 'backfilling',
          refreshing,
          lastSyncAt,
          stale: liveStatus?.stale === true,
          onSync: sync,
          onRefresh: refresh,
          t,
        })),
      notice === null ? null : h('div', { className: 'cnt-banner', 'data-tone': notice.tone === 'error' ? 'error' : 'info', role: notice.tone === 'error' ? 'alert' : 'status' },
        h('span', { className: 'cnt-bannertext' }, notice.text)),
      overviewError ? h('div', { className: 'cnt-banner', 'data-tone': 'error', role: 'alert', 'data-code': overview.code },
        h('span', { className: 'cnt-bannertext' }, `${t('error.title')}: ${errorText(t, overview.code)}${typeof overview.message === 'string' && overview.message.length > 0 && overview.message !== overview.code ? ` · ${overview.message}` : ''} · ${t('error.lastSync')}: ${timeText(lastSyncAt)}`),
        h('button', { type: 'button', className: 'cnt-btn', onClick: refresh }, t('retry'))) : null,
      syncError ? h('div', { className: 'cnt-banner', 'data-tone': 'error', role: 'alert' },
        h('span', { className: 'cnt-bannertext' }, `${t('state.error')}${typeof live.reason === 'string' && live.reason.length > 0 ? ` · ${live.reason}` : ''} · ${t('error.lastSync')}: ${timeText(lastSyncAt)}`),
        h(UpdateButton, { busy: updateBusy, onSync: sync, t })) : null,
      sourceIssue && !syncError ? h('div', { className: 'cnt-banner', 'data-tone': 'warn', role: 'status' },
        h('span', { className: 'cnt-bannertext' }, t('sync.sourceIssue')),
        h('button', {
          type: 'button',
          className: 'cnt-btn',
          onClick: () => globalThis.document?.getElementById?.('cnt-data-quality')?.scrollIntoView?.({ block: 'start' }),
        }, t('sync.viewQuality'))) : null,
      body))
}

function statusStampOf(status) {
  return {
    state: typeof status?.state === 'string' ? status.state : null,
    lastSyncAt: isFiniteNumber(status?.lastSyncAt) ? status.lastSyncAt : null,
  }
}

/** A finished backfill or a newer successful sync means every card must refetch. */
function statusNeedsReload(previous, next) {
  if (previous === null || previous === undefined || next === null || typeof next !== 'object') return false
  const nextState = typeof next.state === 'string' ? next.state : null
  const previousState = typeof previous.state === 'string' ? previous.state : null
  if (previousState !== 'ready' && nextState === 'ready') return true
  return isFiniteNumber(previous.lastSyncAt) && isFiniteNumber(next.lastSyncAt) && next.lastSyncAt > previous.lastSyncAt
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

/** Sidebar glyph: a gauge reads as direction / strength, not a database table. */
function NationalTeamIcon({ size = 16 } = {}) {
  return h('svg', {
    width: size, height: size, viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor',
    strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true',
  },
    h('path', { d: 'M2.5 11.5a5.5 5.5 0 0 1 11 0' }),
    h('path', { d: 'M8 11.5l2.6-3' }))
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
    group: SIDEBAR_GROUP,
    locale: NS,
    label: withSidebarGroup(() => t('panel')),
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
exports.SyncActions = SyncActions
exports.EmptyState = EmptyState
exports.BackfillState = BackfillState
exports.PendingPanel = PendingPanel
exports.effectiveStateOf = effectiveStateOf
exports.syncBusy = syncBusy
exports.statusNeedsReload = statusNeedsReload
exports.scrollChartIndexIntoView = scrollChartIndexIntoView
