/**
 * Client-side gates for `national-team/client.js`: the shipped bundle is executed in a vm with
 * only the two official shell modules stubbed, then the bar chart is rendered directly to pin the
 * hover readout (date / daily net / range cumulative / weekly note). A stale bundle fails here
 * because the component export and the tooltip text live in the build output, not in the source.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const source = readFileSync(join(ROOT, 'national-team', 'client.js'), 'utf8')

const NS = 'capital.nationalTeam'
const YI = 1e8
/** Five sessions: a big inflow, the matching outflow, an undisclosed day, then two small days. */
const CHART = {
  labels: ['2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-30'],
  net: [55.66 * YI, -82.56 * YI, null, 1.234 * YI, 0],
  cum: [55.66 * YI, -26.9 * YI, -26.9 * YI, -25.666 * YI, -25.666 * YI],
  weekly: false,
}
const VIEW = { left: 0, top: 0, width: 960, height: 480 }

let hookStore = []
let hookCursor = 0
const resetHooks = () => { hookStore = []; hookCursor = 0 }

const reactStub = {
  createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
  useEffect: () => {},
  useMemo: (factory) => factory(),
  useState: (initial) => {
    const index = hookCursor++
    if (!(index in hookStore)) hookStore[index] = initial
    return [hookStore[index], (next) => {
      hookStore[index] = typeof next === 'function' ? next(hookStore[index]) : next
    }]
  },
  useRef: (initial) => {
    const index = hookCursor++
    if (!(index in hookStore)) hookStore[index] = { current: initial }
    return hookStore[index]
  },
}

/** Whitelist mirrors the installed primitives export table; an unknown name must throw, not render nothing. */
function factoryRequire(name) {
  if (name === 'react') return reactStub
  if (name === '@deepseek-ai/dsh-client-ui-primitives') {
    const icon = () => ({ type: 'icon' })
    return {
      Menu: (props) => ({ type: 'Menu', props }),
      Modal: (props) => ({ type: 'Modal', props }),
      SegmentedControl: (props) => ({ type: 'SegmentedControl', props }),
      IconChevronDownOutlineRegular: icon,
      IconGaugeOutlineRegular: icon,
      IconRefreshOutlineRegular: icon,
    }
  }
  throw new Error(`客户端 bundle 不应在运行期 require("${name}")`)
}

function loadBundle() {
  let entry
  const appended = []
  const context = {
    window: { __ModuleLoader__: { load: (value) => { entry = value } } },
    document: {
      createElement: (tag) => ({ tag, style: {}, textContent: '', id: '', setAttribute() {}, remove() {} }),
      getElementById: () => null,
      head: { appendChild: (node) => appended.push(node) },
      body: {},
    },
    console,
    setTimeout,
    clearTimeout,
    fetch: async () => ({ ok: true, status: 200, text: async () => '{"ok":true,"data":{}}' }),
  }
  runInNewContext(source, context)
  assert.ok(entry, 'bundle 必须调用 window.__ModuleLoader__.load 登记模块')
  return { entry, appended }
}

/** Real apply() run against a capturing ctx, so dictionary text and the injected stylesheet are the shipped ones. */
function mount() {
  const { entry, appended } = loadBundle()
  const mod = entry.factory(factoryRequire)
  const dictionaries = {}
  const registrations = []
  mod.apply({
    effect: (factory) => factory(),
    locale: {
      register: (ns, dicts) => { dictionaries[ns] = dicts; return () => {} },
      bind: (ns) => (key) => dictionaries[ns]?.zh?.[key] ?? key,
    },
    slots: {
      inject: (seat, callback) => callback(),
      register: (declaration, component) => { registrations.push({ declaration, component }); return () => {} },
    },
    logger: { info: () => {} },
  })
  return { mod, dictionaries, registrations, css: appended.map((node) => node.textContent).join('') }
}

function renderChart(mod, props) {
  hookCursor = 0
  return mod.FlowCharts(props)
}

/** Invokes function components once so host nodes and their text are reachable. */
function expand(node) {
  let current = node
  while (current !== null && typeof current === 'object' && typeof current.type === 'function') {
    current = current.type({ ...current.props, children: current.props.children ?? current.children ?? [] })
  }
  return current
}

function walk(node, visit) {
  const current = expand(node)
  if (Array.isArray(current)) {
    for (const item of current) walk(item, visit)
    return
  }
  if (current === null || current === undefined || typeof current !== 'object') return
  visit(current)
  walk(current.props?.children ?? current.children ?? [], visit)
}

function classNodes(tree, name) {
  const found = []
  walk(tree, (node) => {
    if (typeof node.props?.className === 'string' && node.props.className.split(' ').includes(name)) found.push(node)
  })
  return found
}

function textOf(node) {
  const current = expand(node)
  if (current === null || current === undefined || typeof current === 'boolean') return ''
  if (typeof current === 'string' || typeof current === 'number') return String(current)
  if (Array.isArray(current)) return current.map(textOf).join(' ')
  return textOf(current.props?.children ?? current.children ?? [])
}

const mounted = mount()
const t = (key) => mounted.dictionaries[NS].zh[key] ?? key

test('侧栏入口按宿主 0.4 契约注册 id/order/标签（无分组）', () => {
  const side = mounted.registrations.find(({ declaration }) => declaration.name === 'sidebar.panellist')
  assert.ok(side, '必须注册 sidebar.panellist')
  assert.equal(side.declaration.id, 'capital-national-team')
  assert.equal(side.declaration.order, 13)
  assert.equal('group' in side.declaration, false, '宿主 0.4 移除侧栏分组，不再传 group')
  assert.equal(side.declaration.label.sidebarGroup, undefined)
  assert.equal(side.declaration.label(), t('panel'))
})

/** Renders the chart, wires the wrapper ref to a fixed viewport box, and returns the hover helpers. */
function chartWithHover(mod, chart = CHART) {
  resetHooks()
  const tree = renderChart(mod, { chart, t })
  const wrap = classNodes(tree, 'cnt-chartwrap')[0]
  assert.ok(wrap, '图组必须包一层相对定位容器（提示框以它为坐标系）')
  wrap.props.ref.current = { getBoundingClientRect: () => VIEW }
  const count = chart.labels.length
  const hits = classNodes(tree, 'cnt-hit')
  assert.equal(hits.length, count * 2, '每日 / 累计两幅图各自都要有整列热区')
  return {
    // plot 0 = 每日柱图, plot 1 = 累计折线：两边都能起悬停，且指向同一天。
    hover: (index, point, plot = 0) => hits[index + plot * count].props.onMouseMove(point),
    render: () => renderChart(mod, { chart, t }),
  }
}

test('客户端 bundle：登记 id、导出 apply 与可渲染的柱图组件', () => {
  const { entry } = loadBundle()
  assert.equal(entry.id, '@v587d/national-team')
  const mod = entry.factory(factoryRequire)
  assert.equal(mod.name, 'capital-national-team')
  assert.deepEqual([...mod.inject].sort(), ['locale', 'slots'])
  assert.equal(typeof mod.apply, 'function')
  assert.equal(typeof mod.FlowCharts, 'function', '改完源码必须重建 client.js（图组组件来自构建产物）')
})

