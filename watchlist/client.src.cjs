/**
 * Browser half of `@v587d/watchlist`: the sidebar market desk is the only surface.
 * Quotes, search/add, holding and pin/remove all go through /capital-watchlist;
 * no turn-tail slot and no custom session events (closed vocabulary, AGENTS.md §7).
 * Only the search debounce is a timer.
 */
const { createElement: h, useEffect, useRef, useState } = require('react')
/** Collapsible DSH sidebar section shared by every Capital Generation panel. */
const SIDEBAR_ICON = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjIuNCAyLjQgMTkuMiAxOS4yIiBmaWxsPSJub25lIj4KICA8ZGVmcz4KICAgIDxsaW5lYXJHcmFkaWVudCBpZD0iY2ciIHgxPSI0IiB5MT0iMyIgeDI9IjIwIiB5Mj0iMjEiIGdyYWRpZW50VW5pdHM9InVzZXJTcGFjZU9uVXNlIj4KICAgICAgPHN0b3Agc3RvcC1jb2xvcj0iIzJGQzBGRiIvPgogICAgICA8c3RvcCBvZmZzZXQ9Ii4zNiIgc3RvcC1jb2xvcj0iIzJBOURGRiIvPgogICAgICA8c3RvcCBvZmZzZXQ9Ii42MiIgc3RvcC1jb2xvcj0iIzVENkJGRiIvPgogICAgICA8c3RvcCBvZmZzZXQ9IjEiIHN0b3AtY29sb3I9IiNBMzVFRkYiLz4KICAgIDwvbGluZWFyR3JhZGllbnQ+CiAgPC9kZWZzPgogIDxwYXRoIGQ9Ik0xOS4yIDguMiAxMiAzLjkgNC44IDguMnY3LjZMMTIgMjAuMWw3LjItNC4zdi0zLjdoLTUuMiIgc3Ryb2tlPSJ1cmwoI2NnKSIgc3Ryb2tlLXdpZHRoPSIyLjgiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIgc3Ryb2tlLWxpbmVqb2luPSJyb3VuZCIvPgo8L3N2Zz4K'
const SIDEBAR_GROUP = { id: 'capitalGeneration', label: 'Capital Generation', order: 11, icon: SIDEBAR_ICON }
/** Carry the group on the label thunk too for an already-loaded slot registry without `group`. */
const withSidebarGroup = label => Object.assign(label, { sidebarGroup: SIDEBAR_GROUP })
const { createSnapshotStore } = require('@deepseek-ai/dsh-client-store')
// Official pieces only; the set has no wallet/pie/coin glyph, so stepper keys use text −/+.
const { IconDatabaseOutlineRegular, IconEllipsisOutlineRegular, IconInfoOutlineRegular, IconPinOutlineRegular, IconPlusOutlineRegular, IconRefreshOutlineRegular, IconRightUpOutlineRegular, IconSearchOutlineRegular, IconTrashOutlineRegular, Menu, MenuItemButton, Modal, Switch } = require('@deepseek-ai/dsh-client-ui-primitives')
// Holdability and ceiling come from the same module the host gate uses.
const { isHoldable, weightCeiling, MAX_TOTAL_WEIGHT_PCT } = require('./holding-rules.js')

const ENTRY_NAME = 'capital-watchlist'
const NS = 'capital.watchlist'
const ROUTE = '/capital-watchlist'
const SEARCH_DEBOUNCE_MS = 300
/** Weight step in percentage points; no snapping (37.5 stays 37.5 ± 10). */
const HOLDING_STEP = 10
const STYLE_TAG = 'capital-watchlist-css'

const zh = {
  /** Add-symbol modal: the only remote-search surface. */
  searchPlaceholder: '输入证券代码或名称，支持A股/港股/美股',
  searchLabel: '搜索证券代码或名称',
  add: '添加',
  added: '已添加',
  close: '关闭',
  searching: '搜索中…',
  /** IME composition: say "wait", never "already checked, no match". */
  composingHint: '输入完成后自动搜索',
  clearInput: '清空输入',
  /** "No more" means a branch filled its own cap; lives at scroll end and never names N. */
  truncated: '没有更多，请输入准确的证券代码或名称。',
  /** Client-side filter over fully fetched candidates: no refetch, no upstream param change. */
  filterAll: '全部',
  filterLabel: '按市场筛选候选',
  filterNoHit: '这个市场下没有匹配的标的。',
  noHit: '没有匹配的标的（A股 / 港股 / 美股，含指数与场内基金）。',
  /** Fixed-height body: the blank area below the input says what to do instead of looking broken. */
  addEmptyHint: '输入代码或名称开始搜索',
  'error.invalid_query': '输入不被接受',
  'error.not_found': '没有找到该标的',
  'error.ambiguous': '命中多条，请从候选里选一条',
  /** `{max}` comes from the host's `limit`; fall back to the no-number sentence. */
  'error.list_full': '自选股最多 {max} 条，先删一条再加',
  'error.list_full_noMax': '自选股已达上限，先删一条再加',
  'error.credential_missing': '未配置 Fuyao 密钥：在「插件」页的「数据源」卡片里填 API Key（只影响 A 股那一路，港美股照常用）',
  'error.rate_limited': '行情服务限流，请稍后再试',
  'error.fuyao_unavailable': 'A 股行情暂时取不到，请稍后再试',
  'error.tencent_unavailable': '港美股行情暂时取不到，请稍后再试',
  'error.quote_unavailable': '该标的没有可用报价',
  'error.refresh_timeout': '刷新超时，请稍后再试',
  'error.store_unavailable': '自选股存储不可用',
  'error.unauthorized': '登录状态已失效：请先回到宿主窗口重新登录',
  /** A failed batch keeps the last good snapshot on the rows that still have one. */
  errorSuffix: '（其他标的仍是上一次成功快照）',
  /** One branch failed; other branches still return candidates. */
  'partial.a-share': 'A 股检索不可用：',
  'partial.hk': '港股检索不可用：',
  'partial.us': '美股检索不可用：',
  /** Badge names the market only; ETF is covered by A-share (same secondary-market quote). */
  typeAShare: 'A股',
  typeHkStock: '港股',
  typeUsStock: '美股',
  typeAIndex: 'A指',
  typeHkIndex: '港指',
  typeUsIndex: '美指',
  /** User-reported holding, never broker fact; `0~N` headroom is computed, not stored in the dictionary. */
  holdingWeightLabel: '持仓比例',
  holdingStepper: '持仓比例（每档 10 个百分点）',
  holdingStepUp: '增加持仓比例',
  holdingStepDown: '减少持仓比例',
  holdingInputLabel: '直接输入持仓比例（0–100）',
  holdingInputInvalid: '请输入 0–100 之间的数字',
  holdingInputCeiling: '其余持仓已占额度，这一格最多 {max}%',
  /** Shared by row tag, switch aria-label and menu row label. */
  holdingName: '持仓',
  /* 行情工作台（左侧栏入口 + 主面板）；只读现有报价，不新增数据源。 */
  'desk.panel': '自选股',
  'desk.title': '自选股',
  'desk.add': '添加自选股',
  'desk.addTitle': '添加自选股',
  'desk.holdingNone': '未标记',
  'desk.holdingUnset': '已标记 · 未填比例',
  'desk.refresh': '刷新行情',
  'desk.refreshing': '刷新中…',
  'desk.loading': '正在读取自选股…',
  'desk.lastUpdate': '最近更新',
  'desk.notRefreshed': '未刷新',
  'desk.more': '更多操作',
  'desk.pin': '置顶',
  'desk.unpin': '取消置顶',
  'desk.pinned': '已置顶',
  'desk.remove': '移除',
  'desk.undo': '撤销',
  'desk.removed': '已移除',
  'desk.actionFailed': '操作失败',
  'desk.action.remove': '移除',
  'desk.action.pin': '置顶',
  'desk.action.unpin': '取消置顶',
  'desk.action.holding': '更新持仓',
  'desk.action.restore': '撤销移除',
  'desk.adding': '添加中…',
  'desk.portfolioSummary': '组合持仓 {count} 只 · 合计 {total}% / {max}%',
  'desk.portfolioUnset': ' · {count} 只未填比例',
  'desk.empty': '还没有自选股',
  'desk.emptyHint': '点「添加自选股」搜索代码或名称，加入后会在这里显示。',
  'desk.selectHint': '选择一只标的查看详情',
  'desk.selectHintBody': '选中左侧任一标的，这里显示报价、持仓、分时与日K。',
  'desk.intraday': '分时',
  'desk.trendLoading': '正在读取分时…',
  'desk.trendUnavailable': '该市场暂时没有分时数据',
  'desk.trendUnavailableHint': '场外美股与部分海外指数没有分时源，这里不画假走势。',
  'desk.trendError': '分时加载失败',
  'desk.retry': '重试',
  'desk.daily': '日K',
  'desk.adjustQfq': '前复权',
  'desk.klineLoading': '正在读取日K…',
  'desk.klineError': '日K加载失败',
  'desk.klineUnavailable': '该市场暂时没有日K数据',
  'desk.klineUnavailableHint': '港美股指数只有分时，没有可用的日线序列',
  'desk.kOpen': '开',
  'desk.kHigh': '高',
  'desk.kLow': '低',
  'desk.kClose': '收',
  'desk.trendLive': '盘中',
  'desk.trendClosed': '收盘',
  'desk.trendPrevious': '上一交易日',
  'desk.trendStale': '数据滞后',
  'desk.trendPrevClose': '昨收',
  'desk.trendOpen': '今开',
  'desk.trendHigh': '最高',
  'desk.trendLow': '最低',
  'desk.trendAvg': '均价',
  'desk.trendAmplitude': '振幅',
  'desk.currency': '币种',
  'desk.trendVolume': '成交量',
  'desk.trendAmount': '成交额',
  'desk.stats': '行情统计',
  'desk.lot': '手',
  'desk.share': '股',
  'desk.trendZoneUs': '美东',
  'desk.trendZoneHk': '香港',
  'desk.capturedAt': '行情时间',
  'desk.changeValue': '涨跌值',
  /* 投研自动化切片：只读该标的的待办与个股动态，来源 session 可打开。 */
  'desk.researchTodo': 'TODO',
  'desk.researchDynamic': '个股动态',
  'desk.researchTodoDetail': 'TODO 详情',
  'desk.researchDynamicDetail': '个股动态详情',
  'desk.researchSession': '打开来源 session',
  'desk.stateWatching': '自动核验中',
  'desk.stateNeedsHuman': '待人工处理',
  'desk.stateTriggered': '已触发',
  'desk.stateTrack': '跟踪',
  'desk.colName': '名称',
  'desk.colPrice': '最新',
  'desk.colChange': '涨跌',
  'desk.colAction': '操作',
  'desk.loadFailed': '自选股服务暂不可用',
  'desk.logicTitle': '持有逻辑',
  'desk.logicUpdates': '逻辑相关动态',
  'desk.logicView': '查看完整逻辑',
  'desk.logicHint': '从左栏的投资纪律页面查看完整逻辑',
  'desk.logicPending': '待确认 {n}',
  'desk.logicNextReview': '下次复核',
  'desk.logicOverdue': '已过期',
  'desk.logicDrift': '状态可能过时',
  'desk.logicNoChecks': '还没有验证指标',
  'desk.logicNoEvidence': '还没有跟踪记录',
  'desk.logicViewSource': '查看原文',
  'desk.logicOpenSession': '打开会话',
  'desk.logicStance.supports': '支持',
  'desk.logicStance.weakens': '削弱',
  'desk.logicStance.neutral': '中性',
  'desk.logicStance.unclear': '待核实',
  'desk.logicFresh.fresh': '达标',
  'desk.logicFresh.breached_fresh': '未达标',
  'desk.logicFresh.stale': '数据过期',
  'desk.logicFresh.never': '还没查过',
  'desk.logicStatus.INTACT': '完好',
  'desk.logicStatus.WEAKENED': '承压',
  'desk.logicStatus.BROKEN': '受损',
  'desk.logicStatus.INSUFFICIENT_EVIDENCE': '证据不足',
}

const en = {
  searchPlaceholder: 'Symbol code or name — A-share / HK / US',
  searchLabel: 'Search a symbol code or name',
  add: 'Add',
  added: 'Added',
  close: 'Close',
  searching: 'Searching…',
  composingHint: 'Search runs when you finish typing',
  clearInput: 'Clear input',
  truncated: 'No more candidates — enter an accurate code or name.',
  filterAll: 'All',
  filterLabel: 'Filter candidates by market',
  filterNoHit: 'No matching symbol in this market.',
  noHit: 'No matching symbol (A-share / HK / US, including indices and listed funds).',
  addEmptyHint: 'Type a code or name to search',
  'error.invalid_query': 'Input not accepted',
  'error.not_found': 'Symbol not found',
  'error.ambiguous': 'Multiple hits — pick one candidate',
  'error.list_full': 'Watchlist holds at most {max} symbols — remove one first',
  'error.list_full_noMax': 'Watchlist is full — remove one first',
  'error.credential_missing': 'No Fuyao API key: set it on the Data sources card in the Plugins page (A-share quotes only — HK and US keep working)',
  'error.rate_limited': 'Quote service is rate limited — try again later',
  'error.fuyao_unavailable': 'A-share quotes unavailable — try again later',
  'error.tencent_unavailable': 'HK / US quotes unavailable — try again later',
  'error.quote_unavailable': 'No quote for this symbol',
  'error.refresh_timeout': 'Refresh timed out — try again later',
  'error.store_unavailable': 'Watchlist storage unavailable',
  'error.unauthorized': 'Session expired — sign back in to the host first',
  errorSuffix: ' (other symbols still show their last good snapshot)',
  'partial.a-share': 'A-share search unavailable: ',
  'partial.hk': 'HK search unavailable: ',
  'partial.us': 'US search unavailable: ',
  typeAShare: 'A-Share',
  typeHkStock: 'HK',
  typeUsStock: 'US',
  typeAIndex: 'A-Index',
  typeHkIndex: 'HK-Index',
  typeUsIndex: 'US-Index',
  // Holding family: four keys; row label and switch share one singular noun.
  holdingWeightLabel: 'Holding weight',
  holdingStepper: 'Holding weight, in steps of 10 percentage points',
  holdingStepUp: 'Increase holding weight',
  holdingStepDown: 'Decrease holding weight',
  holdingInputLabel: 'Enter holding weight directly (0–100)',
  holdingInputInvalid: 'Enter a number from 0 to 100',
  holdingInputCeiling: 'Other holdings use the remaining budget; this row can be at most {max}%',
  holdingName: 'Holding',
  /* Market desk (sidebar entry + main panel); reads the existing quotes, no new data source. */
  'desk.panel': 'Watchlist',
  'desk.title': 'Watchlist',
  'desk.add': 'Add symbol',
  'desk.addTitle': 'Add symbol',
  'desk.holdingNone': 'Not marked',
  'desk.holdingUnset': 'Marked · no weight',
  'desk.refresh': 'Refresh quotes',
  'desk.refreshing': 'Refreshing…',
  'desk.loading': 'Loading watchlist…',
  'desk.lastUpdate': 'Last update',
  'desk.notRefreshed': 'Not refreshed',
  'desk.more': 'More actions',
  'desk.pin': 'Pin',
  'desk.unpin': 'Unpin',
  'desk.pinned': 'Pinned',
  'desk.remove': 'Remove',
  'desk.undo': 'Undo',
  'desk.removed': 'Removed',
  'desk.actionFailed': 'Action failed',
  'desk.action.remove': 'Remove',
  'desk.action.pin': 'Pin',
  'desk.action.unpin': 'Unpin',
  'desk.action.holding': 'Update holding',
  'desk.action.restore': 'Undo removal',
  'desk.adding': 'Adding…',
  'desk.portfolioSummary': 'Holdings {count} · total {total}% / {max}%',
  'desk.portfolioUnset': ' · {count} without weight',
  'desk.empty': 'No symbols yet',
  'desk.emptyHint': 'Use Add symbol to search a code or name; it appears here once added.',
  'desk.selectHint': 'Select a symbol',
  'desk.selectHintBody': 'Select a symbol on the left to see its quote, holding, intraday and daily charts.',
  'desk.intraday': 'Intraday',
  'desk.trendLoading': 'Loading intraday…',
  'desk.trendUnavailable': 'No intraday series for this market',
  'desk.trendUnavailableHint': 'OTC US lines and some overseas indices have no intraday source; nothing is drawn to fill the gap.',
  'desk.trendError': 'Intraday failed to load',
  'desk.retry': 'Retry',
  'desk.daily': 'Daily',
  'desk.adjustQfq': 'Forward-adjusted',
  'desk.klineLoading': 'Loading daily bars…',
  'desk.klineError': 'Daily bars failed to load',
  'desk.klineUnavailable': 'No daily bars for this market',
  'desk.klineUnavailableHint': 'HK/US indices carry an intraday series only',
  'desk.kOpen': 'Open',
  'desk.kHigh': 'High',
  'desk.kLow': 'Low',
  'desk.kClose': 'Close',
  'desk.trendLive': 'Live',
  'desk.trendClosed': 'Closed',
  'desk.trendPrevious': 'Previous session',
  'desk.trendStale': 'Stale',
  'desk.trendPrevClose': 'Prev close',
  'desk.trendOpen': 'Open',
  'desk.trendHigh': 'High',
  'desk.trendLow': 'Low',
  'desk.trendAvg': 'VWAP',
  'desk.trendAmplitude': 'Amplitude',
  'desk.currency': 'Currency',
  'desk.trendVolume': 'Volume',
  'desk.trendAmount': 'Turnover',
  'desk.stats': 'Session stats',
  'desk.lot': 'lots',
  'desk.share': 'shares',
  'desk.trendZoneUs': 'ET',
  'desk.trendZoneHk': 'HK',
  'desk.capturedAt': 'As of',
  'desk.changeValue': 'Change',
  'desk.researchTodo': 'TODO',
  'desk.researchDynamic': 'Updates',
  'desk.researchTodoDetail': 'TODO details',
  'desk.researchDynamicDetail': 'Update details',
  'desk.researchSession': 'Open source session',
  'desk.stateWatching': 'Auto-checking',
  'desk.stateNeedsHuman': 'Needs you',
  'desk.stateTriggered': 'Triggered',
  'desk.stateTrack': 'Tracking',
  'desk.colName': 'Symbol',
  'desk.colPrice': 'Last',
  'desk.colChange': 'Change',
  'desk.colAction': 'Actions',
  'desk.loadFailed': 'Watchlist service unavailable',
  'desk.logicTitle': 'Holding thesis',
  'desk.logicUpdates': 'Thesis updates',
  'desk.logicView': 'View full thesis',
  'desk.logicHint': 'Open Investment Policy Statement in the sidebar for the full thesis',
  'desk.logicPending': 'Pending {n}',
  'desk.logicNextReview': 'Next review',
  'desk.logicOverdue': 'Overdue',
  'desk.logicDrift': 'Status may be stale',
  'desk.logicNoChecks': 'No checks yet',
  'desk.logicNoEvidence': 'No timeline yet',
  'desk.logicViewSource': 'View source',
  'desk.logicOpenSession': 'Open session',
  'desk.logicStance.supports': 'Supports',
  'desk.logicStance.weakens': 'Weakens',
  'desk.logicStance.neutral': 'Neutral',
  'desk.logicStance.unclear': 'Unclear',
  'desk.logicFresh.fresh': 'Within target',
  'desk.logicFresh.breached_fresh': 'Breached',
  'desk.logicFresh.stale': 'Stale',
  'desk.logicFresh.never': 'Not checked yet',
  'desk.logicStatus.INTACT': 'Intact',
  'desk.logicStatus.WEAKENED': 'Weakened',
  'desk.logicStatus.BROKEN': 'Broken',
  'desk.logicStatus.INSUFFICIENT_EVIDENCE': 'Insufficient evidence',
}

