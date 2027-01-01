#!/usr/bin/env node
/**
 * Probes the installed dsh against docs/reference/dsh-surface-ledger.md, turning upstream drift into
 * a named failure instead of a silent runtime break. DSH_PACKAGE_DIR overrides the install location.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { locateDshPackage } from './lib/run-tool.mjs'

const PASS = 'pass'
const FAIL = 'fail'
const NA = 'n/a'

/** Repo root: L25 reads our own plugin metadata through the host's meta reader. */
const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))

// One dsh locator only (scripts/lib/run-tool.mjs); two finders drift.

const DSH_DIR = locateDshPackage()
if (!DSH_DIR) {
  console.error('check-dsh-compat: 找不到已安装的 dsh。把它的包目录写进 DSH_PACKAGE_DIR 后重试，例如：')
  console.error('  DSH_PACKAGE_DIR=$(dirname $(dirname $(readlink -f $(which dsh)))) npm run check:dsh')
  process.exit(2)
}

const PKG = (name) => join(DSH_DIR, 'node_modules', '@deepseek-ai', name)
/** Reads text, undefined when absent, so probes can name the missing path. */
function readIfPresent(path) {
  try {
    if (!statSync(path).isFile()) return undefined
    return readFileSync(path, 'utf8')
  } catch {
    return undefined
  }
}

/**
 * Since 0.2.1 the ui-primitives / ui-slots packages are bundled into dsh-web-frontend/dist, so probes
 * measuring their .d.ts / CSS would stay red; mark them n/a only when the frontend confirms it.
 */
const BUNDLED_UI_REASON = (() => {
  try {
    const frontendManifest = JSON.parse(readFileSync(join(PKG('dsh-web-frontend'), 'package.json'), 'utf8'))
    const devDependencies = frontendManifest.devDependencies ?? {}
    const packages = ['@deepseek-ai/dsh-client-ui-primitives', '@deepseek-ai/dsh-client-ui-slots']
    if (!packages.every((name) => typeof devDependencies[name] === 'string')) return undefined
    if (!packages.every((name) => !existsSync(join(DSH_DIR, 'node_modules', name)))) return undefined
    if (!existsSync(join(PKG('dsh-web-frontend'), 'dist', 'assets'))) return undefined
    return `0.2.1 起 ${packages.join(' / ')} 编进 dsh-web-frontend/dist（devDependencies ${packages.map((name) => devDependencies[name]).join(' / ')}），不再有各自可读的 .d.ts / CSS / index.js；本探针在 0.2.1 标 n/a，升级到重新拆包的版本会恢复实测`
  } catch {
    return undefined
  }
})()
const BUNDLED_UI_PROBES = new Set(['L15', 'L19', 'L23', 'L26', 'L27', 'L28'])