test('悬停柱体：提示框给日期、当日净额与区间累计', () => {
  const { mod } = mount()
  const view = chartWithHover(mod)
  view.hover(1, { clientX: 250, clientY: 60 })
  const tree = view.render()
  const tip = classNodes(tree, 'cnt-tip')[0]
  assert.ok(tip, '鼠标移到柱体上必须出现提示框')
  assert.equal(tip.props['aria-hidden'], 'true', '提示框是视觉复述，不得进无障碍树')
  assert.equal(tip.props.style.left, '250.0px')
  assert.equal(tip.props.style.top, '60.0px')
  assert.equal(tip.props['data-side'], 'start', '左半区提示框放指针右侧')
  assert.equal(tip.props['data-vert'], 'below', '靠近顶部时提示框翻到下方')
  const text = textOf(tip)
  assert.ok(text.includes('2026-11-25'), `提示框缺少日期：${text}`)
  assert.ok(text.includes('净申赎'), `提示框缺少当日净额标签：${text}`)
  assert.ok(text.includes('-82.56'), `提示框净额应为 -82.56 亿元：${text}`)
  assert.ok(text.includes('区间累计'), `提示框缺少累计标签：${text}`)
  assert.ok(text.includes('-26.90'), `提示框累计应为 -26.90 亿元：${text}`)
  assert.equal(classNodes(tree, 'cnt-weektag').length, 0, '按日序列不该出现周聚合标记')
  assert.equal(classNodes(tree, 'cnt-bandhover').length, 2, '两幅图都要给出悬停列高亮')
  assert.equal(classNodes(tree, 'cnt-cross').length, 2, '两幅图共用同一条准线')
})

test('两幅图联动：在累计图上悬停，柱图同样定位到同一天', () => {
  const { mod } = mount()
  const view = chartWithHover(mod)
  view.hover(3, { clientX: 600, clientY: 300 }, 1)
  const tree = view.render()
  const tip = classNodes(tree, 'cnt-tip')[0]
  assert.ok(tip, '在累计图上悬停同样要出提示框')
  assert.ok(textOf(tip).includes('2026-11-27'), `提示框应指向同一天：${textOf(tip)}`)
  const band = classNodes(tree, 'cnt-bandhover')
  assert.equal(band.length, 2, '两幅图的同一天都要高亮')
  assert.equal(band[0].props.x, band[1].props.x, '两幅图的高亮列必须对齐同一天')
  assert.equal(classNodes(tree, 'cnt-dot-hover').length, 1, '累计图上要标出当天累计值的点')
})

test('悬停柱体：贴右边与下半区时提示框翻转，不越出图表', () => {
  const { mod } = mount()
  const view = chartWithHover(mod)
  view.hover(4, { clientX: 900, clientY: 180 })
  const tip = classNodes(view.render(), 'cnt-tip')[0]
  assert.equal(tip.props['data-side'], 'end', '右半区提示框放指针左侧')
  assert.equal(tip.props['data-vert'], 'above', '下方空间足够时提示框放指针上方')
})

test('悬停柱体：缺口日显示 —，周聚合补「周合计」说明', () => {
  const { mod } = mount()
  const gap = chartWithHover(mod)
  gap.hover(2, { clientX: 400, clientY: 80 })
  const gapTip = classNodes(gap.render(), 'cnt-tip')[0]
  assert.ok(textOf(gapTip).includes('—'), '未披露日必须打印破折号，不能补 0')

  const weekly = chartWithHover(mod, { ...CHART, weekly: true })
  weekly.hover(3, { clientX: 600, clientY: 80 })
  const weeklyTip = classNodes(weekly.render(), 'cnt-tip')[0]
  assert.ok(textOf(weeklyTip).includes('周合计'), `周聚合提示必须标明口径：${textOf(weeklyTip)}`)
  assert.equal(classNodes(weekly.render(), 'cnt-weektag').length, 1, '周聚合时要在柱图子标题上标出')
})

test('悬停柱体：移出图表后提示框消失（状态不残留）', () => {
  const { mod } = mount()
  resetHooks()
  const tree = renderChart(mod, { chart: CHART, t })
  const wrap = classNodes(tree, 'cnt-chartwrap')[0]
  wrap.props.ref.current = { getBoundingClientRect: () => VIEW }
  classNodes(tree, 'cnt-hit')[0].props.onMouseMove({ clientX: 100, clientY: 100 })
  assert.equal(classNodes(renderChart(mod, { chart: CHART, t }), 'cnt-tip').length, 1)
  wrap.props.onMouseLeave()
  assert.equal(classNodes(renderChart(mod, { chart: CHART, t }), 'cnt-tip').length, 0)
})

test('总览按结论、分指数、ETF、趋势排序，区间使用宿主分段控件', () => {
  const { mod } = mount()
  resetHooks()
  const data = {
    asOf: '2026-11-30',
    basis: 'close',
    series: { dates: CHART.labels, net: CHART.net, cum: CHART.cum },
    direction: {
      net: 2e9,
      buy: 2e9,
      sell: 0,
      breadth: { inflow: 5, outflow: 15, flat: 0, total: 20 },
      strength: { ratio: 0.6, label: '中性' },
      persistence: { sign: 1, days: 1 },
      divergence: [
        { index: '沪深300', flow: 2e9, indexChgPct: -0.85, aligned: false },
        { index: '上证50', flow: -1e9, indexChgPct: 0.3, aligned: false },
      ],
    },
    groups: [],
    etfs: [],
    range: { from: '2026-08-26', to: '2026-11-30', days: 63 },
  }
  const changes = []
  const tree = mod.Overview({ data, range: '3m', onRangeChange: (id) => changes.push(id), onOpenEtf: () => {}, t })
  const titles = classNodes(tree, 'cnt-cardtitle').map(textOf)
  assert.deepEqual(titles, ['集中在哪些指数', 'ETF 明细', '净申赎（单位：亿元，截至 2026-11-30）', '近一年极端日'])
  const order = []
  walk(tree, (node) => {
    for (const name of ['cnt-groupcard', 'cnt-etfcard', 'cnt-flowcard']) {
      if (typeof node.props?.className === 'string' && node.props.className.split(' ').includes(name)) order.push(name)
    }
  })
  assert.deepEqual(order, ['cnt-groupcard', 'cnt-etfcard', 'cnt-flowcard'], '主流程先于趋势图')
  assert.equal(classNodes(tree, 'cnt-statcard').length, 4, '方向金额升入主卡，辅助卡保留强度/广度/持续性/背离')
  assert.ok(textOf(classNodes(tree, 'cnt-summaryvalue')[0]).includes('当日净申购 20.00 亿元'))
  assert.ok(textOf(classNodes(tree, 'cnt-summarydate')[0]).includes('2026-11-30'), '结论卡右上角要写明金额所指的份额日')
  assert.deepEqual(classNodes(tree, 'cnt-subtitle').map(textOf), ['每日净申赎', '累计净申赎'])
  assert.equal(classNodes(tree, 'cnt-cardnote').length, 0, '图卡头不重复区间起止 / 交易日说明')
  const flow = classNodes(tree, 'cnt-flowcard')[0]
  const head = classNodes(flow, 'cnt-cardhead')[0]
  const kids = (head.children ?? []).map(expand)
  const hasClass = (node, name) => typeof node?.props?.className === 'string' && node.props.className.split(' ').includes(name)
  assert.ok(hasClass(kids[kids.length - 1], 'cnt-rangecontrol'), '区间控件位于图卡右上角')
  for (const svg of classNodes(tree, 'cnt-chartsvg')) {
    const text = textOf(svg)
    assert.equal(text.includes('亿元'), false, `图内不重复轴单位：${text}`)
    assert.equal(text.includes('截至'), false, `图内不重复截止日：${text}`)
  }
  const controls = []
  walk(tree, (node) => { if (node.type === 'SegmentedControl') controls.push(node) })
  assert.equal(controls.length, 1)
  assert.equal(controls[0].props.value, '3m')
  assert.deepEqual(Array.from(controls[0].props.options, (option) => option.label), ['近3个月', '近6个月', '近一年'])
  controls[0].props.onChange('1y')
  assert.deepEqual(changes, ['1y'])
  const panels = classNodes(flow, 'cnt-chartbody')
  assert.equal(panels.length, 3, '每个分段 tab 都有对应 panel')
  for (const option of controls[0].props.options) {
    const panel = panels.find((node) => node.props.id === `cnt-flow-range-${option.value}-panel`)
    assert.ok(panel, `缺少 ${option.value} panel`)
    assert.equal(panel.props.role, 'tabpanel')
    assert.equal(panel.props.hidden, option.value !== '3m')
  }
  assert.equal(classNodes(tree, 'cnt-pill').length, 0)
  const divergenceText = textOf(classNodes(tree, 'cnt-statcard').at(-1))
  assert.ok(divergenceText.includes('有'), `背离卡应显示「有」：${divergenceText}`)
  assert.ok(divergenceText.includes('沪深300 -0.85% · 净申购 · 共 2 组背离'), `背离卡文案错：${divergenceText}`)
  const hintButtons = classNodes(tree, 'cnt-hintbtn')
  assert.equal(hintButtons.length, 10, '主结论 + 四张辅助卡 + 四个单只列说明 + 极端日说明')
  assert.deepEqual(hintButtons.map(textOf), Array(10).fill('?'))
  const rules = hintButtons.map((button) => button.props['aria-label'])
  assert.ok(rules[0].includes('252 个交易日') && rules[0].includes('日均') && rules[0].includes('合计规模'), rules[0])
  assert.ok(rules[0].includes('不复权收盘价'), rules[0])
  assert.equal(rules[0].includes('bp'), false)
  assert.ok(rules[1].includes('前 20 个交易日'), rules[1])
  assert.ok(rules[2].includes('不是金额占比'), rules[2])
  assert.ok(rules[3].includes('120 个交易日'), rules[3])
  assert.ok(rules[4].includes('不统一用沪深300'), rules[4])
  assert.ok(rules[5].includes('上一交易日份额'), rules[5])
  assert.ok(rules[6].includes('历史成交额'), rules[6])
  assert.ok(rules[7].includes('2025 年报'), rules[7])
  assert.ok(rules[8].includes('基金单位净值') && rules[8].includes('二级'), rules[8])
  assert.equal(classNodes(tree, 'cnt-cardhead-table').length, 2, '分指数表与 ETF 明细表各一个')
  const headers = []
  walk(tree, (node) => { if (node.type === 'th') headers.push(node) })
  const headerTexts = headers.map(textOf)
  assert.ok(headerTexts.some((text) => text.includes('份额变动(亿份)')), headerTexts.join(' | '))
  assert.equal(headerTexts.some((text) => text.includes('Δ份额')), false)
  const flowIndex = headers.findIndex((th) => th.props['aria-sort'] !== undefined && textOf(th).includes('流入率(%)'))
  assert.ok(flowIndex >= 0, `缺少可排序流入率列：${headerTexts.join(' | ')}`)
  assert.ok(hasClass(expand(headers[flowIndex].children[0]), 'cnt-hint'), '流入率说明保持在排序标签左侧')
  const leftHeaders = (slice) => slice.filter((th) => th.props.className === 'cnt-thleft').length
  const etfHeaders = []
  walk(classNodes(tree, 'cnt-etfcard')[0], (node) => { if (node.type === 'th') etfHeaders.push(node) })
  assert.equal(leftHeaders(headers.slice(0, 9)), 1, '分指数只有指数列左对齐')
  assert.equal(leftHeaders(etfHeaders), 4, 'ETF 的代码/简称/指数/持仓文字列左对齐')
})

