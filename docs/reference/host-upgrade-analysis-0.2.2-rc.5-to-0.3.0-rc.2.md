# 宿主升级分析报告：dsh 0.2.2-rc.5 → 0.3.0-rc.2

> **维护者文档**，不注入模型、不进 skill 目录。调查方式：只读梳理上游 `dsh-v0.3.0-rc.2`
> 源码与 `docs/upgrade-guide/`（0.2.3-alpha.1 ～ 0.3.0-rc.2），把 `@deepseek-ai/dsh@0.3.0-rc.2`
> 装进临时 prefix，对着本仓跑 `check:dsh`；再在临时副本里做最小运行时补丁跑真 `smoke:boot` 与
> 逐 preset 的 Agent 工具面探针。**本文是调研与迁移方案，原仓代码、依赖与 lockfile 均未改动。**
> 日期：2026-12-15；对应插件基线 **2.40.0**（适配版 **2.41.0** 已按 §5 落地，结果见文末 §7）。调研阶段只读，原仓代码、依赖与 lockfile 未改动；实施阶段才改动仓库。

## 0. 结论

1. **0.2.2-rc.5 → 0.3.0-rc.2 是结构性升级，不再是零改抬基线。** 上游同时换了 Cordis 4.2、
   工具根注册表、Session 数据层、Web 路由认证、客户端 React 19 与 Node 最低版本；其中 4 处会让
   当前插件**启动即坏或静默退化**，必须在同一版里改完。
2. **四个真断点（实跑确认）：**
   - **Cordis 4.2 删除了 `ctx.root` 属性**：读取直接抛
     `Error: cannot get property "root" without inject`。`capital-runtime`、`capital-policy`、
     `capital-selected-skills`、`capital-present-tools`、`capital-chart-source-tools`、
     `capital-chart-render-tools` 因此全部无法激活。
   - **`tools.view(scope).restrictableNames` 已不存在**：角色的宿主全局 allow-list 求交集拿不到
     名字，会静默降级成「没装 allow-list」；根侧逐名 deny 也失去跳过依据。运行时现在只有私有
     `tools.names(scope).restrictable`（d.ts 仍标 `private`）。
   - **PTC 包/预设行改名**：`@deepseek-ai/dsh-tool-executor-ptc` 已改名为
     `@deepseek-ai/dsh-tool-registry-ptc`。preset 仍挂旧包名 ⇒ `data_junior` 拿不到 `run_code`。
   - **`connection.requestRejection` 已删除**：认证改由 `WebServer` 路由策略统一执行（`auth`
     默认 `'required'`，经 `webserver/authorize` + `connection.admit`）。`automation/index.js` 在
     方法缺失时显式返回 `401`，导致已认证请求也 401；其余路由因方法缺失返回 `undefined` 才碰巧继续
     受新默认策略保护。
3. **最小补丁后，真 0.3.0-rc.2 启动已基本全绿。** 临时副本打上 4 处补丁（root symbol、`names`
   兼容、PTC 行改名、automation auth 返回 undefined）后：`smoke:boot` 除旧探针自身读
   `tools.view()` 那条外全部通过；六颗 Capital preset 的真实 Agent 工具面均符合设计；
   `tsc --noEmit` 0 错误（但见 §4 的「类型掩盖」）。
4. **`check:dsh` 对 0.3.0-rc.2 报 14 条失配（L6、L11、L12、L13、L15、L16、L19、L23、L25、L26、
   L27、L28、L30、L35）。** 其中 **3 条是真契约断裂**（L12 / L13 / L35），**L11 是拆包路径 +
   废弃警告**，其余 **10 条是上游产物布局/正则漂移**（编译产物从 `lib/types/*.js`、CSS module 文件
   改为 `lib/types/client/*.d.ts` + 内嵌进 `lib/client.js`，测试应改读 `src/client/` 或 d.ts）。
   抬完 `engines.dsh` 后，**L40 还会因旧区间断言需要更新**。
5. **建议采用单基线，不与 0.2.2 双兼容。** 旧 PTC 包在新宿主不存在、新 PTC 包在旧宿主也不存在，
   同一 preset YAML 无法同时写两行；其余改动虽可写兼容分支，但会把已废弃 API 和双路径风险留到
   下一版。支持窗口建议改为 `>=0.3.0-rc.2 <0.3.1-0`（沿用 2.29.0 的「同一 patch 线」口径；
   若想等 0.3.0 正式版再发版，可先以 rc.2 为下界完成适配）。