/**
 * `asset_type` → badge copy key. Six market-only badges: product type is not
 * distinguishable at search time (HK ETFs look like stocks).
 */
const TYPE_LABEL_KEYS = {
  'a-share': 'typeAShare',
  'hk-stock': 'typeHkStock',
  'us-stock': 'typeUsStock',
  'a-share-index': 'typeAIndex',
  'hk-index': 'typeHkIndex',
  'us-index': 'typeUsIndex',
  // ETF trades on the A-share secondary market, so it shares that badge.
  'fund-etf': 'typeAShare',
}
/** Unknown types print verbatim rather than a wrong label. */
function typeLabel(assetType, t) {
  const key = TYPE_LABEL_KEYS[assetType]
  return key === undefined ? String(assetType ?? '') : t(key)
}

/**
 * Strip zero-width and bidi controls before display; the host uses the same class
 * (`INVISIBLE_PATTERN`), and tests compare both sides verbatim.
 */
const INVISIBLE_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u200B-\u200F\u2028\u2029\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/gu

function scrubInvisible(value) {
  return String(value ?? '').replace(INVISIBLE_CHARS, '')
}

/** Host rows are scrubbed once so display, tooltip and aria-label share one name. */
function cleanRows(rows) {
  return Array.isArray(rows) ? rows.map((row) => (row === null || typeof row !== 'object' ? row : { ...row, name: scrubInvisible(row.name) })) : rows
}
/** Color encodes market only; product type is carried by the label. */
const TYPE_TONES = {
  'a-share': 'cwd-tag-cn',
  'a-share-index': 'cwd-tag-cn',
  'fund-etf': 'cwd-tag-cn',
  'hk-stock': 'cwd-tag-hk',
  'hk-index': 'cwd-tag-hk',
  'us-stock': 'cwd-tag-us',
  'us-index': 'cwd-tag-us',
}

/** Client-side filter over fully fetched candidates; `exchange` stores the market. */
const MARKET_FILTERS = [{ id: 'all' }, { id: 'cn', label: 'CN' }, { id: 'hk', label: 'HK' }, { id: 'us', label: 'US' }]
const marketIdOf = (candidate) => (candidate.exchange === 'HK' ? 'hk' : candidate.exchange === 'US' ? 'us' : 'cn')

/**
 * Desk and add-modal classes. Colors use host tokens by role; the red/green pair
 * is the only literal color. One rule per line keeps the src↔bundle gate exact.
 */
const CSS = `
/* --- 行情工作台：左侧栏入口 + main 面板。卡片走发丝线，浮层交给官方 Menu。 --- */
.cwd-page { display: flex; flex-direction: column; height: 100%; min-height: 0; overflow-y: auto; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); --cwd-card: var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-layer-1)); --capital-watchlist-up: #d1493f; --capital-watchlist-down: #17a063; }
.cwd-inner { display: flex; flex: 1; flex-direction: column; width: 100%; min-height: 0; max-width: 1180px; margin: 0 auto; padding: 24px 32px 32px; }
.cwd-head { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 16px; }
/* Primary action takes the same solid business fill as the automation page's create key. */
.cwd-primary { display: inline-flex; align-items: center; gap: 6px; flex: none; height: 34px; padding: 0 14px; border: none; border-radius: 10px; background: var(--dsw-alias-state-business-primary); color: var(--dsw-alias-bg-base); font-family: inherit; font-size: 12.5px; line-height: 20px; font-weight: 500; white-space: nowrap; cursor: pointer; }
.cwd-primary:hover:not(:disabled) { filter: brightness(1.08); }
.cwd-primary:active:not(:disabled) { filter: brightness(.94); }
.cwd-primary:disabled { opacity: .45; cursor: not-allowed; }
.cwd-primary:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }
.cwd-headactions { display: flex; align-items: center; gap: 14px; flex: none; }
.cwd-updated { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); font-variant-numeric: tabular-nums; white-space: nowrap; }
.cwd-refresh { display: inline-flex; align-items: center; gap: 6px; flex: none; height: 34px; padding: 0 14px; border: .5px solid color-mix(in srgb, var(--dsw-alias-state-business-primary) 25%, transparent); border-radius: 10px; background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 12%, transparent); color: var(--dsw-alias-state-business-primary); font-family: inherit; font-size: 13px; line-height: 20px; font-weight: 500; cursor: pointer; }
.cwd-refresh:hover:not(:disabled) { background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 20%, transparent); }
.cwd-refresh:disabled { opacity: .45; cursor: not-allowed; }
.cwd-body { display: grid; flex: 1 1 auto; grid-template-columns: minmax(0, 1fr) minmax(430px, 1.35fr); grid-template-rows: minmax(0, 1fr); gap: 22px; align-items: stretch; min-height: 420px; max-height: 880px; }
/* ⛔ 行高必须钉死：隐式行按内容自适应时，右栏一旦长高就把行撑开，左列跟着 height:100% 一起变高（实测症状）。 */
.cwd-card { display: flex; flex-direction: column; height: 100%; min-width: 0; min-height: 0; border: .5px solid var(--dsw-alias-border-l1); border-radius: 14px; background: var(--cwd-card); overflow: hidden; }
.cwd-field { display: flex; align-items: center; gap: 6px; flex: 1 1 170px; min-width: 0; height: 34px; padding: 0 10px; border-radius: 10px; background: var(--dsw-alias-bg-module-platform); color: var(--dsw-alias-label-tertiary); }
.cwd-field input { flex: 1 1 auto; min-width: 0; height: 100%; padding: 0; border: none; outline: none; background: transparent; color: var(--dsw-alias-label-primary); font-family: inherit; font-size: 13px; }
.cwd-field input::placeholder { color: var(--dsw-alias-label-tertiary); }
.cwd-thead, .cwd-row { display: grid; grid-template-columns: minmax(0, 1.6fr) 92px 84px 40px; gap: 10px; align-items: center; }
.cwd-thead { flex: none; padding: 8px 14px; border-bottom: .5px solid var(--dsw-alias-border-l2); font-size: 11px; line-height: 16px; letter-spacing: .2px; color: var(--dsw-alias-label-tertiary); white-space: nowrap; }
.cwd-right { text-align: right; }
.cwd-tablebody { flex: 1; min-height: 0; overflow-y: auto; border-bottom: .5px solid var(--dsw-alias-border-l2); }
.cwd-row { padding: 9px 14px; border-bottom: .5px solid var(--dsw-alias-border-l2); transition: background .15s var(--ds-ease-in-out); }
.cwd-row:last-of-type { border-bottom: none; }
.cwd-row:hover { background: var(--dsw-alias-interactive-bg-hover); }
.cwd-row[aria-current="true"] { background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 10%, transparent); }
.cwd-nameline { display: flex; align-items: center; gap: 6px; min-width: 0; }
.cwd-cellname { display: flex; flex-direction: column; gap: 1px; min-width: 0; padding: 0; border: none; background: transparent; color: inherit; font-family: inherit; text-align: left; cursor: pointer; }
.cwd-nametext { flex: 0 1 auto; min-width: 0; font-size: 14px; line-height: 19px; font-weight: 500; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.cwd-codeline { display: flex; align-items: center; gap: 8px; min-width: 0; font-size: 11px; line-height: 15px; color: var(--dsw-alias-label-tertiary); }
.cwd-code { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.cwd-price { text-align: right; font-size: 14px; font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
.cwd-pct { text-align: right; font-size: 12px; font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
.cwd-up { color: var(--capital-watchlist-up); }
.cwd-down { color: var(--capital-watchlist-down); }
.cwd-flat { color: var(--dsw-alias-label-primary); }
.cwd-stale { color: var(--dsw-alias-label-secondary); }
.cwd-rowactions { display: inline-flex; align-items: center; justify-content: flex-end; gap: 2px; }
.cwd-iconbtn { flex: none; width: 26px; height: 26px; display: inline-flex; align-items: center; justify-content: center; border: none; border-radius: var(--dsw-radius-sm); background: transparent; color: var(--dsw-alias-label-secondary); cursor: pointer; }
.cwd-iconbtn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover-accent); color: var(--dsw-alias-label-primary); }
.cwd-iconbtn:disabled { opacity: .45; cursor: not-allowed; }
.cwd-detail { display: flex; flex: 1; flex-direction: column; gap: 12px; min-height: 0; padding: 16px; overflow-y: auto; }
.cwd-detailhead { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; min-width: 0; }
.cwd-detailname { display: flex; align-items: center; gap: 8px; min-width: 0; font-size: 16px; line-height: 22px; font-weight: 600; }
.cwd-detailtext { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.cwd-detailcode { margin-top: 3px; font-size: 12px; line-height: 17px; color: var(--dsw-alias-label-tertiary); }
.cwd-research { flex: 0 1 auto; min-width: 0; margin-left: auto; display: flex; align-items: center; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
.cwd-researchchip-wrap { position: relative; display: inline-flex; align-items: center; flex: none; }
.cwd-researchchip { display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 10px 0 12px; border: .5px solid var(--dsw-alias-border-l1); border-radius: 999px; background: color-mix(in srgb, var(--dsw-alias-bg-module-platform) 88%, var(--dsw-alias-bg-layer-1)); color: var(--dsw-alias-label-secondary); font-family: inherit; font-size: 12px; line-height: 17px; font-weight: 500; cursor: pointer; transition: background-color .12s ease, border-color .12s ease, color .12s ease, box-shadow .12s ease; }
.cwd-researchchip:hover, .cwd-researchchip-wrap:focus-within .cwd-researchchip, .cwd-researchchip-wrap-pinned .cwd-researchchip { background: var(--dsw-alias-interactive-bg-hover-accent); border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary) 28%, var(--dsw-alias-border-l1)); color: var(--dsw-alias-label-primary); }
.cwd-researchchip:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 1px; }
.cwd-researchchip-label { white-space: nowrap; }
.cwd-researchbadge, .cwd-researchcount { display: inline-flex; align-items: center; justify-content: center; min-width: 20px; height: 20px; padding: 0 6px; border-radius: 999px; background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 12%, transparent); color: var(--dsw-alias-state-business-primary); font-size: 11px; line-height: 1; font-weight: 600; font-variant-numeric: tabular-nums; }
/* The padding on the panel is the hover bridge: the card starts 6px below the chip without a dead strip. */
.cwd-researchpanel { position: absolute; top: 100%; right: 0; z-index: 8; padding-top: 6px; opacity: 0; visibility: hidden; pointer-events: none; transition: opacity .12s ease, visibility .12s ease; }
.cwd-researchchip-wrap:hover .cwd-researchpanel, .cwd-researchchip-wrap:focus-within .cwd-researchpanel, .cwd-researchchip-wrap-pinned .cwd-researchpanel { opacity: 1; visibility: visible; pointer-events: auto; }
.cwd-researchcard { display: flex; flex-direction: column; gap: 6px; width: 320px; max-width: calc(100vw - 48px); padding: 12px; border: .5px solid var(--dsw-alias-border-l1); border-radius: 12px; background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-layer-1)); box-shadow: var(--dsw-elevation-prominent); }
.cwd-researchcardhead { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding-bottom: 2px; }
.cwd-researchcardtitle { font-size: 12px; line-height: 17px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.cwd-researchcardcount, .cwd-researchcardtime { flex: none; font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-tertiary); font-variant-numeric: tabular-nums; }
.cwd-researchitem { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 2px 8px; padding: 7px 8px; border: none; border-radius: 8px; background: none; color: var(--dsw-alias-label-primary); font-family: inherit; text-align: left; cursor: pointer; }
.cwd-researchitem:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.cwd-researchitem:focus-visible { outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: -1px; }
.cwd-researchitem:disabled { opacity: .72; cursor: default; }
.cwd-researchitemtitle { grid-column: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; font-size: 12px; line-height: 17px; }
.cwd-researchitemstate { grid-column: 2; flex: none; font-size: 11px; line-height: 17px; white-space: nowrap; }
.cwd-researchitemdue { grid-column: 1 / -1; font-size: 11px; line-height: 15px; color: var(--dsw-alias-label-tertiary); }
.cwd-research-watching { color: var(--dsw-alias-state-business-primary); }
.cwd-research-human { color: var(--dsw-alias-state-warn-label); }
.cwd-research-triggered { color: var(--dsw-alias-state-error-primary); }
.cwd-researchmore { padding: 2px 8px; font-size: 11px; line-height: 15px; color: var(--dsw-alias-label-tertiary); }
.cwd-researchnotetext { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-primary); white-space: normal; word-break: break-word; }
.cwd-researchsession { display: inline-flex; align-items: center; gap: 4px; align-self: flex-start; margin-top: 2px; padding: 0; border: none; background: none; color: var(--dsw-alias-state-business-primary); font-family: inherit; font-size: 12px; line-height: 17px; cursor: pointer; }
.cwd-researchsession:hover { text-decoration: underline; }
.cwd-researchsession:focus-visible { border-radius: 4px; outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }
.cwd-researchtask { max-width: 220px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.cwd-bigquote { display: flex; align-items: baseline; flex-wrap: wrap; gap: 10px; }
.cwd-bigprice { font-size: 34px; line-height: 40px; font-weight: 650; font-variant-numeric: tabular-nums; }
.cwd-bigpct { font-size: 14px; line-height: 20px; font-weight: 600; font-variant-numeric: tabular-nums; }
.cwd-bigchange { font-size: 14px; line-height: 20px; font-weight: 600; font-variant-numeric: tabular-nums; }
.cwd-quoterow { display: flex; align-items: flex-end; justify-content: space-between; gap: 18px; }
.cwd-meta { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 4px 20px; padding-bottom: 4px; }
.cwd-metaitem { display: flex; align-items: baseline; gap: 6px; }
.cwd-metalabel { flex: none; font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-tertiary); }
.cwd-metavalue { font-size: 12px; line-height: 16px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.cwd-block { flex: none; padding-top: 12px; border-top: .5px solid var(--dsw-alias-border-l2); }
.cwd-logic { display: flex; flex-direction: column; gap: 6px; }
.cwd-logicstatus { font-size: 12px; font-weight: 500; color: var(--dsw-alias-label-secondary); }
.cwd-logicdrift { font-size: 11px; color: var(--dsw-alias-state-warning-primary, var(--dsw-alias-state-business-primary)); }
.cwd-logicpending { font-size: 11px; color: var(--dsw-alias-state-business-primary); }
.cwd-logiconeliner { font-size: 12.5px; line-height: 19px; color: var(--dsw-alias-label-primary); }
.cwd-logicchecks { display: flex; flex-direction: column; gap: 4px; }
.cwd-logiccheck { display: flex; flex-wrap: wrap; gap: 8px; font-size: 12px; line-height: 18px; align-items: baseline; }
.cwd-logiccheckname { font-weight: 500; }
.cwd-logicchecklast { color: var(--dsw-alias-label-tertiary); }
.cwd-logiccheckfresh { color: var(--dsw-alias-label-secondary); }
.cwd-logicempty { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); }
.cwd-logicupdates { display: flex; flex-direction: column; gap: 4px; }
.cwd-logicupdatestitle { font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-tertiary); }
.cwd-logicupdate { display: flex; flex-wrap: wrap; gap: 6px; align-items: baseline; font-size: 12px; line-height: 18px; }
.cwd-logicstancetag { border: .5px solid var(--dsw-alias-border-l1); border-radius: 999px; padding: 0 6px; font-size: 11px; color: var(--dsw-alias-label-secondary); }
.cwd-logicupdateclaim { flex: 1 1 180px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.cwd-logicupdatedate { color: var(--dsw-alias-label-tertiary); white-space: nowrap; }
.cwd-logicview { align-self: flex-start; padding: 0; }
.cwd-logicwarn { color: var(--dsw-alias-state-warning-primary, var(--dsw-alias-state-business-primary)); }
.cwd-block-chart { flex: 1 1 0; display: flex; flex-direction: column; min-height: 200px; }
.cwd-blockhead { display: flex; flex: none; align-items: baseline; gap: 12px; margin-bottom: 8px; }
.cwd-blocktitle { flex: none; font-size: 12.5px; line-height: 18px; font-weight: 600; }
.cwd-blocknote { margin-left: auto; font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-tertiary); }
.cwd-chart { flex: 1; min-height: 150px; display: grid; place-items: center; padding: 12px; border: 1px dashed var(--dsw-alias-border-l2); border-radius: 10px; background: repeating-linear-gradient(180deg, color-mix(in srgb, var(--dsw-alias-border-l2) 60%, transparent) 0 1px, transparent 1px 36px), var(--dsw-alias-bg-module-platform); text-align: center; }
.cwd-charttext { font-size: 12.5px; line-height: 18px; font-weight: 500; color: var(--dsw-alias-label-secondary); }
.cwd-charthint { margin-top: 4px; font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-tertiary); }
.cwd-chartfail { border-style: solid; background: var(--dsw-alias-bg-module-platform); }
.cwd-chartfail .cwd-charttext { color: var(--dsw-alias-label-primary); }
.cwd-fallback { display: flex; flex-direction: column; align-items: center; gap: 2px; max-width: 360px; }
.cwd-retry { display: inline-flex; align-items: center; gap: 6px; flex: none; margin-top: 12px; height: 34px; padding: 0 14px; border: .5px solid color-mix(in srgb, var(--dsw-alias-state-business-primary) 38%, transparent); border-radius: 10px; background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 12%, transparent); color: var(--dsw-alias-state-business-primary); font-family: inherit; font-size: 12.5px; line-height: 20px; font-weight: 500; cursor: pointer; }
.cwd-retry:hover { background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 22%, transparent); }
.cwd-retry:active { background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 30%, transparent); }
.cwd-retry:focus-visible { outline: 2px solid color-mix(in srgb, var(--dsw-alias-state-business-primary) 60%, transparent); outline-offset: 2px; }
.cwd-statsbox { position: relative; display: inline-flex; align-items: center; flex: none; align-self: center; }
.cwd-statsinfo { display: inline-flex; align-items: center; justify-content: center; width: 20px; height: 20px; padding: 0; border: 0; border-radius: 6px; background: none; color: var(--dsw-alias-label-tertiary); cursor: help; }
.cwd-statsinfo:hover, .cwd-statsinfo:focus-visible, .cwd-statsbox-pinned .cwd-statsinfo { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-interactive-bg-hover-accent); }
.cwd-statsinfo:focus-visible { outline: 2px solid color-mix(in srgb, var(--dsw-alias-state-business-primary) 55%, transparent); outline-offset: 1px; }
/* The padding on the panel is the hover bridge: the card starts 8px below the icon without a dead
   strip where the pointer would drop the hover. */
.cwd-statspanel { position: absolute; top: 100%; left: -10px; z-index: 8; padding-top: 8px; opacity: 0; visibility: hidden; transition: opacity .12s ease, visibility .12s ease; }
.cwd-statsbox:hover .cwd-statspanel, .cwd-statsbox:focus-within .cwd-statspanel, .cwd-statsbox-pinned .cwd-statspanel { opacity: 1; visibility: visible; }
.cwd-statscard { display: flex; flex-direction: column; gap: 7px; padding: 10px 14px; border: .5px solid var(--dsw-alias-border-l1); border-radius: 10px; background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-layer-1)); box-shadow: var(--dsw-elevation-prominent); }
.cwd-statscap { font-size: 10.5px; line-height: 14px; color: var(--dsw-alias-label-tertiary); white-space: nowrap; }
.cwd-statsgrid { display: grid; grid-template-columns: repeat(3, minmax(66px, auto)); gap: 7px 20px; }
.cwd-trendstat { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.cwd-trendstat span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.cwd-trendstat span:first-child { flex: none; font-size: 10.5px; line-height: 14px; color: var(--dsw-alias-label-tertiary); }
.cwd-trendstat span:last-child { font-size: 12px; line-height: 16px; font-weight: 500; color: var(--dsw-alias-label-primary); font-variant-numeric: tabular-nums; }
.cwd-chartbox { position: relative; flex: 1; min-height: 120px; min-width: 0; overflow: hidden; border-radius: 10px; background: var(--dsw-alias-bg-module-platform); }
/* The daily pane shares the SVG contract above (absolute child, determinate height): a flexed chart
   next to a scrolled column is exactly how the container used to grow. */
.cwd-block-kline { flex: 1 1 0; display: flex; flex-direction: column; min-height: 220px; }
.cwd-klinebox { position: relative; flex: 1; min-height: 140px; min-width: 0; overflow: hidden; border-radius: 10px; background: var(--dsw-alias-bg-module-platform); }
.cwd-malegend { display: flex; flex: 1 1 auto; flex-wrap: wrap; gap: 2px 12px; min-width: 0; font-size: 11px; line-height: 16px; font-variant-numeric: tabular-nums; }
.cwd-candle-up { fill: var(--capital-watchlist-up); stroke: var(--capital-watchlist-up); stroke-width: 1; }
.cwd-candle-down { fill: var(--capital-watchlist-down); stroke: var(--capital-watchlist-down); stroke-width: 1; }
.cwd-maline { fill: none; stroke-width: 1.1; stroke-linejoin: round; }
.cwd-ma5 { color: var(--dsw-alias-label-primary); stroke: var(--dsw-alias-label-primary); }
.cwd-ma10 { color: var(--dsw-alias-state-warn-primary); stroke: var(--dsw-alias-state-warn-primary); }
.cwd-ma20 { color: var(--dsw-alias-brand-primary); stroke: var(--dsw-alias-brand-primary); }
.cwd-ma60 { color: var(--dsw-alias-label-tertiary); stroke: var(--dsw-alias-label-tertiary); }
/* ⛔ 绝对定位不是为了叠层：SVG 一旦参与流式布局，viewBox 的宽高比会反推父盒高度，
   量测回写就把容器越撑越大（实测逐帧增长）。它必须永远影响不了自己的容器。 */
.cwd-chartsvg { position: absolute; inset: 0; display: block; width: 100%; height: 100%; touch-action: pan-y; }
.cwd-chartaxis { fill: var(--dsw-alias-label-tertiary); font-size: 10.5px; font-variant-numeric: tabular-nums; }
.cwd-chartbaselabel { fill: var(--dsw-alias-label-secondary); }
.cwd-chartgrid { stroke: color-mix(in srgb, var(--dsw-alias-border-l2) 55%, transparent); stroke-width: 1; shape-rendering: crispEdges; }
.cwd-chartsep { stroke: var(--dsw-alias-border-l2); stroke-width: 1; stroke-dasharray: 2 3; }
.cwd-chartline { fill: none; stroke-width: 1.6; stroke-linejoin: round; stroke-linecap: round; }
.cwd-chartavg { fill: none; stroke: var(--dsw-alias-state-business-primary); stroke-width: 1; stroke-dasharray: 3 3; opacity: .85; }
.cwd-chartbase { stroke: var(--dsw-alias-label-tertiary); stroke-width: 1; opacity: .7; }
.cwd-chartcross { stroke: var(--dsw-alias-label-tertiary); stroke-width: 1; stroke-dasharray: 3 3; opacity: .8; }
.cwd-chartdot { fill: currentColor; }
.cwd-vol-up { fill: var(--capital-watchlist-up); opacity: .55; }
.cwd-vol-down { fill: var(--capital-watchlist-down); opacity: .55; }
.cwd-charttip { position: absolute; top: 8px; min-width: 150px; padding: 7px 9px; border-radius: 8px; border: .5px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-layer-1)); pointer-events: none; }
.cwd-charttiptime { font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-tertiary); }
.cwd-charttipprice { font-size: 13px; line-height: 18px; font-weight: 600; font-variant-numeric: tabular-nums; }
.cwd-charttiprow { display: flex; justify-content: space-between; gap: 10px; font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; }
.cwd-empty { flex: 1; display: flex; flex-direction: column; justify-content: center; padding: 34px 18px; text-align: center; }
.cwd-emptytitle { font-size: 14px; line-height: 20px; font-weight: 600; }
.cwd-emptyhint { margin: 6px 0 0; font-size: 12.5px; line-height: 19px; color: var(--dsw-alias-label-tertiary); }
.cwd-error { flex: none; padding: 8px 14px; border-bottom: .5px solid var(--dsw-alias-border-l2); font-size: 12px; line-height: 18px; color: var(--dsw-alias-state-error-primary); }
.cwd-notice { flex: none; display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; padding: 8px 14px; border-bottom: .5px solid var(--dsw-alias-border-l2); font-size: 12px; line-height: 18px; }
.cwd-notice-error { color: var(--dsw-alias-state-error-primary); }
.cwd-notice-info { color: var(--dsw-alias-label-secondary); }
.cwd-notice-text { flex: 1 1 auto; min-width: 0; word-break: break-word; }
.cwd-notice-actions { flex: none; display: inline-flex; align-items: center; gap: 8px; }
.cwd-textbtn { padding: 0; border: none; background: none; color: var(--dsw-alias-state-business-primary); font-family: inherit; font-size: 12px; line-height: 18px; cursor: pointer; }
.cwd-textbtn:hover { text-decoration: underline; }
.cwd-textbtn:focus-visible { border-radius: 4px; outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }
.cwd-portfolio { flex: none; display: flex; align-items: center; gap: 8px; padding: 7px 14px; border-bottom: .5px solid var(--dsw-alias-border-l2); font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-secondary); font-variant-numeric: tabular-nums; }
.cwd-pinmark { flex: none; display: inline-flex; align-items: center; color: var(--dsw-alias-label-tertiary); }
.cwd-chartstatus { position: absolute; top: 8px; left: 8px; z-index: 2; display: inline-flex; align-items: center; gap: 6px; padding: 2px 8px; border-radius: 999px; background: color-mix(in srgb, var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-layer-1)) 88%, transparent); border: .5px solid var(--dsw-alias-border-l1); color: var(--dsw-alias-label-secondary); font-size: 10.5px; line-height: 15px; pointer-events: none; }
.cwd-chartstatus-stale { color: var(--dsw-alias-state-warn-label); border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 35%, transparent); }
.cwd-menulist { width: 256px; }
.cwd-menulist button { box-sizing: border-box; }
.cwd-field:focus-within { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 1px; }
.cwd-page button:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 1px; }
.cwd-skeleton { display: block; height: 12px; border-radius: 6px; background: var(--dsw-alias-bg-skeleton); }
@media (max-width: 1040px) { .cwd-body { flex: none; grid-template-columns: minmax(0, 1fr); gap: 16px; height: auto; max-height: none; } .cwd-card { height: auto; } .cwd-tablebody { flex: none; max-height: 60vh; } .cwd-chart { flex: none; height: 200px; } .cwd-chartbox { flex: none; height: 260px; } .cwd-klinebox { flex: none; height: 260px; } .cwd-block-chart, .cwd-block-kline { flex: none; } }
@media (max-width: 720px) { .cwd-inner { padding: 20px 16px 32px; } .cwd-thead, .cwd-row { grid-template-columns: minmax(0, 1.5fr) 78px 72px 36px; gap: 8px; } .cwd-thead { padding: 8px 10px; } .cwd-row { padding: 9px 10px; } }
/* --- 持仓与添加：行内标记、菜单行、官方 Modal 内的搜索面板。 --- */
.cwd-tag { flex: none; display: inline-block; padding: 2px 7px; border-radius: 6px; font-size: 11px; line-height: 14px; font-weight: 500; }
/* Badge uses a solid tertiary background; state color as text uses the label tier. */
.cwd-tag-cn { color: var(--dsw-alias-state-error-primary); background: var(--dsw-alias-state-error-tertiary, color-mix(in srgb, var(--dsw-alias-state-error-primary) 12%, transparent)); }
.cwd-tag-hk { color: var(--dsw-alias-state-warn-label); background: var(--dsw-alias-state-warn-tertiary); }
.cwd-tag-us { color: var(--dsw-alias-state-success-primary); background: var(--dsw-alias-state-success-tertiary); }
/* Held names tint red; the tag after the type badge repeats the claim without color. */
.cwd-nametext-held { color: var(--capital-watchlist-up); }
.cwd-holdingtag { flex: none; padding: 1px 5px; border-radius: 5px; background: color-mix(in srgb, var(--capital-watchlist-up) 12%, transparent); color: var(--capital-watchlist-up); font-size: 10.5px; line-height: 15px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.cwd-emptyadd { margin-top: 10px; }
/* Menu rows are portaled to body, so these selectors must stand on their own. */
.cwd-checkrow { display: flex; align-items: center; gap: 8px; padding: 8px 10px; }
.cwd-checkrow-icon { flex: none; display: inline-flex; color: var(--dsw-alias-label-tertiary); }
.cwd-checkrow-label { flex: 1; min-width: 0; font-size: 13px; line-height: 18px; color: var(--dsw-alias-label-primary); overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.cwd-stepper { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; padding: 2px 10px 8px; }
.cwd-stepper-label { flex: none; font-size: 12px; line-height: 16px; color: var(--dsw-alias-label-tertiary); }
.cwd-stepper-line { display: inline-flex; align-items: center; gap: 4px; }
.cwd-stepper-edit { display: flex; align-items: center; gap: 6px; flex: 1 0 100%; }
.cwd-stepper-input { flex: 1 1 auto; min-width: 0; height: 24px; padding: 0 6px; border: .5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-sm); background: transparent; color: var(--dsw-alias-label-primary); font-family: inherit; font-size: 12px; line-height: 18px; font-variant-numeric: tabular-nums; }
.cwd-stepper-input::placeholder { color: var(--dsw-alias-label-tertiary); }
.cwd-stepper-input:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 1px; }
.cwd-stepper-error { flex: 1 0 100%; font-size: 11px; line-height: 15px; color: var(--dsw-alias-state-error-primary); }
.cwd-stepper-btn { width: 24px; height: 24px; display: inline-flex; align-items: center; justify-content: center; padding: 0; border: .5px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-sm); background: transparent; color: var(--dsw-alias-label-primary); font-family: inherit; font-size: 14px; line-height: 1; cursor: pointer; }
.cwd-stepper-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover-accent); }
.cwd-stepper-btn:disabled { opacity: .45; cursor: not-allowed; }
.cwd-stepper-readout { min-width: 46px; text-align: center; font-size: 13px; line-height: 18px; font-variant-numeric: tabular-nums; color: var(--dsw-alias-label-primary); }
.cwd-stepper-placeholder { color: var(--dsw-alias-label-tertiary); }
.cwd-stepper-btn:focus-visible, .cwd-checkrow button:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 1px; }
/* Official Modal defaults to 380px; the div prefix outranks the hashed .dialog class. Fixed height keeps the
   search surface from resizing as candidates stream in: the list scrolls, the dialog never grows. */
div.cwd-addmodal { width: min(440px, 92vw); height: min(480px, calc(100dvh - 48px)); max-height: 100%; }
.cwd-addmodal-content { flex: 1 1 auto; min-height: 0; overflow: hidden; }
.cwd-addmodal-content > div:last-child { flex: 1 1 auto; min-height: 0; }
.cwd-add { display: flex; flex-direction: column; gap: 10px; flex: 1 1 auto; min-height: 0; }
.cwd-addfield { flex: none; }
.cwd-addclear { flex: none; width: 20px; height: 20px; display: inline-flex; align-items: center; justify-content: center; padding: 0; border: none; border-radius: 50%; background: transparent; color: var(--dsw-alias-label-tertiary); font-family: inherit; font-size: 14px; line-height: 1; cursor: pointer; }
.cwd-addclear:hover { color: var(--dsw-alias-label-primary); }
.cwd-addfilters { display: flex; align-items: center; gap: 6px; flex: none; flex-wrap: wrap; }
.cwd-addfilter { display: inline-flex; align-items: center; height: 26px; padding: 0 10px; border: none; border-radius: 8px; background: transparent; color: var(--dsw-alias-label-secondary); font-family: inherit; font-size: 12px; line-height: 18px; cursor: pointer; }
.cwd-addfilter:hover:not([aria-pressed="true"]) { background: var(--dsw-alias-interactive-bg-hover); }
.cwd-addfilter[aria-pressed="true"] { background: var(--dsw-alias-bg-module-platform); color: var(--dsw-alias-label-primary); }
.cwd-addfilter-count { margin-left: 4px; color: var(--dsw-alias-label-tertiary); font-variant-numeric: tabular-nums; }
.cwd-addlist { display: flex; flex: 1 1 auto; flex-direction: column; min-height: 0; overflow-y: auto; }
.cwd-addempty { flex: 1; display: flex; align-items: center; justify-content: center; padding: 18px 10px; font-size: 12.5px; line-height: 18px; color: var(--dsw-alias-label-tertiary); text-align: center; }
.cwd-addoption { display: flex; align-items: center; gap: 10px; width: 100%; padding: 8px 10px; border: none; border-radius: var(--dsw-radius-sm); background: transparent; color: inherit; font-family: inherit; text-align: left; cursor: pointer; box-sizing: border-box; }
.cwd-addoption:hover:not([aria-disabled="true"]) { background: var(--dsw-alias-interactive-bg-hover); }
.cwd-addoption-active { background: var(--dsw-alias-interactive-bg-hover); }
.cwd-addoption[aria-disabled="true"] { opacity: .45; cursor: not-allowed; }
.cwd-addoption-main { display: flex; flex-direction: column; gap: 1px; flex: 1; min-width: 0; }
.cwd-addoption-text { font-size: 13px; line-height: 18px; font-weight: 500; color: var(--dsw-alias-label-primary); overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.cwd-addoption-line { display: flex; align-items: center; gap: 8px; min-width: 0; }
.cwd-addoption-code { font-size: 11px; line-height: 15px; color: var(--dsw-alias-label-tertiary); font-variant-numeric: tabular-nums; }
.cwd-addbtn { flex: none; padding: 3px 9px; border: 1px solid color-mix(in srgb, var(--dsw-alias-state-business-primary) 25%, transparent); border-radius: 999px; background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 12%, transparent); color: var(--dsw-alias-state-business-primary); font-size: 12px; line-height: 15px; font-weight: 500; }
.cwd-addbtn[data-state="added"] { border-color: var(--dsw-alias-border-l1); background: transparent; color: var(--dsw-alias-label-tertiary); font-weight: 400; }
.cwd-addhint { flex: none; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); }
.cwd-addend { padding-top: 2px; }
.cwd-adderror { flex: none; font-size: 12px; line-height: 18px; color: var(--dsw-alias-state-error-primary); }
.cwd-addoption:focus-visible, .cwd-addclear:focus-visible, .cwd-addfilter:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 1px; }
`

