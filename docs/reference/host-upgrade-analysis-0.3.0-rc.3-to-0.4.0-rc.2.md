# 宿主升级分析报告：dsh 0.3.0-rc.3 → 0.4.0-rc.2

> **维护者文档**，不注入模型、不进 skill 目录。调查方式：把 `@deepseek-ai/dsh@0.4.0-rc.2` 装进临时
> prefix，与全局安装的 `0.3.0-rc.3` 逐包比对（排除 source map 与纯版本号差异），通读 0.4.0-rc.2 包内
> `docs/upgrade-guide/` 从 `v0.3.0-rc.3` 到 `v0.4.0-rc.2` 的全部 47 条升级指南，并对本仓直接消费的
> 宿主包（session / agent / tools / 客户端 UI / settings / workspace / Web / storage / PTC）逐文件 diff。
> 日期：2027-01-01；对应插件版本 **2.45.0**。配套探针 `npm run check:dsh` 已扩到 **38 条**（新增 L42）。

## 0. 结论

1. **这是跨 minor 的结构性升级，不是零改抬基线。** 0.3.0-rc.3 → 0.4.0-rc.2 之间夹着 rc.4 / rc.5 /
   0.4.0-alpha.1–3 / rc.1 / rc.2；升级指南覆盖 47 项，其中本仓真正需要改代码的有 **3 组**：
   - `dsh-workspace` 存储域 v3：`Workspace.path` / `Workspace.status()` 移除，自动化改读
     `defaultEnvironmentId` + `environments.mainDirectory(id)`，并用 `fs.stat` 检查目录可用性；
   - `dsh-client-ui-sidebar` 移除侧栏面板折叠分组（指南未提，逐包 diff 发现）：四个客户端去掉
     `group` / `label.sidebarGroup` 装饰，四个入口按既有 order 平铺；
   - Cordis 4.3 关联服务键改冒号：`capital-config` 客户端 `inject` 改用
     `remote:credentials` / `remote:pluginManager`（属性访问保持不变）。
2. **PTC / 会话 / 交付 / 设置卡片 / Web 路由这些主链路没有断点**：`run_code` 的 scoped-repl 语义从
   0.3 起就是默认（`replScoped=true`），0.4 只是移除多模式配置键；`Session.append` /
   `deliverables/presented` / `sessionQuery.readSession` / WebRoute.auth / settings 表单 / 侧栏
   slot / Modal / Menu / Switch / SegmentedControl 全部保持契约，探针与实跑均通过。
3. **指南里 44 项对本仓零动作**，但逐条留档在 §2，包括 `AgentFactory.start`、`agent/request-finish`、
   `agentCarrier`→`scopeTarget`、subagent 去 `structured_output`、`workflow`/`ralph` 移除、
   `session/search`→`searchStream`、CUA 默认开启/系统输入默认允许、`credentials` 启动必需、
   `exec-host-*` 重命名、PTC 配置核心收敛等。
4. **抬基线方式**：单基线 0.4.x（`engines.dsh >=0.4.0-rc.2 <0.4.1-0`），同步 `VERIFIED_DSH_VERSION`、
   两个 dsh peer、三个 dsh devDependencies 精确 pin `0.4.0-rc.2`、Cordis `~4.3.0`、Schemastery
   `^3.21.0`、lockfile、CI、README、CONTRIBUTING、preset 文档与账本。

## 1. 基线

| 字段 | 当前（2.44.1） | 目标（0.4.0-rc.2） |
|---|---|---|
| 宿主 `@deepseek-ai/dsh` | `0.3.0-rc.3` | `0.4.0-rc.2` |
| `engines.dsh` / 两个 dsh peer | `>=0.3.0-rc.3 <0.3.1-0` | `>=0.4.0-rc.2 <0.4.1-0` |
| `VERIFIED_DSH_VERSION` | `0.3.0-rc.3` | `0.4.0-rc.2` |
| `@deepseek-ai/cordis` peer/dev | `~4.2.1` | `~4.3.0` |
| `@deepseek-ai/schemastery` | `^3.20.1` | `^3.21.0` |
| dsh devDependencies | 精确 `0.3.0-rc.3` | 精确 `0.4.0-rc.2` |
| 宿主 Node engine | `^24.22.3 \|\| >=26.13.1` | 不变（`dsh@0.4.0-rc.2` 同区间） |
| 插件版本 / 嵌套包 | `2.44.1` | `2.45.0`（七份 package.json 同步） |
| 本机全局宿主 | `0.3.0-rc.3` | 升级到 `0.4.0-rc.2` |