6. **环境前提**：0.3.0-rc.2 的 `engines.node` 是 `^24.22.3 || >=26.13.1`。本机 WSL Node 是
   `24.18.0`（安装有 `EBADENGINE` 警告，实跑能启动），最终验证与 CI 必须先升 Node。

## 1. 基线

| 字段 | 当前（2.40.0） | 目标（0.3.0-rc.2） |
|---|---|---|
| 宿主 `@deepseek-ai/dsh` | `0.2.2-rc.5` | `0.3.0-rc.2`（npm latest） |
| `engines.dsh` | `>=0.2.2-rc.5 <0.2.3-0` | 建议 `>=0.3.0-rc.2 <0.3.1-0` |
| 两个 dsh peer | 同 `engines.dsh` 区间 | 同新 `engines.dsh` 区间 |
| `@deepseek-ai/cordis` | peer/dev `~4.1.0` | `~4.2.0` |
| `@deepseek-ai/schemastery` | `^3.19.0` | 建议 `^3.20.0`（宿主依赖 `~3.20.0`） |
| dsh devDependencies | `^0.2.2-rc.5` | `^0.3.0-rc.2`（或与新窗口一致） |
| 宿主 Node engine | 无此要求 | `^24.22.3 \|\| >=26.13.1` |
| 客户端 React | 18.3 | 19.3（宿主模块表 + 类型） |
| `VERIFIED_DSH_VERSION` | `0.2.2-rc.5` | `0.3.0-rc.2` |
| 本机全局宿主 | 未动（仍 0.2.2-rc.5） | 验证走临时 prefix，不动用户宿主 |

## 2. 上游变化总表

### 2.1 运行时与宿主服务