/** One probe per surface, returning { id, title, status, detail }. */
const probes = [
  {
    id: 'L1',
    title: 'dsh.client 声明字段（platform / inject / external / immediately）',
    why: '我们给图表 UI 包声明浏览器半边就靠这四个字段；改名会让 bundle 静默不进 __DSH_BOOT__。',
    run() {
      const file = join(PKG('dsh-package-manifest'), 'lib/types/types.d.ts')
      const text = readIfPresent(file)
      if (text === undefined) return { status: FAIL, detail: `读不到 ${file}` }
      const fields = ['platform', 'inject', 'external', 'immediately']
      const missing = fields.filter((field) => !new RegExp(`\\b${field}\\??:`).test(text))
      return missing.length === 0
        ? { status: PASS, detail: `dsh-package-manifest 仍声明 ${fields.join(' / ')}` }
        : { status: FAIL, detail: `dsh-package-manifest 不再声明字段：${missing.join(' / ')}（文件 ${file}）` }
    },
  },
  {
    id: 'L2',
    title: '声明 dsh.client 的包（主包与随包携带的嵌套包），exports["./client"] 必须真实存在且在 files 里',
    why: 'bundle 缺失会让 ClientPackageCompositionError 在注册表构造时抛出——整个 web profile 起不来，不是图表坏掉。',
    run() {
      const manifests = ['package.json', 'chart-ui/package.json', 'config/package.json', 'watchlist/package.json']
      const declared = []
      for (const relativeManifest of manifests) {
        const manifestPath = join(process.cwd(), relativeManifest)
        if (!existsSync(manifestPath)) continue
        const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
        if (manifest.dsh?.client === undefined) continue
        declared.push(relativeManifest)
        const owner = dirname(relativeManifest)
        const relative = manifest.exports?.['./client']
        const resolved = typeof relative === 'string' ? relative : relative?.default
        if (typeof resolved !== 'string') return { status: FAIL, detail: `${relativeManifest}: 声明了 dsh.client 却没有 exports["./client"]` }
        if (!existsSync(join(process.cwd(), owner, resolved))) {
          return { status: FAIL, detail: `${relativeManifest}: exports["./client"] 指向的文件不存在：${resolved}` }
        }
        // Nested packages ship via the root package's files list, so accept either owner.
        const rootManifest = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8'))
        const packedPath = join(owner, resolved).replace(/^\.\//, '').replaceAll('\\', '/')
        const shipped = (manifest.files ?? []).some((entry) => resolved === entry || resolved.startsWith(`${entry}/`))
          || (rootManifest.files ?? []).some((entry) => packedPath === entry || packedPath.startsWith(`${entry}/`))
        if (!shipped) return { status: FAIL, detail: `${packedPath} 存在但不在 files 列表里，发布后客户端 bundle 会丢失` }
      }
      return declared.length === 0
        ? { status: NA, detail: '本仓当前没有声明 dsh.client 的包' }
        : { status: PASS, detail: `${declared.join(' / ')} 的客户端 bundle 都存在且会随包发布` }
    },
  },
  {
    id: 'L3',
    title: '客户端 Slot 注册协议 slots.inject(name, cb) + slots.register({name,key}, Component)',
    why: '图表 view 挂在会话作用域的 keyed slot 上，注册协议变了图就不渲染。',
    run() {
      const file = join(PKG('dsh-client-ui-tool'), 'lib/client.js')
      const text = readIfPresent(file)
      if (text === undefined) return { status: FAIL, detail: `读不到 ${file}` }
      const hasInject = /slots\.inject\(/.test(text)
      const hasRegister = /slots\.register\(\{/.test(text)
      if (hasInject && hasRegister) return { status: PASS, detail: 'shipped bundle 仍用 slots.inject + slots.register({...}, Component)' }
      return { status: FAIL, detail: `协议形状变了（slots.inject=${hasInject}, slots.register({...})=${hasRegister}），文件 ${file}` }
    },
  },
  {
    id: 'L4',
    title: 'Slot key tool.call.toolview 与 ToolCallOwnerProps 字段',
    why: '这是我们唯一的对话流内嵌座位；key 或 props 改名，图卡片会静默回退成通用工具行。',
    run() {
      const file = join(PKG('dsh-client-ui-tool'), 'lib/client.js')
      const text = readIfPresent(file)
      if (text === undefined) return { status: FAIL, detail: `读不到 ${file}` }
      if (!text.includes('tool.call.toolview')) return { status: FAIL, detail: `shipped bundle 里已搜不到 slot key "tool.call.toolview"（文件 ${file}）` }
      const props = ['callId', 'toolName', 'openFile', 'cwd']
      const missing = props.filter((prop) => !new RegExp(`\\b${prop}\\b`).test(text))
      return missing.length === 0
        ? { status: PASS, detail: `tool.call.toolview 仍在，owner props ${props.join(' / ')} 均可解析` }
        : { status: FAIL, detail: `owner props 改名或消失：${missing.join(' / ')}` }
    },
  },
  {
    id: 'L10',
    title: 'Slot conversation.chat.turnTail + TurnTailOwnerProps',
    why: '该槽本是为「最终图表落在收尾正文之后」而接的官方 turn-tail 扩展面。',
    run() {
      // Retired with the turn-tail channel (AGENTS.md §7): we consume no part of it, so its shape
      // drift must not turn check:dsh red. test/chart-client.test.mjs keeps the client scope honest.
      return { status: NA, detail: '本包已摘除 turn-tail 通道（AGENTS.md §7），该面不再消费；探针退休' }
    },
  },
  {
    id: 'L11',
    title: '会话日志 first-party 事件（Session.append）+ ctx.sessions.get + sessionProjections.getProjections / agents.turnBoundaryOf',
    why: '图表以官方 `deliverables/presented` 登记为本轮交付（2026-09-18 起不再自造事件类型）；0.3 拆分了 session / session-store 包并废弃 `stateOf`，append 变成 surface-only、`deliverables/presented` 掉出已知词汇表、deriveEventMessage 透传未知类型、或新读取面改名，都会静默失效。交付卡重放**整轮**（含收尾回复之后的交付），不再按 seq 截断。',
    run() {
      const sessionLibFile = join(PKG('dsh-session'), 'lib/index.js')
      const sessionLib = readIfPresent(sessionLibFile)
      if (sessionLib === undefined) return { status: FAIL, detail: `读不到 ${sessionLibFile}` }
      const sessionStoreFile = join(PKG('dsh-session-store'), 'lib/index.js')
      const sessionStore = readIfPresent(sessionStoreFile)
      if (sessionStore === undefined) return { status: FAIL, detail: `读不到 ${sessionStoreFile}` }
      const sessionStoreTypesFile = join(PKG('dsh-session-store'), 'lib/types/index.d.ts')
      const sessionStoreTypes = readIfPresent(sessionStoreTypesFile)
      if (sessionStoreTypes === undefined) return { status: FAIL, detail: `读不到 ${sessionStoreTypesFile}` }
      const projectionFile = join(PKG('dsh-session-projection'), 'lib/index.js')
      const projection = readIfPresent(projectionFile)
      if (projection === undefined) return { status: FAIL, detail: `读不到 ${projectionFile}` }
      const agentTypesFile = join(PKG('dsh-agent'), 'lib/types/index.d.ts')
      const agentTypes = readIfPresent(agentTypesFile)
      if (agentTypes === undefined) return { status: FAIL, detail: `读不到 ${agentTypesFile}` }
      const deliverablesFile = join(PKG('dsh-client-ui-deliverables'), 'src/client/turn-deliverables.ts')
      const deliverables = readIfPresent(deliverablesFile)
      if (deliverables === undefined) return { status: FAIL, detail: `读不到 ${deliverablesFile}` }

      const checks = [
        ['Session.append(type, data)', /append\(type, data/, sessionStore, sessionStoreFile],
        ['ctx.sessions 服务由 dsh-session-store 提供', /super\(ctx, "sessions"\)/, sessionStore, sessionStoreFile],
        ['sessions.get(id)', /get\(id: SessionId\)/, sessionStoreTypes, sessionStoreTypesFile],
        ['非 surface 事件不进消息历史（deriveEventMessage default: return null）', /default: return null/, sessionLib, sessionLibFile],
        ['sessionProjections.getProjections(session, keys)', /getProjections\(/, projection, projectionFile],
        ['agents.turnBoundaryOf(session)（turnBoundary 新读取面）', /turnBoundaryOf\(session: Session\)/, agentTypes, agentTypesFile],
        // Key invariant: the delivery event must stay in the closed vocabulary, or written logs are
        // rejected at cold load and the whole session becomes unopenable.
        ['deliverables/presented 属于 KNOWN_SESSION_EVENT_TYPES', /"deliverables\/presented"/, sessionLib, sessionLibFile],
        // Drops the `file.seq < owner.seq` filter: the card covers the whole turn, including
        // deliveries written after the closing reply. Our pre-message write still lands in the turn.
        ['交付卡片重放整轮：presentedForClosing 不再按 seq 截断',
          /for\s*\(const file of owner\.turn\.data\.get\([^)]*deliverables[^)]*\)\?\.presented\s*\?\?\s*\[\]\)\s*files\.set\(file\.path,\s*file\)/, deliverables, deliverablesFile],
      ]
      const missing = checks.filter(([, pattern, text]) => !pattern.test(text)).map(([label, , , file]) => `${label}（${file}）`)
      return missing.length === 0
        ? { status: PASS, detail: 'append / sessions.get / getProjections / turnBoundaryOf 都还在，deliverables/presented 仍在闭集词汇表内，交付卡片重放整轮' }
        : { status: FAIL, detail: `图表交付通道的接口变了：${missing.join(' / ')}（见账本 L11）` }
    },
  },
  {
    id: 'L12',
    title: 'agent/created（Scoped<Agent>）+ agent.ctx + tools.restrict 的 scoped 语义（根侧 deny / 角色侧宿主白名单 + 兄弟 deny）',
    why: '根 Agent 的出图入口、以及每颗角色残留的那一格（D0 之后工具面由 preset 挂的行组合表达，'
      + '运行期只剩 `tool-subagent-control` 焊进来的 `interrupt_agent` 要靠 restrict 减掉），都只能靠"在它自己的'
      + ' agent scope 上 restrict"来实现；事件消失、agent.ctx 不可用、restrict 变成 context-global，'
      + '或"restriction 只过滤继承层"这条语义反转，都会让主 Agent 重新拿到出图工具、或让那一次 deny 静默不生效'
      + '（角色看得见本该减掉的名字）。角色侧还依赖 `tools.names(scope).restrictable` + `restrict({ allow })` 收口宿主全局工具，'
      + '手开角色会话则依赖 `agent-preset/selected` 在选完 preset 后补装。'
      + '同一颗探针还断言委派行**不再**接受 `persona` / `toolFilter`——"按名字划工具面"在装配层没有格子，'
      + '这正是 D0 把工具面搬到行组合、只保留这一格残留的理由。',
    run() {
      const agentTypes = join(PKG('dsh-agent'), 'lib/types/runtime-types.d.ts')
      const types = readIfPresent(agentTypes)
      if (types === undefined) return { status: FAIL, detail: `读不到 ${agentTypes}` }
      const agentFile = join(PKG('dsh-agent'), 'lib/index.js')
      const agentRegistry = readIfPresent(agentFile)
      if (agentRegistry === undefined) return { status: FAIL, detail: `读不到 ${agentFile}` }
      const toolsFile = join(PKG('dsh-tools'), 'lib/index.js')
      const tools = readIfPresent(toolsFile)
      if (tools === undefined) return { status: FAIL, detail: `读不到 ${toolsFile}` }
      const toolsSourceFile = join(PKG('dsh-tools'), 'src/index.ts')
      const toolsSource = readIfPresent(toolsSourceFile)
      if (toolsSource === undefined) return { status: FAIL, detail: `读不到 ${toolsSourceFile}` }
      const toolsTypesFile = join(PKG('dsh-tools'), 'lib/types/index.d.ts')
      const toolsTypes = readIfPresent(toolsTypesFile)
      if (toolsTypes === undefined) return { status: FAIL, detail: `读不到 ${toolsTypesFile}` }
      const presetRegistryFile = join(PKG('dsh-agent-preset-registry'), 'lib/index.js')
      const presetRegistry = readIfPresent(presetRegistryFile)
      if (presetRegistry === undefined) return { status: FAIL, detail: `读不到 ${presetRegistryFile}` }
      const subagentFile = join(PKG('dsh-tool-subagent'), 'lib/index.js')
      const subagent = readIfPresent(subagentFile)
      if (subagent === undefined) return { status: FAIL, detail: `读不到 ${subagentFile}` }

      const checks = [
        ["'agent/created'(this: Scoped<Agent>, payload: { agent })", /'agent\/created'\(this: Scoped<Agent>/, types, agentTypes],
        ['payload 带 agent（监听器据此拿 agent.ctx）', /'agent\/created'\(this: Scoped<Agent>, payload: \{[\s\S]{0,120}agent: Agent/, types, agentTypes],
        ['Agent 类型仍暴露自己的 ctx（scoped restrict 的唯一入口）', /readonly ctx: Context;/, types, agentTypes],
        ['agent registry 仍在 serial 派发里带 created agent', /this\.ctx\.serial\(entry\.carrier, "agent\/created", \{\s*agent: entry\.agent/, agentRegistry, agentFile],
        ['tools.restrict() 要求 scoped context（agent.ctx）', /tools\.restrict\(\) requires a scoped context/, tools, toolsFile],
        ['restrict 走 layer.restrictions.append（作用域层过滤）', /layer\.restrictions\.append\(compiled\)/, tools, toolsFile],
        ['restriction 只过滤继承工具，本层自注册豁免（逐名 deny 不误伤本行注册工具的前提）',
          /Restrictions across the[\s\S]{0,240}?intersect over inherited tools;[\s\S]{0,120}?remain exempt/, toolsSource, toolsSourceFile],
        ['restrict 仍接受 allow 过滤（宿主全局白名单）', /const allow = filter\.allow;/, tools, toolsFile],
        ['0.3 以 names(scope).restrictable 作为 allow 可点名集合（宿主白名单交集来源）', /this\.names\(scope\)\.restrictable/, tools, toolsFile],
        ['names(scope) 返回 { restrictable, known }（d.ts 私有，探针盯 JS）', /names\(scope\)\s*\{[\s\S]{0,900}?restrictable,\s*known/s, tools, toolsFile],
        ['names(scope) 仍在 d.ts 标注（私有 runtime 面）', /private names;/, toolsTypes, toolsTypesFile],
        ['agent-preset/selected 在选完 preset 后发出（手开角色补装白名单）', /ctx\.emit\("agent-preset\/selected", session\.id, event\.data\.agentPreset\)/, presetRegistry, presetRegistryFile],
        ['委派行拒绝 persona / toolFilter（名字级收敛只剩 agent scope 这一格）', /const field of \["persona", "toolFilter"\][\s\S]{0,200}is no longer supported/, subagent, subagentFile],
      ]
      const missing = checks.filter(([, pattern, text]) => !pattern.test(text)).map(([label, , , file]) => `${label}（${file}）`)
      return missing.length === 0
        ? { status: PASS, detail: 'agent/created + agent.ctx + scoped restrict + names(scope).restrictable 仍可用（根 deny、角色宿主白名单与兄弟 deny 共用这一格）' }
        : { status: FAIL, detail: `工具面收敛机制的接口变了：${missing.join(' / ')}（见账本 L12）` }
    },
  },
  {
    id: 'L5',
    title: 'react / react/jsx-runtime 仍是 shell 静态种子',
    why: '客户端 bundle 以 require("react") 取壳实例；种子词消失会让 bundle 在浏览器里 require 失败。',
    run() {
      const file = join(PKG('dsh-client-ui-tool'), 'lib/client.js')
      const text = readIfPresent(file)
      if (text === undefined) return { status: FAIL, detail: `读不到 ${file}` }
      const missing = ['react', 'react/jsx-runtime'].filter((spec) => !text.includes(`require("${spec}")`))
      return missing.length === 0
        ? { status: PASS, detail: 'react 与 react/jsx-runtime 仍是可 require 的种子词' }
        : { status: FAIL, detail: `shipped bundle 不再 require：${missing.join(' / ')}` }
    },
  },
  {
    id: 'L6',
    title: 'host 侧 webServer.register({ kind, path, handler, auth })（0.3 起与 resource 路由同为带认证策略的 WebRoute 联合）',
    why: '图表序列走我们自己的 HTTP 路由（数据不进模型上下文）；签名或认证策略变了取数通道就断或裸奔。',
    run() {
      const file = join(PKG('dsh-host-webserver'), 'lib/types/index.d.ts')
      const text = readIfPresent(file)
      if (text === undefined) return { status: FAIL, detail: `读不到 ${file}` }
      const checks = [
        ['register(route: WebRoute | WebResourceRoute)', /register\(\s*route:\s*WebRoute\s*\|\s*WebResourceRoute\s*\)\s*:\s*\(\)\s*=>\s*void/],
        ["kind: WebRouteKind（handler 路由）", /interface WebRoute \{[\s\S]{0,220}?kind:\s*WebRouteKind/],
        ['WebRouteKind = exact | prefix', /WebRouteKind\s*=\s*'exact'\s*\|\s*'prefix'/],
        ['handler 可带可选 peer，仍持有完整响应生命周期', /handler:\s*\(req:\s*IncomingMessage,\s*res:\s*ServerResponse(?:,\s*peer\?:\s*PeerScope)?\)\s*=>\s*void\s*\|\s*Promise<void>/],
        ['WebRoute 带 auth?: WebAuthenticationRule（0.3 认证策略）', /auth\?:\s*WebAuthenticationRule;/],
        ['WebAuthPolicy 含 anonymous | required | deny', /WebAuthPolicy\s*=\s*'anonymous'\s*\|\s*'required'\s*\|\s*'deny'/],
      ]
      const missing = checks.filter(([, pattern]) => !pattern.test(text)).map(([label]) => label)
      return missing.length === 0
        ? { status: PASS, detail: 'register(WebRoute | WebResourceRoute) 的 handler 分支仍带 exact|prefix、完整响应所有权与 auth 策略' }
        : { status: FAIL, detail: `签名或类型变了：${missing.join(' / ')}` }
    },
  },
  {
    id: 'L7',
    title: '主题仍是 CSS 变量（--dsw-alias-*），无需 theme API',
    why: '我们主动把主题依赖降成纯 CSS 变量；若变量前缀改名，图表会与壳的明暗主题脱节。',
    run() {
      const file = join(PKG('dsh-client-ui-tool'), 'lib/client.js')
      const text = readIfPresent(file)
      if (text === undefined) return { status: FAIL, detail: `读不到 ${file}` }
      return text.includes('--dsw-')
        ? { status: PASS, detail: 'shipped CSS 仍以 --dsw-* 变量取主题' }
        : { status: FAIL, detail: 'shipped bundle 里已搜不到 --dsw-* 变量前缀' }
    },
  },
  {
    id: 'L8',
    title: '本仓「工具 parameters 根必须是 object」不变量',
    why: '2026-09-14 事故：根级 oneOf 让每个 Capital 会话在第 1 轮第 1 步整体 400。',
    run() {
      return { status: NA, detail: '由 test/apply-integration.test.mjs 覆盖（npm test）；此处不重复断言' }
    },
  },
  {
    id: 'L9',
    title: 'Loader 行名三条规则：name 不插值 / 只认精确包名或 path-like / 相对基址是 patch 所在目录',
    why: 'capital-charts 行依赖这三条同时成立：用 !!js 会让 profile 起不来，用 subpath 会让客户端半边静默消失，相对基址变了会让行解析不到。',
    run() {
      const modulesFile = join(PKG('dsh-client-modules'), 'lib/index.js')
      const modules = readIfPresent(modulesFile)
      if (modules === undefined) return { status: FAIL, detail: `读不到 ${modulesFile}` }
      const includeFile = join(PKG('cordis-plugin-include'), 'lib/index.js')
      const include = readIfPresent(includeFile)
      if (include === undefined) return { status: FAIL, detail: `读不到 ${includeFile}` }

      const checks = [
        { label: 'locatePkgJson', pattern: /locatePkgJson/, text: modules, file: modulesFile },
        { label: 'path-like 判定（startsWith("file:") / isAbsolute）', pattern: /startsWith\("file:"\)|isAbsolute\(loaderName\)/, text: modules, file: modulesFile },
        { label: '按最近 package.json 认定包名（nearestPackage）', pattern: /nearestPackage/, text: modules, file: modulesFile },
        { label: 'include 把相对基址设为 patch 文件所在目录', pattern: /ctx\.baseUrl\s*=\s*new URL\(/, text: include, file: includeFile },
      ]
      const missing = checks.filter((check) => !check.pattern.test(check.text)).map((check) => `${check.label}（${check.file}）`)
      return missing.length === 0
        ? { status: PASS, detail: '行名解析的三条规则都还在（name 字面量 + path-like + patch 目录基址）' }
        : { status: FAIL, detail: `行名解析规则变了：${missing.join(' / ')}（cordis.patch.yml 的 capital-charts 行依赖它；见账本 L9 的三条规则）` }
    },
  },
  {
    id: 'L14',
    title: "agent/turn-stopping（该轮即将关闭，轮仍打开）→ 决定交付行落在哪一轮",
    why: '图表在回合之间产生时要寄存，等 owner 那一轮**即将关闭**再写；若退回"下一次 turn/start 就写"，'
      + '交付行会落进空的过程轮（2026-09-20 实测 session 38bad3f9：落进 turn 5，总结答复在 turn 6）。'
      + '事件名消失，或派发点被挪到 turn/end 之后（此时轮已关闭、append 会挂到下一轮），本仓都不再有正确落点。',
    run() {
      const typesFile = join(PKG('dsh-agent'), 'lib/types/runtime-types.d.ts')
      const types = readIfPresent(typesFile)
      if (types === undefined) return { status: FAIL, detail: `读不到 ${typesFile}` }
      const loopFile = join(PKG('dsh-agent-loop'), 'lib/index.js')
      const loop = readIfPresent(loopFile)
      if (loop === undefined) return { status: FAIL, detail: `读不到 ${loopFile}` }

      const checks = [
        ["声明 'agent/turn-stopping'", /'agent\/turn-stopping'\(/, types, typesFile],
        ['payload 带 turn（交付行归属轮号）', /'agent\/turn-stopping'\(this: Scoped<Agent>, payload: \{[\s\S]{0,160}turn: number/, types, typesFile],
        ['@mode serial（轮仍打开时同步派发）', /@mode serial[\s\S]{0,600}'agent\/turn-stopping'\(/, types, typesFile],
        ['agent loop 真的派发它', /dispatch\.serial\("agent\/turn-stopping"/, loop, loopFile],
        // Order matters: must precede append("turn/end"), after which the turn is closed.
        ['派发在 turn/end 之前', /dispatch\.serial\("agent\/turn-stopping"[\s\S]{0,1200}session\.append\("turn\/end"/, loop, loopFile],
      ]
      const missing = checks.filter(([, pattern, text]) => !pattern.test(text)).map(([label, , , file]) => `${label}（${file}）`)
      return missing.length === 0
        ? { status: PASS, detail: 'agent/turn-stopping 仍在 turn/end 之前派发，交付行有正确落点' }
        : { status: FAIL, detail: `交付行的落点钩子变了：${missing.join(' / ')}（见账本 L14；不要把冲刷退回 turn/start，那会落进过程轮）` }
    },
  },
  {
    id: 'L13',
    title: 'host 侧认证围栏：WebServer 路由 auth（默认 required）经 webserver/authorize + connection.admit 统一执行',
    why: '/capital-charts、/capital-watchlist、/capital-skills、/capital-national-team、/capital-automation 与 /python-runtime 都是自注册的 webServer prefix 路由。0.3 删除了 connection.requestRejection，改由 WebServer 按路由 auth 策略统一鉴权（trusted Host/Origin + cookie/API credential）；'
      + '任一环节漂移都会让本机任意进程/页面凭路径读写用户资产（2026-09 review 复现过无认证 200）。',
    run() {
      const wsTypesFile = join(PKG('dsh-host-webserver'), 'lib/types/index.d.ts')
      const wsTypes = readIfPresent(wsTypesFile)
      if (wsTypes === undefined) return { status: FAIL, detail: `读不到 ${wsTypesFile}` }
      const wsLibFile = join(PKG('dsh-host-webserver'), 'lib/index.js')
      const wsLib = readIfPresent(wsLibFile)
      if (wsLib === undefined) return { status: FAIL, detail: `读不到 ${wsLibFile}` }
      const connTypesFile = join(PKG('dsh-client-connection'), 'lib/types/rpc.d.ts')
      const connTypes = readIfPresent(connTypesFile)
      if (connTypes === undefined) return { status: FAIL, detail: `读不到 ${connTypesFile}` }
      const connLibFile = join(PKG('dsh-client-connection'), 'lib/index.js')
      const connLib = readIfPresent(connLibFile)
      if (connLib === undefined) return { status: FAIL, detail: `读不到 ${connLibFile}` }
      const checks = [
        ['WebAuthPolicy = anonymous | required | deny', /WebAuthPolicy\s*=\s*'anonymous'\s*\|\s*'required'\s*\|\s*'deny'/, wsTypes, wsTypesFile],
        ['WebRoute.auth?: WebAuthenticationRule', /auth\?:\s*WebAuthenticationRule;/, wsTypes, wsTypesFile],
        ['WebAdmission 支持 allow(peer) / deny(401|403|503)', /WebAdmission[\s\S]{0,280}?kind:\s*'allow'[\s\S]{0,140}?kind:\s*'deny'[\s\S]{0,140}?status:\s*401\s*\|\s*403\s*\|\s*503/, wsTypes, wsTypesFile],
        ['WebServer 路由 auth 缺省 required', /auth \?\? "required"/, wsLib, wsLibFile],
        ['webserver/authorize 事件（WebAuthRequest, WebAuthPolicy）', /'webserver\/authorize'\(request:\s*WebAuthRequest,\s*policy:\s*WebAuthPolicy\):\s*WebAdmission \| undefined/, wsTypes, wsTypesFile],
        ['connection.admit(request): PeerAdmission', /admit\(\s*request:\s*ConnectionTrustRequest\s*\):\s*PeerAdmission/, connTypes, connTypesFile],
        ['dsh-client-connection 监听 webserver/authorize 做 Host/Origin + credential 校验', /ctx\.on\("webserver\/authorize",\s*\(request,\s*policy\)\s*=>\s*\{/, connLib, connLibFile],
      ]
      const missing = checks.filter(([, pattern, text]) => !pattern.test(text)).map(([label, , , file]) => `${label}（${file}）`)
      return missing.length === 0
        ? { status: PASS, detail: 'WebServer 路由 auth 缺省 required，经 webserver/authorize + connection.admit 统一执行认证' }
        : { status: FAIL, detail: `认证围栏接口变了：${missing.join(' / ')}（见账本 L13；本仓自注册路由依赖它，不能退回无认证端点）` }
    },
  },
  {
    id: 'L15',
    title: 'settings / credentials 扩展面：条目 Config 的 .volatile() 投影（ns = 条目 id）+ configForms.get/whileServed + plugins.bundle.config(keyed, key = 包名) + credentials remote',
    why: 'capital-config 是 host 平面 settings 卡片。0.1.7 起命名空间**不再注册**：可编辑面是 profile 条目 Config schema 里 '
      + '.volatile() 字段的投影（`volatileForm` 在一个 volatile 字段都没有时返回 undefined，该条目就**不进** describe 镜像），'
      + '且 `ns` 恒等于 `entry.options.id`；浏览器半边靠 `ctx.configForms.get(条目 id)` 读写、靠 Plugins 页的 keyed 槽 '
      + '`plugins.bundle.config`（key = **组合包包名**，页面按 `pkg.name` 渲染且只给 `view: page`）坐落、靠 '
      + '`remote.credentials.describe/set` 写密钥。条目 id 与包名任一处改名都不报错——卡片静默消失或密钥写不进去，'
      + '用户只会以为"设置里根本没有这个插件"。',
    run() {
      const hostTypesFile = join(PKG('dsh-settings'), 'lib/types/index.d.ts')
      const hostTypes = readIfPresent(hostTypesFile)
      if (hostTypes === undefined) return { status: FAIL, detail: `读不到 ${hostTypesFile}` }
      const hostImplFile = join(PKG('dsh-settings'), 'lib/index.js')
      const hostImpl = readIfPresent(hostImplFile)
      if (hostImpl === undefined) return { status: FAIL, detail: `读不到 ${hostImplFile}` }
      const formFile = join(PKG('dsh-client-ui-settings'), 'lib/types/client/config-form.d.ts')
      const form = readIfPresent(formFile)
      if (form === undefined) return { status: FAIL, detail: `读不到 ${formFile}` }
      const slotFile = join(PKG('dsh-client-ui-plugin-manager'), 'lib/types/client/slot-contract.d.ts')
      const slot = readIfPresent(slotFile)
      if (slot === undefined) return { status: FAIL, detail: `读不到 ${slotFile}` }
      const pmPageFile = join(PKG('dsh-client-ui-plugin-manager'), 'src/client/PluginManagerPage.tsx')
      const pmPage = readIfPresent(pmPageFile)
      if (pmPage === undefined) return { status: FAIL, detail: `读不到 ${pmPageFile}` }
      const ledgerFile = join(PKG('dsh-client-ui-plugin-manager'), 'src/client/config-ledger.ts')
      const ledger = readIfPresent(ledgerFile)
      if (ledger === undefined) return { status: FAIL, detail: `读不到 ${ledgerFile}` }
      const modelFile = join(PKG('dsh-client-ui-primitives'), 'lib/types/client/settings-form/form-model.d.ts')
      const model = readIfPresent(modelFile)
      if (model === undefined) return { status: FAIL, detail: `读不到 ${modelFile}` }
      const fieldsFile = join(PKG('dsh-client-ui-primitives'), 'lib/types/client/settings-form/fields.d.ts')
      const fields = readIfPresent(fieldsFile)
      if (fields === undefined) return { status: FAIL, detail: `读不到 ${fieldsFile}` }
      // The docs link portals into the official head row and positions via element selectors, so
      // that row's DOM/CSS shape is our dependency.
      const widgetsFile = join(PKG('dsh-client-ui-primitives'), 'src/client/settings-form/fields.tsx')
      const widgets = readIfPresent(widgetsFile)
      if (widgets === undefined) return { status: FAIL, detail: `读不到 ${widgetsFile}` }
      const iconsFile = join(PKG('dsh-client-ui-primitives'), 'lib/types/client/icons/index.d.ts')
      const icons = readIfPresent(iconsFile)
      if (icons === undefined) return { status: FAIL, detail: `读不到 ${iconsFile}` }
      const fieldsCssFile = join(PKG('dsh-client-ui-primitives'), 'src/client/settings-form/fields.module.css')
      const fieldsCss = readIfPresent(fieldsCssFile)
      if (fieldsCss === undefined) return { status: FAIL, detail: `读不到 ${fieldsCssFile}` }
      const eventsFile = join(PKG('dsh-api-remotes'), 'lib/types/remote-events.d.ts')
      const events = readIfPresent(eventsFile)
      if (events === undefined) return { status: FAIL, detail: `读不到 ${eventsFile}` }
      const remoteFile = join(PKG('dsh-api-remotes'), 'lib/client.js')
      const remote = readIfPresent(remoteFile)
      if (remote === undefined) return { status: FAIL, detail: `读不到 ${remoteFile}` }

      const checks = [
        // Host half: editability is a schema fact, not a registered namespace.
        ['ctx.settings 服务（SettingsForms）', /settings:\s*SettingsForms/, hostTypes, hostTypesFile],
        ['settings.describe() 返回条目投影', /describe\(options\?: SettingsDescribeOptions\): SettingsDescriptor\[\]/, hostTypes, hostTypesFile],
        ['volatileForm(schema) 仍在', /function volatileForm\(schema\)/, hostImpl, hostImplFile],
        ['没有任何 volatile 字段 ⇒ 条目不进镜像', /Object\.keys\(dict\)\.length === 0 \? void 0 : z\.object\(dict\)/, hostImpl, hostImplFile],
        ['命名空间恒等于 profile 条目 id', /ns: entry\.options\.id/, hostImpl, hostImplFile],
        ['写非 volatile 路径被响亮拒绝', /is not volatile/, hostImpl, hostImplFile],
        // Browser half: find forms by entry id, register behind the served gate.
        ['ctx.configForms.get(entryId)', /get<T>\(entryId: string\): ConfigForm<T>/, form, formFile],
        ['ctx.configForms.whileServed(namespaces, register)', /whileServed\(namespaces: readonly string\[\], register:/, form, formFile],
        ["slot plugins.bundle.config 是 keyed", /'plugins\.bundle\.config':\s*\{\s*kind:\s*'keyed'/s, slot, slotFile],
        ['组合包页面按**包名**渲染配置段，且只给 view: page（不给 form）', /renderSlot\('plugins\.bundle\.config', \{ view: 'page' \}, \{ entryKey: pkg\.name \}\)/, pmPage, pmPageFile],
        ['没人按包名注册 ⇒ 整块配置段不出现（座位是注册出来的）', /ledger\.bundles\.has\(openPkg\.name\)/, pmPage, pmPageFile],
        ['包级座位的 key 进 ledger 投影', /bundles: keysOf\('plugins\.bundle\.config'\)/, ledger, ledgerFile],
        // Card third tab: no slot can replace "contained components", so we gate visibility by DOM shape.
        ['「包含的组件」那一格仍叫 section[data-plugin-rows]（收起/放行就认这一个）', /data-plugin-rows/, pmPage, pmPageFile],
        ['包页仍把配置段与组件段画成同一容器的兄弟两格（我们的选择器靠这条相邻关系）', /data-plugin-config[\s\S]{0,800}?<RowsSection/, pmPage, pmPageFile],
        ['包页根节点仍带 data-plugin-detail="<包名>"（样式表用它把规则限定在自己那一页）', /data-plugin-detail=\{pkg\.name\}/, pmPage, pmPageFile],
        ['pluginManager/listBundles 这颗 remote 仍被装配（tab 上的行数只有这一个来源）', /pluginManager\/listBundles/, remote, remoteFile],
        ['SettingsFormModel（暂存 + revision 围栏写）', /declare class SettingsFormModel/, model, modelFile],
        ['write-only 密钥控件的 spec 形状', /interface SettingsSecretSpec/, model, modelFile],
        ['SettingsSecretField（只报"是否已配置"）', /declare function SettingsSecretField/, fields, fieldsFile],
        ['head 行仍是 flex（文档链接 portal 进去才摆得对）', /\.head \{[^}]*display: flex/, fieldsCss, fieldsCssFile],
        ['官方 label 会吃掉整行（我们要收成 0 1 auto 才让链接贴其右）', /\.label \{[^}]*flex: 1/, fieldsCss, fieldsCssFile],
        ['徽标仍是 label 的同级 span（`label ~ span` 的前提）', /export function SettingsSecretField[\s\S]{0,1400}?<label[^>]*>[\s\S]{0,160}?<span className=\{css\.badges\}>/, widgets, widgetsFile],
        ['右上角斜上箭头图标仍在导出里', /export declare const IconRightUpOutlineRegular/, icons, iconsFile],
        ['credential 变更事件被转发到客户端', /['"]credentials\/reference-updated['"]/, events, eventsFile],
        ['settings 文档更新事件被转发到客户端', /['"]settings\/document-updated['"]/, events, eventsFile],
        ['credentials/describe remote', /credentials\/describe/, remote, remoteFile],
        ['credentials/set remote', /credentials\/set/, remote, remoteFile],
      ]
      const missing = checks.filter(([, pattern, text]) => !pattern.test(text)).map(([label, , , file]) => `${label}（${file}）`)
      return missing.length === 0
        ? { status: PASS, detail: '条目 volatile 投影 / 命名空间=条目 id / configForms 读写 / keyed 包级配置槽 / credentials remote / 组件段 DOM 形状与 listBundles 都仍在' }
        : { status: FAIL, detail: `settings 卡片链路的接口变了：${missing.join(' / ')}（见账本 L15；改本仓 adapter，不要改探针）` }
    },
  },
  {
    id: 'L16',
    title: '工具返回值按 output.schema 校验：createSuccessResult → snapshotToolValue + validateJsonSchemaValue',
    why: '2026-09-23 事故（会话 cf464cb6）：resolve_data_time_range 的 capability 形态返回值里没有 mode，'
      + '而 output.schema 把 mode 列进 required —— 本地 test 直接调 execute 绕过这层校验，真机上每次调用都是 '
      + 'ToolOutputError: missing required property "value.mode"，模型重试 3 次同一条调用后卡死。'
      + '本仓 test/output-contract.mjs 是这条规则的镜像断言；上游若不再按 output.schema 校验返回值，镜像就该退休，'
      + '所以这里逐条探测：漂移必须是一条具名失败。',
    run() {
      const pipeline = readIfPresent(join(PKG('dsh-tools'), 'lib/pipeline.js'))
      if (pipeline === undefined) return { status: FAIL, detail: `读不到 ${join(PKG('dsh-tools'), 'lib/pipeline.js')}（0.2.2 把 invoke pipeline 拆出了 index.js）` }
      const sharedFile = join(PKG('dsh-tools'), 'lib', readdirSync(join(PKG('dsh-tools'), 'lib')).find((name) => /^shared-.*\.js$/.test(name)) ?? 'shared-missing.js')
      const shared = readIfPresent(sharedFile)
      if (shared === undefined) return { status: FAIL, detail: `读不到 dsh-tools 的 shared-*.js（0.2.2 把共享校验拆进带哈希的 chunk）` }
      const jsonSchemaFile = join(PKG('dsh-tools'), 'src/json-schema.ts')
      const jsonSchema = readIfPresent(jsonSchemaFile)
      if (jsonSchema === undefined) return { status: FAIL, detail: `读不到 ${jsonSchemaFile}` }
      const pipelineSourceFile = join(PKG('dsh-tools'), 'src/pipeline.ts')
      const pipelineSource = readIfPresent(pipelineSourceFile)
      if (pipelineSource === undefined) return { status: FAIL, detail: `读不到 ${pipelineSourceFile}` }
      const checks = [
        ['validateJsonSchemaValue 仍是命名导出', /export function validateJsonSchemaValue\(schema: JsonSchemaNode, value: unknown, path = 'value'\): string\[\]/, jsonSchema, jsonSchemaFile],
        ['返回值 snapshot 后按 output.schema 校验',
          /snapshotToolValue\(tool\.name, candidate\)[\s\S]{0,200}validateJsonSchemaValue\(tool\.output\.schema, detached, 'value'\)/, pipelineSource, pipelineSourceFile],
        ['违反声明抛 ToolOutputError（INVALID_TOOL_OUTPUT）',
          /ToolOutputError = class[\s\S]{0,400}INVALID_TOOL_OUTPUT/, shared, sharedFile],
        ['required 缺失判据是"不存在或 undefined"', /missing required property/, shared, sharedFile],
        ['additionalProperties: false 拒绝未声明字段', /additionalProperties === false[\s\S]{0,240}is not a declared property \(additionalProperties: false\)/, shared, sharedFile],
      ]
      const missing = checks.filter(([, pattern, text]) => !pattern.test(text)).map(([label, , , file]) => `${label}（${file}）`)
      return missing.length === 0
        ? { status: PASS, detail: '返回值仍按 output.schema 校验（required / additionalProperties / oneOf），镜像断言成立' }
        : { status: FAIL, detail: `工具输出校验链变了：${missing.join(' / ')}（见账本 L16 与 test/output-contract.mjs；上游若取消这层校验，先改探针再改镜像）` }
    },
  },
  {
    id: 'L17',
    title: '预设声明面：@deepseek-ai/dsh-agent-preset 声明行（Config = PresetDefinition{id, plugins}）+ registry 不吃 roots + agentPresets.composedPreset + remoteExportList',
    why: 'issue #3 的第二条根因：0.1.7 把预设挂载从"registry 行 config.roots 指目录"换成"一颗声明行"，'
      + 'registry 既不扫目录也不接受路径。这一面漂移最阴——启动期什么都正常，直到用户点开历史会话才 '
      + 'RemoteError: Unknown agent preset: capital-generation（config.id 是写进会话日志的身份）。'
      + '同时 src/agents/root-tool-policy.ts 靠 agentPresets.composedPreset(agent.ctx) 筛本 preset，'
      + '那个方法改名就是根收敛静默失效（主 Agent 又看见 render_chart）。'
      + 'src/agents/preset-roster.ts 还包着 remoteExportList 隐藏两颗内部角色；方法改名或 gateway 改成'
      + '缓存实现引用，过滤就静默失效，内部角色重新出现在新会话选择器。',
    run() {
      const presetTypesFile = join(PKG('dsh-agent-preset'), 'lib/types/index.d.ts')
      const presetTypes = readIfPresent(presetTypesFile)
      if (presetTypes === undefined) return { status: FAIL, detail: `读不到 ${presetTypesFile}` }
      const definitionFile = join(PKG('dsh-agent-preset-registry'), 'lib/types/definition.d.ts')
      const definition = readIfPresent(definitionFile)
      if (definition === undefined) return { status: FAIL, detail: `读不到 ${definitionFile}` }
      const registryTypesFile = join(PKG('dsh-agent-preset-registry'), 'lib/types/index.d.ts')
      const registryTypes = readIfPresent(registryTypesFile)
      if (registryTypes === undefined) return { status: FAIL, detail: `读不到 ${registryTypesFile}` }
      // The plugin hides internal roles by wrapping this method; a rename would only reshape the selector.
      const registryHostFile = join(PKG('dsh-agent-preset-registry'), 'lib/typert.host.js')
      const registryHost = readIfPresent(registryHostFile)
      if (registryHost === undefined) return { status: FAIL, detail: `读不到 ${registryHostFile}` }
      const gatewayFile = join(PKG('dsh-api-gateway'), 'lib/index.js')
      const gateway = readIfPresent(gatewayFile)
      if (gateway === undefined) return { status: FAIL, detail: `读不到 ${gatewayFile}` }
      const checks = [
        ['声明行的 config 就是 PresetDefinition', /export type Config = PresetDefinition/, presetTypes, presetTypesFile],
        ['声明行把子行收进 EntryGroup（保留表达式到子插件激活）', /EntryGroup\.key\] = true/, presetTypes, presetTypesFile],
        ['PresetDefinition.id（写进会话日志的身份）', /readonly id: string/, definition, definitionFile],
        ['PresetDefinition.plugins（行数组 = 旧 agent.cordis.yml）', /readonly plugins: readonly/, definition, definitionFile],
        ['registry 服务名仍是 agentPresets', /agentPresets:\s*AgentPresetRegistry/, registryTypes, registryTypesFile],
        ['root 收敛用的 composedPreset(ctx) 仍在', /composedPreset\(ctx: Context\): string \| undefined/, registryTypes, registryTypesFile],
        ['registry 仍按声明注册（register(definition)）', /register\(definition: PresetDefinition\)/, registryTypes, registryTypesFile],
        ['远端 roster 仍由 remoteExportList 提供', /remoteExportList\(\): Promise<AgentPresetRoster>/, registryTypes, registryTypesFile],
        ['agentPresets/list 仍映射到 remoteExportList', /implementation:\s*'remoteExportList'/, registryHost, registryHostFile],
        ['roster 仍是 direct 调用', /invocation:\s*\{\s*kind:\s*'direct'\s*\}/, registryHost, registryHostFile],
        ['gateway 仍在调用期解析 implementation', /const implementation = descriptor\.implementation \?\? descriptor\.method/, gateway, gatewayFile],
        ['gateway 仍按 implementation 取服务方法（own-property 包装可见）', /Reflect\.get\(callReceiver, implementation\)/, gateway, gatewayFile],
      ]
      const missing = checks.filter(([, pattern, text]) => !pattern.test(text)).map(([label, , , file]) => `${label}（${file}）`)
      // Reverse assertion: the old "registry points at a directory" form must not return (it now
      // registers nothing, silently).
      if (/roots\b/.test(definition) || /roots\b/.test(registryTypes)) {
        missing.push(`registry 又出现 roots 字段（${registryTypesFile}；0.1.7 的声明式挂载与之互斥）`)
      }
      return missing.length === 0
        ? { status: PASS, detail: '预设声明行 / PresetDefinition.id / composedPreset / remoteExportList 都仍在，且 registry 无 roots' }
        : { status: FAIL, detail: `预设声明面变了：${missing.join(' / ')}（见账本 L17；历史会话恢复依赖它，改本仓装配行不要改探针）` }
    },
  },
  {
    id: 'L19',
    title: '官方 Modal（非 headless）的 props 面、开合与标题面：自选股工作台「添加自选股」与 config「精选 Skills 详情」',
    why: '两处用的是**同一颗非 headless** 的官方组件（header、标题、关闭按钮、Esc、遮罩与焦点归还都归它）：'
      + '自选股工作台标题行的「添加自选股」与「精选 Skills」每行的「详情」。四种漂移都不会抛错：'
      + '① props 改名（`title` / `closeLabel` / `description` / `footer` / `contentClassName` / `className`）'
      + ' ⇒ 传参静默丢，弹窗没标题或关不掉；② 关着时不 `return null` ⇒ 35 行各挂一个浮层等于把卡片埋掉；'
      + '③ `aria-modal` / `aria-label` 不再由它发 ⇒ 对话框语义与关闭按钮的可达名一起消失；'
      + '④ 默认宽度不再是 `min(380px, 100%)` 那一档 ⇒ 「详情」自己覆宽度那条要重看。'
      + '探针只挑字符串字面量，不押 `css$NN` 那种每次构建都会改的散列名。',
    run() {
      const modalFile = join(PKG('dsh-client-ui-primitives'), 'lib/types/client/Modal.d.ts')
      const modal = readIfPresent(modalFile)
      if (modal === undefined) return { status: FAIL, detail: `读不到 ${modalFile}` }
      const modalCssFile = join(PKG('dsh-client-ui-primitives'), 'src/client/Modal.module.css')
      const modalCss = readIfPresent(modalCssFile)
      if (modalCss === undefined) return { status: FAIL, detail: `读不到 ${modalCssFile}` }
      const implFile = join(PKG('dsh-client-ui-primitives'), 'src/client/Modal.tsx')
      const impl = readIfPresent(implFile)
      if (impl === undefined) return { status: FAIL, detail: `读不到 ${implFile}` }
      const props = ['open', 'onClose', 'title', 'closeLabel', 'description', 'footer', 'contentClassName', 'className']
      const missingProps = props.filter((name) => !new RegExp(`\\b${name}\\??:`).test(modal))
      // Non-headless usage only needs these string literals: never css$NN hashes.
      const chrome = [
        ['关着时返回 null（35 行「详情」不许各挂一个浮层）', /if \(!open\) return null/, impl, implFile],
        ['对话框语义仍由 aria-modal 给出（标题走 aria-label，我们只出 title）', /aria-modal="true"/, impl, implFile],
        ['关闭按钮的无障碍名仍取 closeLabel（不给就是颗空按钮）', /aria-label=\{closeLabel\}/, impl, implFile],
        ['点遮罩仍走 onClose（Esc 归 useModalLayer，我们自己不再写 keydown）', /onClick=\{onClose\}/, impl, implFile],
        ['slug 放在 description 上：那句还在', /optional supporting sentence under the title/, modal, modalFile],
        ['默认宽度仍是 380px 那一档（「详情」的宽度是我们自己覆的，漂了要重看那条）', /width:\s*min\(380px,\s*100%\)/, modalCss, modalCssFile],
      ]
      const missingChrome = chrome.filter(([, pattern, source]) => !pattern.test(source))
        .map(([label, , source]) => `${label}（${source}）`)
      const missing = [...missingChrome]
      if (missingProps.length > 0) missing.push(`Modal 缺 props：${missingProps.join(' / ')}（${modalFile}）`)
      return missing.length === 0
        ? { status: PASS, detail: '非 headless Modal 的 props、关着返回 null、aria-modal / aria-label / 遮罩关闭与默认 380px 宽度都仍在' }
        : { status: FAIL, detail: `弹窗外壳变了：${missing.join(' / ')}（见账本 L19）` }
    },
  },
  {
    id: 'L20',
    title: 'storage-domain：ctx.storageDomain.open(spec) / Domain.close() / single 布局 / 必填 backend 路由',
    why: '自选股清单与报价快照的唯一持久化面。三条静默断裂：facility 改名或不再 open（功能整个不可用）、`Domain.close()` 语义变化（我们打开的域没人关）、上游默认后端漂移（清单落到别的介质，用户以为数据没了）。',
    run() {
      const indexFile = join(PKG('dsh-storage-domain'), 'lib/types/index.d.ts')
      const index = readIfPresent(indexFile)
      if (index === undefined) return { status: FAIL, detail: `读不到 ${indexFile}` }
      const domainFile = join(PKG('dsh-storage-domain'), 'lib/types/domain.d.ts')
      const domain = readIfPresent(domainFile)
      if (domain === undefined) return { status: FAIL, detail: `读不到 ${domainFile}` }
      const specFile = join(PKG('dsh-storage-domain'), 'lib/types/spec.d.ts')
      const spec = readIfPresent(specFile)
      if (spec === undefined) return { status: FAIL, detail: `读不到 ${specFile}` }
      const storageFile = join(PKG('dsh-storage'), 'lib/index.js')
      const storage = readIfPresent(storageFile)
      if (storage === undefined) return { status: FAIL, detail: `读不到 ${storageFile}` }
      const checks = [
        ['服务名仍是 storageDomain（DomainFacility）', /storageDomain: DomainFacility/, index, indexFile],
        ['open(spec) 返回 handle（Promise）', /open<S extends DomainSpec>\(spec: S\): Promise<Domain<S>>/, index, indexFile],
        ['backend 仍是必填（我们不 patch 上游那一行的 config）', /backend: string/, index, indexFile],
        ['handle 由调用方关（Domain.close()）', /close\(\): Promise<void>/, domain, domainFile],
        ['single 布局仍是默认（整份 JSON 原子写）', /layout\?: 'single' \| 'per-record'/, spec, specFile],
        ['声明入口 defineDomain / domainTable 仍在', /export declare function defineDomain/, spec, specFile],
        // Domain name rule learned the hard way: a hyphen fails as `malformed-medium: invalid unit name`.
        ['unit name 规则仍是小写字母 / 数字 / 下划线', "UNIT_NAME_RE = /^[a-z][a-z0-9_]*$/", storage, storageFile],
      ]
      const missing = checks.filter(([, pattern, text]) => (typeof pattern === 'string' ? !text.includes(pattern) : !pattern.test(text))).map(([label, , , file]) => `${label}（${file}）`)
      return missing.length === 0
        ? { status: PASS, detail: 'storage-domain 的 open/close/backend/layout 四项都仍在' }
        : { status: FAIL, detail: `storage-domain 面变了：${missing.join(' / ')}（见账本 L20；capital-watchlist 的持久化依赖它）` }
    },
  },
  {
    id: 'L23',
    title: '行内「更多」菜单用官方 Menu primitive：props 面（open / anchor / items / children / selectedIds / onSelect / onClose / align / side / portal / listClassName）、条目字段（id / label / icon / danger / disabled）、组件行 MenuItemButton（danger / separatorBefore）、portal 列表压在模态之上、Escape 在 capture 阶段被菜单吃掉',
    why: '自选股工作台每行的「更多」菜单（置顶 / 持仓开关 / 比例步进 / 移除）就是它。这些事都不会抛错、只会用起来不对：① 清单区是 overflow:auto 的滚动容器，非 portal 的就地浮层会被裁掉（最后几行点开什么都看不见）；② 官方 Modal 的 Escape 是 document 上的层栈监听，菜单若不在 capture 阶段 preventDefault，按 Esc 会把整个面板关掉；③ portal 列表的 z-index 掉到模态遮罩之下时，菜单画在遮罩里——看得见影子、点不着；④ 持仓的比例步进行靠的是**组件行排在数据行之后**这一条（官方把 `children` 接在 `items.map(...)` 后面），换成"children 在前"或"不渲染 children"，步进器就会掉到「移除」下面，或者干脆没了座位；⑤ 「移除」靠 `MenuItemButton` 的 `separatorBefore` 发丝线与上方的持仓簇隔开；`selectedIds` + 尾勾是上游能力（2026-10-09 起本仓不再使用，账仍记着：哪天要用得先知道它还在）。',
    run() {
      const file = join(PKG('dsh-client-ui-primitives'), 'src/client/Menu.tsx')
      const text = readIfPresent(file)
      if (text === undefined) return { status: FAIL, detail: `读不到 ${file}` }
      const rowFile = join(PKG('dsh-client-ui-primitives'), 'src/client/MenuRow.tsx')
      const row = readIfPresent(rowFile)
      if (row === undefined) return { status: FAIL, detail: `读不到 ${rowFile}` }
      const menuCss = readIfPresent(join(PKG('dsh-client-ui-primitives'), 'src/client/Menu.module.css'))
      const modalCss = readIfPresent(join(PKG('dsh-client-ui-primitives'), 'src/client/Modal.module.css'))
      if (menuCss === undefined || modalCss === undefined) return { status: FAIL, detail: '读不到 Menu.module.css / Modal.module.css' }
      const menuZ = Number(/\n\.portal \{[^}]*z-index:\s*(\d+)/.exec(menuCss)?.[1])
      const modalZ = Number(/\n\.root \{[^}]*z-index:\s*(\d+)/.exec(modalCss)?.[1])
      const checks = [
        ['Menu 仍带 open / anchor / items / onSelect / onClose / align / side / portal 这组 props', /export function Menu\(\{ open, anchor, items = \[\],[\s\S]{0,500}?align = 'start',[\s\S]{0,220}?portal = false/, text],
        ['数据行仍是 role="menuitem" 的 button（id / label / icon / danger / disabled 由 items 驱动）', /role="menuitem"[\s\S]{0,500}?disabled=\{disabled && !explained\}/, row, rowFile],
        ['portal 模式仍把列表挂到 document.body（否则被清单的 overflow 裁掉）', /createPortal\(list, document\.body\)/, text],
        ['Escape 仍由菜单在 capture 阶段处理（Modal 的层栈检查 event.defaultPrevented）', /document\.addEventListener\('keydown', onEscape, true\)/, text],
        ['外点收起仍是 pointerdown（点别的行/弹窗内容即关，不用我们补监听）', /document\.addEventListener\('pointerdown', onPointerDown\)/, text],
        ['条目里的 disabled 仍会传给行（第一行的「置顶」与步进到界的 −/+ 靠它置灰）', /disabled=\{entry\.disabled\}/, text],
        // Upstream-only dependencies (repo no longer uses a tail check; the row's state is on the Switch).
        ['组件行仍排在数据行**之后**（步进行贴着持仓开关、发丝线在「移除」上，靠的就是这一条）', /items\.map\(entry => renderEntry\(entry, itemColumns\)\)[\s\S]{0,80}?\{children\}/, text],
        ['上游仍支持 selectedIds 点亮多行（本仓不用，账仍记着）', /entry\.id === selectedId \|\| selectedIds\?\.includes\(entry\.id\) === true/, text],
        ['上游的尾勾仍是渲染 IconCheckOutlineRegular（本仓不用，哪天要用得先知道它还在）', /selected && selection === 'check' && <IconCheckOutlineRegular/, row, rowFile],
        ['MenuItemButton 仍导出、仍吃 separatorBefore / danger / onSelect（「移除」那一颗就是它）', /export function MenuItemButton\(\{ onSelect, \.\.\.props \}: MenuItemButtonProps\)/, text],
        ['MenuItemButton 的 props 仍声明 separatorBefore / danger', /separatorBefore\?: boolean[\s\S]{0,400}?onSelect: \(\) => void/, text],
        ['separatorBefore 仍画一条 role="separator" 的发丝线（掉了「移除」就又贴回持仓那一簇）', /separatorBefore && <div className=\{css\.separator\} role="separator"/, row, rowFile],
        ['方向键走位仍只跳过 disabled（步进键置灰后不该把焦点踢出列表）', /querySelectorAll<HTMLButtonElement>\('button:not\(:disabled\)'\)/, text],
        ['listClassName 仍被接受（菜单是 portal 出去的，卡片作用域的选择器够不到它）', /export function Menu\(\{[\s\S]{0,1000}?listClassName, contextual/, text],
      ]
      const missing = checks.filter(([, pattern, source]) => !pattern.test(source)).map(([label]) => label)
      if (!Number.isFinite(menuZ) || !Number.isFinite(modalZ)) missing.push('取不到 .portal / .root 的 z-index')
      else if (menuZ <= modalZ) missing.push(`portal 列表的 z-index（${menuZ}）不再高于模态（${modalZ}）`)
      return missing.length === 0
        ? { status: PASS, detail: `Menu primitive 的 props / 条目字段 / portal 层级（${menuZ} > ${modalZ}）/ Escape 归属都仍在` }
        : { status: FAIL, detail: `行内菜单依赖的 Menu primitive 契约变了：${missing.join(' / ')}（见账本 L23；capital-watchlist 工作台的行菜单依赖它）` }
    },
  },
  {
    id: 'L25',
    title: '插件显示名：宿主按 <裸包名>/locale/<语言>.json 读 meta.title / meta.description，icon 读 manifest.icon',
    why: '「插件」页卡片与详情页主标题的**唯一**来源（`packageText()` 的回落链是 `meta.title ?? 包名`）。'
      + '三个断点全都静默、没有一条会报错：① 上游改 locale 目录约定或 `meta` 键名 ⇒ 标题回落成 `@v587d/capital-generation`；'
      + '② 上游不再按**裸包名**解析（改成别的锚点）⇒ 同上；③ 本仓 `exports["./locale/*.json"]` 或 `files` 漏一项'
      + '⇒ 本地看着对、用户装出去是包名。所以这里除了正则，还**直接调宿主的 readPluginMeta 读我们自己的包**——'
      + '三种漂移都会在这里点名，而不是等用户发现"插件改名字了"。',
    async run() {
      const bootFile = join(PKG('dsh-app-boot'), 'lib/index.js')
      const boot = readIfPresent(bootFile)
      if (boot === undefined) return { status: FAIL, detail: `读不到 ${bootFile}` }
      const bootMetaFile = join(PKG('dsh-app-boot'), 'src/package-meta.ts')
      const bootMeta = readIfPresent(bootMetaFile)
      if (bootMeta === undefined) return { status: FAIL, detail: `读不到 ${bootMetaFile}` }
      const pmSourceFile = join(PKG('dsh-plugin-manager'), 'src/index.ts')
      const pmSource = readIfPresent(pmSourceFile)
      if (pmSource === undefined) return { status: FAIL, detail: `读不到 ${pmSourceFile}` }
      const pageFile = join(PKG('dsh-client-ui-plugin-manager'), 'src/client/presentation.ts')
      const page = readIfPresent(pageFile)
      if (page === undefined) return { status: FAIL, detail: `读不到 ${pageFile}` }
      const manifestTypesFile = join(PKG('dsh-package-manifest'), 'lib/types/types.d.ts')
      const manifestTypes = readIfPresent(manifestTypesFile)
      if (manifestTypes === undefined) return { status: FAIL, detail: `读不到 ${manifestTypesFile}` }

      const checks = [
        ['locale 入口仍是 `<specifier>/locale/en.json`（en 缺失 = 整个目录都不读）', /optionalResourcePath\(`\$\{specifier\}\/locale\/en\.json`, parentURL\)/, bootMeta, bootMetaFile],
        ['语言文件里取的仍是 `meta.title` / `meta.description`', /title: textOf\(meta\?\.title/, bootMeta, bootMetaFile],
        ['bundle 侧按**包名** + 包根 package.json 调用', /const \[metaName, metaBase\] = \[info\.name \?\? name, pathToFileURL\(join\(dir, 'package\.json'\)\)\.href\][\s\S]{0,400}?readPluginMeta\(metaName, metaBase\)/, pmSource, pmSourceFile],
        ['卡片标题的回落链仍是 `meta.title ?? 包名`', /title:\s*pkg\.meta\?\.title\s*===\s*undefined\s*\?\s*pkg\.name\s*:\s*resolveText\(pkg\.meta\.title\)/, page, pageFile],
        ['`PluginLocalizedMeta.title` 仍是 LocalizedText', /readonly title\?: LocalizedText;/, manifestTypes, manifestTypesFile],
      ]
      const missing = checks.filter(([, pattern, text]) => !pattern.test(text)).map(([label, , , file]) => `${label}（${file}）`)
      if (missing.length > 0) {
        return { status: FAIL, detail: `显示名的上游约定变了：${missing.join(' / ')}（见账本 L25；改本仓的 locale/exports，不要改探针）` }
      }

      // Upstream shape is not enough: our own package must actually be readable (a missing exports /
      // files / locale entry only shows up as "the name is the package name again").
      const bootModule = await import(pathToFileURL(bootFile).href)
      if (typeof bootModule.readPluginMeta !== 'function') {
        return { status: FAIL, detail: `dsh-app-boot 不再导出 readPluginMeta（${bootFile}）` }
      }
      const own = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
      const meta = bootModule.readPluginMeta(own.name, pathToFileURL(join(ROOT, 'package.json')).href)
      if (meta === undefined) {
        return { status: FAIL, detail: `宿主读不到本包 ${own.name} 的显示元数据：locale/en.json 是否没被 exports 暴露、或没进 files？` }
      }
      if (meta.error !== undefined) {
        return { status: FAIL, detail: `宿主读本包元数据报错（整份 meta 会被丢弃、标题回落成包名）：${meta.error}` }
      }
      const zh = JSON.parse(readFileSync(join(ROOT, 'locale/zh.json'), 'utf8')).meta
      if (meta.title?.zh !== zh.title || meta.description?.zh !== zh.description) {
        return { status: FAIL, detail: `宿主读到的中文显示名与 locale/zh.json 不一致：${JSON.stringify(meta.title)} / ${JSON.stringify(meta.description)}` }
      }
      if (typeof meta.icon !== 'string' || !meta.icon.startsWith('data:')) {
        return { status: FAIL, detail: `icon 没被读成 data URL（package.json 的 icon 字段或文件本身有问题）：${String(meta.icon).slice(0, 40)}` }
      }
      return { status: PASS, detail: `locale/*.json 与 icon 仍按裸包名可读，本包实测标题「${meta.title.zh}」` }
    },
  },
  {
    id: 'L26',
    title: '详情页标题右侧的 badges 座位：plugins.detail.badge（list, root, owner = { subject }）+ 包页在版本标签之后渲染它',
    why: 'capital-config 往这一格注册 GitHub / npm 两枚外链。两条漂移方向都不报错：① 槽改名或页面不再渲染它'
      + ' ⇒ 链接整组静默消失；② `subject` 的形状变（`kind` 取值改名、`pkg.name` 改名）⇒ 我们的"只认本包"闸门判不出来，'
      + '于是把本插件的链接挂到**别人的**包页 / 行页 / 官方插件页上——同一格座位由这三类详情页共用，越界比消失严重。'
      + '另：list 座位缺 `options.id` 上游直接抛，注册形状也在这里钉住。',
    run() {
      const slotFile = join(PKG('dsh-client-ui-plugin-manager'), 'lib/types/client/slot-contract.d.ts')
      const slot = readIfPresent(slotFile)
      if (slot === undefined) return { status: FAIL, detail: `读不到 ${slotFile}` }
      const pageFile = join(PKG('dsh-client-ui-plugin-manager'), 'src/client/PluginManagerPage.tsx')
      const page = readIfPresent(pageFile)
      if (page === undefined) return { status: FAIL, detail: `读不到 ${pageFile}` }
      const slotsImplFile = join(PKG('dsh-client-ui-slots'), 'src/client/index.ts')
      const slotsImpl = readIfPresent(slotsImplFile)
      if (slotsImpl === undefined) return { status: FAIL, detail: `读不到 ${slotsImplFile}` }
      const checks = [
        ['座位仍是 list + root + owner = PluginDetailProps', /'plugins\.detail\.badge': \{\s*kind: 'list';\s*scope: 'root';\s*owner: PluginDetailProps;/, slot, slotFile],
        ['owner 送的仍是 subject 一个字段', /readonly subject: PluginsSubject;/, slot, slotFile],
        ['bundle 那一支仍带 pkg，且 pkg 有 name（我们的闸门就读它）', /readonly kind: 'bundle';\s*readonly pkg: PluginPackageRef;/, slot, slotFile],
        ['PluginPackageRef.name 仍是包名', /readonly name: string;/, slot, slotFile],
        ['包页仍渲染这一格，且拿到的是 { subject }', /renderSlot\('plugins\.detail\.badge', \{ subject \}\)/, page, pageFile],
        ['这一格画在版本标签之后（不是另起一行）', /versionTag[\s\S]{0,600}renderSlot\('plugins\.detail\.badge'/, page, pageFile],
        ['list 注册仍强制要求 id（缺了当场抛，不是静默）', /list slot "\$\{options\.name\}" requires options\.id/, slotsImpl, slotsImplFile],
      ]
      const missing = checks.filter(([, pattern, text]) => !pattern.test(text)).map(([label, , , file]) => `${label}（${file}）`)
      return missing.length === 0
        ? { status: PASS, detail: 'badges 座位的契约、包页渲染点与 list 注册的 id 要求都仍在' }
        : { status: FAIL, detail: `标题右侧那格变了：${missing.join(' / ')}（见账本 L26；capital-config 的两枚外链依赖它）` }
    },
  },
  {
    id: 'L27',
    title: '官方 Switch primitive：props 面（checked / onChange / label / disabled / title / className）、它是 button[role="switch"] 且**视觉状态读 aria-checked**、onChange 收到的是下一个状态',
    why: '自选股工作台每行「更多」菜单里那颗「持仓」开关就是它（住在 capital-watchlist 的 Menu children 里，见 L23）。四种漂移都不报错：'
      + '① 改成非受控、或 onChange 改收事件对象 ⇒ 我们那句 `next ? markHolding : clearHolding` 点错方向，'
      + '开关自己动了而域里什么都没写；② 视觉不再跟着 aria-checked 走（改用平行 class 或内部 state）⇒ 读屏与屏上'
      + '各说一套，而这一行我们**不画任何勾选态图标**，状态只有它一处能说；③ 换成非 button 元素或 role 改名 ⇒ '
      + '菜单那条 `querySelectorAll("button:not(:disabled)")` 的键盘走位不再包含它，键盘上 Tab 出去就回不来；'
      + '④ 导出名漂出 primitives ⇒ 组件拿到 undefined，那一整行不渲染。',
    run() {
      const file = join(PKG('dsh-client-ui-primitives'), 'src/client/Switch.tsx')
      const text = readIfPresent(file)
      if (text === undefined) return { status: FAIL, detail: `读不到 ${file}` }
      const indexFile = join(PKG('dsh-client-ui-primitives'), 'src/client/index.ts')
      const index = readIfPresent(indexFile)
      if (index === undefined) return { status: FAIL, detail: `读不到 ${indexFile}` }
      const cssFile = join(PKG('dsh-client-ui-primitives'), 'src/client/Switch.module.css')
      const css = readIfPresent(cssFile)
      if (css === undefined) return { status: FAIL, detail: `读不到 ${cssFile}` }
      const checks = [
        ['Switch 仍从包根导出（我们 require 的就是包根）', /export \{[^}]*\bSwitch\b[^}]*\} from '\.\/Switch\.tsx'/, index, indexFile],
        ['props 面仍是 checked / onChange / label / disabled / title / className 这六个', /export function Switch\(\{ checked, onChange, label, disabled = false, title, className/, text, file],
        ['它仍是 button[role="switch"]，可达名走 aria-label（菜单的键盘走位靠 button 这一条）', /<button[\s\S]{0,160}?type="button"[\s\S]{0,80}?role="switch"[\s\S]{0,80}?aria-checked=\{checked\}[\s\S]{0,100}?aria-label=\{label\}/, text, file],
        ['onChange 收到的仍是**下一个**状态（不是事件、不是当前值）', /onClick=\{\(\) => \{ onChange\(!checked\) \}\}/, text, file],
        ['开与关的配色仍读 aria-checked（不是平行 class、不是内部 state）', /\.switch\[aria-checked='true'\] \{\s*background: var\(--dsw-alias-brand-primary\)/, css, cssFile],
        ['滑块位移同样读 aria-checked：视觉状态与读屏状态同一个来源', /\.switch\[aria-checked='true'\] \.thumb \{\s*transform: translateX\(16px\)/, css, cssFile],
        ['焦点环由它自己声明（我们不替它补，也不该再挂一条同名规则）', /\.switch:focus-visible \{\s*outline: var\(--dsw-focus-ring-width\)/, css, cssFile],
      ]
      const missing = checks.filter(([, pattern, text]) => !pattern.test(text)).map(([label]) => label)
      return missing.length === 0
        ? { status: PASS, detail: 'Switch 的 props 面 / role+aria-checked 驱动视觉 / onChange(next) / 自带焦点环都仍在（36×20 那颗胶囊）' }
        : { status: FAIL, detail: `官方 Switch 契约变了：${missing.join(' / ')}（见账本 L27；capital-watchlist 的「持仓」开关依赖它）` }
    },
  },
  {
    id: 'L28',
    title: '官方 SegmentedControl：props 面（id / value / options / onChange / label / disabled / className）、它自己发 tablist+tab 与 `<id>-<value>-panel` 的 aria-controls、roving tabIndex 与 ←→/Home/End 走位',
    why: 'settings 卡片顶上的四格（数据源 / 投研自动化 / 精选 Skills / 包含的组件）就是它。四种漂移都不报错：'
      + '① `aria-controls` 的 id 方案一改（换分隔符、换顺序、改成内部生成），我们四块面板的 `id` 与 '
      + '`aria-labelledby` 全部对不上——**第四块面板指的就是宿主那段清单**，读屏用户点「跳到面板」落到空处；'
      + '② roving tabIndex 没了 ⇒ 每格都进 Tab 序，一条 tablist 七个停靠点；③ 键盘走位改语义或不再跳过 '
      + 'disabled 项 ⇒ 方向键与卡片行为分叉（我们自己不补 onKeyDown，补了就是双重选择）；④ 视觉选中态或'
      + '焦点环换载体（不再读 `aria-selected`）⇒ 屏上与读屏各说一套。另外它是**完全受控**件（value 由我们'
      + '持有），改成自持状态就会与卡片根的 `data-capital-config-tab` 两套真相——那属性正驱动着收起宿主'
      + '「包含的组件」那三条 `:has()` 规则（见 L15）。',
    run() {
      const file = join(PKG('dsh-client-ui-primitives'), 'src/client/SegmentedControl.tsx')
      const text = readIfPresent(file)
      if (text === undefined) return { status: FAIL, detail: `读不到 ${file}` }
      const indexFile = join(PKG('dsh-client-ui-primitives'), 'src/client/index.ts')
      const index = readIfPresent(indexFile)
      if (index === undefined) return { status: FAIL, detail: `读不到 ${indexFile}` }
      const cssFile = join(PKG('dsh-client-ui-primitives'), 'src/client/SegmentedControl.module.css')
      const css = readIfPresent(cssFile)
      if (css === undefined) return { status: FAIL, detail: `读不到 ${cssFile}` }
      const typesFile = join(PKG('dsh-client-ui-primitives'), 'lib/types/client/SegmentedControl.d.ts')
      const types = readIfPresent(typesFile)
      if (types === undefined) return { status: FAIL, detail: `读不到 ${typesFile}` }
      const checks = [
        ['SegmentedControl 仍从包根导出（我们 require 的就是包根）', /export \{[^}]*\bSegmentedControl\b[^}]*\} from '\.\/SegmentedControl\.tsx'/, index, indexFile],
        ['props 面仍是 id / value / options / onChange / label / disabled / className 这七个', /export function SegmentedControl<Value extends string>\(\{[\s\S]{0,120}?id, value, options, onChange, label, disabled = false, className,/, text, file],
        ['它仍是 role="tablist" 且带 aria-label（我们只给名字，不自造 tablist）', /role="tablist"[\s\S]{0,60}?aria-label=\{label\}/, text, file],
        ['每格仍是 role="tab" + aria-selected', /role="tab"[\s\S]{0,80}?aria-selected=\{active\}/, text, file],
        ['aria-controls 仍是 `<id>-<value>-panel`（三块面板的 id 就是照它写的）', /aria-controls=\{`\$\{id\}-\$\{option\.value\}-panel`\}/, text, file],
        ['roving tabIndex：只有选中那格进 Tab 序', /tabIndex=\{active \? 0 : -1\}/, text, file],
        ['方向键走位仍在（我们不自带 onKeyDown，两套会打架）', /function isWalkKey\(key: string\): key is WalkKey \{\s*return key === 'ArrowLeft' \|\| key === 'ArrowRight'/, text, file],
        ['Home / End 落在**可用**项上（跳过 disabled 的语义）', /if \(key === 'Home'\) return enabled\[0\]/, text, file],
        ['选中态视觉仍读 aria-selected（与读屏同一个来源）', /\.tab\[aria-selected='true'\]/, css, cssFile],
        ['焦点环由它自己声明', /\.tab:focus-visible/, css, cssFile],
        ['id 方案写在 `.d.ts` 的 props 注释里（这条契约是文档化的，不是抄来的）', /<id>-<value>-panel/, types, typesFile],
      ]
      const missing = checks.filter(([, pattern, source]) => !pattern.test(source)).map(([label, , , source]) => `${label}（${source}）`)
      return missing.length === 0
        ? { status: PASS, detail: 'SegmentedControl 的 props 面 / tablist+aria-controls id 方案 / roving tabIndex / 键盘走位 / aria-selected 驱动视觉都仍在' }
        : { status: FAIL, detail: `官方 SegmentedControl 契约变了：${missing.join(' / ')}（见账本 L28；改本仓 adapter，不要改探针）` }
    },
  },
  {
    id: 'L29',
    title: '宿主文件口 `@deepseek-ai/dsh-tool-fs`：四颗工具名（read / write / edit / read_image）与 `read` 的回执包络（`<path>`/`<type>`/`<content>` + 每行 `N: ` 行号）+ 三条读取上限常量',
    why: '2026-10-15 决策「开 read、同时保留 bash」把这一行测进依赖面：preset 挂 `tool-fs` 一行，'
      + '主 Agent 用 `read` 读精选 Skill 的方法论分册与工作区文件（`write` / `edit` 由视图层 deny + '
      + '全局写口闸门两层拦）。三种漂移都静默：① 工具改名或 `read_image` 从条件注册变成无条件注册 ⇒ '
      + '`ROOT_AGENT_DENIED_TOOLS` 与 `src/agents/role-tool-policy.ts` 的角色 allow 清单里那几个名字'
      + '对不上（根侧逐名 `restrict` 只是跳过，角色侧整批失败 = 该角色完全不收敛）；② 回执不再带行号或换一套包装 ⇒ '
      + '`test/selected-skills-content.test.mjs` 的 `readEnvelopeChars` 与整册预算（240 字符路径 + '
      + '每行 `N: `）全部算错方向，分册会在使用者看不见的地方被剪中段；③ 三条上限改小 '
      + '（`READ_LIMIT` / `READ_MAX_BYTES` / `READ_MAX_LINE_LENGTH`）⇒ 一册读不全而工具不报错，'
      + '模型拿到的是截断的正文。',
    run() {
      const file = join(PKG('dsh-tool-fs'), 'lib/index.js')
      const text = readIfPresent(file)
      if (text === undefined) return { status: FAIL, detail: `读不到 ${file}（宿主换了这颗文件口包？账本 L29 与根侧名单、角色 allow 清单要一起改）` }
      const checks = [
        ['read 回执仍带 `<path>` 包装（readEnvelopeChars 按它算预算）', /<path>/, text, file],
        ['read 回执仍带 `<content>` 包装（同上）', /<content>/, text, file],
        ['行数上限常量仍在（一册读不全的隐性截断层）', /READ_LIMIT/, text, file],
        ['单行长度上限常量仍在', /READ_MAX_LINE_LENGTH/, text, file],
        ['字节上限常量仍在', /READ_MAX_BYTES/, text, file],
      ]
      const missing = checks.filter(([, pattern, source]) => !pattern.test(source))
        .map(([label, , , source]) => `${label}（${source}）`)
      const renamed = ['read', 'write', 'edit', 'read_image']
        .filter((name) => !new RegExp(`name: ["']${name}["']`).test(text))
      if (renamed.length) missing.push(`工具名 ${renamed.join(' / ')} 不再在这颗包里按原名注册（${file}）`)
      return missing.length === 0
        ? { status: PASS, detail: '四颗工具名、read 的 <path>/<content> 包络与三条读取上限都仍在' }
        : { status: FAIL, detail: `宿主文件口契约变了：${missing.join(' / ')}（见账本 L29；改本仓名单与包络建模，不要改探针）` }
    },
  },
  {
    id: 'L30',
    title: '框架并发池的分类器契约：`ToolDefinition.isConcurrencySafe?(args)` —— **只有严格返回 `true` 才判 parallel**，未声明 / 非 true / 抛错 / 工具不可见一律 exclusive（fail-closed）；0.3 起调度器在 `dsh-tools/src/pipeline.ts` + `batch.ts`，池默认 10',
    why: '`docs/dev/data-roles.md` §1.1 把整条"省往返"路线押在这一个判定上：不合并多份结果、不做 digest 与裁剪阶梯，'
      + '而是让模型在同一条消息里发多个调用、由框架放进有界并发池。消费这条的三处都在本仓'
      + '（`describe_dataset`、`list_capabilities`、`describe_capability`），而 `request_data` 刻意**不**声明'
      + '——Hub 的执行器是 FIFO 串行，上游节流与 in-flight 合并都建立在"一次执行一条"上。四种漂移都静默：'
      + '① 字段改名（换成 `concurrency` 之类）⇒ `executionMode()` 读不到我们裸 definition 上的声明，'
      + '三处纯读工具退回串行，一次多能力任务的往返从 1 变 N，没有任何报错；② 语义从"默认 exclusive"'
      + '翻成"默认 parallel"⇒ 没声明的 `request_data` 会并行起来，FTShare 10 QPS / Fuyao 节流地板这类'
      + '按串行写的约束当场失效；③ 严格 `=== true` 放宽成 truthy ⇒ 返回值形状一改， exclusive 变成 parallel'
      + '（方向与 ① 相反，同样静默）；④ 池上限降到 1 ⇒ "一条消息发 N 个"退化回串行，而 skill 里的纪律'
      + '还在教模型那么发。真机回证 **2026-10-16 已补上**：一次性 headless 探针（两颗除声明与否外逐字相同的'
      + '假工具、各挂 700 毫秒）跑三种批次——已声明三颗在 1 毫秒内一起派发、整批 706 毫秒；未声明三颗严格 '
      + 'call→result 交替、整批 1426 毫秒；混发三条各自独占、整批 2116 毫秒（池在第一颗未声明的调用处断开）。'
      + '0.1.5-rc.1 的 `executionMode` 源码与今天同为 fail-closed，所以默认串行这条不是本版才有的行为。',
    run() {
      const pipelineFile = join(PKG('dsh-tools'), 'src/pipeline.ts')
      const pipeline = readIfPresent(pipelineFile)
      if (pipeline === undefined) return { status: FAIL, detail: `读不到 ${pipelineFile}（0.2.2 把调度器拆出了 index.js）` }
      const batchFile = join(PKG('dsh-tools'), 'src/batch.ts')
      const batch = readIfPresent(batchFile)
      if (batch === undefined) return { status: FAIL, detail: `读不到 ${batchFile}` }
      const typesFile = join(PKG('dsh-tools'), 'lib/types/contracts.d.ts')
      const types = readIfPresent(typesFile)
      if (types === undefined) return { status: FAIL, detail: `读不到 ${typesFile}` }
      const nativeFile = join(PKG('dsh-tool-registry-native'), 'src/index.ts')
      const native = readIfPresent(nativeFile)
      if (native === undefined) return { status: FAIL, detail: `读不到 ${nativeFile}` }
      const ptcSourceFile = join(PKG('dsh-tool-registry-ptc'), 'src/config.ts')
      const ptcSource = readIfPresent(ptcSourceFile)
      if (ptcSource === undefined) return { status: FAIL, detail: `读不到 ${ptcSourceFile}` }
      const checks = [
        ['ToolDefinition 仍带这条可选并发声明', /isConcurrencySafe\?\(args: unknown\): boolean;/, types, typesFile],
        ['未声明就是 exclusive（fail-closed 的方向：默认串行）', /if \(!tool\?\.isConcurrencySafe\) return \{ kind: 'exclusive' \}/, pipeline, pipelineFile],
        ['仍然只有严格 === true 才判 parallel', /return concurrencySafe === true \? \{ kind: 'parallel' \} : \{ kind: 'exclusive' \}/, pipeline, pipelineFile],
        ['分类器抛错回落 exclusive（不吞成 parallel）', /catch \{[\s\S]{0,180}?return \{ kind: 'exclusive' \}/, pipeline, pipelineFile],
        ['exclusive 是单条 barrier，parallel 才能凑进并发池', /mode === 'parallel' \? planned\.slice\(next\) : \[first\]/, batch, batchFile],
        ['池的启动门仍然是 inFlight.size < 上限', /inFlight\.size < maxParallelToolCalls/, batch, batchFile],
        ['批量上限缺省时回落 DEFAULT_MAX_PARALLEL_TOOL_CALLS（=10）', /maxParallelToolCalls \?\? DEFAULT_MAX_PARALLEL_TOOL_CALLS/, batch, batchFile],
        ['native root registry 仍通过 ctx.tools.setRoot 安装（rc.3 起支持可选 config.allow，默认路径仍直接装 root）',
          /const root = new NativeToolRegistry\(\)[\s\S]{0,200}?ctx\.tools\.setRoot\(root\)/, native, nativeFile],
        ['PTC 根注册表默认并发上限仍是 10', /maxParallelSubCalls: z\.natural\(\)\.min\(1\)\.default\(10\)/, ptcSource, ptcSourceFile],
      ]
      const missing = checks.filter(([, pattern, source]) => !pattern.test(source))
        .map(([label, , , source]) => `${label}（${source}）`)
      return missing.length === 0
        ? { status: PASS, detail: '并发分类器仍是"严格 true 才 parallel、其余 fail-closed"，池默认上限 10，native root 经 setRoot 安装' }
        : { status: FAIL, detail: `框架并发池契约变了：${missing.join(' / ')}（见账本 L30；改本仓的并发声明与 skill 纪律，不要改探针）` }
    },
  },
  {
    id: 'L31',
    title: '委派行 Config 的**闭集**（`dsh-tool-subagent`）：provider / toolName / modelSelection / modelDiscovery / agentOptions / agentPreset / allowedAgentPresets / maxDepth，且 agentPreset 押在 agent-presets 服务与 provider 能力上',
    why: '0.2.1 迁移的直接教训：persona 与 toolFilter 从这颗 Config 移出后，**旧键不会报错、只会被 zod 静默剥掉**'
      + '（L12 当时是绿的，装配却已经在按 0.2.0 的形状写）。preset 里每颗委派行都靠 `agentPreset` 指向角色 preset，'
      + '角色 preset 的名字与 `ROLE_PRESET_IDS` 同字——这三处（Config 键闭集、agent-presets 服务、provider 的'
      + ' agentPreset 能力）任一漂移，症状都是"委派行还在、选不到角色"或"孩子拿到父级整张工具表"。'
      + '0.2.2 把 `modelSelectionSettings` 拆成 `modelSelection` + `modelDiscovery`；旧键同样被 zod 静默剥掉。',
    run() {
      const file = join(PKG('dsh-tool-subagent'), 'lib/index.js')
      const text = readIfPresent(file)
      if (text === undefined) return { status: FAIL, detail: `读不到 ${file}（宿主换了这颗委派工具包？账本 L31 要跟着改）` }
      const checks = [
        ['Config 仍收 provider / toolName / modelSelection / modelDiscovery / agentOptions', /const Config = z\.object\(\{\s*provider: z\.string\(\)\.required\(\),\s*toolName: z\.string\(\)\.default\("subagent"\),\s*modelSelection: z\.boolean\(\)\.default\(false\),\s*modelDiscovery: z\.boolean\(\)\.default\(false\),\s*agentOptions: z\.object\(/, text, file],
        ['agentPreset / allowedAgentPresets 仍是字符串型（角色 preset 的选法）', /agentPreset: z\.string\(\)\.min\(1\),\s*allowedAgentPresets: z\.array\(z\.string\(\)\.min\(1\)\)\.min\(1\)/, text, file],
        ['maxDepth 仍接受自然数或 "provider-managed"', /maxDepth: z\.union\(\[z\.natural\(\)\.max\(Number\.MAX_SAFE_INTEGER\), z\.const\("provider-managed"\)\]/, text, file],
        ['allowedAgentPresets 必须包含 agentPreset（两份名单的一致性由它自己拦）', /agentPreset must be included in allowedAgentPresets/, text, file],
        ['选角色押在 agent-presets 服务上（服务缺席即抛错，不静默降级）', /agent preset selection requires the agent-presets service/, text, file],
        ['provider 不支持独立选角色时抛错（fork 后端继承父上下文）', /does not support independent agent preset selection/, text, file],
      ]
      const missing = checks.filter(([, pattern, source]) => !pattern.test(source))
        .map(([label, , , source]) => `${label}（${source}）`)
      return missing.length === 0
        ? { status: PASS, detail: '委派行 Config 闭集与 agentPreset 的三道前置校验都仍在（persona / toolFilter 的拒绝面见 L12）' }
        : { status: FAIL, detail: `委派行的 Config 契约变了：${missing.join(' / ')}（见账本 L31；改 preset 与 role-tool-policy，不要改探针）` }
    },
  },
  {
    id: 'L32',
    title: '人设绑定的两个时机：委派 child 在创建时 composeFrom，手开会话在 agent/created **之后** select → recompose → append',
    why: '本仓一切按人设的判据都在**调用期**现读 composedPreset(exec.agent.ctx)，三颗身份闸门全局装在插件 ctx 上，'
      + '不挂在 agent/created 上——依据就是这个时机差：手选 preset 的会话是先建 Agent、后换人设，created 那一刻读到的还是创建默认值。'
      + '2026-10-19 真机实测：装在 created 上的 `ocr` url 形态闸门对手开 Capital 一次都没触发（同一进程里被委派的 web_retriever 正常）。'
      + '上游若把 select 挪到 created 之前，"按 agent 装闸门"重新变得可行；若改成重建 Agent（先 dispose 再 created），'
      + 'L12 那两处 restrict 会拿到已死的 ctx——两种漂移都要求重判安装位置，所以钉顺序而不是只钉名字。',
    run() {
      const file = join(PKG('dsh-agent-preset-registry'), 'lib/index.js')
      const text = readIfPresent(file)
      if (text === undefined) return { status: FAIL, detail: `读不到 ${file}` }
      const checks = [
        ['委派子 Agent 在创建时并入父的 revision（这一支的 created 时机是"身份已定"）', /composeFrom\(ctx, parent\) \{[\s\S]{0,520}this\.join\(ctx, key, generation\)/, text, file],
        ['手开走 select(agent, agentPreset)：入参是一个已建好的 Agent（有 .ctx / .session / .id）', /async select\(agent, agentPreset\) \{[\s\S]{0,900}agent\.session\.append\("agent-preset\/selected"/, text, file],
        ['⛔ 顺序：recompose(agent.ctx) 在 append("agent-preset/selected") 之前（即 created 之后身份才落定）', /await this\.recompose\(agent\.ctx, agentPreset\);[\s\S]{0,120}agent\.session\.append\("agent-preset\/selected"/, text, file],
        ['recompose 的实体 = mount + 广播 tools/change（工具面真的换掉了）', /async recompose\(ctx, id\) \{[\s\S]{0,200}this\.owner\.emit\("tools\/change"\)/, text, file],
        ['读当前身份的唯一口径 composedPreset(ctx)（本仓 preset-claim 依赖它）', /composedPreset\(ctx\) \{[\s\S]{0,120}return this\.generationFor\(ctx\)\?\.mount\.presetId/, text, file],
        ['会话 header 只是**起始** preset，当前值靠该事件推进（投影 init / apply 两份口径不同）', /key: "agentPreset",[\s\S]{0,240}init: \(header\) => header\.agentPreset \?\? null,[\s\S]{0,120}event\.type === "agent-preset\/selected"/, text, file],
      ]
      const missing = checks.filter(([, pattern, source]) => !pattern.test(source))
        .map(([label, , , source]) => `${label}（${source}）`)
      return missing.length === 0
        ? { status: PASS, detail: '人设绑定时机未变：委派=创建期、手开=created 之后 ⇒ 身份判据只能现读、闸门只能全局装' }
        : { status: FAIL, detail: `人设绑定的时机变了：${missing.join(' / ')}（见账本 L32；先重判三颗 guard 的安装位置，再动探针）` }
    },
  },
  {
    id: 'L33',
    title: 'Cordis 服务解析的不对称：`ctx.<name>` 抛错，`ctx.get(name)` 静默返回 undefined（host 平面行必须声明 inject）',
    why: 'capital-policy 是 host 平面行，它要 `tools.guard()` 面来装三颗身份闸门。这条不对称意味着'
      + '**不声明 inject 时装配不会失败**：属性访问抛错被我们的 try/catch 吞掉、`get` 直接给 undefined，'
      + '于是闸门"装了但不在场"，零报错。2026-10-15 的 fs 写口 guard 就是这么静默空转了 4 天'
      + '（被 tool-fs 的行级 write:false 掩护住），2026-10-19 才由三条真机测试暴露。'
      + '上游若把 `get` 也改成抛错，或让属性访问静默返回 undefined，我们这条依赖（"声明 inject + 读不到就 warn"）都要重判。',
    run() {
      const file = join(PKG('cordis'), 'lib/index.js')
      const text = readIfPresent(file)
      if (text === undefined) return { status: FAIL, detail: `读不到 ${file}` }
      const checks = [
        ['属性访问未 inject ⇒ 抛错', /cannot get property "\$\{name\}" without inject/, text, file],
        ['非 runtime fiber 走 `reflect.get(name, false)` ⇒ 返回 undefined，不抛错', /return ctx\.reflect\.get\(name, false\)/, text, file],
        ['required 服务在 inactive context 里才是响亮错误（另一种方向，别混为一说）', /cannot get required service/, text, file],
        ['关联服务键按冒号归一化（Cordis 4.3 remote:<ns> 等）', /normalizeServiceName\(prop\)/, text, file],
      ]
      const missing = checks.filter(([, pattern, source]) => !pattern.test(source))
        .map(([label, , , source]) => `${label}（${source}）`)
      return missing.length === 0
        ? { status: PASS, detail: '两种失败方向都在（属性抛错 / get 静默 undefined）⇒ host 平面行必须声明 inject，读不到服务要 warn' }
        : { status: FAIL, detail: `Cordis 服务解析的失败方向变了：${missing.join(' / ')}（见账本 L33；先检查 capital-policy 的 inject 与三颗 guard 的 warn，再动探针）` }
    },
  },
  {
    id: 'L34',
    title: '`agent/assistant-stream` 的终端 finish 帧先于 `assistant/message` 落盘（收尾交付的写入时机）',
    why: '图表交付事件必须写在收尾 assistant 消息**之前**，否则客户端 `presentedForClosing` 不重放。'
      + '唯一同时满足"知道这轮是纯文本收尾（finish=stop、无 tool-call）"和"消息还没 append"的位置，就是流式终端帧。'
      + '事件改名、finish 形状变化、或消息改到流结束前 append，都会让交付卡静默落空或留在被折叠的中间轮。',
    run() {
      const agentTypesFile = join(PKG('dsh-agent'), 'lib/types/runtime-types.d.ts')
      const agentTypes = readIfPresent(agentTypesFile)
      if (agentTypes === undefined) return { status: FAIL, detail: `读不到 ${agentTypesFile}` }
      const llmTypesFile = join(PKG('dsh-llm'), 'lib/types/types.d.ts')
      const llmTypes = readIfPresent(llmTypesFile)
      if (llmTypes === undefined) return { status: FAIL, detail: `读不到 ${llmTypesFile}` }
      const loopFile = join(PKG('dsh-agent-loop'), 'lib/index.js')
      const loop = readIfPresent(loopFile)
      if (loop === undefined) return { status: FAIL, detail: `读不到 ${loopFile}` }
      const checks = [
        ['agent/assistant-stream 仍是公开事件', /'agent\/assistant-stream'/, agentTypes, agentTypesFile],
        ['终端帧携带 finish.reason', /type: 'finish'[\s\S]{0,200}?reason: FinishReason/, llmTypes, llmTypesFile],
        ['finish reason 里有 stop', /'stop': \{[\s\S]{0,40}?kind: 'stop'/, llmTypes, llmTypesFile],
        ['流循环在消息 settle 之前跑完（live.push 在 for-await 内）', /for await \(const chunk of stream\) \{[\s\S]{0,500}?live\.push\(chunk\)/, loop, loopFile],
        ['assistant/message 在流消费之后才 append', /for await \(const chunk of stream\)[\s\S]{0,6000}?live\.settle\("assistant\/message"/, loop, loopFile],
      ]
      const missing = checks.filter(([, pattern, source]) => !pattern.test(source))
        .map(([label, , , source]) => `${label}（${source}）`)
      return missing.length === 0
        ? { status: PASS, detail: 'assistant-stream 终端帧仍在消息落盘之前 ⇒ 收尾交付可以在消息之前同步写入' }
        : { status: FAIL, detail: `收尾交付的写入时机变了：${missing.join(' / ')}（见账本 L34；要么改交付触发点，要么改探针，先别发版）` }
    },
  },
  {
    id: 'L35',
    title: 'PTC：preset 级根注册表行 + 宿主 ptc-runtime + run_code / SDK 契约',
    why: 'data_junior 的唯一执行面是 run_code：0.3 把 executor 包改名为 `dsh-tool-registry-ptc`，'
      + 'preset 直接挂这颗根注册表行（`setExecutor` 已删除，改由 `ctx.tools.setRoot` 选根）；'
      + '行按 preset scope 安装，runtime 必须由宿主提供。根注册表被改成 composition-wide、'
      + 'runtime 行被移出 dsh-base、run_code 名字/并发池/绑定 agent 任一处漂移，症状都不是报错，'
      + '而是 junior 拿不到 run_code、或嵌套工具调用绕过原有授权与并发语义。'
      + 'tool-skill 的 canonical value 仍必须是对象（PTC 程序拿到的是对象，不是原生 render 出来的 <skill_content>）；'
      + '子 Agent 的具名身份与 send_message 词汇由 L38 单独探测。',
    run() {
      const ptcSourceFile = join(PKG('dsh-tool-registry-ptc'), 'src/index.ts')
      const ptc = readIfPresent(ptcSourceFile)
      if (ptc === undefined) return { status: FAIL, detail: `读不到 ${ptcSourceFile}` }
      const ptcMainFile = join(PKG('dsh-tool-registry-ptc'), 'src/ptc.ts')
      const ptcMain = readIfPresent(ptcMainFile)
      if (ptcMain === undefined) return { status: FAIL, detail: `读不到 ${ptcMainFile}` }
      const ptcConfigFile = join(PKG('dsh-tool-registry-ptc'), 'src/config.ts')
      const ptcConfig = readIfPresent(ptcConfigFile)
      if (ptcConfig === undefined) return { status: FAIL, detail: `读不到 ${ptcConfigFile}` }
      const ptcTypesFile = join(PKG('dsh-tool-registry-ptc'), 'lib/types/index.d.ts')
      const ptcTypes = readIfPresent(ptcTypesFile)
      if (ptcTypes === undefined) return { status: FAIL, detail: `读不到 ${ptcTypesFile}` }
      const tsTypesFile = join(PKG('dsh-tool-registry-ptc'), 'src/ts-types.ts')
      const tsTypes = readIfPresent(tsTypesFile)
      if (tsTypes === undefined) return { status: FAIL, detail: `读不到 ${tsTypesFile}` }
      const basePatchFile = join(PKG('dsh-base'), 'cordis.patch.yml')
      const basePatch = readIfPresent(basePatchFile)
      if (basePatch === undefined) return { status: FAIL, detail: `读不到 ${basePatchFile}` }
      const runtimeReadmeFile = join(PKG('dsh-ptc-runtime-node'), 'README.md')
      const runtimeReadme = readIfPresent(runtimeReadmeFile)
      if (runtimeReadme === undefined) return { status: FAIL, detail: `读不到 ${runtimeReadmeFile}` }
      const toolsFile = join(PKG('dsh-tools'), 'lib/index.js')
      const tools = readIfPresent(toolsFile)
      if (tools === undefined) return { status: FAIL, detail: `读不到 ${toolsFile}` }
      const sharedFile = join(PKG('dsh-tools'), 'lib', readdirSync(join(PKG('dsh-tools'), 'lib')).find((name) => /^shared-.*\.js$/.test(name)) ?? 'shared-missing.js')
      const shared = readIfPresent(sharedFile)
      if (shared === undefined) return { status: FAIL, detail: `读不到 dsh-tools 的 shared-*.js（0.2.2 把共享校验拆进带哈希的 chunk）` }
      const skillFile = join(PKG('dsh-tool-skill'), 'lib/index.js')
      const skill = readIfPresent(skillFile)
      if (skill === undefined) return { status: FAIL, detail: `读不到 ${skillFile}` }
      const checks = [
        ['root registry 仍等 tools / systemPrompt / ptcRuntime 三个服务', /export const inject = \['tools', 'systemPrompt', 'ptcRuntime'\]/, ptc, ptcSourceFile],
        ['0.3 由 PtcToolRegistry.mountRoot() + ctx.tools.setRoot 选根', /new PtcToolRegistry\(ctx, \{[\s\S]{0,160}?\}\)\.mountRoot\(\)/, ptc, ptcSourceFile],
        ['PtcToolRegistry 仍导出', /export declare class PtcToolRegistry/, ptcTypes, ptcTypesFile],
        ['PTC 并发池配置默认仍是 10', /maxParallelSubCalls: z\.natural\(\)\.min\(1\)\.default\(10\)/, ptcConfig, ptcConfigFile],
        ['dsh-base 仍挂宿主 ptc-runtime 行', /- id: ptc-runtime[\s\S]{0,120}name: '@deepseek-ai\/dsh-ptc-runtime-node'/, basePatch, basePatchFile],
        ['runtime 恒为 scoped-repl（0.4 移除 executionMode 等多模式键）', /The runtime uses `scoped-repl` \(`retainsState: true`\) for every program/, runtimeReadme, runtimeReadmeFile],
        ['runtime 默认 120s / 上限 600s', /\| `timeoutMs` \| `120,000` \|[\s\S]{0,200}\| `maxTimeoutMs` \| `600,000` \|/, runtimeReadme, runtimeReadmeFile],
        ['run_code 仍是保留传输名', /const RUN_CODE_NAME = "run_code";/, shared, sharedFile],
        ['registry 仍暴露 setRoot（根注册表安装入口）', /setRoot\(registry\) \{/, tools, toolsFile],
        ['嵌套绑定仍带 agent: exec.agent', /agent: exec\.agent/, ptcMain, ptcMainFile],
        ['SDK 仍渲染工具 description（collapseProse）', /const description = collapseProse\(schema\.description\)/, tsTypes, tsTypesFile],
        ['SDK 仍渲染参数 description（docLines(prop.description, …)）', /for \(const line of docLines\(prop\.description, frame\.indent \+ 1\)\)/, tsTypes, tsTypesFile],
        ['可见 bash 时注入 tools.bash 示例', /renderBashExample\(sorted\)/, tsTypes, tsTypesFile],
        ['skill 的 canonical value 仍有 content', /content: skill\.content/, skill, skillFile],
        ['skill 的 native render 仍是 renderSkillContent', /text: renderSkillContent\(value\)/, skill, skillFile],
      ]
      const missing = checks.filter(([, pattern, source]) => !pattern.test(source))
        .map(([label, , , source]) => `${label}（${source}）`)
      return missing.length === 0
        ? { status: PASS, detail: '根注册表行按 preset、runtime 在宿主、run_code/SDK/skill 契约未变' }
        : { status: FAIL, detail: `PTC 契约漂移：${missing.join(' / ')}（见账本 L35；先重判 junior 的执行面，再动 preset）` }
    },
  },
  {
    id: 'L36',
    title: '子 Agent 等待面：waitForTreeWork + live inbox / status + agent/inbox/inserted',
    why: 'wait_for_agents 在工具调用里等整棵子树，同时靠 inbox 插入事件提前处理 relay；'
      + '0.2.2 把 waitForChildren 改名为 waitForTreeWork，inbox/status 投影或 agent-message / '
      + 'subagent-settled 源类型任一改名，症状都不是报错：工具会退回“每条回执各开一轮”，'
      + '或把结算通知当成新消息唤醒。',
    run() {
      const subTypesFile = join(PKG('dsh-subagent'), 'lib/types/index.d.ts')
      const subTypes = readIfPresent(subTypesFile)
      if (subTypes === undefined) return { status: FAIL, detail: `读不到 ${subTypesFile}` }
      const subJsFile = join(PKG('dsh-subagent'), 'lib/index.js')
      const subJs = readIfPresent(subJsFile)
      if (subJs === undefined) return { status: FAIL, detail: `读不到 ${subJsFile}` }
      const agentTypesFile = join(PKG('dsh-agent'), 'lib/types/runtime-types.d.ts')
      const agentTypes = readIfPresent(agentTypesFile)
      if (agentTypes === undefined) return { status: FAIL, detail: `读不到 ${agentTypesFile}` }
      const continuationFile = join(PKG('dsh-subagent'), 'lib/types/continuation-messages.js')
      const continuation = readIfPresent(continuationFile)
      if (continuation === undefined) return { status: FAIL, detail: `读不到 ${continuationFile}` }
      const checks = [
        ['waitForTreeWork(root: Agent): Promise<boolean>', /waitForTreeWork\(root: Agent\): Promise<boolean>;/, subTypes, subTypesFile],
        ['waitForTreeWork 仍对 local child 调 whenIdle', /async waitForTreeWork\(root\)[\s\S]{0,900}?item\.handle\.agent\.whenIdle\(\)/, subJs, subJsFile],
        ['空闲子树的 result / poke 仍被等待', /Promise\.race\(\[item\.result\.promise\.catch[\s\S]{0,160}?item\.poke\.promise/, subJs, subJsFile],
        ['Agent.inbox 仍在', /readonly inbox: Inbox;/, agentTypes, agentTypesFile],
        ['Agent.inbox.nextTurn 仍在', /readonly nextTurn: readonly UserMessage\[\];/, agentTypes, agentTypesFile],
        ['Agent.inbox.nextStep 仍在', /readonly nextStep: readonly UserMessage\[\];/, agentTypes, agentTypesFile],
        ['Agent.status 仍在', /readonly status: AgentStatus;/, agentTypes, agentTypesFile],
        ['agent/inbox/inserted 仍是公开事件', /'agent\/inbox\/inserted'/, agentTypes, agentTypesFile],
        ['agent-message 源类型仍在', /kind: 'agent-message'/, continuation, continuationFile],
        ['subagent-settled 源类型仍在', /kind: 'subagent-settled'/, continuation, continuationFile],
      ]
      const missing = checks.filter(([, pattern, source]) => !pattern.test(source))
        .map(([label, , , source]) => `${label}（${source}）`)
      return missing.length === 0
        ? { status: PASS, detail: 'waitForTreeWork / live inbox / status / relay 与结算源类型都还在' }
        : { status: FAIL, detail: `子 Agent 等待面变了：${missing.join(' / ')}（见账本 L36；先改 wait_for_agents，不要改探针）` }
    },
  },
  {
    id: 'L37',
    title: 'cap-automation 执行面：profileContext / sessionController.create·resolveAgent·prompt·rename / workspaceRegistry（工作区环境 v3）/ sessionQuery.readSession / subagents.drainDescendants / agents.list',
    why: '投研自动化每次运行新建 session、按 profile 派生数据归属、按用户选择加入 workspace、取消整棵运行子树；'
      + '0.4 的 workspace 存储域升到 v3：Workspace 不再有 path/status()，改由 defaultEnvironmentId + environments.mainDirectory() 取目录，'
      + '并在 Automation 侧用 fs.stat 校验可用性；sessionQuery.readSession 仍是运行摘要取正文的读取面；这些接口改名会让任务静默不跑、'
      + '工作区目录消失或取消后遗留子 Agent。',
    run() {
      const profileFile = join(PKG('dsh-app-boot'), 'lib/types/profile-context.d.ts')
      const sessionFile = join(PKG('dsh-api-session-controller'), 'lib/types/index.d.ts')
      const sessionTypesFile = join(PKG('dsh-api-session-controller'), 'lib/types/types.d.ts')
      const workspaceFile = join(PKG('dsh-workspace'), 'lib/types/index.d.ts')
      const workspaceEntityFile = join(PKG('dsh-workspace'), 'lib/types/entity.d.ts')
      const workspaceTypesFile = join(PKG('dsh-workspace'), 'lib/types/types.d.ts')
      const sessionQueryFile = join(PKG('dsh-session-query'), 'lib/types/index.d.ts')
      const basePatchFile = join(PKG('dsh-base'), 'cordis.patch.yml')
      const subFile = join(PKG('dsh-subagent'), 'lib/types/index.d.ts')
      const agentFile = join(PKG('dsh-agent'), 'lib/types/index.d.ts')
      const profile = readIfPresent(profileFile) ?? ''
      const session = readIfPresent(sessionFile) ?? ''
      const sessionTypes = readIfPresent(sessionTypesFile) ?? ''
      const workspace = readIfPresent(workspaceFile) ?? ''
      const workspaceEntity = readIfPresent(workspaceEntityFile) ?? ''
      const workspaceTypes = readIfPresent(workspaceTypesFile) ?? ''
      const sessionQuery = readIfPresent(sessionQueryFile) ?? ''
      const basePatch = readIfPresent(basePatchFile) ?? ''
      const sub = readIfPresent(subFile) ?? ''
      const agent = readIfPresent(agentFile) ?? ''
      const checks = [
        ['ProfileContext.name', /readonly name: string;/, profile, profileFile],
        ['ProfileContext.dir', /readonly dir: string;/, profile, profileFile],
        ['ProfileContext.home', /readonly home: string;/, profile, profileFile],
        ['SessionCreateRequest.workspaceId', /readonly workspaceId\?: WorkspaceId;/, sessionTypes, sessionTypesFile],
        ['SessionController.create', /create\(request: SessionCreateRequest\): Promise<SessionCreateValue>/, session, sessionFile],
        ['SessionController.resolveAgent', /resolveAgent\(sessionId: SessionId\): Promise<ApiSessionAgentResult>/, session, sessionFile],
        ['SessionController.prompt', /prompt\(request: SessionPromptRequest, signal: AbortSignal\): Promise<SessionPromptValue>/, session, sessionFile],
        ['SessionController.rename', /rename\(request: SessionRenameRequest\): Promise<SessionRenameValue>/, session, sessionFile],
        ['WorkspaceRegistry.create', /create\(path: string, title\?: string\): Promise<Workspace>;/, workspace, workspaceFile],
        ['WorkspaceRegistry.get', /get\(id: WorkspaceId\): Workspace \| undefined;/, workspace, workspaceFile],
        ['WorkspaceRegistry.list', /list\(\): Workspace\[\];/, workspace, workspaceFile],
        ['WorkspaceRegistry.environments', /readonly environments: EnvironmentStore;/, workspace, workspaceFile],
        ['WorkspaceRegistry.resolveByPath', /resolveByPath\(path: string\): Promise<Workspace \| undefined>;/, workspace, workspaceFile],
        ['Workspace.attachSession', /attachSession\(sessionId: SessionId\): Promise<void>;/, workspaceEntity, workspaceEntityFile],
        ['Workspace.defaultEnvironmentId（0.4 工作区环境 v3）', /readonly defaultEnvironmentId: EnvironmentId;/, workspaceTypes, workspaceTypesFile],
        ['EnvironmentStore.mainDirectory', /mainDirectory\(id: EnvironmentId\): string;/, workspaceTypes, workspaceTypesFile],
        ['EnvironmentStore.setResources', /setResources\(id: EnvironmentId, resources: readonly EnvironmentResource\[\]\): Promise<Environment>;/, workspaceTypes, workspaceTypesFile],
        ['SessionQueryEngine.readSession（自动化摘要读取会话答案）', /readSession\(sessionId: SessionId\): Promise<SessionLogSnapshot>;/, sessionQuery, sessionQueryFile],
        ['dsh-base 仍挂 session-query-sqlite（openAt: never）', /- id: session-query-sqlite[\s\S]{0,160}name: '@deepseek-ai\/dsh-session-query-sqlite'[\s\S]{0,160}openAt: never/, basePatch, basePatchFile],
        ['SubagentRuntime.drainDescendants', /drainDescendants\(parents: readonly Agent\[\]\): Promise<void>/, sub, subFile],
        ['AgentRegistry.list', /list\(\): Agent\[\];/, agent, agentFile],
      ]
      const missing = checks.filter(([, pattern, source]) => !pattern.test(source))
        .map(([label, , , source]) => `${label}（${source}）`)
      if (/status\(\): Promise<'ok' \| 'missing-dir'>;/.test(workspaceEntity)) {
        missing.push(`Workspace.status 仍存在（${workspaceEntityFile}；0.4 已移除，改为调用方检查环境主目录）`)
      }
      return missing.length === 0
        ? { status: PASS, detail: 'profileContext 三字段、sessionController 四方法、workspaceRegistry 环境选择面、sessionQuery.readSession、drainDescendants 与 agents.list 都仍在' }
        : { status: FAIL, detail: `投研自动化执行面变了：${missing.join(' / ')}（见账本 L37；先改 automation/，不要改探针）` }
    },
  },
  {
    id: 'L38',
    title: '具名控制面：list_agents 整树 / send_message.agent / 创建 name / interrupt 开关 / wait_agent',
    why: '0.2.2 把控制词汇从 session id 换成树内名字：list_agents 无参返回整棵树，send_message 必填 agent，'
      + '创建工具回执是 name，interrupt_agent 由 Config.interrupt 控制，wait_agent 只返回 { timedOut }。'
      + '旧 agent_id / scope=children 不会报错，只会被静默忽略并返回错形状——模型随后按旧词汇派发，'
      + '每一次 send_message 都失败。',
    run() {
      const controlFile = join(PKG('dsh-tool-subagent-control'), 'lib/index.js')
      const control = readIfPresent(controlFile)
      if (control === undefined) return { status: FAIL, detail: `读不到 ${controlFile}` }
      const creationFile = join(PKG('dsh-tool-subagent'), 'lib/index.js')
      const creation = readIfPresent(creationFile)
      if (creation === undefined) return { status: FAIL, detail: `读不到 ${creationFile}` }
      const checks = [
        ['list_agents 仍无参数', /name: \"list_agents\"[\s\S]{0,5000}?parameters: \{\}/, control, controlFile],
        ['list_agents 行含 name / status / description', /name: \{[\s\S]{0,240}?status: \{[\s\S]{0,240}?description:/, control, controlFile],
        ['send_message 必填 agent', /name: "send_message"[\s\S]{0,900}?agent: \{[\s\S]{0,120}?required: true/, control, controlFile],
        ['send_message 输出 messageId', /messageId: \{[\s\S]{0,80}?required: true/, control, controlFile],
        ['interrupt_agent 由 Config.interrupt 控制', /interrupt: z\.boolean\(\)\.default\(true\)/, control, controlFile],
        ['wait_agent 收 timeout_ms、回 { timedOut }', /name: "wait_agent"[\s\S]{0,900}?timeout_ms:[\s\S]{0,900}?timedOut/, control, controlFile],
        ['身份提示仍给 root = lead', /The root agent of your collaboration tree is[\s\S]{0,120}?ROOT_AGENT_NAME/, control, controlFile],
        ['身份提示仍写 send_message({ agent })', /send_message\(\{ agent: \\\"<agent-name>\\\", message: \\\"\.\.\.\\\" \}\)/, control, controlFile],
        ['身份提示仍写 list_agents({})', /list_agents\(\{\}\)/, control, controlFile],
        ['创建工具接受可选 name', /name: \{[\s\S]{0,220}?Optional short name for the subagent/, creation, creationFile],
        ['创建回执是 activation + name', /kind: "activation"[\s\S]{0,120}?name:/, creation, creationFile],
        ['创建渲染文本是 started subagent', /started subagent/, creation, creationFile],
      ]
      const missing = checks.filter(([, pattern, source]) => !pattern.test(source))
        .map(([label, , , source]) => `${label}（${source}）`)
      return missing.length === 0
        ? { status: PASS, detail: 'list_agents 整树 / send_message.agent / 创建 name / interrupt / wait_agent 词汇都仍在' }
        : { status: FAIL, detail: `子 Agent 控制词汇变了：${missing.join(' / ')}（见账本 L38；先改 persona/skill 与控制面，不要改探针）` }
    },
  },
  {
    id: 'L39',
    title: 'Team 面：dsh-base 默认挂 agent-team / tool-agent-team；Capital 保留行、deny 四个 team_task_*',
    why: '0.2.2 把 Agent Team 变成 dsh-base 的默认行，默认关闭但会话可开关。Capital 的委派清单建模的是'
      + ' DatasetRef / profile_ref / chart_ref / task_id，不是 Team 任务板；Team 工具一旦进入根或角色工具面，'
      + '模型会把 team_task_* 当成第二套委派清单。我们保留 host 行（别的模式可用），在 Capital 根与所有角色上'
      + '按名 deny。注意 team:policy 是宿主的 prompt section，name deny 去不掉；Capital 字样与纪律明确忽略它。',
    run() {
      const basePatchFile = join(PKG('dsh-base'), 'cordis.patch.yml')
      const basePatch = readIfPresent(basePatchFile)
      if (basePatch === undefined) return { status: FAIL, detail: `读不到 ${basePatchFile}` }
      const teamFile = join(PKG('dsh-agent-team'), 'lib/index.js')
      const team = readIfPresent(teamFile)
      if (team === undefined) return { status: FAIL, detail: `读不到 ${teamFile}` }
      const toolTeamFile = join(PKG('dsh-tool-agent-team'), 'lib/index.js')
      const toolTeam = readIfPresent(toolTeamFile)
      if (toolTeam === undefined) return { status: FAIL, detail: `读不到 ${toolTeamFile}` }
      const rootPolicy = readIfPresent(join(ROOT, 'src', 'agents', 'root-tool-policy.ts'))
      if (rootPolicy === undefined) return { status: FAIL, detail: '读不到 src/agents/root-tool-policy.ts' }
      const rolePolicy = readIfPresent(join(ROOT, 'src', 'agents', 'role-tool-policy.ts'))
      if (rolePolicy === undefined) return { status: FAIL, detail: '读不到 src/agents/role-tool-policy.ts' }
      const checks = [
        ['dsh-base 仍挂 agent-team 行', /- id: agent-team[\s\S]{0,160}?name: '@deepseek-ai\/dsh-agent-team'/, basePatch, basePatchFile],
        ['dsh-base 仍挂 tool-agent-team 行', /- id: tool-agent-team[\s\S]{0,160}?name: '@deepseek-ai\/dsh-tool-agent-team'/, basePatch, basePatchFile],
        ['Team 默认关闭', /defaultEnabled: z\.boolean\(\)\.default\(false\)/, team, teamFile],
        ['四个 team_task_* 仍在', /team_task_create[\s\S]{0,4000}?team_task_update/, toolTeam, toolTeamFile],
        ['team:policy 仍是宿主 prompt section', /name: "team:policy"/, toolTeam, toolTeamFile],
        ['Capital 根 deny 四个 Team 工具', /TEAM_DENIED_TOOLS[\s\S]{0,400}?team_task_create[\s\S]{0,200}?team_task_update/, rootPolicy, 'src/agents/root-tool-policy.ts'],
        ['Capital 角色同样 deny Team 工具', /denyTeam:\s*TEAM_DENIED_TOOLS/, rolePolicy, 'src/agents/role-tool-policy.ts'],
      ]
      const missing = checks.filter(([, pattern, source]) => !pattern.test(source))
        .map(([label, , , source]) => `${label}（${source}）`)
      return missing.length === 0
        ? { status: PASS, detail: 'Team 行仍由 dsh-base 挂载且默认关闭；Capital 根与角色都按名 deny 四颗任务工具' }
        : { status: FAIL, detail: `Team 面变了：${missing.join(' / ')}（见账本 L39；先确认 Team 行/deny 防线，再动探针）` }
    },
  },
  {
    id: 'L40',
    title: '插件兼容闸门：manifest 的 `engines.dsh` 单独决定（有则忽略 peer），预发布参与比较，窗口外拒载',
    why: '2.29.0 起支持窗口只写在 `engines.dsh`（0.4 基线：>=0.4.0-rc.2 <0.4.1-0），peer 用同一区间只为'
      + ' 安装期解析。宿主若改成"engines 与 peer 都查"、或去掉 includePrerelease、或改成窗口外只警告，'
      + ' 症状都不是报错：0.4.0 正式版会被静默拒载（用户只看到插件页「异常」），或者反过来把'
      + ' 0.4.1 放进来。这条同时把"我们自己的清单确实按窗口判定"跑一遍，防止改了 package.json 却没人核。',
    async run() {
      const file = join(PKG('dsh-app-boot'), 'lib', 'index.js')
      const text = readIfPresent(file)
      if (text === undefined) return { status: FAIL, detail: `读不到 ${file}` }
      const checks = [
        ['`engines.dsh` 单独决定', /Object\.hasOwn\(engines, "dsh"\)/],
        ['未声明 engines 才看 peer', /if \(!Object\.hasOwn\(fields, "peerDependencies"\)\) return \{\}/],
        ['只认 @deepseek-ai/dsh 前缀', /name !== "@deepseek-ai\/dsh" && !name\.startsWith\("@deepseek-ai\/dsh-"\)/],
        ['预发布参与比较', /includePrerelease: true/],
      ]
      const missing = checks.filter(([, pattern]) => !pattern.test(text)).map(([label]) => label)
      if (missing.length > 0) {
        return { status: FAIL, detail: `闸门语义变了：${missing.join(' / ')}（文件 ${file}；先读账本 L40）` }
      }
      const manifest = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8'))
      const range = manifest.engines?.dsh
      if (typeof range !== 'string') {
        return { status: FAIL, detail: 'package.json 缺少 engines.dsh：2.29.0 起支持窗口只有这一处声明' }
      }
      const peerRange = manifest.peerDependencies?.['@deepseek-ai/dsh-skill']
      if (peerRange !== range) {
        return { status: FAIL, detail: `peer 区间与 engines.dsh 不一致（${String(peerRange)} ≠ ${range}）：安装期与启动期会各说一套` }
      }
      const { evaluatePluginCompatibility } = await import(pathToFileURL(file).href)
      if (typeof evaluatePluginCompatibility !== 'function') {
        return { status: FAIL, detail: `${file} 不再导出 evaluatePluginCompatibility` }
      }
      const verdict = (host, candidate = manifest) => evaluatePluginCompatibility(candidate, {}, host) === undefined
      const table = [
        ['0.3.0-rc.3', false], ['0.3.0', false], ['0.4.0-rc.1', false],
        ['0.4.0-rc.2', true], ['0.4.0-rc.3', true], ['0.4.0', true],
        ['0.4.1-rc.1', false], ['0.4.1', false],
      ]
      const wrong = table.filter(([host, want]) => verdict(host) !== want).map(([host, want]) => `${host}（应${want ? '放行' : '拒绝'}）`)
      if (wrong.length > 0) {
        return { status: FAIL, detail: `支持窗口判定不对：${wrong.join(' / ')}（engines.dsh = ${range}）` }
      }
      // Engines must win over peers, and peers must still gate when engines is absent: both directions.
      const enginesOnly = { name: 'probe', version: '1.0.0', engines: { dsh: range }, peerDependencies: { '@deepseek-ai/dsh-skill': '0.0.1' } }
      if (!verdict('0.4.0-rc.2', enginesOnly)) {
        return { status: FAIL, detail: '声明 engines.dsh 后 peer 仍参与判定：宿主升级与本次策略相反' }
      }
      const peersOnly = { name: 'probe', version: '1.0.0', peerDependencies: { '@deepseek-ai/dsh-skill': '0.0.1' } }
      if (verdict('0.4.0-rc.2', peersOnly)) {
        return { status: FAIL, detail: '没有 engines.dsh 时 peer 不再拦：宿主闸门的兜底方向变了' }
      }
      return { status: PASS, detail: `engines.dsh = ${range}：rc.2 / rc.3 / 0.4.0 放行，0.3.x / rc.1 / 0.4.1 拒绝，peer 仅在无 engines 时生效` }
    },
  },
  {
    id: 'L41',
    title: '宿主 Computer Use 默认开启（rc.3 Windows/macOS）→ 非 ptc Agent 自有 scope 注入 cua_run_code；Capital 全局闸门在调用期拒绝 cua / cua_run_code',
    why: 'rc.3 把 ui-cua.enabled 与 offerSkill 默认改成 true，并把 cua_run_code 注册进每个非 ptc Agent 的 own scope'
      + '（createScope(agent.ctx, agent) + tools.include）；own scope 不受 tools.restrict 约束，角色 allow-list 与根 deny'
      + ' 都删不掉它（2026-12-21 实测：Capital 根与五颗角色工具表都多出 cua_run_code）。若不设调用期闸门，'
      + ' data_collector / retriever 等叶子会凭空获得桌面操作面，破坏角色边界；若闸门 fail-closed 认错身份，'
      + ' standard / chat 等别的 preset 的 CUA 会被误杀。',
    run() {
      const cuaPatchFile = join(PKG('dsh-web-app'), 'cua.patch.yml')
      const cuaPatch = readIfPresent(cuaPatchFile)
      if (cuaPatch === undefined) return { status: FAIL, detail: `读不到 ${cuaPatchFile}` }
      const cuaIndexFile = join(PKG('dsh-cua'), 'src/index.ts')
      const cuaIndex = readIfPresent(cuaIndexFile)
      if (cuaIndex === undefined) return { status: FAIL, detail: `读不到 ${cuaIndexFile}` }
      const cuaConfigFile = join(PKG('dsh-cua'), 'src/config.ts')
      const cuaConfig = readIfPresent(cuaConfigFile)
      if (cuaConfig === undefined) return { status: FAIL, detail: `读不到 ${cuaConfigFile}` }
      const cuaRegistrationFile = join(PKG('dsh-cua'), 'src/tool-registration.ts')
      const cuaRegistration = readIfPresent(cuaRegistrationFile)
      if (cuaRegistration === undefined) return { status: FAIL, detail: `读不到 ${cuaRegistrationFile}` }
      const rootPolicyFile = join(ROOT, 'src', 'agents', 'root-tool-policy.ts')
      const rootPolicy = readIfPresent(rootPolicyFile)
      if (rootPolicy === undefined) return { status: FAIL, detail: '读不到 src/agents/root-tool-policy.ts' }
      const policyEntryFile = join(ROOT, 'src', 'policy-entry.ts')
      const policyEntry = readIfPresent(policyEntryFile)
      if (policyEntry === undefined) return { status: FAIL, detail: '读不到 src/policy-entry.ts' }
      const checks = [
        ['dsh-web-app 仍由 cua.patch.yml 挂 ui-cua（仅 macOS/Windows）', /id: ui-cua[\s\S]{0,120}name: '@deepseek-ai\/dsh-cua'[\s\S]{0,200}disabled: !!js "process\.platform !== 'darwin' && process\.platform !== 'win32'"/, cuaPatch, cuaPatchFile],
        ['ui-cua 默认开启（enabled default true）', /enabled: Schema\.boolean\(\)\.default\(true\)\.volatile\(\)/, cuaIndex, cuaIndexFile],
        ['原生 provider 默认注册 computer-use skill（offerSkill default true）', /offerSkill: Schema\.boolean\(\)\.default\(true\)/, cuaConfig, cuaConfigFile],
        ['默认 raw cua 只给 ptc preset，其余 Agent 走 cua_run_code', /agentPreset:[\s\S]{0,120}\.default\('ptc'\)/, cuaConfig, cuaConfigFile],
        ['cua_run_code 经 include 进入 Agent 自己的 scope（raw 才 register）', /source instanceof PtcToolRegistry \? scope\.tools\.include\(source\) : scope\.tools\.register\(source\)/, cuaRegistration, cuaRegistrationFile],
        ['Agent scope 以 agent 对象为 key（own layer 不受 restrict 约束）', /const scope = createScope\(agent\.ctx, agent\)/, cuaRegistration, cuaRegistrationFile],
        ['运行期程序工具名固定为 cua_run_code', /name: 'cua_run_code'/, cuaRegistration, cuaRegistrationFile],
        ['Capital 名单覆盖 cua 与 cua_run_code 两个名字', /HOST_CUA_TOOL_NAMES = \['cua', 'cua_run_code'\] as const/, rootPolicy, rootPolicyFile],
        ['Capital 根与角色共用调用期闸门并记录拒绝', /export function registerHostCuaGuard\(ctx: PolicyContext\)[\s\S]{0,1400}?recordGuardDecision\(ctx, execution, String\(execution\?\.name\)\)/, rootPolicy, rootPolicyFile],
        ['capital-policy 行注册 CUA 闸门', /registerHostCuaGuard\(policy\)/, policyEntry, policyEntryFile],
      ]
      const missing = checks.filter(([, pattern, source]) => !pattern.test(source))
        .map(([label, , , source]) => `${label}（${source}）`)
      return missing.length === 0
        ? { status: PASS, detail: 'ui-cua 默认开启 / cua_run_code 注入 own scope 的形状仍在；六颗 Capital preset（根 + 五角色）由全局闸门拒绝两个 CUA 名字，别的 preset fail-open' }
        : { status: FAIL, detail: `CUA 适配契约变了：${missing.join(' / ')}（见账本 L41；先确认 Capital 的 CUA 调用期边界，再动探针）` }
    },
  },
  {
    id: 'L42',
    title: '侧栏全局面板导航：sidebar.panellist（id / order / label）与 main keyed 面板；0.4 移除 SidebarPanelGroup 分组',
    why: '自选股 / 宽基ETF动向 / 投资纪律 / 投研自动化四个客户端都在 sidebar.panellist 登记入口，并用 id 对齐 main 面板的 key。'
      + '0.4 删除了 SidebarPanelGroup / panel.group / label.sidebarGroup 这一组分组能力（合同与 SidebarRoot 均无分组）；'
      + '若宿主不再读 options.id / order / label，入口会静默消失或错位；若我们继续传 group 只是被槽登记丢掉、四行回到平铺。'
      + '本仓四个客户端已按 0.4 契约只传 id / order / locale / label，并保持相邻 order（自动化 11、自选股 12、宽基ETF动向 13、投资纪律 13.5）。',
    run() {
      const sidebarFile = join(PKG('dsh-client-ui-sidebar'), 'src/client/index.ts')
      const sidebar = readIfPresent(sidebarFile)
      if (sidebar === undefined) return { status: FAIL, detail: `读不到 ${sidebarFile}` }
      const slotFile = join(PKG('dsh-client-ui-sidebar'), 'src/client/contract/slots.ts')
      const slot = readIfPresent(slotFile)
      if (slot === undefined) return { status: FAIL, detail: `读不到 ${slotFile}` }
      const panelIconFile = join(PKG('dsh-client-ui-sidebar'), 'src/client/PanelIcon.tsx')
      const panelIcon = readIfPresent(panelIconFile)
      if (panelIcon === undefined) return { status: FAIL, detail: `读不到 ${panelIconFile}` }
      const checks = [
        ['宿主仍按 sidebar.panellist 的 id / order / label 建面板行', /entriesOfSlot\('sidebar\.panellist'\)[\s\S]{0,260}?options\.id[\s\S]{0,160}?options\.order[\s\S]{0,160}?resolveSlotLabel\(options\.label\)/, sidebar, sidebarFile],
        ["sidebar.panellist 仍是 root scope 的 list 槽", /'sidebar\.panellist':\s*\{\s*kind:\s*'list';\s*scope:\s*'root'/, slot, slotFile],
        ['图标工厂仍按 id 渲染 sidebar.panellist 注册组件', /renderSlot\('sidebar\.panellist', \{ size, active \}, \{ only: id \}\)/, panelIcon, panelIconFile],
        ['宿主 0.4 已无 SidebarPanelGroup / group 字段（分组移除）', /SidebarPanelMetadata/, slot, slotFile],
      ]
      const missing = checks.filter(([, pattern, source]) => !pattern.test(source))
        .map(([label, , , source]) => `${label}（${source}）`)
      if (/SidebarPanelGroup\b/.test(slot)) missing.push(`SidebarPanelGroup 重新出现在侧栏合同（${slotFile}）——分组能力若恢复需重判四个客户端是否要重新收拢`)
      for (const relative of ['watchlist/client.src.cjs', 'ips/client.src.cjs', 'automation/client.src.cjs', 'national-team/client.src.cjs']) {
        const source = readIfPresent(join(ROOT, relative))
        if (source === undefined) { missing.push(`读不到 ${relative}`); continue }
        if (/group:\s*SIDEBAR_GROUP|withSidebarGroup|label\.sidebarGroup/.test(source)) {
          missing.push(`${relative} 仍引用已移除的侧栏分组装饰`)
        }
      }
      return missing.length === 0
        ? { status: PASS, detail: 'sidebar.panellist 的 id / order / label 契约仍在，宿主已无分组；四个 Capital 客户端按平铺面板登记' }
        : { status: FAIL, detail: `侧栏面板导航契约变了：${missing.join(' / ')}（见账本 L42；先改四个客户端的注册，不要改探针）` }
    },
  },
]

const results = []
for (const probe of probes) {
  let outcome
  try {
    if (BUNDLED_UI_REASON !== undefined && BUNDLED_UI_PROBES.has(probe.id)) {
      outcome = { status: NA, detail: BUNDLED_UI_REASON }
    } else {
      // Awaiting a sync probe yields itself; with async probes (L25 imports the host meta reader) a
      // rejected promise would otherwise surface as `outcome === undefined` and pass silently.
      outcome = await probe.run()
    }
  } catch (error) {
    outcome = { status: FAIL, detail: `探针自身抛错：${error instanceof Error ? error.message : String(error)}` }
  }
  // A probe without a status is not a pass: a forgotten return or wrong shape would otherwise slip
  // past the FAIL filter and leave the ledger looking complete while probing nothing.
  if (outcome === undefined || ![PASS, FAIL, NA].includes(outcome.status)) {
    outcome = { status: FAIL, detail: `探针没有返回 {status, detail}，实际拿到：${JSON.stringify(outcome) ?? String(outcome)}` }
  }
  results.push({ ...probe, ...outcome })
}

const label = { [PASS]: 'PASS', [FAIL]: 'FAIL', [NA]: ' n/a' }
console.log(`check-dsh-compat: dsh @ ${DSH_DIR}`)
console.log('')
for (const result of results) {
  console.log(`  [${label[result.status]}] ${result.id}  ${result.title}`)
  console.log(`         ${result.detail}`)
  if (result.status === FAIL) console.log(`         为什么重要：${result.why}`)
}

const failures = results.filter((result) => result.status === FAIL)
console.log('')
if (failures.length > 0) {
  console.error(`check-dsh-compat: ${failures.length} 个接口契约失配（${failures.map((f) => f.id).join(', ')}）。`)
  console.error('处理顺序：先读 docs/reference/dsh-surface-ledger.md 找到对应接口的修复位置，')
  console.error('再改本仓的 adapter，不要先改测试。')
  process.exit(1)
}
console.log(`check-dsh-compat: ${results.length} 条接口账本全部通过。`)