## 2. 上游变化逐条判定（升级指南 47 项 + 包级 diff）

### 2.1 升级指南（`docs/upgrade-guide/v0.3.0-rc.3` 至 `v0.4.0-rc.2`）

> 说明：0.4.0-rc.2 包内指南目录按“从哪个版本升级”标记（`v0.3.0-rc.3` 节即 rc.3 → 后续版本），
> 经实际源码核对，目录覆盖的 47 项变更都已在 `0.4.0-rc.2` 中落地（含 `v0.4.0-rc.2` 的 0644 权限项）。

| 分组 | 条目 | 上游变化 | 与本仓关系 / 判定 |
|---|---|---|---|
| v0.3.0-rc.3 | exec-host-allowed-hosts | `exec-host-policy` 移除 `allowHostSwitch`；`SkillLookupOptions.hostIsOnlyMachine` 取代旧判断 | 不用执行主机 / 不读 `allowHostSwitch`；**零动作** |
| v0.3.0-rc.3 | exec-host-policy-rename | `@deepseek-ai/dsh-tool-exec-host`→`dsh-exec-host-policy`，行 id / 服务 `ctx.execHostPolicy` 改名 | 本仓未引用；**零动作** |
| v0.3.0-rc.3 | exec-host-workspaces | 执行主机目录改为工作区资源；`client-ui-exec-host` 需要 `workspaces` 配置 | 不消费该 bundle；**零动作** |
| v0.3.0-rc.3 | session-history-events | 移除 `session/page`，改 `session/events` | 不调用该 Remote；自动化读会话用 `sessionQuery.readSession`；**零动作** |
| v0.3.0-rc.3 | workflow-ralph-removal | 移除 workflow / Ralph 工具与 bundle 行 | 从未挂载或 deny 过这些名字；**零动作** |
| v0.3.0-rc.4 | agent-factory-start | `AgentFactory.start(ownerCtx, request)` 统一 create/createFromData/resume；`ctx.agents.*` | 自动化走 `sessionController`，`wait_for_agents` 读 `agents.list`（合同不变）；**零动作** |
| v0.3.0-rc.4 | agent-request-finish-event | 移除 `agent/request-error`，改 waterfall `agent/request-finish`（含 `reason` / `config`） | 本仓无该事件监听；**零动作** |
| v0.3.0-rc.4 | compaction-basic-retain-keys | 移除 `compactionRetries`、新增 `retainTail` 等 | 本仓 compaction-basic 行无 config；**零动作** |
| v0.3.0-rc.4 | compaction-summary-output-room | 摘要请求按输出窗口检查 `minSummaryTokens` | 无自定义 `modelPolicies`；**零动作** |
| v0.3.0-rc.4 | credentials-required-at-startup | `credentials` 条目激活失败导致启动失败 | 插件不提供 profile / credentials 行；**零动作**（仅影响宿主配置诊断） |
| v0.3.0-rc.4 | cua-normalized-coordinates | CUA 参数 `relative`→`normalized` | Capital 全部 preset 拒 `cua`/`cua_run_code`；**零动作** |
| v0.3.0-rc.4 | cua-system-input-requests | CUA 默认允许请求系统鼠标键盘（首次需授权） | 同上，Capital 调用期闸门拦死；**零动作** |
| v0.3.0-rc.4 | forge-worktree-split | worktree 移出 forge 面板 / `forgePanel` 方法迁移 | 不消费 forge / worktree；**零动作** |
| v0.3.0-rc.4 | session-directory-readers | 移除 `session-controller/client/directories` 入口 | 本仓客户端不导入该模块；**零动作** |
| v0.3.0-rc.4 | session-persistence-deletion-members | `SessionPersistence` 增抽象 `capabilities` / `reserveDeletion` | 本仓不实现持久化后端；**零动作** |
| v0.3.0-rc.4 | ssh-connect-timeout | SSH 执行主机默认 10s 连接超时 | 不使用 SSH 执行主机；**零动作** |
| v0.3.0-rc.4 | subagent-results | 移除 `outputSchema` / `structured_output` / `structured` | 本仓子 Agent 契约只用文本回传与 `subagent-settled`；**零动作** |
| v0.3.0-rc.4 | tool-registry-selector | 移除 `dsh-agent-tool-presentation` 选择器 | 0.3 起已直接挂 `dsh-tool-registry-ptc` / 宿主 native registry；**零动作**（L35 已钉） |
| v0.4.0-alpha.1 | agent-carrier | 移除 `agentCarrier`，改 `scopeTarget(agent, agent)` | 本仓未导入；根上下文仍读 `Symbol.for('cordis.root')`（4.3 仍在）；**零动作** |
| v0.4.0-alpha.1 | auxiliary-models | 标题 / 时间线 / 翻译改走 auxiliary-model 设置 | 本仓不 patch 相关行；**零动作** |
| v0.4.0-alpha.1 | compaction-pressure-trigger | 压力阈值不再扣输出上限，默认 0.9 / 32768 | 无显式 compaction 配置；**零动作**（仅长会话压缩时机变化） |
| v0.4.0-alpha.1 | cordis-associate-colon | 关联服务键 `remote.<ns>`→`remote:<ns>` 等（属性访问不变） | **改代码**：`config/client.src.cjs` 的 `exports.inject` 改为 `remote:credentials` / `remote:pluginManager`，测试同步 |
| v0.4.0-alpha.1 | cordis-event-options | `ctx.on/once` 第三参不再接受布尔值，改 `EventOptions` | 全仓审计无布尔第三参；**零动作** |
| v0.4.0-alpha.1 | job-registry-detach | `JobRegistry.detach()` + `detached` 事件 | 不继承 / 消费 JobRegistry；**零动作** |
| v0.4.0-alpha.1 | new-file-preview-removal | `ui-sidebar-documentpreview.newFilePreview` 失效 | 不消费该配置；**零动作** |
| v0.4.0-alpha.1 | pi-ai-1-11-model-catalog | 模型目录删除/降容/去推理档 | 仓库无 `modelOverrides` / 指定模型配置；**零动作** |
| v0.4.0-alpha.1 | subagent-parent-options | 移除 `parentAgentOptionsForDelegation` | 本仓未导入；**零动作** |
| v0.4.0-alpha.1 | workspace-client-environments | `workspace/follow` / `IWorkspaces` / Workspace UI 携带环境 | 本仓不消费 follow / IWorkspaces；客户端仍用 `uiWorkspace.openSession`（不变）；**零动作** |
| v0.4.0-alpha.1 | workspace-environment | `workspace` 存储 v3；`Workspace.path` / `status()` 移除 | **改代码**：`automation/workspaces.js` 改 `environments.mainDirectory(defaultEnvironmentId)` + `fs.stat`；测试与 L37 同步；宿主负责旧数据迁移 |
| v0.4.0-alpha.1 | workspace-identity-by-id | schedule / webhook 用 `workspaceId`；目录不再把新会话归入工作区 | 本仓自研调度器本就用 `workspaceId`；自动化创建 session 已传 `workspaceId`；`adoptSessions` 比较主目录；**代码随上条同步** |
| v0.4.0-alpha.2 | agent-loop-create | 移除 `ctx.agentLoop.create()`，改 `ctx.agents.create()` | 本仓未调用 `agentLoop.create`；**零动作** |
| v0.4.0-alpha.2 | client-commands | 自定义 web 组合需在 ui-commands 前加载 client-commands | 标准 web-app 已自带；本仓不自建组合；**零动作** |
| v0.4.0-alpha.2 | conversation-scroll-marks | 滚动标记只认滚动区域，不再支持输入框浮层标记 | 本仓不设这些属性；**零动作** |
| v0.4.0-alpha.2 | cordis-std-timer | Timer 服务键改 `std:timer`，`ctx.timer` 移除 | 审计无 `inject: ['timer']` / `ctx.timer` / `ctx.setTimeout` 等；**零动作** |
| v0.4.0-alpha.2 | cua-helper-build | CUA provider 加载预构建 helper | 不消费；**零动作** |
| v0.4.0-alpha.2 | explicit-hostid-workspace-files | `workspaceFiles` 六个 RPC 改 `WorkspaceLocation`，`roots` 取代 `workspaceRoot` | 本仓不直接调用 `workspaceFiles` / `officeKit` 等；**零动作**（交付卡片打开由宿主 `present-open` 处理，见 §5 R3） |
| v0.4.0-alpha.2 | forge-service-domains | forge 调用拆六子服务并改名 | 不消费 forge；**零动作** |
| v0.4.0-alpha.2 | input-trigger | 自定义 web 组合需另挂输入触发服务 | 标准 web-app 已自带；**零动作** |
| v0.4.0-alpha.2 | ptc-remove-execution-mode | `dsh-ptc-runtime-node` 移除 `executionMode` / `scriptPersistence` / `replScoped`（及 `./configuration`），恒用 `scoped-repl`（`retainsState: true`）；`stateOwner` 决定状态保留，嵌套 / 提权临时进程 | 本仓 preset 未设置这些键；0.3 默认 `replScoped=true` 已是同一执行模式，`run_code` 常规调用仍传 Agent 作 `stateOwner`；**零代码改动**，L35 探针同步 |
| v0.4.0-alpha.2 | session-search-remote-stream | 移除一元 `session/search` Remote，改流式 `session/searchStream` | 不调用 `session/search`；**零动作** |
| v0.4.0-alpha.2 | session-search-service | 会话内容搜索改由 `ctx.sessionSearch` 提供；模型搜索工具参数变化 | 自动化只用 `ctx.sessionQuery.readSession`（精确读）；base 仍挂 `session-query-sqlite`（`openAt: never`）；**零动作** + L37 新增钉住 |
| v0.4.0-alpha.2 | subagent-fork-step | fork 继承首轮前事件并锁定子 Agent preset | 本仓委派固定 `provider: spawn`；**零动作** |
| v0.4.0-alpha.2 | team-menu-default | Team 开关同时写新根会话默认 `defaultEnabled` | Capital 根与角色均 name-deny 四个 `team_task_*`；**零动作**（L39 仍过） |
| v0.4.0-alpha.2 | transcript-width-variables | Chat 正文不再继承 `--dsh-chat-content-width` / `--dsh-composer-card-max-width` | 本仓客户端 CSS 未使用这两个变量；**零动作** |
| v0.4.0-alpha.2 | workspace-session-stop-session-ids | `workspace/session-stop` 改 `{ sessionIds }`，并用于永久删除释放 | 本仓未监听该事件；自动化自管运行取消；**零动作** |
| v0.4.0-alpha.3 | llm-type-map-declarations | 声明合并改 `@deepseek-ai/dsh-llm/types` | 本仓无 `declare module '@deepseek-ai/dsh-llm'`；**零动作** |
| v0.4.0-rc.2 | new-text-file-permissions | POSIX 新建文本文件默认 `0644`（受 umask 限制） | 宿主 `write` / `apply_patch` 行为；Capital 根禁写、仅 `read` 工具开放；**零动作** |