| 变更 | 上游落点 / 新形状 | 与本仓关系 | 结论 |
|---|---|---|---|
| **Cordis 4.2 根上下文改符号键** | `Context` 删 `root: this`；改为 `ctx[Context.root]`（`Symbol.for('cordis.root')`）；`emit()` 监听器错误改聚合抛出、活跃 dispatch 中被移除的监听器不再执行 | 本仓 8 个文件用 `ctx.root ?? ctx` 做跨 preset 单例键/全局监听（`runtime.ts`、`chart/events.ts`、`agents/bash-guard.ts`、`role-tool-policy.ts`、`root-tool-policy.ts`、`selected-skills-provider.ts`、`messaging-policy.ts`、`automation/policy.js`） | **P0 改代码**：统一根上下文 helper；测试假 ctx 的 `{ root }` 同步迁移 |
| **工具执行器改根注册表** | `dsh-tool-executor-native/ptc` → `dsh-tool-registry-native/ptc`（插件名 `native-tool-registry` / `ptc-tool-registry`，Loader 行名 `tool-registry-native` / `tool-registry-ptc`，配置字段不变）；`setExecutor`/`ToolExecutor`/`when`/`resolve`/`executable`/`definitions`/`schemas`/`createRunCodeTool` 等删除；`setRoot(registry)` + `ToolRegistry`；`ToolDefinition.guidance`；`restrict({deny})` 可点名尚无来源的名字；嵌套 `exec.parent` 变 `{ token, environment }`；`isConcurrencySafe` 仍只认严格 `=== true` | 本仓只用 preset 行 + `tools.register/restrict/guard`，不调用被删的 registry/executor 方法，也不读 `parent` | **P0 改 preset**：junior 行改挂 `@deepseek-ai/dsh-tool-registry-ptc`；**改探针 L35** |
| **`tools.view(scope)` 删除** | `ToolsService` 无 `view`；`restrictableNames` 改为私有 `names(scope) -> { known, restrictable }`；`restrict` 仍只过滤继承的 global/ancestor 工具（本层注册豁免） | `root-tool-policy.ts` / `role-tool-policy.ts` 的 allow-list 求交集与根 deny 跳过逻辑 | **P0 改代码**：统一封装 `restrictableNamesOf(tools, scope)`（优先 `tools.names(scope).restrictable`，保留测试/旧宿主兼容面）；**改探针 L12** |
| **Web 路由认证集中化** | `connection.requestRejection` 删除；`WebRoute` 新增 `auth?: 'anonymous' \| 'required' \| 'deny' \| fn`，缺省 `'required'`；`WebServer` 经 `webserver/authorize` 由 `dsh-client-connection` 校验 Host/Origin + cookie/API credential，拒绝为 401/403/503 且 `no-store`；`connection.admit`/`browserPeer`/`authentication` 为新面 | `chart-ui/index.js`、`watchlist/index.js`、`config/index.js`、`national-team/index.js`、`automation/index.js`、`src/python-runtime-entry.ts` 都还在调旧方法；`automation` 缺方法时显式 401 | **P0 改代码**：删 `authorize` 管线，注册路由显式 `auth: 'required'`（或依赖默认）+ 更新测试/文档/L13 |
| **Session 拆包** | `@deepseek-ai/dsh-session` 只剩库/类型；`ctx.sessions` 由 `@deepseek-ai/dsh-session-store` 提供；新增 `@deepseek-ai/dsh-session-data` / `-persisted` 提供 `ctx.sessionData`；`Session.create/fromRestore`、`SessionStore.create/prepare/fork` 删除，改 `sessionData.create/open` + `fromData` + `prepare` | 本仓不直接构造/恢复/fork Session；自动化走 `sessionController`；`chart/events.ts` 通过 `ctx.get('sessions')` 只做 `get/append`；仍工作 | **零运行时断裂**；**改探针 L11**；`stateOf` 迁移见下 |
| **`sessionProjections.stateOf` 废弃** | 仍存在但每次调用打 deprecation warn；domain 读取改用 `ctx.agents.turnBoundaryOf(session)` 或 `sessionProjections.getProjections(session, keys)`；投影状态迁入 `ctx.sessionData.register`；`evaluateState`/checkpoint 方法删除；通知按批尾一帧、stopped unit 以 `meta/error` 报告 | `chart/events.ts` 读 `turnBoundary`；`present-entry.ts` 读 `inbox`；两处都还可用但会产生 deprecation 日志 | **P1 改代码**：`turnBoundary` → `ctx.agents.turnBoundaryOf`；`inbox` → `getProjections(session,['inbox']).values.inbox`（wire 值就是 `{ next-turn, next-step }`） |
| **`apply_patch` 默认跟随 `edit`** | `tool-fs.applyPatch ?? edit`；Web app 禁用了 base 全局 tool-fs 行；其他 profile（headless/sdk/acp/standard/ptc/cordis）默认多出 `apply_patch` | 本仓 preset 的 `tool-fs` 显式 `write:false/edit:false` ⇒ web 组合看不到 `apply_patch`（探针确认）；但全局 fs guard / 根 deny / 自动化禁止名单目前只列 `write/edit` | **P1 防御性改代码**：三处名单补 `apply_patch`；preset 可顺手显式写 `applyPatch: false`（有测试钉配置形状） |
| **Agent 创建入口迁到 `ctx.agents`** | `AgentLoop.createAgent/resume/createFromData` 私有；删除声明式 `agent-loop` 的 `agents` 配置与 `configuredAgentIdentities` | 本仓自动化用 `sessionController` / `workspaceRegistry` / `subagents`，不调用旧方法 | **零动作** |
| **Web 组合工具面重排** | `dsh-web-app` 禁用 base 的全局 `tool-fs`/`tool-fs-search`/部分 tool 行，工具改由 preset 自挂；global 只剩 `team_task_*` 四颗；`standard` 出现新工具 `apply_patch`/`glob`/`grep`/`workflow`/`goal`/`schedule`/`document_*`/`plugin_manager`/`cordis_inspect`/`jobs` 等 | Capital preset 本来就自挂族行；实跑六颗 preset 可见工具面符合设计；角色 allow-list 仍要防其他组合的新全局工具 | **零代码重写**，但强化了「角色 allow-list 必须真装上」的重要性 |
| **其他升级指南变更** | `dsh-tool-office` → `dsh-tool-document`；exec-host 改名；CUA 应用授权/内置化/原生清理；`deepseek-chat-import` bundle 退役；`working-directory-context` 拆包；`sessionActivities` → `sessionPanelActivities`；`dsh-client-ui-rewind` 删除；无效工具参数错误码 `INVALID_TOOL_ARGUMENTS`；PTC bootstrap 协议 6；PTC state-loss 事件 | 这些包/服务/事件本仓均未消费（PTC 不自带 bootstrap，不实现自定义 PtcRuntime） | **零动作** |
| **Node 最低版本** | `engines.node = ^24.22.3 \|\| >=26.13.1`（内嵌 undici 安全修复） | 本机 24.18.0、CI setup-node 的 `'24'` 都会装到过低版本 | **P1 改环境/CI**：固定 `24.22.3`（或 26 线 `>=26.13.1`） |

### 2.2 客户端与设置面

