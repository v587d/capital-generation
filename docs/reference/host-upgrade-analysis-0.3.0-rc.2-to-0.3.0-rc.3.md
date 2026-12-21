# 宿主升级分析报告：dsh 0.3.0-rc.2 → 0.3.0-rc.3

> **维护者文档**，不注入模型、不进 skill 目录。调查方式：把 `@deepseek-ai/dsh@0.3.0-rc.2`
> 装进临时 prefix，与全局安装的 `0.3.0-rc.3` 逐包比对（377 个 `@deepseek-ai` 包，跳过纯
> `package.json` 版本号与 source map），对照 rc.3 包内 `docs/upgrade-guide/README.md`，
> 再用临时 scratch profile 在真实 rc.3 宿主里实跑六颗 Capital preset 的工具面与全局闸门。
> 日期：2026-12-21；对应插件基线 **2.42.2**（适配版 **2.43.0** 已按 §4 落地，结果见 §6）。

## 0. 结论

1. **rc.2 → rc.3 对本仓没有运行时结构断点，但有一条必须处理的默认行为变化**：rc.3 在
   Windows / macOS 上把 `ui-cua.enabled` 与 `offerSkill` 默认改为 `true`，非 `ptc` preset 的
   Agent 自有 scope 被注入 `cua_run_code`。实测六颗 Capital preset 的工具表全部多出
   `cua_run_code`；该工具落在 own scope，`tools.restrict`（根 deny / 角色 allow-list）只过滤
   继承层，删不掉它，若不设调用期闸门，全部 Capital 根与角色都获得宿主桌面操作面。
2. **升级指南（rc.3 包内 `docs/upgrade-guide/`）：**
   - `v0.3.0-rc.2` 四条：`chat` 预设收窄为 `web_search` / `web_fetch` 并省略工作目录提示；
     Computer Use 默认注册内置 `computer-use` skill（`offerSkill` 默认 `true`）；
     Computer Use 在 macOS / Windows 默认开启（`ui-cua.enabled` 默认 `true`）；
     源码构建清理旧 CUA 原生产物（`make clean`）。
   - 前三条里 `chat` 不归 Capital 管；后两条只见于宿主自己的模式与全局 skill 目录，Capital
     六颗 preset 不消费宿主 CUA 工具，因此以**调用期闸门**把新入口排除在角色边界外。
3. **`dsh-tools` 并发契约与 rc.2 逐字节一致**（`pipeline.ts` / `batch.ts` / `contracts.ts`
   都没有变化）；`dsh-tool-registry-native` 新增可选 `config.allow` 名称过滤，默认路径仍直接
   `const root = new NativeToolRegistry(); ctx.tools.setRoot(root)`，旧探针正则因此误报 L30。
4. **L2 探针另有 Windows 假阳性**：`join(owner, resolved)` 在 Windows 生成 `chart-ui\client.js`，
   拿 `/` 结尾的 `files` 项 `chart-ui/` 做 `startsWith` 失败；与宿主版本无关，一并修掉。
5. **依赖版本**：宿主 rc.3 的 `@deepseek-ai/cordis` / `@deepseek-ai/schemastery` 要求
   `~4.2.1` / `~3.20.1`（rc.2 安装态经 npm 解析已是 4.2.1 / 3.20.1）；本仓 devDeps 的 dsh 包改为
   精确 `0.3.0-rc.3`——npm 上已有 0.3.0-rc.4，`^0.3.0-rc.3` 会解析到未验证的 rc.4 并与 rc.3
   的 peer 约束打架。宿主 Node engine 仍是 `^24.22.3 || >=26.13.1`，不变。

## 1. 基线

| 字段 | 当前（2.42.2） | 目标（0.3.0-rc.3） |
|---|---|---|
| 宿主 `@deepseek-ai/dsh` | `0.3.0-rc.2` | `0.3.0-rc.3` |
| `engines.dsh` / 两个 dsh peer | `>=0.3.0-rc.2 <0.3.1-0` | `>=0.3.0-rc.3 <0.3.1-0` |
| `VERIFIED_DSH_VERSION` | `0.3.0-rc.2` | `0.3.0-rc.3` |
| `@deepseek-ai/cordis` peer/dev | `~4.2.0` | `~4.2.1` |
| `@deepseek-ai/schemastery` | `^3.20.0` | `^3.20.1` |
| dsh devDependencies | `^0.3.0-rc.2` | 精确 `0.3.0-rc.3` |
| 宿主 Node engine | `^24.22.3 \|\| >=26.13.1` | 不变 |
| 本机全局宿主 | 未动 | 已为 `0.3.0-rc.3`（Windows 全局安装） |