### 2.2 指南未列、逐包 diff 发现的影响面

| 包 | 上游变化 | 与本仓关系 / 结论 |
|---|---|---|
| `dsh-client-ui-sidebar` | **移除面板折叠分组**：`SidebarPanelGroup` / `SidebarPanelGroupOption` / `panel.group` 从合同与 `panel-groups.ts` 删除；面板行改由 `sidebar.panellist.actions` More 菜单 + 内存 pin 管理；`sidebar.panellist` 只读 `id` / `order` / `label` | **P0 改代码**：四个客户端去掉 `group: SIDEBAR_GROUP` 与 `withSidebarGroup()`（标签装饰），删除无用分组图标 `assets/cg-sidebar.svg` 与 `test/sidebar-group-fixture.mjs`；更新四份客户端测试；新增探针 **L42** 钉住新契约与分组移除。四入口按既有相邻 order（自动化 11 / 自选股 12 / 宽基ETF 13 / 投教 13.5）平铺 |
| `dsh-client-ui-deliverables` | `Deliverables` 改用 `useSession` / `useProjection`（去掉 `selectSessionDirectory`）；`present-open` 改用 `WorkspaceFileScope.roots` 与绝对路径解析，多本地根时相对声明返回 409 `ambiguous`；`presentedForClosing` 重放整轮逻辑不变 | 交付卡回放契约与 `deliverables/presented` 仍兼容（L11 仍过）；单根工作区下本仓相对路径正常打开。多目录工作区下的相对声明歧义列为残余风险 R3 |
| `dsh-ptc-runtime-node` / `dsh-tool-registry-ptc` | `dsh-ptc-runtime-node` 去配置键、恒 scoped-repl；`dsh-tool-registry-ptc` 增 `projectBindingSchema` / sandbox escalation 参数剔除、`maxSubCallsPerMinute` 默认 1024、`stateOwner` 选择细化；SDK 渲染改 `collapseProse(schema.description)` + `docLines(prop.description, indent)` | 本仓 PTC 行只设 `maxParallelSubCalls: 10`；SDK 仍渲染工具/参数描述；**零代码改动**，L35 探针更新并仍全绿 |
| `dsh-tools` | 新增 host 路由（`ToolDefinition.host` / `resolveHost`）、`getRegistration`、`defineTool` 校验、sandbox escalation 透传；输入快照/输出校验与并发分类器契约不变 | 本仓工具是裸 definition（默认 local host），`output` 校验与 `isConcurrencySafe` 行为不变；L16/L30 仍过 |
| `dsh-session` / `dsh-session-query` | `KNOWN_SESSION_EVENT_TYPES` 新增 `environment/change`（工作区会话首轮写入）；新增 `retired-events.ts` 保留已移除 workflow 事件；`session/search` 改流式；`sessionQuery` 精读接口与 `readSession` 不变 | 自动化 `extractSessionAnswer` 按事件类型过滤，未知 `environment/change` 被忽略；自动化 `readSession` 不变；L11/L37 钉住 |
| `dsh-agent` / `dsh-agent-loop` | `agent/request-error`→`agent/request-finish`、新增 `agent/paused` / `agent/resumed` / `Agent.wake()`；assistant stream 终端 finish 帧仍在 `assistant/message` 之前 | 本仓监听 `agent/assistant-stream` / `agent/status` / `agent/inbox/inserted` / `turn` 事件均保持形状；L12/L14/L34/L36 仍过 |
| `dsh-subagent` | 去 `structured_output` / `parentAgentOptionsForDelegation`；spawn/fork provider 与 continuation notices 不变；`listDescendants` / `waitForTreeWork` / `continuation-messages` 形状不变 | `wait_for_agents`、`chartDeliveryBlocker`、`present-entry` 不变；L36 仍过 |
| `dsh-client-ui-plugin-manager` | 插件页重构（新 `PluginDetailShell` / `MyPluginsWorkspace`、`FailureNotice` 移入 primitives）；包级 `plugins.bundle.config`、`plugins.detail.badge`、`data-plugin-detail` / `data-plugin-rows` / `data-plugin-config` 与 `pluginManager/listBundles` 仍保留 | 设置卡 L15/L25/L26 仍过；smoke 真 boot 验证 settings 条目与 15 行组件 |
| `dsh-client-ui-settings` / `dsh-settings` | 注释/内部实现调整，`configForms.get/whileServed`、`volatileForm`、`describe()` 契约不变 | L15 仍过（仅引号兼容探针） |
| `dsh-client-ui-primitives` | 工具行/Markdown/图标大量样式调整；Modal / Menu / MenuItemButton / Switch / SegmentedControl / SettingsForm 契约保持；新增 `flushStart` 可选 prop | 本仓引用的 52 个图标/组件从 0.4 导出表核对全部存在；L19/L23/L27/L28 仍过；设置表单 props 向后兼容 |
| `dsh-plugin-manager` | 目录/版本/引用解析调整；`listBundles` 返回形状（`BundleInfo.rows`）不变 | 设置卡组件计数、L25/L26 仍过 |
| `dsh-app-boot` | 兼容闸门不变；`ProfileContext` 新增 `runtimeVersion?` / `telemetryModeEnv?`；telemetry 启动策略调整 | 自动化只用 `name/dir/home`；L37/L40 仍过 |
| `dsh-api-session-controller` | 移除 `session/page` 与一元 `session/search`；`SessionCreateRequest` / `SessionPromptRequest` / `resolveAgent` 形状不变 | 自动化创建 / prompt / resolve 路径不变；L37 仍过 |
| `dsh-host-webserver` / `dsh-client-connection` | 认证子服务键改 `connection:authentication`；WebRoute.auth / webserver/authorize / connection.admit 不变；socket 协议内部调整 | 六个自注册路由保持 `auth:'required'` 与同源围栏；L6/L13 仍过，smoke 真 boot 验 401/200 |
| `dsh-workspace` | 存储域 v3 + 环境 API；`resolveByPath` / `create` / `get` / `list` 保留；`Workspace` 去 `path`/`status()` | 已改 `automation/workspaces.js`；L37 已同步 |
| `dsh-schedule` | 官方 schedule 用 `workspaceId`、存储 v3；本仓 automation 使用独立存储与自研调度器，不 patch 官方 schedule 行 | **零动作** |
| `dsh-base` / `dsh-web-app` | 移除 workflow / ralph 行；新增 auxiliary-model、session-environment、session-search、client-commands、input-trigger、ui-code-viewer；Web 预设去掉 workflow 行 | 无新增全局模型工具进入 Capital 工具面；已有族行/allow-list/deny 不变；smoke 验证工具面与 preset roster |
| `dsh-storage-domain` / `dsh-storage` | 仅类型/注释与带类型 backend service key 调整；domain 契约与 unit name 规则不变 | L20 仍过；四个自研域无需迁移 |
| `dsh-client-modules` / `dsh-web-frontend` | 启动图/模块协议内部改动；`dsh.client` manifest 契约不变；react-dom 仍由 `dsh-client-ui-react` 提供 | L1/L2/L5/L9 仍过；smoke 真 boot 校验 `__DSH_BOOT__` 含五个 Capital bundle |
| `dsh-tool-fs` | 配置键 `read/write/edit/applyPatch` 不变；仅新建文件权限调整；`read` 包络与上限不变 | L29 仍过；Capital 根配置 `read:true write:false edit:false applyPatch:false` 不变 |
| `dsh-tool-bash` / `dsh-tool-pwsh` | 配置键 `enableRunInBackground` 保留 | preset 配置不变；L?/smoke 通过 |
| `dsh-tool-skill` / `dsh-skill` / `dsh-skill-filesystem` | `hostIsOnlyMachine` 可选参数、execHostPolicy 内部替换；`customSkillDirs` 配置、SkillProvider list/get、canonical `content` / `renderSkillContent` 不变 | 本仓 `selected-skills-provider` 仍实现 `SkillProvider` 并包 `FileSystemSkillProvider`；L35 与测试通过 |
| `dsh-cua` | 默认 `blockSystemInput` 改允许请求系统输入、坐标选项改名；CUA 工具注册与 `cua_run_code` own-scope 注入形状不变 | L41 仍过；Capital 调用期闸门继续拦截 |
| `dsh-persona` / `dsh-agent-instructions` / `dsh-compaction-*` | persona 仅 locale；agent-instructions 内部换 `execHostPolicy`（`maxBytes` 配置不变）；compaction 仅配置/默认值调整 | preset 行配置不变；smoke/persona 测试通过 |
| 客户端 CSS tokens | 核对本仓客户端用到的 33 个 `--dsw-*` / `--ds-*` 变量：均存在于宿主题定义（3 个旧名 `--dsw-alias-state-error-tertiary` / `--dsw-alias-state-warning-primary` 带 fallback、`--dsw-alias-shadow` 在 0.3 同样不存在，非本次回归） | **零动作** |