| 变更 | 上游落点 / 新形状 | 与本仓核对结果 | 结论 |
|---|---|---|---|
| **React 19 运行时与类型** | Web/Desktop 模块表提供 React 19.3，`@types/react` 19.3 | 本仓客户端均为 `h()` 纯 JS bundle，无 `ReactDOM.render`/字符串 ref/旧 context/`defaultProps` 等被删 API；`tsc` 0 错 | **零改**（保持 `react` external） |
| **`ui-slots` / `ui-primitives` / `ui-dockkit` 改 `immediately` 动态包** | 包根在 Node 是空 Host 入口；`/client` 为推荐导入；需在 Web 组合列出 row；包根 import 仍有浏览器兼容承诺 | `dsh-web-app` 已带三行；boot graph 中本仓五个客户端 bundle 全部存在；现有根路径 require 仍可解析；测试桩按包名 mock 继续有效 | **零改**（可选后续迁 `/client` 路径） |
| **Slot DOM 包装变化** | hoc slot 多 `[data-slot-children="key"]`；list slot 每项多 `[data-slot-item]` 行根（`display:contents`） | 本仓 CSS/DOM 查询未跨 slot 边界；依赖的宿主钩子 `[data-plugin-detail]`、`[data-plugin-rows]`、`[data-agent-preset-id]` 仍在 | **零改**；新增测试/样式勿假设直接子元素 |
| **主题 token 消失** | `--dsw-alias-state-error-tertiary`、`--dsw-alias-state-warning-primary` 在新主题 token 表不存在 | `watchlist` / `national-team` 用了带 fallback 的 `color-mix`；`config` 的 `.capital-config-runtime-state[data-tone="error"]` 背景直接 `var(--dsw-alias-state-error-tertiary)` 无 fallback | **P2 视觉修补**：补 fallback 或换新 token |
| **Primitives / 设置 / 插件页 API** | 图标、`SettingsForm`/`SettingsSecretField`、`Menu`/`MenuItemButton`、`Modal`、`Switch`、`SegmentedControl`、`configForms`、`plugins.bundle.config` keyed 槽（key=包名）、`plugins.detail.badge`（`{subject}`，版本标签后）、`meta.detail`、`readPluginMeta` locale/icon 约定 | 静态核对 + smoke boot：本仓使用的导出与 props 兼容；`SettingsSecretField` DOM 与 0.2.2 相同；插件页详情/徽章/设置卡均工作；locale/icon/meta 可读 | **零改**；探针改路径即可。两个低风险清理：automation 的 headless `Modal` 仍传类型禁止的 `closeLabel`（运行时忽略）；`MenuItemButton` 传了未写入公开类型的 `selected`（运行时 `MenuRow` 仍支持） |
| **客户端样式/包隔离 opt-in** | `__unstable_enable_client_isolation`（script/style 隔离）默认不开 | 当前未启用；启用后跨包类名样式会失效（本仓已自带作用域类名） | **观察项**，不在本版切换 |

## 3. `check:dsh` 账本逐条判定（对 0.3.0-rc.2）