test('详情页保留区间切换：同样三颗 tab，选中项跟随当前区间', () => {
  const { mod } = mount()
  resetHooks()
  const detail = {
    name: '沪深300ETF',
    index: '沪深300',
    dates: ['2026-11-27', '2026-11-30'],
    shares: [3.1 * 1e10, 3.2 * 1e10],
    close: [4.1, 4.2],
    index: [4500, 4510],
    deltaShares: [null, 1e9],
    net: [null, 4.2e9],
    latest: { shares: 3.2e10, net: 4.2e9, flowRatePct: 3.2, asOf: '2026-11-30' },
  }
  const changes = []
  const tree = mod.DetailView({
    selected: '510300',
    series: { status: 'ready', data: detail },
    onBack: () => {},
    onRetry: () => {},
    range: '6m',
    onRangeChange: (id) => changes.push(id),
    t,
  })
  const controls = []
  walk(tree, (node) => { if (node.type === 'SegmentedControl') controls.push(node) })
  assert.equal(controls.length, 1)
  assert.deepEqual(Array.from(controls[0].props.options, (option) => option.label), ['近3个月', '近6个月', '近一年'])
  assert.equal(controls[0].props.value, '6m', '详情页应高亮当前区间')
  controls[0].props.onChange('3m')
  assert.deepEqual(changes, ['3m'])
  const panels = classNodes(tree, 'cnt-detailpanel')
  assert.equal(panels.length, 3, '详情页每个分段 tab 都有对应 panel')
  for (const option of controls[0].props.options) {
    const panel = panels.find((node) => node.props.id === `cnt-detail-range-${option.value}-panel`)
    assert.ok(panel, `详情缺少 ${option.value} panel`)
    assert.equal(panel.props.role, 'tabpanel')
    assert.equal(panel.props.hidden, option.value !== '6m')
  }
  // 详情页头不再重复「截至」：页头已经有全局数据截止日。
  assert.equal(classNodes(tree, 'cnt-detailmeta').length, 0, '详情页不再显示「截至」字段')
  assert.ok(textOf(classNodes(tree, 'cnt-detailtitle')[0]).includes('沪深300'), '跟踪指数保留在标题行')
  assert.equal(textOf(tree).includes('截至'), false, '详情页不得再出现「截至」')
  assert.equal(source.includes('detail.asOf'), false, '`detail.asOf` 文案应已删除')
})

test('口径与免责：点击打开宿主弹层，关闭后焦点返回触发器', () => {
  const { mod } = mount()
  resetHooks()
  const render = () => {
    hookCursor = 0
    return mod.BasisNote({ t })
  }
  const tree = render()
  const button = classNodes(tree, 'cnt-basisbtn')[0]
  assert.ok(textOf(button).includes('口径与免责'), textOf(button))
  assert.equal(button.props['aria-expanded'], 'false')
  assert.equal(button.props['aria-haspopup'], 'dialog')
  assert.ok(button.props['aria-label'].includes('份额来自交易所官方披露'))
  assert.equal(classNodes(tree, 'cnt-basispanel').length, 0, '四段全文默认收起')
  let focused = false
  button.props.ref.current = { focus: () => { focused = true } }
  button.props.onClick()
  const opened = render()
  assert.equal(classNodes(opened, 'cnt-basisbtn')[0].props['aria-expanded'], 'true')
  const panel = classNodes(opened, 'cnt-basispanel')[0]
  assert.ok(panel, '点击后显示完整口径')
  assert.equal(panel.props['aria-hidden'], undefined, '弹层正文必须进入无障碍树')
  assert.equal(classNodes(panel, 'cnt-basissection').length, 5)
  const text = textOf(panel)
  for (const needle of ['份额来自交易所官方披露', '估算口径', '持仓说明', '三层数据', 'L1 实名', '免责', '不构成投资建议']) {
    assert.ok(text.includes(needle), `面板缺「${needle}」：${text}`)
  }
  const modals = []
  walk(opened, (node) => { if (node.type === 'Modal') modals.push(node) })
  assert.equal(modals.length, 1, '必须使用宿主 Modal')
  assert.equal(modals[0].props.closeLabel, '关闭')
  modals[0].props.onClose()
  assert.equal(classNodes(render(), 'cnt-basispanel').length, 0)
  assert.equal(focused, true, '关闭后焦点回触发器')
  assert.equal(source.includes('cnt-footer'), false)
})

