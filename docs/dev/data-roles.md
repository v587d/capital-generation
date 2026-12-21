# 角色边界与数据调度纪律（详情）

> 索引见仓库根 `AGENTS.md` §1。改 `src/data-collector/`、`src/agents/` 或任一子 persona 之前读这里。
> §编号沿用 `AGENTS.md` 的全局命名空间，代码注释按 § 指向本文件。

## 1.1 各角色的硬边界

- **`data_collector`**：唯一接收上游原始数据的子 Agent；宿主立即持久化到 workspace，每次
  `request_data` 返回一份 DatasetRef 就向主 Agent 发送一次 `dataset_ready`（缓存命中、分页每页也一样），
  每次最终失败发 `data_failed`，所有请求结束再发 `data_collection_completed`。不设单回合能力数量上限，
  根据问题所需证据与实际来源选择，绝不为凑能力而全量遍历。叶子节点——不得创建或指挥下游子 Agent
  （回归 `test/persona.test.mjs`，下同「叶子边界」）。`DatasetRef.time_coverage` 是宿主从落盘行算出的
  真实最早/最晚（无时间列时 `format:'none'`），必须原样转达；不得拿请求区间或 `captured_at` 冒充。`DatasetRef.envelope`（若有）是响应根级标量的只读副本（`trade_date` / `requested_date_clamped` / `available` / `note` / `calculated_at`），用来核对归属日与被夹日期；它不是行、不能 query，同样必须原样转达。
- **`data_junior`**（`subagent_data_junior`）：主 Agent 直接子 Agent，与 data_collector 是兄弟、
  后者不得指挥它；接收 `DatasetRef`，也接没有 Dataset 的假设建模（估值 / 情景 / 敏感性）。用法口径在工具 description、子 persona 与 skill
  `capital-data-profile` / `capital-data-query`，本节只留维护者约束：
  - **⛔ 省往返靠 `isConcurrencySafe: () => true` + 框架并发池**：**不要**改成"一次调用合并返回
    多份 dataset"——会同时废掉体积闸门和 hint。宿主这一侧 **fail-closed**（不标就串行），2026-10-16
    用一次性 headless 探针在真机核过（账本 L30：三颗已声明整批 706 毫秒、三颗未声明 1426 毫秒、
    混发 2116 毫秒——**并发池在第一颗未声明的调用处断开**）。所以两件事要分开判：**标不标按工具定**
    （纯读才标，理由写在注册处注释；`query_dataset` 刻意不标——单颗中位 17 毫秒且成本主体是
    `JSON.parse` + 聚合，单线程下并发也不重叠），**别把已声明的纯读与未声明的调用混进同一个
    `run_code` 程序**（混发只会把纯读那颗一起拖成串行；PTC 的 `Promise.all` 仍走这条分类器）。
  - **⛔ 体积闸门只有一道**：超过 `SAFE_RESULT_CHARS = 7000` 码点返回 `{status:'too_large',
    profile_ref, columns, bytes, facts_bytes, queries_bytes, hint}` 小回执，回执自带体积归因
    （哪边大砍哪边：queries 大 → 去 queries 单走 query_dataset；facts 大 → `columns_of_interest`
    收窄）。**不要**再引入 digest / 裁剪阶梯，也不要因一次重发砍事实块（超预算的成因总是塞多了）。
  - **出图只有一个入口**：`prepare_chart_source` 委派 `visualization_specialist` 出图并汇总
    `chart_ref`（§6 → `chart-presentation.md`）。主 Agent 不出图、不在正文罗列图表文件。
  - **gate 的"必须出图"以委派范围为前提**（2026-09-26 实机冒烟）：主 Agent 说"停在 profile"，
    data_junior 仍按"可视化 gate 是硬步骤"一路出图——工具行为符合协议，但用户的范围指令没被遵守。
    现在两侧都有言：**委派方**要显式写「只到 profile」，**被委派方**认收窄、仍给 gate 结论但不出图，
    并写明"未出图是委派收窄而非数据不支持"。回归 `test/persona.test.mjs`「可视化 gate」用例。
  - **能力边界**：工具面没有外部行情 API、网页检索、通用 filesystem、Python coding，不自查凭据；
    `run_code` 里的 Node 能力也不是这些入口（软边界，见 §1.6）。
    2026-10-23 起它不挂 shell，唯一执行面是 PTC `run_code`（`tool-presentation` 行在 0.3 起直接挂
    `@deepseek-ai/dsh-tool-registry-ptc`）；程序只调度
    已授权工具与做算术，**不是取数通道**，也不读 `capital-data/**` 落盘（§1.6 → `bash-gate.md`）。
    外层 `run_code` 结果只走宿主的 `tool-result-pruner`（8192），本仓不新设第二道闸门；程序只
    `return` 结论是纪律，不是 gate。逐行 / 序列级分析派 `senior-analyst`（§1.9）：它只消费 ref、不读 rows。宿主执行面故障（`worker-exit` / `sandbox-local` / `windows-acl` 等）不是数据缺口：子 Agent 最多重试一次即止损回报，主 Agent 停派发、不改派 senior 直读取数、不继续逐份转交新 DatasetRef。