| 探针 | 现象 | 判定 | 迁移动作 |
|---|---|---|---|
| **L6** | `webServer.register` 签名检查失败 | **探针过时**：handler 仅增加可选第三参 `peer?: PeerScope`，兼容 | 放宽正则/断言新 `WebRoute.auth` 缺省 `required` |
| **L11** | 读不到 `dsh-session/lib/index.js` 的 `Session.append` / `ctx.sessions` / `sessions.get` | **拆包 + 废弃**：`ctx.sessions` 在 `dsh-session-store`；相关实现/类型拆分；`stateOf` 仍存在但 deprecated | 改路径（`dsh-session-store`、`dsh-session-projection` 类型）；补 `stateOf` 废弃说明/新读取面；代码按 §2.1 迁移 |
| **L12** | 缺 `restrictableNames` / `view(scope)` | **真契约断裂**：`view` 删除；`names(scope).restrictable` 为新运行时面（d.ts 私有） | 代码用 helper 包 `names(scope).restrictable`；探针断言 `names` + `restrict` scoped 语义；测试假 tools 补 `names` |
| **L13** | 缺 `requestRejection` 声明 | **真契约断裂**：认证改 `WebRoute.auth` + `webserver/authorize` + `connection.admit` | 代码去旧调用、显式 `auth:'required'`；探针重写为新区块；测试改为不 mock 旧方法 + smoke 真围栏 |
| **L15** | 缺 `lib/types/settings-form/form-model.d.ts` | **路径漂移**：类型迁到 `lib/types/client/...`；设置卡契约仍成立 | 探针改读新 d.ts/`src/client` |
| **L16** | 缺 `lib/types/json-schema.js` | **路径漂移**：`lib/types` 只发 `.d.ts`/map，JS 编进 `lib/index.js`/shared chunk | 探针改读源码/`.d.ts` 或运行时导出 |
| **L19** | 缺 `lib/types/Modal.d.ts` | **路径漂移**：类型在 `lib/types/client/Modal.d.ts`；Modal props/行为兼容 | 改类型路径 |
| **L23** | 缺 `Menu.module.css` / `Modal.module.css` | **路径漂移**：CSS 内嵌进 `lib/client.js`，源码在 `src/client/*.module.css` | 改读 `src/client` 源码或 client bundle |
| **L25** | 显示名约定正则失败 | **路径漂移**：`readPluginMeta` 实现位置/产物变化；直接调用真实 `readPluginMeta` 仍能读出本包标题/描述/图标 | 探针保直接调用，正则改读新源码/产物 |
| **L26** | 插件页 badge 座位正则失败 | **路径漂移**：`dsh-client-ui-plugin-manager/lib/client.js` 已重编译；slot/`{subject}`/版本标签后渲染仍在；list 仍要求 `id` | 改匹配新产物/源码 |
| **L27** | 缺 `Switch.module.css` | **路径漂移**：同上 | 改读 `src/client/Switch.module.css`/client bundle |
| **L28** | 缺 `SegmentedControl.module.css` | **路径漂移**：同上 | 改读源码/client bundle |
| **L30** | 缺 `dsh-tool-executor-native/lib/index.js` | **路径漂移**：并发判定在 `dsh-tools/lib/pipeline.js` / shared chunk；仍严格 `isConcurrencySafe(...) === true`，默认池 `DEFAULT_MAX_PARALLEL_TOOL_CALLS = 10` | 改读 `dsh-tools` 新产物/源码 |
| **L35** | 缺 `dsh-tool-executor-ptc/lib/index.js` | **真契约断裂**：包改 `dsh-tool-registry-ptc`；`setExecutor` 等删；Config 字段不变 | preset 行改名；探针重写为新包/`PtcToolRegistry`/`setRoot`/`run_code`/绑定与并发语义 |
| **L40**（当前未红） | 仍按旧 manifest 区间通过 | **随迁移必改**：更新 `engines.dsh` 后旧放行表会失败 | 更新为新区间的 rc/final/next-line 放行表与两条反向对照 |

> 计数：14 失配中 3 条真代码/契约断裂（L12、L13、L35）、1 条拆包+废弃迁移（L11）、10 条探针路径/正则漂移；
> 另 L40 会在 manifest 抬区间后进入待改清单。

## 4. 实跑验证（0.3.0-rc.2，临时副本）

验证方式：在临时副本里直接给编译后 `lib/` 与清单做最小补丁（**原仓与临时副本的 `src/` 均未改**）：

1. 根上下文读取改为 `ctx[Symbol.for('cordis.root')] ?? ctx`（含 `automation/policy.js`）；
2. 策略读取改为 `tools.view?.(agent)?.restrictableNames ?? tools.names?.(agent)?.restrictable`；
3. `preset/capital-generation/agent.patch.yml` 的 `tool-presentation` 行改挂
   `@deepseek-ai/dsh-tool-registry-ptc`（保留 `maxParallelSubCalls: 10`）；
4. `automation/index.js` 在 `requestRejection` 缺失时返回 `undefined` 而不是 `401`；
5. manifest `engines.dsh` 改为 `>=0.3.0-rc.2 <0.4.0-0` 作为临时探针（正式建议 `<0.3.1-0`，见 §5.1）。

| 检查 | 结果 |
|---|---|
| `tsc --noEmit`（链接到 0.3.0-rc.2 类型） | **0 错误**。注意：这是假绿风险——`RuntimeContext` / `PolicyContext` / `ToolViewLike` 是本仓的结构化接口且把 `root?`/`restrictableNames?` 写成可选，**TypeScript 抓不到这两处运行期断裂** |
| `smoke:boot` 真启动 | 除旧 smoke 探针自己断言 `tools.view().restrictableNames` 外**全部通过**：五颗客户端 bundle 都在 boot graph；预设 `broken=null`、五颗角色 preset 均正常；23/23 族行 ACTIVE；`tool-presentation` fiber state=2、`ptcRuntime`/`capitalChartRuntime`/`pythonRuntime` 都在；4 颗身份闸门；auth 围栏匿名 401 / cookie 200（watchlist、watchlist related、automation meta、national-team、skills 文案）；settings 条目 `capital-config`；插件页 14 行组件；重复 preset 反向对照仍失败 |
| 真实 Agent 工具面探针（六颗 preset） | 根 `capital-generation` 可见 20 颗（`bash`/`read`/`skill`/`ocr`/`present_charts`/`wait_for_agents`/`get_watchlist`/时间/委派与控制/`todo_write` 等），无 `write`/`edit`/`apply_patch`/`glob`/`grep`/Team/出网；`capital-data-junior` 仅 `run_code`（PTC 根，16 个绑定）；collector、retriever、specialist、analyst 可见面均与角色设计一致；`standard` 可见新宿主工具集并含 `apply_patch`/`glob`/`grep`/`workflow`/goal/schedule/document 等；全局 `restrictable` 仅 `team_task_*` 四颗；`write`/`edit` 调用期 guard 拒绝原因正常，`apply_patch`/`bash`/`pwsh` 在该组合未挂载或未触发拒绝 |
| `check:dsh` | 原仓对 0.3.0-rc.2：14 条失配（见 §3）；临时副本未跑完整账本 |
| 完整 `npm test` | **尚未在新宿主上跑**：需先改源码/测试假 ctx/探针/客户端与版本 pin，之后作为实施验收项跑全绿 |

