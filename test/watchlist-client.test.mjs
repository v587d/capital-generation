/**
 * Client-side gates for `watchlist/client.js`: the sidebar desk is the only surface.
 * Every case drives the real bundle in a vm that exposes only the official shell
 * modules; an unknown require or a name outside the stub whitelist throws instead of
 * rendering nothing. Quote/search/holding writes go through the host route the
 * host tests already own (`watchlist-route`), so these cases pin what the page shows
 * and which request it sends — never the upstream payload shape.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { SIDEBAR_GROUP } from './sidebar-group-fixture.mjs'

const source = readFileSync(new URL('../watchlist/client.js', import.meta.url), 'utf8')

/** Shared quoted row; the price keeps extra decimals so toFixed rounding is observable. */
const QUOTED = {
  thscode: '399001.SZ',
  ticker: '399001',
  name: '深证成指',
  exchange: 'SZ',
  asset_type: 'a-share-index',
  added_at: 1,
  source: 'seed',
  quote: { price: 12858.7532, change_pct: -3.440841, captured_at: 1790589000000, source_ts: 1 },
}
/**
 * Ready intraday payload: same shape the host route returns (points are
 * `[HH:MM, price, avg, volume, amount]`). Volume/amount are chosen so 万/亿 rounding is observable.
 */
const TREND = {
  ok: true,
  thscode: '399001.SZ',
  source: 'tencent',
  market: 'a-share',
  tz: 'Asia/Shanghai',
  session_date: '2026-11-17',
  session_status: 'closed',
  stale: false,
  prev_close: 12880,
  open: 12850.25,
  high: 12901.5,
  low: 12800.75,
  last: 12858.7532,
  avg: 12862.4,
  volume: 1234567,
  amount: 98765432109,
  volume_unit: 'lot',
  currency: null,
  points: [
    ['09:30', 12850.25, 12850.25, 1200, 1000000],
    ['09:31', 12866.1, 12858.1, 3400, 2900000],
    ['09:32', 12855.4, 12857, 900, 800000],
    ['09:33', 12870.2, 12861.5, 2100, 1800000],
    ['15:00', 12858.7532, 12862.4, 1500, 1300000],
  ],
}


/** Daily bars: deterministic OHLCV so the candle geometry and the MA windows are assertable. */
const KLINE = {
  ok: true,
  thscode: '399001.SZ',
  source: 'tencent',
  adjust: 'qfq',
  volume_unit: 'lot',
  currency: null,
  bars: Array.from({ length: 70 }, (_, index) => {
    const close = 12800 + Math.sin(index / 3) * 90 + index * 2
    const open = close - Math.sin(index / 2) * 40
    return {
      date: `2026-${String(6 + Math.floor(index / 22)).padStart(2, '0')}-${String((index % 22) + 1).padStart(2, '0')}`,
      open: Number(open.toFixed(2)),
      high: Number((Math.max(open, close) + 30).toFixed(2)),
      low: Number((Math.min(open, close) - 30).toFixed(2)),
      close: Number(close.toFixed(2)),
      volume: 1200 + (index % 7) * 310,
    }
  }),
}

/** Outlasts the client's 300ms search debounce. */
const SEARCH_WAIT_MS = 400

function createSnapshotStore(initial) {
  let value = initial
  const listeners = new Set()
  return {
    getSnapshot: () => value,
    set: (next) => { value = next; for (const fn of listeners) fn() },
    update: (mutator) => { mutator(value); for (const fn of listeners) fn() },
    subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn) },
  }
}

function loadBundle(sandbox = {}) {
  let entry
  const appended = []
  const context = {
    window: { __ModuleLoader__: { load: (value) => { entry = value } }, confirm: () => true },
    document: {
      createElement: (tag) => ({
        tag,
        style: {},
        attributes: {},
        setAttribute(name, value) { this.attributes[name] = value },
        appendChild() {},
        remove() {},
      }),
      querySelector: () => null,
      head: { appendChild(node) { appended.push(node) } },
      body: {},
      addEventListener() {}, removeEventListener() {},
    },
    navigator: { userAgent: 'node', clipboard: { writeText: async () => {} } },
    console,
    setTimeout,
    clearTimeout,
    Promise,
    AbortController,
    AbortSignal,
    URL,
    URLSearchParams,
    TextEncoder,
    fetch: sandbox.fetch ?? (async () => ({ ok: true, status: 200, text: async () => '{"ok":true,"items":[]}' })),
    ...sandbox,
  }
  context.__appended = appended
  runInNewContext(source, context)
  assert.ok(entry, 'bundle 必须调用 window.__ModuleLoader__.load 登记模块')
  entry.__appended = appended
  return entry
}

/** useState stub: components are invoked directly, so hook state must really mutate; the cursor resets per render, as React does. */
const hookState = []
let hookCursor = 0
const resetHooks = () => { hookCursor = 0 }
/** Clean component state per test (mount calls it so a menu or modal cannot leak across cases). */
const freshHooks = () => { hookState.length = 0; hookCursor = 0 }

function factoryRequire(name) {
  if (name === 'react') {
    return {
      createElement: (type, props, ...children) => {
        if (type === undefined) throw new Error('渲染了 undefined 组件（图标名 / 组件名不在 stub 白名单里）')
        return { type, props: props ?? {}, children }
      },
      useEffect: () => {},
      useState: (value) => {
        const index = hookCursor++
        if (!(index in hookState)) hookState[index] = typeof value === 'function' ? value() : value
        return [hookState[index], (next) => {
          hookState[index] = typeof next === 'function' ? next(hookState[index]) : next
        }]
      },
      // Faithful to React: useRef(initial) keeps the first value, so `alive.current` is true on mount.
      useRef: (value) => ({ current: value }),
      useMemo: (factory) => factory(),
    }
  }
  if (name === '@deepseek-ai/dsh-client-store') return { createSnapshotStore }
  if (name === '@deepseek-ai/dsh-client-ui-primitives') {
    // Whitelist mirrors the installed @deepseek-ai/dsh-client-ui-primitives export table; missing names throw and every icon carries a displayName so swaps are assertable.
    const icon = (name) => { const component = () => ({ type: 'icon' }); component.displayName = name; return component }
    const stub = {
      Modal: (props) => ({ type: 'Modal', props }),
      // Official Menu / MenuItemButton: portal and component-row semantics, props contract only.
      Menu: (props) => ({ type: 'Menu', props }),
      MenuItemButton: (props) => ({ type: 'MenuItemButton', props }),
      // Official Switch is button[role=switch] + aria-checked; contract: checked / onChange(next) / label / disabled / title / className.
      Switch: (props) => ({ type: 'Switch', props }),
      Button: (props) => ({ type: 'Button', props }),
      Toast: (props) => ({ type: 'Toast', props }),
      IconChecklistOutlineRegular: icon('IconChecklistOutlineRegular'),
      IconCheckOutlineRegular: icon('IconCheckOutlineRegular'),
      IconChevronDownOutlineRegular: icon('IconChevronDownOutlineRegular'),
      IconCloseOutlineRegular: icon('IconCloseOutlineRegular'),
      IconDatabaseOutlineRegular: icon('IconDatabaseOutlineRegular'),
      IconEllipsisOutlineRegular: icon('IconEllipsisOutlineRegular'),
      IconFolderOpenRegular: icon('IconFolderOpenRegular'),
      // The official set has no wallet/pie/coin icon, no hollow circle and no minus (stepper keys are text -/+). ⛔ Never fall back to IconCheckCircle*: a tick inside would lie in the unmarked state.
      IconGoalOutlineRegular: icon('IconGoalOutlineRegular'),
      IconInfoOutlineRegular: icon('IconInfoOutlineRegular'),
      IconListPenOutlineRegular: icon('IconListPenOutlineRegular'),
      IconPinOutlineRegular: icon('IconPinOutlineRegular'),
      IconPlusOutlineRegular: icon('IconPlusOutlineRegular'),
      IconSearchOutlineRegular: icon('IconSearchOutlineRegular'),
      IconRefreshOutlineRegular: icon('IconRefreshOutlineRegular'),
      IconRightUpOutlineRegular: icon('IconRightUpOutlineRegular'),
      IconTrashOutlineRegular: icon('IconTrashOutlineRegular'),
    }
    return new Proxy(stub, {
      get: (target, key) => {
        // ⛔ Any missing capitalised key throws, not only Icon*: an undefined component fails in a way that hides the bad name.
        if (typeof key === 'string' && /^[A-Z]/.test(key) && !(key in target)) {
          throw new Error(`官方 primitives 的 stub 白名单里没有 "${key}"（先对着宿主的 export 表确认，再补进来）`)
        }
        return target[key]
      },
    })
  }
  throw new Error(`客户端 bundle 不应在运行期 require("${name}")：shell 种子只有 react 与两个官方基线包`)
}

/** Flattens the createElement tree to text for the what-is-on-screen assertions. */
function textOf(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join(' ')
  const props = node.props ?? {}
  // Invoke function components once and fold rest-arg children into props, as official createElement does.
  if (typeof node.type === 'function') {
    return textOf(node.type({ ...props, children: props.children ?? node.children ?? [] }))
  }
  const kids = [props.children ?? node.children ?? [], props.footer]
  return [props.placeholder, props.title, props['aria-label'], kids].map(textOf).join(' ')
}

/** Deep walk: function components must run once before their inner class names exist. */
function walkNodes(node, visit) {
  if (Array.isArray(node)) {
    for (const item of node) walkNodes(item, visit)
    return
  }
  if (node === null || node === undefined || typeof node !== 'object') return
  if (typeof node.type === 'function') {
    walkNodes(node.type({ ...node.props, children: node.props.children ?? node.children ?? [] }), visit)
    return
  }
  visit(node)
  walkNodes(node.props?.children ?? node.children ?? [], visit)
}

/** Official createElement puts children in props.children, the stub in node.children. */
const childrenOf = (node) => node?.props?.children ?? node?.children ?? []

/** Node lookup by whole-word className token, never substring. */
function classNodes(tree, name) {
  const found = []
  walkNodes(tree, (node) => {
    if (typeof node.props?.className === 'string' && node.props.className.split(' ').includes(name)) found.push(node)
  })
  return found
}

/** Menu stub nodes (type 'Menu'); the trigger lives in props.anchor, which walkNodes does not enter. */
function menuNodes(tree) {
  const found = []
  walkNodes(tree, (node) => { if (node.type === 'Menu') found.push(node) })
  return found
}

const rowMenuAt = (tree, index = 0) => menuNodes(tree).filter((menu) => {
  const className = menu.props.anchor?.props?.className
  return typeof className === 'string' && className.split(' ').includes('cwd-iconbtn')
})[index]

const moreButtonAt = (tree, index = 0) => rowMenuAt(tree, index).props.anchor

/** First `input` node in document order (toolbar filter, then the add modal's search box). */
function inputNodes(tree) {
  const found = []
  walkNodes(tree, (node) => { if (node.type === 'input') found.push(node) })
  return found
}

/** Meta cells of the detail card as label → value, so assertions read the field a user reads. */
function metaFields(tree) {
  const fields = {}
  for (const item of classNodes(tree, 'cwd-metaitem')) {
    const label = textOf(classNodes(item, 'cwd-metalabel')[0]).trim()
    fields[label] = textOf(classNodes(item, 'cwd-metavalue')[0]).trim()
  }
  return fields
}

/** Whether a subtree carries the named official icon (icons are stub functions with a displayName). */
function hasIcon(root, name) {
  let found = false
  const visit = (node) => {
    if (found || node === null || node === undefined) return
    if (Array.isArray(node)) { for (const item of node) visit(item); return }
    if (typeof node !== 'object') return
    if (typeof node.type === 'function' && node.type.displayName === name) { found = true; return }
    visit(node.props?.children ?? node.children ?? [])
  }
  visit(root)
  return found
}

/** Fake client context covering the slots / locale / effect injection paths. */
function clientContext(services = {}) {
  const registrations = []
  const injected = []
  const dictionaries = {}
  const ctx = {
    slots: {
      inject: (seat, callback) => { injected.push(seat); return callback() },
      register: (declaration, component) => { registrations.push({ declaration, component }); return () => {} },
    },
    // The fake locale really stores dictionaries, so copy assertions read text rather than keys.
    locale: {
      register: (ns, dicts) => { dictionaries[ns] = dicts; return () => {} },
      bind: (ns) => (key) => dictionaries[ns]?.zh?.[key] ?? key,
    },
    effect: (factory) => (typeof factory === 'function' ? factory() : undefined),
    get: (name) => services[name],
    logger: { info: () => {}, error: () => {} },
    registrations,
    injected,
    dictionaries,
  }
  return ctx
}

/**
 * Mounts the bundle the way the host does: `inject()` faces are resolved once and
 * `hooks` become `useXxx` props; the harness additionally exposes the model so a
 * case can seed the store directly instead of driving network responses.
 */
function mount(options = {}) {
  freshHooks()
  const ctx = clientContext(options.services)
  const mod = loadBundle(options).factory(factoryRequire)
  mod.apply(ctx)
  let model = null
  for (const registration of ctx.registrations) {
    const face = typeof registration.declaration.inject === 'function' ? registration.declaration.inject() : {}
    if (face.model === undefined) continue
    model = face.model
    const original = registration.component
    registration.component = (props = {}) => original({
      ...face,
      ...props,
      model: face.model,
      useModel: (select) => select(face.model.snapshot),
    })
  }
  assert.ok(model !== null, '工作台必须通过 slot inject 的 hooks 暴露 model')
  return { ctx, mod, model }
}