function installStyles() {
  const doc = globalThis.document
  if (!doc || typeof doc.createElement !== 'function') return undefined
  if (doc.querySelector(`style[data-${STYLE_TAG}]`)) return undefined
  const node = doc.createElement('style')
  node.setAttribute(`data-${STYLE_TAG}`, '')
  node.textContent = CSS
  const host = doc.head ?? doc.body
  if (host === undefined || typeof host.appendChild !== 'function') return undefined
  host.appendChild(node)
  return () => node.remove()
}

/**
 * Success is `ok: true` in the body, not the HTTP status: 401 / 403 must surface
 * as unauthorized instead of an empty list or a service error.
 */
async function call(path, { query, body, signal } = {}) {
  const url = query !== undefined ? `${ROUTE}${path}?${query}` : `${ROUTE}${path}`
  const init = body === undefined
    ? { method: 'GET', cache: 'no-store', credentials: 'same-origin', signal }
    : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), credentials: 'same-origin', signal }
  const response = await fetch(url, init)
  const text = await response.text()
  let payload = {}
  try {
    payload = text.length > 0 ? JSON.parse(text) : {}
  } catch {
    payload = {}
  }
  if (response.ok === true && payload.ok === true) return payload
  const code = typeof payload.code === 'string' && payload.code.length > 0
    ? payload.code
    : (response.status === 401 || response.status === 403) ? 'unauthorized' : 'fuyao_unavailable'
  const error = new Error(code)
  error.code = code
  // The host's sentence already names what failed (timeout / garbled payload / upstream down);
  // the pane prints it under the title instead of guessing from the code.
  error.detail = typeof payload.message === 'string' && payload.message.length > 0 ? payload.message : null
  error.candidates = payload.candidates
  error.limit = payload.limit
  throw error
}
/**
 * Desk model: one instance per plugin apply, owned by the sidebar page.
 * The store keeps list/search/holding state; UI-only state (selection, charts,
 * menus) stays in the component.
 */
const blank = () => ({
  loading: false,
  refreshing: false,
  searching: false,
  items: [],
  candidates: [],
  truncated: false,
  /** Filter lives here so a modal reopen resets it; changing the query keeps it. */
  marketFilter: 'all',
  query: '',
  refreshed_at: null,
  error: null,
  /** Separate from `addError`: the two clear at different times. */
  searchError: null,
  searchPartial: null,
  addError: null,
  /** A 503 must not render as an empty list. */
  loadError: null,
  /** Most recent failed write action (remove / pin / holding / restore), shown until dismissed or superseded. */
  actionError: null,
  /** Last successful remove kept for one-click undo while the host still holds its tombstone. */
  undoRemoval: null,
  failures: {},
  /** Composition must be visible to render; `isComposing` is the reset path (some IMEs drop `compositionend`). */
  composing: false,
  pendingSearch: false,
})

class WatchlistModel {
  constructor() {
    this.store = createSnapshotStore(blank())
    this.searchController = null
    this.timer = null
    this.pending = null
    this.lastQuery = null
    /**
     * Out-of-order `/holding` replies: keep only the latest `seq` and roll back one
     * row to its last host-confirmed baseline, never the whole array.
     */
    this.holdingOps = new Map()
  }

  get state() {
    return this.store
  }

  get snapshot() {
    return this.store.getSnapshot()
  }

  patch(changes) {
    this.store.update((draft) => Object.assign(draft, changes))
  }

  dispose() {
    if (this.timer !== null) clearTimeout(this.timer)
    if (this.searchController !== null) this.searchController.abort()
  }

  /** Desk mount: read the list, then quote it once. No polling. */
  start() {
    this.patch({ loading: true })
    return this.load().then(() => this.refresh(), () => this.patch({ loading: false }))
  }

  async load() {
    try {
      const payload = await call('/list')
      this.holdingOps.clear()
      this.patch({ items: cleanRows(payload.items) ?? [], seeded_at: payload.seeded_at, loading: false, loadError: null })
    } catch (error) {
      this.patch({
        loading: false,
        loadError: {
          code: error.code ?? 'fuyao_unavailable',
          message: typeof error.detail === 'string' && error.detail.length > 0 ? error.detail : null,
        },
      })
      // `start()` uses the rejection to skip the refresh when the list never loaded.
      throw error
    }
  }

  /** Retry after a failed first list read: reload, then quote once (same sequence as start). */
  async retryLoad() {
    this.patch({ loading: true, loadError: null })
    try {
      await this.load()
      await this.refresh()
    } catch {
      // load() already recorded loadError; refreshing is intentionally skipped.
    }
  }