test('字典：提示框文案中英齐备，样式已注入', () => {
  const { dictionaries, css } = mount()
  const { zh, en } = dictionaries[NS]
  for (const key of ['tip.net', 'tip.cum', 'tip.week', 'hint.flowRate', 'hint.close', 'footer.trigger']) {
    assert.equal(typeof zh[key], 'string', `中文缺 ${key}`)
    assert.equal(typeof en[key], 'string', `英文缺 ${key}`)
  }
  for (const rule of ['.cnt-chartwrap', '.cnt-chartscroll', '.cnt-chartselection', '.cnt-hit', '.cnt-tip', '.cnt-bandhover', '.cnt-rangecontrol', '.cnt-flowplot', '.cnt-subhead', '.cnt-cross', '.cnt-dot-hover', '.cnt-hintbtn', '.cnt-hintbody', '.cnt-weektag', '.cnt-cardhead-table', '.cnt-basisbtn', '.cnt-basispanel']) {
    assert.ok(css.includes(rule), `注入的样式表缺 ${rule}`)
  }
  assert.equal(css.includes('cnt-pill'), false, '页头下拉胶囊的样式应已删除')
  // Regression: the readout must size to its content — a squeezed box wrapped 「区间累计」 onto two lines.
  assert.match(css, /\.cnt-tip \{[^}]*width: max-content/, '提示框必须按内容定宽')
  assert.match(css, /\.cnt-tip \{[^}]*white-space: nowrap/, '提示框每行不许折行')
  assert.equal(css.includes('.cnt-hint:focus-within .cnt-hintbody'), false, 'Esc 关闭后焦点样式不能重新打开气泡')
  assert.match(css, /\.cnt-basisbtn \{[^}]*height: 34px/, '口径按钮跟宿主 34px 控件尺寸')
  assert.match(css, /\.cnt-back \{[^}]*height: 34px/, '返回按钮跟宿主 34px 控件尺寸')
  // Regression: 结论行的气泡曾经没有定位祖先，悬停看到的是空白。
  assert.match(css, /\.cnt-hint \{[^}]*position: relative/, '每个「?」自己就是气泡的定位锚点')
  assert.match(css, /\.cnt-summary \.cnt-hintbody \{[^}]*right: 0/, '结论行气泡右对齐、向左展开，不撑出横向滚动')
  assert.match(css, /\.cnt-statcard \.cnt-hint, \.cnt-table th \.cnt-hint \{[^}]*position: static/, '卡片与表头的气泡仍锚在自己的容器上')
  assert.equal(css.includes('cnt-notedays'), false, '区间说明与它的定宽槽都应已删除')
  assert.equal(css.includes('cnt-footer'), false, '页脚样式应随整块说明一起删除')
  assert.ok(css.includes('.cnt-hint[data-open="true"] .cnt-hintbody'), '触屏点选也能展开规则气泡')
  assert.match(css, /\.cnt-hintbtn::after \{[^}]*inset: -5px/, '小型说明按钮扩大有效命中区域')
  assert.match(css, /\.cnt-table-wide th:first-child[^}]*position: sticky/, '宽表横滚时固定代码列')
  assert.match(css, /\.cnt-flowwrap, \.cnt-detailchartwrap \{[^}]*min-width: 720px/, '窄屏图表局部横滚而非缩小全部文字')
  assert.match(css, /\.cnt-cardsub \{[^}]*white-space: normal/, '关键副行不再强制单行省略')
  assert.match(css, /\.cnt-table th \.cnt-hintbody \{[^}]*right: 0/, '表头提示气泡要靠表头右侧展开')
  assert.match(css, /\.cnt-cardhead-table \{[^}]*padding-left: 10px/, '表卡标题左侧留白必须与首列 10px 对齐')
  // 排序箭头若占宽度，右对齐的表头就会比下面的数字左偏 13px。
  assert.match(css, /\.cnt-sortmark \{[^}]*position: absolute/, '排序箭头必须绝对定位，不占表头宽度')
  assert.match(css, /\.cnt-table th \{[^}]*position: relative/, '箭头以表头单元格为定位基准')
})

test('用户可见文案不带工程 / 路线图用语', () => {
  for (const word of ['P1', 'P2', 'P3', '宿主', '量纲', '回补', 'TODO', 'fixture', 'contract']) {
    assert.equal(source.includes(word), false, `客户端文案泄漏内部用语：${word}`)
  }
})

test('提示框不教人用：图例里没有「悬停…」一类说明', () => {
  assert.equal(source.includes('cnt-legendhint'), false, '交互说明类文案不得出现在图例')
  assert.equal(source.includes('hoverHint'), false, '图例不再挂操作引导')
})

// ── P2：底仓、分位、数据状态、矩阵 ─────────────────────────────────────────────

const P2_DIRECTION = {
  net: -13.62 * YI,
  buy: 12.345 * YI,
  sell: -25.967 * YI,
  net5: 82.4 * YI,
  net20: 152.4 * YI,
  avg20: 7.62 * YI,
  breadth: { inflow: 3, outflow: 17, flat: 0, total: 20 },
  strength: { ratio: 0.42, label: '偏弱' },
  persistence: { sign: -1, days: 1 },
  divergence: [],
  percentile: {
    net: { pct: 0.021, n: 251 },
    cum5: { pct: 0.94, n: 247 },
    cum20: { pct: 0.88, n: 232 },
  },
  bp20: 12.4,
}

const P2_HOLDERS = {
  status: 'ready',
  data: {
    available: true,
    reason: null,
    anchorReport: '2025-12-31',
    asOf: '2025-12-31',
    institutionsAsOf: '2026-06-30',
    coverage: { n: 20, total: 20, missing: [] },
    entries: [{
      code: '510300',
      name: '300ETF',
      index: '沪深300',
      reports: [
        { report: '2024-12-31', investShare: null, assetShare: null, holdShare: 65e9, totalShare: 80e9, pct: 81.25, pctSource: 'total_share' },
        { report: '2025-12-31', investShare: 35.65e9, assetShare: 37.86e9, holdShare: 73.513073833e9, totalShare: 88.83e9, pct: 82.76, pctSource: 'total_share' },
      ],
      institutions: { asOf: '2026-06-30', insPositionPct: 42 },
      current: { asOf: '2026-12-03', totalShare: 55.7e9, pct: null, anchored: false, note: 'total_share_below_anchor', reductionFloorShares: 17.813073833e9 },
      explain: { deltaHoldShare: 8.51e9, deltaTotalShare: 8.83e9, value: 96.4, meaningful: true, note: null },
    }],
  },
}

function p2Overview(mod, overrides = {}) {
  resetHooks()
  const data = {
    asOf: '2026-12-03',
    quoteAsOf: '2026-12-03',
    series: { dates: CHART.labels, net: CHART.net, cum: CHART.cum },
    direction: P2_DIRECTION,
    groups: [],
    etfs: [{
      code: '510300',
      name: '300ETF',
      index: '沪深300',
      shares: 55.7e9,
      deltaShares: -1.97e9,
      net: -8.256e9,
      flowRatePct: -3.5,
      scale: 232.9e9,
      amount: 4.1e9,
      close: 4.183,
      chgPct: -1.2,
      holder: { report: '2025-12-31', share: 73.513073833e9, ratePct: 82.76, currentPct: null, anchored: false, note: 'total_share_below_anchor' },
      percentile: { net: { pct: 0.5, n: 100 }, cum5: { pct: 0.5, n: 96 }, cum20: { pct: 0.5, n: 81 } },
      gap: false,
    }],
    matrix: {
      dates: ['2026-12-02', '2026-12-03'],
      codes: ['510300', '510050'],
      net: [[1e9, -2e9], [null, 3e9]],
    },
    range: { from: '2026-09-01', to: '2026-12-03', days: 63 },
    ...overrides,
  }
  return mod.Overview({
    data,
    range: '3m',
    onRangeChange: () => {},
    onOpenEtf: () => {},
    holders: P2_HOLDERS,
    status: { lastSyncAt: Date.parse('2026-12-04T08:30:00+08:00'), gaps: [{ code: '510300', date: '2026-12-02', reason: 'fetch_failed' }], revisions: 2, anomalies: [{ market: 'SH', date: '2026-12-03', reason: 'frozen_shares' }] },
    t: (key) => key,
  })
}