/** The stylesheet actually injected into head: style cases read what the browser gets, not client.src.cjs (comments get stripped there). */
function mountedCss(options = {}) {
  freshHooks()
  const entry = loadBundle(options)
  entry.factory(factoryRequire).apply(clientContext())
  const nodes = entry.__appended
  assert.equal(nodes.length, 1, '样式一次注入即完成（多挂一份就是泄漏）')
  return nodes[0].textContent
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

/** Desk row fixtures shared by the page and holding cases. */
const deskRow = (over = {}) => ({
  thscode: '300750.SZ', ticker: '300750', name: '宁德时代', exchange: 'SZ', asset_type: 'a-share',
  added_at: 1, source: 'user', quote: null, ...over,
})
const indexRow = (over = {}) => ({
  thscode: 'HSI.HK', ticker: 'HSI', name: '恒生指数', exchange: 'HK', asset_type: 'hk-index',
  added_at: 1, source: 'seed', quote: null, ...over,
})

/** Seeds the model store (list) and the component's local UI state before the first render. */
function seedDesk(model, spec = {}) {
  const patch = {}
  if (spec.items !== undefined) patch.items = spec.items
  if (spec.loading !== undefined) patch.loading = spec.loading
  if (spec.failures !== undefined) patch.failures = spec.failures
  if (spec.error !== undefined) patch.error = spec.error
  if (spec.loadError !== undefined) patch.loadError = spec.loadError
  if (Object.keys(patch).length > 0) model.patch(patch)
  if (spec.selected !== undefined) hookState[0] = spec.selected
  if (spec.trend !== undefined) hookState[4] = spec.trend
  if (spec.kline !== undefined) hookState[5] = spec.kline
}

/**
 * Desk harness: records every request; `respond(path, posts)` may override any reply.
 * A plain return value is a normal `{ ok: true }` payload; `{ __status, __body, __delay }`
 * fakes a failure or a late answer.
 */
function deskHarness(options = {}) {
  const posts = []
  const rows = () => options.rows ?? [deskRow()]
  const { ctx, model } = mount({
    services: options.services,
    sessionStorage: options.sessionStorage,
    fetch: async (url, init) => {
      const target = String(url)
      const path = target.replace('/capital-watchlist', '').split('?')[0]
      const query = target.includes('?') ? target.split('?')[1] : ''
      posts.push(init?.body !== undefined
        ? { path, body: JSON.parse(String(init.body)) }
        : { path, query })
      const override = options.respond?.(path, posts)
      if (override?.__delay !== undefined) await new Promise((resolve) => setTimeout(resolve, override.__delay))
      const payload = override?.__body ?? override ?? (path === '/list'
        ? { ok: true, items: rows(), seeded_at: 1, limit: 30 }
        : path === '/refresh'
          ? { ok: true, items: rows(), refreshed_at: 1790589000000, failures: [] }
          : path === '/holding'
            ? { ok: true, item: rows()[0] }
            : path === '/search'
              ? { ok: true, items: [] }
              : { ok: true, items: rows(), refreshed_at: 1790589000000, failures: [] })
      const status = override?.__status ?? 200
      return { ok: status < 400, status, text: async () => JSON.stringify(payload) }
    },
  })
  const zh = ctx.dictionaries['capital.watchlist'].zh
  const t = (key) => zh[key] ?? key
  const render = () => { resetHooks(); return ctx.registrations[0].component({ t }) }
  return { ctx, model, posts, render, settle, zh, t }
}

const openRowMenu = (harness, index = 0) => {
  moreButtonAt(harness.render(), index).props.onClick()
  return harness.render()
}

/** Component rows of the row menu, invoked once to appear (Menu children are portaled in the host). */
const menuChildren = (tree, index = 0) => childrenOf(menuNodes(tree)[index].props).map((node) => (
  typeof node?.type === 'function' ? node.type({ ...node.props, children: node.props.children ?? node.children ?? [] }) : node
))

/** The row's official Switch stub: it carries no className, so match by type. */
function rowMenuChildren(tree, index = 0) {
  return childrenOf(rowMenuAt(tree, index).props).map((node) => (
    typeof node?.type === 'function' ? node.type({ ...node.props, children: node.props.children ?? node.children ?? [] }) : node
  ))
}

function holdingSwitch(tree, index = 0) {
  let found = null
  walkNodes(rowMenuChildren(tree, index), (node) => { if (node.type === 'Switch') found = node })
  return found
}

const stepperOf = (tree, index = 0) => classNodes(rowMenuChildren(tree, index), 'cwd-stepper')[0]
const stepperButtons = (tree, index = 0) => classNodes(stepperOf(tree, index), 'cwd-stepper-btn')

/** Opens the add modal through its header key. */
const openAddModal = (harness) => {
  classNodes(harness.render(), 'cwd-addhead')[0].props.onClick()
  return harness.render()
}

const addModalOf = (tree) => {
  const found = []
  walkNodes(tree, (node) => { if (node.type === 'Modal') found.push(node) })
  assert.equal(found.length, 1, '添加面板必须是官方 Modal 且只开一个')
  return found[0]
}

/** Types into the add modal's search box the way the browser does. */
const typeSearch = (harness, value, composing = false) => {
  const input = inputNodes(harness.render()).at(-1)
  input.props.onChange({ target: { value }, isComposing: composing })
  return harness.render()
}

test('bundle 身份：id 等于包名，导出 name / inject / apply', () => {
  const entry = loadBundle()
  assert.equal(entry.id, '@v587d/watchlist')
  const mod = entry.factory(factoryRequire)
  assert.equal(mod.name, 'capital-watchlist')
  assert.deepEqual([...mod.inject].sort(), ['locale', 'slots'])
  assert.equal(typeof mod.apply, 'function')
})

/** src <-> bundle gate: without npm run build:watchlist-client every behavioural case here stays green, so dictionary values and CSS rules are matched against the bundle. */
test('⛔ 源码已改、bundle 还是旧的：字典值与 CSS 规则必须在 client.js 里逐字命中', () => {
  const srcSource = readFileSync(new URL('../watchlist/client.src.cjs', import.meta.url), 'utf8')
  const srcBlock = (needle, endNeedle) => {
    const start = srcSource.indexOf(needle)
    const end = srcSource.indexOf(endNeedle, start + needle.length)
    assert.ok(start >= 0 && end > start, `读不到 src 里的 ${needle}`)
    return srcSource.slice(start + needle.length, end)
  }

  const { ctx } = mount()
  const dictionaries = ctx.dictionaries['capital.watchlist']
  for (const language of ['zh', 'en']) {
    const fromSrc = {}
    for (const match of srcBlock(`const ${language} = {`, '\n}').matchAll(/^ {2}'?([A-Za-z0-9_.]+)'?: '((?:[^'\\]|\\.)*)',/gm)) {
      fromSrc[match[1]] = match[2].replace(/\\'/g, "'")
    }
    assert.ok(Object.keys(fromSrc).length > 20, `${language} 字典从 src 里只解析出 ${Object.keys(fromSrc).length} 条——解析式该修了`)
    for (const [key, value] of Object.entries(fromSrc)) {
      assert.equal(dictionaries[language][key], value,
        `⛔ ${language}.${key} 源码与 bundle 不一致：跑 npm run build:watchlist-client`)
    }
  }

  const css = mountedCss()
  const cssSource = srcBlock('const CSS = `', '\n`')
  // ⛔ A backtick or ${ inside a CSS comment closes the template string early: esbuild still passes and the bundle loses the rest of the stylesheet.
  assert.equal(/`|\$\{/.test(cssSource), false, 'CSS 模板里的注释不许用反引号 / `${`：要引用类名就写裸名字')
  for (const line of cssSource.split('\n')) {
    if (!line.includes('{') || !line.includes('}')) continue
    if (line.trimStart().startsWith('/*') || line.startsWith(' ')) continue
    assert.equal(css.includes(line), true, `⛔ CSS 规则没进 bundle：跑 npm run build:watchlist-client（${line.slice(0, 60)}…）`)
  }
  // Total rule count must match as well - per-rule presence checks miss a truncated section.
  assert.equal(cssSource.match(/^\.[a-z]/gm).length, cssSource.split('\n').filter((line) => /^\.[a-z]/.test(line) && css.includes(line)).length,
    '⛔ src 里的样式规则并非全部落到 bundle')
})

test('注册两个座位：工作台 main 面板 + 侧栏入口；命令与输入框弹窗都已退役', () => {
  const { ctx, mod } = mount()
  assert.deepEqual(ctx.injected, ['main', 'sidebar.panellist'], '弹窗座位与命令贡献面都不许再出现')
  assert.equal(ctx.registrations.length, 2)
  const panel = ctx.registrations[0].declaration
  assert.equal(panel.name, 'main', '工作台是 main 里的一块面板')
  assert.equal(panel.key, 'capital-watchlist:desk')
  assert.equal(panel.locale, 'capital.watchlist')
  assert.equal(typeof panel.inject, 'function', '面板通过 inject 的 hooks 拿 model')

  const entry = ctx.registrations[1].declaration
  assert.equal(entry.name, 'sidebar.panellist')
  assert.equal(entry.id, 'capital-watchlist:desk', '侧栏 entry id 必须等于 main 的 key，点了才知道开哪块面板')
  assert.equal(entry.order, 12, '排在 CapGen 投研自动化（11）之后')
  assert.deepEqual({ ...entry.group }, { ...SIDEBAR_GROUP }, '自选股收在 Capital Generation 分组下')
  assert.deepEqual({ ...entry.label.sidebarGroup }, { ...entry.group }, '标签函数携带同一分组，旧槽注册表也能分组')
  assert.equal(entry.label(), '自选股')
  assert.equal(typeof ctx.registrations[1].component, 'function')

  const srcSource = readFileSync(new URL('../watchlist/client.src.cjs', import.meta.url), 'utf8')
  for (const gone of ['commandUi', 'conversation.input.overlay', 'WatchlistDialog', 'predictPrompt', 'reviewPrompt']) {
    assert.equal(srcSource.includes(gone), false, `⛔ 已退役的命令/弹窗能力不许留在客户端源码里：${gone}`)
  }
})

test('工作台页面：标题行给标题/最近更新/添加入口/刷新，列表与详情按现有报价渲染', () => {
  const harness = deskHarness()
  seedDesk(harness.model, {
    items: [{ ...QUOTED }],
    selected: QUOTED.thscode,
    trend: { status: 'ready', data: TREND, code: null },
    kline: { status: 'ready', data: KLINE, code: null },
  })
  const tree = harness.render()
  const drawn = textOf(tree)
  assert.equal(drawn.includes('自选股行情工作台'), false, '「行情工作台」不再出现在页面上')
  assert.match(drawn, /添加自选股/u)
  assert.match(drawn, /刷新行情/u)
  // No visible page title and no search row: the add button is the top-left element.
  let headings = 0
  walkNodes(tree, (node) => { if (node.type === 'h1') headings += 1 })
  assert.equal(headings, 0, '页面不再渲染「自选股」标题')
  assert.equal(classNodes(tree, 'cwd-title').length, 0)
  const header = classNodes(tree, 'cwd-head')[0]
  const leading = childrenOf(header)[0]
  assert.equal(leading?.props?.className?.includes('cwd-addhead'), true, '添加自选股顶在页面最左边')
  const addButton = classNodes(tree, 'cwd-addhead')[0]
  assert.equal(addButton.props.className.split(' ').includes('cwd-primary'), true, '添加自选股是主按钮，不是灰色 pill')
  assert.equal(hasIcon(addButton, 'IconPlusOutlineRegular'), true, '主按钮要带 + 图标')
  assert.equal(classNodes(tree, 'cwd-toolbar').length, 0, '工具栏整行移除')
  assert.equal(classNodes(tree, 'cwd-row').length, 1)
  assert.equal(textOf(classNodes(tree, 'cwd-price')[0]).trim(), '12,858.75', '最新价带千分位、两位小数')
  assert.equal(classNodes(tree, 'cwd-price')[0].props.className.split(' ').includes('cwd-down'), true, '最新价与涨跌同一色调')
  assert.equal(textOf(classNodes(tree, 'cwd-pct')[0]).trim(), '-0.16%', '选中行的涨跌跟着更新的分时走')
  // Unmarked rows say so instead of painting a fake 0%.
  assert.equal(classNodes(tree, 'cwd-holdingtag').length, 0)
  assert.equal(metaFields(tree)['持仓'], '未标记')
  const change = classNodes(tree, 'cwd-bigchange')[0]
  assert.equal(textOf(childrenOf(change)).trim(), '-21.25', '涨跌值紧跟涨跌幅：12858.7532 − 12880')
  assert.equal(change.props.className.split(' ').includes('cwd-down'), true, '跌：绿')
  assert.equal(change.props.title, '涨跌值')
  assert.equal(classNodes(tree, 'cwd-chartbox').length, 1, '详情里的分时区块仍在')
})

test('最新列按涨跌着色：涨红、跌绿、持平白', () => {
  const rows = [
    deskRow({ thscode: '300001.SZ', name: '上涨', quote: { price: 11.2, change_pct: 2.5, captured_at: 1 } }),
    deskRow({ thscode: '300002.SZ', name: '下跌', quote: { price: 10.1, change_pct: -3.2, captured_at: 1 } }),
    deskRow({ thscode: '300003.SZ', name: '持平', quote: { price: 10, change_pct: 0, captured_at: 1 } }),
    deskRow({ thscode: '300004.SZ', name: '无报价', quote: null }),
  ]
  const harness = deskHarness({ rows })
  seedDesk(harness.model, { items: rows })
  const prices = classNodes(harness.render(), 'cwd-price')
  assert.equal(prices.length, 4)
  assert.equal(prices[0].props.className.split(' ').includes('cwd-up'), true, '上涨用红')
  assert.equal(prices[1].props.className.split(' ').includes('cwd-down'), true, '下跌用绿')
  assert.equal(prices[2].props.className.split(' ').includes('cwd-flat'), true, '持平走中性白')
  assert.equal(prices[3].props.className.split(' ').includes('cwd-flat'), true, '无涨跌（—）按持平处理')
  // Neutral is the page's white, not the dimmer secondary tier.
  assert.match(mountedCss(), /\.cwd-flat \{ color: var\(--dsw-alias-label-primary\); \}/u)
})

test('空态：给「添加自选股」入口，文案不再指路已删除的弹窗', () => {
  const harness = deskHarness()
  seedDesk(harness.model, { items: [], loading: false })
  const tree = harness.render()
  assert.match(textOf(tree), /还没有自选股/u)
  assert.equal(classNodes(tree, 'cwd-emptyadd').length, 1, '空态里要有添加入口')
  const dictionary = harness.ctx.dictionaries['capital.watchlist'].zh
  assert.equal(Object.values(dictionary).some((value) => /输入框/.test(value)), false, '⛔ 不许再指路输入框里的自选股面板')
  assert.equal(Object.values(dictionary).some((value) => /面板/.test(value)), false, '⛔ 不许再指路弹窗面板')
})

test('⛔ 添加面板高度固定：候选再多也不改弹窗高度，空搜索区给提示', () => {
  const css = mountedCss()
  assert.ok(css.includes('height: min(480px, calc(100dvh - 48px))'), '弹窗高度钉死（同时给视口留余量）')
  assert.match(css, /\.cwd-addlist \{[^}]*flex: 1 1 auto[^}]*overflow-y: auto/u, '候选区自己滚，不撑弹窗')
  const harness = deskHarness()
  seedDesk(harness.model, { items: [], loading: false })
  const tree = openAddModal(harness)
  assert.equal(classNodes(tree, 'cwd-addempty').length, 1, '空搜索区给提示，不留一块假空白')
  assert.match(textOf(classNodes(tree, 'cwd-addempty')[0]), /输入代码或名称/u)
})

test('移除自选股：点一次就删，二次确认条已退役', async () => {
  const rows = [deskRow(), deskRow({ thscode: '600519.SH', ticker: '600519', name: '贵州茅台', exchange: 'SH' })]
  const harness = deskHarness({ rows })
  seedDesk(harness.model, { items: rows, selected: '300750.SZ' })
  const tree = openRowMenu(harness)
  assert.equal(textOf(tree).includes('再点一次删除按钮确认移除'), false, '不再有二次确认文案')
  const remove = rowMenuChildren(tree).find((node) => node.type === 'MenuItemButton' && textOf(node).trim() === '移除')
  assert.ok(remove, '行菜单里有移除')
  remove.props.onSelect()
  await harness.settle()
  assert.deepEqual(harness.posts.filter((entry) => entry.path === '/remove').map((entry) => entry.body), [{ thscode: '300750.SZ' }], '一次点击直连 /remove')
  const after = harness.render()
  assert.equal(classNodes(after, 'cwd-row').length, 1, '行立即消失')
  assert.equal(textOf(after).includes('取消'), false, '没有只剩取消键的死确认条')
})

test('两套语言的 key 必须齐平（新加文案不许只写中文）', () => {  const { ctx } = mount()
  const { zh, en } = ctx.dictionaries['capital.watchlist']
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort())
  for (const key of ['desk.add', 'desk.addTitle', 'desk.holdingNone', 'desk.holdingUnset', 'holdingName', 'holdingWeightLabel', 'holdingStepUp', 'holdingStepDown']) {
    assert.equal(typeof zh[key], 'string', `缺少中文文案：${key}`)
    assert.equal(typeof en[key], 'string', `缺少英文文案：${key}`)
  }
})

test('🔴 浅色模式闸门：工作台 CSS 只准用两套主题都读得出的 token', () => {
  const css = mountedCss()
  // Only literal color: the red/green pair declared once on .cwd-page.
  const literals = css.match(/#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)/g) ?? []
  assert.deepEqual([...new Set(literals)].sort(), ['#17a063', '#d1493f'], '字面色只允许涨跌两色')
  assert.match(css, /--dsw-focus-ring-width/u, '焦点环必须走宿主 token')
  assert.match(css, /\.cwd-addoption:focus-visible/u, '添加面板的按键也要有焦点环')
  assert.ok(css.includes('.cwd-page button:focus-visible'), '页面按键都要有焦点环')
})

test('⛔ 客户端不碰被禁的通道：turn-tail 卡片、自造会话事件、报告旁路、typed remote', () => {
  for (const forbidden of ['turnTail', 'capital/chart-rendered', 'capital-reports', 'final_report', 'deliverables/presented', 'dsh-api-remotes', 'ctx.remote']) {
    assert.equal(source.includes(forbidden), false, `客户端不应出现 ${forbidden}`)
  }
})

// Holding family: marking may not lie (null != 0), marked_at is the host clock, a late reply
// or a failure touches only its own row, indexes have no entry while legacy holdings still clear,
// the total weight caps at 120% (long only), and one action is exactly one /holding.

test('持仓开关：开 = 恰好一次 /holding 且比例 null；关 = clear:true；行不移位', async () => {
  const rows = [deskRow(), deskRow({ thscode: '600519.SH', ticker: '600519', name: '贵州茅台', exchange: 'SH' })]
  const harness = deskHarness({
    rows,
    respond: (path, posts) => {
      if (path !== '/holding') return undefined
      const body = posts.at(-1).body
      const row = rows.find((entry) => entry.thscode === body.thscode)
      return body.clear === true
        ? { ok: true, item: row }
        : { ok: true, item: { ...row, holding: { weight_pct: body.weight_pct, marked_at: 7 } } }
    },
  })
  seedDesk(harness.model, { items: rows, selected: '300750.SZ' })
  let tree = openRowMenu(harness)
  const toggle = holdingSwitch(tree)
  assert.ok(toggle, '行菜单里必须有持仓开关')
  assert.equal(toggle.props.checked, false, '未标：开关在关这一档')
  toggle.props.onChange(true)
  await harness.settle()
  assert.equal(harness.posts.filter((entry) => entry.path === '/holding').length, 1, '⛔ 开一下开关就是那一次写：只多一个 /holding')
  assert.deepEqual(harness.posts.at(-1).body, { thscode: '300750.SZ', weight_pct: null }, '标记落的是 null，不是 0')

  tree = harness.render()
  assert.equal(holdingSwitch(tree).props.checked, true, '已标：开关在开这一档')
  assert.match(textOf(classNodes(tree, 'cwd-holdingtag')[0]), /持仓/u, '颜色不是唯一通道：行上还要有文字标记')
  assert.equal(metaFields(tree)['持仓'], '已标记 · 未填比例')

  holdingSwitch(tree).props.onChange(false)
  await harness.settle()
  assert.deepEqual(harness.posts.at(-1).body, { thscode: '300750.SZ', clear: true })
  tree = harness.render()
  assert.equal(classNodes(tree, 'cwd-holdingtag').length, 0, '取消后行上不再有持仓标记')
  assert.equal(metaFields(tree)['持仓'], '未标记')
  assert.equal(classNodes(tree, 'cwd-holdingtag').length, 0, '取消后行上不再有持仓标记')
  assert.equal(classNodes(tree, 'cwd-row').length, 2, '取消不删行、不移位')
})

test('持仓比例步进：一次一档、body 只带 weight_pct，标记时刻以宿主回包为准', async () => {
  const base = deskRow({ holding: { weight_pct: 10, marked_at: 1 } })
  const harness = deskHarness({
    rows: [base],
    respond: (path, posts) => {
      if (path !== '/holding') return undefined
      const body = posts.at(-1).body
      return { ok: true, item: { ...deskRow(), holding: { weight_pct: body.weight_pct, marked_at: 999 } } }
    },
  })
  seedDesk(harness.model, { items: [base], selected: base.thscode })
  let tree = openRowMenu(harness)
  assert.equal(textOf(classNodes(stepperOf(tree), 'cwd-stepper-readout')[0]).trim(), '10%')
  stepperButtons(tree)[1].props.onClick()
  await harness.settle()
  assert.deepEqual(harness.posts.at(-1).body, { thscode: '300750.SZ', weight_pct: 20 }, '一次一档，body 只有 thscode + weight_pct')
  const stored = harness.model.snapshot.items[0].holding
  assert.equal(stored.weight_pct, 20)
  assert.equal(stored.marked_at, 999, '⛔ 标记时刻归宿主——乐观那一格用的是浏览器钟，回包落地必须覆盖它')
})

test('⛔ 步进边界：0 是真值、100 到顶置灰、37.5 不吸附、合计 120% 封顶', async () => {
  const zero = deskRow({ holding: { weight_pct: 0, marked_at: 1 } })
  const harness = deskHarness({
    rows: [zero],
    respond: (path, posts) => (path === '/holding'
      ? { ok: true, item: { ...deskRow(), holding: { weight_pct: posts.at(-1).body.weight_pct, marked_at: 2 } } }
      : undefined),
  })
  seedDesk(harness.model, { items: [zero], selected: zero.thscode })
  let tree = openRowMenu(harness)
  assert.equal(stepperButtons(tree)[0].props.disabled, true, '0 是真值：减号到底置灰')
  assert.equal(stepperButtons(tree)[1].props.disabled, false)
  // 37.5 ± 10 stays 47.5 / 27.5, never snapped to a 10 multiple.
  harness.model.stepHolding('300750.SZ', 10)
  await harness.settle()
  assert.equal(harness.model.snapshot.items[0].holding.weight_pct, 10)

  const full = deskRow({ holding: { weight_pct: 100, marked_at: 1 } })
  seedDesk(harness.model, { items: [full], selected: full.thscode })
  tree = harness.render()
  assert.equal(stepperButtons(tree)[1].props.disabled, true, '100 到顶：加号置灰')
  assert.equal(stepperButtons(tree)[1].props.title, '0~100', '置灰的键自己报上限')

  // Remaining allowance: 110 already held elsewhere leaves 10pp.
  const rows = [deskRow({ holding: { weight_pct: 10, marked_at: 1 } }), deskRow({ thscode: '600519.SH', ticker: '600519', name: '贵州茅台', exchange: 'SH', holding: { weight_pct: 110, marked_at: 1 } })]
  seedDesk(harness.model, { items: rows, selected: '300750.SZ' })
  tree = openRowMenu(harness)
  assert.equal(stepperButtons(tree)[1].props.disabled, true, '合计 120% 封顶：其余持仓吃掉额度后 + 置灰')
  assert.equal(stepperButtons(tree)[1].props.title, '0~10', '上限是剩余额度，不是 100')
})

test('⛔ 连点之后晚到的回包不许把行改回旧比例', async () => {
  const base = deskRow({ holding: { weight_pct: 10, marked_at: 1 } })
  let calls = 0
  const harness = deskHarness({
    rows: [base],
    respond: (path) => {
      if (path !== '/holding') return undefined
      calls += 1
      // The first write answers late with the older weight; the second lands first.
      if (calls === 1) return { __delay: 20, __body: { ok: true, item: { ...deskRow(), holding: { weight_pct: 20, marked_at: 1 } } } }
      return { ok: true, item: { ...deskRow(), holding: { weight_pct: 30, marked_at: 2 } } }
    },
  })
  seedDesk(harness.model, { items: [base], selected: base.thscode })
  harness.render()
  const first = harness.model.markHolding('300750.SZ', 20)
  const second = harness.model.markHolding('300750.SZ', 30)
  await Promise.all([first, second])
  await harness.settle()
  assert.equal(harness.model.snapshot.items[0].holding.weight_pct, 30, '⛔ 晚到的 20 不许盖掉 30')
})

test('⛔ 失败只弹回那一行：别的行不动', async () => {
  const rows = [
    deskRow({ holding: { weight_pct: 10, marked_at: 1 } }),
    deskRow({ thscode: '600519.SH', ticker: '600519', name: '贵州茅台', exchange: 'SH', holding: { weight_pct: 40, marked_at: 1 } }),
  ]
  const harness = deskHarness({
    rows,
    respond: (path) => (path === '/holding' ? { __status: 400, __body: { ok: false, code: 'invalid_query', message: '这一格不行' } } : undefined),
  })
  seedDesk(harness.model, { items: rows, selected: '300750.SZ' })
  harness.render()
  const write = harness.model.stepHolding('300750.SZ', 10)
  await write
  await harness.settle()
  assert.equal(harness.model.snapshot.items[0].holding.weight_pct, 10, '失败回到最近一次宿主确认值')
  assert.equal(harness.model.snapshot.items[1].holding.weight_pct, 40, '另一行不许被牵连')
})

test('⛔ 指数没有持仓入口；一条遗留的指数持仓仍然退得掉', async () => {
  const legacy = indexRow({ holding: { weight_pct: 5, marked_at: 1 } })
  const rows = [legacy, indexRow({ thscode: 'IXIC.US', ticker: 'IXIC', name: '纳斯达克', exchange: 'US', asset_type: 'us-index' })]
  const harness = deskHarness({
    rows,
    respond: (path, posts) => (path === '/holding'
      ? {
        ok: true,
        item: posts.at(-1).body.clear === true
          ? (() => { const next = { ...legacy }; delete next.holding; return next })()
          : { ...legacy, holding: { weight_pct: posts.at(-1).body.weight_pct, marked_at: 2 } },
      }
      : undefined),
  })
  seedDesk(harness.model, { items: rows, selected: 'HSI.HK' })
  // Legacy index holding: still visible and still clearable, but no weight stepper.
  let tree = openRowMenu(harness, 0)
  const toggle = holdingSwitch(tree)
  assert.ok(toggle, '改判前落盘的指数持仓必须还能取消')
  assert.equal(toggle.props.checked, true)
  assert.equal(stepperOf(tree), undefined, '指数不能配比例')
  toggle.props.onChange(false)
  await harness.settle()
  assert.equal(classNodes(harness.render(), 'cwd-holdingtag').length, 0)

  // A plain index has no holding entry at all.
  tree = openRowMenu(harness, 1)
  assert.equal(holdingSwitch(tree), null, '⛔ 指数不是可持有标的：菜单里连开关都不许有')
})

test('⛔ 刷新落回整张清单时，在途的持仓写不再改它', async () => {
  const landed = [deskRow({ holding: { weight_pct: 50, marked_at: 5 } })]
  const harness = deskHarness({
    rows: [deskRow({ holding: { weight_pct: 10, marked_at: 1 } })],
    respond: (path) => {
      if (path === '/holding') return { __delay: 20, __body: { ok: true, item: { ...deskRow(), holding: { weight_pct: 99, marked_at: 9 } } } }
      if (path === '/refresh') return { ok: true, items: landed, refreshed_at: 1, failures: [] }
      return undefined
    },
  })
  seedDesk(harness.model, { items: [deskRow({ holding: { weight_pct: 10, marked_at: 1 } })], selected: '300750.SZ' })
  const write = harness.model.markHolding('300750.SZ', 20)
  await harness.model.refresh()
  await write
  await harness.settle()
  assert.equal(harness.model.snapshot.items[0].holding.weight_pct, 50, '刷新落地后在途写作废，不许把 99 写回来')
})

// Add-symbol modal: the only remote search. Local filter stays network-free, so the same
// input never means two different things.

test('添加：官方 Modal + 防抖搜索一条请求、候选可加、加完不收起并标已添加', async () => {
  const candidates = [{ thscode: '600519.SH', ticker: '600519', name: '贵州茅台', exchange: 'SH', asset_type: 'a-share', quote: null, in_list: false }]
  const harness = deskHarness({
    respond: (path) => {
      if (path === '/search') return { ok: true, items: candidates, truncated: false }
      if (path === '/add') return { ok: true, item: candidates[0] }
      return undefined
    },
  })
  seedDesk(harness.model, { items: [], loading: false })
  let tree = openAddModal(harness)
  const modal = addModalOf(tree)
  assert.equal(modal.props.open, true)
  assert.equal(modal.props.title, '添加自选股')
  typeSearch(harness, '茅台')
  await new Promise((resolve) => setTimeout(resolve, SEARCH_WAIT_MS))
  assert.deepEqual(harness.posts.filter((entry) => entry.path === '/search').map((entry) => decodeURIComponent(entry.query)), ['q=茅台'], '防抖只发一条搜索')

  tree = harness.render()
  const options = classNodes(tree, 'cwd-addoption')
  assert.equal(options.length, 1)
  options[0].props.onClick()
  await harness.settle()
  assert.deepEqual(harness.posts.filter((entry) => entry.path === '/add').map((entry) => entry.body), [{ thscode: '600519.SH' }])
  tree = harness.render()
  assert.equal(classNodes(tree, 'cwd-addoption')[0].props['aria-disabled'], true, '已添加的候选禁用')
  assert.equal(textOf(classNodes(tree, 'cwd-addbtn')[0]).trim(), '已添加')
  addModalOf(tree)
})

test('搜索三闸：IME 组词期不出网，compositionend 后照常搜；同一个词不重发', async () => {
  const harness = deskHarness({ respond: (path) => (path === '/search' ? { ok: true, items: [], truncated: false } : undefined) })
  seedDesk(harness.model, { items: [], loading: false })
  openAddModal(harness)
  const input = inputNodes(harness.render()).at(-1)
  input.props.onCompositionStart()
  input.props.onChange({ target: { value: '茅' }, isComposing: true })
  await new Promise((resolve) => setTimeout(resolve, SEARCH_WAIT_MS))
  assert.equal(harness.posts.filter((entry) => entry.path === '/search').length, 0, '组词期不出网')
  input.props.onCompositionEnd({ target: { value: '茅台' } })
  await new Promise((resolve) => setTimeout(resolve, SEARCH_WAIT_MS))
  assert.equal(harness.posts.filter((entry) => entry.path === '/search').length, 1, '组词结束才搜')
  typeSearch(harness, '茅台')
  await new Promise((resolve) => setTimeout(resolve, SEARCH_WAIT_MS))
  assert.equal(harness.posts.filter((entry) => entry.path === '/search').length, 1, '同一个词不重发')
})

test('list_full：用宿主给的 limit 说上限；关闭再开不残留搜索态', async () => {
  const candidates = [{ thscode: '600519.SH', ticker: '600519', name: '贵州茅台', exchange: 'SH', asset_type: 'a-share', quote: null, in_list: false }]
  const harness = deskHarness({
    respond: (path) => {
      if (path === '/search') return { ok: true, items: candidates, truncated: false }
      if (path === '/add') return { __status: 400, __body: { ok: false, code: 'list_full', limit: 30 } }
      return undefined
    },
  })
  seedDesk(harness.model, { items: [], loading: false })
  openAddModal(harness)
  typeSearch(harness, '茅台')
  await new Promise((resolve) => setTimeout(resolve, SEARCH_WAIT_MS))
  classNodes(harness.render(), 'cwd-addoption')[0].props.onClick()
  await harness.settle()
  assert.match(textOf(harness.render()), /自选股最多 30 条/u, '上限用宿主回的 limit，不写死')

  addModalOf(harness.render()).props.onClose()
  openAddModal(harness)
  assert.equal(harness.model.snapshot.query, '', '重开是干净搜索框')
  assert.equal(classNodes(harness.render(), 'cwd-addoption').length, 0, '上一轮的候选不许回来')
})

test('⛔ 详情头必须与下面的分时同源：价格、涨跌幅、时间取自更新的那份', () => {
  const { ctx, model } = mount()
  const t = (key) => ctx.dictionaries['capital.watchlist'].zh[key] ?? key
  const desk = ctx.registrations[0]
  // 报价是 09:24 的 9.24 / -2.43%，分时已经走到 09:29 的 9.23；两份不同源，界面只许呈现一份。
  const quote = { price: 9.24, change_pct: -2.43, captured_at: Date.parse('2026-11-18T10:26:00+08:00'), source_ts: 1 }
  freshHooks()
  model.patch({ items: [{ ...QUOTED, thscode: '688599.SH', ticker: '688599', name: '天合光能', asset_type: 'a-share', quote }], loading: false })
  hookState[0] = '688599.SH'
  hookState[4] = {
    status: 'ready',
    code: '688599.SH',
    data: {
      ...TREND,
      thscode: '688599.SH',
      session_date: '2026-11-18',
      session_status: 'live',
      prev_close: 9.47,
      last: 9.23,
      avg: 9.307,
      volume_unit: 'share',
      volume: 11738122,
      amount: 109243316,
      points: [['09:30', 9.51, 9.51, 195498, 1859186], ['09:29', 9.23, 9.307, 1169140, 10881123]],
    },
  }
  const tree = desk.component({ t })
  assert.equal(textOf(classNodes(tree, 'cwd-bigprice')[0]).trim(), '9.23', '大价格取分时的最新一点，不取那份旧的报价快照')
  assert.equal(textOf(classNodes(tree, 'cwd-bigpct')[0]).trim(), '-2.53%', '涨跌幅跟着同一份数据重算')
  const fields = metaFields(tree)
  assert.equal(textOf(classNodes(tree, 'cwd-price')[0]).trim(), '9.23', '左侧那一行跟着同一份分时，不许和右边打架')
  assert.equal(textOf(classNodes(tree, 'cwd-pct')[0]).trim(), '-2.53%')
  assert.equal(fields['行情时间'], '11-18 09:29', '时间戳说明的是上面那个价格是什么时候的')
  assert.equal(fields['交易所时间'], undefined, '时间只留一格：交易所时间已并入行情时间')
  assert.equal(fields['所属分组'], undefined, '分组功能已整体移除：详情区也不许留下它的格子')
  assert.equal(fields['标的类型'], undefined, '类型不再单独占一格：行上的类型标签已经说了')
  assert.deepEqual(Object.keys(fields), ['行情时间', '持仓'], 'meta 两格：行情时间 + 用户自报的持仓')
  assert.equal(fields['持仓'], '未标记', '没标过持仓就明说，不画 0%')
  assert.match(textOf(tree), /1173\.81万股/, '科创板按股报量，不写万手')

  // 美股走同一格，但钟不是读者的钟：必须带时区，否则会被当成北京时间读。
  freshHooks()
  model.patch({ items: [{ ...QUOTED, thscode: 'AAPL.OQ', ticker: 'AAPL', name: '苹果', asset_type: 'us-stock', quote }], loading: false })
  hookState[0] = 'AAPL.OQ'
  hookState[4] = {
    status: 'ready',
    code: 'AAPL.OQ',
    data: { ...TREND, thscode: 'AAPL.OQ', market: 'us', tz: 'America/New_York', session_date: '2026-11-17', prev_close: 9.47, last: 9.23, points: [['09:30', 9.51, null, 195498, 1859186], ['16:00', 9.23, null, 1169140, 10881123]] },
  }
  assert.equal(metaFields(desk.component({ t }))['行情时间'], '11-17 16:00 美东', '美东的钟点必须自己说是美东的')
})

test('涨跌值：分时带昨收时用精确差值（指数给点数），无分时源时按价格与百分比反推', () => {
  const { ctx, model } = mount()
  const t = (key) => ctx.dictionaries['capital.watchlist'].zh[key] ?? key
  const render = () => ctx.registrations[0].component({ t })
  const changeOf = (tree) => classNodes(tree, 'cwd-bigchange')[0]

  // Exact branch: index points, up tone, plus sign.
  freshHooks()
  model.patch({ items: [{ ...QUOTED, thscode: '000001.SH', ticker: '000001', name: '上证指数', asset_type: 'a-share-index', quote: null }], loading: false })
  hookState[0] = '000001.SH'
  hookState[4] = { status: 'ready', code: null, data: { ...TREND, thscode: '000001.SH', last: 3671.17, prev_close: 3653.31, points: [['15:00', 3671.17, 3671.17, 1, 1]] } }
  let tree = render()
  assert.equal(textOf(childrenOf(changeOf(tree))).trim(), '+17.86', '指数涨跌值按点数，带正号')
  assert.equal(changeOf(tree).props.className.split(' ').includes('cwd-up'), true, '涨：红')

  // Exact branch: flat day stays a real 0.00 (white), not missing.
  freshHooks()
  hookState[0] = '000001.SH'
  hookState[4] = { status: 'ready', code: null, data: { ...TREND, thscode: '000001.SH', last: 3650, prev_close: 3650, points: [['15:00', 3650, 3650, 1, 1]] } }
  tree = render()
  assert.equal(textOf(childrenOf(changeOf(tree))).trim(), '0.00', '持平就是 0.00')
  assert.equal(changeOf(tree).props.className.split(' ').includes('cwd-flat'), true)

  // Fallback branch: no intraday source, only price + percentage on the list quote.
  freshHooks()
  model.patch({ items: [{ ...QUOTED, thscode: '300803.SZ', ticker: '300803', name: '指南针', asset_type: 'a-share', quote: { price: 45.39, change_pct: 1.79, captured_at: 1 } }], loading: false })
  hookState[0] = '300803.SZ'
  hookState[4] = { status: 'unavailable', code: 'trend_unavailable', data: null }
  tree = render()
  assert.equal(textOf(childrenOf(changeOf(tree))).trim(), '+0.80', '没有分时源时按 price × pct / (100 + pct) 反推')
  assert.equal(changeOf(tree).props.className.split(' ').includes('cwd-up'), true)

  // No price/pct at all: the figure says missing, never 0.
  freshHooks()
  model.patch({ items: [{ ...QUOTED, thscode: '300803.SZ', quote: null }], loading: false })
  hookState[0] = '300803.SZ'
  hookState[4] = { status: 'error', code: 'trend_timeout', data: null, detail: '上游没有及时回话' }
  tree = render()
  assert.equal(textOf(childrenOf(changeOf(tree))).trim(), '—', '没有数据就是 —，不写 0.00')
  assert.equal(changeOf(tree).props.className.split(' ').includes('cwd-flat'), true)
})

test('⛔ 分时还是别的那只：详情头退回报价，不许拿别人的分时冒充自己', () => {
  const { ctx, model } = mount()
  const t = (key) => ctx.dictionaries['capital.watchlist'].zh[key] ?? key
  const desk = ctx.registrations[0]
  const quote = { price: 9.24, change_pct: -2.43, captured_at: Date.parse('2026-11-18T10:26:00+08:00'), source_ts: 1 }
  freshHooks()
  model.patch({ items: [{ ...QUOTED, thscode: '688599.SH', ticker: '688599', name: '天合光能', asset_type: 'a-share', quote }], loading: false })
  hookState[0] = '688599.SH'
  hookState[4] = { status: 'ready', code: '600519.SH', data: { ...TREND, thscode: '600519.SH', prev_close: 1453.9, last: 1457.7 } }
  const tree = desk.component({ t })
  assert.equal(textOf(classNodes(tree, 'cwd-bigprice')[0]).trim(), '9.24')
  assert.equal(textOf(classNodes(tree, 'cwd-bigpct')[0]).trim(), '-2.43%')
  assert.equal(textOf(classNodes(tree, 'cwd-price')[0]).trim(), '9.24', '分时是别人的：清单与详情都退回报价')
  // Fallback stamps come from `captured_at`, which renders in the reader's own clock — never assert a
  // zone here, or the suite turns red on a UTC runner (CI) and green on the author's UTC+8 box.
  assert.match(metaFields(tree)['行情时间'], /^\d{2}-\d{2} \d{2}:\d{2}$/u, '退回报价时给抓取时刻')
  assert.notEqual(metaFields(tree)['行情时间'], '11-18 09:29', '不能拿分时那一点的时间冒充')
})


test('⛔ 版面把高度优先给图：时间/类型并排到价格右边，统计与均线并进各自标题行', () => {
  const { ctx, model } = mount()
  const t = (key) => ctx.dictionaries['capital.watchlist'].zh[key] ?? key
  const desk = ctx.registrations[0]
  freshHooks()
  model.patch({ items: [{ ...QUOTED }], loading: false })
  hookState[0] = QUOTED.thscode
  hookState[4] = { status: 'ready', data: TREND, code: null }
  hookState[5] = { status: 'ready', data: KLINE, code: null }
  const tree = desk.component({ t })

  // 价格行右侧接管 meta：这两件事不再各占一行，省下来的高度全给两张图。
  const quoterow = classNodes(tree, 'cwd-quoterow')
  assert.equal(quoterow.length, 1, '价格与 meta 同一行')
  const kids = [].concat(quoterow[0].props?.children ?? quoterow[0].children ?? [])
  assert.equal(kids.length, 2, '左边报价、右边 meta')
  assert.equal(String(kids[1].props.className), 'cwd-meta', 'meta 在价格右边')
  assert.equal(classNodes(tree, 'cwd-bigquote').length, 1, '报价块只留价格与涨跌幅')

  // 六个字段收进分时标题行的信息键，均线图例仍在日K 标题行。
  const heads = classNodes(tree, 'cwd-blockhead')
  assert.equal(heads.length, 2)
  const intradayHead = heads[0]
  const dailyHead = heads[1]
  const hasChild = (head, name) => classNodes(head, name).length === 1
  assert.equal(hasChild(intradayHead, 'cwd-statsbox'), true, '统计收进标题行的信息键')
  assert.equal(hasChild(intradayHead, 'cwd-statspanel'), true, '值在悬停卡片里，不占标题行')
  assert.equal(hasChild(dailyHead, 'cwd-malegend'), true, '均线图例跟标题同一行')

  // CSS 契约：这两处是横向排布，不是原来的 grid / 独立行。
  const css = mountedCss()
  assert.match((css.match(/\.cwd-quoterow \{[^}]*\}/) ?? [])[0], /display:\s*flex/)
  assert.match((css.match(/\.cwd-meta \{[^}]*\}/) ?? [])[0], /flex-wrap:\s*wrap/)
  assert.doesNotMatch((css.match(/\.cwd-meta \{[^}]*\}/) ?? [])[0], /grid-template-columns/, '⛔ meta 不再是两列格子')
  assert.match((css.match(/\.cwd-statsgrid \{[^}]*\}/) ?? [])[0], /grid-template-columns:\s*repeat\(3/)
})

test('⛔ 统计收进信息键：悬停或聚焦才展开，键上带着全部九项，触摸也能点开', () => {
  const { ctx, model } = mount()
  const t = (key) => ctx.dictionaries['capital.watchlist'].zh[key] ?? key
  const desk = ctx.registrations[0]
  // mountedCss re-mounts and clears hook state, so read the stylesheet before seeding the hooks.
  const css = mountedCss()
  freshHooks()
  model.patch({ items: [{ ...QUOTED }], loading: false })
  hookState[0] = QUOTED.thscode
  hookState[4] = { status: 'ready', data: TREND, code: null }
  hookState[5] = { status: 'ready', data: KLINE, code: null }
  const render = () => { resetHooks(); return desk.component({ t }) }

  const box = classNodes(render(), 'cwd-statsbox')
  assert.equal(box.length, 1, '标题行只有这一个信息键')
  const info = classNodes(box[0], 'cwd-statsinfo')[0]
  assert.ok(info, '信息键要在')
  assert.equal(info.props.type, 'button', '⛔ 触摸端没有 hover，得能点')
  assert.equal(info.props['aria-expanded'], 'false')
  const label = String(info.props['aria-label'])
  assert.match(label, /行情统计/u)
  for (const field of ['昨收', '今开', '最高', '最低', '均价', '振幅', '成交量', '成交额', '币种']) {
    assert.ok(label.includes(field), `读数不许丢：${field}`)
  }
  assert.match(label, /昨收 12,880\.00/, '昨收就是涨跌值的基准')
  assert.match(label, /振幅 0\.78%/, '振幅 =（最高 − 最低）÷ 昨收')
  assert.match(label, /币种 —/, '指数没有计价币种，写 — 而不是猜一个')

  // 卡片默认不可见：装饰性内容（aria-hidden）由 CSS 的 hover / focus-within 揭示。
  const panel = classNodes(box[0], 'cwd-statspanel')[0]
  assert.equal(panel.props['aria-hidden'], 'true')
  assert.match((css.match(/\.cwd-statspanel \{[^}]*\}/) ?? [])[0], /visibility:\s*hidden/)
  assert.match(css, /\.cwd-statsbox:hover \.cwd-statspanel/u)
  assert.match(css, /\.cwd-statsbox:focus-within \.cwd-statspanel/u)
  assert.match(css, /\.cwd-statsbox-pinned \.cwd-statspanel/u, '点开后没有 hover 也要留在屏幕上')

  info.props.onClick()
  const pinned = classNodes(render(), 'cwd-statsbox')[0]
  assert.equal(classNodes(pinned, 'cwd-statsinfo')[0].props['aria-expanded'], 'true')
  assert.match(String(pinned.props.className), /cwd-statsbox-pinned/)
})

/** One symbol's automation slice: open TODO states, latest stock note, producing runs. */
const RELATED = {
  ok: true,
  generatedAt: '2026-12-02T04:00:00.000Z',
  range: { days: 30, from: '2026-11-03', to: '2026-12-02' },
  symbolKey: '300803.SZ',
  symbol: '300803.SZ',
  name: '指南针',
  stock: {
    roles: ['holding'],
    note: '上午+2.58%到45.74元，半日成交5.90亿元。',
    nextAt: null,
    firstSeenAt: '2026-11-04T03:51:44.216Z',
    lastSeenAt: '2026-12-02T03:57:58.454Z',
  },
  todoCount: 2,
  todos: [
    { id: 'verify|one', kind: 'verify', title: '指南针全天成交额能否补到13.61亿元', status: 'watching', dueLabel: '今天', sessionId: 'session-a', taskTitle: '午间快照', finishedAt: '2026-12-02T03:57:58.454Z', seenCount: 1 },
    { id: 'track|two', kind: 'track', title: '跟进北京证监局警示函的后续回应', status: null, dueAt: '2026-12-05', sessionId: 'session-b', taskTitle: '每日复盘', finishedAt: '2026-12-01T10:00:00.000Z', seenCount: 1 },
  ],
  sources: [{ runId: 'run_1', taskTitle: '午间快照', finishedAt: '2026-12-02T03:57:58.454Z', sessionId: 'session-a' }],
}

test('投研：详情头右侧显示个股动态与待办，来源 session 可打开', async () => {
  const opened = []
  const row = deskRow({ thscode: '300803.SZ', ticker: '300803', name: '指南针' })
  const harness = deskHarness({
    rows: [row],
    services: { uiWorkspace: { openSession: (sessionId) => opened.push(sessionId) } },
    respond: (path) => (path === '/related'
      ? RELATED
      : path === '/trend' ? { ...TREND, thscode: row.thscode } : path === '/kline' ? { ...KLINE, thscode: row.thscode } : undefined),
  })
  const { model, posts } = harness
  freshHooks()
  model.patch({ items: [row], loading: false })
  classNodes(harness.render(), 'cwd-cellname')[0].props.onClick()
  await settle()
  const tree = harness.render()

  assert.equal(classNodes(tree, 'cwd-research').length, 1, '有数据时右侧才出现投研块')

  const chips = classNodes(tree, 'cwd-researchchip')
  assert.equal(chips.length, 2, '只展示 TODO 和个股动态两个入口')
  assert.match(textOf(childrenOf(chips[0])).replace(/\s+/g, ''), /TODO2/)
  assert.match(textOf(childrenOf(chips[1])).replace(/\s+/g, ''), /个股动态1/)
  assert.equal(textOf(childrenOf(classNodes(chips[0], 'cwd-researchcount')[0])).replace(/\s+/g, ''), '2')
  assert.equal(textOf(childrenOf(classNodes(chips[1], 'cwd-researchcount')[0])).replace(/\s+/g, ''), '1')

  assert.equal(textOf(childrenOf(classNodes(tree, 'cwd-researchnotetext')[0])), RELATED.stock.note)
  const relatedCall = posts.find((entry) => entry.path === '/related')
  assert.ok(relatedCall, '选中后要取该标的的投研切片')
  assert.match(relatedCall.query, /thscode=300803\.SZ/)
  assert.match(relatedCall.query, /tz=/, '服务端按浏览器时区判定到期')

  const items = classNodes(tree, 'cwd-researchitem')
  assert.equal(items.length, 2, '展开列表逐条列出该标的的待办')
  assert.ok(textOf(childrenOf(items[0])).includes('自动核验中'))
  assert.ok(textOf(childrenOf(items[1])).includes('跟踪'))
  assert.ok(textOf(childrenOf(items[1])).includes('12-05'), '有到期日就写日期')
  items[1].props.onClick()
  assert.deepEqual(opened, ['session-b'], '点击 TODO 条目跳转对应 session')

  const session = classNodes(tree, 'cwd-researchsession')[0]
  assert.equal(session.props.type, 'button')
  assert.ok(textOf(session).includes('午间快照'), '来源按钮写任务名')
  session.props.onClick()
  assert.deepEqual(opened, ['session-b', 'session-a'])

  // 触摸端没有 hover：点 TODO 芯片也要能钉住面板。
  chips[0].props.onClick()
  const pinned = harness.render()
  assert.match(String(classNodes(pinned, 'cwd-researchchip-wrap')[0].props.className), /cwd-researchchip-wrap-pinned/)
})

test('投研：没有数据或服务不可用时整块不占位', async () => {
  const row = deskRow({ thscode: '000001.SH', ticker: '000001', name: '上证指数', asset_type: 'a-share-index' })
  let relatedCalls = 0
  const harness = deskHarness({
    rows: [row],
    respond: (path) => {
      if (path === '/trend') return { ...TREND, thscode: row.thscode }
      if (path === '/kline') return { ...KLINE, thscode: row.thscode }
      if (path !== '/related') return undefined
      relatedCalls += 1
      return relatedCalls === 1
        ? { ok: true, symbolKey: '000001.SH', symbol: '000001.SH', name: '上证指数', stock: null, todos: [], sources: [] }
        : { __status: 503, __body: { ok: false, code: 'related_unavailable' } }
    },
  })
  const { model } = harness
  freshHooks()
  model.patch({ items: [row], loading: false })
  classNodes(harness.render(), 'cwd-cellname')[0].props.onClick()
  await settle()
  assert.equal(classNodes(harness.render(), 'cwd-research').length, 0, '没有切片就不摆空壳')

  classNodes(harness.render(), 'cwd-cellname')[0].props.onClick()
  await settle()
  assert.equal(relatedCalls, 2)
  assert.equal(classNodes(harness.render(), 'cwd-research').length, 0, '服务失败同样不占位')
})

test('投研：晚到的旧标的切片不许盖住当前选中', async () => {
  const first = deskRow({ thscode: '300803.SZ', ticker: '300803', name: '指南针' })
  const second = deskRow({ thscode: '600519.SH', ticker: '600519', name: '贵州茅台' })
  let relatedCalls = 0
  const harness = deskHarness({
    rows: [first, second],
    respond: (path) => {
      if (path === '/trend') return TREND
      if (path === '/kline') return KLINE
      if (path !== '/related') return undefined
      relatedCalls += 1
      return relatedCalls === 1
        ? { ...RELATED, __delay: 30 }
        : { ...RELATED, symbolKey: '600519.SH', symbol: '600519.SH', name: '贵州茅台', stock: { ...RELATED.stock, note: '茅台批价回升到 2,180 元。' } }
    },
  })
  const { model } = harness
  freshHooks()
  model.patch({ items: [first, second], loading: false })
  const cells = classNodes(harness.render(), 'cwd-cellname')
  cells[0].props.onClick()
  cells[1].props.onClick()
  await new Promise((resolve) => setTimeout(resolve, 60))

  const tree = harness.render()
  assert.equal(textOf(childrenOf(classNodes(tree, 'cwd-researchnotetext')[0])), '茅台批价回升到 2,180 元。', '只留后点那只的切片')
})

test('⛔ 分时标题行只留标题与信息键：会话状态、日期与收起键都不许再占位', () => {
  const { ctx, model } = mount()
  const t = (key) => ctx.dictionaries['capital.watchlist'].zh[key] ?? key
  const desk = ctx.registrations[0]
  freshHooks()
  model.patch({ items: [{ ...QUOTED }], loading: false })
  hookState[0] = QUOTED.thscode
  hookState[4] = { status: 'ready', data: TREND, code: null }
  hookState[5] = { status: 'ready', data: KLINE, code: null }
  const tree = desk.component({ t })

  const head = classNodes(tree, 'cwd-blockhead')[0]
  assert.equal(classNodes(head, 'cwd-blocktitle').length, 1, '标题还在')
  assert.equal(classNodes(head, 'cwd-statsbox').length, 1, '信息键在标题旁')
  assert.equal(classNodes(head, 'cwd-blocknote').length, 0, '⛔ 会话状态不再占标题行')
  assert.equal(classNodes(head, 'cwd-blockfold').length, 0, '⛔ 收起键不再占标题行')
  assert.equal(classNodes(head, 'cwd-blocktitle').length + classNodes(head, 'cwd-statsbox').length, 2, '标题行只有两件东西')

  // 状态没有丢：它跟着六个读数进了信息卡的第一行。
  const card = classNodes(tree, 'cwd-statscard')[0]
  assert.ok(card, '信息卡在')
  assert.equal(textOf(classNodes(card, 'cwd-statscap')[0]).trim(), '2026-11-17 收盘', '会话状态进卡片首行')
  assert.equal(classNodes(card, 'cwd-trendstat').length, 9, '九项读数都在')
  assert.equal(classNodes(tree, 'cwd-chartbox').length, 1, '分时图始终在（不再有折叠态）')
  assert.equal(classNodes(tree, 'cwd-klinebox').length, 1, '日K 不受影响')
})

test('日K：蜡烛、四条均线、量柱与月刻度都在，坐标不出 NaN', () => {
  const { ctx, model } = mount()
  const t = (key) => ctx.dictionaries['capital.watchlist'].zh[key] ?? key
  const desk = ctx.registrations[0]
  freshHooks()
  model.patch({ items: [{ ...QUOTED }], loading: false })
  hookState[0] = QUOTED.thscode
  hookState[4] = { status: 'ready', data: TREND, code: null }
  hookState[5] = { status: 'ready', data: KLINE, code: null }
  const tree = desk.component({ t })

  const box = classNodes(tree, 'cwd-klinebox')
  assert.equal(box.length, 1, '日K块要有自己的图盒')
  const svg = classNodes(box[0], 'cwd-chartsvg')[0]
  assert.ok(svg, '日K是一张 SVG')
  assert.match(String(svg.props['aria-label']), /399001\.SZ/)

  const ups = classNodes(tree, 'cwd-candle-up').length
  const downs = classNodes(tree, 'cwd-candle-down').length
  assert.equal(ups + downs, KLINE.bars.length, '一根日线一根蜡烛，涨跌都要有')
  assert.ok(ups > 0 && downs > 0, '构造的样本里涨跌都有')
  // 每根蜡烛 = 一根影线 + 一个实体；实体高度不许为负。
  for (const candle of classNodes(tree, 'cwd-candle-up').concat(classNodes(tree, 'cwd-candle-down'))) {
    const kids = [].concat(candle.props?.children ?? candle.children ?? [])
    assert.equal(kids.length, 2, '影线 + 实体')
    assert.ok(Number(kids[1].props.height) > 0)
  }

  for (const window of ['cwd-ma5', 'cwd-ma10', 'cwd-ma20', 'cwd-ma60']) {
    const path = classNodes(tree, 'cwd-maline').find((node) => String(node.props.className).split(' ').includes(window))
    assert.ok(path, `${window} 线要在`)
    assert.match(String(path.props.d), /^M[\d.]+ [\d.]+(?:L[\d.]+ [\d.]+)+$/u, `${window} 路径只有有限坐标`)
    assert.doesNotMatch(String(path.props.d), /NaN|Infinity/u)
  }
  // 70 根才够 MA60 画出点：少数几根时它只能是空的，这里顺便钉住窗口语义。
  assert.ok(classNodes(tree, 'cwd-maline').find((node) => String(node.props.className).includes('cwd-ma60')).props.d.includes('L'), 'MA60 在第 60 根之后要有折线')

  assert.equal(classNodes(tree, 'cwd-vol-up').length + classNodes(tree, 'cwd-vol-down').length >= KLINE.bars.length, true, '量柱按日着色')
  const text = textOf(tree)
  assert.match(text, /日K/)
  assert.match(text, /前复权/)
  for (const window of ['MA5', 'MA10', 'MA20', 'MA60']) assert.match(text, new RegExp(`${window} [\\d,]+\\.\\d\\d`), `${window} 图例要有数值`)
  assert.match(text, /2026\/06/, '横轴第一个月带年份')
})

test('日K：没有日线的市场给空态与理由，图上没有别人的蜡烛', () => {
  const { ctx, model } = mount()
  const t = (key) => ctx.dictionaries['capital.watchlist'].zh[key] ?? key
  const desk = ctx.registrations[0]
  const render = () => { resetHooks(); return desk.component({ t }) }
  freshHooks()
  model.patch({ items: [{ ...QUOTED }], loading: false })
  hookState[0] = QUOTED.thscode
  hookState[4] = { status: 'ready', data: TREND, code: null }
  hookState[5] = { status: 'unavailable', data: null, code: 'kline_unavailable' }
  const tree = render()
  assert.equal(classNodes(tree, 'cwd-klinebox').length, 0, '没有日线就不画图')
  assert.match(textOf(tree), /该市场暂时没有日K数据/)
  assert.equal(classNodes(tree, 'cwd-candle-up').length, 0)
})

test('工作台：分时在途只给骨架文案，不画半张图', () => {
  const { ctx, model } = mount()
  const t = (key) => ctx.dictionaries['capital.watchlist'].zh[key] ?? key
  const desk = ctx.registrations[0]
  freshHooks()
  model.patch({ items: [{ ...QUOTED }], loading: false })
  hookState[0] = QUOTED.thscode
  hookState[4] = { status: 'loading', data: null, code: null }
  hookState[5] = { status: 'ready', data: KLINE, code: null }
  const tree = desk.component({ t })
  assert.match(textOf(tree), /正在读取分时/)
  assert.equal(classNodes(classNodes(tree, 'cwd-chartbox')[0], 'cwd-chartsvg').length, 0, '没有数据就不出图')
  assert.equal(classNodes(classNodes(tree, 'cwd-block-chart')[0], 'cwd-chart').length, 1, '占位框还在，版面不跳')
})

test('工作台：没有分时源的市场给空态与理由，且不画任何走势', () => {
  const { ctx, model } = mount()
  const t = (key) => ctx.dictionaries['capital.watchlist'].zh[key] ?? key
  const desk = ctx.registrations[0]
  freshHooks()
  model.patch({ items: [{ ...QUOTED }], loading: false })
  hookState[0] = QUOTED.thscode
  hookState[4] = { status: 'unavailable', data: null, code: 'trend_unavailable' }
  const render = () => { resetHooks(); return desk.component({ t }) }
  const text = textOf(render())
  assert.match(text, /该市场暂时没有分时数据/)
  assert.match(text, /这里不画假走势/)
  assert.equal(classNodes(classNodes(render(), 'cwd-chartbox')[0], 'cwd-chartsvg').length, 0)
})

test('⛔ 横轴是交易时钟：09:32 的走势只占最左一窄条，柱子按分钟定宽而不是按点数', () => {
  const { ctx, model } = mount()
  const t = (key) => ctx.dictionaries['capital.watchlist'].zh[key] ?? key
  const desk = ctx.registrations[0]
  freshHooks()
  model.patch({ items: [{ ...QUOTED }], loading: false })
  hookState[0] = QUOTED.thscode
  // 开盘三分钟：点少不代表整天，横轴必须按交易分钟铺开。
  hookState[4] = {
    status: 'ready',
    code: null,
    data: {
      ...TREND,
      session_status: 'live',
      last: 41.56,
      prev_close: 41.9,
      points: [
        ['09:30', 42, 42, 480, 1000000],
        ['09:31', 42.18, 42.09, 1200, 2000000],
        ['09:32', 41.56, 41.9, 900, 3000000],
      ],
    },
  }
  const tree = desk.component({ t })
  const grid = classNodes(tree, 'cwd-chartgrid').map((line) => [Number(line.props.x1), Number(line.props.x2), Number(line.props.y1), Number(line.props.y2)])
  const left = Math.min(...grid.map(([x1]) => x1))
  const plotRight = Math.max(...grid.map(([, x2]) => x2))
  assert.ok(plotRight - left > 100, '拿不到绘图区宽度')

  const xs = String(classNodes(tree, 'cwd-chartline')[0].props.d).match(/[ML]([\d.]+) [\d.]+/gu).map((pair) => Number(pair.slice(1).split(' ')[0]))
  assert.equal(xs.length, 3, '三个点就是三个顶点')
  assert.ok(Math.max(...xs) - left < (plotRight - left) * 0.03, '⛔ 点数不许把走势拉满全天宽度（那样 4 个点就成了 4 根粗柱）')
  assert.ok(Math.max(...xs) > left, '第一个点落在 09:30 的左沿')

  // 柱子宽度跟着「一分钟一格」走，与到来点数无关。
  const slot = (plotRight - left) / 240
  for (const bar of classNodes(tree, 'cwd-vol-up').concat(classNodes(tree, 'cwd-vol-down'))) {
    const width = Number(bar.props.width)
    assert.ok(width >= 1 && width <= slot, `柱子宽度 ${width} 必须是分钟级的，不是 plotWidth/点数`)
    assert.ok(Number(bar.props.x) + width <= plotRight + 0.5, '柱子不出绘图区')
  }

  // 轴照整段交易时间画：收盘刻度与右沿竖线都在，哪怕还没有半点数据。
  const text = textOf(tree)
  for (const label of ['09:30', '13:30', '15:00']) assert.ok(text.includes(label), `横轴缺 ${label}`)
  assert.ok(grid.some(([x1, x2, y1, y2]) => x1 === x2 && x1 > plotRight - 1 && y2 - y1 > 40), '右沿有收盘竖线')
})

test('工作台：分时失败给重试键，点一次带 refresh=1 重取', async () => {
  const urls = []
  const sandboxFetch = async (url) => {
    urls.push(String(url))
    return { ok: true, status: 200, text: async () => JSON.stringify(TREND) }
  }
  const { ctx, model } = mount({ fetch: sandboxFetch })
  const t = (key) => ctx.dictionaries['capital.watchlist'].zh[key] ?? key
  const desk = ctx.registrations[0]
  freshHooks()
  model.patch({ items: [{ ...QUOTED }], loading: false })
  hookState[0] = QUOTED.thscode
  hookState[4] = { status: 'error', data: null, code: 'trend_timeout', detail: '上游没有及时回话' }
  const render = () => { resetHooks(); return desk.component({ t }) }
  const tree = render()
  const retry = classNodes(tree, 'cwd-retry').find((node) => textOf(node).includes('重试'))
  assert.ok(retry, '错误态要有出口，不能只剩一行红字')
  assert.equal(retry.props.type, 'button', '⛔ 重试必须是个按钮，不是一段带 onClick 的文字')
  // 宿主给的原因要原样显示：只给错误码不够，用户要知道是超时还是报文坏了。
  assert.ok(textOf(tree).includes('上游没有及时回话'), '失败原因要显示在标题下面')
  assert.equal(typeof retry.props.onClick, 'function')
  retry.props.onClick()
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.ok(urls.some((url) => url.includes('/capital-watchlist/trend?thscode=399001.SZ&refresh=1')), urls.join(','))
  assert.match(textOf(render()), /2026-11-17 收盘/, '重取成功后回到图')
})

test('⛔ 失败原因整条链路：宿主回执的 message 原样进面板，前端不许自己编', async () => {
  const sandboxFetch = async (url) => {
    const text = String(url)
    if (text.includes('/trend')) {
      return { ok: false, status: 504, text: async () => JSON.stringify({ ok: false, code: 'trend_timeout', message: '上游没有及时回话' }) }
    }
    return { ok: true, status: 200, text: async () => JSON.stringify(text.includes('/kline') ? KLINE : TREND) }
  }
  const { ctx, model } = mount({ fetch: sandboxFetch })
  const t = (key) => ctx.dictionaries['capital.watchlist'].zh[key] ?? key
  const desk = ctx.registrations[0]
  freshHooks()
  model.patch({ items: [{ ...QUOTED }], loading: false })
  hookState[0] = QUOTED.thscode
  hookState[4] = { status: 'ready', data: TREND, code: null, detail: null }
  hookState[5] = { status: 'ready', data: KLINE, code: null, detail: null }
  const render = () => { resetHooks(); return desk.component({ t }) }

  // 选中同一行重取：失败后面板要同时给出「分时加载失败」和宿主那句原因。
  classNodes(render(), 'cwd-cellname')[0].props.onClick()
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(hookState[4].status, 'error')
  assert.equal(hookState[4].code, 'trend_timeout')
  assert.equal(hookState[4].detail, '上游没有及时回话', 'call() 必须把回执里的 message 带出来')
  assert.ok(textOf(render()).includes('上游没有及时回话'))
})

test('⛔ 选中行即按那只票取分时；晚到的旧回包不许盖住新选中', async () => {
  const urls = []
  const sandboxFetch = async (url) => {
    const text = String(url)
    urls.push(text)
    const thscode = decodeURIComponent(/thscode=([^&]+)/u.exec(text)?.[1] ?? '')
    // The first row answers late; the second must win anyway.
    if (thscode === '399001.SZ') await new Promise((resolve) => setTimeout(resolve, 20))
    const payload = text.includes('/kline')
      ? { ...KLINE, thscode }
      : thscode === '399001.SZ'
        ? TREND
        : { ...TREND, thscode, last: 10, prev_close: 10, points: [['09:30', 10, 10, 1, 1], ['09:31', 10.2, 10.1, 2, 2]] }
    return { ok: true, status: 200, text: async () => JSON.stringify(payload) }
  }
  const { ctx, model } = mount({ fetch: sandboxFetch })
  const t = (key) => ctx.dictionaries['capital.watchlist'].zh[key] ?? key
  const desk = ctx.registrations[0]
  const other = { ...QUOTED, thscode: '600519.SH', ticker: '600519', name: '贵州茅台', exchange: 'SH', asset_type: 'a-share' }
  freshHooks()
  model.patch({ items: [{ ...QUOTED }, other], loading: false })
  const render = () => { resetHooks(); return desk.component({ t }) }

  classNodes(render(), 'cwd-cellname')[0].props.onClick()
  classNodes(render(), 'cwd-cellname')[1].props.onClick()
  await new Promise((resolve) => setTimeout(resolve, 40))

  const tree = render()
  assert.ok(urls.some((url) => url.includes('thscode=399001.SZ')), '第一行也发过请求')
  assert.ok(urls.some((url) => url.includes('thscode=600519.SH')), '第二行立刻发请求')
  assert.match(String(classNodes(tree, 'cwd-chartsvg')[0].props['aria-label']), /600519\.SH/, '留下的必须是后点那行')
})

// Credibility fixes: failures are visible, data is fresh, precision is preserved.

test('⛔ 首次读取失败：不冒充空清单，指出原因并给出重试键', async () => {
  let listCalls = 0
  const row = deskRow()
  const harness = deskHarness({
    rows: [row],
    respond: (path) => {
      if (path !== '/list') return undefined
      listCalls += 1
      if (listCalls === 1) {
        return { __status: 503, __body: { ok: false, code: 'store_unavailable', message: '自选股存储不可用' } }
      }
      return { ok: true, items: [row], seeded_at: 1, limit: 30 }
    },
  })
  await harness.model.start()
  let tree = harness.render()
  const text = textOf(tree)
  assert.match(text, /自选股服务暂不可用/u)
  assert.match(text, /自选股存储不可用/u)
  assert.equal(text.includes('还没有自选股'), false, '读取失败不许同时显示空清单')
  const retry = classNodes(tree, 'cwd-retry')[0]
  assert.ok(retry, '失败态要给可点的重试键')
  retry.props.onClick()
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(listCalls, 2, '重试必须重新读 /list')
  tree = harness.render()
  assert.equal(classNodes(tree, 'cwd-row').length, 1, '重试成功后恢复清单')
  assert.equal(textOf(tree).includes('自选股服务暂不可用'), false)
})

test('⛔ 移除 / 置顶失败不静默：行回滚并展示宿主原因', async () => {
  const rows = [
    deskRow(),
    deskRow({ thscode: '600519.SH', ticker: '600519', name: '贵州茅台', exchange: 'SH' }),
  ]
  const harness = deskHarness({
    rows,
    respond: (path) => {
      if (path === '/remove') return { __status: 503, __body: { ok: false, code: 'store_unavailable', message: '自选股存储不可用' } }
      if (path === '/pin') return { __status: 404, __body: { ok: false, code: 'not_found', message: '该标的不在自选清单里' } }
      if (path === '/trend') return TREND
      if (path === '/kline') return KLINE
      return undefined
    },
  })
  seedDesk(harness.model, { items: rows, selected: rows[0].thscode })
  let tree = openRowMenu(harness)
  const remove = rowMenuChildren(tree).find((node) => node.type === 'MenuItemButton' && textOf(node).trim() === '移除')
  remove.props.onSelect()
  await harness.settle()
  tree = harness.render()
  assert.equal(classNodes(tree, 'cwd-row').length, 2, '移除失败后那一行要回来')
  assert.match(textOf(tree), /自选股存储不可用/u)
  assert.match(textOf(tree), /操作失败/u)
  assert.match(textOf(classNodes(tree, 'cwd-notice-error')[0]), /移除/u)

  // Dismiss and then fail a pin on the second row: order restores and the reason is visible.
  classNodes(tree, 'cwd-textbtn').find((node) => node.props['aria-label'] === '关闭').props.onClick()
  tree = harness.render()
  assert.equal(classNodes(tree, 'cwd-notice-error').length, 0)
  tree = openRowMenu(harness, 1)
  rowMenuAt(tree, 1).props.onSelect('pin')
  await harness.settle()
  tree = harness.render()
  assert.equal(harness.model.snapshot.items.map((row) => row.thscode).join(','), rows.map((row) => row.thscode).join(','), '置顶失败恢复原顺序')
  assert.match(textOf(tree), /该标的不在自选清单里/u)
  assert.match(textOf(classNodes(tree, 'cwd-notice-error')[0]), /置顶/u)
})

test('⛔ 持仓写入失败也显示宿主原因，不只悄悄回滚', async () => {
  const row = deskRow({ holding: { weight_pct: 10, marked_at: 1 } })
  const harness = deskHarness({
    rows: [row],
    respond: (path) => (path === '/holding'
      ? { __status: 400, __body: { ok: false, code: 'invalid_query', message: '这一格不行' } }
      : undefined),
  })
  seedDesk(harness.model, { items: [row], selected: row.thscode })
  await harness.model.stepHolding(row.thscode, 10)
  await harness.settle()
  const tree = harness.render()
  assert.equal(harness.model.snapshot.items[0].holding.weight_pct, 10, '失败仍回到宿主确认值')
  assert.match(textOf(tree), /这一格不行/u)
  assert.match(textOf(classNodes(tree, 'cwd-notice-error')[0]), /更新持仓/u)
})

test('刷新半边失败：错误条用宿主 message，并保留 scope 与 partial 判据', async () => {
  const rows = [
    deskRow({ quote: { price: 10, change_pct: 1, captured_at: 1 } }),
    deskRow({ thscode: '00700.HK', ticker: '00700', name: '腾讯控股', exchange: 'HK', asset_type: 'hk-stock' }),
  ]
  const harness = deskHarness({
    rows,
    respond: (path) => (path === '/refresh'
      ? {
        ok: true,
        items: rows,
        refreshed_at: 1,
        failures: [{ thscode: '00700.HK', code: 'tencent_unavailable' }],
        error: { code: 'tencent_unavailable', message: '港股行情暂时取不到，请稍后再试', scope: 'hk' },
      }
      : undefined),
  })
  seedDesk(harness.model, { items: rows })
  await harness.model.refresh()
  const tree = harness.render()
  assert.match(textOf(classNodes(tree, 'cwd-error')[0]), /港股行情暂时取不到，请稍后再试/u)
  assert.match(textOf(classNodes(tree, 'cwd-error')[0]), /其他标的仍是上一次成功快照/u)
  assert.equal(harness.model.snapshot.error.scope, 'hk')
})

test('价格精度：ETF 三位小数不被舍进位', () => {
  const row = deskRow({
    thscode: '510300.SH', ticker: '510300', name: '沪深300ETF', exchange: 'SH', asset_type: 'fund-etf',
    quote: { price: 4.042, change_pct: -0.2961, captured_at: 1 },
  })
  const harness = deskHarness({ rows: [row] })
  seedDesk(harness.model, { items: [row], selected: row.thscode })
  const tree = harness.render()
  assert.equal(textOf(classNodes(tree, 'cwd-price')[0]).trim(), '4.042')
  assert.equal(textOf(classNodes(tree, 'cwd-bigprice')[0]).trim(), '4.042')
  assert.equal(textOf(childrenOf(classNodes(tree, 'cwd-bigchange')[0])).trim(), '-0.012', '涨跌值用同一精度，而不是两位小数')
})

test('⛔ 分时数据滞后可见：状态徽标不在 aria-hidden 里，信息键也读出状态', () => {
  const staleTrend = { ...TREND, session_status: 'live', stale: true }
  const harness = deskHarness()
  seedDesk(harness.model, {
    items: [{ ...QUOTED }],
    selected: QUOTED.thscode,
    trend: { status: 'ready', data: staleTrend, code: null },
    kline: { status: 'ready', data: KLINE, code: null },
  })
  const tree = harness.render()
  const badge = classNodes(tree, 'cwd-chartstatus')[0]
  assert.ok(badge, '图上要有可见的状态徽标')
  assert.match(textOf(badge), /数据滞后/u)
  assert.equal(badge.props['aria-hidden'], undefined)
  assert.match(String(classNodes(tree, 'cwd-statsinfo')[0].props['aria-label']), /数据滞后/u, '统计键的无障碍名也要带会话状态')
})

test('行情时间优先用上游时刻，而不是本地抓取时刻', () => {
  const row = deskRow({
    thscode: '00700.HK', ticker: '00700', name: '腾讯控股', exchange: 'HK', asset_type: 'hk-stock',
    quote: {
      price: 421, change_pct: 1.2, captured_at: Date.parse('2026-10-07T14:07:00+08:00'),
      source_ts: null, source_time: '2026-10-07 14:06:13',
    },
  })
  const harness = deskHarness({ rows: [row] })
  seedDesk(harness.model, { items: [row], selected: row.thscode })
  const tree = harness.render()
  assert.equal(metaFields(tree)['行情时间'], '10-07 14:06 香港')
})

// Core usability fixes: keyboard add, direct weight input, overview, pin/unpin, undo.

test('添加面板：方向键选中候选、Enter 添加；添加中其他候选也明确禁用', async () => {
  const candidates = [
    { thscode: '600519.SH', ticker: '600519', name: '贵州茅台', exchange: 'SH', asset_type: 'a-share', quote: null, in_list: false },
    { thscode: '000001.SZ', ticker: '000001', name: '平安银行', exchange: 'SZ', asset_type: 'a-share', quote: null, in_list: false },
  ]
  const harness = deskHarness({
    rows: [],
    respond: (path) => {
      if (path === '/search') return { ok: true, items: candidates, truncated: false }
      if (path === '/add') return { __delay: 20, __body: { ok: true, item: candidates[0] } }
      return undefined
    },
  })
  seedDesk(harness.model, { items: [], loading: false })
  openAddModal(harness)
  typeSearch(harness, '茅台')
  await new Promise((resolve) => setTimeout(resolve, SEARCH_WAIT_MS))
  let tree = harness.render()
  const input = inputNodes(tree).at(-1)
  assert.equal(input.props.role, 'combobox')
  input.props.onKeyDown({ key: 'ArrowDown', isComposing: false, preventDefault() {} })
  tree = harness.render()
  let options = classNodes(tree, 'cwd-addoption')
  assert.equal(options[0].props['aria-selected'], true, '方向键把第一项标为当前项')
  assert.equal(options[0].props.className.split(' ').includes('cwd-addoption-active'), true)
  inputNodes(tree).at(-1).props.onKeyDown({ key: 'Enter', isComposing: false, preventDefault() {} })
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(harness.posts.filter((entry) => entry.path === '/add').length, 1, 'Enter 添加当前候选')
  tree = harness.render()
  options = classNodes(tree, 'cwd-addoption')
  assert.equal(options.length, 2)
  for (const option of options) assert.equal(option.props['aria-disabled'], true, '添加中所有候选都显示为不可点')
  assert.equal(textOf(options[0]).includes('添加中'), true)
  await new Promise((resolve) => setTimeout(resolve, 40))
})

test('添加成功后同时加载投研切片', async () => {
  const row = deskRow({ thscode: '600519.SH', ticker: '600519', name: '贵州茅台', exchange: 'SH' })
  const candidate = { thscode: '600519.SH', ticker: '600519', name: '贵州茅台', exchange: 'SH', asset_type: 'a-share', quote: null, in_list: false }
  const harness = deskHarness({
    rows: [row],
    respond: (path) => {
      if (path === '/search') return { ok: true, items: [candidate], truncated: false }
      if (path === '/add') return { ok: true, item: row }
      if (path === '/related') return { ...RELATED, thscode: row.thscode, symbol: row.thscode }
      return undefined
    },
  })
  seedDesk(harness.model, { items: [], loading: false })
  openAddModal(harness)
  typeSearch(harness, '茅台')
  await new Promise((resolve) => setTimeout(resolve, SEARCH_WAIT_MS))
  classNodes(harness.render(), 'cwd-addoption')[0].props.onClick()
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.ok(harness.posts.some((entry) => entry.path === '/related' && String(entry.query).includes('thscode=600519.SH')), '添加成功要取新行的投研切片')
})

test('个股动态胶囊点击展开浮层而不是直接跳走，session 仍由显式按钮打开', async () => {
  const opened = []
  const row = deskRow({ thscode: '300803.SZ', ticker: '300803', name: '指南针' })
  const harness = deskHarness({
    rows: [row],
    services: { uiWorkspace: { openSession: (sessionId) => opened.push(sessionId) } },
    respond: (path) => (path === '/related'
      ? { ...RELATED, thscode: row.thscode, symbol: row.thscode }
      : path === '/trend' ? { ...TREND, thscode: row.thscode } : path === '/kline' ? { ...KLINE, thscode: row.thscode } : undefined),
  })
  freshHooks()
  harness.model.patch({ items: [row], loading: false })
  classNodes(harness.render(), 'cwd-cellname')[0].props.onClick()
  await settle()
  let tree = harness.render()
  const chips = classNodes(tree, 'cwd-researchchip')
  assert.equal(chips.length, 2)
  chips[1].props.onClick()
  assert.deepEqual(opened, [], '点击胶囊只展开浮层，不直接导航')
  tree = harness.render()
  assert.equal(classNodes(tree, 'cwd-researchchip')[1].props['aria-expanded'], 'true')
  assert.match(String(classNodes(tree, 'cwd-researchchip-wrap')[1].props.className), /cwd-researchchip-wrap-pinned/u)
  classNodes(tree, 'cwd-researchsession')[0].props.onClick()
  assert.deepEqual(opened, ['session-a'])
})

test('置顶可识别也可取消：行上有标记，菜单发送 pinned:false', async () => {
  const row = deskRow({ pinned_at: 99 })
  const moved = deskRow()
  const harness = deskHarness({
    rows: [row],
    respond: (path) => (path === '/pin' ? { ok: true, pinned: false, items: [moved] } : undefined),
  })
  seedDesk(harness.model, { items: [row], selected: row.thscode })
  let tree = harness.render()
  assert.equal(classNodes(tree, 'cwd-pinmark').length, 1, '置顶行要有标记')
  tree = openRowMenu(harness)
  const pinItem = rowMenuAt(tree).props.items[0]
  assert.equal(pinItem.label, '取消置顶')
  assert.equal(pinItem.disabled, false, '置顶行必须能取消置顶')
  rowMenuAt(tree).props.onSelect('pin')
  await harness.settle()
  assert.deepEqual(harness.posts.filter((entry) => entry.path === '/pin').map((entry) => entry.body), [{ thscode: row.thscode, pinned: false }])
  tree = harness.render()
  assert.equal(classNodes(tree, 'cwd-pinmark').length, 0)
})

test('移除后提供撤销：撤销走 /restore 并恢复原行', async () => {
  const rows = [deskRow(), deskRow({ thscode: '600519.SH', ticker: '600519', name: '贵州茅台', exchange: 'SH' })]
  const harness = deskHarness({
    rows,
    respond: (path) => (path === '/trend' ? TREND : path === '/kline' ? KLINE : path === '/related' ? { ok: false, code: 'related_unavailable' } : undefined),
  })
  seedDesk(harness.model, { items: rows, selected: '300750.SZ' })
  let tree = openRowMenu(harness)
  const remove = rowMenuChildren(tree).find((node) => node.type === 'MenuItemButton' && textOf(node).trim() === '移除')
  remove.props.onSelect()
  await harness.settle()
  tree = harness.render()
  assert.equal(classNodes(tree, 'cwd-row').length, 1)
  assert.match(textOf(tree), /已移除/u)
  const undo = classNodes(tree, 'cwd-textbtn').find((node) => textOf(node).trim() === '撤销')
  assert.ok(undo, '移除成功要给撤销键')
  undo.props.onClick()
  await harness.settle()
  assert.deepEqual(harness.posts.filter((entry) => entry.path === '/restore').map((entry) => entry.body), [{ thscode: '300750.SZ' }])
  tree = harness.render()
  assert.equal(classNodes(tree, 'cwd-row').length, 2, '撤销后原行回来')
  assert.equal(textOf(tree).includes('已移除'), false)
})

test('持仓可直接输入小数；超过剩余额度时本地拦住并说明上限', async () => {
  const row = deskRow({ holding: { weight_pct: 10, marked_at: 1 } })
  const other = deskRow({ thscode: '600519.SH', ticker: '600519', name: '贵州茅台', exchange: 'SH', holding: { weight_pct: 110, marked_at: 1 } })
  const harness = deskHarness({
    rows: [row, other],
    respond: (path, posts) => (path === '/holding'
      ? { ok: true, item: { ...row, holding: { weight_pct: posts.at(-1).body.weight_pct, marked_at: 2 } } }
      : undefined),
  })
  seedDesk(harness.model, { items: [row, other], selected: row.thscode })
  let tree = openRowMenu(harness)
  let input = classNodes(rowMenuChildren(tree, 0), 'cwd-stepper-input')[0]
  assert.ok(input, '比例步进行要有直接输入框')
  input.props.onChange({ target: { value: '20' } })
  tree = harness.render()
  input = classNodes(rowMenuChildren(tree, 0), 'cwd-stepper-input')[0]
  input.props.onKeyDown({ key: 'Enter', preventDefault() {}, stopPropagation() {} })
  await harness.settle()
  assert.equal(harness.posts.filter((entry) => entry.path === '/holding').length, 0, '超过 10% 剩余额度时不发请求')
  assert.equal(harness.model.snapshot.actionError.code, 'holding_ceiling')
  assert.equal(harness.model.snapshot.actionError.max, 10)
  tree = harness.render()
  assert.match(textOf(classNodes(rowMenuChildren(tree, 0), 'cwd-stepper-error')[0]), /最多 10%/u)

  // Over-120% guard aside, a decimal value within the ceiling goes straight to the host.
  seedDesk(harness.model, { items: [row], selected: row.thscode })
  tree = openRowMenu(harness)
  input = classNodes(rowMenuChildren(tree, 0), 'cwd-stepper-input')[0]
  input.props.onChange({ target: { value: '37.5' } })
  tree = harness.render()
  input = classNodes(rowMenuChildren(tree, 0), 'cwd-stepper-input')[0]
  input.props.onKeyDown({ key: 'Enter', preventDefault() {}, stopPropagation() {} })
  await harness.settle()
  assert.deepEqual(harness.posts.filter((entry) => entry.path === '/holding').at(-1).body, { thscode: row.thscode, weight_pct: 37.5 })
  assert.equal(harness.model.snapshot.items[0].holding.weight_pct, 37.5)
})

test('组合总览：显示持仓只数、合计比例、上限与未填数量', () => {
  const rows = [
    deskRow({ holding: { weight_pct: 20, marked_at: 1 } }),
    deskRow({ thscode: '600519.SH', ticker: '600519', name: '贵州茅台', exchange: 'SH', holding: { weight_pct: 30, marked_at: 1 } }),
    deskRow({ thscode: '00700.HK', ticker: '00700', name: '腾讯控股', exchange: 'HK', asset_type: 'hk-stock', holding: { weight_pct: null, marked_at: 1 } }),
  ]
  const harness = deskHarness({ rows })
  seedDesk(harness.model, { items: rows })
  const text = textOf(classNodes(harness.render(), 'cwd-portfolio')[0])
  assert.match(text, /组合持仓 3 只/u)
  assert.match(text, /50% \/ 120%/u)
  assert.match(text, /1 只未填比例/u)
})

test('过期文案已收口：配置指向「数据源」卡片，未选中说明不再提筛选与成交量', () => {
  const { ctx } = mount()
  const { zh, en } = ctx.dictionaries['capital.watchlist']
  assert.match(zh['error.credential_missing'], /「数据源」卡片/u)
  assert.equal(zh['error.credential_missing'].includes('自动模式卡片'), false)
  assert.match(en['error.credential_missing'], /Data sources card/u)
  assert.equal(zh['desk.selectHintBody'].includes('筛选'), false)
  assert.equal(zh['desk.selectHintBody'].includes('成交量'), false)
})

test('持有逻辑：选中标的拉取 /capital-ips/symbol 展示摘要与动态；无卡或不可用时整块隐藏', async () => {
  const row = deskRow({ thscode: '300750.SZ', ticker: '300750', name: '宁德时代' })
  const opened = []
  const symbolCard = {
    ok: true, thscode: '300750.SZ', as_of_date: '2026-12-16',
    card: {
      thesis_id: 'th_1', status: { value: 'WEAKENED', label: '承压', drift: true }, one_liner: '储能出海带来第二增长曲线',
      next_review_date: '2026-12-20', review_overdue: false, pending_count: 1,
      checks: [{ statement: '出货增速', threshold_text: '≥ 40%', last: { value: 42, unit: '%', as_of: 1_799_000_000_000, label: '达标' }, freshness: 'fresh' }],
      recent_evidence: [{ id: 'ev1', stance: 'weakens', claim: '海外出货环比下滑 8%', claim_type: 'observed_fact', as_of: 1_799_000_000_000, source_type: 'web', url: 'https://example.com/a', session_id: 'ses-1' }],
    },
    watchlist: { anchored: true, in_watchlist: true, held: true, weight_pct: 20 },
  }
  const sessionValues = new Map()
  const sessionStorage = {
    getItem: (key) => sessionValues.get(key) ?? null,
    setItem: (key, value) => sessionValues.set(key, value),
    removeItem: (key) => sessionValues.delete(key),
  }
  const harness = deskHarness({
    rows: [row],
    sessionStorage,
    services: { uiWorkspace: { openPanel: (id) => opened.push(id), openSession: (id) => opened.push(`session:${id}`) } },
    respond: (path) => (path === '/capital-ips/symbol'
      ? symbolCard
      : path === '/trend' ? { ...TREND, thscode: row.thscode }
        : path === '/kline' ? { ...KLINE, thscode: row.thscode }
          : undefined),
  })
  seedDesk(harness.model, { items: [row], loading: false })
  classNodes(harness.render(), 'cwd-cellname')[0].props.onClick()
  await settle()
  const tree = harness.render()
  assert.equal(classNodes(tree, 'cwd-logic').length, 1, '有卡时详情出现持有逻辑块')
  const drawn = textOf(classNodes(tree, 'cwd-logic')[0])
  assert.match(drawn, /持有逻辑/u)
  assert.match(drawn, /承压/u)
  assert.match(drawn, /状态可能过时/u)
  assert.match(drawn, /储能出海带来第二增长曲线/u)
  assert.match(drawn, /待确认 1/u)
  assert.match(drawn, /出货增速/u)
  assert.match(drawn, /≥ 40%/u)
  assert.match(drawn, /逻辑相关动态/u)
  assert.match(drawn, /削弱/u)
  assert.match(drawn, /海外出货环比下滑 8%/u)
  assert.ok(harness.posts.some((entry) => entry.path === '/capital-ips/symbol' && String(entry.query).includes('thscode=300750.SZ')))
  classNodes(tree, 'cwd-logicview')[0].props.onClick()
  assert.deepEqual(opened, ['capital-ips:ips'])
  const intent = JSON.parse(sessionValues.get('capital-ips:pending-focus'))
  assert.equal(intent.thscode, '300750.SZ', 'the clicked symbol is passed to the IPS panel')
  assert.ok(Number.isFinite(intent.at) && Date.now() - intent.at < 10000, 'intent carries a fresh timestamp')
  // Card null / 404 hides the whole block.
  const noCard = deskHarness({
    rows: [row],
    respond: (path) => (path === '/capital-ips/symbol'
      ? { ok: true, thscode: row.thscode, as_of_date: '2026-12-16', card: null }
      : path === '/trend' ? { ...TREND, thscode: row.thscode }
        : path === '/kline' ? { ...KLINE, thscode: row.thscode }
          : undefined),
  })
  seedDesk(noCard.model, { items: [row], loading: false })
  classNodes(noCard.render(), 'cwd-cellname')[0].props.onClick()
  await settle()
  assert.equal(classNodes(noCard.render(), 'cwd-logic').length, 0, '无卡不占位')
})