- **主 Agent 读数据一律委派 data_junior**，绝不直接调用 Dataset 系列工具（工具层拒绝主 Agent，
  `dataset_session_mismatch`）。**这道闸门的判据是人设，不是会话拓扑**（2026-10-19，设计
  `docs/design/agent-preset-four-modes.md` §4.1）：`src/tool-exec.ts` 的 `authorizedSession` 读
  `agentPresets.composedPreset(exec.agent.ctx)`，命中 `src/preset-ids.ts` 的授权集合才放行；
  身份确证不了才回落到旧的"必须有 `parentSession`"，回落路径不比旧判据更宽。所以人类手工开出来的
  角色模式能用自己那套工具，而主 Agent 仍然不能——旧的拓扑写法把两者混为一谈，症状是角色模式的
  每一颗业务工具都报 `restricted to delegated data agents`。判据现场可在 `dc_status` 的
  `session_identity` 里读（`via=preset|topology`）。collector 每送达一份 DatasetRef 就把该份交同一个 junior 先到 profile / query，
  收到 collector 终结消息后才要求综合与可视化 gate；同一 task_id + dataset_id 不重复派发。
- **⛔ 身份判据一律在调用期现读，不许挂在 `agent/created` 上**（2026-10-19 真机实测）：宿主**先建
  Agent、后选人设**（`agentPresets.select()` = `recompose(agent.ctx)` 再 `session.append("agent-preset/selected")`，
  账本 L32），created 那一刻读到的还是创建默认值——装在 created 上的身份闸门对**手开模式一次都不触发**
  （症状：手开 Capital 的 `ocr` `url` 形态真的打到了上游，`dc_status` 里连一条拒绝记录都没有）。
  `tools.guard()` 按 `exec.agent` 判定、与实例绑哪层无关，所以五颗身份闸门（fs 写口 / `ocr` 形态 / 宿主 CUA /
  兄弟名字 `interrupt_agent`+`list_agents` / `send_message` 目标）都**全局装在插件 ctx 上、各一次**；rc.3 默认在 Windows/macOS 开启 `ui-cua`，非 ptc Agent 的 own scope 会多出 `cua_run_code`（`tools.restrict` 删不掉），由 `hostCuaGuardReasonFor` 调用期拒 `cua` / `cua_run_code`、别的 preset fail-open（账本 L41）；
  `agent/created` 只剩两处 restrict（根收敛 + 角色可见性），它们管的是**被委派子会话**那一支
  （可见性真能减掉，手开那一支减不掉）。rc.2 允许整棵树任意互发，`send_message` 闸门按 §5.2
  邻接表收边（根只发直系、同行边见表、specialist 不发）；目标表在 `src/agents/messaging-policy.ts`
  的 `ROLE_MESSAGE_TARGETS`，senior→junior 另有每会话 3 次预算。
- **`visualization_specialist`**：data_junior 的异步子 Agent（0.2.1 起子会话一律异步，one-shot /
  前台模式已随 `backgroundMode` 一起删除），工具表只有 `skill` + `render_chart`；
  spec 由它组装，data_junior 只交"要什么视图"。
- **`senior_analyst`**（preset id 仍 `capital-data-analyst`）：已启用（内部角色）；边界、工具面、直连语义见 §1.9，不持有取数工具，补数经主 Agent（§1.4）。
- **`web_retriever`**：纪律见 §4.1（`web-retriever.md`）。

## 1.2 两条数据边界（必须分清；2026-09 放宽仅此一处）

- **消息边界（不放松）**：Agent 间消息只传 `DatasetRef`、表结构、profile 引用和统计结果，
  **禁止携带原始 rows**。