test('P2 结论行：方向 + 20 日累计与日均 + 占池规模 + 分位样本，一次讲清', () => {
  const { mod, dictionaries } = mount()
  const tree = p2Overview(mod)
  const summary = classNodes(tree, 'cnt-summarytext')[0]
  assert.ok(summary, '结论行必须有内容')
  // 这一条用真实字典渲染：结论行是给用户看的事实句，不能把 key 漏出来。
  const t = (key) => dictionaries[NS].zh[key] ?? key
  const rendered = textOf(expand(mod.Overview({
    data: { asOf: '2026-12-03', direction: P2_DIRECTION, series: { dates: [], net: [], cum: [] }, groups: [], etfs: [] },
    range: '3m',
    onRangeChange: () => {},
    onOpenEtf: () => {},
    holders: null,
    status: null,
    t,
  })))
  assert.ok(rendered.includes('当日净赎回 13.62 亿元'), `结论行缺方向与量级：${rendered}`)
  // 日均让「今天这笔」有参照：13.62 亿 vs 20 日日均 7.62 亿，读者才知道量级。
  assert.ok(rendered.includes('近 20 个交易日累计 +152.40 亿元（日均 +7.62 亿元）'), `结论行缺 20 日累计与日均：${rendered}`)
  assert.ok(rendered.includes('相当于这 20 只 ETF 合计规模的 0.12%'), `结论行缺占池规模比例：${rendered}`)
  assert.ok(rendered.includes('在近一年 232 个可比交易日中处于 88% 分位'), `结论行缺分位与样本数：${rendered}`)
  assert.equal(rendered.includes('bp'), false, '结论行讲百分比，不用万分之一单位')
  assert.equal(rendered.includes('建议'), false, '结论行只陈述事实，不给建议')
})

test('P2 数据状态条：同步时间、缺口、修订、自检异常、成交额快照日', () => {
  const { mod, dictionaries } = mount()
  const t = (key) => dictionaries[NS].zh[key] ?? key
  const tree = expand(mod.Overview({
    data: { asOf: '2026-12-03', quoteAsOf: '2026-12-02', direction: P2_DIRECTION, series: { dates: [], net: [], cum: [] }, groups: [], etfs: [] },
    range: '3m',
    onRangeChange: () => {},
    onOpenEtf: () => {},
    holders: null,
    status: { lastSyncAt: Date.parse('2026-12-04T08:30:00+08:00'), gaps: [{}, {}], revisions: 2, anomalies: [{ market: 'SH', date: '2026-12-03', reason: 'frozen_shares' }] },
    t,
  }))
  const text = textOf(classNodes(tree, 'cnt-datastatus')[0])
  assert.ok(text.includes('最近成功更新'), `状态条缺最近更新时间：${text}`)
  assert.ok(text.includes('缺口 2 条'), `状态条缺缺口数：${text}`)
  assert.ok(text.includes('已修订 2 处'), `状态条缺修订数：${text}`)
  assert.ok(text.includes('沪市 份额连续两日未变'), `状态条缺份额自检：${text}`)
  assert.ok(text.includes('成交额快照 2026-12-02'), `成交额跨日时要标快照日：${text}`)
})

test('P2 单只表：成交额列有提示，汇金持仓只给年报持股，锚定有效时不给当日占比', () => {
  const { mod, dictionaries } = mount()
  const t = (key) => dictionaries[NS].zh[key] ?? key
  const tree = expand(mod.Overview({
    data: {
      asOf: '2026-12-03',
      quoteAsOf: '2026-12-03',
      direction: P2_DIRECTION,
      series: { dates: [], net: [], cum: [] },
      groups: [],
      etfs: [{
        code: '510300', name: '300ETF', index: '沪深300', shares: 55.7e9, deltaShares: -1.97e9, net: -8.256e9,
        flowRatePct: -3.5, scale: 232.9e9, amount: 4.1e9, close: 4.183, chgPct: -1.2,
        holder: { report: '2025-12-31', share: 73.513073833e9, ratePct: 82.76, currentPct: 82.8, anchored: true, note: null },
        percentile: null,
        gap: false,
      }],
      matrix: null,
    },
    range: '3m',
    onRangeChange: () => {},
    onOpenEtf: () => {},
    holders: null,
    status: null,
    t,
  }))
  const row = textOf(classNodes(tree, 'cnt-etfrow')[0])
  assert.ok(row.includes('735.13 亿份'), `汇金持仓缺年报持股：${row}`)
  assert.equal(row.includes('82.80%'), false, '当日总份额占比已弃用，避免跨日期混算')
  assert.equal(classNodes(tree, 'cnt-broken').length, 0, '锚定有效时不该出现减持标记')
})

test('P2 单只表：当日总份额低于年报持仓时只给「至少减持」下限', () => {
  const { mod, dictionaries } = mount()
  const t = (key) => dictionaries[NS].zh[key] ?? key
  const tree = expand(mod.Overview({
    data: {
      asOf: '2026-12-03',
      direction: P2_DIRECTION,
      series: { dates: [], net: [], cum: [] },
      groups: [],
      etfs: [{
        code: '510300', name: '300ETF', index: '沪深300', shares: 55.7e9, deltaShares: null, net: null, flowRatePct: null,
        scale: null, close: null, chgPct: null, amount: null, percentile: null, gap: false, asOf: '2026-12-03',
        holder: { report: '2025-12-31', share: 73.513073833e9, ratePct: 82.76, currentPct: null, anchored: false, note: 'total_share_below_anchor', reductionFloorShares: 17.813073833e9 },
      }],
      matrix: null,
    },
    range: '3m',
    onRangeChange: () => {},
    onOpenEtf: () => {},
    status: null,
    t,
  }))
  const row = textOf(classNodes(tree, 'cnt-etfrow')[0])
  assert.ok(row.includes('至少减持 178.13 亿份'), `缺减持下限：${row}`)
  assert.equal(classNodes(tree, 'cnt-broken').length, 1)
  assert.equal(row.includes('必然'), false, '不再用「必然已减持」的措辞')
})

test('底仓不放在总览：总览只留一句静态值说明，明细见单只详情', () => {
  const { mod, dictionaries } = mount()
  const t = (key) => dictionaries[NS].zh[key] ?? key
  const tree = expand(mod.Overview({
    data: { asOf: '2026-12-03', quoteAsOf: null, direction: P2_DIRECTION, series: { dates: [], net: [], cum: [] }, groups: [], etfs: [], matrix: null },
    range: '3m',
    onRangeChange: () => {},
    onOpenEtf: () => {},
    status: null,
    t,
  }))
  const titles = classNodes(tree, 'cnt-cardtitle').map(textOf)
  assert.equal(titles.includes('汇金底仓与机构占比'), false, '总览不再放底仓表')
  assert.ok(textOf(tree).includes('汇金底仓为 2025 年报静态值'), '总览要说明底仓是静态值')
})