  /** Single gate shared by page open and manual refresh. */
  refresh() {
    if (this.pending !== null) return this.pending
    this.patch({ refreshing: true })
    const running = call('/refresh', { body: {} })
      .then((payload) => {
        const failures = {}
        for (const item of payload.failures ?? []) failures[item.thscode] = item.code
        const landed = cleanRows(payload.items)
        const items = landed ?? this.snapshot.items
        // A landed list invalidates in-flight holding replies; no items leaves the screen alone.
        if (landed !== null) this.holdingOps.clear()
        const scope = typeof payload.error?.scope === 'string' ? payload.error.scope : null
        this.patch({
          items,
          // `null` = nothing landed; the footer keeps the last real success time.
          refreshed_at: payload.refreshed_at ?? this.snapshot.refreshed_at,
          failures,
          // "Other symbols still show a snapshot" only when some row is actually unaffected.
          error: payload.error
            ? {
              code: payload.error.code,
              message: typeof payload.error.message === 'string' && payload.error.message.length > 0 ? payload.error.message : null,
              scope,
              partial: scope !== 'all' && items.length > 0 && items.some((row) => failures[row.thscode] === undefined),
            }
            : null,
        })
      })
      .catch((error) => {
        // Same rule: only claim a previous snapshot if old values are still on screen.
        this.patch({
          error: {
            code: error.code ?? 'fuyao_unavailable',
            message: typeof error.detail === 'string' && error.detail.length > 0 ? error.detail : null,
            scope: null,
            partial: this.snapshot.items.some((row) => row.quote !== null),
          },
        })
      })
      .finally(() => {
        this.patch({ refreshing: false })
        this.pending = null
      })
    this.pending = running
    return running
  }

  /** Closing the add modal drops the search: stale candidates must not come back. */
  resetSearch() {
    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
    }
    if (this.searchController !== null) this.searchController.abort()
    this.lastQuery = null
    this.patch({
      query: '',
      candidates: [],
      truncated: false,
      searching: false,
      pendingSearch: false,
      composing: false,
      marketFilter: 'all',
      searchError: null,
      searchPartial: null,
      addError: null,
    })
  }

  /**
   * Typing is not querying: `/search` hits upstream uncached, so three gates apply —
   * trailing debounce, no send during IME composition, and no resend of the same
   * term. Only one request is in flight.
   */
  onQueryChange(query, isComposing) {
    const trimmed = query.trim()
    const composing = isComposing === undefined ? this.snapshot.composing === true : isComposing === true
    // Typing clears the failed search, never `addError` (list_full is unrelated to the query).
    this.patch({ query, searchError: null, composing })
    if (this.timer !== null) clearTimeout(this.timer)
    if (trimmed.length === 0) {
      if (this.searchController !== null) this.searchController.abort()
      this.lastQuery = null
      this.patch({ candidates: [], truncated: false, searching: false, pendingSearch: false })
      return
    }
    // Old results are not candidates for the new term; a landed same-term reply is reused.
    if (trimmed === this.lastQuery && this.snapshot.pendingSearch === false) return
    this.patch({ candidates: [], truncated: false, pendingSearch: !composing })
    if (composing === true) return
    this.timer = setTimeout(() => this.search(trimmed), SEARCH_DEBOUNCE_MS)
  }

  beginComposition() {
    if (this.timer !== null) clearTimeout(this.timer)
    this.patch({ composing: true })
  }

  endComposition(query) {
    this.onQueryChange(query, false)
  }

  /** Display-only filter; unknown ids are ignored so a typo cannot blank the list. */
  setMarketFilter(filter) {
    if (!MARKET_FILTERS.some((entry) => entry.id === filter)) return
    this.patch({ marketFilter: filter })
  }

  /** Overwrite one row with the host's copy; the server owns `marked_at`; scrub the name again. */
  replaceRow(row) {
    const [clean] = cleanRows([row])
    if (clean === undefined || typeof clean?.thscode !== 'string') return
    this.patch({ items: this.snapshot.items.map((entry) => (entry.thscode === clean.thscode ? clean : entry)) })
  }

  async search(query) {
    this.lastQuery = query
    if (this.searchController !== null) this.searchController.abort()
    const controller = new AbortController()
    this.searchController = controller
    this.patch({ searching: true, searchError: null, searchPartial: null })
    // Drop results for a term the user already changed; let the new debounce run.
    const stillCurrent = () => this.snapshot.query.trim() === query
    try {
      const payload = await call('/search', { query: `q=${encodeURIComponent(query)}`, signal: controller.signal })
      if (!stillCurrent()) {
        this.patch({ searching: false })
        return
      }
      this.patch({ candidates: cleanRows(payload.items) ?? [], truncated: payload.truncated === true, searching: false, pendingSearch: false, searchPartial: Array.isArray(payload.partial) && payload.partial.length > 0 ? payload.partial : null })
    } catch (error) {
      if (error.name === 'AbortError') return
      // A failure is not "this term was checked": retyping it must search again.
      if (this.lastQuery === query) this.lastQuery = null
      if (!stillCurrent()) return
      // Search errors replace the no-hit hint; the same screen must not say both.
      this.patch({ candidates: [], truncated: false, searching: false, pendingSearch: false, searchError: { code: error.code ?? 'fuyao_unavailable' }, searchPartial: null })
    }
  }

  /** Resolves true only when the host stored the symbol (the row is then in `items`). */
  async add(candidate) {
    try {
      await call('/add', { body: { thscode: candidate.thscode } })
    } catch (error) {
      // Ambiguity / cap are add failures: stay in the search area, not the refresh notice.
      this.patch({ addError: { code: error.code ?? 'fuyao_unavailable', candidates: error.candidates, limit: error.limit } })
      if (error.candidates !== undefined) this.patch({ candidates: error.candidates, truncated: false })
      return false
    }
    // After success, later failures must not be reported as add failures (the symbol is
    // already stored). Keep the list open for consecutive adds; the row is marked added
    // and disabled, and `lastQuery` stays so the same term is not resent.
    this.patch({
      addError: null,
      candidates: this.snapshot.candidates.map((row) => (row.thscode === candidate.thscode ? { ...row, in_list: true } : row)),
    })
    await this.load().catch(() => {})
    // Adding is a full action: reload and refresh so the new row has a quote immediately.
    await this.refresh()
    // The refresh can be folded into an in-flight batch that never asked this row. If it has
    // no quote and no recorded failure, ask once more — still only inside this user action.
    const landed = this.snapshot.items.find((item) => item.thscode === candidate.thscode)
    if (landed !== undefined && landed.quote === null && this.snapshot.failures[candidate.thscode] === undefined) {
      await this.refresh()
    }
    return landed !== undefined
  }

  async remove(thscode) {
    const before = this.snapshot.items
    const index = before.findIndex((row) => row.thscode === thscode)
    if (index < 0) return false
    const target = before[index]
    this.patch({ items: before.filter((row) => row.thscode !== thscode), actionError: null })
    // A late `/holding` reply for a removed row has nowhere to land.
    this.holdingOps.delete(thscode)
    try {
      const payload = await call('/remove', { body: { thscode } })
      if (payload.removed === false) throw Object.assign(new Error('not_found'), { code: 'not_found', detail: null })
      // A successful removal frees a slot, so a stale `list_full` no longer applies.
      this.patch({ addError: this.snapshot.addError?.code === 'list_full' ? null : this.snapshot.addError, undoRemoval: { item: target, index } })
      return true
    } catch (error) {
      // Restore only the removed row if it is still absent; other rows keep their newer state.
      const current = this.snapshot.items
      if (!current.some((row) => row.thscode === thscode)) {
        const restored = [...current]
        restored.splice(Math.min(index, restored.length), 0, target)
        this.patch({ items: restored })
      }
      this.patch({ actionError: { action: 'remove', thscode, code: error.code ?? 'fuyao_unavailable', message: error.detail ?? null } })
      return false
    }
  }

  /** Put the last removed row back through the host's in-memory tombstone. */
  async undoRemoved() {
    const undo = this.snapshot.undoRemoval
    if (undo === null || undo === undefined) return false
    try {
      const payload = await call('/restore', { body: { thscode: undo.item.thscode } })
      const items = Array.isArray(payload.items) ? cleanRows(payload.items) : [...this.snapshot.items, undo.item]
      this.patch({ items, undoRemoval: null, actionError: null })
      return true
    } catch (error) {
      this.patch({ actionError: { action: 'restore', thscode: undo.item.thscode, code: error.code ?? 'fuyao_unavailable', message: error.detail ?? null } })
      return false
    }
  }

  dismissActionError() {
    this.patch({ actionError: null })
  }

  dismissUndo() {
    this.patch({ undoRemoval: null })
  }

  /**
   * Pin / unpin optimistically, then let the host write `pinned_at`; failure restores
   * only the order and pin flag, never row contents changed by other actions meanwhile.
   */
  async pin(thscode, pinned = true) {
    const before = this.snapshot.items
    const target = before.find((row) => row.thscode === thscode)
    if (target === undefined) return false
    const nextPinned = pinned !== false
    const optimistic = nextPinned
      ? [{ ...target, pinned_at: Date.now() }, ...before.filter((row) => row.thscode !== thscode)]
      : before.map((row) => {
        if (row.thscode !== thscode) return row
        const next = { ...row }
        delete next.pinned_at
        return next
      })
    this.patch({ items: optimistic, actionError: null })
    try {
      const payload = await call('/pin', { body: { thscode, pinned: nextPinned } })
      if (Array.isArray(payload.items)) this.patch({ items: cleanRows(payload.items) })
      return true
    } catch (error) {
      // Restore order and the previous pin flag only; other rows may have landed changes.
      const current = this.snapshot.items
      const latestTarget = current.find((entry) => entry.thscode === thscode)
      const restoredTarget = latestTarget === undefined ? undefined : { ...latestTarget }
      if (restoredTarget !== undefined) {
        if (target.pinned_at === undefined) delete restoredTarget.pinned_at
        else restoredTarget.pinned_at = target.pinned_at
      }
      const ordered = before.map((row) => {
        if (row.thscode === thscode) return restoredTarget
        return current.find((entry) => entry.thscode === row.thscode)
      }).filter(Boolean)
      const known = new Set(ordered.map((row) => row.thscode))
      this.patch({
        items: [...ordered, ...current.filter((row) => !known.has(row.thscode))],
        actionError: { action: nextPinned ? 'pin' : 'unpin', thscode, code: error.code ?? 'fuyao_unavailable', message: error.detail ?? null },
      })
      return false
    }
  }

  /**
   * Only write path for holding: optimistic row → exactly one `/holding` → replace
   * with the host row, or roll that single row back. Row menus never move.
   */
  async writeHolding(thscode, body, nextRow) {
    const target = this.snapshot.items.find((row) => row.thscode === thscode)
    if (target === undefined) return false
    const op = this.holdingOps.get(thscode) ?? { seq: 0, baseline: target }
    this.holdingOps.set(thscode, op)
    const seq = ++op.seq
    this.patch({ items: this.snapshot.items.map((row) => (row.thscode === thscode ? nextRow(row) : row)) })
    const stale = () => this.holdingOps.get(thscode) !== op || op.seq !== seq
    try {
      const payload = await call('/holding', { body })
      if (stale()) return false
      this.replaceRow(payload.item)
      op.baseline = payload.item ?? nextRow(target)
      this.holdingOps.delete(thscode)
      if (this.snapshot.actionError?.action === 'holding' && this.snapshot.actionError.thscode === thscode) this.patch({ actionError: null })
      return true
    } catch (error) {
      if (stale()) return false
      this.replaceRow(op.baseline)
      this.holdingOps.delete(thscode)
      this.patch({ actionError: { action: 'holding', thscode, code: error.code ?? 'fuyao_unavailable', message: error.detail ?? null } })
      return false
    }
  }

  /** `null` means held without a weight; 0 is a distinct real value. */
  markHolding(thscode, weightPct) {
    return this.writeHolding(thscode, { thscode, weight_pct: weightPct },
      (row) => ({ ...row, holding: { weight_pct: weightPct, marked_at: Date.now() } }))
  }

  clearHolding(thscode) {
    return this.writeHolding(thscode, { thscode, clear: true }, (row) => {
      const next = { ...row }
      delete next.holding
      return next
    })
  }

  /** Direct input write: blank = held without weight; decimals are preserved, host checks ceiling. */
  setHoldingWeight(thscode, raw) {
    const text = raw === null || raw === undefined ? '' : String(raw).trim()
    const rows = this.snapshot.items
    const current = rows.find((entry) => entry.thscode === thscode)?.holding?.weight_pct
    if (text === '') return current === null ? Promise.resolve(true) : this.markHolding(thscode, null)
    const value = Number(text)
    if (!Number.isFinite(value) || value < 0 || value > 100) {
      this.patch({ actionError: { action: 'holding', thscode, code: 'invalid_weight', message: null } })
      return Promise.resolve(false)
    }
    if (current === value) return Promise.resolve(true)
    const ceiling = weightCeiling(rows, thscode)
    if (value > ceiling) {
      this.patch({ actionError: { action: 'holding', thscode, code: 'holding_ceiling', max: ceiling, message: null } })
      return Promise.resolve(false)
    }
    return this.markHolding(thscode, value)
  }

  /**
   * No snapping: 37.5 ± 10 stays 47.5 / 27.5, never rounded. The ceiling is the
   * same single-row / remaining-total rule the host enforces.
   */
  stepHolding(thscode, delta) {
    const rows = this.snapshot.items
    const current = rows.find((entry) => entry.thscode === thscode)?.holding?.weight_pct
    if (typeof current !== 'number' && delta < 0) return
    const next = Math.min(weightCeiling(rows, thscode), Math.max(0, (typeof current === 'number' ? current : 0) + delta))
    if (next === current) return
    return this.markHolding(thscode, next)
  }
}

function formatTime(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return ''
  const date = new Date(value)
  const pad = (input) => String(input).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** Quote timestamp beats the local fetch clock: raw exchange wall time first, then upstream epoch. */
function deskQuoteTimeText(item, t) {
  const quote = item?.quote
  if (quote === null || quote === undefined) return ''
  if (typeof quote.source_time === 'string') {
    const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/u.exec(quote.source_time)
    if (match !== null) {
      const zone = item.asset_type === 'hk-stock' || item.asset_type === 'hk-index'
        ? ` ${t('desk.trendZoneHk')}`
        : item.asset_type === 'us-stock' || item.asset_type === 'us-index' ? ` ${t('desk.trendZoneUs')}` : ''
      return `${match[2]}-${match[3]} ${match[4]}:${match[5]}${zone}`
    }
  }
  // Real Fuyao timestamps are epoch ms; tiny fixture values fall back instead of showing 1970.
  if (typeof quote.source_ts === 'number' && Number.isFinite(quote.source_ts) && quote.source_ts > 946684800000) {
    const text = formatTime(quote.source_ts)
    if (text !== '') return text
  }
  return formatTime(quote.captured_at)
}

function TypeTag({ assetType, t }) {
  return h('span', { className: `cwd-tag ${TYPE_TONES[assetType] ?? 'cwd-tag-cn'}` }, typeLabel(assetType, t))
}

/** `list_full` uses the host's `limit`; never print the `{max}` placeholder. */
function addErrorText(t, addError) {
  if (addError.code !== 'list_full') return t(`error.${addError.code}`)
  const limit = addError.limit
  if (typeof limit !== 'number' || !Number.isFinite(limit)) return t('error.list_full_noMax')
  return t('error.list_full').replace('{max}', String(limit))
}

function actionErrorText(t, error) {
  if (error === null || error === undefined) return ''
  if (typeof error.message === 'string' && error.message.length > 0) return error.message
  if (error.code === 'holding_ceiling') return t('holdingInputCeiling').replace('{max}', String(error.max ?? ''))
  if (error.code === 'invalid_weight') return t('holdingInputInvalid')
  return t(`error.${error.code}`)
}

/**
 * User-reported weight, printed as entered; no market value exists to justify
 * reformatting. Red is not the only channel: the row tag and tooltip repeat it.
 */
function holdingLabel(holding, t) {
  const weight = holding?.weight_pct
  if (weight === null || weight === undefined) return t('holdingName')
  return `${t('holdingName')} ${weight}%`
}

function nameTitle(item, t) {
  const base = `${item.name} ${item.ticker}`
  return item.holding === null || item.holding === undefined ? base : `${base} · ${holdingLabel(item.holding, t)}`
}
/* ---------------------------------------------------------------------------
 * 行情工作台：左侧栏「自选股」入口 + main 面板。
 * 报价仍只走 /capital-watchlist（同一 host 路由、同一套失败码）；分组只落本机。
 * 分时与成交量目前没有数据源，画占位并写明原因，不补造走势。
 * ------------------------------------------------------------------------ */
const DESK_PANEL_ID = `${ENTRY_NAME}:desk`
/** Monotonic request id for the desk's series: a late answer must not overwrite a newer selection. */
let deskTrendSequence = 0
let deskKlineSequence = 0
let deskRelatedSequence = 0
let deskLogicSequence = 0

/** IPS symbol projection lives on `/capital-ips`, not this package's route prefix. */
async function callIpsSymbol(thscode) {
  const response = await fetch(`/capital-ips/symbol?thscode=${encodeURIComponent(thscode)}`, {
    method: 'GET', cache: 'no-store', credentials: 'same-origin',
  })
  const text = await response.text()
  let payload = {}
  try { payload = text.length > 0 ? JSON.parse(text) : {} } catch { payload = {} }
  if (response.ok === true && payload.ok === true && Object.prototype.hasOwnProperty.call(payload, 'card')) return payload
  throw Object.assign(new Error('logic_unavailable'), { code: 'logic_unavailable' })
}

/** Missing change is missing (holiday / halted), never 0.00%. */
const deskPctOf = (quote) => (quote !== null && quote !== undefined && typeof quote.change_pct === 'number' && Number.isFinite(quote.change_pct) ? quote.change_pct : null)
const deskToneOf = (value) => (value === null ? 'cwd-flat' : value > 0 ? 'cwd-up' : value < 0 ? 'cwd-down' : 'cwd-flat')
const deskPctText = (value) => (value === null ? '—' : `${value > 0 ? '+' : ''}${value.toFixed(2)}%`)
/**
 * Signed change in price/points. Exact when the intraday payload answers (it carries yesterday's
 * close); otherwise the list quote only has price + a rounded percentage, so reconstruct the delta
 * algebraically. Null stays missing, never a fake 0.
 */
function deskChangeOf(trendData, owns, quote) {
  if (owns === true && trendData !== null && typeof trendData.prev_close === 'number' && trendData.prev_close > 0 && typeof trendData.last === 'number') {
    return trendData.last - trendData.prev_close
  }
  if (quote !== null && quote !== undefined && typeof quote.price === 'number' && Number.isFinite(quote.price)
    && typeof quote.change_pct === 'number' && Number.isFinite(quote.change_pct) && quote.change_pct !== -100) {
    return quote.price * quote.change_pct / (100 + quote.change_pct)
  }
  return null
}
/** Session amplitude = (high − low) ÷ previous close; null until the session has a range. */
function deskAmplitudeOf(data) {
  if (data === null || typeof data.prev_close !== 'number' || data.prev_close <= 0
    || typeof data.high !== 'number' || typeof data.low !== 'number') return null
  return ((data.high - data.low) / data.prev_close) * 100
}
const deskAmplitudeText = (value) => (typeof value === 'number' && Number.isFinite(value) ? `${value.toFixed(2)}%` : '—')
/** Indices are unitless, so a missing code prints as a dash instead of a guessed currency. */
const deskCurrencyText = (value) => (typeof value === 'string' && value.length > 0 ? value : '—')
function deskChangeText(value, precision = { min: 2, max: 2 }) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
  const digits = precision.max
  // `-0.0001` must read 0.00, not -0.00.
  const rounded = Number(value.toFixed(digits))
  return rounded > 0 ? `+${rounded.toFixed(digits)}` : rounded.toFixed(digits)
}
/**
 * One open TODO's tracking state as a short label + tone. `track` has no live watch, so it is
 * the passive default; `needs_human` and `triggered` outrank it in the summary.
 */