- **工具返回边界（有界放松）**：`profile_dataset` 对 data_junior 返回宿主算出的事实（字段以
  schema 为准）；文档型 Dataset 额外返回有界 `document`（`MAX_DOCUMENT_CHARS = 6000` 码点，
  留在剪枝阈值 8192 以内，截断逐条写进 `omitted`）。原始 rows **仍然不进** data_junior 上下文。

## 1.4 `data_gap` 与回合语义

- **`data_gap` 不需要插件代码**：data_junior 用 `send_message({ agent: "lead" })` 向主 Agent 发
  **补数据请求**（细则在 persona 与 skill `capital-data-protocol`，两侧都有断言）。rc.2 的树内名字
  固定 `lead` 指根；子 Agent 不再收到 parent id，`agent_id` / `PARENT` 都是旧词汇。
- **中继与直连边界**：取数链仍由主 Agent 调度——collector 的 `dataset_ready` / `data_failed` /
  `data_collection_completed` 可直达 data-junior / senior-analyst，主 Agent 仍是范围与补数闸门；
  junior 的 `data_gap`、senior 的新数据请求一律先回 `lead`。同行直连只有 §5.2 邻接表里的边，
  表外目标（兄弟/孙 Agent）由全局 `send_message` guard 拒绝。
- **`analysis_data_request` 与 `data_gap` 同构**：analyst 用 `send_message` 向主 Agent 发补数请求（`{type:'analysis_data_request', task_id, analysis_id, need, blocking, already_have, suggested_query}`，见设计稿 §6.2）。主 Agent 是**范围闸门**：只转交 brief 内的请求，超出范围或目标已满足就拒绝并说明。取回新 refs 后发回**同一个** analyst（continuable 复用、不新建同角色）；`blocking: true` 未决时主 Agent **不得写最终答复**，必须先补数或让 analyst 明确降级 partial。暂不设轮次硬上限，出现“连续 blocking 仍不收敛”的 bad case 再评估。
- **子 Agent 结束本轮 ≠ 任务完成**：等数据的子 Agent 会先结束回合。委派清单用 `waiting_data`
  标记；收到结算通知不得认定完成、不得新建同角色实例。
- **最终结论前对账结算通知**（真机 `01d6197b`：回传先到、结算后到，结论被切成两个消息）：收齐
  每个子 Agent **最后一次交互之后**的全部结算通知才写结论。对账只约束顺序 ≠ 完成判定；不是猜
  轮号（那条路见 §6.3 → `chart-delivery-events.md`）。回归 `test/persona.test.mjs`「对账结算通知」。
- **对账必须是逐行产物，不是心算**（真机 `cst7n9j3` turn 11 复发，规则当时已存在但被跳过）：
  data_junior 汇总回执先到、结算通知 **14s 后**到，而结论生成占了 **156s**，主 Agent 在 reasoning
  里直接写 "All three roles done" 就开始综合——把回传正文（"7/7 完成、pending = 0"）当成了完成
  证据。框架侧没有商量余地：step 边界 inbox 非空就必然再开一个 step 投递那条结算，turn 不会结束
  （对比同一会话 turn 9→10：结算到达时 turn 已收，splice 目标是 `next-turn`，落成干净的新轮）。
  所以修法是把沉默的判断变成必须输出的**结算对账表**（格式与"✗ 只能被结算通知翻正"的判据在
  skill `capital-orchestration` §6.1），漏计会表现为自相矛盾的行而不是悄悄溜过去；结论已被追上的
  处置（无新增信息只回一行、有新事实才重写）同节。回归断言在 `test/persona.test.mjs`
  「对账表」与「skill 内容」两处。

## 1.5 capability 发现与体积预算

- `data_key` 是宿主内部路由字段，不进模型协议；模型侧只用短小全局唯一的 capability 名。
- **三级发现（索引 → 分片 → 详情）**：`list_capabilities()` 返回十行主题索引
  `topic|中文|条数|码点|例子`；带 `topic` 返回该片 `capability|summary|paginated` 行；
  `describe_capability` 给 `description` / `input_schema` / `output_fields`。三段都不带 schema。
  新增 Fuyao 端点必须同时写 `summary` 与 `description`，并在 `catalog-taxonomy.ts` 登记
  topic；缺登记由 `test/data-collector-hub.test.mjs` 点名。
