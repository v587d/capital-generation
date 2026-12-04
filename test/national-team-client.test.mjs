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
  mod.apply({
    effect: (factory) => factory(),
    locale: {
      register: (ns, dicts) => { dictionaries[ns] = dicts; return () => {} },
      bind: (ns) => (key) => dictionaries[ns]?.zh?.[key] ?? key,
    },
    slots: { inject: (seat, callback) => callback(), register: () => () => {} },
    logger: { info: () => {} },
  })
  return { mod, dictionaries, css: appended.map((node) => node.textContent).join('') }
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

test('卡片标题带单位与数据截止日：图内不再重复轴单位与「截至」', () => {
  const { mod } = mount()
  resetHooks()
  const data = {
    asOf: '2026-11-30',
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
  assert.deepEqual(titles.slice(0, 1), ['净申赎（单位：亿元，截至 2026-11-30）'])
  assert.deepEqual(classNodes(tree, 'cnt-subtitle').map(textOf), ['每日净申赎', '累计净申赎'], '两幅图归入同一张卡片，用子标题区分')
  // The unit lives in the title now; the plots must not repeat it.
  assert.equal(classNodes(tree, 'cnt-cardnote').length, 0, '卡片头不再挂区间起止 / 交易日说明')
  const head = classNodes(tree, 'cnt-cardhead')[0]
  const kids = (head.children ?? []).map(expand)
  const hasClass = (node, name) => typeof node?.props?.className === 'string' && node.props.className.split(' ').includes(name)
  assert.ok(hasClass(kids[kids.length - 1], 'cnt-tabs'), '区间 tab 仍是卡片头最右元素')
  for (const svg of classNodes(tree, 'cnt-chartsvg')) {
    const text = textOf(svg)
    assert.equal(text.includes('亿元'), false, `图内不再重复轴单位：${text}`)
    assert.equal(text.includes('截至'), false, `图内不再重复截止日：${text}`)
  }
  // 区间切换搬到图右上角：三颗平铺 tab，默认选中当前区间，点选回调生效。
  const tabs = classNodes(tree, 'cnt-tab')
  assert.deepEqual(tabs.map(textOf), ['近3个月', '近6个月', '近一年'])
  assert.deepEqual(tabs.map((tab) => tab.props['aria-selected']), ['true', 'false', 'false'])
  assert.equal(classNodes(tree, 'cnt-tabs')[0].props.role, 'tablist')
  tabs[2].props.onClick()
  assert.deepEqual(changes, ['1y'], '点「近一年」必须回调新区间')
  assert.equal(classNodes(tree, 'cnt-pill').length, 0, '页头不再保留下拉胶囊')
  // 背离卡取当日两腿，文案按语言拼（服务端不再下发中文标签）
  const divergenceCard = classNodes(tree, 'cnt-statcard').at(-1)
  const divergenceText = textOf(divergenceCard)
  assert.ok(divergenceText.includes('有'), `背离卡应显示「有」：${divergenceText}`)
  assert.ok(divergenceText.includes('沪深300 -0.85% · 净申购 · 共 2 组背离'), `背离卡文案错：${divergenceText}`)
  // 结论行 + 五张头卡 + 单只表四列各带一个「?」入口，aria-label 就是完整算法（键盘聚焦即可读屏）。
  const hintButtons = classNodes(tree, 'cnt-hintbtn')
  assert.equal(hintButtons.length, 10, '结论行 + 五张头卡 + 流入率/成交额/持仓/收盘价各要一个计算规则入口')
  assert.deepEqual(hintButtons.map(textOf), ['?', '?', '?', '?', '?', '?', '?', '?', '?', '?'], '规则入口用「?」而不是「!」')
  const rules = hintButtons.map((button) => button.props['aria-label'])
  assert.ok(rules[0].includes('252 个交易日') && rules[0].includes('日均') && rules[0].includes('合计规模'), `结论行要讲清日均、占比与分位口径：${rules[0]}`)
  assert.equal(rules[0].includes('bp'), false, '「?」里不再用 bp 这种万分之一单位')
  assert.ok(rules[1].includes('不复权收盘价'), rules[1])
  assert.ok(rules[2].includes('前 20 个交易日'), rules[2])
  assert.ok(rules[3].includes('不是金额占比'), rules[3])
  assert.ok(rules[4].includes('120 个交易日'), rules[4])
  assert.ok(rules[5].includes('不统一用沪深300'), `每组要跟自己的指数比：${rules[5]}`)
  assert.ok(rules[6].includes('上一交易日份额'), `流入率口径要写明分母：${rules[6]}`)
  assert.ok(rules[7].includes('历史成交额'), `成交额要说明没有历史序列：${rules[7]}`)
  assert.ok(rules[8].includes('2025 年报'), `持仓备注要写明是年报静态值：${rules[8]}`)
  assert.ok(rules[9].includes('基金单位净值') && rules[9].includes('二级'), `收盘价要写明是二级收盘价不是净值：${rules[9]}`)
  // 两张表的标题与首列同边距；只有第一列左对齐，其余列（含表头）右对齐。
  assert.equal(classNodes(tree, 'cnt-cardhead-table').length, 2, '两张表的标题都要跟首列 10px 边距对齐')
  const headers = []
  walk(tree, (node) => { if (node.type === 'th') headers.push(node) })
  const headerTexts = headers.map((th) => (th.children ?? []).filter((child) => typeof child === 'string').join(''))
  assert.ok(headerTexts.includes('份额变动(亿份)'), `Δ份额 应改名为份额变动：${headerTexts.join(' | ')}`)
  assert.equal(headerTexts.some((text) => text.includes('Δ份额')), false, '表头不得再出现 Δ份额')
  const flowIndex = headerTexts.indexOf('流入率(%)')
  assert.ok(flowIndex >= 0, '缺少流入率列')
  assert.equal(headers[flowIndex].children[1], '流入率(%)', '? 要放在标签左侧，右对齐的标签右边缘才不动')
  const leftHeaders = (slice) => slice.filter((th) => th.props.className === 'cnt-thleft').length
  assert.equal(leftHeaders(headers.slice(0, 9)), 1, '分指数表只有指数列左对齐')
  assert.equal(leftHeaders(headers.slice(9)), 1, '单只明细只有代码列左对齐：简称 / 跟踪指数与其他列一致右对齐')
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
  const tabs = classNodes(tree, 'cnt-tab')
  assert.deepEqual(tabs.map(textOf), ['近3个月', '近6个月', '近一年'])
  assert.equal(tabs[1].props['aria-selected'], 'true', '详情页应高亮当前区间')
  tabs[0].props.onClick()
  assert.deepEqual(changes, ['3m'])
  // 详情页头不再重复「截至」：页头已经有全局数据截止日。
  assert.equal(classNodes(tree, 'cnt-detailmeta').length, 0, '详情页不再显示「截至」字段')
  assert.ok(textOf(classNodes(tree, 'cnt-detailtitle')[0]).includes('沪深300'), '跟踪指数保留在标题行')
  assert.equal(textOf(tree).includes('截至'), false, '详情页不得再出现「截至」')
  assert.equal(source.includes('detail.asOf'), false, '`detail.asOf` 文案应已删除')
})

test('口径与免责：标题旁一个悬停入口，四段全文默认收起', () => {
  const { mod } = mount()
  resetHooks()
  const tree = mod.BasisNote({ t })
  const buttons = classNodes(tree, 'cnt-basisbtn')
  assert.equal(buttons.length, 1, '标题旁只放一个入口')
  assert.ok(textOf(buttons[0]).includes('口径与免责'), textOf(buttons[0]))
  assert.ok(buttons[0].props['aria-label'].includes('份额来自交易所官方披露'), '读屏要能拿到摘要')
  const panel = classNodes(tree, 'cnt-basispanel')[0]
  assert.ok(panel, '完整文案放在悬停面板里')
  assert.equal(panel.props['aria-hidden'], 'true', '面板是视觉展开，不进无障碍树')
  assert.equal(classNodes(panel, 'cnt-basissection').length, 4, '估算口径 / 持仓说明 / 三层数据 / 免责四段齐全')
  const text = textOf(panel)
  for (const needle of ['份额来自交易所官方披露', '估算口径', '持仓说明', '三层数据', 'L1 实名', '免责', '不构成投资建议']) {
    assert.ok(text.includes(needle), `面板缺「${needle}」：${text}`)
  }
  // 页脚整块不再存在：文案只在标题旁这一处。
  assert.equal(source.includes('cnt-footer'), false, '底部的页脚说明块应已删除')
})

test('字典：提示框文案中英齐备，样式已注入', () => {
  const { dictionaries, css } = mount()
  const { zh, en } = dictionaries[NS]
  for (const key of ['tip.net', 'tip.cum', 'tip.week', 'hint.flowRate', 'hint.close', 'footer.trigger']) {
    assert.equal(typeof zh[key], 'string', `中文缺 ${key}`)
    assert.equal(typeof en[key], 'string', `英文缺 ${key}`)
  }
  for (const rule of ['.cnt-chartwrap', '.cnt-hit', '.cnt-tip', '.cnt-bandhover', '.cnt-tabs', '.cnt-tab', '.cnt-flowplot', '.cnt-subhead', '.cnt-cross', '.cnt-dot-hover', '.cnt-hintbtn', '.cnt-hintbody', '.cnt-weektag', '.cnt-cardhead-table', '.cnt-basisbtn', '.cnt-basispanel']) {
    assert.ok(css.includes(rule), `注入的样式表缺 ${rule}`)
  }
  assert.equal(css.includes('cnt-pill'), false, '页头下拉胶囊的样式应已删除')
  // Regression: the readout must size to its content — a squeezed box wrapped 「区间累计」 onto two lines.
  assert.match(css, /\.cnt-tip \{[^}]*width: max-content/, '提示框必须按内容定宽')
  assert.match(css, /\.cnt-tip \{[^}]*white-space: nowrap/, '提示框每行不许折行')
  assert.ok(css.includes('.cnt-hint:hover .cnt-hintbody'), '规则气泡要在悬停时展开')
  assert.ok(css.includes('.cnt-hint:focus-within .cnt-hintbody'), '键盘聚焦也要能展开规则气泡')
  // Regression: 结论行的气泡曾经没有定位祖先，悬停看到的是空白。
  assert.match(css, /\.cnt-hint \{[^}]*position: relative/, '每个「?」自己就是气泡的定位锚点')
  assert.match(css, /\.cnt-summary \.cnt-hintbody \{[^}]*right: 0/, '结论行气泡右对齐、向左展开，不撑出横向滚动')
  assert.match(css, /\.cnt-statcard \.cnt-hint, \.cnt-table th \.cnt-hint \{[^}]*position: static/, '卡片与表头的气泡仍锚在自己的容器上')
  assert.equal(css.includes('cnt-notedays'), false, '区间说明与它的定宽槽都应已删除')
  assert.equal(css.includes('cnt-footer'), false, '页脚样式应随整块说明一起删除')
  assert.ok(css.includes('.cnt-basis:hover .cnt-basispanel'), '口径面板要在悬停时展开')
  assert.ok(css.includes('.cnt-basis:focus-within .cnt-basispanel'), '键盘聚焦也要能展开口径面板')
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
      current: { asOf: '2026-12-03', totalShare: 55.7e9, pct: null, anchored: false, note: 'total_share_below_anchor' },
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
  assert.ok(text.includes('最近成功同步'), `状态条缺最近同步时间：${text}`)
  assert.ok(text.includes('缺口 2 条'), `状态条缺缺口数：${text}`)
  assert.ok(text.includes('已修订 2 处'), `状态条缺修订数：${text}`)
  assert.ok(text.includes('沪市 份额连续两日未变'), `状态条缺份额自检：${text}`)
  assert.ok(text.includes('成交额快照 2026-12-02'), `成交额跨日时要标快照日：${text}`)
})

test('P2 单只表：成交额列有提示，国家队持仓给年报份额与占当日比，锚定失效写文字', () => {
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
  assert.ok(row.includes('735.13 亿份 · 82.80%'), `持仓备注缺份额/占比：${row}`)
  assert.equal(classNodes(tree, 'cnt-broken').length, 0, '锚定有效时不该出现减持标记')
})

test('P2 底仓区块：三期份额、占当日比、机构占比与解释度，锚定失效只写文字', () => {
  const { mod, dictionaries } = mount()
  const t = (key) => dictionaries[NS].zh[key] ?? key
  const tree = expand(mod.Overview({
    data: { asOf: '2026-12-03', quoteAsOf: null, direction: P2_DIRECTION, series: { dates: [], net: [], cum: [] }, groups: [], etfs: [], matrix: null },
    range: '3m',
    onRangeChange: () => {},
    onOpenEtf: () => {},
    holders: P2_HOLDERS,
    status: null,
    t,
  }))
  const text = textOf(tree)
  assert.ok(text.includes('汇金底仓与机构占比'), '底仓区块标题')
  assert.ok(text.includes('2025 年年报静态值'), '必须标静态值与报告期口径')
  assert.ok(text.includes('650.00'), `2024 年报份额（650 亿 → 不符则单位链断了）：${text}`)
  assert.ok(text.includes('735.13'), `2025 年报份额：${text}`)
  assert.ok(text.includes('82.76%'), `报告期占比：${text}`)
  assert.ok(text.includes('42.00%'), `机构占比：${text}`)
  assert.ok(text.includes('解释度 96.40%'), `解释度：${text}`)
  assert.equal(classNodes(tree, 'cnt-broken').length, 1, '锚定失效要标出来')
  assert.ok(text.includes('必然已减持'), '锚定失效给文字说明')
})

test('P2 底仓不可用：缺密钥时整区给配置说明，不冒 0', () => {
  const { mod, dictionaries } = mount()
  const t = (key) => dictionaries[NS].zh[key] ?? key
  const tree = expand(mod.Overview({
    data: { asOf: '2026-12-03', direction: P2_DIRECTION, series: { dates: [], net: [], cum: [] }, groups: [], etfs: [], matrix: null },
    range: '3m',
    onRangeChange: () => {},
    onOpenEtf: () => {},
    holders: { status: 'ready', data: { available: false, reason: 'credential_missing', entries: [] } },
    status: null,
    t,
  }))
  const text = textOf(tree)
  assert.ok(text.includes('未配置 Fuyao 密钥'), `缺密钥要给配置说明：${text}`)
  assert.ok(text.includes('底仓与机构占比暂不可用'), `缺密钥不显示 0：${text}`)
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
})

test('P2 单只详情：近 10 日矩阵 + 底仓小卡', () => {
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
  const matrix = { dates: ['2026-12-02', '2026-12-03'], codes: ['510300', '510050'], net: [[1e9, -2e9], [null, 3e9]] }
  const tree = expand(mod.DetailView({
    selected: '510300',
    series,
    onBack: () => {},
    onRetry: () => {},
    range: '3m',
    onRangeChange: () => {},
    holders: P2_HOLDERS,
    matrix,
    t,
  }))
  const text = textOf(tree)
  const titles = classNodes(tree, 'cnt-cardtitle').map(textOf)
  assert.ok(titles.includes('近 10 日净申赎矩阵'), `缺矩阵标题：${titles}`)
  assert.ok(titles.includes('汇金底仓'), `缺底仓小卡：${titles}`)
  const matrixTable = classNodes(tree, 'cnt-matrix')[0]
  assert.ok(matrixTable, '矩阵表要带自己的类名以便横向滚动')
  assert.ok(text.includes('-20.00'), `矩阵值按亿元显示：${text}`)
  assert.ok(text.includes('735.13 亿份'), `底仓小卡份额：${text}`)
  assert.ok(text.includes('必然已减持'), `锚定失效说明：${text}`)
})