const RESEARCH_STATE = {
  watching: ['desk.stateWatching', 'cwd-research-watching'],
  needs_human: ['desk.stateNeedsHuman', 'cwd-research-human'],
  triggered: ['desk.stateTriggered', 'cwd-research-triggered'],
}
function researchStateOf(todo, t) {
  const entry = RESEARCH_STATE[todo?.status] ?? ['desk.stateTrack', '']
  return { label: t(entry[0]), tone: entry[1] }
}
/** Due label first ("今天" / "尽快"); a bare date keeps month-day only. */
function researchDueOf(todo) {
  if (typeof todo?.dueLabel === 'string' && todo.dueLabel.length > 0) return todo.dueLabel
  if (typeof todo?.dueAt === 'string' && todo.dueAt.length >= 10) return todo.dueAt.slice(5)
  return null
}
function deskTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || ''
  } catch {
    return ''
  }
}
/** Comma grouping is the market convention here, so it does not follow the UI locale. */
const DEFAULT_PRICE_PRECISION = { min: 2, max: 2 }
const ASSET_PRICE_PRECISION = {
  // Exchange-traded funds quote three decimals on the A-share market (510300 at 4.042).
  'fund-etf': { min: 3, max: 3 },
  'hk-stock': { min: 2, max: 3 },
  'us-stock': { min: 2, max: 4 },
}
const pricePrecisionOf = (assetType) => ASSET_PRICE_PRECISION[assetType] ?? DEFAULT_PRICE_PRECISION
const priceFormatCache = new Map()
function deskNumberText(value, precision = DEFAULT_PRICE_PRECISION) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
  const key = `${precision.min}-${precision.max}`
  let formatter = priceFormatCache.get(key)
  if (formatter === undefined) {
    formatter = new Intl.NumberFormat('en-US', { minimumFractionDigits: precision.min, maximumFractionDigits: precision.max })
    priceFormatCache.set(key, formatter)
  }
  return formatter.format(value)
}
const deskPriceText = (quote, precision = DEFAULT_PRICE_PRECISION) => (
  quote !== null && quote !== undefined && typeof quote.price === 'number' && Number.isFinite(quote.price)
    ? deskNumberText(quote.price, precision)
    : '—'
)

/** 万 / 亿 scaling for totals; the suffix stays Chinese in both locales, like the market comma. */
function deskScaledText(value, digits = 2) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
  const size = Math.abs(value)
  if (size >= 1e8) return `${(value / 1e8).toFixed(digits)}亿`
  if (size >= 1e4) return `${(value / 1e4).toFixed(digits)}万`
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: digits }).format(value)
}

const deskMinutesOf = (time) => (typeof time === 'string' && time.length >= 5 ? Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5)) : 0)

function deskVolumeText(value, unit, t) {
  const text = deskScaledText(value)
  if (text === '—') return text
  if (unit === 'lot') return `${text}${t('desk.lot')}`
  if (unit === 'share') return `${text}${t('desk.share')}`
  return text
}

/** Scaled turnover only; the popover's own 币种 row states the unit, so the number never carries a duplicate suffix. */
function deskAmountText(value) {
  return deskScaledText(value)
}

/**
 * The x axis is the trading clock, not the point count: a 09:32 print must stay near the left edge
 * instead of stretching over the whole pane (that is what turns four points into four fat bars).
 * The lunch break takes no width, so a slot is one trading minute and `total` is the day's length.
 */
const TREND_SESSIONS = {
  'a-share': [[570, 690], [780, 900]],
  hk: [[570, 720], [780, 960]],
  us: [[570, 960]],
}