**环境 caveat**：临时 prefix 安装时 npm 对 Node 24.18.0 报 `EBADENGINE`；实跑证明运行时大部分功能可用，
但 0.3.0-rc.2 官方要求 `^24.22.3 || >=26.13.1`，不能把 24.18 的结果当作正式支持结论。

## 5. 迁移方案（建议下一步实施）

### 5.1 决策清单

| 决策 | 建议 | 说明 |
|---|---|---|
| **D1 基线** | 单基线 0.3.x，不与 0.2.2 双兼容 | `engines.dsh` 与两个 dsh peer 同写 `>=0.3.0-rc.2 <0.3.1-0`；旧 PTC 包在 0.3 不存在，dual 不可行；若双兼容仅保留 helper 的运行时兜底，不承诺支持窗口 |
| **D2 认证** | 删除自建 `requestRejection`，路由显式 `auth: 'required'` | 依赖新 `WebServer` + `webserver/authorize` 统一鉴权；测试改测「路由策略 + smoke 真 401/200」 |
| **D3 工具白名单** | 一份 `restrictableNamesOf(tools, scope)` helper | 内部用 `tools.names(scope).restrictable`（运行时私有，d.ts 私有；账本 L12 钉住）；保留明确失败/warn，不静默放行 |
| **D4 PTC 行** | `tool-presentation` 行只改 `name` 为 `@deepseek-ai/dsh-tool-registry-ptc` | `id` 与 `maxParallelSubCalls: 10` 保持；同步测试与文档 |
| **D5 `apply_patch`** | `FS_WRITE_TOOL_NAMES`、`ROOT_AGENT_DENIED_TOOLS`、`automation/policy.js` 的 `BLOCKED_TOOL_NAMES` 加 `apply_patch`；preset 可显式 `applyPatch: false` | 防 headless/sdk/自定义 base 组合下漏拦；更新 `test/root-tool-policy.test.mjs`（它目前钉死「就是这两个名字」）与 `automation-policy` 测试 |
| **D6 投影读取** | 本版一起迁掉 `stateOf` | 去 deprecation 日志与未来移除风险；`turnBoundary` 走 `ctx.agents.turnBoundaryOf`，`inbox` 走 `getProjections(...).values.inbox` |
| **D7 探针/账本** | 与代码同批更新 | 禁止为了让 check:dsh 变绿而删断言；路径改读新包真实源码/类型，L12/L13/L35 按新契约重写，L40 更新区间表 |

### 5.2 改动清单

**根上下文（P0）**
- 新增共享 helper（例如 `rootContextOf(ctx)`）：读取 `ctx[Symbol.for('cordis.root')]`（TS 也可用
  `ctx[Context.root]`）；为测试假 ctx 可在 try/catch 里保留旧 `{ root }` 兜底，但真实 Cordis
  不能再直接裸读 `ctx.root`。替换 `src/runtime.ts`、`src/chart/events.ts`、
  `src/agents/{bash-guard,role-tool-policy,root-tool-policy,selected-skills-provider,messaging-policy}.ts`、
  `automation/policy.js`；同步注释与 `docs/dev/` 里“监听 `ctx.root`”的说法。
- 测试假 ctx（`bash-guard.test.mjs`、`root-tool-policy.test.mjs`、`role-tool-policy.test.mjs`、
  `policy-dedup.test.mjs`、`chart-turn-events.test.mjs` 等）改用 symbol root 或走 helper 兼容面；
  保留「全局只装一次」等断言。

**工具与 PTC（P0/P1）**
- `src/agents/root-tool-policy.ts` 与 `role-tool-policy.ts` 共用 `restrictableNamesOf`；角色
  allow-list 用 `tools.names(agent).restrictable` 求交集；根 deny 继续按可限制名字跳过（或视
  0.3 `deny` 可点名未知名字简化，但要更新探针记录语义）。