## 3. 实跑验证（适配前 / 适配后）

| 检查 | 结果 |
|---|---|
| 升级指南覆盖 | 47 项（v0.3.0-rc.3 5 + v0.3.0-rc.4 13 + v0.4.0-alpha.1 12 + v0.4.0-alpha.2 15 + v0.4.0-alpha.3 1 + v0.4.0-rc.2 1），逐条判定见 §2.1 |
| 逐包 diff | 本仓直接/间接消费包（session / agent / tools / subagent / settings / workspace / storage / client-ui-* / web / PTC / CUA / base / web-app）逐文件比对；发现指南未提的侧栏分组移除与交付卡 `present-open` 多根规则 |
| 适配前 `check:dsh`（0.4.0-rc.2 临时 prefix） | 4 条失配：**L15**（事件声明单引号）、**L33**（Cordis 4.3 变量名 `name`）、**L35**（PTC executionMode 说明与 `docLines` 形状）、**L37**（`Workspace.status` 消失）；其余 34 条通过 |
| 适配后 `check:dsh`（0.4.0-rc.2 临时 prefix） | **38 条全部通过**（新增 L42；L15/L33/L35/L37/L40 同步） |
| 适配后 `npm test` | `DSH_PACKAGE_DIR` 指向 0.4.0-rc.2 时 **2320 条：2315 pass / 0 fail / 5 skip**（无宿主目录时 2313 pass / 0 fail / 7 skip，宿主相关用例按约定跳过） |
| 适配后 `smoke:boot`（本机全局 DSH 升到 0.4.0-rc.2） | **通过**：15 行组件、5 个客户端 bundle、6 个自注册路由 401/200、`identityGuards = 5/5`、PTC `tool-presentation` fiberState=2 + `ptcRuntime` present、重复预设反向对照被抓到 |
| 本机全局 DSH | 已安装 `@deepseek-ai/dsh@0.4.0-rc.2`，`dsh --version` 输出 `0.4.0-rc.2`；升级前已备份 `$DSH_HOME/storages/workspace.json` 到 `Temp/opencode/dsh-storages-backup-030`（该目录无 `schedule.json`） |