## 2. 上游变化与对本仓影响

| 变更 | 上游落点 / 新形状 | 与本仓关系 | 结论 |
|---|---|---|---|
| **Computer Use 默认开启** | `dsh-cua/src/index.ts` 的 `Config.enabled` 默认 `true`、`blockSystemInput` 默认 `true`；`dsh-cua/src/config.ts` 的 `offerSkill` 默认 `true`、`agentPreset` 默认 `'ptc'`；`dsh-web-app/cua.patch.yml` 在 macOS/Windows 挂 `ui-cua` | 实测真实 rc.3 启动后，六颗 Capital preset 的工具表（含 root / collector / junior 的 `run_code` 绑定面 / specialist / retriever / analyst）全部多出 `cua_run_code`；`cua_run_code` 由 `installCuaTools` 在 `createScope(agent.ctx, agent)` 里 `scope.tools.include(PtcToolRegistry)` 注册进 Agent 自己的 scope，`tools.restrict` 删不掉（`restrictable` 不含 own layer） | **P0 改代码**：新增第五颗全局调用期闸门 `registerHostCuaGuard`，对六颗 Capital preset 的 `cua` / `cua_run_code` 调用一律拒绝并记 `agent_tool_policy`；别的 preset fail-open；`ROOT_AGENT_DENIED_TOOLS` 同时点名两个名字覆盖 raw 全局配置 |
| **native root registry 可选 `config.allow`** | `dsh-tool-registry-native/src/index.ts`：`const root = new NativeToolRegistry(); if (config?.allow === undefined) { ctx.tools.setRoot(root); return } ...`；README 说明 `get()` 与 `getAll()` 用同一名称过滤 | 本仓不配置 `allow`，默认路径行为与 rc.2 相同；旧 L30 探针正则只认 `ctx.tools.setRoot(new NativeToolRegistry())` | **探针同步**：L30 改认 `new NativeToolRegistry()` → `ctx.tools.setRoot(root)` 形状；并发分类器断言全部保留 |
| **`chat` 预设工具限制 + 省略工作目录** | `dsh-web-app/presets/chat.patch.yml`、`dsh-sdk-preset/presets/chat.patch.yml`；`dsh-web-app/README.zh.md` | 本仓不消费 chat 预设；`standard` / `ptc` 等组合工具面实测无新增相关项（除上条 CUA） | **零动作**（`smoke:boot` 仍验证 `standard`/`chat` 可解析与远端 roster） |
| **`computer-use` 内置 skill** | `dsh-cua` 挂载 skill registry 时默认注册 `computer-use` skill，`offerSkill: false` 可关 | Capital 角色边界由工具面与 CUA 闸门守；该 skill 进入全局目录但不带工具执行权 | **观察**：不抢同名 skill；CUA 工具调用期拒绝后该目录项无法操作桌面 |
| **`dsh-tools` / PTC / Web / Session** | `dsh-tools` 源码逐字节同 rc.2；`dsh-tool-registry-ptc` 仅 README/版本号变化；`dsh-host-webserver` / `dsh-client-connection` / `dsh-session-*` 无字节变化 | 36 条既有探针中除 L2（Windows 路径）/L30（native 正则）外全过 | **零动作** |
| **Cordis 4.2.1 / Schemastery 3.20.1** | 宿主 rc.3 所有包的 peer/依赖改 `~4.2.1` / `~3.20.1`；安装态实际版本与 rc.2 解析结果相同 | 本仓 package.json 对齐；lockfile 重建 | **P1 清单同步** |
| **其他包** | `dsh-user-questions` 审批超时、`dsh-app-cast` / CUA 动画、`dsh-client-ui-*` 图标与样式、`dsh-working-directory-context` 等 | 本仓均不消费（CUA 原生 UI 仅宿主自己展示） | **零动作** |
| **`dsh-cua-windows` 原生二进制与日志** | rc.3 包内 `native/bin/win-x64/` 更新并带 `dsh-cua-windows.log` | 本仓不打包、不调用原生 helper（只阻止 Capital 调用入口） | **零动作** |