- `preset/capital-generation/agent.patch.yml` 的 PTC 行改名；`test/ptc-preset.test.mjs`、
  `test/persona.test.mjs` 的旧包名断言改新包名；检查 `smoke-boot` 的 `ptcRow` 断言仍成立。
- `apply_patch` 三处名单加固 + 相关测试/文档（`docs/dev/bash-gate.md`、`preset/README.md`）。

**路由认证（P0）**
- `chart-ui/index.js`、`watchlist/index.js`、`config/index.js`、`national-team/index.js`、
  `automation/index.js`、`src/python-runtime-entry.ts`：移除 `connection.requestRejection` /
  `authorize` 透传；`webServer.register` 显式带 `auth: 'required'`；handler 不再自己判 401/403。
- 测试：`test/chart-host.test.mjs`、`test/watchlist-route.test.mjs`、
  `test/capital-config-skill-docs.test.mjs`、`test/python-runtime-entry.test.mjs` 及
  national-team/automation 路由测试去掉 fake `requestRejection`，改成断言路由注册策略 +
  business handler 单测；`scripts/smoke-boot.mjs` 保留真 401/200 围栏并更新注释；
  `docs/dev/{chart-presentation,automation,settings-config}.md`、`chart-ui/README.md`、
  `AGENTS.md` 的认证硬约束同步新认证模型；账本 L13 重写。

**Session 投影（P1）**
- `src/chart/events.ts`：`turnBoundary` 改 `ctx.agents.turnBoundaryOf(owner)`（context 里注入/懒取
  `agents`，无需 `sessionProjections` 才能建 publisher）；`src/present-entry.ts`：`inboxOf` 和
  `chartDeliveryBlocker` 改 `getProjections(session, ['inbox'])?.values?.inbox`；同步单测假
  sessionProjections（补 `getProjections`，可删 `stateOf`）；不让 deprecated warn 刷日志。

**清单与版本（P1）**
- `package.json`：`engines.dsh`、两个 dsh peer、`peerDependencies["@deepseek-ai/cordis"]`（`~4.2.0`）、
  三个 dsh devDeps、`@deepseek-ai/cordis`/`schemastery` devDeps；`engines.node` 可选但建议对齐；
  `package-lock.json` 按旧报告口径重解析（先备份、删旧、`npm install` 重建，核对变动）。
- `src/host-version.ts` `VERIFIED_DSH_VERSION = '0.3.0-rc.2'`；
  `test/host-version.test.mjs` 区间断言改新下限/上限与告警样例版本。
- `.github/workflows/test.yml`：dsh 安装版本 `0.3.0-rc.2`；Node 矩阵固定 `24.22.3`（或 `24.22.x` 以上）
  与 `26.13.1`+；README badge/FAQ、CONTRIBUTING、preset README、docs/dev/preset-persona 基线句子同步。
- 嵌套包（chart-ui/config/watchlist/automation/national-team）与两个 HTTP client version 常量、
  README/CHANGELOG 版本号按发版清单一起抬（建议 2.41.0）。

**账本与 smoke 探针（P1）**
- `scripts/check-dsh-compat.mjs`：按 §3 更新 L6/L11/L12/L13/L15/L16/L19/L23/L25/L26/L27/L28/L30/L35/L40；
  客户端探针优先读 `src/client/*` 或 `lib/types/client/*`，不要押内嵌散列 CSS/编译文件布局；
  L25 保直接调 `readPluginMeta`；L40 用真实 `evaluatePluginCompatibility` 跑新区间放行/拒绝表。
- `scripts/smoke-boot.mjs`：把 `tools.view().restrictableNames` 探针改为
  `tools.names(agent).restrictable`（检查 global 与至少一个 agent scope），保留 `hostView` 失败
  即红；其他断言（路由围栏、PTC、族行、身份闸门）实测已成立。
- `scripts/verify-sessions.mjs`、`test/session-files.test.mjs`：若 `dsh-session` 拆包影响其内部路径
  读取（目前主要走 persistence 包），跑全量测试时一并核对。

**客户端小修（P2，可同批）**
- `config/client.src.cjs` 的 `.capital-config-runtime-state[data-tone="error"]` 背景补 fallback/新 token；
  可选清理 automation headless `Modal` 的 `closeLabel`、`MenuItemButton.selected` 的非公开 props；
  客户端样式隔离当前默认关闭，暂不启用。

### 5.3 实施后验收（缺一不可）