test('P2 底仓不可用：缺密钥时单只详情说明原因，不冒 0', () => {
  const { mod, dictionaries } = mount()
  resetHooks()
  const t = (key) => dictionaries[NS].zh[key] ?? key
  const tree = expand(mod.DetailView({
    selected: '510300',
    series: { status: 'ready', data: { code: '510300', name: '300ETF', index: '沪深300', dates: [], shares: [], close: [], index: [], deltaShares: [], net: [], latest: null } },
    onBack: () => {},
    onRetry: () => {},
    range: '3m',
    onRangeChange: () => {},
    holders: { status: 'ready', data: { available: false, reason: 'credential_missing', entries: [] } },
    t,
  }))
  const text = textOf(tree)
  assert.ok(text.includes('未配置 Fuyao 密钥'), `缺密钥要给配置说明：${text}`)
  assert.equal(text.includes('735.13'), false, '缺密钥时不能显示任何底仓数字')
})

test('P2 底仓：某只基金不在汇金前十名时，单只详情说明未披露，而不是留空', () => {
  const { mod, dictionaries } = mount()
  resetHooks()
  const t = (key) => dictionaries[NS].zh[key] ?? key
  const tree = expand(mod.DetailView({
    selected: '515330',
    series: { status: 'ready', data: { code: '515330', name: '天弘300', index: '沪深300', dates: [], shares: [], close: [], index: [], deltaShares: [], net: [], latest: null } },
    onBack: () => {},
    onRetry: () => {},
    range: '3m',
    onRangeChange: () => {},
    holders: P2_HOLDERS,
    t,
  }))
  assert.ok(textOf(tree).includes('没有汇金底仓数据'), textOf(tree))
})

test('P2 缺口面板：列出代码、日期与原因', () => {
  const { mod, dictionaries } = mount()
  const t = (key) => dictionaries[NS].zh[key] ?? key
  const tree = expand(mod.Overview({
    data: { asOf: '2026-12-03', direction: P2_DIRECTION, series: { dates: [], net: [], cum: [] }, groups: [], etfs: [], matrix: null },
    range: '3m',
    onRangeChange: () => {},
    onOpenEtf: () => {},
    holders: null,
    status: { gaps: [{ code: '510300', date: '2026-12-02', reason: 'fetch_failed' }, { code: '*', date: '2026-12-01', reason: 'no_snapshot' }], anomalies: [] },
    t,
  }))
  const text = textOf(tree)
  assert.ok(text.includes('数据缺口'), '缺口面板标题')
  assert.ok(text.includes('取数失败') && text.includes('交易所当日无快照'), `缺口原因要翻译：${text}`)
  assert.ok(text.includes('2026-12-02'), '缺口日期')
  const gapText = textOf(classNodes(tree, 'cnt-gapscard')[0])
  assert.ok(gapText.includes('全部'), `整日缺口应显示「全部」而不是「—」：${gapText}`)
  assert.ok(gapText.includes('不是某只 ETF 缺代码'), `整日缺口要有解释：${gapText}`)

  const deep = expand(mod.Overview({
    data: { asOf: '2026-12-03', direction: P2_DIRECTION, series: { dates: [], net: [], cum: [] }, groups: [], etfs: [], matrix: null },
    range: '3m',
    onRangeChange: () => {},
    onOpenEtf: () => {},
    holders: null,
    status: { gaps: [{ code: '159919', date: '2026-12-03', reason: 'not_disclosed' }], anomalies: [] },
    t,
  }))
  assert.ok(textOf(classNodes(deep, 'cnt-gapscard')[0]).includes('交易所当日未披露'), '深市未披露原因要有中文翻译')
})

test('覆盖不足：结论卡明确写出基于 n/N 只，不把部分披露说成 20 只全量', () => {
  const { mod, dictionaries } = mount()
  const t = (key) => dictionaries[NS].zh[key] ?? key
  const tree = expand(mod.Overview({
    data: {
      asOf: '2026-12-03',
      basis: 'close',
      coverage: { n: 12, total: 20, missing: ['159919'] },
      direction: P2_DIRECTION,
      series: { dates: [], net: [], cum: [] },
      groups: [],
      etfs: [],
      matrix: null,
    },
    range: '3m',
    onRangeChange: () => {},
    onOpenEtf: () => {},
    holders: null,
    status: null,
    t,
  }))
  const summary = textOf(classNodes(tree, 'cnt-summary')[0])
  assert.ok(summary.includes('当日仅有 12/20 只 ETF 披露份额'), summary)
})

test('分指数广度按披露成员数显示，单只表展示当日分位列', () => {
  const { mod, dictionaries } = mount()
  const t = (key) => dictionaries[NS].zh[key] ?? key
  const tree = expand(mod.Overview({
    data: {
      asOf: '2026-12-03',
      direction: P2_DIRECTION,
      series: { dates: [], net: [], cum: [] },
      groups: [{
        index: '沪深300', count: 5, covered: 3, net: 1e9, buy: 2e9, sell: -1e9, inflow: 2,
        cum5: 1e9, cum20: 1e9, cum60: 1e9, percentile: null,
      }],
      etfs: [{
        code: '510300', name: '300ETF', index: '沪深300', shares: 1e9, deltaShares: 1e8, net: 1e9,
        flowRatePct: 1, percentile: { net: { pct: 0.875, n: 232 } }, scale: 4e9, amount: null,
        holder: null, close: 4, gap: false,
      }],
      matrix: null,
    },
    range: '3m',
    onRangeChange: () => {},
    onOpenEtf: () => {},
    holders: null,
    status: null,
    t,
  }))
  const groupRow = textOf(classNodes(tree, 'cnt-grouprow')[0])
  assert.ok(groupRow.includes('2/3'), `广度分母应为当日有数据的 3 只：${groupRow}`)
  assert.equal(groupRow.includes('2/5'), false)
  const headers = classNodes(tree, 'cnt-table-wide')[0]
  assert.ok(textOf(headers).includes('当日分位'))
  const etfRow = textOf(classNodes(tree, 'cnt-etfrow')[0])
  assert.ok(etfRow.includes('88%'), `单只行应展示当日分位：${etfRow}`)
})

test('待确认新 ETF 队列在数据质量区可见；取数失败与未披露有不同文案', () => {
  const { mod, dictionaries } = mount()
  const t = (key) => dictionaries[NS].zh[key] ?? key
  const tree = expand(mod.Overview({
    data: {
      asOf: '2026-12-03',
      direction: P2_DIRECTION,
      series: { dates: [], net: [], cum: [] },
      groups: [],
      etfs: [],
      matrix: null,
      pending: [{ code: '159999', name: 'A500ETF测试', firstSeenAt: 1 }],
    },
    range: '3m',
    onRangeChange: () => {},
    onOpenEtf: () => {},
    holders: null,
    status: null,
    t,
  }))
  const pending = textOf(classNodes(tree, 'cnt-pendingcard')[0])
  assert.ok(pending.includes('待确认的新 ETF'))
  assert.ok(pending.includes('159999') && pending.includes('A500ETF测试'))

  resetHooks()
  const failed = expand(mod.DetailView({
    selected: '510300',
    series: { status: 'ready', data: { code: '510300', name: '300ETF', index: '沪深300', dates: [], shares: [], close: [], index: [], deltaShares: [], net: [], latest: null } },
    onBack: () => {},
    onRetry: () => {},
    range: '3m',
    onRangeChange: () => {},
    holders: {
      status: 'ready',
      data: {
        available: true,
        entries: [{ code: '510300', reports: [], institutions: { asOf: null, insPositionPct: null }, holdersFailed: true }],
      },
    },
    t,
  }))
  const failedText = textOf(failed)
  assert.ok(failedText.includes('本次读取失败'), `取数失败不能写成不在前十名：${failedText}`)
  assert.equal(failedText.includes('不在汇金 2025 年报前十名持有人之中'), false)
})