## 4. 迁移方案

### 4.1 决策

| 决策 | 做法 | 理由 |
|---|---|---|
| **D1 基线** | 单基线抬到 `0.4.0-rc.2`：`VERIFIED_DSH_VERSION`、`engines.dsh`、两个 dsh peer、CI / README / CONTRIBUTING / preset 文档同步 | 沿用本仓约定：engines 下界 ≡ 验证基线；0.3.x 会被宿主预检拒载 |
| **D2 工作区环境** | `automation/workspaces.js` 用 `registry.environments.mainDirectory(entity.defaultEnvironmentId)` 取代 `entity.path`，用 `fs.stat` 取代 `entity.status()`；`adoptSessions` / `details` / `resolve` / `validate` 全链路改读环境目录；测试夹具改 Workspace 环境形状 | 0.4 存储 v3 删除旧字段；目录可用性语义与原 `status()` 一致（存在且为目录） |
| **D3 侧栏平铺** | 四个客户端移除 `group` 与 `label.sidebarGroup` 装饰，保留 `id` / `order` / `label` 与各自图标组件；删除死资源 `assets/cg-sidebar.svg` 与 `test/sidebar-group-fixture.mjs` | 宿主已无分组能力，继续传字段只会被静默忽略；保持四个相邻 order 仍成组视觉顺序 |
| **D4 Cordis 4.3** | `config` 客户端 `inject` 改 `remote:credentials` / `remote:pluginManager`；属性访问保持不变；全仓确认无 `ctx.on/once` 布尔第三参 | 宿主的 `.` 兼容层未来会删；提前迁移零行为变化 |
| **D5 PTC** | 不改 preset/技能；只同步探针 L35（恒 scoped-repl + 新 SDK 描述渲染形状） | 0.3 默认已是 scoped-repl（`replScoped=true`），行为等价；本仓不设被移除配置键 |
| **D6 升级指南零动作项** | 在 §2 逐条留档；不修改 ralph/workflow/forge/exec-host/CUA/compaction 等无关面 | 避免无收益改动破坏既有边界；后续若需要这些能力再按指南迁移 |
| **D7 版本与发布门** | 插件与六个嵌套包同步 `2.45.0`；`LOCAL_FETCH_CLIENT_VERSION` / `WIND_CLIENT_VERSION` 同步；CHANGELOG / README / CONTRIBUTING / CI / ledger / 新分析报告 + `.gitignore` 放行 | 既有 release-version 闸门要求版本四处同字、README 链接需可追踪 |

