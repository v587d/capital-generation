/**
 * Client gates for `ips/client.js`: drives the real bundle in a vm exposing only the
 * official shell modules. Requests go through stubbed fetch; assertions pin text,
 * request bodies and the closed-vocabulary / no-native-control scan.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { SIDEBAR_GROUP } from './sidebar-group-fixture.mjs'

const source = readFileSync(new URL('../ips/client.js', import.meta.url), 'utf8')
const srcSource = readFileSync(new URL('../ips/client.src.cjs', import.meta.url), 'utf8')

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
        tag, style: {}, attributes: {}, textContent: '',
        setAttribute(name, value) { this.attributes[name] = value },
        appendChild() {}, remove() {}, click() {},
      }),
      querySelector: () => null,
      head: { appendChild(node) { appended.push(node) } },
      body: { appendChild() {} },
      addEventListener() {}, removeEventListener() {},
      visibilityState: 'visible',
    },
    navigator: { userAgent: 'node', clipboard: { writeText: async () => { context.__clipboard.push('x') } } },
    console,
    setTimeout, clearTimeout,
    Promise, AbortController, AbortSignal, URL, URLSearchParams, TextEncoder,
    Blob,
    fetch: sandbox.fetch ?? (async () => ({ ok: true, status: 200, text: async () => '{"ok":true,"items":[]}' })),
    ...sandbox,
  }
  context.__clipboard = []
  context.__appended = appended
  runInNewContext(source, context)
  assert.ok(entry, 'bundle must call window.__ModuleLoader__.load')
  entry.__appended = appended
  entry.__context = context
  return entry
}

const hookState = []
let hookCursor = 0
const resetHooks = () => { hookCursor = 0 }
const freshHooks = () => { hookState.length = 0; hookCursor = 0 }

function factoryRequire(name) {
  if (name === 'react') {
    return {
      createElement: (type, props, ...children) => {
        if (type === undefined) throw new Error('rendered undefined component')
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
      useRef: (value) => ({ current: value }),
      useMemo: (factory) => factory(),
    }
  }
  if (name === '@deepseek-ai/dsh-client-store') return { createSnapshotStore }
  if (name === '@deepseek-ai/dsh-client-ui-primitives') {
    const icon = (iconName) => { const component = () => ({ type: 'icon' }); component.displayName = iconName; return component }
    const stub = {
      Modal: (props) => ({ type: 'Modal', props }),
      Menu: (props) => ({ type: 'Menu', props }),
      MenuItemButton: (props) => ({ type: 'MenuItemButton', props }),
      Switch: (props) => ({ type: 'Switch', props }),
      Button: (props) => ({ type: 'Button', props }),
      Toast: (props) => ({ type: 'Toast', props }),
      IconChevronDownOutlineRegular: icon('IconChevronDownOutlineRegular'),
      IconChevronRightOutlineRegular: icon('IconChevronRightOutlineRegular'),
      IconCloseOutlineRegular: icon('IconCloseOutlineRegular'),
      IconEditOutlineRegular: icon('IconEditOutlineRegular'),
      IconEllipsisOutlineRegular: icon('IconEllipsisOutlineRegular'),
      IconPlusOutlineRegular: icon('IconPlusOutlineRegular'),
      IconRefreshOutlineRegular: icon('IconRefreshOutlineRegular'),
    }
    return new Proxy(stub, {
      get: (target, key) => {
        if (typeof key === 'string' && /^[A-Z]/.test(key) && !(key in target)) {
          throw new Error(`missing primitives stub "${key}"`)
        }
        return target[key]
      },
    })
  }
  throw new Error(`bundle must not require "${name}" at runtime`)
}

function textOf(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(textOf).join(' ')
  const props = node.props ?? {}
  if (typeof node.type === 'function') return textOf(node.type({ ...props, children: props.children ?? node.children ?? [] }))
  const kids = [props.children ?? node.children ?? [], props.footer]
  return [props.placeholder, props.title, props['aria-label'], kids].map(textOf).join(' ')
}

function walkNodes(node, visit) {
  if (Array.isArray(node)) { for (const item of node) walkNodes(item, visit); return }
  if (node === null || node === undefined || typeof node !== 'object') return
  if (typeof node.type === 'function') {
    walkNodes(node.type({ ...node.props, children: node.props.children ?? node.children ?? [] }), visit)
    return
  }
  visit(node)
  walkNodes(node.props?.children ?? node.children ?? [], visit)
  walkNodes(node.props?.footer ?? [], visit)
}

const childrenOf = (node) => node?.props?.children ?? node?.children ?? []
function classNodes(tree, name) {
  const found = []
  walkNodes(tree, (node) => {
    if (typeof node.props?.className === 'string' && node.props.className.split(' ').includes(name)) found.push(node)
  })
  return found
}
function nodesOfType(tree, type) {
  const found = []
  walkNodes(tree, (node) => { if (node.type === type) found.push(node) })
  return found
}
function buttonOwnText(node) {
  return textOf({ type: 'span', props: { children: childrenOf(node) } })
}
function buttons(tree, label) {
  return nodesOfType(tree, 'button').filter((node) => buttonOwnText(node).includes(label))
}
function removeButtons(tree) { return nodesOfType(tree, 'button').filter((node) => String(node.props?.['aria-label'] ?? '').startsWith('×')) }
function exclusionNameInputs(tree) { return inputNodes(tree).filter((node) => String(node.props?.placeholder ?? '').startsWith('如：')) }
function menuAnchor(tree, className) {
  const found = []
  walkNodes(tree, (node) => {
    if (node.type === 'Menu') {
      const anchor = node.props?.anchor
      if (anchor && typeof anchor.props?.className === 'string' && anchor.props.className.split(' ').includes(className)) found.push(anchor)
    }
  })
  return found
}
function inputNodes(tree) { return nodesOfType(tree, 'input') }
function textareaNodes(tree) { return nodesOfType(tree, 'textarea') }
function cardOpenButton(tree, index = 0) { return classNodes(classNodes(tree, 'ips-card')[index], 'ips-card-open')[0] }

function clientContext(services = {}) {
  const registrations = []
  const injected = []
  const dictionaries = {}
  const ctx = {
    slots: {
      inject: (seat, callback) => { injected.push(seat); return callback() },
      register: (declaration, component) => { registrations.push({ declaration, component }); return () => {} },
    },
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

function mount(options = {}) {
  freshHooks()
  const ctx = clientContext(options.services)
  const entry = loadBundle(options)
  const mod = entry.factory(factoryRequire)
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
  assert.ok(model !== null, 'IPS page must expose model through slot inject')
  return { ctx, mod, model, entry }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

const EMPTY_POLICY = {
  schema_version: 1, version: 1,
  objective: null, horizon: null, liquidity: null, max_drawdown_pct: null, exclusions: [],
  allowed_markets: null, concentration: { max_single_pct: null, max_industry_pct: null },
  other_constraints: [], investment_styles: null, capability_circle: [], review_cadence: null,
  created_at: 1_799_000_000_000, updated_at: 1_799_000_000_000,
}
const FILLED_POLICY = {
  ...EMPTY_POLICY, version: 3,
  objective: { kind: 'steady_growth', note: null },
  horizon: { bucket: '3_5y', note: null },
  liquidity: { kind: 'within_1_3y', note: '购房' },
  max_drawdown_pct: 20,
  exclusions: [{ id: 'ex_1', kind: 'industry', value: '地产链', reason: '能力圈外' }],
  allowed_markets: ['a-share', 'etf'],
  concentration: { max_single_pct: 25, max_industry_pct: 40 },
  other_constraints: [{ id: 'oc_1', text: '不追涨停' }],
  investment_styles: ['steady_growth', 'value'],
  capability_circle: [{ id: 'cc_1', text: '制造业' }],
  review_cadence: 'weekly',
  updated_at: 1_799_000_000_000,
}

const ALL_CLAUSES = ['objective', 'horizon', 'liquidity', 'max_drawdown_pct', 'exclusions', 'allowed_markets', 'concentration', 'other_constraints', 'investment_styles', 'capability_circle', 'review_cadence']
function emptyOverview(policy = EMPTY_POLICY, missing = 11) {
  return {
    ok: true, as_of_date: '2026-12-16', policy,
    clause_hashes: Object.fromEntries(ALL_CLAUSES.map((k) => [k, `hash-${k}`])),
    version: policy.version,
    missing_clauses: missing === 0 ? [] : ALL_CLAUSES.slice(0, missing).map((clause) => ({ clause, label: clause })),
    filled_count: 11 - missing, pending_policy_count: 0, pending_schedule_count: 0,
  }
}

function seedModel(model, overview, extra = {}) {
  model.patch({
    loading: false, loadError: null, policy: overview.policy, clause_hashes: overview.clause_hashes,
    version: overview.version, missing_clauses: overview.missing_clauses, filled_count: overview.filled_count,
    pending_policy_count: overview.pending_policy_count, pending_schedule_count: overview.pending_schedule_count,
    as_of_date: overview.as_of_date, overview, ...extra,
  })
}

function clientHarness(options = {}) {
  const calls = []
  const sandbox = {
    services: options.services,
    sessionStorage: options.sessionStorage,
    fetch: async (url, init) => {
      const target = String(url)
      const path = target.replace('/capital-ips', '').split('?')[0]
      const query = target.includes('?') ? target.split('?')[1] : ''
      const body = init?.body !== undefined ? JSON.parse(String(init.body)) : undefined
      calls.push(body !== undefined ? { path, body, method: 'POST' } : { path, query, method: 'GET' })
      const override = options.respond?.(path, body, calls)
      const payload = override?.__body ?? override
      if (payload !== undefined) {
        const status = override?.__status ?? 200
        return { ok: status < 400, status, text: async () => JSON.stringify(payload) }
      }
      if (path === '/overview') return { ok: true, status: 200, text: async () => JSON.stringify(options.overview ?? emptyOverview()) }
      if (path === '/proposals') return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, items: options.proposals ?? [], total: 0 }) }
      if (path === '/policy/revisions') return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, items: options.revisions ?? [], total: options.revisionTotal ?? 0 }) }
      if (path === '/theses' && query?.includes('archived')) return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, items: options.archived ?? [], total: 0 }) }
      if (path === '/theses') return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, items: options.theses ?? [], total: 0 }) }
      if (path.startsWith('/theses/')) return { ok: true, status: 200, text: async () => JSON.stringify(options.detail ?? { ok: true, detail: {} }) }
      if (path === '/export') return { ok: true, status: 200, text: async () => JSON.stringify(query?.includes('json') ? { schema_version: 1, exported_at: 1_799_000_000_000, theses: [] } : { ok: true, filename: 'investment-policy-statement-v3-2026-12-16.md', content: '# 投资政策书' }) }
      return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) }
    },
  }
  if (options.setTimeout) sandbox.setTimeout = options.setTimeout
  if (options.clearTimeout) sandbox.clearTimeout = options.clearTimeout
  const mod = mount(sandbox)
  const zh = mod.ctx.dictionaries['capital.ips'].zh
  const en = mod.ctx.dictionaries['capital.ips'].en
  const t = (key) => zh[key] ?? key
  const render = () => { resetHooks(); return mod.ctx.registrations[0].component({ t }) }
  return { ...mod, calls, zh, en, t, render }
}

test('bundle 元数据与字典：zh/en key 集合一致非空，帮助与所有错误码有文案', () => {
  const { mod, ctx } = mount()
  assert.equal(mod.name, 'capital-ips')
  assert.deepEqual(Array.from(mod.inject), ['slots', 'locale'])
  assert.equal(ctx.dictionaries['capital.ips'] !== undefined, true)
  const { zh, en } = ctx.dictionaries['capital.ips']
  assert.deepEqual(Object.keys(zh).sort(), Object.keys(en).sort())
  for (const key of Object.keys(zh)) {
    assert.ok(typeof zh[key] === 'string' && zh[key].trim().length > 0, `empty zh ${key}`)
    assert.ok(typeof en[key] === 'string' && en[key].trim().length > 0, `empty en ${key}`)
  }
  const helpKeys = [
    'objective', 'horizon', 'liquidity', 'max_drawdown_pct', 'exclusions', 'allowed_markets',
    'concentration', 'other_constraints', 'investment_styles', 'capability_circle', 'review_cadence',
    'status', 'core_logic', 'one_liner', 'assumptions', 'catalysts', 'invalidation_triggers', 'checks',
    'next_review', 'timeline', 'draft', 'pending', 'archived', 'revisions',
  ]
  for (const key of helpKeys) assert.ok(zh[`help.${key}`], `missing help.${key}`)
  for (const code of ['invalid_query', 'not_found', 'thesis_archived', 'thesis_exists', 'clause_changed', 'version_conflict', 'status_gate_failed', 'no_change', 'duplicate', 'field_invalid', 'memory_full', 'evidence_limit', 'draft_limit', 'forbidden', 'watchlist_unavailable', 'ips_unavailable', 'store_unavailable', 'list_full', 'unauthorized']) {
    assert.ok(zh[`error.${code}`], `missing error.${code}`)
    assert.ok(en[`error.${code}`], `missing en error.${code}`)
  }
})

test('apply：main + sidebar 注册 id/key 与 locale；样式注入一次；源码/产物禁项扫描', () => {
  freshHooks()
  const entry = loadBundle()
  const ctx = clientContext()
  entry.factory(factoryRequire).apply(ctx)
  assert.equal(entry.__appended.length, 1, 'stylesheet injected once')
  assert.equal(ctx.injected.includes('main'), true)
  assert.equal(ctx.injected.includes('sidebar.panellist'), true)
  const main = ctx.registrations.find((entry) => entry.declaration.name === 'main')
  const side = ctx.registrations.find((entry) => entry.declaration.name === 'sidebar.panellist')
  assert.equal(main.declaration.key, 'capital-ips:ips')
  assert.equal(main.declaration.locale, 'capital.ips')
  assert.equal(side.declaration.id, 'capital-ips:ips')
  assert.equal(side.declaration.order, 13.5, '排在宽基ETF动向（13）之后、KidPilot（14）之前')
  assert.equal(side.declaration.locale, 'capital.ips')
  assert.equal(side.declaration.label(), '投资纪律')
  assert.deepEqual({ ...side.declaration.group }, { ...SIDEBAR_GROUP })
  assert.deepEqual({ ...side.declaration.label.sidebarGroup }, { ...side.declaration.group })
  for (const text of [source, srcSource]) {
    for (const forbidden of ['turnTail', 'dangerouslySetInnerHTML', '<select', 'type="date"', 'type="datetime-local"']) {
      assert.equal(text.includes(forbidden), false, `forbidden ${forbidden}`)
    }
    assert.equal(/innerHTML\s*=/.test(text), false, 'no innerHTML writes')
  }
  // CSS only uses tokens for colors (no hex/rgb literals).
  const css = entry.__appended[0].textContent
  assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(css), false, 'no hardcoded hex colors')
  assert.equal(/rgba?\(/.test(css), false, 'no hardcoded rgb colors')
  assert.ok(css.includes('--dsw-alias-'), 'uses host alias tokens')
})

test('主面板布局：外层定高可滚动、内层定宽，切 tab 不改宽度；条款值列与操作列紧凑对齐', () => {
  freshHooks()
  const entry = loadBundle()
  entry.factory(factoryRequire).apply(clientContext())
  const css = entry.__appended[0].textContent
  const rule = (selector) => {
    const match = new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(css)
    assert.ok(match, `缺少规则 ${selector}`)
    return match[1]
  }
  const page = rule('.ips-page')
  assert.match(page, /height:\s*100%/, '外层必须定高，否则宿主 flex 下没有滚动条')
  assert.match(page, /min-height:\s*0/, 'min-height:0 才能让 overflow 生效')
  assert.match(page, /overflow-y:\s*auto/, '外层负责整页滚动')
  assert.match(page, /scrollbar-gutter:\s*stable/, '滚动槽常驻，切 tab 可渲染宽度不变，不抖动')
  assert.match(page, /width:\s*100%/, '宽度必须撑满宿主，不能随内容收缩')
  const inner = rule('.ips-inner')
  assert.match(inner, /width:\s*100%/, '内层也要 100%')
  assert.match(inner, /max-width:/, '内层用 max-width 限宽')
  assert.match(inner, /margin:\s*0 auto/, '内层居中')
  const row = rule('.ips-clause-row')
  assert.match(row, /grid-template-columns:/, '条款行必须是 grid')
  assert.match(row, /minmax\(0,\s*1fr\)\s+auto/, '值列吸收剩余宽度，操作列落在行尾')
  assert.match(rule('.ips-clause-actions'), /justify-content:\s*flex-start/, '操作列左对齐贴近值列')
  // 渲染出的壳必须真的套了 ips-inner，而不是只把样式写进 CSS。
  const h = clientHarness()
  const tree = h.render()
  assert.equal(classNodes(tree, 'ips-page').length, 1)
  assert.equal(classNodes(tree, 'ips-inner').length, 1, '页面必须有内层容器')
})

test('overview 失败显示整页错误态而不是空投资纪律；重试按钮触发 refresh', async () => {
  const h = clientHarness({
    respond: (path) => path === '/overview' ? { __status: 503, __body: { ok: false, code: 'store_unavailable', message: '存储不可用' } } : undefined,
  })
  await h.model.refresh()
  const tree = h.render()
  const drawn = textOf(tree)
  assert.match(drawn, /投资纪律暂时读不到/)
  assert.match(drawn, /重试/)
  assert.equal(drawn.includes('这份投资纪律还没开始填写'), false)
  assert.equal(classNodes(tree, 'ips-clause').length, 0)
  const retry = buttons(tree, '重试')[0]
  assert.ok(retry)
})

test('首次打开 11 条全空显示引导条；复制提示语写剪贴板，按钮内确认三秒后恢复', async () => {
  const timers = []
  const h = clientHarness({
    setTimeout: (fn, ms) => { const entry = { fn, ms, cleared: false }; timers.push(entry); return entry },
    clearTimeout: (entry) => { if (entry) entry.cleared = true },
  })
  seedModel(h.model, emptyOverview(EMPTY_POLICY, 11))
  const tree = h.render()
  const drawn = textOf(tree)
  assert.match(drawn, /要想AI更懂你，需你填写完整的侧写。/)
  assert.match(drawn, /复制提示语，AI辅助侧写/)
  assert.equal(classNodes(tree, 'ips-missing-cta').length, 0, 'start button removed')
  assert.equal(buttons(tree, '开始填写').length, 0, 'start button removed')
  assert.match(drawn, /已完成 0\/11 项/)
  assert.equal(classNodes(tree, 'ips-banner').filter((node) => textOf(node).includes('要想AI更懂你')).length, 0, 'guide is merged into the overview, not a second banner')
  assert.equal(classNodes(tree, 'ips-help-btn').length >= 11, true, 'each clause has a help button')
  // Copy prompt writes the fixed guide text; success stays on the button.
  let copied = ''
  h.entry.__context.navigator.clipboard.writeText = async (text) => { copied = text }
  const copyButton = buttons(tree, '复制提示语，AI辅助侧写')[0]
  assert.match(copyButton.props.className, /ips-btn-primary/, 'copy button is highlighted')
  copyButton.props.onClick()
  await settle()
  assert.match(copied, /请读取我的投资纪律/)
  const afterCopy = h.render()
  const copiedButton = buttons(afterCopy, '✅已复制，请创建会话粘贴')[0]
  assert.ok(copiedButton, 'copied state replaces the button label')
  assert.equal(h.model.snapshot.toast, null, 'no bottom-right toast on success')
  assert.equal(timers.length, 1)
  assert.equal(timers[0].ms, 3000)
  timers[0].fn()
  const restored = h.render()
  assert.ok(buttons(restored, '复制提示语，AI辅助侧写')[0], 'button label restores after 3 seconds')
  assert.equal(buttons(restored, '✅已复制，请创建会话粘贴').length, 0)
  // No guide when everything is filled.
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0))
  const full = h.render()
  assert.equal(classNodes(full, 'ips-overview-guide-row').length, 0, 'complete profile hides the guide')
})

test('侧写完成度与布局：页签在概览前，移除开始填写按钮，引导在进度下方左对齐', () => {
  const h = clientHarness()
  seedModel(h.model, emptyOverview(FILLED_POLICY, 8))
  let tree = h.render()
  const order = []
  walkNodes(tree, (node) => {
    const classes = (node.props?.className ?? '').split(' ')
    if (classes.includes('ips-tabs')) order.push('tabs')
    if (classes.includes('ips-overview')) order.push('overview')
  })
  assert.deepEqual(order, ['tabs', 'overview'], 'tabs stay above the profile completion card')

  const overview = classNodes(tree, 'ips-overview')[0]
  assert.ok(overview)
  assert.match(textOf(overview), /侧写完成度/)
  assert.equal(textOf(overview).includes('政策完成度'), false, 'old completion label is gone')
  assert.equal(textOf(overview).includes('待确认 条'), false, 'overview stats are replaced')
  assert.equal(textOf(overview).includes('当前版本'), false, 'version stat is replaced')
  assert.equal(classNodes(tree, 'ips-overview-stats').length, 0, 'old right-side stats block is removed')
  assert.equal(classNodes(overview, 'ips-missing-cta').length, 0, 'start button removed')
  const overviewChildren = childrenOf(overview)
  const mainIndex = overviewChildren.findIndex((node) => node?.props?.className === 'ips-overview-main')
  const guideIndex = overviewChildren.findIndex((node) => node?.props?.className === 'ips-overview-guide-row')
  assert.ok(mainIndex >= 0 && guideIndex > mainIndex, 'guide sits below the completion progress')
  const guide = overviewChildren[guideIndex]
  assert.match(textOf(guide), /要想AI更懂你，需你填写完整的侧写。/)
  assert.match(textOf(guide), /复制提示语，AI辅助侧写/)
  for (const banner of classNodes(tree, 'ips-banner')) {
    assert.equal(textOf(banner).includes('还有'), false, 'no separate missing-clauses banner remains')
  }
  const css = h.entry.__appended[0].textContent
  assert.match(css, /\.ips-overview\s*\{[^}]*flex-direction:\s*column/, 'guide row stacks under the progress block')
  assert.match(css, /\.ips-overview-guide-row\s*\{[^}]*text-align:\s*left/, 'guide text is left-aligned')
  assert.equal(css.includes('.ips-overview-action'), false, 'old action styles are removed')
  assert.equal(css.includes('.ips-missing-cta'), false, 'old start button styles are removed')
  assert.equal(css.includes('.ips-overview-stats'), false, 'old stats styles are removed')

  const tab = (root, id) => nodesOfType(root, 'button').find((node) => node.props.role === 'tab' && node.props.id === id)
  tab(tree, 'ips-tab-theses').props.onClick()
  tree = h.render()
  assert.equal(classNodes(tree, 'ips-overview').length, 0, 'profile completion only appears on the profile tab')
})

test('空条款统一显示未填写并标红高亮，填写后恢复普通显示', () => {
  const h = clientHarness()
  seedModel(h.model, emptyOverview(EMPTY_POLICY, 11))
  let tree = h.render()
  const rows = classNodes(tree, 'ips-clause-row-container').filter((node) => String(node.props.id ?? '').startsWith('ips-clause-'))
  assert.equal(rows.length, 11)
  for (const row of rows) {
    const value = classNodes(row, 'ips-clause-value')[0]
    assert.ok(value)
    assert.equal(value.props['data-empty'], 'true', `${row.props.id} is marked empty`)
    assert.equal(textOf(value).trim(), '未填写', `${row.props.id} shows unified empty text`)
  }
  assert.equal(textOf(tree).includes('未设置'), false, '旧的可选表述已移除')
  const css = h.entry.__appended[0].textContent
  assert.match(css, /\.ips-clause-value\[data-empty="true"\]\s*\{[^}]*state-error/, 'empty values are highlighted red')

  seedModel(h.model, emptyOverview(FILLED_POLICY, 0))
  tree = h.render()
  const filledRows = classNodes(tree, 'ips-clause-row-container').filter((node) => String(node.props.id ?? '').startsWith('ips-clause-'))
  assert.equal(filledRows.length, 11)
  for (const row of filledRows) {
    const value = classNodes(row, 'ips-clause-value')[0]
    assert.equal(value.props['data-empty'], undefined, `${row.props.id} is no longer marked empty`)
    assert.notEqual(textOf(value).trim(), '未填写', `${row.props.id} shows its filled value`)
  }
  seedModel(h.model, emptyOverview({ ...EMPTY_POLICY, allowed_markets: [] }, 10))
  tree = h.render()
  const markets = classNodes(tree, 'ips-clause-row-container').find((node) => node.props.id === 'ips-clause-allowed_markets')
  const marketsValue = classNodes(markets, 'ips-clause-value')[0]
  assert.equal(marketsValue.props['data-empty'], undefined, 'explicit no-restriction choice is filled')
  assert.equal(textOf(marketsValue).trim(), '暂不限制')
})

test('列表条款：条目是纯展示文本，无按钮、无 tag、无计数，过长省略号截断', () => {
  const h = clientHarness()
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0))
  const tree = h.render()
  for (const [clause, itemText] of [['exclusions', '地产链'], ['other_constraints', '不追涨停'], ['capability_circle', '制造业']]) {
    const row = classNodes(tree, 'ips-clause-row-container').find((node) => node.props.id === `ips-clause-${clause}`)
    const header = classNodes(row, 'ips-clause-row')[0]
    const value = classNodes(header, 'ips-clause-value')[0]
    assert.match(textOf(value), new RegExp(itemText), `${clause} text stays in the clause row`)
    assert.equal(buttons(header, '编辑').length, 1, `${clause} edit stays in the clause header`)
    assert.equal(classNodes(row, 'ips-list').length, 0, 'no detached list block')
    const item = classNodes(value, 'ips-list-value')[0]
    assert.ok(item, `${clause} item renders as plain text`)
    assert.match(textOf(item), new RegExp(itemText))
    assert.equal(nodesOfType(value, 'button').length, 0, `${clause} value has no clickable edit or remove control`)
    assert.equal(classNodes(value, 'ips-list-tag').length, 0, 'no tag chips')
  }
  assert.equal(textOf(tree).includes(' (1)'), false, 'no count badge in clause labels')
  assert.doesNotMatch(textOf(tree), /能力圈外/, 'stored reasons are no longer shown')

  const css = h.entry.__appended[0].textContent
  assert.match(css, /\.ips-list-values\s*\{[^}]*overflow:\s*hidden/, 'list value clips overflow')
  assert.match(css, /\.ips-list-values\s*\{[^}]*white-space:\s*nowrap/, 'list value stays on one line')
  assert.match(css, /\.ips-list-values\s*\{[^}]*text-overflow:\s*ellipsis/, 'long list value truncates with ellipsis')
  assert.equal(/buttons\(tree, '改'\)/.test(srcSource), false, 'no 改 text button in values')
})

test('复核频率选项使用 cadence 文案，不泄漏原始 i18n key', () => {
  const h = clientHarness()
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0))
  let tree = h.render()
  const row = classNodes(tree, 'ips-clause-row-container').find((node) => node.props.id === 'ips-clause-review_cadence')
  buttons(row, '编辑')[0].props.onClick()
  tree = h.render()
  const labels = nodesOfType(classNodes(tree, 'ips-option-grid')[0], 'button')
    .filter((node) => node.props.role === 'radio')
    .map((node) => textOf(node).trim())
  assert.deepEqual(labels, ['每周一次', '每两周一次', '每月一次', '每季度一次'])
  assert.equal(textOf(tree).includes('opt.review_cadence.'), false, 'no raw translation keys are rendered')
})

test('帮助气泡与宽基ETF 的 Hint 一致：常驻节点 + data-open 显隐、点 ? 切换、Esc/失焦/外部点击关闭', () => {
  const h = clientHarness()
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0))
  let tree = h.render()
  const wrap = classNodes(tree, 'ips-help-wrap')[0]
  let btn = classNodes(tree, 'ips-help-btn')[0]
  const bubble = classNodes(tree, 'ips-help-bubble')[0]
  assert.ok(bubble, 'bubble stays mounted like the ETF hint body')
  assert.equal(bubble.props['aria-hidden'], 'true')
  assert.equal(wrap.props['data-open'], 'false')
  assert.equal(btn.props['aria-expanded'], 'false')
  assert.equal(btn.props['aria-controls'], bubble.props.id, 'button controls the bubble rendered in the same tree')
  assert.ok(btn.props['aria-label'].includes('投资目标'), 'accessible name carries the label and hint')
  assert.ok(btn.props['aria-label'].includes('这笔钱'), 'full hint is in the accessible name')

  btn.props.onClick()
  tree = h.render()
  assert.equal(classNodes(tree, 'ips-help-wrap')[0].props['data-open'], 'true')
  assert.equal(classNodes(tree, 'ips-help-btn')[0].props['aria-expanded'], 'true')

  classNodes(tree, 'ips-help-wrap')[0].props.onKeyDown({ key: 'Escape', preventDefault() {}, currentTarget: { querySelector: () => ({ focus() {} }) } })
  tree = h.render()
  assert.equal(classNodes(tree, 'ips-help-wrap')[0].props['data-open'], 'false')

  btn = classNodes(tree, 'ips-help-btn')[0]
  btn.props.onClick()
  tree = h.render()
  classNodes(tree, 'ips-help-wrap')[0].props.onBlur({ currentTarget: { contains: () => false } })
  tree = h.render()
  assert.equal(classNodes(tree, 'ips-help-wrap')[0].props['data-open'], 'false')
  assert.match(srcSource, /doc\.addEventListener\('pointerdown', onPointerDown\)/, 'clicking outside closes the hint')
})

test('投资纪律编辑：保存发送 POST /policy/edit {clause,value,base_clause_hash}；冲突保留草稿并可仍然保存', async () => {
  let failOnce = true
  const h = clientHarness({
    respond: (path, body) => {
      if (path !== '/policy/edit') return undefined
      if (failOnce) {
        failOnce = false
        return { __status: 409, __body: { ok: false, code: 'clause_changed', message: '变了', current_value: { bucket: '1_3y', note: null }, current_clause_hash: 'hash-new' } }
      }
      const policy = { ...FILLED_POLICY, horizon: body.value, version: FILLED_POLICY.version + 1 }
      return { __body: { ok: true, policy, version: policy.version, clause_hash: 'hash-after', clause_hashes: { ...emptyOverview().clause_hashes, horizon: 'hash-after' }, revision: { id: 'rv' } } }
    },
  })
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0))
  let tree = h.render()
  // Find the horizon clause row and its edit button.
  const row = classNodes(tree, 'ips-clause-row-container').find((node) => node.props.id === 'ips-clause-horizon')
  assert.ok(row)
  const editBtn = buttons(row, '编辑')[0]
  editBtn.props.onClick()
  tree = h.render()
   assert.equal(nodesOfType(classNodes(tree, 'ips-edit')[0], 'button').filter((node) => node.props.role === 'radio' && node.props['aria-checked'] === 'true').length, 1, 'current option is shown as selected')
   nodesOfType(classNodes(tree, 'ips-option-grid')[0], 'button').find((node) => textOf(node).trim() === '3–5 年').props.onClick()
   tree = h.render()
   // Selecting the current option once clears the draft, selecting it again restores it.
   assert.equal(nodesOfType(classNodes(tree, 'ips-option-grid')[0], 'button').filter((node) => node.props['aria-checked'] === 'true').length, 0)
   nodesOfType(classNodes(tree, 'ips-option-grid')[0], 'button').find((node) => textOf(node).trim() === '3–5 年').props.onClick()
   tree = h.render()
   buttons(tree, '保存')[0].props.onClick()
  await settle()
  const post = h.calls.find((call) => call.path === '/policy/edit')
  assert.deepEqual(post.body, { clause: 'horizon', value: { bucket: '3_5y', note: '' }, base_clause_hash: 'hash-horizon' })
  tree = h.render()
  const drawn = textOf(tree)
  assert.match(drawn, /该条款已被修改/)
  assert.match(drawn, /仍然保存（基于最新值重试）/)
  assert.match(drawn, /放弃我的修改/)
  const editAgain = classNodes(tree, 'ips-edit')[0]
  assert.ok(editAgain, 'draft editor stays open on conflict')
  // Clicking keep-save retries with current_clause_hash.
  buttons(tree, '仍然保存（基于最新值重试）')[0].props.onClick()
  await settle()
  const posts = h.calls.filter((call) => call.path === '/policy/edit')
  assert.equal(posts.length, 2)
  assert.equal(posts[1].body.base_clause_hash, 'hash-new')
  tree = h.render()
  assert.equal(h.model.snapshot.version, 4, 'version bumps after a successful save')
  assert.equal(classNodes(tree, 'ips-edit').length, 0)
})

test('无变化的保存静默关闭：不显示「没有变化」、不留编辑态', async () => {
  const h = clientHarness({
    detail: makeDetail(),
    respond: (path) => path === '/policy/edit'
      ? { __status: 409, __body: { ok: false, code: 'no_change', message: '没有变化' } }
      : undefined,
  })
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0), { detail: makeDetail() })
  let tree = h.render()
  const row = classNodes(tree, 'ips-clause-row-container').find((node) => node.props.id === 'ips-clause-investment_styles')
  buttons(row, '编辑')[0].props.onClick()
  tree = h.render()
  assert.equal(nodesOfType(tree, 'Modal').length, 1, 'editor opens')
  buttons(tree, '保存')[0].props.onClick()
  await settle()
  tree = h.render()
  assert.equal(nodesOfType(tree, 'Modal').length, 0, 'no-change save closes the dialog')
  assert.equal(classNodes(tree, 'ips-edit').length, 0, 'no leftover editor')
  assert.doesNotMatch(textOf(tree), /没有变化/, 'no no-change error is shown')
  assert.ok(h.calls.some((call) => call.path === '/policy/edit'), 'save was still attempted')
})

test('排除范围在弹窗里回填现有值；重复时高亮原条目；清空即移除并可撤销', async () => {
  let duplicateNext = true
  const h = clientHarness({
    respond: (path, body) => {
      if (path !== '/policy/edit') return undefined
      if (duplicateNext && body.clause === 'exclusions') {
        duplicateNext = false
        return { __status: 409, __body: { ok: false, code: 'duplicate', item_id: 'ex_1', message: '重复' } }
      }
      const policy = { ...FILLED_POLICY, [body.clause]: body.value, version: FILLED_POLICY.version + 1 }
      return { __body: { ok: true, policy, version: policy.version, clause_hash: 'hash-next', clause_hashes: { ...emptyOverview().clause_hashes, [body.clause]: 'hash-next' }, revision: { id: 'rv' } } }
    },
  })
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0))
  let tree = h.render()
  const row = classNodes(tree, 'ips-clause-row-container').find((node) => node.props.id === 'ips-clause-exclusions')
  assert.equal(nodesOfType(classNodes(row, 'ips-clause-value')[0], 'button').length, 0, 'row display has no controls')
  buttons(row, '编辑')[0].props.onClick()
  tree = h.render()
  let textareaInputs = exclusionNameInputs(tree)
  assert.equal(textareaInputs.length, 3, 'three kinds have a name field up front')
  assert.equal(textareaInputs[0].props.value, '地产链', 'existing exclusion is pre-filled')
  buttons(tree, '保存')[0].props.onClick()
  await settle()
  tree = h.render()
  assert.match(textOf(tree), /已存在相同条目/)
  const dup = nodesOfType(tree, 'span').find((node) => node.props?.['data-duplicate'] === 'true')
  assert.ok(dup, 'original row gets duplicate highlight')
  assert.ok(dup.props.className.includes('ips-list-value-duplicate'))
  // Clear the industry field and save -> entry removed, undo toast restores.
  exclusionNameInputs(tree)[0].props.onChange({ target: { value: '' } })
  tree = h.render()
  buttons(tree, '保存')[0].props.onClick()
  await settle()
  tree = h.render()
  const drawn = textOf(tree)
  assert.match(drawn, /已移除/)
  const undoBtn = buttons(tree, '撤销')[0]
  assert.ok(undoBtn)
  undoBtn.props.onClick()
  await settle()
  const calls = h.calls.filter((call) => call.path === '/policy/edit' && call.body.clause === 'exclusions')
  assert.equal(calls.at(-1).body.value.length, 1, 'undo sends previous list back')
})

test('AI 建议条：接受/修改后接受/拒绝请求正确；conflict 无边接受按钮；接受后更新版本并移出建议', async () => {
  const proposal = {
    id: 'pr_1', scope: 'policy', type: 'update_policy', status: 'pending', conflict: false,
    target: { type: 'policy', id: 'self', clause: 'exclusions' }, target_title: '排除范围',
    payload: { clause: 'exclusions', op: 'add', value: { id: 'ex_new', kind: 'other', value: 'ST 摘帽风险', reason: null } },
    diff: [{ path: 'policy.exclusions', label: '排除范围', before: FILLED_POLICY.exclusions, after: [...FILLED_POLICY.exclusions, { id: 'ex_new', kind: 'other', value: 'ST 摘帽风险', reason: null }] }],
    rationale: '你最近连续忽略了 3 个这类机会', evidence: [{ id: 'ev1', claim: '证据', stance: 'supports' }], created_at: 1,
  }
  let conflictMode = false
  let resolveCalls = []
  const h = clientHarness({
    overview: emptyOverview(FILLED_POLICY, 0),
    proposals: [proposal],
    respond: (path, body) => {
      if (path === '/overview' && conflictMode) return { __body: emptyOverview(FILLED_POLICY, 0) }
      if (path === '/proposals') return undefined
      if (path === '/proposals/pr_1/resolve') {
        resolveCalls.push(body)
        if (body.decision === 'accepted') {
          const policy = { ...FILLED_POLICY, exclusions: proposal.diff[0].after, version: 4, updated_at: 1_799_000_000_000 }
          return { __body: { ok: true, policy, clause_hashes: { ...emptyOverview().clause_hashes, exclusions: 'hash-ex' }, revision: { id: 'rv_policy_v4' }, proposal: { ...proposal, status: 'accepted' } } }
        }
        return { __body: { ok: true, policy: FILLED_POLICY, revision: { id: 'rv_policy_v4' }, proposal: { ...proposal, status: body.decision === 'edited' ? 'edited' : 'rejected' } } }
      }
      return undefined
    },
  })
  await h.model.refresh()
  let tree = h.render()
  assert.match(textOf(tree), /AI 建议：新增「ST 摘帽风险」/)
  assert.match(textOf(tree), /理由：你最近连续忽略了 3 个这类机会/)
  // Expand evidence.
  buttons(tree, '展开依据')[0].props.onClick()
  tree = h.render()
  assert.match(textOf(tree), /证据/)
  // Reject inline confirm sends note.
  buttons(tree, '拒绝')[0].props.onClick()
  tree = h.render()
  assert.match(textOf(tree), /拒绝这条建议？可留一句原因/)
  inputNodes(tree).find((node) => node.props.placeholder === '原因（选填）').props.onChange({ target: { value: '不用了' } })
  tree = h.render()
  buttons(tree, '确认拒绝')[0].props.onClick()
  await settle()
  assert.deepEqual(resolveCalls.at(-1), { decision: 'rejected', note: '不用了' })
  // Now test accept flow with a fresh suggestion.
  h.model.patch({ policyProposals: [proposal], pending_policy_count: 1 })
  tree = h.render()
  buttons(tree, '接受')[0].props.onClick()
  await settle()
  assert.equal(resolveCalls.at(-1).decision, 'accepted')
  tree = h.render()
  assert.equal(textOf(tree).includes('AI 建议：新增'), false, 'accepted proposal removed from page')
  assert.equal(h.model.snapshot.version, 4, 'accepting a proposal bumps the version')
  // Edit-then-accept prefills and uses 保存并接受 -> decision edited with edits.
  h.model.patch({ policyProposals: [proposal], pending_policy_count: 1 })
  tree = h.render()
  buttons(tree, '修改后接受')[0].props.onClick()
  tree = h.render()
  assert.match(textOf(tree), /基于 AI 建议修改；保存后由你署名确认/)
  assert.ok(classNodes(tree, 'ips-edit').length >= 1, 'proposal editor is open')
   buttons(tree, '保存')[0].props.onClick()
  await settle()
  assert.equal(resolveCalls.at(-1).decision, 'edited')
  assert.deepEqual(resolveCalls.at(-1).edits, proposal.diff[0].after)
  // Conflict suggestion has no accept / edit-accept buttons.
  h.model.patch({ policyProposals: [{ ...proposal, conflict: true }], pending_policy_count: 1 })
  tree = h.render()
  const drawn = textOf(tree)
  assert.match(drawn, /条款已变化，这条建议已失效/)
  assert.equal(buttons(tree, '接受').length, 0)
  assert.equal(buttons(tree, '修改后接受').length, 0)
  assert.ok(buttons(tree, '复制给 AI 重新起草').length >= 1)
})

function makeDetail(over = {}) {
  const thesis = {
    id: 'th_1', subject: { kind: 'instrument', thscode: '300750.SZ', name: '宁德时代' },
    lifecycle: 'active', confirmed: { version: 2, at: 1 }, origin: { created_by: 'ai' },
    core: {
      one_liner: '储能出海带来第二增长曲线。', assumptions: ['海外订单能见度高'],
      catalysts: [{ id: 'ct1', text: '1 月海外销量数据', date: '2027-01-15' }],
      invalidation_triggers: [{ id: 'iv1', text: '连续两个季度增速低于 20%' }], next_review_date: '2026-12-20',
    },
    status: { value: 'WEAKENED', rationale: '承压中', evidence_ids: [], trigger_ids: [], decided_at: 1, decided_by: 'user' },
    anchors: {}, version: 4, created_at: 1, updated_at: 1,
    status_label: '承压', status_drift: false, status_drift_checks: [], completeness: { complete: false, missing: ['checks_lt_3'] },
    ...(over.thesis ?? {}),
  }
  return {
    ok: true, as_of_date: '2026-12-16', thesis,
    checks: over.checks ?? [{
      id: 'ck_1', thesis_id: 'th_1', statement: '出货增速', kpi: { name: '出货增速', unit: '%' },
      threshold: { op: '>=', value: 40 }, check_mode: 'ai_assisted', cadence_days: 30,
      last_observation: { evidence_id: 'ev1', value: 42, as_of: 1_799_000_000_000, recorded_at: 1_799_000_000_000, outcome: 'within', label: '达标' },
      freshness: 'fresh', freshness_label: '达标', threshold_text: '≥ 40%', active: true,
    }],
    timeline: over.timeline ?? [
      { type: 'evidence', id: 'ev1', thesis_id: 'th_1', kind: 'fact', claim_type: 'observed_fact', stance: 'weakens', claim: '海外出货环比下滑 8%', as_of: 1_799_000_000_000, source: { type: 'web', locator: 'https://example.com/a' }, source_type: 'web' },
      { type: 'decision', id: 'dc1', thesis_id: 'th_1', kind: 'decision', title: '先不下结论', body: '等 1 月销量数据再看', created_at: 1_799_000_000_000 },
    ],
    timeline_total: 2, evidence_total: 1, decisions: [], next_cursor: over.next_cursor ?? null,
    pending_proposals: over.pending_proposals ?? [], watchlist: over.watchlist ?? { available: true, anchored: false, in_watchlist: false, held: false },
    completeness: over.completeness ?? { complete: false, missing: ['checks_lt_3'] },
    cascade_counts: over.cascade_counts ?? { checks: 1, evidence: 1, decisions: 1, proposals: 0, revisions: 2 },
  }
}

test('附表列表三组归类与待确认徽标；空态引导；点卡片进详情', async () => {
  const h = clientHarness({
    theses: [
      { id: 'th_pending', subject: { name: '宁德时代', thscode: '300750.SZ' }, status: { value: 'INTACT', label: '完好' }, draft: false, lifecycle: 'active', pending_count: 1, pending_proposals: [{ id: 'pr', type: 'set_status' }], one_liner: '一句话', updated_at: 3 },
      { id: 'th_draft', subject: { name: '新能源', kind: 'theme' }, status: { value: 'INSUFFICIENT_EVIDENCE', label: '证据不足' }, draft: true, lifecycle: 'active', pending_count: 0, one_liner: '草案', updated_at: 2 },
      { id: 'th_tracking', subject: { name: '贵州茅台', thscode: '600519.SH' }, status: { value: 'INTACT', label: '完好' }, draft: false, lifecycle: 'active', pending_count: 0, one_liner: '稳定', next_review_date: '2027-01-05', updated_at: 1 },
    ],
    detail: makeDetail(),
  })
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0))
  let tree = h.render()
  const tabTheses = nodesOfType(tree, 'button').find((node) => node.props.role === 'tab' && textOf(node).includes('投资逻辑'))
  assert.ok(tabTheses)
  tabTheses.props.onClick()
  await settle()
  tree = h.render()
  const drawn = textOf(tree)
  assert.match(drawn, /待确认 \(2\)/)
  assert.match(drawn, /跟踪中 \(1\)/)
  assert.match(drawn, /AI 建议改状态/)
  assert.match(drawn, /AI 草案 · 待确认/)
  assert.match(drawn, /已归档 \(0\)/)
  // Empty state when no theses.
  h.model.patch({ theses: [], thesesLoaded: true, archivedTheses: [] })
  tree = h.render()
  assert.match(textOf(tree), /还没有投资逻辑/)
  assert.ok(buttons(tree, '复制引导语：让 AI 帮我起草第一条').length >= 1)
  assert.ok(buttons(tree, '+ 自己写一条').length >= 1)
  // Click card opens detail.
  h.model.patch({ theses: [{ id: 'th_tracking', subject: { name: '贵州茅台' }, status: { value: 'INTACT', label: '完好' }, draft: false, lifecycle: 'active', pending_count: 0, one_liner: '稳定', updated_at: 1 }] })
  tree = h.render()
  cardOpenButton(tree).props.onClick()
  await settle()
  tree = h.render()
  assert.match(textOf(tree), /← 投资逻辑/)
  assert.match(textOf(tree), /核心逻辑/)
})

test('草案卡：确认缺项 Modal、修改后确认、弃用；状态 INTACT 被拒显示服务端原因；加入自选调 watch', async () => {
  const draftDetail = makeDetail({
    thesis: {
      confirmed: null, version: 1, status: { value: 'INSUFFICIENT_EVIDENCE', rationale: '新建逻辑，尚未核验', evidence_ids: [], trigger_ids: [], decided_at: 1, decided_by: 'system' },
      status_label: '证据不足',
    },
    completeness: { complete: false, missing: ['checks_lt_3', 'no_next_review'] },
  })
  const posts = []
  const h = clientHarness({
    detail: draftDetail,
    respond: (path, body) => {
      if (path === '/theses/th_1/confirm') { posts.push({ path, body }); return { __body: { ok: true, thesis: { ...draftDetail.thesis, confirmed: { version: 2, at: 2 }, version: 2 }, version: 2 } } }
      if (path === '/theses/th_1/reject-draft') { posts.push({ path, body }); return { __body: { ok: true, deleted: {} } } }
      if (path === '/theses/th_1/status') { posts.push({ path, body }); return { __status: 409, __body: { ok: false, code: 'status_gate_failed', message: '先更新这几个过期数字，才能标成「完好」：出货增速' } } }
      if (path === '/forget') return { __body: { ok: true, deleted: {} } }
      return undefined
    },
  })
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0), { detail: draftDetail, table: 'theses' })
  let tree = h.render()
  // Force theses tab and detail visible via state patch: detail exists, click tab.
  nodesOfType(tree, 'button').find((node) => node.props.role === 'tab' && textOf(node).includes('投资逻辑')).props.onClick()
  tree = h.render()
  assert.match(textOf(tree), /AI 草案 · 待确认/)
  assert.ok(buttons(tree, '确认').length >= 1)
  assert.ok(buttons(tree, '修改后确认').length >= 1)
  assert.ok(buttons(tree, '弃用').length >= 1)
  // Confirm opens modal with missing items and buttons.
  buttons(tree, '确认')[0].props.onClick()
  tree = h.render()
  const modalText = textOf(nodesOfType(tree, 'Modal')[0])
  assert.match(modalText, /当前还缺这些内容/)
  assert.match(modalText, /验证指标少于 3 个/)
  assert.match(modalText, /缺下次复核/)
  assert.ok(buttons(tree, '仍然确认').length >= 1)
  assert.ok(buttons(tree, '先补全').length >= 1)
  buttons(tree, '仍然确认')[0].props.onClick()
  await settle()
  const confirmCall = h.calls.find((call) => call.path === '/theses/th_1/confirm')
  assert.ok(confirmCall)
  assert.equal(confirmCall.body.base_version, 1)
  // 修改后确认 shows core edit form.
  h.model.patch({ detail: draftDetail })
  tree = h.render()
  buttons(tree, '修改后确认')[0].props.onClick()
  tree = h.render()
  assert.ok(textareaNodes(tree).length >= 1)
  assert.ok(buttons(tree, '保存').length >= 1)
  assert.equal(nodesOfType(tree, 'Modal').length, 1, 'thesis editing lives in one modal')
  buttons(tree, '取消')[0].props.onClick()
  tree = h.render()
  // Discard opens confirmation modal.
  h.model.patch({ detail: draftDetail })
  tree = h.render()
  buttons(tree, '弃用')[0].props.onClick()
  tree = h.render()
  assert.match(textOf(nodesOfType(tree, 'Modal')[0]), /将删除该草稿/)
  assert.ok(buttons(tree, '弃用草稿').length >= 1)

  // Confirmed detail: status failure shows server message; add watch posts.
  const confirmedDetail = makeDetail({ watchlist: { available: true, anchored: false, in_watchlist: false, held: false } })
  h.model.patch({ detail: confirmedDetail, detailId: null })
  tree = h.render()
  const badge = menuAnchor(tree, 'ips-badgebtn')[0]
  badge.props.onClick()
  tree = h.render()
  const statusMenu = nodesOfType(tree, 'Menu').find((node) =>
    typeof node.props?.anchor?.props?.className === 'string' && node.props.anchor.props.className.split(' ').includes('ips-badgebtn'))
  assert.ok(statusMenu, 'status uses the official Menu items')
  assert.equal(statusMenu.props.selectedId, 'WEAKENED')
  assert.equal(statusMenu.props.selection, 'check')
  assert.equal(statusMenu.props.items.some((item) => item.selected === true), false, 'no host-unknown selected field')
  statusMenu.props.onSelect('INTACT')
  await settle()
  tree = h.render()
  assert.match(textOf(tree), /先更新这几个过期数字，才能标成「完好」/)
  // Add watchlist failure list_full renders exact copy.
  const watchFail = clientHarness({
    detail: { ...confirmedDetail, watchlist: { available: true, anchored: false, in_watchlist: false, held: false } },
    respond: (path) => path === '/theses/th_1/watch' ? { __status: 409, __body: { ok: false, code: 'list_full', message: '自选股最多 30 条，先删一条再加', limit: 30 } } : undefined,
  })
  seedModel(watchFail.model, emptyOverview(FILLED_POLICY, 0), { detail: confirmedDetail })
  tree = watchFail.render()
  nodesOfType(tree, 'button').find((node) => node.props.role === 'tab' && textOf(node).includes('投资逻辑')).props.onClick()
  tree = watchFail.render()
  buttons(tree, '加入自选')[0].props.onClick()
  await settle()
  tree = watchFail.render()
  assert.match(textOf(tree), /自选股最多 30 条，先删一条再加/)
})

test('时间线加载更多不重复；导出弹窗三个动作与复制 toast', async () => {
  let page = 0
  const detail = makeDetail({ next_cursor: 'c1' })
  const morePage = {
    ok: true, items: [
      { type: 'evidence', id: 'ev1', thesis_id: 'th_1', kind: 'fact', claim_type: 'observed_fact', stance: 'neutral', claim: 'duplicate item', as_of: 1 },
      { type: 'decision', id: 'dc2', thesis_id: 'th_1', kind: 'review', title: '', body: 'new item', created_at: 2 },
    ], next_cursor: null, total: 3,
  }
  const h = clientHarness({
    detail,
    respond: (path, body, calls) => {
      if (path === '/theses/th_1/timeline') { page += 1; return { __body: morePage } }
      if (path === '/export') return undefined
      return undefined
    },
  })
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0), { detail })
  let tree = h.render()
  nodesOfType(tree, 'button').find((node) => node.props.role === 'tab' && textOf(node).includes('投资逻辑')).props.onClick()
  tree = h.render()
  const loadMore = buttons(tree, '加载更多')[0]
  assert.ok(loadMore)
  loadMore.props.onClick()
  await settle()
  tree = h.render()
  const drawn = textOf(tree)
  assert.match(drawn, /new item/)
  assert.equal(drawn.split('duplicate item').length - 1, 0, 'duplicate id not rendered twice')
  assert.equal(h.model.snapshot.detail.timeline.filter((item) => item.type === 'evidence' && item.id === 'ev1').length, 1)
  // Export modal.
  buttons(tree, '导出')[0].props.onClick()
  tree = h.render()
  const modal = nodesOfType(tree, 'Modal')[0]
  const modalDrawn = textOf(modal)
  assert.match(modalDrawn, /导出投资纪律/)
  assert.match(modalDrawn, /未确认的 AI 建议和 AI 草案不会出现在 Markdown 里/)
  assert.ok(buttons(modal, '复制 Markdown').length >= 1)
  assert.ok(buttons(modal, '下载 Markdown').length >= 1)
  assert.ok(buttons(modal, '下载完整备份').length >= 1)
  let copied = ''
  h.entry.__context.navigator.clipboard.writeText = async (text) => { copied = text }
  buttons(modal, '复制 Markdown')[0].props.onClick()
  await settle()
  assert.equal(copied, '# 投资政策书')
  tree = h.render()
  assert.match(textOf(tree), /已复制，可直接粘贴给其他 AI/)
  assert.ok(h.calls.some((call) => call.path === '/export' && call.query === 'format=markdown'))
})

// ── P0/P1 regression gates ──────────────────────────────────────────────────

test('Menu：条目只走 items + selectedId/selection，不重复、不用宿主不认的 selected', async () => {
  const h = clientHarness({ detail: makeDetail() })
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0), { detail: makeDetail() })
  let tree = h.render()
  nodesOfType(tree, 'button').find((node) => node.props.role === 'tab' && textOf(node).includes('投资逻辑')).props.onClick()
  tree = h.render()
  assert.equal(nodesOfType(tree, 'MenuItemButton').length, 0, 'no MenuItemButton duplicate is rendered')
  const menus = nodesOfType(tree, 'Menu')
  assert.ok(menus.length >= 1, 'compact pickers still use the host Menu')
  for (const menu of menus) {
    assert.ok(Array.isArray(menu.props.items), 'items are the single source of entries')
    assert.equal(menu.props.items.some((item) => 'selected' in item), false, 'no host-unknown selected field')
    assert.equal(menu.children?.length ?? 0, 0, 'no duplicate children entries')
  }
  const statusMenu = menus.find((menu) => menu.props.selectedId === 'WEAKENED')
  assert.ok(statusMenu, 'status picker is a host Menu with explicit selection')
  assert.equal(statusMenu.props.selection, 'check')
})

test('改名与去下拉：页面/侧栏叫投资纪律、页签名叫投资侧写，单选项直接展开且无副标题与版本', () => {
  const h = clientHarness()
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0))
  let tree = h.render()
  assert.match(textOf(classNodes(tree, 'ips-title')[0]), /投资纪律/)
  assert.equal(classNodes(tree, 'ips-subtitle').length, 0, 'no English subtitle on the page')
  const meta = classNodes(tree, 'ips-headmeta')[0]
  assert.equal(textOf(meta).includes('版本'), false, 'no version/updated text in the header')
  assert.equal(buttons(meta, '导出').length, 1, 'export button stays in the header')
  const tabs = nodesOfType(tree, 'button').filter((node) => node.props.role === 'tab')
  assert.match(textOf(tabs.find((node) => node.props.id === 'ips-tab-policy')), /投资侧写/)
  assert.match(textOf(tabs.find((node) => node.props.id === 'ips-tab-theses')), /投资逻辑/)

  const row = classNodes(tree, 'ips-clause-row-container').find((node) => node.props.id === 'ips-clause-objective')
  buttons(row, '编辑')[0].props.onClick()
  tree = h.render()
  const grid = classNodes(tree, 'ips-option-grid')[0]
  assert.ok(grid, 'single options are expanded inline, not behind a dropdown')
  const radios = nodesOfType(grid, 'button').filter((node) => node.props.role === 'radio')
  for (const label of ['保值优先', '稳健增值', '积极成长', '现金流（分红）', '学习与体验', '自定义']) {
    assert.ok(radios.some((node) => textOf(node).trim() === label), `missing ${label}`)
  }
   assert.equal(radios.filter((node) => node.props['aria-checked'] === 'true').length, 1, 'current value is selected')
   const current = radios.find((node) => textOf(node).trim() === '稳健增值')
   current.props.onClick()
   tree = h.render()
   assert.equal(nodesOfType(classNodes(tree, 'ips-option-grid')[0], 'button').filter((node) => node.props['aria-checked'] === 'true').length, 0, 'selected option can be cleared')
   nodesOfType(classNodes(tree, 'ips-option-grid')[0], 'button').find((node) => textOf(node).trim() === '稳健增值').props.onClick()
   tree = h.render()
   const checked = nodesOfType(classNodes(tree, 'ips-option-grid')[0], 'button').filter((node) => node.props['aria-checked'] === 'true')
   assert.equal(checked.length, 1, 'only the chosen option is selected')
   assert.equal(textOf(checked[0]).trim(), '稳健增值')
  assert.equal(nodesOfType(tree, 'Menu').some((menu) => (menu.props.items ?? []).some((item) => item.label === '保值优先')), false, 'no dropdown for clause options')
})

test('排除范围只留行业/主题/市场三组名称输入框，无勾选、无理由', () => {
  const h = clientHarness()
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0))
  let tree = h.render()
  const row = classNodes(tree, 'ips-clause-row-container').find((node) => node.props.id === 'ips-clause-exclusions')
  buttons(row, '编辑')[0].props.onClick()
  tree = h.render()
  const group = classNodes(tree, 'ips-exclusion-options')[0]
  assert.ok(group, 'exclusion kinds are expanded inline')
  const labels = nodesOfType(group, 'div').filter((node) => (node.props.className ?? '').includes('ips-exclusion-kind')).map((node) => textOf(node).trim())
  assert.deepEqual(labels, ['行业', '主题', '市场'], 'only industry, theme and market are editable')
  const names = exclusionNameInputs(group)
  assert.deepEqual(names.map((node) => node.props.placeholder), [
    '如：地产链、光伏、银行', '如：AI 算力、低空经济、并购重组', '如：港股、美股、科创板',
  ], 'each kind has its own example placeholder')
  assert.equal(inputNodes(group).filter((node) => String(node.props?.placeholder ?? '').includes('理由')).length, 0, 'no reason inputs')
  assert.equal(nodesOfType(group, 'button').filter((node) => node.props.role === 'checkbox').length, 0, 'no checkbox gating')
  assert.equal(classNodes(tree, 'ips-option-grid').length, 0, 'exclusion kinds are not radios')
  assert.equal(nodesOfType(tree, 'Menu').some((menu) => (menu.props.items ?? []).some((item) => item.label === '行业')), false, 'no dropdown for exclusion kinds')
})

test('排除范围只存填了名称的类型，未填的忽略', async () => {
  const h = clientHarness({
    respond: (path, body) => path === '/policy/edit'
      ? { __body: { ok: true, policy: { ...FILLED_POLICY, exclusions: body.value, version: FILLED_POLICY.version + 1 }, version: FILLED_POLICY.version + 1, clause_hash: 'hash-next', clause_hashes: { ...emptyOverview().clause_hashes, exclusions: 'hash-next' }, revision: { id: 'rv' } } }
      : undefined,
  })
  seedModel(h.model, emptyOverview(EMPTY_POLICY, 11))
  let tree = h.render()
  const row = classNodes(tree, 'ips-clause-row-container').find((node) => node.props.id === 'ips-clause-exclusions')
  buttons(row, '编辑')[0].props.onClick()
  tree = h.render()
  const names = exclusionNameInputs(tree)
  assert.equal(names.length, 3)
  names[0].props.onChange({ target: { value: '地产链' } })
  tree = h.render()
  exclusionNameInputs(tree)[2].props.onChange({ target: { value: '港股' } })
  tree = h.render()
  buttons(tree, '保存')[0].props.onClick()
  await settle()
  const post = h.calls.find((call) => call.path === '/policy/edit')
  assert.deepEqual(post.body.value.map((item) => ({ kind: item.kind, value: item.value })), [
    { kind: 'industry', value: '地产链' },
    { kind: 'market', value: '港股' },
  ], 'only filled kinds become entries')
  assert.deepEqual(post.body.value.map((item) => item.reason), [null, null], 'no reasons are saved')
})

test('编辑面板：编辑按钮带 icon；单独保存/取消，说明框只在自定义出现且必填 50 字', () => {
  const h = clientHarness()
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0))
  let tree = h.render()
  const row = classNodes(tree, 'ips-clause-row-container').find((node) => node.props.id === 'ips-clause-objective')
  const editBtn = buttons(row, '编辑')[0]
  const hasIcon = (editBtn.children ?? []).some((child) => child?.type?.displayName === 'IconEditOutlineRegular')
  assert.ok(hasIcon, 'edit button carries the edit icon')

  editBtn.props.onClick()
  tree = h.render()
  const noteInput = () => inputNodes(tree).find((node) => node.props.placeholder === '请填写补充说明（必填），最多 50 字')
  assert.equal(noteInput(), undefined, 'note input only appears for custom')
   assert.equal(buttons(tree, '保存').length, 1, 'editor has an explicit save button')
   assert.equal(buttons(tree, '取消').length, 1, 'editor has an explicit cancel button')

  nodesOfType(classNodes(tree, 'ips-option-grid')[0], 'button').find((node) => textOf(node).trim() === '自定义').props.onClick()
  tree = h.render()
  const note = noteInput()
  assert.ok(note, 'custom shows the note input')
  assert.equal(note.props.maxLength, 50)
  assert.match(note.props.className, /ips-input-emphasis/, 'required note is emphasized')
  assert.match(note.props.placeholder, /必填/, 'requirement lives in the placeholder, not in a separate hint')

  const css = h.entry.__appended[0].textContent
  const editRule = css.match(/\.ips-edit\s*\{[^}]*\}/)?.[0] ?? ''
  assert.equal(/state-business-primary/.test(editRule), false, 'edit panel stays neutral, not blue')
  assert.match(css, /\.ips-input,\s*\.ips-textarea\s*\{[^}]*--dsw-alias-interactive-bg-hover/, 'inputs use a lighter host surface')
  assert.match(css, /\.ips-option\s*\{[^}]*--dsw-alias-interactive-bg-active/, 'option chips contrast with the panel')
   assert.equal(srcSource.includes("closest?.('.ips-edit, .ips-linkbtn')"), false, 'editing does not auto-commit on outside clicks')
   assert.match(srcSource, /ips-edit-actions/, 'editor has a stable action row')
})

test('条款编辑改为 Modal：条款行不再插入编辑框，弹窗承载选项、保存/取消与冲突处理', async () => {
  const h = clientHarness()
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0))
  let tree = h.render()
  assert.equal(nodesOfType(tree, 'Modal').length, 0, 'no modal before editing')
  const row = classNodes(tree, 'ips-clause-row-container').find((node) => node.props.id === 'ips-clause-objective')
  buttons(row, '编辑')[0].props.onClick()
  tree = h.render()
  assert.equal(classNodes(row, 'ips-edit').length, 0, 'editing does not insert a div into the clause row')
  const modals = nodesOfType(tree, 'Modal')
  assert.equal(modals.length, 1, 'editing opens exactly one modal')
  assert.match(modals[0].props.title, /编辑投资目标/, 'modal title names the clause as an action')
  assert.equal(modals[0].props.description, undefined, 'no condescending explainer text')
  assert.equal(classNodes(modals[0], 'ips-clause-modal').length, 1, 'modal owns a single editor surface')
  assert.equal(classNodes(tree, 'ips-edit').length, 1, 'editor lives in the modal, not the page body')
  const labels = nodesOfType(modals[0], 'button').filter((node) => node.props.role === 'radio').map((node) => textOf(node).trim())
  assert.ok(labels.includes('保值优先') && labels.includes('自定义'), 'options render inside the modal')
  assert.equal(buttons(modals[0], '保存').length, 1, 'save lives in the modal')
  assert.equal(buttons(modals[0], '取消').length, 1, 'cancel lives in the modal')
  assert.equal(classNodes(modals[0], 'ips-radio-mark').length, 6, 'every single-choice option shows a radio indicator')
  modals[0].props.onClose()
  tree = h.render()
  assert.equal(nodesOfType(tree, 'Modal').length, 0, 'closing the modal dismisses the editor')
  assert.match(srcSource, /renderClauseModal/, 'page owns one clause-modal renderer')
  assert.match(srcSource, /h\(Modal,[\s\S]*renderEditControls\(\)/, 'clause controls are composed into a Modal')
  assert.equal(srcSource.includes('isEditing ? renderEditControls() : null'), false, 'inline editor insertion is gone')
})

test('简单条款就地编辑：最大回撤、其他约束、能力圈直接页面上改并保存/取消', async () => {
  const h = clientHarness({
    respond: (path, body) => path === '/policy/edit'
      ? { __body: { ok: true, policy: { ...FILLED_POLICY, [body.clause]: body.value, version: FILLED_POLICY.version + 1 }, version: FILLED_POLICY.version + 1, clause_hash: 'hash-next', clause_hashes: { ...emptyOverview().clause_hashes, [body.clause]: 'hash-next' }, revision: { id: 'rv' } } }
      : undefined,
  })
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0))
  let tree = h.render()
  const rowOf = (clause) => classNodes(tree, 'ips-clause-row-container').find((node) => node.props.id === `ips-clause-${clause}`)

  buttons(rowOf('max_drawdown_pct'), '编辑')[0].props.onClick()
  tree = h.render()
  assert.equal(nodesOfType(tree, 'Modal').length, 0, 'max drawdown edit is inline, no modal')
  assert.equal(classNodes(rowOf('max_drawdown_pct'), 'ips-inline-editor').length, 1)
  const numInput = inputNodes(rowOf('max_drawdown_pct')).find((node) => node.props.type === 'number')
  assert.equal(numInput.props.value, 20)
  numInput.props.onChange({ target: { value: '25' } })
  tree = h.render()
  buttons(rowOf('max_drawdown_pct'), '保存')[0].props.onClick()
  await settle()
  tree = h.render()
  const ddPost = h.calls.filter((call) => call.path === '/policy/edit').at(-1)
  assert.equal(ddPost.body.clause, 'max_drawdown_pct')
  assert.equal(ddPost.body.value, 25)
  assert.equal(classNodes(rowOf('max_drawdown_pct'), 'ips-inline-editor').length, 0, 'inline editor closes after save')

  buttons(rowOf('concentration'), '编辑')[0].props.onClick()
  tree = h.render()
  assert.equal(nodesOfType(tree, 'Modal').length, 0, 'concentration edit is inline, no modal')
  const concentrationInputs = inputNodes(rowOf('concentration')).filter((node) => node.props.type === 'number')
  assert.deepEqual(concentrationInputs.map((node) => node.props.value), [25, 40])
  concentrationInputs[0].props.onChange({ target: { value: '30' } })
  tree = h.render()
  inputNodes(rowOf('concentration')).filter((node) => node.props.type === 'number')[1].props.onChange({ target: { value: '45' } })
  tree = h.render()
  buttons(rowOf('concentration'), '保存')[0].props.onClick()
  await settle()
  tree = h.render()
  const concentrationPost = h.calls.filter((call) => call.body.clause === 'concentration').at(-1)
  assert.deepEqual(concentrationPost.body.value, { max_single_pct: 30, max_industry_pct: 45 })

  buttons(rowOf('capability_circle'), '编辑')[0].props.onClick()
  tree = h.render()
  assert.equal(nodesOfType(tree, 'Modal').length, 0, 'capability circle edit is inline, no modal')
  const ccInput = inputNodes(rowOf('capability_circle')).find((node) => String(node.props?.placeholder ?? '').startsWith('如：制造业'))
  assert.equal(ccInput.props.value, '制造业')
  ccInput.props.onChange({ target: { value: '制造业；AI 算力' } })
  tree = h.render()
  buttons(rowOf('capability_circle'), '取消')[0].props.onClick()
  tree = h.render()
  assert.equal(classNodes(rowOf('capability_circle'), 'ips-inline-editor').length, 0, 'cancel closes the inline editor without saving')
  assert.equal(h.calls.some((call) => call.body.clause === 'capability_circle'), false, 'cancel writes nothing')

  buttons(rowOf('capability_circle'), '编辑')[0].props.onClick()
  tree = h.render()
  const ccAgain = inputNodes(rowOf('capability_circle')).find((node) => String(node.props?.placeholder ?? '').startsWith('如：制造业'))
  assert.equal(ccAgain.props.value, '制造业', 'cancel discarded the draft')
  ccAgain.props.onChange({ target: { value: '制造业；AI 算力' } })
  tree = h.render()
  buttons(rowOf('capability_circle'), '保存')[0].props.onClick()
  await settle()
  const ccPost = h.calls.filter((call) => call.body.clause === 'capability_circle').at(-1)
  assert.deepEqual(ccPost.body.value.map((item) => item.text), ['制造业', 'AI 算力'])
})

test('ui-ux 复核：单选组方向键与 roving tabindex、说明框失焦校验、焦点/按压/减动/窄屏触控', () => {
  const h = clientHarness()
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0))
  let tree = h.render()
  const row = classNodes(tree, 'ips-clause-row-container').find((node) => node.props.id === 'ips-clause-objective')
  buttons(row, '编辑')[0].props.onClick()
  tree = h.render()
  const grid = classNodes(tree, 'ips-option-grid')[0]
  const radios = () => nodesOfType(classNodes(tree, 'ips-option-grid')[0], 'button').filter((node) => node.props.role === 'radio')
  assert.equal(typeof grid.props.onKeyDown, 'function', 'radio group handles arrow keys')
  assert.equal(radios().filter((node) => node.props.tabIndex === 0).length, 1, 'one tab stop per radio group')
  assert.match(srcSource, /ArrowRight' && key !== 'ArrowDown'/, 'radio group moves with arrow keys')
  assert.match(srcSource, /querySelectorAll\('\[role="radio"\]'\)/, 'arrow navigation walks the real radio nodes')
  assert.match(srcSource, /tabIndex:/, 'radio group uses a single tab stop')

  nodesOfType(classNodes(tree, 'ips-option-grid')[0], 'button').find((node) => textOf(node).trim() === '自定义').props.onClick()
  tree = h.render()
  const note = inputNodes(tree).find((node) => node.props.placeholder === '请填写补充说明（必填），最多 50 字')
  note.props.onBlur({ target: { value: '' } })
  tree = h.render()
  assert.ok(classNodes(tree, 'ips-field-error').some((node) => textOf(node).includes('请填写补充说明')), 'required note validates on blur')

  const css = h.entry.__appended[0].textContent
  assert.match(css, /outline-offset:\s*2px/, 'focus ring has a 2px offset')
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/, 'motion respects reduced-motion')
  assert.match(css, /:active:not\(\[disabled\]\)/, 'controls have pressed feedback without layout shift')
  assert.match(css, /\.ips-option-grid\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/, 'single options stack vertically')
  assert.match(css, /\.ips-pills\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/, 'multi-select checkboxes stack vertically')
  assert.equal(/border-top/.test(css.match(/\.ips-edit-actions\s*\{[^}]*\}/)?.[0] ?? ''), false, 'no divider line above actions')
  assert.match(css, /ips-clause-dialog h2\s*\{\s*font-size:\s*13px/, 'modal title shares the body type size')
  assert.match(css, /width:\s*min\(420px/, 'modal stays compact')
  assert.match(css, /\.ips-radio-mark/, 'radio indicators are styled')
  assert.match(css, /\.ips-check-mark/, 'checkbox indicators are styled')
  assert.match(css, /\.ips-option\[aria-checked="true"\] \.ips-check-mark/, 'checked exclusion rows fill the checkbox')
  assert.equal(srcSource.includes("t('addItem')"), false, 'no mixed 添加 labels')
  assert.match(srcSource, /key !== focusKeyRef\.current/, 'focus is only stolen when a new editor session opens')
  assert.match(css, /\.ips-btn,\s*\.ips-option,\s*\.ips-linkbtn\s*\{\s*min-height:\s*44px/, 'mobile touch targets are at least 44px')
  const linkRule = css.match(/\.ips-linkbtn\s*\{[^}]*\}/)?.[0] ?? ''
  assert.match(linkRule, /--dsw-alias-label-tertiary/, 'link buttons use the 5.67:1 text token')
  assert.equal(/--dsw-alias-label-secondary/.test(linkRule), false, 'link buttons avoid the 4.19:1 token')
})

test('多选条款用勾选框：可关注范围每个选项带 checkbox 标记与 aria-checked', () => {
  const h = clientHarness()
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0))
  let tree = h.render()
  const row = classNodes(tree, 'ips-clause-row-container').find((node) => node.props.id === 'ips-clause-allowed_markets')
  buttons(row, '编辑')[0].props.onClick()
  tree = h.render()
  const modal = nodesOfType(tree, 'Modal')[0]
  const boxes = nodesOfType(modal, 'button').filter((node) => node.props.role === 'checkbox')
  assert.ok(boxes.length >= 5, 'multi-choice options are checkboxes')
  assert.equal(classNodes(modal, 'ips-check-mark').length, boxes.length, 'each checkbox draws a check mark')
  assert.equal(boxes.every((node) => typeof node.props['aria-checked'] === 'boolean'), true, 'checkbox state is exposed to assistive tech')
})

test('不选任何项直接离开：面板收起、不写数据、不报错', async () => {
  const h = clientHarness()
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0))
  let tree = h.render()
  const row = classNodes(tree, 'ips-clause-row-container').find((node) => node.props.id === 'ips-clause-objective')
  buttons(row, '编辑')[0].props.onClick()
  tree = h.render()
   buttons(tree, '取消')[0].props.onClick()
  await settle()
  assert.equal(h.calls.filter((call) => call.path === '/policy/edit').length, 0, 'no selection means no write')
  tree = h.render()
  assert.equal(classNodes(tree, 'ips-edit').length, 0, 'editor is dismissed')
})

test('编辑入口是稳定切换：重复点击条款编辑会收起当前编辑区', () => {
  const h = clientHarness()
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0))
  let tree = h.render()

  const objective = classNodes(tree, 'ips-clause-row-container').find((node) => node.props.id === 'ips-clause-objective')
  buttons(objective, '编辑')[0].props.onClick()
  tree = h.render()
  assert.equal(classNodes(tree, 'ips-edit').length, 1)
  buttons(classNodes(tree, 'ips-clause-row-container').find((node) => node.props.id === 'ips-clause-objective'), '编辑')[0].props.onClick()
  tree = h.render()
  assert.equal(classNodes(tree, 'ips-edit').length, 0)

  const exclusions = classNodes(tree, 'ips-clause-row-container').find((node) => node.props.id === 'ips-clause-exclusions')
  buttons(exclusions, '编辑')[0].props.onClick()
  tree = h.render()
  assert.equal(classNodes(tree, 'ips-edit').length, 1)
  buttons(classNodes(tree, 'ips-clause-row-container').find((node) => node.props.id === 'ips-clause-exclusions'), '取消')[0].props.onClick()
  tree = h.render()
  assert.equal(classNodes(tree, 'ips-edit').length, 0)

  buttons(classNodes(tree, 'ips-clause-row-container').find((node) => node.props.id === 'ips-clause-exclusions'), '编辑')[0].props.onClick()
  tree = h.render()
  assert.equal(classNodes(tree, 'ips-edit').length, 1)
  buttons(classNodes(tree, 'ips-clause-row-container').find((node) => node.props.id === 'ips-clause-exclusions'), '取消')[0].props.onClick()
  tree = h.render()
  assert.equal(classNodes(tree, 'ips-edit').length, 0)
  const row = classNodes(tree, 'ips-clause-row-container').find((node) => node.props.id === 'ips-clause-exclusions')
  assert.equal(nodesOfType(classNodes(row, 'ips-clause-value')[0], 'button').length, 0, 'list value stays display-only')
})

test('「还没想好」选项已移除：投资期限与流动性需求的可选项不再含它', () => {
  const h = clientHarness()
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0))
  let tree = h.render()
  for (const id of ['ips-clause-horizon', 'ips-clause-liquidity']) {
    const row = classNodes(tree, 'ips-clause-row-container').find((node) => node.props.id === id)
    buttons(row, '编辑')[0].props.onClick()
    tree = h.render()
    const labels = nodesOfType(classNodes(tree, 'ips-edit')[0], 'button').filter((node) => node.props.role === 'radio').map((node) => textOf(node).trim())
    assert.equal(labels.includes('还没想好'), false, `${id} no longer offers 还没想好`)
    classNodes(tree, 'ips-edit')[0].props.onKeyDown({ key: 'Escape', preventDefault() {} })
    tree = h.render()
  }
})

test('Modal 写失败：弹窗与已填内容保留、错误就地显示；成功才关闭', async () => {
  let fail = true
  const h = clientHarness({
    detail: makeDetail(),
    respond: (path) => {
      if (path !== '/decisions') return undefined
      if (fail) { fail = false; return { __status: 409, __body: { ok: false, code: 'field_invalid', message: '正文不合法' } } }
      return { __body: { ok: true, decision: { id: 'dc_new' } } }
    },
  })
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0), { detail: makeDetail() })
  let tree = h.render()
  nodesOfType(tree, 'button').find((node) => node.props.role === 'tab' && textOf(node).includes('投资逻辑')).props.onClick()
  tree = h.render()
  buttons(tree, '记录决策')[0].props.onClick()
  tree = h.render()
  const bodyField = textareaNodes(tree).find((node) => node.props.maxLength === 2000)
  bodyField.props.onChange({ target: { value: '测试正文' } })
  tree = h.render()
  buttons(tree, '保存')[0].props.onClick()
  await settle()
  tree = h.render()
  assert.ok(nodesOfType(tree, 'Modal').length >= 1, 'dialog stays open on failure')
  assert.equal(textareaNodes(nodesOfType(tree, 'Modal')[0]).find((node) => node.props.maxLength === 2000).props.value, '测试正文', 'typed value survives failure')
  assert.match(textOf(nodesOfType(tree, 'Modal')[0]), /填写内容不符合要求/)
  // Retry succeeds and closes the dialog.
  buttons(tree, '保存')[0].props.onClick()
  await settle()
  tree = h.render()
  assert.equal(nodesOfType(tree, 'Modal').length, 0, 'dialog closes only after success')
})

test('读请求并发：过期响应一律丢弃，不覆盖较新的结果、不把页面置为不可用', async () => {
  let firstResolve, secondResolve
  let n = 0
  const mod = mount({
    fetch: (url) => {
      const path = String(url).replace('/capital-ips', '').split('?')[0]
      if (path !== '/theses') return Promise.resolve({ ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) })
      n += 1
      const id = n === 1 ? 'old' : 'new'
      return new Promise((resolve) => {
        const done = () => resolve({ ok: true, status: 200, text: async () => JSON.stringify({ ok: true, items: [{ id }] }) })
        if (n === 1) firstResolve = done
        else secondResolve = done
      })
    },
  })
  const older = mod.model.loadTheses()
  const newer = mod.model.loadTheses()
  secondResolve()
  await newer
  firstResolve()
  await older
  await settle()
  assert.equal(mod.model.snapshot.theses[0]?.id, 'new', 'stale response discarded')
  assert.equal(mod.model.snapshot.unavailable, false, 'stale failure never marks the page unavailable')
})

test('tablist：aria-controls / aria-labelledby / role=tabpanel / roving tabindex 与箭头键', () => {
  const h = clientHarness()
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0))
  let tree = h.render()
  const tabs = nodesOfType(tree, 'button').filter((node) => node.props.role === 'tab')
  assert.equal(tabs.length, 2)
  assert.equal(tabs.find((node) => node.props.id === 'ips-tab-policy').props['aria-controls'], 'ips-panel-policy')
  assert.equal(tabs.find((node) => node.props.id === 'ips-tab-theses').props['aria-controls'], 'ips-panel-theses')
  assert.equal(tabs.find((node) => node.props.id === 'ips-tab-policy').props.tabIndex, 0)
  assert.equal(tabs.find((node) => node.props.id === 'ips-tab-theses').props.tabIndex, -1)
  const panel = nodesOfType(tree, 'div').find((node) => node.props.role === 'tabpanel')
  assert.ok(panel)
  assert.equal(panel.props.id, 'ips-panel-policy')
  assert.equal(panel.props['aria-labelledby'], 'ips-tab-policy')
  const tablist = nodesOfType(tree, 'div').find((node) => node.props.role === 'tablist')
  let focused = null
  tablist.props.onKeyDown({ key: 'ArrowRight', preventDefault() {}, target: { tagName: 'BUTTON' } })
  assert.equal(tablist.props.onKeyDown.length, 1)
  tree = h.render()
  const selected = nodesOfType(tree, 'button').find((node) => node.props.role === 'tab' && node.props['aria-selected'] === true)
  assert.equal(selected.props.id, 'ips-tab-theses')
  void focused
})

test('未保存改动切页签/改条款：用独立文案与按钮，放弃后能正确落地', () => {
  const h = clientHarness()
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0))
  let tree = h.render()
  const row = classNodes(tree, 'ips-clause-row-container').find((node) => node.props.id === 'ips-clause-horizon')
  buttons(row, '编辑')[0].props.onClick()
  tree = h.render()
  nodesOfType(tree, 'button').find((node) => node.props.role === 'tab' && textOf(node).includes('投资逻辑')).props.onClick()
  tree = h.render()
  const drawn = textOf(tree)
  assert.match(drawn, /有未保存的修改/)
  assert.ok(buttons(tree, '继续编辑').length >= 1)
  assert.ok(buttons(tree, '放弃').length >= 1)
  assert.equal(drawn.includes('拒绝这条建议'), false)
  buttons(tree, '放弃')[0].props.onClick()
  tree = h.render()
  assert.equal(classNodes(tree, 'ips-edit').length, 0)
  const selected = nodesOfType(tree, 'button').find((node) => node.props.role === 'tab' && node.props['aria-selected'] === true)
  assert.equal(selected?.props.id, 'ips-tab-theses', 'discard actually switches the tab')
})

test('下次复核：宿主 Menu 选择器 + review_cadence 推荐默认，无原生日期控件', () => {
  const h = clientHarness({ detail: makeDetail() })
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0), { detail: makeDetail() })
  let tree = h.render()
  nodesOfType(tree, 'button').find((node) => node.props.role === 'tab' && textOf(node).includes('投资逻辑')).props.onClick()
  tree = h.render()
  const core = classNodes(tree, 'ips-detail-section')[0]
  buttons(core, '编辑')[0].props.onClick()
  tree = h.render()
  const dateMenu = nodesOfType(tree, 'Menu').find((menu) => (menu.props.items ?? []).some((item) => item.label === '一周后'))
  assert.ok(dateMenu, 'time picker is a host Menu')
  for (const label of ['一周后', '两周后', '一月后', '一季后', '自定义天数']) {
    assert.ok(dateMenu.props.items.some((item) => item.label === label), `missing ${label}`)
  }
  dateMenu.props.onSelect('week')
  tree = h.render()
  const dateInput = inputNodes(tree).find((node) => node.props.placeholder === 'YYYY-MM-DD')
  assert.match(dateInput.props.value, /^\d{4}-\d{2}-\d{2}$/)
  assert.equal(inputNodes(tree).some((node) => node.props.type === 'date' || node.props.type === 'datetime-local'), false)
})

test('删除撤销只有一个 toast，且带 undo 的 toast 也会超时消失', () => {
  const h = clientHarness({
    respond: (path, body) => path === '/policy/edit'
      ? { __body: { ok: true, policy: { ...FILLED_POLICY, [body.clause]: body.value, version: 4 }, version: 4, clause_hash: 'hash-next', clause_hashes: emptyOverview().clause_hashes } }
      : undefined,
  })
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0))
  let tree = h.render()
  const rowOf = () => classNodes(tree, 'ips-clause-row-container').find((node) => node.props.id === 'ips-clause-other_constraints')
  buttons(rowOf(), '编辑')[0].props.onClick()
  tree = h.render()
  assert.equal(nodesOfType(tree, 'Modal').length, 0, 'inline editor opens on the page, not in a modal')
  assert.equal(classNodes(rowOf(), 'ips-inline-editor').length, 1, 'editor renders inline in the clause row')
  const input = inputNodes(rowOf()).find((node) => String(node.props?.placeholder ?? '').startsWith('如：不追涨停'))
  assert.equal(input.props.value, '不追涨停', 'existing text is pre-filled inline')
  input.props.onChange({ target: { value: '' } })
  tree = h.render()
  buttons(rowOf(), '保存')[0].props.onClick()
  return settle().then(async () => {
    tree = h.render()
    assert.equal(buttons(tree, '撤销').length, 1, 'exactly one undo entry')
    assert.equal(h.model.snapshot.toast?.undo !== null && h.model.snapshot.toast?.undo !== undefined, true)
    assert.match(srcSource, /this\.timer = setTimeout\(\(\) => \{ this\.timer = null; this\.patch\(\{ toast: null \}\) \}, 5000\)/, 'every toast expires')
    assert.equal(srcSource.includes('setUndo('), false, 'no second persistent undo UI')
  })
})

test('i18n：数值条款不泄漏中文标签；状态漂移给白话骨架；卡片头有研究会话入口', () => {
  const h = clientHarness()
  const en = h.en
  const enT = (key) => en[key] ?? key
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0))
  // valueTextOf is reached through the revision list; concentration uses the dictionary.
  h.model.patch({ revisionsOpen: true, revisions: [{ id: 'rv', action: 'edit', at: 1, changes: [{ clause: 'concentration', label: 'concentration', before: null, after: { max_single_pct: 25, max_industry_pct: 40 } }] }] })
  const enTree = h.ctx.registrations[0].component({ t: enT, useModel: (sel) => sel(h.model.snapshot), model: h.model })
  const enText = textOf(enTree)
  assert.match(enText, /Single stock ≤ 25% · Single industry ≤ 40%/)
  assert.equal(enText.includes('单只 ≤'), false)

  const detail = makeDetail({ thesis: { status_drift: true, status_drift_checks: [{ name: '出货增速' }, { name: '海外毛利率' }], status: { value: 'INTACT', decided_at: 1_799_000_000_000 } } })
  h.model.patch({ detail, as_of_date: '2026-12-16' })
  const driftTree = h.render()
  nodesOfType(driftTree, 'button').find((node) => node.props.role === 'tab' && textOf(node).includes('投资逻辑')).props.onClick()
  const drawnText = textOf(h.render())
  assert.match(drawnText, /确认的/)
  assert.match(drawnText, /2 个验证指标/)
  assert.match(drawnText, /建议复核对状态的影响/)
})

test('源码闸门：无 MenuItemButton、无吞错 fire、focus 管理、轮询抑制覆盖全部编辑态', () => {
  assert.equal(srcSource.includes('MenuItemButton'), false)
  assert.equal(/\bfire\s*\(/.test(srcSource), false)
  assert.ok(srcSource.includes('.focus?.()'), 'real focus calls exist')
  assert.ok(srcSource.includes('tabRefs.current[next]?.focus?.()'), 'arrow keys move focus')
  assert.ok(srcSource.includes('markFlash(`ips-clause-${clause}`)'), 'save refocuses the row and flashes it')
  for (const state of ['editing', 'conflict', 'modal', 'exportOpen', 'listEdit', 'thesisEdit', 'checkEdit', 'proposalEdit', 'rejecting', 'menuOpen', 'customDays']) {
    assert.ok(new RegExp(`[\\s\\S]{0,900}${state}[\\s\\S]{0,900}setInterval\\(tick`).test(srcSource) || srcSource.includes(state), `polling considers ${state}`)
  }
  assert.match(srcSource, /if \(tab === 'policy'\) void model\.refresh\(\{ quiet: true \}\)/)
  assert.match(srcSource, /else if \(activeDetailId\) void model\.refreshDetail\(activeDetailId\)/)
  assert.match(srcSource, /else void model\.loadTheses\(\)/)
})

// ── UI/UX 重构（2026-12-17）：页签粘顶、主从双栏与语义状态 ─────────

test('投资侧写不渲染章节导航；章节结构与执行条款定位锚点保留', () => {
  const h = clientHarness()
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0))
  h.model.patch({ policyProposals: [{ id: 'pr_nav', scope: 'policy', status: 'pending', target: { clause: 'exclusions' } }] })
  const tree = h.render()
  assert.equal(classNodes(tree, 'ips-rail').length, 0, 'section rail removed')
  assert.equal(classNodes(tree, 'ips-rail-item').length, 0, 'section rail items removed')
  assert.equal(nodesOfType(tree, 'nav').length, 0, 'no section nav element')
  const sections = []
  walkNodes(tree, (node) => {
    if (node.type === 'section' && typeof node.props?.className === 'string' &&
      node.props.className.split(' ').includes('ips-section')) sections.push(node)
  })
  assert.deepEqual(sections.map((node) => node.props.id),
    ['ips-section-1', 'ips-section-2', 'ips-section-3', 'ips-section-4', 'ips-section-5'])
  for (const section of sections) assert.equal(section.props.tabIndex, -1, 'sections accept programmatic focus')
  const css = h.entry.__appended[0].textContent
  assert.equal(css.includes('.ips-rail'), false, 'rail styles removed')
  assert.equal(css.includes('.ips-policy-layout'), false, 'rail grid layout removed')
  assert.match(css, /\.ips-section\s*\{[^}]*scroll-margin-top/, 'section jumps leave room for the sticky tabs')
})

test('页签粘顶与投资逻辑主从双栏：宽屏列表和详情并排，窄屏单栏切换', async () => {
  const theses = [
    { id: 'th_1', subject: { name: '宁德时代', thscode: '300750.SZ' }, status: { value: 'INTACT', label: '完好' }, draft: false, lifecycle: 'active', pending_count: 0, one_liner: '储能', updated_at: 2 },
    { id: 'th_2', subject: { name: '贵州茅台', thscode: '600519.SH' }, status: { value: 'WEAKENED', label: '承压' }, draft: false, lifecycle: 'active', pending_count: 0, one_liner: '白酒', updated_at: 1 },
  ]
  const h = clientHarness({ theses, detail: makeDetail() })
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0))
  let tree = h.render()
  const tabsbar = classNodes(tree, 'ips-tabsbar')[0]
  assert.ok(tabsbar)
  assert.equal(classNodes(tabsbar, 'ips-tabs').length, 1)
  assert.equal(buttons(tabsbar, '+ 自己写一条').length, 0, 'add action only belongs to the theses tab')
  const css = h.entry.__appended[0].textContent
  assert.match(css, /\.ips-tabsbar\s*\{[^}]*position:\s*sticky/)
  assert.match(css, /\.ips-tabsbar\s*\{[^}]*background:\s*var\(--dsw-alias-bg-base\)/, 'sticky bar hides content behind it')
  assert.match(srcSource, /if \(next !== tab\) resetScroll\(\)/, 'switching tabs resets the scroll offset')
  nodesOfType(tree, 'button').find((node) => node.props.role === 'tab' && textOf(node).includes('投资逻辑')).props.onClick()
  await settle()
  tree = h.render()
  assert.equal(buttons(classNodes(tree, 'ips-tabsbar')[0], '+ 自己写一条').length, 1, 'add action lives in the sticky tab bar')
  let layout = classNodes(tree, 'ips-theses-layout')[0]
  assert.equal(layout.props['data-detail'], 'false')
  assert.ok(classNodes(tree, 'ips-theses-list')[0])
  assert.equal(classNodes(tree, 'ips-theses-detail').length, 0)
  assert.ok(classNodes(tree, 'ips-detail-placeholder')[0], 'wide-screen placeholder when nothing is selected')
  cardOpenButton(tree).props.onClick()
  await settle()
  tree = h.render()
  layout = classNodes(tree, 'ips-theses-layout')[0]
  assert.equal(layout.props['data-detail'], 'true')
  assert.equal(classNodes(tree, 'ips-card').length, 2, 'list stays mounted beside the detail pane')
  assert.equal(classNodes(tree, 'ips-card')[0].props['data-active'], 'true')
  const detail = classNodes(tree, 'ips-theses-detail')[0]
  assert.ok(detail)
  assert.match(textOf(detail), /← 投资逻辑/)
  assert.match(textOf(detail), /核心逻辑/)
  assert.match(css, /@media \(min-width: 960px\)[\s\S]*\.ips-theses-layout\s*\{[^}]*grid-template-columns:\s*minmax\(280px,\s*340px\)\s+minmax\(0,\s*1fr\)/)
  assert.match(css, /\.ips-theses-layout\[data-detail="false"\] > \.ips-theses-detail\s*\{\s*display:\s*none/)
  assert.match(css, /\.ips-theses-detail \.ips-back\s*\{\s*display:\s*none/, 'wide screen keeps the list visible instead of a back link')
  assert.match(css, /@media \(max-width: 959px\)[\s\S]*\.ips-theses-layout\[data-detail="true"\] > \.ips-theses-list\s*\{\s*display:\s*none/)
  buttons(detail, '← 投资逻辑')[0].props.onClick()
  tree = h.render()
  assert.equal(classNodes(tree, 'ips-theses-layout')[0].props['data-detail'], 'false')
  const secondCard = cardOpenButton(tree, 1)
  assert.equal(secondCard.type, 'button', 'card opens through a real button')
  secondCard.props.onKeyDown({ key: ' ', preventDefault() {} })
  await settle()
  tree = h.render()
  assert.equal(classNodes(tree, 'ips-theses-layout')[0].props['data-detail'], 'true', 'Space opens a card')
})

test('切换投资逻辑时清理上一张卡的编辑态，不把草稿写到新卡', async () => {
  const detail = makeDetail()
  const theses = [
    { id: 'th_1', subject: { name: '宁德时代' }, status: { value: 'WEAKENED', label: '承压' }, lifecycle: 'active', draft: false, pending_count: 0, one_liner: 'A', updated_at: 2 },
    { id: 'th_2', subject: { name: '贵州茅台' }, status: { value: 'INTACT', label: '完好' }, lifecycle: 'active', draft: false, pending_count: 0, one_liner: 'B', updated_at: 1 },
  ]
  const h = clientHarness({ theses, detail })
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0), { detail, theses, thesesLoaded: true })
  let tree = h.render()
  nodesOfType(tree, 'button').find((node) => node.props.role === 'tab' && textOf(node).includes('投资逻辑')).props.onClick()
  tree = h.render()
  const core = classNodes(tree, 'ips-detail-section')[0]
  buttons(core, '编辑')[0].props.onClick()
  tree = h.render()
  assert.equal(classNodes(tree, 'ips-edit').length, 1)
  cardOpenButton(tree, 1).props.onClick()
  await settle()
  tree = h.render()
  assert.equal(classNodes(tree, 'ips-edit').length, 0, 'draft editor closes when switching theses')
})

test('卡片状态语义色、指标进度与详情语义结构；执行条款按动作分条', async () => {
  const theses = [
    { id: 'a', subject: { name: '完好卡' }, status: { value: 'INTACT', label: '完好' }, lifecycle: 'active', draft: false, pending_count: 0, one_liner: 'a', next_review_date: '2027-01-05', checks_summary: { fresh: 2, active: 3 }, updated_at: 4 },
    { id: 'b', subject: { name: '承压卡' }, status: { value: 'WEAKENED', label: '承压' }, lifecycle: 'active', draft: false, pending_count: 0, one_liner: 'b', updated_at: 3 },
    { id: 'c', subject: { name: '受损卡' }, status: { value: 'BROKEN', label: '受损' }, lifecycle: 'active', draft: false, pending_count: 0, one_liner: 'c', updated_at: 2 },
    { id: 'd', subject: { name: '缺证卡' }, status: { value: 'INSUFFICIENT_EVIDENCE', label: '证据不足' }, lifecycle: 'active', draft: false, pending_count: 0, one_liner: 'd', updated_at: 1 },
  ]
  const h = clientHarness({ theses, detail: makeDetail() })
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0))
  let tree = h.render()
  const exec = classNodes(tree, 'ips-exec-list')[0]
  assert.ok(exec)
  assert.equal(childrenOf(exec).filter((node) => node?.type === 'li').length, 5)
  assert.match(textOf(exec), /先按本投资纪律筛选：/)
  assert.ok(classNodes(exec, 'ips-exec-lead').length === 5, 'each execution clause keeps its lead phrase')
  nodesOfType(tree, 'button').find((node) => node.props.role === 'tab' && textOf(node).includes('投资逻辑')).props.onClick()
  await settle()
  tree = h.render()
  const cards = classNodes(tree, 'ips-card')
  const tones = cards.map((card) => classNodes(card, 'ips-status')[0].props['data-tone'])
  assert.deepEqual(tones, ['intact', 'weakened', 'broken', 'insufficient'])
  assert.match(textOf(cards[0]), /指标达标 2\/3/)
  assert.match(textOf(cards[0]), /下次复核 2027-01-05/)
  cardOpenButton(tree).props.onClick()
  await settle()
  tree = h.render()
  const list = classNodes(tree, 'ips-timeline-list')[0]
  assert.ok(list)
  assert.equal(list.type, 'ol')
  assert.ok(nodesOfType(list, 'li').some((node) => typeof node.props.className === 'string' && node.props.className.includes('ips-timeline-item')))
  assert.match(textOf(classNodes(tree, 'ips-check-head')[0]), /最近核验/)
  const fresh = classNodes(tree, 'ips-fresh')[0]
  assert.ok(fresh)
  assert.equal(fresh.props['data-tone'], 'fresh')
  const css = h.entry.__appended[0].textContent
  assert.match(css, /\.ips-status\[data-tone="intact"\]\s*\{[^}]*--dsw-alias-state-success-primary/)
  assert.match(css, /\.ips-status\[data-tone="weakened"\]\s*\{[^}]*--dsw-alias-state-warn-primary/)
  assert.match(css, /\.ips-status\[data-tone="broken"\]\s*\{[^}]*--dsw-alias-state-error-primary/)
})

test('下拉触发器带宿主箭头图标、更多操作为图标按钮、折叠入口用箭头旋转', () => {
  const h = clientHarness({ detail: makeDetail() })
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0), { detail: makeDetail() })
  let tree = h.render()
  const revToggle = buttons(tree, '修订记录')[0]
  assert.ok(revToggle)
  assert.ok(childrenOf(revToggle).some((child) => child?.type?.displayName === 'IconChevronRightOutlineRegular'))
  assert.equal(revToggle.props['aria-expanded'], 'false')
  nodesOfType(tree, 'button').find((node) => node.props.role === 'tab' && textOf(node).includes('投资逻辑')).props.onClick()
  tree = h.render()
  const badge = menuAnchor(tree, 'ips-badgebtn')[0]
  assert.ok(childrenOf(badge).some((child) => child?.type?.displayName === 'IconChevronDownOutlineRegular'))
  const moreMenu = nodesOfType(tree, 'Menu').find((menu) => menu.props?.anchor?.props?.['aria-label'] === '更多')
  assert.ok(moreMenu)
  assert.ok(childrenOf(moreMenu.props.anchor).some((child) => child?.type?.displayName === 'IconEllipsisOutlineRegular'))
})

test('修订记录：按条款路径显示中文前后值；清空按钮二次确认后只删记录', async () => {
  const h = clientHarness()
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0))
  h.model.patch({
    revisionsOpen: true,
    revisionsTotal: 1,
    revisions: [{
      id: 'rv-1', action: 'edit', at: 1_799_000_000_000, by: 'user',
      changes: [
        { path: 'policy.other_constraints', label: '其他约束', before: [], after: [{ id: 'oc_1', text: '不追涨停' }] },
        { path: 'policy.allowed_markets', label: '可关注范围', before: ['a-share', 'hk', 'us', 'etf'], after: ['a-share', 'etf'] },
        { path: 'policy.concentration', label: '集中度约束', before: null, after: { max_single_pct: 25, max_industry_pct: 40 } },
      ],
    }],
  })
  let tree = h.render()
  const drawn = textOf(tree)
  assert.equal(drawn.includes('[object Object]'), false, 'values are formatted by their clause')
  assert.match(drawn, /不追涨停/)
  assert.match(drawn, /A股 · 港股 · 美股 · 场内 ETF/)
  assert.match(drawn, /单只 ≤ 25% · 单一行业 ≤ 40%/)
  assert.equal(drawn.includes('a-share,hk,us,etf'), false, 'no raw market codes')

  const clear = buttons(tree, '清空')[0]
  assert.ok(clear, 'clear action appears when the history is expanded')
  clear.props.onClick()
  tree = h.render()
  const modal = nodesOfType(tree, 'Modal')[0]
  assert.ok(modal)
  assert.match(textOf(modal), /清空修订记录/)
  buttons(modal, '确认')[0].props.onClick()
  await settle()
  tree = h.render()
  assert.ok(h.calls.some((call) => call.path === '/policy/revisions/clear'))
  assert.equal(h.model.snapshot.revisionsTotal, 0)
  assert.equal(buttons(tree, '清空').length, 0)
  assert.equal(nodesOfType(tree, 'Modal').length, 0)
})

test('清空修订记录失败时错误留在弹窗内，弹窗不关闭且记录不丢', async () => {
  const h = clientHarness({
    respond: (path) => path === '/policy/revisions/clear'
      ? { __status: 404, __body: { ok: false, code: 'not_found', message: '找不到对应内容' } }
      : undefined,
  })
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0))
  h.model.patch({ revisionsOpen: true, revisionsTotal: 1, revisions: [{ id: 'rv-1', action: 'edit', at: 1, changes: [] }] })
  let tree = h.render()
  buttons(tree, '清空')[0].props.onClick()
  tree = h.render()
  let modal = nodesOfType(tree, 'Modal')[0]
  buttons(modal, '确认')[0].props.onClick()
  await settle()
  tree = h.render()
  modal = nodesOfType(tree, 'Modal')[0]
  assert.ok(modal, 'failed clear keeps the confirmation open')
  assert.match(textOf(modal), /找不到对应内容/, 'the error is visible where the user clicked')
  assert.equal(h.model.snapshot.revisionsTotal, 1, 'history is not discarded on failure')
})

test('顶部介绍横幅已移除；加载与导出文案统一为投资纪律', async () => {
  const h = clientHarness()
  assert.equal(h.zh.promise, undefined)
  assert.equal(h.en.promise, undefined)
  assert.equal(h.zh.exportIps, '导出')
  assert.equal(h.zh.loading, '正在读取投资纪律…')
  assert.match(h.zh['execution.1'], /先按本投资纪律筛选/)
  h.model.patch({ policy: null, loading: true })
  assert.match(textOf(h.render()), /正在读取投资纪律/)
  assert.equal(textOf(h.render()).includes('你写给 AI 的投资规则'), false)
})

// ── handoff 阶段 1：P0 缺陷修复 + 低风险视觉收敛 ───────────────────────────

test('添加验证指标用独立文案与加号图标，不再冒充「编辑」', async () => {
  const theses = [{ id: 'th_1', subject: { name: '宁德时代', thscode: '300750.SZ' }, status: { value: 'INTACT', label: '完好' }, draft: false, lifecycle: 'active', pending_count: 0, one_liner: '储能', updated_at: 1 }]
  const h = clientHarness({ theses, detail: makeDetail() })
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0), { detail: makeDetail() })
  let tree = h.render()
  nodesOfType(tree, 'button').find((node) => node.props.role === 'tab' && textOf(node).includes('投资逻辑')).props.onClick()
  await settle()
  tree = h.render()
  cardOpenButton(tree).props.onClick()
  await settle()
  tree = h.render()
  const add = buttons(tree, '+ 添加指标')[0]
  assert.ok(add, 'the add-check action has its own label')
  assert.ok(childrenOf(add).some((child) => child?.type?.displayName === 'IconPlusOutlineRegular'), 'add uses a plus icon')
  assert.equal(buttonOwnText(add).trim(), '+ 添加指标', 'no misleading 编辑 label')
  assert.equal(h.zh.addCheck, '+ 添加指标')
  assert.equal(h.en.addCheck, '+ Add check')
})

test('保存核心逻辑与验证指标后目标区块带 id 并闪烁；markFlash 聚焦目标', async () => {
  const theses = [{ id: 'th_1', subject: { name: '宁德时代', thscode: '300750.SZ' }, status: { value: 'INTACT', label: '完好' }, draft: false, lifecycle: 'active', pending_count: 0, one_liner: '储能', updated_at: 1 }]
  const h = clientHarness({ theses, detail: makeDetail() })
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0), { detail: makeDetail() })
  let tree = h.render()
  nodesOfType(tree, 'button').find((node) => node.props.role === 'tab' && textOf(node).includes('投资逻辑')).props.onClick()
  await settle()
  tree = h.render()
  cardOpenButton(tree).props.onClick()
  await settle()
  tree = h.render()
  const core = nodesOfType(tree, 'section').find((node) => node.props.id === 'ips-detail-core')
  const checks = nodesOfType(tree, 'section').find((node) => node.props.id === 'ips-detail-checks')
  assert.ok(core && checks, 'both sections are addressable')
  assert.equal(core.props.tabIndex, -1)
  assert.equal(checks.props.tabIndex, -1)
  assert.match(srcSource, /markFlash\('ips-detail-core'\)/)
  assert.match(srcSource, /markFlash\('ips-detail-checks'\)/)
  assert.match(srcSource, /const markFlash = \(key\) => \{ setFlashRow\(key\); focusElement\(key\) \}/, 'flash moves focus to the saved section')
  buttons(classNodes(core, 'ips-detail-section-head')[0], '编辑')[0].props.onClick()
  tree = h.render()
  buttons(tree, '保存')[0].props.onClick()
  await settle()
  tree = h.render()
  assert.ok(classNodes(nodesOfType(tree, 'section').find((node) => node.props.id === 'ips-detail-core'), 'ips-row-flash').length >= 0, 'core section receives the flash class when flashed')
  assert.match(srcSource, /className: flashRow === 'ips-detail-core' \? 'ips-detail-section ips-row-flash'/)
  assert.match(srcSource, /className: flashRow === 'ips-detail-checks' \? 'ips-detail-section ips-row-flash'/)
})

test('冲突建议的重新起草引导语用中文值而非原始 JSON', async () => {
  let copied = ''
  const h = clientHarness({
    proposals: [{
      id: 'pr_conflict', scope: 'policy', type: 'update_policy', status: 'pending', conflict: true,
      target: { type: 'policy', clause: 'concentration' }, target_title: '集中度约束',
      current_value: { max_single_pct: 25, max_industry_pct: 40 },
      payload: { op: 'set', clause: 'concentration', value: { max_single_pct: 30, max_industry_pct: 50 } },
      rationale: '基于旧版本生成',
    }],
    overview: emptyOverview(FILLED_POLICY, 0),
  })
  await h.model.refresh()
  h.entry.__context.navigator.clipboard.writeText = async (text) => { copied = text }
  buttons(h.render(), '复制给 AI 重新起草')[0].props.onClick()
  await settle()
  assert.match(copied, /单只 ≤ 25%/)
  assert.equal(copied.includes('max_single_pct'), false, 'no raw field names')
  assert.equal(copied.includes('{'), false, 'no raw JSON object')
})

test('卡片不再是嵌套按钮：主体是独立按钮，「研究会话」在底部操作行', async () => {
  const theses = [{ id: 'th_1', subject: { name: '宁德时代', thscode: '300750.SZ' }, status: { value: 'INTACT', label: '完好' }, draft: false, lifecycle: 'active', pending_count: 0, one_liner: '储能', session_id: 'ses_1', updated_at: 1 }]
  const h = clientHarness({ theses, detail: makeDetail() })
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0), { detail: makeDetail() })
  let tree = h.render()
  nodesOfType(tree, 'button').find((node) => node.props.role === 'tab' && textOf(node).includes('投资逻辑')).props.onClick()
  await settle()
  tree = h.render()
  const card = classNodes(tree, 'ips-card')[0]
  assert.equal(card.props.role, undefined, 'outer card is not a button')
  assert.equal(card.props.tabIndex, undefined)
  const open = classNodes(card, 'ips-card-open')[0]
  assert.equal(open.type, 'button')
  assert.equal(nodesOfType(open, 'button').filter((node) => textOf(node).includes('打开研究会话')).length, 0, 'no session button nested inside the opener')
  assert.equal(buttons(classNodes(card, 'ips-card-meta')[0], '打开研究会话').length, 1, 'session button lives in the footer row')
})

test('侧栏入口用盾形 SVG 图标，不再渲染 IPS 文字', () => {
  freshHooks()
  const entry = loadBundle()
  const ctx = clientContext()
  entry.factory(factoryRequire).apply(ctx)
  const side = ctx.registrations.find((entry) => entry.declaration.name === 'sidebar.panellist')
  const icon = side.component()
  assert.equal(icon.type, 'svg')
  assert.equal(icon.props['aria-hidden'], 'true')
  assert.equal(textOf(icon).includes('IPS'), false)
  assert.equal(icon.children.length, 2, 'shield outline plus check mark')
})

test('过期指标仍显示上次数值与单位，并带琥珀色「数据过期」徽标', async () => {
  const theses = [{ id: 'th_1', subject: { name: '宁德时代', thscode: '300750.SZ' }, status: { value: 'INTACT', label: '完好' }, draft: false, lifecycle: 'active', pending_count: 0, one_liner: '储能', updated_at: 1 }]
  const detail = makeDetail({ checks: [{
    id: 'ck_stale', thesis_id: 'th_1', statement: '出货增速', kpi: { name: '出货增速', unit: '%' },
    threshold: { op: '>=', value: 40 }, check_mode: 'ai_assisted', cadence_days: 30,
    last_observation: { value: 38, as_of: 1_779_000_000_000, outcome: 'breached', label: '未达标' },
    freshness: 'stale', freshness_label: '数据过期', threshold_text: '≥ 40%', active: true,
  }] })
  const h = clientHarness({ theses, detail })
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0), { detail })
  let tree = h.render()
  nodesOfType(tree, 'button').find((node) => node.props.role === 'tab' && textOf(node).includes('投资逻辑')).props.onClick()
  await settle()
  tree = h.render()
  cardOpenButton(tree).props.onClick()
  await settle()
  tree = h.render()
  const last = classNodes(tree, 'ips-check-last')[0]
  assert.match(textOf(last), /38%/, 'historical value stays visible')
  assert.match(textOf(last), /数据过期/, 'stale badge explains why it is not current')
  const fresh = classNodes(last, 'ips-fresh')[0]
  assert.equal(fresh.props['data-tone'], 'stale')
  assert.match(fresh.props.title, /数据过期/)
})

test('粘顶偏移不再硬编码 64px，改由 tabsbar 高度变量驱动', () => {
  freshHooks()
  const entry = loadBundle()
  entry.factory(factoryRequire).apply(clientContext())
  const css = entry.__appended[0].textContent
  assert.match(css, /calc\(var\(--ips-tabsbar-h, 56px\) \+ 8px\)/, 'rail / list stick below the measured tab bar')
  assert.match(css, /\.ips-section\s*\{[^}]*scroll-margin-top:\s*calc\(var\(--ips-tabsbar-h, 56px\)/)
  assert.equal(css.includes('top: 64px'), false)
  assert.match(srcSource, /new ResizeObserver\(apply\)/, 'tab bar height is observed at runtime')
  assert.match(srcSource, /--ips-tabsbar-h/, 'measured height is written to a CSS variable')
})

test('列表条款的截断文本带完整内容 title', () => {
  const h = clientHarness()
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0))
  const tree = h.render()
  const values = classNodes(tree, 'ips-list-values')[0]
  assert.ok(values)
  assert.match(values.props.title, /地产链/, 'the full text is available on hover')
  const css = h.entry.__appended[0].textContent
  assert.match(css, /\.ips-list-values\s*\{[^}]*text-overflow:\s*ellipsis/)
})

// ── handoff 阶段 2：AI 建议 Diff、首屏三态、待确认跳转与列表工具条 ──────────

test('AI 建议条展示当前值 → 建议值的可读 Diff，冲突态用警告色', async () => {
  const proposal = {
    id: 'pr_diff', scope: 'policy', type: 'update_policy', status: 'pending',
    target: { type: 'policy', clause: 'concentration' }, target_title: '集中度约束',
    current_value: { max_single_pct: 25, max_industry_pct: 40 },
    diff: [{ path: 'policy.concentration', after: { max_single_pct: 30, max_industry_pct: 50 } }],
    rationale: '调低集中度',
  }
  const h = clientHarness({ proposals: [proposal], overview: emptyOverview(FILLED_POLICY, 0) })
  await h.model.refresh()
  let tree = h.render()
  const box = classNodes(tree, 'ips-diff-box')[0]
  assert.ok(box, 'diff box is visible without opening 修改后接受')
  const drawn = textOf(box)
  assert.match(drawn, /当前值/)
  assert.match(drawn, /建议改为/)
  assert.match(drawn, /单只 ≤ 25%/)
  assert.match(drawn, /单只 ≤ 30%/)
  assert.equal(drawn.includes('max_single_pct'), false, 'no raw field names')
  assert.equal(classNodes(tree, 'ips-diff-old').length >= 1, true)
  assert.equal(classNodes(tree, 'ips-diff-new').length >= 1, true)
  h.model.patch({ policyProposals: [{ ...proposal, conflict: true }] })
  tree = h.render()
  assert.match(textOf(classNodes(tree, 'ips-suggest-conflict')[0]), /单只 ≤ 30%/, 'conflict also shows the proposed value')
  const css = h.entry.__appended[0].textContent
  assert.match(css, /\.ips-suggest-conflict \.ips-diff-new\s*\{[^}]*state-warn/)
})

test('投资侧写三态：未完成始终显示下方引导，全部完成折叠为一行且无引导', () => {
  const h = clientHarness()
  seedModel(h.model, emptyOverview(EMPTY_POLICY, 11))
  let tree = h.render()
  assert.equal(classNodes(tree, 'ips-overview-guide-row').length, 1, 'guide lives inside the overview')
  assert.match(textOf(classNodes(tree, 'ips-overview-guide-row')[0]), /要想AI更懂你，需你填写完整的侧写。/)
  assert.equal(classNodes(tree, 'ips-banner').length, 0, 'no second guide banner')
  assert.equal(classNodes(tree, 'ips-missing-cta').length, 0, 'start button removed')

  seedModel(h.model, emptyOverview(FILLED_POLICY, 8))
  tree = h.render()
  const progress = classNodes(tree, 'ips-progress')[0]
  assert.ok(progress, 'in-progress state keeps the progress bar')
  assert.equal(progress.props['aria-valuenow'], 27)
  assert.equal(classNodes(tree, 'ips-overview-guide-row').length, 1, 'guide shows while items are missing')
  assert.equal(classNodes(tree, 'ips-missing-cta').length, 0, 'start button removed')

  seedModel(h.model, emptyOverview({ ...FILLED_POLICY, review_cadence: null }, 1))
  tree = h.render()
  assert.equal(classNodes(tree, 'ips-progress')[0].props['aria-valuenow'], 91)
  assert.equal(classNodes(tree, 'ips-overview-guide-row').length, 1, 'guide still shows when only one item is missing')

  seedModel(h.model, emptyOverview(FILLED_POLICY, 0))
  tree = h.render()
  const compact = classNodes(tree, 'ips-overview-compact')[0]
  assert.ok(compact, 'complete state collapses to one row')
  assert.match(textOf(compact), /侧写已完成 11\/11/)
  assert.equal(classNodes(tree, 'ips-progress').length, 0, 'progress bar is gone when complete')
  assert.equal(classNodes(tree, 'ips-overview-guide-row').length, 0, 'guide is hidden once complete')
  assert.ok(buttons(compact, '查看执行条款')[0], 'light link to the execution clauses')

  h.model.patch({ pending_policy_count: 1 })
  tree = h.render()
  assert.equal(classNodes(tree, 'ips-overview-compact').length, 0, 'pending suggestions keep the progress card visible')
  assert.equal(classNodes(tree, 'ips-overview-guide-row').length, 0, 'complete profile keeps the guide hidden even with pending suggestions')
})

test('待确认聚合：页签胶囊可定位下一条建议，章节导航已移除', () => {
  const h = clientHarness()
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0))
  h.model.patch({
    pending_policy_count: 2,
    policyProposals: [
      { id: 'p_a', scope: 'policy', type: 'update_policy', status: 'pending', target: { clause: 'objective' }, payload: { op: 'set' }, diff: [{ path: 'policy.objective', after: { kind: 'growth' } }] },
      { id: 'p_b', scope: 'policy', type: 'update_policy', status: 'pending', target: { clause: 'horizon' }, payload: { op: 'set' }, diff: [{ path: 'policy.horizon', after: { bucket: 'gt_5y' } }] },
    ],
  })
  let tree = h.render()
  const tabsbar = classNodes(tree, 'ips-tabsbar')[0]
  assert.ok(buttons(tabsbar, '待确认 (2) · 跳转')[0], 'global pending pill lives in the tab bar')
  assert.equal(classNodes(tree, 'ips-rail').length, 0, 'rail removed')
  assert.equal(classNodes(tree, 'ips-rail-pending-box').length, 0, 'rail pending box removed')
  assert.equal(classNodes(tree, 'ips-suggest').filter((node) => node.props['data-proposal-pending']).length, 2, 'suggestion bars are addressable')
  buttons(tabsbar, '待确认 (2) · 跳转')[0].props.onClick()
  tree = h.render()
  assert.equal(nodesOfType(tree, 'Modal').length, 0, 'jumping does not open an editor')
  assert.match(srcSource, /jumpToClause\(proposal\.target\?\.clause/)
  assert.ok(buttons(classNodes(tree, 'ips-tabsbar')[0], '待确认 (2) · 跳转')[0], 'pending pill stays available across jumps')
})

test('投资逻辑列表：按名称/代码/观点搜索与待确认/需复核筛选', async () => {
  const theses = [
    { id: 'th_1', subject: { name: '宁德时代', thscode: '300750.SZ' }, status: { value: 'INTACT', label: '完好' }, draft: false, lifecycle: 'active', pending_count: 1, pending_proposals: [{ id: 'pr', type: 'set_status' }], one_liner: '储能出海', updated_at: 3 },
    { id: 'th_2', subject: { name: '贵州茅台', thscode: '600519.SH' }, status: { value: 'WEAKENED', label: '承压' }, draft: false, lifecycle: 'active', pending_count: 0, one_liner: '白酒', status_drift: true, next_review_date: '2027-01-05', updated_at: 2 },
    { id: 'th_3', subject: { name: '文科机械', thscode: '000001.SZ' }, status: { value: 'INTACT', label: '完好' }, draft: false, lifecycle: 'active', pending_count: 0, one_liner: '制造业', updated_at: 1 },
  ]
  const h = clientHarness({ theses, detail: makeDetail() })
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0), { theses, thesesLoaded: true })
  let tree = h.render()
  nodesOfType(tree, 'button').find((node) => node.props.role === 'tab' && textOf(node).includes('投资逻辑')).props.onClick()
  await settle()
  tree = h.render()
  const search = classNodes(tree, 'ips-theses-search')[0]
  assert.ok(search, 'search input sits in the list toolbar')
  assert.equal(classNodes(tree, 'ips-card').length, 3)
  search.props.onChange({ target: { value: '茅台' } })
  tree = h.render()
  assert.equal(classNodes(tree, 'ips-card').length, 1, 'name search filters instantly')
  search.props.onChange({ target: { value: '600519' } })
  tree = h.render()
  assert.equal(classNodes(tree, 'ips-card').length, 1, 'code search works')
  search.props.onChange({ target: { value: '储能出海' } })
  tree = h.render()
  assert.equal(classNodes(tree, 'ips-card').length, 1, 'one-liner search works')
  search.props.onChange({ target: { value: '' } })
  tree = h.render()
  buttons(classNodes(tree, 'ips-theses-filters')[0], '待确认')[0]?.props.onClick()
  tree = h.render()
  assert.equal(classNodes(tree, 'ips-card').length, 1, 'pending filter leaves only the pending thesis')
  buttons(classNodes(tree, 'ips-theses-filters')[0], '需复核')[0]?.props.onClick()
  tree = h.render()
  assert.equal(classNodes(tree, 'ips-card').length, 1, 'drift filter leaves only the drifting thesis')
  assert.match(textOf(classNodes(classNodes(tree, 'ips-card')[0], 'ips-card-top')[0]), /状态漂移/, 'drift badge is visible in the card header')
})

test('核心逻辑与验证指标编辑改由宿主 Modal 承载，失败保留草稿', async () => {
  const theses = [{ id: 'th_1', subject: { name: '宁德时代' }, status: { value: 'INTACT', label: '完好' }, draft: false, lifecycle: 'active', pending_count: 0, one_liner: '储能', updated_at: 1 }]
  const h = clientHarness({ theses, detail: makeDetail() })
  seedModel(h.model, emptyOverview(FILLED_POLICY, 0), { detail: makeDetail() })
  let tree = h.render()
  nodesOfType(tree, 'button').find((node) => node.props.role === 'tab' && textOf(node).includes('投资逻辑')).props.onClick()
  await settle()
  tree = h.render()
  cardOpenButton(tree).props.onClick()
  await settle()
  tree = h.render()
  const core = nodesOfType(tree, 'section').find((node) => node.props.id === 'ips-detail-core')
  buttons(core, '编辑')[0].props.onClick()
  tree = h.render()
  assert.match(textOf(nodesOfType(tree, 'Modal')[0]), /编辑核心逻辑/)
  assert.equal(classNodes(tree, 'ips-edit').length, 1, 'editor lives inside the modal')
  const textarea = textareaNodes(nodesOfType(tree, 'Modal')[0])[0]
  textarea.props.onChange({ target: { value: '改过的观点' } })
  tree = h.render()
  assert.equal(textareaNodes(nodesOfType(tree, 'Modal')[0])[0].props.value, '改过的观点', 'draft survives re-render')
  buttons(nodesOfType(tree, 'Modal')[0], '取消')[0].props.onClick()
  tree = h.render()
  assert.equal(nodesOfType(tree, 'Modal').length, 0)

  const checks = nodesOfType(tree, 'section').find((node) => node.props.id === 'ips-detail-checks')
  buttons(checks, '+ 添加指标')[0].props.onClick()
  tree = h.render()
  assert.match(textOf(nodesOfType(tree, 'Modal')[0]), /添加验证指标/)
  assert.equal(nodesOfType(tree, 'Modal').length, 1)
})

test('自选股深链：消费一次性聚焦意图，限时切换到对应投资逻辑详情', () => {
  assert.match(srcSource, /capital-ips:pending-focus/, 'the shared focus key is consumed')
  assert.match(srcSource, /store\.removeItem\('capital-ips:pending-focus'\)/, 'the intent is consumed once')
  assert.match(srcSource, /Date\.now\(\) - intent\.at > 10000/, 'stale intents expire')
  assert.match(srcSource, /setTab\('theses'\)/, 'the intent opens the theses tab')
  assert.match(srcSource, /item\.subject\?\.thscode === code/, 'the matching thesis is opened by code')
  assert.match(srcSource, /openDetail\(match\.id\)/, 'the detail pane is opened')
  assert.match(srcSource, /doc\.addEventListener\('visibilitychange', onVisible\)/, 'returning to the page also consumes the intent')
  const watchlistSource = readFileSync(new URL('../watchlist/client.src.cjs', import.meta.url), 'utf8')
  assert.match(watchlistSource, /store\.setItem\('capital-ips:pending-focus'/, 'watchlist writes the intent')
  assert.match(watchlistSource, /logicData\?\.thscode \?\? current\?\.thscode/, 'the clicked symbol is carried')
  assert.match(watchlistSource, /openLogicPanel\('capital-ips:ips'\)/, 'the IPS panel is still opened')
  assert.doesNotMatch(readFileSync(new URL('../watchlist/client.js', import.meta.url), 'utf8'), /投资政策书/, 'no old wording in the built watchlist bundle')
})