test('单只详情保留自身序列与底仓小卡，不再混入池级矩阵', () => {
  const { mod, dictionaries } = mount()
  resetHooks()
  const t = (key) => dictionaries[NS].zh[key] ?? key
  const series = {
    status: 'ready',
    code: null,
    data: {
      code: '510300',
      name: '300ETF',
      index: '沪深300',
      dates: ['2026-12-02', '2026-12-03'],
      shares: [51e9, 50e9],
      close: [4.2, 4.183],
      index: [4500, 4480],
      deltaShares: [null, -1e9],
      net: [null, -4.183e9],
      latest: { asOf: '2026-12-03', shares: 50e9, net: -4.183e9, flowRatePct: -1.96 },
    },
  }
  const tree = expand(mod.DetailView({
    selected: '510300',
    series,
    onBack: () => {},
    onRetry: () => {},
    range: '3m',
    onRangeChange: () => {},
    holders: P2_HOLDERS,
    t,
  }))
  const text = textOf(tree)
  const titles = classNodes(tree, 'cnt-cardtitle').map(textOf)
  assert.equal(titles.includes('近 10 日净申赎矩阵'), false, '池级矩阵移到总览趋势区')
  assert.equal(classNodes(tree, 'cnt-matrix').length, 0)
  assert.ok(titles.includes('汇金底仓'), `缺底仓小卡：${titles}`)
  assert.ok(text.includes('735.13 亿份'), `底仓小卡份额：${text}`)
  assert.ok(text.includes('年报占比'), `底仓卡缺年报占比：${text}`)
  assert.ok(text.includes('42.00%'), `机构占比：${text}`)
  assert.ok(text.includes('解释度 96.40%'), `解释度：${text}`)
  assert.ok(text.includes('2024-12-31') && text.includes('650.00') && text.includes('81.25%'), `三期报告表缺 2024 年报：${text}`)
  assert.ok(text.includes('2026 年起定期报告不再披露'), '静态值口径要说明披露终止')
  assert.ok(text.includes('汇金至少减持 178.13 亿份'), `锚定失效要给减持下限：${text}`)
  assert.equal(text.includes('必然'), false, '不再用「必然」措辞')
  assert.equal(classNodes(tree, 'cnt-broken').length, 0, '详情卡用说明文字，不再用红色标记')
})

test('手动更新是主操作：显示上次更新时间，陈旧时提醒并在后台更新期间禁用', () => {
  const { mod, dictionaries } = mount()
  const t = (key) => dictionaries[NS].zh[key] ?? key
  const now = Date.parse('2026-12-04T18:00:00+08:00')
  const lastSyncAt = now - 9 * 60 * 60 * 1000
  let syncCount = 0
  const tree = mod.SyncActions({
    syncing: false,
    updating: false,
    refreshing: false,
    lastSyncAt,
    stale: true,
    onSync: () => { syncCount += 1 },
    onRefresh: () => {},
    t,
  })
  const primary = classNodes(tree, 'cnt-btnprimary')[0]
  assert.equal(textOf(primary), '手动更新数据')
  assert.equal(primary.props.disabled, false)
  assert.equal(primary.props['aria-describedby'], 'cnt-sync-note')
  primary.props.onClick()
  assert.equal(syncCount, 1)
  const note = classNodes(tree, 'cnt-syncmeta')[0]
  assert.ok(textOf(note).includes('建议手动更新'))
  assert.equal(note.props['data-tone'], 'warn')
  assert.equal(note.props.role, 'status')

  // 陈旧与否由服务端按交易日历判断；墙钟 9 小时但 stale=false 时不得误报。
  const fresh = mod.SyncActions({ syncing: false, updating: false, refreshing: false, lastSyncAt, stale: false, onSync: () => {}, onRefresh: () => {}, t })
  assert.ok(textOf(classNodes(fresh, 'cnt-syncmeta')[0]).includes('上次更新'))
  const busy = mod.SyncActions({ syncing: false, updating: true, refreshing: false, lastSyncAt, stale: true, onSync: () => {}, onRefresh: () => {}, t })
  assert.equal(classNodes(busy, 'cnt-btnprimary')[0].props.disabled, true, '后台更新期间不能重复触发')
  assert.equal(textOf(classNodes(busy, 'cnt-btnprimary')[0]), '正在更新…')
  assert.equal(classNodes(busy, 'cnt-syncmeta')[0].props['data-tone'], 'busy')
})

test('页面心跳：后台同步开始与完成、或上次同步时间推进时触发重载', () => {
  const { mod } = mount()
  assert.equal(mod.statusNeedsReload({ state: 'backfilling', lastSyncAt: 100 }, { state: 'ready', lastSyncAt: 100 }), true)
  assert.equal(mod.statusNeedsReload({ state: 'ready', lastSyncAt: 100 }, { state: 'ready', lastSyncAt: 200 }), true)
  assert.equal(mod.statusNeedsReload({ state: 'ready', lastSyncAt: 100 }, { state: 'ready', lastSyncAt: 100 }), false)
  assert.equal(mod.statusNeedsReload({ state: 'ready', lastSyncAt: 100 }, { state: 'backfilling', lastSyncAt: 100 }), false)
  assert.equal(mod.statusNeedsReload(null, { state: 'ready', lastSyncAt: 100 }), false)
})

test('回补首屏：asOf 为空且正在补齐时显示进度态而不是一页破折号', () => {
  const { mod, dictionaries } = mount()
  const t = (key) => dictionaries[NS].zh[key] ?? key
  const tree = mod.BackfillState({ progress: { done: 20, total: 120 }, t })
  const text = textOf(tree)
  assert.ok(text.includes('正在补齐历史数据'))
  assert.ok(text.includes('20/120'))
  assert.equal(classNodes(tree, 'cnt-progress').length, 1)
})

test('指标说明跟随价格口径，收盘价列不再混称净值模式公式', () => {
  const { mod, dictionaries } = mount()
  const t = (key) => dictionaries[NS].zh[key] ?? key
  const render = (basis) => {
    resetHooks()
    return mod.Overview({
      data: { asOf: '2026-12-03', basis, direction: P2_DIRECTION, series: { dates: [], net: [], cum: [] }, groups: [], etfs: [] },
      range: '3m', onRangeChange: () => {}, onOpenEtf: () => {}, holders: null, status: null, t,
    })
  }
  const navRules = classNodes(render('nav'), 'cnt-hintbtn').map((button) => button.props['aria-label'])
  assert.ok(navRules[0].includes('当日基金单位净值'), navRules[0])
  assert.equal(navRules[0].includes('当日不复权收盘价'), false)
  assert.ok(navRules[0].includes('实际参与累计的交易日数'), navRules[0])
  assert.ok(navRules[0].includes('当日收盘价加总'), navRules[0])
  const closeNote = navRules.find((rule) => rule.includes('只有净申赎金额采用页头标示的估算口径'))
  assert.ok(closeNote, navRules.join(' | '))
  assert.ok(closeNote.includes('单只规模与结论中的池规模始终按收盘价'), closeNote)
  const closeRules = classNodes(render('close'), 'cnt-hintbtn').map((button) => button.props['aria-label'])
  assert.ok(closeRules[0].includes('当日不复权收盘价'), closeRules[0])
})

