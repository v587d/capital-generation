# senior_analyst 边界与直连语义（详情）

> 索引见仓库根 `AGENTS.md` §1。改 `capital-data-analyst` preset、`src/analysis/`、`python/analysis/`
> 或角色间消息边之前读这里。§编号沿用 `AGENTS.md` 的全局命名空间。

## 1.9 `senior_analyst` 边界与直连语义

**状态（Phase 4 完成）**：`tools/analysis` 六颗工具、宿主校验与产物落盘可用；`hello`（环境自检）与
`financial_quality`（首个真实模块，三张报表按报告期对齐）都跑通，golden case 由手算冻结；senior preset 与
委派行已启用，主 persona 按需路由，四册 skill 各有 duty 点名。直连已按邻接表开启，收尾四条同时生效。

### 身份：四个层各一个值，不许互相替代

| 层 | 值 | 落点 |
|---|---|---|
| 卡片显示名 | 高级分析师 | preset `config.name`（内部角色，不进选择器） |
| 角色语义键 | `senior_analyst` | 模块 manifest `roles`、精选方法路由 |
| 树内名字 | `senior-analyst` | 主 persona 固定的 `name`，`send_message` 目标 |
| preset id | `capital-data-analyst` | `config.id` = 会话日志身份，**不能改** |

`config.id` 已写进历史会话，改名后旧会话 `agent-preset/not-found`；旧语义键 `data_analyst` 只作精选方法路由的兼容别名。`test/persona.test.mjs` 把这张表钉死。

### 工具面（叶子，无子 Agent）

`tools/analysis`（六颗）+ `tools/time` + `skill` + `send_message`。**不挂** `tools/dataset-read`：
senior 只消费 ref、不读 rows。调用级另外 deny `interrupt_agent` / `list_agents` / `wait_agent`
——三者由 `tool-subagent-control` 行焊进来，只能 deny 不能 restrict；`wait_agent` **只加在 senior
的角色面上**（data_junior 有出图子 Agent，共享常量一起禁会拆掉它的 barrier）。
`wait_agent` 的 deny 只加在 senior 的角色面上（Phase 3 落地，`ANALYST_DENIED_TOOLS`），别并进
`SIBLING_DENIED_TOOLS`；「何时派 senior」的文案在主 persona 路由段。

### 直连（D2）：邻接表就是全部允许边

下表就是 `src/agents/messaging-policy.ts` 的实际允许边（`ROLE_MESSAGE_TARGETS`）；表外目标由调用级
guard 拒绝，能力上仍可互发——**这是路由纪律不是安全边界**。

| 发送方 | 允许目标 |
|---|---|
| lead | 仅直系子 Agent |
| data-collector | data-junior、senior-analyst、lead |
| data-junior | senior-analyst、lead |
| web-retriever | senior-analyst、lead |
| senior-analyst | data-junior、lead |
| visualization-specialist | 无 |

唯一保留的闸门：senior **不得**直接向 collector / retriever 要新数据或新检索，范围仍在 lead；
对 junior 只能请求"用已有 Dataset/profile 做计算"。

- **闸门看字符串，不是边界**：`tools.guard` 同步、读不到 `resolveName` 结果，而 `send_message`
  把任意非斜杠串当 session id 透传，已知深孙的 session id 与直系名在形状上不可区分。所以这是
  路由纪律（防误发），不要写成安全边界。
- **信封没有宿主校验**：`send_message` 只判目标、不解析 `message` 正文；`protocol` 信封是模型侧
  约定，真正需要确定性保证的 refs / 数字 / 状态必须走工具返回值。
- **收尾四条**（缺一条就多轮或少结论）：① peer 往返进 `analysis_result.peer_exchanges[]`，
  `answered:false` 时写 `completed` 是 Tier 1 硬拒；② 同一 task 的补计算往返 ≤ 3 次：发送侧 guard 按
  senior 会话计出向 peer 次数（第 4 次直接拒），`submit_analysis` 再按 `task_id` 查记录，超 3 条抛
  `analysis_peer_budget_exhausted`；③ 对账表新增 `waiting_peer` 行（`capital-orchestration` §4/§6.1/§7），
  空闲等 peer ≠ 完成，只有 lead 收到最终回执才可记完成；④ `src/agents/settled-wake.ts` 的 admit 只认向根
  投递过 relay 的子 Agent，只跟 peer 通信的可能多唤醒一个空轮——**是噪声不是数据丢失**，首版接受。

> ⛔ **工具 schema 只能写宿主的 JSON Schema 子集**（`dsh-tools`：`type` / `oneOf` / `properties` /
> `required` / `additionalProperties` / `items` / `enum` / `const` + 注解）。写 `anyOf`、`maxItems`、
> `maxLength` 不会报在测试里，而是**整族行注册失败、角色 preset 在 boot 期 broken**（2026-11-24 启用
> senior preset 时正好踩到：6 颗工具全挂）。预算/条数上限因此写在 `validateArtifact` 的代码检查里；
> `test/analysis-tools.test.mjs` 逐定义扫关键字。

### 四册 skill（每册都被一条 duty 点名）

| 分册 | 管什么 | 点名它的 duty |
|---|---|---|
| `capital-senior-analysis` | 总流程、工具地图、失败处置 | duty 0 |
| `capital-analysis-evidence` | 快照输入、缺口分类、补数请求 | duty 1 |
| `capital-analysis-synthesis` | claims、反证、冲突、情景、失效条件 | duty 3 |
| `capital-analysis-validation` | 数字锚点、引用、Tier 分级、体积预算 | duty 4 |

每册正文 ≤7680（`正文 + 512 ≤ 8192` 剪枝阈值）；只点名不加载等于规则永不生效，
`test/persona.test.mjs` 逐册钉住"文件存在 + duty 点名 + 体积"。persona 只放每轮硬规则，细则全在册子里。

### 契约与校验（迁出）

快照/Run/Artifact 落盘契约、模块代码哈希、PIT 与校验分级见 `docs/dev/analysis-contract.md`
（§1.10–§1.12）；本文只保留角色边界、工具面、直连与 skill 路由。

### 授权与错误码（实现口径）

- 六颗工具一律走 `src/tool-exec.ts` 的 `authorizedSession(..., ANALYSIS_PRESET_IDS)`：**没有第二份判据**。
- 授权失败的 code 复用既有 `dataset_session_mismatch`（不新增 `analysis_ref_unauthorized`，避免两套错误
  并存）；其余失败用 `analysis_*` 稳定码。
- `analysis_not_implemented` 只是 Phase 0 占位，Phase 1 起不再出现。
- 并发：全局最多 2 个分析进程；同一快照串行（并发会让 `run.json` 索引互相覆盖）。
- 取消：abort 先 SIGTERM，5s 未退再 SIGKILL（`src/python-runtime/probe.ts`）。

### 回滚

preset 与委派行保持 `disabled` 即可回滚；直连单独回滚 = 把 `ROLE_MESSAGE_TARGETS` 每个角色改回只留
`lead`（peer 预算表可留着，不再触发），不动工具面；`tools/analysis` 族行可单独摘掉（角色少一族工具，不崩）。不删旧 preset id。