### 4.2 改动清单

- **源 / 构建**：`automation/workspaces.js`、`config/client.src.cjs`、`watchlist/client.src.cjs`、`ips/client.src.cjs`、`automation/client.src.cjs`、`national-team/client.src.cjs`、`src/host-version.ts`、`src/web-retriever/{local-fetch,wind-client}.ts`、`src/context-root.ts`（注释）、`lib/` 与客户端 bundle 重建。
- **清单**：根与六个嵌套 `package.json`（`2.45.0`、`engines.dsh`、peer、devDeps、Schemastery、移除死资源）、`package-lock.json`。
- **探针 / 测试**：`scripts/check-dsh-compat.mjs`（L15/L33/L35/L37/L40 同步 + 新增 L42）、`test/automation-workspaces.test.mjs`（Workspace 环境 v3 夹具与目录可用性）、`test/{watchlist,ips,automation,national-team}-client.test.mjs`（无分组 + 平铺契约）、`test/capital-config.test.mjs`（冒号 inject 键）、`test/host-version.test.mjs`（0.4 窗口）以及删掉 `test/sidebar-group-fixture.mjs`。
- **文档**：`README.md`、`CONTRIBUTING.md`、`CHANGELOG.md`、`preset/capital-generation/README.md`、`docs/dev/{automation,preset-persona}.md`、`docs/reference/dsh-surface-ledger.md`（顶部 0.4 note / L33/L35/L37/L40 / 新增 L42 / 历史行）、本报告与 `.gitignore` 放行。
- **CI**：`.github/workflows/{test,publish}.yml` 的 dsh pin / Node 注释。