1. Node 升到 `>=24.22.3`（或 `>=26.13.1`），装/链 `@deepseek-ai/dsh@0.3.0-rc.2`；
2. 挂载验证：`agentPresets.resolve(id)` 全部 `broken=null`，`compositionInventory()` 新行 active；
3. `npm run check:dsh` 40+ 条全绿（在 0.3.0-rc.2 上，无跳过地读真实包目录）；
4. `npm test` 全绿（含按新契约改过的假 ctx/路由测试；不得只删断言变绿）；
5. `npm run smoke:boot` 全绿：预设/角色/PTC（junior `run_code`）/族行/身份闸门/路由真 401-200/
   settings/插件页/重复声明反向对照；
6. 真 Agent 工具面复核六颗 preset（尤其 root 无写口、junior 仅 `run_code`、角色 allow-list
   已装且无 `allowFailed`）；
7. 手动浏览器复核：配置卡片五格、自选股菜单/持仓开关/添加弹窗、自动化筛选与弹窗、宽基 ETF 页、
   图表交付卡、插件页详情与徽章。

## 6. 残余风险

| ID | 风险 | 建议 |
|---|---|---|
| R1 | **Node 版本不足**：24.18 可启动但不受支持；CI 的 `'24'` 会跟最新 24.x，但开发机可能低于 24.22.3 | 本机升级；CI 显式 `24.22.3` / `26.13.1`；README/CONTRIBUTING 写明 |
| R2 | **`tools.names(scope).restrictable` 是 d.ts 私有运行时面** | 只在一处 helper 使用，L12 探针钉住，升级每次实跑六颗 preset；上游若提供公开 API 立即切换 |
| R3 | **旧宿主/旧插件互斥**：任意一边先升级都会短暂拒载 | CHANGELOG Migration 写明顺序：先升宿主到 0.3.0-rc.2+ → 再更新插件 → 重启宿主；不要用版本豁免绕过结构断点 |
| R4 | **桌面/SDK/自定义载体未实跑**：认证模型集中到 WebServer，旧「无 connection 就无认证面」假设不再适用 | 发布前在 Desktop 载体复跑四条自注册路由的匿名/已认证行为；SDK/headless 不挂 webServer 则不受影响 |
| R5 | **客户端视觉/交互未浏览器复核**：主题 token 缺失、Slot 包裹、Modal/Menu 非公开 props | 按 §5.3 第 7 项过一遍；先修 config error 背景 fallback |
| R6 | **未跑全量 `npm test`**：本轮只完成调研与真启动/Agent 探针，单测夹具与账本待实施 | 实施 PR 内逐项改夹具并跑全量，不把探针路径漂移误当业务回归 |

## 7. 实施结果回填（2.41.0）

- **环境**：WSL 用户级安装 Node.js `24.22.3` 到 `~/.local/node-v24.22.3`（`~/.local/bin` 软链并写入
  `~/.bashrc` / `~/.profile`）；系统 `/usr/bin/node` 仍是 24.18（无免密 sudo，未覆盖系统包）。
- **已落地**：单基线 `engines.dsh = >=0.3.0-rc.2 <0.3.1-0` 与 dsh peer 同步、Cordis `~4.2.0`、
  Schemastery `^3.20.0`、lockfile 重建；根上下文 helper（`src/context-root.ts`）覆盖全部旧 `ctx.root`
  读取；`tools.names(scope).restrictable` helper；PTC 行改 `dsh-tool-registry-ptc`；六条路由显式
  `auth: 'required'` 并移除旧认证管线；`turnBoundaryOf` / `getProjections` 投影迁移；`apply_patch` 写口
  三名单加固；客户端错误色 token fallback；账本 36 条探针、`smoke:boot`、测试夹具与 `docs/dev`/README/
  CONTRIBUTING/CI/CHANGELOG 全量更新。
- **验证（2026-12-15，Node 24.22.3 + 0.3.0-rc.2 临时 prefix）**：
  - `npm run check:dsh`：36 条全部通过（无跳过）。
  - `npm test`：**2194 条（2193 pass / 0 fail / 1 skip）**；skip 为本地未要求私有 Python runtime 的哨兵用例。
  - `npm run smoke:boot`：全绿（预设与角色 `broken=null`、23/23 族行、PTC 行与 runtime、4 颗身份闸门、
    watchlist / automation / national-team / skills 路由匿名 401 与 cookie 200、settings、插件页 14 行、
    重复声明预设反向对照失败）。
  - 本机真实浏览器手工复核（配置卡片、自选股菜单/持仓开关/添加弹窗、自动化、宽基 ETF、图表卡、插件页）
    未在 CLI 会话内执行，留待发布前人工过一遍。