const deskClockText = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`

function deskSessionOf(market) {
  const spans = []
  let total = 0
  for (const [open, close] of TREND_SESSIONS[market] ?? TREND_SESSIONS.us) {
    spans.push([open, close, total])
    total += close - open
  }
  return { spans, total }
}

/** Minute of day → compressed slot; a print outside the session (the HK closing auction) lands on the edge. */
function deskSlotOf(session, minutes) {
  for (const [open, close, base] of session.spans) {
    if (minutes <= open) return base
    if (minutes < close) return base + minutes - open
  }
  return session.total
}

/** Half-hour grid; a tick landing on the previous tick's slot (11:30 and 13:00 share one) is dropped. */
function deskTicksOf(session) {
  const ticks = []
  for (const [open, close, base] of session.spans) {
    for (let minutes = open; minutes <= close; minutes += 30) {
      const slot = base + minutes - open
      if (ticks.length === 0 || ticks[ticks.length - 1].slot !== slot) ticks.push({ time: deskClockText(minutes), slot })
    }
  }
  return ticks
}

/**
 * Same-session trend drawn in plain SVG: price line + area, previous-close baseline, VWAP line,
 * volume histogram and a pointer crosshair. Geometry is computed in pixels (the box is measured),
 * so labels and dashes stay crisp at any width; nothing here fetches or invents a point.
 */
function IntradayChart({ data, t, precision = DEFAULT_PRICE_PRECISION, statusText = '', stale = false }) {
  const [box, setBox] = useState({ width: 720, height: 300 })
  const [cursor, setCursor] = useState(null)
  const host = useRef(null)
  const numberText = (value) => deskNumberText(value, precision)

  useEffect(() => {
    const element = host.current
    if (element === null || element === undefined) return undefined
    // Integer `clientWidth` rounding plus a content-sized box is exactly how a chart grows by a
    // pixel per frame; measure the fractional rect and ignore sub-2px jitter. Returning the same
    // object makes React bail out, so a wobbling layout can never re-enter this loop.
    const measure = () => {
      const rect = element.getBoundingClientRect()
      if (!(rect.width > 0) || !(rect.height > 0)) return
      const width = Math.max(280, Math.round(rect.width))
      const height = Math.max(180, Math.round(rect.height))
      setBox((current) => (Math.abs(current.width - width) < 2 && Math.abs(current.height - height) < 2 ? current : { width, height }))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const points = data.points
  const prevClose = data.prev_close
  const width = box.width
  const height = box.height
  // Gutters fit `24,547.66` on the left and `+10.00%` on the right at 10.5px without clipping.
  const left = 66
  const right = 54
  const top = 12
  const axisHeight = 18
  const volumeHeight = Math.round(Math.min(70, Math.max(30, height * 0.22)))
  // Reserve the bottom axis band: the volume pane must stop above the tick labels, not under them.
  const priceHeight = Math.max(60, height - top - axisHeight - volumeHeight - 10)
  const plotWidth = Math.max(60, width - left - right)
  const session = deskSessionOf(data.market)
  const slotWidth = plotWidth / session.total

  const values = points.map((point) => point[1])
  const floorValue = Math.min(prevClose, ...values)
  const peakValue = Math.max(prevClose, ...values)
  const margin = (peakValue - floorValue) * 0.06 || Math.max(peakValue * 0.002, 0.01)
  const low = floorValue - margin
  const high = peakValue + margin
  const scaleY = (value) => top + ((high - value) / (high - low)) * priceHeight
  const slots = points.map((point) => deskSlotOf(session, deskMinutesOf(point[0])))
  const scaleX = (slot) => left + slot * slotWidth
  const firstX = scaleX(slots[0]).toFixed(1)
  const lastX = scaleX(slots[points.length - 1]).toFixed(1)

  const tone = data.last === null || data.last >= prevClose ? 'up' : 'down'
  const stroke = tone === 'up' ? 'var(--capital-watchlist-up)' : 'var(--capital-watchlist-down)'
  const pricePath = points.map((point, index) => `${index === 0 ? 'M' : 'L'}${scaleX(slots[index]).toFixed(1)} ${scaleY(point[1]).toFixed(1)}`).join('')
  const bottom = (top + priceHeight).toFixed(1)
  const areaPath = `${pricePath}L${lastX} ${bottom}L${firstX} ${bottom}Z`
  const averagePath = points.reduce((path, point, index) => (point[2] === null ? path : `${path}${path === '' ? 'M' : 'L'}${scaleX(slots[index]).toFixed(1)} ${scaleY(point[2]).toFixed(1)}`), '')

  const volumeTop = top + priceHeight + 10
  const maxVolume = Math.max(1, ...points.map((point) => point[3] ?? 0))
  // One bar per trading minute: thin by construction, never sized by how many points happened to arrive.
  const barWidth = Math.max(1, Math.min(10, slotWidth * 0.72))
  const baseY = scaleY(prevClose)
  const gridLines = [0, 1, 2, 3, 4].map((step) => {
    const value = low + ((high - low) * step) / 4
    return { value, y: scaleY(value), pct: ((value - prevClose) / prevClose) * 100 }
  }).filter((line) => Math.abs(line.y - baseY) > 9)

  const sessionBreak = session.spans.length > 1 ? session.spans[1][2] : null
  const allTicks = deskTicksOf(session)
  const tickStep = width >= 620 ? 1 : 2
  const ticks = allTicks.filter((tick, order) => order % tickStep === 0 || order === allTicks.length - 1)

  const focus = cursor === null || cursor < 0 || cursor >= points.length ? null : points[cursor]
  const focusX = focus === null ? 0 : scaleX(slots[cursor])
  const focusY = focus === null ? 0 : scaleY(focus[1])
  const tipLeft = Math.min(width - 172, Math.max(8, focusX + 12))
  const summary = `${data.thscode} ${data.session_date ?? ''} ${t('desk.intraday')}${statusText === '' ? '' : ` · ${statusText}`} · ${t('desk.colPrice')} ${numberText(data.last)} · ${t('desk.trendOpen')} ${numberText(data.open)} · ${t('desk.trendHigh')} ${numberText(data.high)} · ${t('desk.trendLow')} ${numberText(data.low)} · ${t('desk.trendAvg')} ${numberText(data.avg)}`

  const onMove = (event) => {
    const rect = event.currentTarget.getBoundingClientRect()
    if (!(rect.width > 0)) return
    const slot = Math.max(0, Math.min(session.total, ((event.clientX - rect.left - left) / plotWidth) * session.total))
    let nearest = 0
    for (let index = 1; index < slots.length; index += 1) {
      if (Math.abs(slots[index] - slot) < Math.abs(slots[nearest] - slot)) nearest = index
    }
    setCursor(nearest)
  }

  return h('div', { className: 'cwd-chartbox', ref: host },
    h('svg', {
      className: 'cwd-chartsvg',
      viewBox: `0 0 ${width} ${height}`,
      role: 'img',
      'aria-label': summary,
      onPointerMove: onMove,
      onPointerDown: onMove,
      onPointerLeave: () => setCursor(null),
    },
      h('defs', null,
        h('linearGradient', { id: 'cwd-trend-fill', x1: '0', y1: '0', x2: '0', y2: '1' },
          h('stop', { offset: '0%', style: { stopColor: stroke, stopOpacity: 0.2 } }),
          h('stop', { offset: '100%', style: { stopColor: stroke, stopOpacity: 0 } }))),
      gridLines.map((line) => h('g', { key: `grid-${line.value.toFixed(4)}` },
        h('line', { className: 'cwd-chartgrid', x1: left, x2: left + plotWidth, y1: line.y, y2: line.y }),
        h('text', { className: 'cwd-chartaxis', x: left - 8, y: line.y + 3.5, textAnchor: 'end' }, numberText(line.value)),
        h('text', { className: 'cwd-chartaxis', x: left + plotWidth + 8, y: line.y + 3.5 }, `${line.pct > 0 ? '+' : ''}${line.pct.toFixed(2)}%`))),
      ticks.map((tick) => h('line', {
        key: `grid-${tick.time}`,
        className: 'cwd-chartgrid',
        x1: scaleX(tick.slot),
        x2: scaleX(tick.slot),
        y1: top,
        y2: volumeTop + volumeHeight,
      })),
      sessionBreak === null ? null : h('line', {
        className: 'cwd-chartsep',
        x1: scaleX(sessionBreak),
        x2: scaleX(sessionBreak),
        y1: top,
        y2: volumeTop + volumeHeight,
      }),
      h('path', { className: 'cwd-chartarea', d: areaPath, fill: 'url(#cwd-trend-fill)' }),
      points.map((point, index) => {
        const value = point[3] ?? 0
        const barHeight = Math.max(0, (value / maxVolume) * volumeHeight)
        const previous = index === 0 ? prevClose : points[index - 1][1]
        const center = scaleX(slots[index] + 0.5)
        return h('rect', {
          key: `vol-${index}`,
          className: point[1] >= previous ? 'cwd-vol-up' : 'cwd-vol-down',
          x: (Math.min(left + plotWidth - barWidth, Math.max(left, center - barWidth / 2))).toFixed(1),
          y: (volumeTop + volumeHeight - barHeight).toFixed(1),
          width: barWidth.toFixed(1),
          height: Math.max(0.5, barHeight).toFixed(1),
        })
      }),
      h('path', { className: 'cwd-chartline', d: pricePath, style: { stroke } }),
      averagePath === '' ? null : h('path', { className: 'cwd-chartavg', d: averagePath }),
      h('line', { className: 'cwd-chartbase', x1: left, x2: left + plotWidth, y1: baseY, y2: baseY, strokeDasharray: '4 3' }),
      h('text', { className: 'cwd-chartaxis cwd-chartbaselabel', x: left - 8, y: baseY + 3.5, textAnchor: 'end' }, numberText(prevClose)),
      ticks.map((tick) => h('text', {
        key: `tick-${tick.time}`,
        className: 'cwd-chartaxis',
        x: scaleX(tick.slot),
        y: height - 5,
        textAnchor: tick.slot === 0 ? 'start' : tick.slot >= session.total ? 'end' : 'middle',
      }, tick.time)),
      focus === null ? null : h('g', null,
        h('line', { className: 'cwd-chartcross', x1: focusX, x2: focusX, y1: top, y2: volumeTop + volumeHeight }),
        h('line', { className: 'cwd-chartcross', x1: left, x2: left + plotWidth, y1: focusY, y2: focusY }),
        h('circle', { className: `cwd-chartdot ${tone === 'up' ? 'cwd-up' : 'cwd-down'}`, cx: focusX, cy: focusY, r: 3 })),
    ),
    focus === null ? null : h('div', { className: 'cwd-charttip', style: { left: `${tipLeft}px` } },
      h('div', { className: 'cwd-charttiptime' }, focus[0]),
      h('div', { className: `cwd-charttipprice ${tone === 'up' ? 'cwd-up' : 'cwd-down'}` },
        `${numberText(focus[1])} ${deskPctText(((focus[1] - prevClose) / prevClose) * 100)}`),
      focus[2] === null ? null : h('div', { className: 'cwd-charttiprow' }, h('span', null, t('desk.trendAvg')), h('span', null, numberText(focus[2]))),
      focus[3] === null ? null : h('div', { className: 'cwd-charttiprow' }, h('span', null, t('desk.trendVolume')), h('span', null, deskVolumeText(focus[3], data.volume_unit, t)))),
    statusText === '' ? null : h('div', { className: stale ? 'cwd-chartstatus cwd-chartstatus-stale' : 'cwd-chartstatus', role: 'status' }, statusText))
}

/** Moving averages over a close series; the leading `window-1` slots stay null so a line never starts at the first bar. */
function movingAverage(bars, window) {
  const values = new Array(bars.length).fill(null)
  let sum = 0
  for (let index = 0; index < bars.length; index += 1) {
    sum += bars[index].close
    if (index >= window) sum -= bars[index - window].close
    if (index >= window - 1) values[index] = sum / window
  }
  return values
}

/** Four lines is what a 700px pane can keep apart; MA30 would sit on top of MA20 most of the time. */
const MA_WINDOWS = [5, 10, 20, 60]

/**
 * Daily candles for the desk. Same pixel geometry and the same measured box as the intraday pane
 * (absolute SVG, 2px deadband, no intrinsic sizing), so the two charts stay aligned and neither can
 * push its container. Candles are red on up and green on down, the A-share convention used above.
 */
function DailyChart({ data, t, precision = DEFAULT_PRICE_PRECISION }) {
  const [box, setBox] = useState({ width: 720, height: 300 })
  const [cursor, setCursor] = useState(null)
  const host = useRef(null)
  const numberText = (value) => deskNumberText(value, precision)

  useEffect(() => {
    const element = host.current
    if (element === null || element === undefined) return undefined
    const measure = () => {
      const rect = element.getBoundingClientRect()
      if (!(rect.width > 0) || !(rect.height > 0)) return
      const width = Math.max(280, Math.round(rect.width))
      const height = Math.max(180, Math.round(rect.height))
      setBox((current) => (Math.abs(current.width - width) < 2 && Math.abs(current.height - height) < 2 ? current : { width, height }))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const bars = data.bars
  const width = box.width
  const height = box.height
  const left = 66
  const right = 54
  const top = 10
  const axisHeight = 18
  const volumeHeight = Math.round(Math.min(64, Math.max(28, height * 0.2)))
  const priceHeight = Math.max(60, height - top - axisHeight - volumeHeight - 12)
  const plotWidth = Math.max(60, width - left - right)
  const slot = plotWidth / Math.max(1, bars.length)
  // Candles keep a gap so a dense series still reads as separate days instead of a solid block.
  const barWidth = Math.max(1, Math.min(14, slot * 0.62))

  const highest = Math.max(...bars.map((bar) => bar.high))
  const lowest = Math.min(...bars.map((bar) => bar.low))
  const margin = (highest - lowest) * 0.06 || Math.max(highest * 0.01, 0.01)
  const high = highest + margin
  const low = lowest - margin
  const scaleY = (value) => top + ((high - value) / (high - low)) * priceHeight
  const scaleX = (index) => left + (index + 0.5) * slot

  const volumeTop = top + priceHeight + 12
  const maxVolume = Math.max(1, ...bars.map((bar) => bar.volume))
  const scaleVolume = (value) => (value / maxVolume) * volumeHeight

  const maSeries = MA_WINDOWS.map((window) => ({ window, values: movingAverage(bars, window) }))
  const lineOf = (values) => values.reduce((path, value, index) => (value === null ? path : `${path}${path === '' ? 'M' : 'L'}${scaleX(index).toFixed(1)} ${scaleY(value).toFixed(1)}`), '')

  // Month boundaries only: twelve labels over 120 bars would collide, and every broker labels months.
  const monthTicks = []
  for (let index = 0; index < bars.length; index += 1) {
    const month = bars[index].date.slice(5, 7)
    if (index === 0 || month !== bars[index - 1].date.slice(5, 7)) monthTicks.push({ index, month })
  }
  // The year-prefixed first label is twice as wide as the others, so it only earns its place when the
  // next month boundary is far enough away — a partial first month (five bars of May) collides with it.
  const firstGapPx = monthTicks.length > 1 ? (monthTicks[1].index - monthTicks[0].index) * slot : Number.POSITIVE_INFINITY
  const ticks = monthTicks.map((tick, order) => ({
    index: tick.index,
    label: order === 0 && firstGapPx >= 56 ? `${bars[tick.index].date.slice(0, 4)}/${tick.month}` : tick.month,
  }))

  const gridLines = [0, 1, 2, 3, 4].map((step) => {
    const value = high - ((high - low) * step) / 4
    return { value, y: scaleY(value) }
  })

  const focus = cursor === null || cursor < 0 || cursor >= bars.length ? null : bars[cursor]
  const focusX = focus === null ? 0 : scaleX(cursor)
  const focusY = focus === null ? 0 : scaleY(focus.close)
  const focusPrev = cursor === null || cursor <= 0 ? null : bars[cursor - 1].close
  const focusPct = focus === null || focusPrev === null || focusPrev <= 0 ? null : ((focus.close - focusPrev) / focusPrev) * 100
  const tipLeft = Math.min(width - 186, Math.max(8, focusX + 12))
  const summary = `${data.thscode} ${t('desk.daily')} · ${bars.length} · ${t('desk.kClose')} ${numberText(bars[bars.length - 1].close)}`

  const onMove = (event) => {
    const rect = event.currentTarget.getBoundingClientRect()
    if (!(rect.width > 0)) return
    const index = Math.round((event.clientX - rect.left - left) / slot - 0.5)
    setCursor(Math.max(0, Math.min(bars.length - 1, index)))
  }

  return h('div', { className: 'cwd-klinebox', ref: host },
    h('svg', {
      className: 'cwd-chartsvg',
      viewBox: `0 0 ${width} ${height}`,
      role: 'img',
      'aria-label': summary,
      onPointerMove: onMove,
      onPointerDown: onMove,
      onPointerLeave: () => setCursor(null),
    },
      gridLines.map((line) => h('g', { key: `grid-${line.value.toFixed(4)}` },
        h('line', { className: 'cwd-chartgrid', x1: left, x2: left + plotWidth, y1: line.y, y2: line.y }),
        h('text', { className: 'cwd-chartaxis', x: left - 8, y: line.y + 3.5, textAnchor: 'end' }, numberText(line.value)))),
      ticks.map((tick) => h('g', { key: `tick-${tick.index}` },
        h('line', { className: 'cwd-chartgrid', x1: scaleX(tick.index), x2: scaleX(tick.index), y1: top, y2: volumeTop + volumeHeight }),
        h('text', {
          className: 'cwd-chartaxis',
          x: scaleX(tick.index),
          y: height - 5,
          textAnchor: tick.index === 0 ? 'start' : 'middle',
        }, tick.label))),
      // Volume first: candles read on top of the histogram, never the other way round.
      bars.map((bar, index) => {
        const barHeight = Math.max(0.5, scaleVolume(bar.volume))
        return h('rect', {
          key: `vol-${bar.date}`,
          className: bar.close >= bar.open ? 'cwd-vol-up' : 'cwd-vol-down',
          x: (scaleX(index) - barWidth / 2).toFixed(1),
          y: (volumeTop + volumeHeight - barHeight).toFixed(1),
          width: barWidth.toFixed(1),
          height: barHeight.toFixed(1),
        })
      }),
      h('text', { className: 'cwd-chartaxis', x: left - 8, y: volumeTop + 8, textAnchor: 'end' }, deskScaledText(maxVolume)),
      bars.map((bar, index) => {
        const open = scaleY(bar.open)
        const close = scaleY(bar.close)
        const bodyTop = Math.min(open, close)
        const bodyHeight = Math.max(0.8, Math.abs(close - open))
        return h('g', { key: `bar-${bar.date}`, className: bar.close >= bar.open ? 'cwd-candle-up' : 'cwd-candle-down' },
          h('line', {
            x1: scaleX(index).toFixed(1),
            x2: scaleX(index).toFixed(1),
            y1: scaleY(bar.high).toFixed(1),
            y2: scaleY(bar.low).toFixed(1),
          }),
          h('rect', {
            x: (scaleX(index) - barWidth / 2).toFixed(1),
            y: bodyTop.toFixed(1),
            width: barWidth.toFixed(1),
            height: bodyHeight.toFixed(1),
          }))
      }),
      maSeries.map((series) => {
        const path = lineOf(series.values)
        return path === '' ? null : h('path', { key: `ma-${series.window}`, className: `cwd-maline cwd-ma${series.window}`, d: path })
      }),
      focus === null ? null : h('g', null,
        h('line', { className: 'cwd-chartcross', x1: focusX, x2: focusX, y1: top, y2: volumeTop + volumeHeight }),
        h('line', { className: 'cwd-chartcross', x1: left, x2: left + plotWidth, y1: focusY, y2: focusY })),
    ),
    focus === null ? null : h('div', { className: 'cwd-charttip', style: { left: `${tipLeft}px` } },
      h('div', { className: 'cwd-charttiptime' }, focus.date),
      h('div', { className: `cwd-charttipprice ${deskToneOf(focusPct)}` },
        `${numberText(focus.close)} ${deskPctText(focusPct)}`),
      h('div', { className: 'cwd-charttiprow' },
        h('span', null, t('desk.kOpen')), h('span', null, numberText(focus.open)),
        h('span', null, t('desk.kHigh')), h('span', null, numberText(focus.high))),
      h('div', { className: 'cwd-charttiprow' },
        h('span', null, t('desk.kLow')), h('span', null, numberText(focus.low)),
        h('span', null, t('desk.kClose')), h('span', null, numberText(focus.close))),
      h('div', { className: 'cwd-charttiprow' },
        h('span', null, t('desk.trendVolume')), h('span', null, deskVolumeText(focus.volume, data.volume_unit, t)))))
}

/** Sidebar glyph: an axis plus a rising line reads as quotes without inventing a wallet/pie shape. */
function WatchlistDeskIcon({ size = 16 } = {}) {
  return h('svg', {
    width: size,
    height: size,
    viewBox: '0 0 16 16',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.5,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': 'true',
  },
    h('path', { d: 'M2 11.5l3.6-3.7 2.5 2.1L13.5 4.5' }),
    h('path', { d: 'M10.5 4.5h3v3' }))
}

/**
 * Add-symbol modal: official Modal shell, search + candidates inside. The desk keeps
 * one search vocabulary with the host route; the toolbar filter stays separate and
 * network-free so typing can never mean two different things.
 */
const addOptionId = (thscode) => `cwd-add-option-${String(thscode).replace(/[^A-Za-z0-9_-]/gu, '-')}`

function WatchlistAddModal({ open, t, state, model, addingThscode, activeCode, onActiveChange, onClose, onAdd }) {
  if (open !== true) return null
  const candidates = state.candidates
  const visibleCandidates = state.marketFilter === 'all'
    ? candidates
    : candidates.filter((candidate) => marketIdOf(candidate) === state.marketFilter)
  const adding = addingThscode !== null && addingThscode !== undefined
  const selectable = visibleCandidates.filter((candidate) => candidate.in_list !== true && !adding)
  const filterCounts = { all: candidates.length, cn: 0, hk: 0, us: 0 }
  for (const candidate of candidates) filterCounts[marketIdOf(candidate)] += 1
  const filterBar = candidates.length === 0
    ? null
    : h('div', { className: 'cwd-addfilters', role: 'group', 'aria-label': t('filterLabel') },
      MARKET_FILTERS.map((entry) => h('button', {
        key: entry.id,
        type: 'button',
        className: 'cwd-addfilter',
        'aria-pressed': state.marketFilter === entry.id,
        onClick: () => {
          onActiveChange(null)
          model.setMarketFilter(entry.id)
        },
      },
        h('span', null, entry.id === 'all' ? t('filterAll') : entry.label),
        h('span', { className: 'cwd-addfilter-count' }, String(filterCounts[entry.id])))))

  const moveActive = (step) => {
    if (selectable.length === 0) return
    const current = selectable.findIndex((candidate) => candidate.thscode === activeCode)
    const next = current < 0
      ? (step > 0 ? 0 : selectable.length - 1)
      : (current + step + selectable.length) % selectable.length
    onActiveChange(selectable[next].thscode)
  }
  const onInputKeyDown = (event) => {
    if (event.isComposing === true || event.keyCode === 229) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      moveActive(event.key === 'ArrowDown' ? 1 : -1)
      return
    }
    if (event.key === 'Enter' && activeCode !== null && activeCode !== undefined) {
      const candidate = selectable.find((entry) => entry.thscode === activeCode)
      if (candidate !== undefined) {
        event.preventDefault()
        onAdd(candidate)
      }
    }
  }

  const hint = state.composing === true
    ? h('div', { className: 'cwd-addhint' }, t('composingHint'))
    : state.searching === true || state.pendingSearch === true
      // Debounce pending or request in flight both mean "searching", not "no match".
      ? h('div', { className: 'cwd-addhint' }, t('searching'))
      : state.searchError !== null && state.searchError !== undefined
        // Replaces noHit: a service failure must not read as "you typed it wrong".
        ? h('div', { className: 'cwd-addhint cwd-adderror', role: 'alert', 'data-code': state.searchError.code }, t(`error.${state.searchError.code}`))
        : candidates.length === 0
          ? (state.query.trim().length === 0 ? null : h('div', { className: 'cwd-addhint' }, t('noHit')))
          : visibleCandidates.length === 0
            // Filtered to zero while candidates exist: a filter miss, not "not found".
            ? h('div', { className: 'cwd-addhint', 'data-filter': state.marketFilter }, t('filterNoHit'))
            : null

  return h(Modal, {
    open: true,
    onClose,
    title: t('desk.addTitle'),
    closeLabel: t('close'),
    className: 'cwd-addmodal',
    contentClassName: 'cwd-addmodal-content',
  },
  h('div', { className: 'cwd-add' },
    h('label', { className: 'cwd-field cwd-addfield' },
      h(IconSearchOutlineRegular, { size: 15 }),
      h('input', {
        type: 'text',
        role: 'combobox',
        value: state.query,
        placeholder: t('searchPlaceholder'),
        'aria-label': t('searchLabel'),
        'aria-expanded': true,
        'aria-controls': 'cwd-add-listbox',
        'aria-autocomplete': 'list',
        'aria-activedescendant': activeCode === null || activeCode === undefined ? undefined : addOptionId(activeCode),
        'data-modal-autofocus': true,
        onChange: (event) => {
          onActiveChange(null)
          model.onQueryChange(event.target.value, event.isComposing)
        },
        onKeyDown: onInputKeyDown,
        onCompositionStart: () => model.beginComposition(),
        onCompositionEnd: (event) => {
          onActiveChange(null)
          model.endComposition(event.target.value)
        },
      }),
      // Clear key only with text; keep focus so typing can continue.
      state.query.length > 0
        ? h('button', {
          type: 'button',
          className: 'cwd-addclear',
          title: t('clearInput'),
          'aria-label': t('clearInput'),
          onMouseDown: (event) => event.preventDefault(),
          onClick: () => {
            onActiveChange(null)
            model.onQueryChange('', false)
          },
        }, '×')
        : null),
    filterBar,
    h('div', { className: 'cwd-addlist', id: 'cwd-add-listbox', role: 'listbox', 'aria-label': t('desk.addTitle'), 'aria-busy': adding ? true : undefined },
      visibleCandidates.length === 0 && state.query.trim().length === 0 && state.searching !== true && state.pendingSearch !== true
        ? h('div', { className: 'cwd-addempty', role: 'presentation' }, t('addEmptyHint'))
        : null,
      visibleCandidates.map((candidate) => {
        const busy = candidate.in_list === true || adding
        const active = activeCode === candidate.thscode && !busy
        const addingThis = addingThscode === candidate.thscode
        return h('button', {
          key: candidate.thscode,
          id: addOptionId(candidate.thscode),
          type: 'button',
          role: 'option',
          className: active ? 'cwd-addoption cwd-addoption-active' : 'cwd-addoption',
          // Native tooltip exposes the full name; CSS truncates long US names.
          title: candidate.name,
          // aria-disabled, not disabled: a real disabled option drops focus to body.
          'aria-disabled': busy,
          'aria-selected': active,
          onClick: () => {
            if (busy) return
            onAdd(candidate)
          },
        },
          h('span', { className: 'cwd-addoption-main' },
            h('span', { className: 'cwd-addoption-text' }, candidate.name),
            // Second line shows the full canonical code; a bare `00700` collides with `000700.SZ`.
            h('span', { className: 'cwd-addoption-line' },
              h('span', { className: 'cwd-addoption-code' }, candidate.thscode),
              h(TypeTag, { assetType: candidate.asset_type, t }))),
          // The label is this button's visible verb, not a nested button; state lives on `data-state`.
          h('span', {
            className: 'cwd-addbtn',
            'data-state': candidate.in_list === true ? 'added' : addingThis ? 'adding' : 'idle',
          }, candidate.in_list === true ? t('added') : addingThis ? t('desk.adding') : t('add')))
      }),
      // "No more" scrolls at the end of the list; only shown when this filter has rows.
      state.truncated === true && visibleCandidates.length > 0
        ? h('div', { className: 'cwd-addhint cwd-addend' }, t('truncated'))
        : null),
    hint,
    // Per-branch failure: separate from the "does this screen have a match" hint.
    ...(state.searchPartial ?? []).map((branch) => h('div', {
      key: `partial-${branch.market}`,
      className: 'cwd-addhint cwd-adderror',
      role: 'status',
      'data-market': branch.market,
      'data-code': branch.code,
    }, `${t(`partial.${branch.market}`)}${t(`error.${branch.code}`)}`)),
    state.addError !== null && state.addError !== undefined
      // Add failures stay in the search area and survive typing.
      ? h('p', { className: 'cwd-adderror', role: 'status', 'data-code': state.addError.code }, addErrorText(t, state.addError))
      : null))
}

function WatchlistDeskPage({ t, useModel, model, openSession, openLogicPanel }) {
  const state = useModel((value) => value)
  const items = state.items
  const loading = state.loading === true
  const refreshing = state.refreshing === true
  const refreshedAt = state.refreshed_at ?? null
  const failures = state.failures ?? {}
  const loadError = state.loadError ?? null
  const error = state.error ?? null
  const actionError = state.actionError ?? null
  const undoRemoval = state.undoRemoval ?? null
  const [selected, setSelected] = useState(null)
  const [rowMenu, setRowMenu] = useState(null)
  const [addOpen, setAddOpen] = useState(false)
  const [addingThscode, setAddingThscode] = useState(null)
  const [trend, setTrend] = useState({ status: 'idle', data: null, code: null, detail: null })
  const [kline, setKline] = useState({ status: 'idle', data: null, code: null, detail: null })
  // Touch has no hover: a tap pins the stats card open until the pointer leaves the box.
  const [statsPinned, setStatsPinned] = useState(false)
  // Read-only automation slice for the selected symbol: todo tracking states + latest stock note.
  const [related, setRelated] = useState({ status: 'idle', data: null })
  const [todoPinned, setTodoPinned] = useState(false)
  const [dynamicPinned, setDynamicPinned] = useState(false)
  // New hooks stay after the seeded ones: the test harness addresses state by index.
  const [holdingDraft, setHoldingDraft] = useState(null)
  const [addActiveCode, setAddActiveCode] = useState(null)
  const [logic, setLogic] = useState({ status: 'idle', data: null })
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])
  // Opening the page is the user request: read the list, then quote it once. No polling.
  useEffect(() => {
    void model.start()
    return () => model.dispose()
  }, [model])

  /**
   * The series follows the selection: one request per click (the host caches it for a minute),
   * no polling and no prefetch. A stale answer is dropped by sequence, not merged.
   */
  const loadTrend = async (thscode, options = {}) => {
    if (typeof thscode !== 'string' || thscode.length === 0) {
      setTrend({ status: 'idle', data: null, code: null, detail: null })
      setKline({ status: 'idle', data: null, code: null, detail: null })
      return
    }
    const request = (deskTrendSequence += 1)
    setTrend((previous) => ({ status: 'loading', data: previous.data !== null && previous.data.thscode === thscode ? previous.data : null, code: null, detail: null }))
    try {
      const query = `thscode=${encodeURIComponent(thscode)}${options.bust === true ? '&refresh=1' : ''}`
      const payload = await call('/trend', { query })
      if (!alive.current || request !== deskTrendSequence) return
      setTrend({ status: 'ready', data: payload, code: null, detail: null })
    } catch (failure) {
      if (!alive.current || request !== deskTrendSequence) return
      const code = typeof failure?.code === 'string' ? failure.code : 'trend_unavailable'
      const detail = typeof failure?.detail === 'string' && failure.detail.length > 0 ? failure.detail : null
      setTrend({ status: code === 'trend_unavailable' ? 'unavailable' : 'error', data: null, code, detail })
    }
  }

  /** Same shape as `loadTrend`: the daily pane has its own request, so one slow history never blocks a tick. */
  const loadKline = async (thscode, options = {}) => {
    if (typeof thscode !== 'string' || thscode.length === 0) {
      setKline({ status: 'idle', data: null, code: null, detail: null })
      return
    }
    const request = (deskKlineSequence += 1)
    setKline((previous) => ({ status: 'loading', data: previous.data !== null && previous.data.thscode === thscode ? previous.data : null, code: null, detail: null }))
    try {
      const query = `thscode=${encodeURIComponent(thscode)}${options.bust === true ? '&refresh=1' : ''}`
      const payload = await call('/kline', { query })
      if (!alive.current || request !== deskKlineSequence) return
      setKline({ status: 'ready', data: payload, code: null, detail: null })
    } catch (failure) {
      if (!alive.current || request !== deskKlineSequence) return
      const code = typeof failure?.code === 'string' ? failure.code : 'kline_unavailable'
      const detail = typeof failure?.detail === 'string' && failure.detail.length > 0 ? failure.detail : null
      setKline({ status: code === 'kline_unavailable' ? 'unavailable' : 'error', data: null, code, detail })
    }
  }

  /**
   * The automation slice follows the selection like the charts do: one request per click (the
   * host aggregates one symbol and caches it for a minute). Missing automation hides the block,
   * it never blocks the quote or the charts.
   */
  const loadRelated = async (thscode) => {
    if (typeof thscode !== 'string' || thscode.length === 0) {
      setRelated({ status: 'idle', data: null })
      return
    }
    const request = (deskRelatedSequence += 1)
    setRelated((previous) => ({
      status: 'loading',
      data: previous.data !== null && previous.data.thscode === thscode ? previous.data : null,
    }))
    const zone = deskTimeZone()
    const query = `thscode=${encodeURIComponent(thscode)}${zone === '' ? '' : `&tz=${encodeURIComponent(zone)}`}`
    try {
      const payload = await call('/related', { query })
      if (!alive.current || request !== deskRelatedSequence) return
      setRelated({ status: 'ready', data: { ...payload, thscode } })
    } catch {
      if (!alive.current || request !== deskRelatedSequence) return
      setRelated({ status: 'unavailable', data: null })
    }
  }

  const loadLogic = async (thscode) => {
    if (typeof thscode !== 'string' || thscode.length === 0) {
      setLogic({ status: 'idle', data: null })
      return
    }
    const request = (deskLogicSequence += 1)
    setLogic((previous) => ({
      status: 'loading',
      data: previous.data !== null && previous.data.thscode === thscode ? previous.data : null,
    }))
    try {
      const payload = await callIpsSymbol(thscode)
      if (!alive.current || request !== deskLogicSequence) return
      setLogic({ status: 'ready', data: { ...payload, thscode } })
    } catch {
      if (!alive.current || request !== deskLogicSequence) return
      setLogic({ status: 'unavailable', data: null })
    }
  }

  const selectRow = (thscode) => {
    setSelected(thscode)
    setTodoPinned(false)
    setDynamicPinned(false)
    void loadTrend(thscode)
    void loadKline(thscode)
    void loadRelated(thscode)
    void loadLogic(thscode)
  }

  // The detail panel is the main area: start on the first symbol instead of an empty aside.
  useEffect(() => {
    if (selected !== null || items.length === 0) return
    const first = items[0].thscode
    setSelected(first)
    void loadTrend(first)
    void loadKline(first)
    void loadRelated(first)
    void loadLogic(first)
  }, [items, selected])

  const refresh = async () => {
    if (refreshing) return
    await model.refresh()
    if (alive.current && selected !== null) {
      void loadTrend(selected, { bust: true })
      void loadKline(selected, { bust: true })
    }
  }

  const removeRow = async (thscode) => {
    const wasSelected = selected === thscode
    if (wasSelected) {
      setSelected(null)
      setTrend({ status: 'idle', data: null, code: null, detail: null })
      setKline({ status: 'idle', data: null, code: null, detail: null })
      setRelated({ status: 'idle', data: null })
      setLogic({ status: 'idle', data: null })
      setTodoPinned(false)
      setDynamicPinned(false)
    }
    const ok = await model.remove(thscode)
    if (!ok && wasSelected && alive.current) {
      setSelected(thscode)
      void loadTrend(thscode)
      void loadKline(thscode)
      void loadRelated(thscode)
      void loadLogic(thscode)
    }
  }

  const undoRemovedRow = async () => {
    const pending = undoRemoval
    if (pending === null || pending === undefined) return
    const ok = await model.undoRemoved()
    if (ok && alive.current) {
      setSelected(pending.item.thscode)
      void loadTrend(pending.item.thscode)
      void loadKline(pending.item.thscode)
      void loadRelated(pending.item.thscode)
    }
  }

  const pinRow = async (thscode, nextPinned) => {
    setRowMenu(null)
    await model.pin(thscode, nextPinned)
  }

  const toggleHolding = (item, next) => {
    void (next === true ? model.markHolding(item.thscode, null) : model.clearHolding(item.thscode))
  }

  const stepHolding = (item, delta) => {
    void model.stepHolding(item.thscode, delta)
  }

  const commitHoldingWeight = (item, value) => {
    setHoldingDraft(null)
    void model.setHoldingWeight(item.thscode, value)
  }

  const openAdd = () => {
    setAddActiveCode(null)
    model.resetSearch()
    setAddOpen(true)
  }

  const closeAdd = () => {
    setAddOpen(false)
    setAddActiveCode(null)
    model.resetSearch()
  }

  /** One add at a time; the modal stays open so consecutive adds need no reopen. */
  const submitAdd = async (candidate) => {
    if (addingThscode !== null) return
    setAddingThscode(candidate.thscode)
    const landed = await model.add(candidate)
    if (!alive.current) return
    setAddingThscode(null)
    if (landed === true) {
      setSelected(candidate.thscode)
      void loadTrend(candidate.thscode)
      void loadKline(candidate.thscode)
      void loadRelated(candidate.thscode)
    }
  }

  const current = selected === null ? null : (items.find((item) => item.thscode === selected) ?? null)
  const detailPrecision = pricePrecisionOf(current?.asset_type)

  // The row you are looking at is the freshest thing in the panel: once its intraday payload lands,
  // the list shows that price too, so one instrument never carries two numbers on the same screen.
  const liveQuote = (item) => {
    if (trend.status !== 'ready' || trend.data === null || trend.data.thscode !== item.thscode || typeof trend.data.last !== 'number') return item.quote
    const prevClose = trend.data.prev_close
    return { price: trend.data.last, change_pct: prevClose > 0 ? ((trend.data.last - prevClose) / prevClose) * 100 : null }
  }

  const rows = items.map((item, index) => {
    const quote = liveQuote(item)
    const precision = pricePrecisionOf(item.asset_type)
    const pct = deskPctOf(quote)
    const failure = failures[item.thscode]
    const isSelected = selected === item.thscode
    const quoteTitle = failure === undefined ? undefined : t(`error.${failure}`)
    const menuOpen = rowMenu === item.thscode
    const held = item.holding !== null && item.holding !== undefined
    const weight = item.holding?.weight_pct
    const pinned = typeof item.pinned_at === 'number'
    // `|| held` keeps legacy index holdings removable; host gate shares `isHoldable`.
    const markable = isHoldable(item) || held
    // Same ceiling rule as the host; unset weight has no numeric floor.
    const ceiling = weightCeiling(items, item.thscode)
    const atFloor = !held || weight === null || weight === undefined || weight <= 0
    const atCeil = (typeof weight === 'number' ? weight : 0) + HOLDING_STEP > ceiling
    const holdingError = actionError !== null && actionError.action === 'holding' && actionError.thscode === item.thscode
      ? actionErrorText(t, actionError)
      : null
    const draftValue = holdingDraft !== null && holdingDraft.thscode === item.thscode
      ? holdingDraft.value
      : (typeof weight === 'number' ? String(weight) : '')
    return h('div', {
      key: item.thscode,
      className: 'cwd-row',
      role: 'listitem',
      'aria-current': isSelected ? 'true' : undefined,
      onClick: (event) => { if (event.target.closest('.cwd-rowactions') === null) selectRow(item.thscode) },
    },
      h('button', {
        type: 'button',
        className: 'cwd-cellname',
        'aria-pressed': isSelected,
        onClick: () => selectRow(item.thscode),
      },
        h('span', { className: 'cwd-nameline' },
          pinned ? h('span', {
            className: 'cwd-pinmark',
            title: t('desk.pinned'),
            role: 'img',
            'aria-label': t('desk.pinned'),
          }, h(IconPinOutlineRegular, { size: 12, 'aria-hidden': 'true' })) : null,
          h('span', {
            className: held ? 'cwd-nametext cwd-nametext-held' : 'cwd-nametext',
            title: nameTitle(item, t),
          }, scrubInvisible(item.name)),
          h(TypeTag, { assetType: item.asset_type, t }),
          held ? h('span', { className: 'cwd-holdingtag' }, holdingLabel(item.holding, t)) : null),
        h('span', { className: 'cwd-codeline' }, h('span', { className: 'cwd-code' }, item.thscode))),
      h('div', { className: `${failure === undefined ? 'cwd-price' : 'cwd-price cwd-stale'} ${deskToneOf(pct)}`, title: quoteTitle }, deskPriceText(quote, precision)),
      h('div', { className: `cwd-pct ${deskToneOf(pct)}`, title: quoteTitle }, deskPctText(pct)),
      // One trigger per row: pin, holding switch/stepper and remove live in the official Menu.
      h('div', { className: 'cwd-rowactions' },
        h(Menu, {
          open: menuOpen,
          anchor: h('button', {
            type: 'button',
            className: 'cwd-iconbtn',
            title: t('desk.more'),
            'aria-label': `${t('desk.more')} ${item.name}`,
            'aria-haspopup': 'menu',
            'aria-expanded': menuOpen,
            onClick: () => { setRowMenu(menuOpen ? null : item.thscode) },
          }, h(IconEllipsisOutlineRegular, { size: 16 })),
          items: [{
            id: 'pin',
            label: pinned ? t('desk.unpin') : t('desk.pin'),
            icon: h(IconPinOutlineRegular, { size: 14 }),
            disabled: !pinned && index === 0,
          }],
          children: [
            // Holding row: official Switch only; role=group keeps it from posing as a menuitem.
            ...(markable ? [h('div', {
              key: 'holding-check',
              role: 'group',
              'aria-label': t('holdingName'),
              className: 'cwd-checkrow',
            },
              h('span', { className: 'cwd-checkrow-icon', 'aria-hidden': 'true' }, h(IconDatabaseOutlineRegular, { size: 14 })),
              h('span', { className: 'cwd-checkrow-label' }, t('holdingName')),
              h(Switch, {
                checked: held,
                label: t('holdingName'),
                onChange: (next) => toggleHolding(item, next),
              }))] : []),
            ...(held && isHoldable(item) ? [h('div', {
              key: 'holding-step',
              className: 'cwd-stepper',
              role: 'group',
              'aria-label': t('holdingStepper'),
            },
              h('span', { className: 'cwd-stepper-label' }, t('holdingWeightLabel')),
              h('span', { className: 'cwd-stepper-line' },
                h('button', {
                  type: 'button',
                  className: 'cwd-stepper-btn',
                  'aria-label': t('holdingStepDown'),
                  disabled: atFloor,
                  onClick: () => stepHolding(item, -HOLDING_STEP),
                }, '−'),
                // role=status announces the readout; unset shows headroom, not "unset".
                h('span', {
                  className: typeof weight === 'number' ? 'cwd-stepper-readout' : 'cwd-stepper-readout cwd-stepper-placeholder',
                  role: 'status',
                }, typeof weight === 'number' ? `${weight}%` : `0~${ceiling}`),
                h('button', {
                  type: 'button',
                  className: 'cwd-stepper-btn',
                  'aria-label': t('holdingStepUp'),
                  // Disabled key explains the current ceiling on itself, not on the readout.
                  title: `0~${ceiling}`,
                  disabled: atCeil,
                  onClick: () => stepHolding(item, HOLDING_STEP),
                }, '+')),
              h('div', { className: 'cwd-stepper-edit' },
                h('input', {
                  type: 'text',
                  inputMode: 'decimal',
                  className: 'cwd-stepper-input',
                  value: draftValue,
                  placeholder: `0~${ceiling}`,
                  'aria-label': t('holdingInputLabel'),
                  onChange: (event) => setHoldingDraft({ thscode: item.thscode, value: event.target.value }),
                  onBlur: () => {
                    if (holdingDraft !== null && holdingDraft.thscode === item.thscode) commitHoldingWeight(item, holdingDraft.value)
                  },
                  onKeyDown: (event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      event.stopPropagation()
                      commitHoldingWeight(item, draftValue)
                    } else if (event.key === 'Escape') {
                      setHoldingDraft(null)
                    }
                  },
                })),
              holdingError === null ? null : h('div', { className: 'cwd-stepper-error', role: 'alert' }, holdingError))] : []),
            h(MenuItemButton, {
              key: 'remove',
              danger: true,
              separatorBefore: true,
              icon: h(IconTrashOutlineRegular, { size: 14 }),
              onSelect: () => { setRowMenu(null); void removeRow(item.thscode) },
            }, t('desk.remove')),
          ],
          onSelect: (id) => {
            if (id !== 'pin') return
            setRowMenu(null)
            void pinRow(item.thscode, !pinned)
          },
          onClose: () => setRowMenu(null),
          align: 'end',
          portal: true,
          listClassName: 'cwd-menulist',
        }))
    )
  })

  const listBody = loading
    ? h('div', { className: 'cwd-empty' }, h('div', { className: 'cwd-emptytitle' }, t('desk.loading')))
    : loadError !== null && items.length === 0
      ? h('div', { className: 'cwd-empty', role: 'alert' },
        h('div', { className: 'cwd-emptytitle' }, t('desk.loadFailed')),
        h('p', { className: 'cwd-emptyhint' }, loadError.message ?? t(`error.${loadError.code}`)),
        h('button', { type: 'button', className: 'cwd-retry', onClick: () => { void model.retryLoad() } },
          h(IconRefreshOutlineRegular, { size: 14 }),
          h('span', null, t('desk.retry'))))
      : items.length === 0
        ? h('div', { className: 'cwd-empty' },
          h('div', { className: 'cwd-emptytitle' }, t('desk.empty')),
          h('p', { className: 'cwd-emptyhint' }, t('desk.emptyHint')),
          h('button', { type: 'button', className: 'cwd-primary cwd-emptyadd', onClick: openAdd },
            h(IconPlusOutlineRegular, { size: 14, 'aria-hidden': 'true' }),
            h('span', null, t('desk.add'))))
        : h('div', { className: 'cwd-tablebody', role: 'list', 'aria-label': t('desk.title') }, rows)

  const heldRows = items.filter((item) => item.holding !== null && item.holding !== undefined)
  const heldTotal = Math.round(heldRows.reduce((sum, item) => sum + (typeof item.holding.weight_pct === 'number' ? item.holding.weight_pct : 0), 0) * 100) / 100
  const heldUnset = heldRows.filter((item) => typeof item.holding.weight_pct !== 'number').length
  const portfolioText = heldRows.length === 0
    ? null
    : `${t('desk.portfolioSummary')
      .replace('{count}', String(heldRows.length))
      .replace('{total}', String(heldTotal))
      .replace('{max}', String(MAX_TOTAL_WEIGHT_PCT))}${heldUnset === 0 ? '' : t('desk.portfolioUnset').replace('{count}', String(heldUnset))}`


  // The block note states the session fact (live / closed / previous) and the clock the axis uses.
  const trendData = trend.status === 'ready' ? trend.data : null
  // The chart is fetched later than the list, so for the selected row it is the fresher vintage:
  // the headline price, its percentage and the as-of stamp all come from the same series as the
  // pane below, instead of ageing by every minute the panel sits idle.
  const trendOwns = trendData !== null && current !== null && trendData.thscode === current.thscode && typeof trendData.last === 'number'
  const detailQuote = current === null ? null : liveQuote(current)
  const detailPct = deskPctOf(detailQuote)
  const detailChange = deskChangeOf(trendData, trendOwns, detailQuote)
  const detailPrint = trendOwns ? trendData.points[trendData.points.length - 1][0] : null
  // One clock on the panel: when the number above was printed. The zone suffix only appears when
  // that clock is not the reader's own (the US session runs on ET); A-share and HK print on it.
  const printZone = trendOwns && trendData.market === 'us' ? ` ${t('desk.trendZoneUs')}` : ''
  const detailAt = trendOwns
    ? `${String(trendData.session_date ?? '').slice(5)} ${detailPrint}${printZone}`.trim()
    : current === null || current.quote === null || current.quote === undefined ? t('desk.notRefreshed') : (deskQuoteTimeText(current, t) || t('desk.notRefreshed'))
  const trendZone = trendData === null || trendData.market === 'a-share' ? '' : ` ${t(trendData.market === 'us' ? 'desk.trendZoneUs' : 'desk.trendZoneHk')}`
  const trendNote = trendData === null
    ? (trend.status === 'loading' ? t('desk.trendLoading') : trend.status === 'error' ? t('desk.trendError') : '')
    : trendData.session_status === 'live'
      ? `${trendData.stale ? t('desk.trendStale') : t('desk.trendLive')}${trendZone} · ${trendData.points[trendData.points.length - 1][0]}`
      : trendData.session_status === 'closed'
        ? `${trendData.session_date ?? ''} ${t('desk.trendClosed')}${trendZone}`
        : `${t('desk.trendPrevious')} ${trendData.session_date ?? ''}${trendZone}`

  // The six session facts are reference material, not the headline: they live behind one info
  // button on the title row (hover / focus / tap) instead of eating the width the title and the
  // session state need. The button carries them as its accessible name, so nothing is lost.
  const trendFacts = trendData === null ? [] : [
    [t('desk.trendPrevClose'), deskNumberText(trendData.prev_close, detailPrecision)],
    [t('desk.trendOpen'), deskNumberText(trendData.open, detailPrecision)],
    [t('desk.trendHigh'), deskNumberText(trendData.high, detailPrecision)],
    [t('desk.trendLow'), deskNumberText(trendData.low, detailPrecision)],
    // 均价 is the day VWAP already (same `avg` field); do not print a second VWAP row.
    [t('desk.trendAvg'), deskNumberText(trendData.avg, detailPrecision)],
    [t('desk.trendAmplitude'), deskAmplitudeText(deskAmplitudeOf(trendData))],
    [t('desk.trendVolume'), deskVolumeText(trendData.volume, trendData.volume_unit, t)],
    [t('desk.trendAmount'), deskAmountText(trendData.amount)],
    [t('desk.currency'), deskCurrencyText(trendData.currency)],
  ]
  const trendStats = trendData === null ? null : h('div', {
    className: statsPinned ? 'cwd-statsbox cwd-statsbox-pinned' : 'cwd-statsbox',
    onMouseLeave: () => { if (statsPinned) setStatsPinned(false) },
  },
    h('button', {
      type: 'button',
      className: 'cwd-statsinfo',
      'aria-label': `${t('desk.stats')}：${trendNote === '' ? '' : `${trendNote}，`}${trendFacts.map(([label, value]) => `${label} ${value}`).join('，')}`,
      'aria-expanded': statsPinned ? 'true' : 'false',
      onClick: () => setStatsPinned(!statsPinned),
      onKeyDown: (event) => { if (event.key === 'Escape') setStatsPinned(false) },
    }, h(IconInfoOutlineRegular, { size: 13 })),
    h('div', { className: 'cwd-statspanel', 'aria-hidden': 'true' },
      h('div', { className: 'cwd-statscard' },
        // The session state moved in here with the facts: the title row is the title's.
        trendNote === '' ? null : h('div', { className: 'cwd-statscap' }, trendNote),
        h('div', { className: 'cwd-statsgrid' },
          ...trendFacts.map(([label, value]) => h('div', { key: label, className: 'cwd-trendstat' },
            h('span', null, label), h('span', { title: value }, value)))))))

  /**
   * One look for both panes when there is nothing to draw: the host's own sentence says what went
   * wrong, and the retry is a real button — inside an empty 300px box a borderless pill reads as
   * plain text, which is exactly what makes a dead pane look unrecoverable.
   */
  const chartFallback = (state, labels, retry = null) => {
    const title = state.status === 'error' ? labels.error : state.status === 'loading' ? labels.loading : labels.unavailable
    const reason = state.status === 'error' ? state.detail : state.status === 'unavailable' ? labels.hint : null
    const showRetry = state.status === 'error' && retry !== null
    return h('div', { className: showRetry ? 'cwd-chart cwd-chartfail' : 'cwd-chart' },
      h('div', { className: 'cwd-fallback' },
        h('div', { className: 'cwd-charttext' }, title),
        reason === null || reason === undefined || reason.length === 0 ? null : h('div', { className: 'cwd-charthint' }, reason),
        showRetry
          ? h('button', { type: 'button', className: 'cwd-retry', onClick: retry.onClick },
            h(IconRefreshOutlineRegular, { size: 14 }),
            h('span', null, t('desk.retry')))
          : null))
  }

  const trendBody = trendData !== null
    ? h(IntradayChart, {
      key: trendData.thscode,
      data: trendData,
      t,
      precision: detailPrecision,
      statusText: trendNote,
      stale: trendData.session_status === 'live' && trendData.stale === true,
    })
    : chartFallback(trend, {
      error: t('desk.trendError'),
      loading: t('desk.trendLoading'),
      unavailable: t('desk.trendUnavailable'),
      hint: t('desk.trendUnavailableHint'),
    }, { onClick: () => { void loadTrend(selected, { bust: true }) } })
  const klineData = kline.status === 'ready' && Array.isArray(kline.data?.bars) && kline.data.bars.length > 0 ? kline.data : null
  const klineNote = klineData === null
    ? (kline.status === 'loading' ? t('desk.klineLoading') : kline.status === 'error' ? t('desk.klineError') : '')
    : t('desk.adjustQfq')
  // The legend reads the same series the paths draw, so the numbers and the lines cannot disagree.
  const klineLegend = klineData === null ? null : h('div', { className: 'cwd-malegend' },
    ...MA_WINDOWS.map((window) => {
      const values = movingAverage(klineData.bars, window)
      const last = values[values.length - 1]
      return h('span', { key: window, className: `cwd-malegenditem cwd-ma${window}` }, `MA${window} ${last === null || last === undefined ? '—' : deskNumberText(last, detailPrecision)}`)
    }))
  const klineBody = klineData !== null
    ? h(DailyChart, { key: klineData.thscode, data: klineData, t, precision: detailPrecision })
    : chartFallback(kline, {
      error: t('desk.klineError'),
      loading: t('desk.klineLoading'),
      unavailable: t('desk.klineUnavailable'),
      hint: t('desk.klineUnavailableHint'),
    }, { onClick: () => { void loadKline(selected, { bust: true }) } })
  const klineBlock = h('div', { className: 'cwd-block cwd-block-kline' },
    h('div', { className: 'cwd-blockhead' },
      h('span', { className: 'cwd-blocktitle' }, t('desk.daily')),
      klineLegend,
      h('span', { className: 'cwd-blocknote' }, klineNote)),
    klineBody)

  // Top-right research signals: only TODO and stock dynamics, each with count + hover detail.
  const relatedData = related.status === 'ready'
    && related.data !== null
    && current !== null
    && related.data.thscode === current.thscode
    ? related.data
    : null
  const researchTodos = Array.isArray(relatedData?.todos) ? relatedData.todos : []
  const researchNote = typeof relatedData?.stock?.note === 'string' && relatedData.stock.note.length > 0 ? relatedData.stock.note : null
  const researchSource = Array.isArray(relatedData?.sources) && relatedData.sources.length > 0 ? relatedData.sources[0] : null
  const researchSession = typeof researchSource?.sessionId === 'string' && researchSource.sessionId.length > 0
    ? researchSource.sessionId
    : (typeof researchTodos[0]?.sessionId === 'string' && researchTodos[0].sessionId.length > 0 ? researchTodos[0].sessionId : null)
  const researchTask = typeof researchSource?.taskTitle === 'string' && researchSource.taskTitle.length > 0
    ? researchSource.taskTitle
    : (typeof researchTodos[0]?.taskTitle === 'string' && researchTodos[0].taskTitle.length > 0 ? researchTodos[0].taskTitle : null)
  const researchFinished = typeof researchSource?.finishedAt === 'string' ? Date.parse(researchSource.finishedAt) : NaN
  const researchNavigable = typeof openSession === 'function'
  const hasTodo = researchTodos.length > 0
  const hasDynamic = researchNote !== null
  const researchBlock = relatedData === null || (!hasTodo && !hasDynamic) ? null
    : h('div', { className: 'cwd-research' },
      !hasTodo ? null : h('div', {
        className: todoPinned ? 'cwd-researchchip-wrap cwd-researchchip-wrap-pinned' : 'cwd-researchchip-wrap',
        onMouseLeave: () => { if (todoPinned) setTodoPinned(false) },
      },
        h('button', {
          type: 'button',
          className: 'cwd-researchchip',
          'aria-haspopup': 'true',
          'aria-expanded': todoPinned ? 'true' : 'false',
          'aria-label': `${t('desk.researchTodo')} ${researchTodos.length}`,
          onClick: () => setTodoPinned(!todoPinned),
          onKeyDown: (event) => { if (event.key === 'Escape') setTodoPinned(false) },
        },
          h('span', { className: 'cwd-researchchip-label' }, t('desk.researchTodo')),
          h('span', { className: 'cwd-researchbadge cwd-researchcount' }, String(researchTodos.length))),
        h('div', { className: 'cwd-researchpanel' },
          h('div', { className: 'cwd-researchcard' },
            h('div', { className: 'cwd-researchcardhead' },
              h('span', { className: 'cwd-researchcardtitle' }, t('desk.researchTodoDetail')),
              h('span', { className: 'cwd-researchcardcount' }, String(researchTodos.length))),
            ...researchTodos.slice(0, 6).map((todo) => {
              const state = researchStateOf(todo, t)
              const due = researchDueOf(todo)
              const target = typeof todo.sessionId === 'string' && todo.sessionId.length > 0 ? todo.sessionId : null
              return h('button', {
                key: todo.id,
                type: 'button',
                className: 'cwd-researchitem',
                disabled: researchNavigable === false || target === null,
                ...(researchNavigable && target !== null ? { onClick: () => openSession(target) } : {}),
              },
                h('span', { className: 'cwd-researchitemtitle', title: todo.title }, todo.title),
                h('span', { className: `cwd-researchitemstate ${state.tone}` }, state.label),
                due === null ? null : h('span', { className: 'cwd-researchitemdue' }, due))
            }),
            researchTodos.length > 6
              ? h('div', { className: 'cwd-researchmore' }, `+${researchTodos.length - 6}`)
              : null))),
      !hasDynamic ? null : h('div', {
        className: dynamicPinned ? 'cwd-researchchip-wrap cwd-researchchip-wrap-pinned' : 'cwd-researchchip-wrap',
        onMouseLeave: () => { if (dynamicPinned) setDynamicPinned(false) },
      },
        h('button', {
          type: 'button',
          className: 'cwd-researchchip',
          'aria-haspopup': 'true',
          'aria-expanded': dynamicPinned ? 'true' : 'false',
          'aria-label': `${t('desk.researchDynamic')} 1`,
          onClick: () => setDynamicPinned(!dynamicPinned),
          onKeyDown: (event) => { if (event.key === 'Escape') setDynamicPinned(false) },
        },
          h('span', { className: 'cwd-researchchip-label' }, t('desk.researchDynamic')),
          h('span', { className: 'cwd-researchbadge cwd-researchcount' }, '1')),
        h('div', { className: 'cwd-researchpanel' },
          h('div', { className: 'cwd-researchcard cwd-researchcard-dynamic' },
            h('div', { className: 'cwd-researchcardhead' },
              h('span', { className: 'cwd-researchcardtitle' }, t('desk.researchDynamicDetail')),
              Number.isFinite(researchFinished)
                ? h('span', { className: 'cwd-researchcardtime' }, formatTime(researchFinished))
                : null),
            h('div', { className: 'cwd-researchnotetext', title: researchNote }, researchNote),
            researchNavigable && researchSession !== null
              ? h('button', {
                type: 'button',
                className: 'cwd-researchsession',
                title: `${t('desk.researchSession')}${researchTask === null ? '' : `：${researchTask}`}`,
                onClick: () => openSession(researchSession),
              },
                researchTask === null ? null : h('span', { className: 'cwd-researchtask' }, researchTask),
                h(IconRightUpOutlineRegular, { size: 12, 'aria-hidden': 'true' }),
                h('span', null, t('desk.researchSession')))
              : null))))

  const logicData = logic.status === 'ready' && logic.data !== null && current !== null && logic.data.thscode === current.thscode ? logic.data : null
  const logicCard = logicData?.card ?? null
  const logicBlock = logicCard === null ? null : h('div', { className: 'cwd-block cwd-logic' },
    h('div', { className: 'cwd-blockhead' },
      h('span', { className: 'cwd-blocktitle' }, t('desk.logicTitle')),
      h('span', { className: 'cwd-logicstatus' }, t(`desk.logicStatus.${logicCard.status?.value ?? 'INSUFFICIENT_EVIDENCE'}`)),
      logicCard.status?.drift === true ? h('span', { className: 'cwd-logicdrift' }, t('desk.logicDrift')) : null,
      typeof logicCard.pending_count === 'number' && logicCard.pending_count > 0
        ? h('span', { className: 'cwd-logicpending' }, t('desk.logicPending').replace('{n}', String(logicCard.pending_count)))
        : null,
      typeof logicCard.next_review_date === 'string' && logicCard.next_review_date.length > 0
        ? h('span', { className: logicCard.review_overdue === true ? 'cwd-blocknote cwd-logicwarn' : 'cwd-blocknote' },
          `${t('desk.logicNextReview')} ${logicCard.next_review_date}${logicCard.review_overdue === true ? ` · ${t('desk.logicOverdue')}` : ''}`)
        : null),
    h('div', { className: 'cwd-logiconeliner', title: logicCard.one_liner ?? '' }, scrubInvisible(logicCard.one_liner ?? '')),
    Array.isArray(logicCard.checks) && logicCard.checks.length > 0
      ? h('div', { className: 'cwd-logicchecks' }, ...logicCard.checks.slice(0, 3).map((check, index) => h('div', { key: index, className: 'cwd-logiccheck' },
        h('span', { className: 'cwd-logiccheckname' }, scrubInvisible(check.statement ?? '')),
        h('span', null, check.threshold_text ?? ''),
        h('span', { className: 'cwd-logicchecklast' }, check.last === null || check.last === undefined
          ? t('desk.logicFresh.never')
          : `${check.last.value}${check.last.unit ?? ''} · ${String(check.last.as_of ?? '').slice(0, 10)} · ${check.last.label ?? ''}`),
        h('span', { className: 'cwd-logiccheckfresh' }, t(`desk.logicFresh.${check.freshness ?? 'never'}`)))))
      : h('div', { className: 'cwd-logicempty' }, t('desk.logicNoChecks')),
    Array.isArray(logicCard.recent_evidence) && logicCard.recent_evidence.length > 0
      ? h('div', { className: 'cwd-logicupdates' },
        h('div', { className: 'cwd-logicupdatestitle' }, t('desk.logicUpdates')),
        ...logicCard.recent_evidence.slice(0, 5).map((entry) => h('div', { key: entry.id, className: 'cwd-logicupdate' },
          h('span', { className: 'cwd-logicstancetag' }, t(`desk.logicStance.${entry.stance ?? 'neutral'}`)),
          h('span', { className: 'cwd-logicupdateclaim', title: entry.claim }, scrubInvisible(entry.claim ?? '')),
          h('span', { className: 'cwd-logicupdatedate' }, String(Number.isFinite(entry.as_of) ? new Date(entry.as_of).toISOString().slice(0, 10) : '').slice(5)),
          typeof entry.url === 'string' && entry.url.length > 0
            ? h('a', { href: entry.url, target: '_blank', rel: 'noreferrer' }, t('desk.logicViewSource'))
            : null,
          typeof entry.session_id === 'string' && entry.session_id.length > 0
            ? h('button', { type: 'button', className: 'cwd-textbtn', onClick: () => openSession(entry.session_id) }, t('desk.logicOpenSession'))
            : null)))
      : null,
    typeof logicData.watchlist?.in_watchlist === 'boolean' && logicData.watchlist.in_watchlist === false
      ? h('div', { className: 'cwd-logicempty' }, logicData.watchlist.anchored === false ? '该标的已不在自选股，逻辑仍在跟踪中' : '')
      : null,
    typeof openLogicPanel === 'function'
      ? h('button', {
        type: 'button', className: 'cwd-textbtn cwd-logicview',
        onClick: () => {
          try {
            const thscode = logicData?.thscode ?? current?.thscode
            if (typeof thscode === 'string' && thscode.length > 0) {
              const store = globalThis.sessionStorage
              if (store && typeof store.setItem === 'function') {
                store.setItem('capital-ips:pending-focus', JSON.stringify({ thscode, at: Date.now() }))
              }
            }
            openLogicPanel('capital-ips:ips')
          } catch { /* optional panel switch */ }
        },
      }, t('desk.logicView'))
      : h('div', { className: 'cwd-logicempty' }, t('desk.logicHint')))

  const detail = current === null
    ? h('div', { className: 'cwd-card' }, h('div', { className: 'cwd-empty' },
      h('div', { className: 'cwd-emptytitle' }, t('desk.selectHint')),
      h('p', { className: 'cwd-emptyhint' }, t('desk.selectHintBody'))))
    : h('div', { className: 'cwd-card' }, h('div', { className: 'cwd-detail' },
      h('div', { className: 'cwd-detailhead' },
        h('div', { style: { minWidth: 0 } },
          h('div', { className: 'cwd-detailname' },
            h('span', { className: 'cwd-detailtext', title: current.name }, scrubInvisible(current.name)),
            h(TypeTag, { assetType: current.asset_type, t })),
          h('div', { className: 'cwd-detailcode' }, current.thscode)),
        researchBlock),
      // The price row owns the right half of the header: two facts sit beside it instead of under it,
      // which is what buys both panes their height back.
      h('div', { className: 'cwd-quoterow' },
        h('div', { className: 'cwd-bigquote' },
          h('span', { className: 'cwd-bigprice' }, deskPriceText(detailQuote, detailPrecision)),
          h('span', { className: `cwd-bigpct ${deskToneOf(detailPct)}` }, deskPctText(detailPct)),
          h('span', {
            className: `cwd-bigchange ${deskToneOf(detailChange)}`,
            title: t('desk.changeValue'),
            'aria-label': `${t('desk.changeValue')} ${deskChangeText(detailChange, detailPrecision)}`,
          }, deskChangeText(detailChange, detailPrecision))),
        h('div', { className: 'cwd-meta' },
          h('div', { className: 'cwd-metaitem' }, h('div', { className: 'cwd-metalabel' }, t('desk.capturedAt')), h('div', { className: 'cwd-metavalue' }, detailAt)),
          // Holding is user-reported: show the entered weight, never a computed value.
          h('div', { className: 'cwd-metaitem' },
            h('div', { className: 'cwd-metalabel' }, t('holdingName')),
            h('div', { className: 'cwd-metavalue' }, current.holding === null || current.holding === undefined
              ? t('desk.holdingNone')
              : typeof current.holding.weight_pct === 'number' ? `${current.holding.weight_pct}%` : t('desk.holdingUnset'))))),
      logicBlock,
      h('div', { className: 'cwd-block cwd-block-chart' },
        h('div', { className: 'cwd-blockhead' },
          h('span', { className: 'cwd-blocktitle' }, t('desk.intraday')),
          trendStats),
        trendBody),
      klineBlock))

  const refreshBanner = error !== null ? error : (loadError !== null && items.length > 0 ? loadError : null)
  const refreshBannerText = refreshBanner === null
    ? ''
    : (refreshBanner.message ?? (refreshBanner === loadError ? t(`error.${loadError.code}`) : t(`error.${refreshBanner.code}`)))

  return h('div', { className: 'cwd-page' },
    h('div', { className: 'cwd-inner' },
      h('header', { className: 'cwd-head' },
        // The add action is the page's leading element: no title text competing for the left edge.
        h('button', { type: 'button', className: 'cwd-primary cwd-addhead', onClick: openAdd },
          h(IconPlusOutlineRegular, { size: 14, 'aria-hidden': 'true' }),
          h('span', null, t('desk.add'))),
        h('div', { className: 'cwd-headactions' },
          h('span', { className: 'cwd-updated' },
            `${t('desk.lastUpdate')} ${refreshedAt === null ? t('desk.notRefreshed') : formatTime(refreshedAt)}`),
          h('button', { type: 'button', className: 'cwd-refresh', disabled: refreshing, onClick: () => { void refresh() } },
            h(IconRefreshOutlineRegular, { size: 14 }),
            refreshing ? t('desk.refreshing') : t('desk.refresh')))),
      h('div', { className: 'cwd-body' },
        h('section', { className: 'cwd-card' },
          // The empty load-failure state owns its own message; a banner only adds to a non-empty list.
          refreshBanner === null ? null : h('div', { className: 'cwd-error', role: 'alert' },
            `${refreshBannerText}${error !== null && error.partial === true ? t('errorSuffix') : ''}`),
          actionError === null ? null : h('div', { className: 'cwd-notice cwd-notice-error', role: 'alert' },
            h('span', { className: 'cwd-notice-text' }, `${t('desk.actionFailed')} · ${t(`desk.action.${actionError.action}`)}：${actionErrorText(t, actionError)}`),
            h('button', { type: 'button', className: 'cwd-textbtn', 'aria-label': t('close'), onClick: () => model.dismissActionError() }, '×')),
          undoRemoval === null || undoRemoval === undefined ? null : h('div', { className: 'cwd-notice cwd-notice-info', role: 'status' },
            h('span', { className: 'cwd-notice-text' }, `${t('desk.removed')} ${scrubInvisible(undoRemoval.item.name)} (${undoRemoval.item.thscode})`),
            h('span', { className: 'cwd-notice-actions' },
              h('button', { type: 'button', className: 'cwd-textbtn', onClick: () => { void undoRemovedRow() } }, t('desk.undo')),
              h('button', { type: 'button', className: 'cwd-textbtn', 'aria-label': t('close'), onClick: () => model.dismissUndo() }, '×'))),
          h('div', { className: 'cwd-thead', role: 'row' },
            h('span', null, t('desk.colName')),
            h('span', { className: 'cwd-right' }, t('desk.colPrice')),
            h('span', { className: 'cwd-right' }, t('desk.colChange')),
            h('span', { className: 'cwd-right' }, t('desk.colAction'))),
          portfolioText === null ? null : h('div', { className: 'cwd-portfolio' }, portfolioText),
          listBody),
        h('aside', null, detail)),
      h(WatchlistAddModal, {
        open: addOpen,
        state,
        model,
        addingThscode,
        activeCode: addActiveCode,
        onActiveChange: setAddActiveCode,
        onClose: closeAdd,
        onAdd: (candidate) => { void submitAdd(candidate) },
        t,
      })))
}
function apply(ctx) {
  ctx.effect(installStyles, `${ENTRY_NAME}: styles`)
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), `${ENTRY_NAME}: dictionaries`)

  // One model per apply: the desk is the only consumer, so search/holding state
  // cannot leak between sessions or pages.
  const model = new WatchlistModel()
  ctx.effect(() => () => model.dispose(), `${ENTRY_NAME}: model`)

  // Desk shell: one sidebar entry + its main panel. Quotes, search/add, holding and
  // pin/remove all come from the host routes the old panel used; the page never
  // fetches anything they do not.
  const deskT = ctx.locale.bind(NS)
  /**
   * The 投研 block's session link is a navigation action, not a data read: the workspace service
   * may be absent (tests, minimal shells), so the call is optional and never throws into the page.
   */
  const openSession = (sessionId) => {
    try {
      ctx.get('uiWorkspace')?.openSession?.(sessionId)
    } catch {
      // Navigation is optional; the note and the todo list stay readable without it.
    }
  }
  const LOGIC_PANEL_SWITCH_METHODS = ['openPanel', 'openSidebarPanel', 'openWorkspacePanel', 'activatePanel', 'selectPanel', 'switchPanel', 'openMainPanel', 'setActivePanel', 'showPanel', 'focusPanel']
  const hasLogicPanelSwitch = () => {
    try {
      const workspace = ctx.get('uiWorkspace')
      if (workspace !== undefined && workspace !== null
        && LOGIC_PANEL_SWITCH_METHODS.some((name) => typeof workspace[name] === 'function')) return true
      const slots = ctx.slots
      return slots !== undefined && slots !== null
        && ['open', 'activate', 'select', 'show'].some((name) => typeof slots[name] === 'function')
    } catch {
      return false
    }
  }
  const openLogicPanel = (panelId) => {
    try {
      const workspace = ctx.get('uiWorkspace')
      for (const name of LOGIC_PANEL_SWITCH_METHODS) {
        if (typeof workspace?.[name] === 'function') {
          workspace[name](panelId)
          return
        }
      }
      for (const name of ['open', 'activate', 'select', 'show']) {
        if (typeof ctx.slots?.[name] === 'function') {
          ctx.slots[name](panelId)
          return
        }
      }
    } catch {
      // Host panel switching is optional; the summary stays readable.
    }
  }
  ctx.slots.inject('main', () => ctx.slots.register({
    name: 'main',
    key: DESK_PANEL_ID,
    locale: NS,
    inject: () => ({
      hooks: { model: model.state }, model, openSession,
      ...(hasLogicPanelSwitch() ? { openLogicPanel } : {}),
    }),
  }, WatchlistDeskPage))
  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: DESK_PANEL_ID,
    order: 12,
    group: SIDEBAR_GROUP,
    locale: NS,
    label: withSidebarGroup(() => deskT('desk.panel')),
  }, WatchlistDeskIcon))

  ctx.logger?.info?.(`${ENTRY_NAME}: 客户端半边已挂载（左侧栏自选股工作台）`)
}

exports.name = ENTRY_NAME
exports.inject = ['slots', 'locale']
exports.apply = apply