## 3. 实跑验证（适配前 / 适配后）

| 检查 | 结果 |
|---|---|
| 逐包 diff（rc.2 临时 prefix vs 全局 rc.3） | 377 颗升级包中绝大多数只有 `package.json` 版本号与 source map 变化；有行为字节变化且本仓可能相关的仅 `dsh-cua*`、`dsh-tool-registry-native`、`dsh-web-app` 预设、`dsh-user-questions`、`dsh-working-directory*`、`dsh-experimental-liveshare`、`dsh-sdk-preset`；`dsh-tools` / `dsh-tool-registry-ptc` 零源码字节变化 |
| 适配前 `check:dsh`（rc.3） | 2 条失配：**L2**（Windows 反斜杠路径误报）与 **L30**（native registry 形状）；其余 34 条（含 n/a）通过 |
| 适配前真实工具面探针（Windows rc.3，六颗 Capital preset + standard / chat） | Capital 根与五颗角色工具表全部多出 `cua_run_code`；`standard` 也有 `cua_run_code`；`chat` 只有 `web_fetch`；全局 `restrictable` 仅四颗 `team_task_*` |
| 适配后 `check:dsh`（rc.3） | **37 条全部通过**（含新增 L41、修正 L2/L30/L40） |
| 适配后 `smoke:boot`（Windows，真实 rc.3 宿主） | 全绿：预设与角色 `broken=null`、24/24 族行、PTC 行与 runtime、`identityGuards = 5/5`、自注册路由匿名 401 / cookie 200、settings / 插件页 15 行、重复声明预设反向对照失败；Windows 上 scratch profile 改用 junction，无需管理员 / 开发者模式 |
| 适配后工具面复核 | 调用期第五颗闸门在真实 boot 的 global guard 层（smoke 计数 5/5）；`hostCuaGuardReasonFor` 对 Capital 根与五角色拒 `cua` / `cua_run_code`，standard / chat fail-open，拒绝写入 `dc_status` 的 `agent_tool_policy`（`test/root-tool-policy.test.mjs` / `test/apply-integration.test.mjs`） |
| 适配后 `npm test` | **2303 条（2298 pass / 0 fail / 5 skip）**；5 条 skip 含本机 Windows 无 symlink 权限的 storage 用例与本地 Python 哨兵；WSL 复核 `automation-storage.test.mjs` + `contract-registry.test.mjs` **29/29 全过** |

## 4. 迁移方案

### 4.1 决策

| 决策 | 做法 | 理由 |
|---|---|---|
| **D1 基线** | 单基线抬到 `0.3.0-rc.3`：`VERIFIED_DSH_VERSION`、`engines.dsh`、两个 dsh peer、README/CI/CONTRIBUTING 同步 | 按仓库既有约束 `engines.dsh` 下界 ≡ 验证基线；rc.2 会由宿主预检拒载，逼用户先升宿主 |
| **D2 CUA 边界** | 新增 `HOST_CUA_TOOL_NAMES = ['cua', 'cua_run_code']`、`HOST_CUA_DENIED`、`hostCuaGuardReasonFor`、`registerHostCuaGuard`；在 `capital-policy` 行全局注册一次；根 deny 名单也点名两名字 | `cua_run_code` 在 agent own scope，`restrict` 无法移除；调用期 guard 是唯一能按人设判定且 fail-open 别 preset 的面；不关闭用户级 `ui-cua.enabled`（不越权改宿主配置） |
| **D3 探针** | L30 改认 rc.3 native root 安装形状；L41 钉 CUA 默认开启 + own-scope 注入 + 本仓闸门；L40 改 rc.3 区间表；L2 路径用 POSIX `/` 比较 | 不删断言、不改探针掩盖 adapter；新增消费面进账本 |
| **D4 依赖 pin** | devDeps 三个 dsh 包精确 `0.3.0-rc.3`；Cordis `~4.2.1` / Schemastery `^3.20.1`；lockfile 重建 | npm 已有 rc.4，级联 `^` 解析到未验证版本会与 rc.3 peer 冲突；锁在本版验证基线 |
| **D5 Windows smoke** | `smoke:boot` 建 scratch profile 链接固定用 `junction` 类型 | POSIX 忽略 `type`，Windows 普通用户无 symlink 权限时原 `dir` 会 EPERM 退出；不写 `process.platform` 分支以过跨平台闸门 |
| **D6 顺带复核** | 2026-12-20 到期的 `eastmoney_security_profile` / `eastmoney_st_stock_list` 影子按今日上海出口重打均 PASS，撤影转 active | 契约注册表规则要求到期复核，不能默默续期 |