test('指数行过滤 ETF，关键列可排序且缺失值始终置底', () => {
  const { mod, dictionaries } = mount()
  const t = (key) => dictionaries[NS].zh[key] ?? key
  resetHooks()
  const props = {
    data: {
      asOf: '2026-12-03',
      direction: P2_DIRECTION,
      series: { dates: [], net: [], cum: [] },
      groups: [{ index: '沪深300' }, { index: '上证50' }],
      etfs: [
        { code: '510300', name: '300ETF', index: '沪深300', net: -8e9, deltaShares: -2e9, flowRatePct: -3 },
        { code: '510310', name: 'HS300ETF', index: '沪深300', net: 2e9, deltaShares: 1e9, flowRatePct: 2 },
        { code: '510330', name: '华夏300', index: '沪深300', net: null, deltaShares: null, flowRatePct: null, gap: true },
        { code: '510050', name: '50ETF', index: '上证50', net: 5e9, deltaShares: 3e9, flowRatePct: 4 },
      ],
    },
    range: '3m', onRangeChange: () => {}, onOpenEtf: () => {}, holders: null, status: null, t,
  }
  const render = () => {
    hookCursor = 0
    return mod.Overview(props)
  }
  let tree = render()
  classNodes(tree, 'cnt-groupfilter')[0].props.onClick({ stopPropagation: () => {} })
  tree = render()
  assert.equal(classNodes(tree, 'cnt-etfrow').length, 3, '只保留所选指数成员')
  assert.ok(textOf(classNodes(tree, 'cnt-filterstatus')[0]).includes('3/4'))
  assert.equal(classNodes(tree, 'cnt-groupfilter')[0].props['aria-pressed'], 'true')
  const netSort = classNodes(tree, 'cnt-sortbtn').find((button) => button.props['aria-label'] === '净申赎(亿元) 未排序')
  assert.ok(netSort, 'ETF 净申赎列必须可排序')
  netSort.props.onClick()
  tree = render()
  let rows = classNodes(tree, 'cnt-etfrow')
  assert.ok(textOf(rows[0]).includes('510310'), '降序时正值最大者在前')
  assert.ok(textOf(rows[1]).includes('510300'))
  assert.ok(textOf(rows[2]).includes('510330'), '缺失值降序置底')
  classNodes(tree, 'cnt-sortbtn').find((button) => button.props['aria-label'] === '净申赎(亿元) 降序').props.onClick()
  tree = render()
  rows = classNodes(tree, 'cnt-etfrow')
  assert.ok(textOf(rows[0]).includes('510300'), '升序时负值较小者在前')
  assert.ok(textOf(rows[2]).includes('510330'), '缺失值升序也置底')
  classNodes(tree, 'cnt-filterclear')[0].props.onClick()
  tree = render()
  assert.equal(classNodes(tree, 'cnt-etfrow').length, 4, '清除后恢复全部 ETF')
})

test('图表支持键盘逐日和点选读数，选中值无需悬停即可读取', () => {
  const { mod } = mount()
  const view = chartWithHover(mod)
  let selection = classNodes(view.render(), 'cnt-chartselection')[0]
  assert.ok(textOf(selection).includes('2026-11-30'), '默认选中最新交易日')
  const wrap = classNodes(view.render(), 'cnt-chartwrap')[0]
  wrap.props.onKeyDown({ key: 'ArrowLeft', preventDefault: () => {} })
  selection = classNodes(view.render(), 'cnt-chartselection')[0]
  assert.ok(textOf(selection).includes('2026-11-27'), `方向键应切换到前一交易日：${textOf(selection)}`)
  assert.equal(selection.props.role, 'status')
  const hits = classNodes(view.render(), 'cnt-hit')
  hits[1].props.onClick({ clientX: 250, clientY: 60 })
  const rendered = view.render()
  assert.ok(textOf(classNodes(rendered, 'cnt-chartselection')[0]).includes('2026-11-25'), '点选同步固定读数')
  assert.equal(classNodes(rendered, 'cnt-tip').length, 1, '点选同时保留视觉提示框')
})

test('池级矩阵位于总览趋势区，空缺口不再渲染独立卡片', () => {
  const { mod } = mount()
  const tree = p2Overview(mod)
  assert.ok(classNodes(tree, 'cnt-matrix')[0], '总览必须包含池级矩阵')
  assert.ok(textOf(classNodes(tree, 'cnt-matrix')[0]).includes('-20.00'))
  resetHooks()
  const empty = mod.Overview({
    data: { asOf: '2026-12-03', direction: P2_DIRECTION, series: { dates: [], net: [], cum: [] }, groups: [], etfs: [] },
    range: '3m', onRangeChange: () => {}, onOpenEtf: () => {}, holders: null,
    status: { gaps: [], anomalies: [] }, t,
  })
  assert.ok(classNodes(empty, 'cnt-quality')[0], '数据质量入口保留')
  assert.equal(classNodes(empty, 'cnt-gapscard').length, 0, '没有缺口时不占一张空卡')
})

test('指标说明支持触屏点选展开，并暴露正确的展开状态', () => {
  const { mod, dictionaries } = mount()
  const t = (key) => dictionaries[NS].zh[key] ?? key
  resetHooks()
  const props = {
    data: { asOf: '2026-12-03', direction: P2_DIRECTION, series: { dates: [], net: [], cum: [] }, groups: [], etfs: [] },
    range: '3m', onRangeChange: () => {}, onOpenEtf: () => {}, holders: null, status: null, t,
  }
  const render = () => {
    hookCursor = 0
    return mod.Overview(props)
  }
  classNodes(render(), 'cnt-hintbtn')[0].props.onClick()
  const opened = render()
  assert.equal(classNodes(opened, 'cnt-hint')[0].props['data-open'], 'true')
  assert.equal(classNodes(render(), 'cnt-hintbtn')[0].props['aria-expanded'], 'true')
  classNodes(render(), 'cnt-hintbtn')[0].props.onClick()
  assert.equal(classNodes(render(), 'cnt-hint')[0].props['data-open'], 'false', '再次点击关闭')
  classNodes(render(), 'cnt-hintbtn')[0].props.onClick()
  let focused = false
  classNodes(render(), 'cnt-hint')[0].props.onKeyDown({
    key: 'Escape',
    preventDefault: () => {},
    currentTarget: { querySelector: () => ({ focus: () => { focused = true } }) },
  })
  assert.equal(classNodes(render(), 'cnt-hint')[0].props['data-open'], 'false', 'Esc 关闭且不被焦点重新打开')
  assert.equal(focused, true)
})

test('overview 就绪也不能覆盖 status 的后台更新态，空态共用忙碌禁用', () => {
  const { mod, dictionaries } = mount()
  const t = (key) => dictionaries[NS].zh[key] ?? key
  const state = mod.effectiveStateOf(
    { state: 'ready' },
    { state: null },
    { state: 'backfilling' },
  )
  assert.equal(state, 'backfilling')
  assert.equal(mod.syncBusy(false, state), true)
  const empty = mod.EmptyState({ onSync: () => {}, syncing: mod.syncBusy(false, state), t })
  assert.equal(classNodes(empty, 'cnt-btnprimary')[0].props.disabled, true, '空态入口同样不能重复更新')
  assert.equal(textOf(classNodes(empty, 'cnt-btnprimary')[0]), '正在更新…')
})

test('窄屏初始最新日和键盘目标列会滚入可视区域', () => {
  const { mod } = mount()
  const calls = []
  const node = {
    scrollWidth: 720,
    clientWidth: 264,
    scrollLeft: 0,
    scrollTo: (options) => { calls.push(options); node.scrollLeft = options.left },
  }
  mod.scrollChartIndexIntoView(node, CHART.labels.length - 1, CHART.labels.length)
  assert.equal(node.scrollLeft, 456, '默认最新日定位到最右端')
  mod.scrollChartIndexIntoView(node, 0, CHART.labels.length)
  assert.equal(node.scrollLeft, 0, 'Home 首列重新进入可视区')
  assert.deepEqual(calls.map((call) => call.behavior), ['auto', 'auto'], '定位不引入装饰动画')
  const fallback = { scrollWidth: 720, clientWidth: 264, scrollLeft: 0 }
  mod.scrollChartIndexIntoView(fallback, CHART.labels.length - 1, CHART.labels.length)
  assert.equal(fallback.scrollLeft, 456, '无 scrollTo 时也能定位')
})