- **`output_fields` 只是 `output_schema` 的投影**：一行一字段 `路径:类型[:说明]`，`?` = 上游可能给
  `null`，`[].` = 数组元素的字段。改成投影是因为逐列 JSON Schema 让详情体积按**列数**增长（每列 ~55
  字符，72 列 = 4699 字符，第一次注册就打穿 4096）；字典每列 ~15 字符。**权威声明仍住
  `output_schema`**，护栏与 §9.6 的返回值校验照旧按 schema 走，字典不构成第二份真相。
- **行数组位置由数据源声明**：`guard.itemKey` → `rowShape`，存储层不靠 `data.item` 猜（实测龙虎榜
  在 `stock_items`）。**新增端点若行数组不叫 `item`，必须在 guard 写明 `itemKey`**。
- **分片预算**：pruner 的 `thresholdChars` 仍是宿主真实上限（8192，且不能按 Agent 区分）；模型侧
  按条送：索引 <1024、单片 <2048 软目标 / 4096 硬上限、单能力详情 <4096。全目录不合成单条结果；
  需要时可十片全取，片数按问题定、不设上限。
  能力总数增长先由 `catalog-taxonomy.ts` 落到某一片，片内超预算才失败，不再直接撞 6144；
  `test/data-collector-hub.test.mjs` 先失败。

## 1.7 单轮等待：`wait_for_agents`

- **问题**：宿主把根 inbox 的每条消息都当成新的 step；子 Agent 每发一次回传或结算通知，都会把主
  Agent 从收尾步重新唤醒，同一任务因此被拆成多个可见轮次——界面只展示最后一轮，中间结论被折叠。
- **出口**：根 preset 挂 `tools/orchestration`，只注册 `wait_for_agents`。工具在**一次调用内**等待：
  先 `ctx.subagents.waitForTreeWork(root)`（rc.2 名字；运行时保留 `waitForChildren` 回滚兜底）观察整棵
  子树，同时听根 inbox 的 `agent/inbox/inserted`；
  任一可执行消息到达、子树收敛或 30 秒片到期就返回。这样中间回传仍在同一回合内处理，不落成新 turn。
- **四态**：`all_settled` = 没有在推进的子树，进入逐行对账；`message` = 有 `agent-message`（下一步带上，
  处理后继续等）；`user_input` = 用户插话；`timeout` = 片到期，`running` 列出仍存活的子 Agent；仍有
  `running` 就继续等，无法继续才如实说明。`timeout` 既不是完成也不是失败。
- **纪律**：委派 / `send_message` 后先等，不以“请稍候”式可见正文结束回合；`wait_for_agents` 是
  ordering barrier（不声明并发安全），不能用 `list_agents` 轮询代替；`data_gap` 仍是工单，处理后发回
  同一个子 Agent 再等。`waitForTreeWork` 只等**推进中**的子树；空闲但在等父消息的子 Agent 不算完成，
  仍按 §1.4 的 `waiting_data` 对账。空的 `all_settled` 只说明生命周期收敛，回传正文仍不构成结算 ✓（§1.4）。
- **失败面**：`subagents` 服务缺失或两个方法都不在场时工具响亮失败并点名
  `waitForTreeWork`/`waitForChildren`；等待方法没有 abort 参数，取消由工具
  自己的 signal 竞速处理，后台观察不会写入 inbox。实现 `src/agents/wait-for-agents.ts`；宿主契约
  账本 L36；回归 `test/wait-for-agents.test.mjs`、`test/persona.test.mjs`。

## 1.8 角色树
```text
main Agent (lead)
  +-- data-collector   外部取数，立即持久化，只回传 DatasetRef
  +-- data-junior      质量 / 建模 / 统计 / 可视化 gate（PTC `run_code`），只回传 profile_ref / 聚合结果 / chart_ref
  |     └── chart-<n> (visualization_specialist)  异步出图，只回传 chart_ref / 小回执
  +-- senior-analyst   受控分析模块（根直系叶子，Phase 3 启用，不挂 data-junior）
  +-- web-retriever    网页材料获取（一次一个）
```

会话内名字是树内路径：根固定 `lead`，直系是 `data-collector` / `data-junior` / `web-retriever` / `senior-analyst`，孙 Agent 形如 `data-junior/chart-1`；历史 child 没有 name 时用 session id（不含 `/`）列出。