### 4.2 改动清单

- **源/构建**：`src/host-version.ts`、`src/agents/root-tool-policy.ts`、`src/policy-entry.ts`、
  `src/web-retriever/{local-fetch,wind-client}.ts` 版本常量、`lib/` 重建产物。
- **清单**：根与六个嵌套 `package.json` 2.43.0、`engines.dsh`/peer/devDeps、`package-lock.json`。
- **探针/测试**：`scripts/check-dsh-compat.mjs`（L2 / L30 / L40 / 新增 L41）、
  `scripts/smoke-boot.mjs`（5 颗闸门 + junction 链接）、`test/root-tool-policy.test.mjs`、
  `test/apply-integration.test.mjs`、`test/policy-dedup.test.mjs`、`test/host-version.test.mjs`、
  `test/automation-storage.test.mjs`（第二处 symlink 的 EPERM 跳过对齐同文件另两条）。
- **文档**：`README.md`、`CONTRIBUTING.md`、`CHANGELOG.md`、`AGENTS.md` 不动（未改硬约束结构）、
  `docs/dev/{data-roles,chart-presentation,preset-persona}.md`、`preset/capital-generation/README.md`、
  `docs/reference/dsh-surface-ledger.md`（顶部 note / L30 / L32 / L33 / L40 / 新增 L41 / 基线行）、
  本报告与 `.gitignore` 放行。
- **CI**：`.github/workflows/{test,publish}.yml` 安装与注释版本。

## 5. 残余风险

| ID | 风险 | 建议 |
|---|---|---|
| R1 | **CUA 闸门只有调用期一层**：`cua_run_code` 仍出现在直接调用型 Agent 的工具表（own scope 无法隐藏），模型可能看到名字后试一次才收到拒绝 | 已用拒绝文案说明不开放；上游若提供 preset/agent 级 CUA 开关或 own-scope restrict，再切到可见性层 |
| R2 | **`computer-use` skill 进全局目录**：Capital 的 `skill` 工具可加载它，但 CUA 工具调用期被拒 | 不做额外拦截（skill 无执行面）；若上游改成默认注入 prompt，再评估是否也不接受该 skill |
| R3 | **rc.3 是补丁版但基线抬了下界**：仍停留在 0.3.0-rc.2 的用户会被新插件拒载 | 发布说明与 README 已写升级顺序：先升宿主到 rc.3+ 再更新插件；rc.2 用户可留 2.42.2 |
| R4 | **Windows/macOS 真桌面/原生 helper 未人工交互**：只验证了 boot、工具表与 guard，没有实际调用 CUA 观察桌面 | CUA 属宿主功能且 Capital 已封锁入口；如需复核宿主 CUA 本身，另开 standard 会话 |

## 6. 实施结果回填（2.43.0）

- **环境**：Windows 全局 `@deepseek-ai/dsh@0.3.0-rc.3`；Node v24.24.0；临时 prefix 的 rc.2 仅用于逐包对比。
- **验证**：
  - `npm run check:dsh`：**37 条全部通过**（对 rc.3 真包目录；无跳过项除设计 n/a）。
  - `npm run smoke:boot`：全绿（预设与角色 `broken=null`、24/24 族行、PTC、`identityGuards = 5/5`、
    自注册路由 401/200 围栏、settings/插件页 15 行、反向对照）。
  - `npm test`：全量 **2303 条（2298 pass / 0 fail / 5 skip）**；skip 含本机 Windows 无符号链接权限的
    storage 用例（同文件其余两条已按平台跳过）与本地 Python 哨兵；WSL 复核 `automation-storage` /
    `contract-registry` 29/29 全过。