## 5. 残余风险

| ID | 风险 | 建议 |
|---|---|---|
| R1 | **侧栏分组能力消失**：0.4 宿主不再支持面板分组，四个入口由折叠分组变为平铺；若上游以后恢复分组也无现成字段可回填 | 已在客户端与 README 说明；若后续需要重新收拢需等上游提供新座位或自建面板合并交互 |
| R2 | **工作区存储 v3 不可回退**：宿主首次以 0.4 启动会把 `$DSH_HOME/storages/workspace.json` / `schedule.json` 改写为 v3，0.3.x 会以 `version-mismatch` 拒绝 | 升级前备份两个 JSON；降级前先停宿主恢复备份（自动化数据域 `capital_automation` 不受影响） |
| R3 | **多目录工作区的交付文件相对路径歧义**：0.4 `present-open` 在 Session 有多个本地根时拒绝相对 `deliverables/presented` 路径（409）；本仓图表交付仍沿用工作区相对 `html_path` | 默认单根工作区不受影响；若未来支持多目录工作区，评估把事件里的 `files[].path` 改为绝对路径（宿主类型允许绝对路径） |
| R4 | **Cordis 兼容层遗留**：`remote.credentials` 等旧 `.` 键在当前 Cordis 4.3 仍被静默接受，未来发布移除兼容层时若遗漏迁移会装配失败 | 客户端已迁冒号键；`check:dsh` L33 钉住 `normalizeServiceName` 与新键形态 |
| R5 | **宿主 CUA 默认行为扩大**：0.4 起其他 preset 的 CUA 默认允许请求系统输入（首次确认）；Capital 仍由调用期闸门拒绝 `cua`/`cua_run_code`，不修改用户 profile | 不越权关闭用户级 `ui-cua`；只在 Capital 边界拦截并继续由 L41 探针盯住 |
| R6 | **指南外破坏变更**：本次已捕获侧栏分组移除、`present-open` 多根规则等；后续小版本仍可能带未写进指南的 UI/会话契约调整 | 每次升级除读指南外坚持逐包 diff + `check:dsh` + `smoke:boot` 真启动；新消费面同步进账本探针 |

## 6. 实施结果回填（2.45.0）

- **环境**：Windows 全局 `@deepseek-ai/dsh` 从 `0.3.0-rc.3` 升到 `0.4.0-rc.2`；Node `v24.24.0`；临时 prefix 的 `0.4.0-rc.2` 用于逐包比对与探针。
- **验证**：
  - `npm run check:dsh`（`DSH_PACKAGE_DIR` 指向 0.4.0-rc.2 安装）：**38/38 条全部通过**（含新增 L42）。
  - `npm test`（`DSH_PACKAGE_DIR` 指向 `D:\Programes\npm-global\node_modules\@deepseek-ai\dsh`）：**2320 条，2315 pass / 0 fail / 5 skip**。
  - `npm run smoke:boot`（全局 0.4.0-rc.2 真启动）：**通过**，`identityGuards = 5/5`、设置条目与 15 行组件、5 个 client bundle、6 个路由围栏 401/200。
  - 本机全局宿主：`npm install -g @deepseek-ai/dsh@0.4.0-rc.2` 完成，`dsh --version` 输出 `0.4.0-rc.2`（升级前 `$DSH_HOME/storages/workspace.json` 已备份）。
