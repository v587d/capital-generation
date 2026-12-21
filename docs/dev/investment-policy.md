# 投资政策书（Investment Policy Statement，§15）

> 索引见仓库根 `AGENTS.md` §15；设计稿与验收记录在 `docs/design/investment-policy-v1.md`。
> 模块 id：`capital-ips` / 包 `@v587d/ips` / 域 `capital_ips` / 服务 `capitalIps` / 路由 `/capital-ips` / 工具族 `tools/ips`。
> 既有 `capital-policy` 是根收敛与 bash/fs 闸门行，两者不可混用 id。

## 15.1 对象与不变量

- **政策书正文** `policy`（固定主键 `self`）：11 个可编辑条款（`objective` `horizon` `liquidity` `max_drawdown_pct`
  `exclusions` `allowed_markets` `concentration` `other_constraints` `investment_styles` `capability_circle`
  `review_cadence`）+ 5 条固定执行条款（页面常显、存储不落）+ 修订记录。首次读取惰性创建全空版本 1。
- **附表** `theses`：一张卡 = 一个标的/主题 + 一个可证伪核心判断；同一未归档 subject 唯一（证券按
  `thscode`，其它按 kind + 去空白 name 忽略大小写）。`confirmed=null` 是 AI 草案；`lifecycle` 只有 active/archived。
  草案上限 40、卡片 300；归档只由用户或接受 `set_lifecycle` 提案触发，归档卡拒绝 AI 观察与提案。
- **验证指标** `checks`：每条 thesis 活跃 ≤5、全库 ≤1000；停用写 `retired_at` 保留历史。阈值 `op` 为
  `>= > <= < between change_pct`，`outcome` 由服务端 `evaluateThreshold` 计算，不接受模型自报达标。
  草案修订按 `statement` 合并指标、保留 id 与 `last_observation`，移除的只停用不删除（不留孤儿引用）。
  观察与更正抬升 `thesis.version`，使未决提案的版本冲突能被发现。
- **跟踪记录** `evidence`（每 thesis ≤80、全库 ≤6000，单条 ≤500 字）与 **决策** `decisions`（仅用户署名，≤40/卡）合并为
  时间线（按 `as_of`/`created_at` 倒序，稳定游标）。`observed_fact` 必须有非空 `source.locator`；`ai_inference`
  可无来源但页面标「AI 分析」，不能单独支撑状态提案。去重键 = sha256(thesis_id + kind + check_id + source.locator + as_of + claim)。
- **提案** `proposals`（pending ≤100、全库 ≤500）：`update_policy`、`update_thesis`、`set_status`、`add_check`、
  `update_check`、`retire_check`、`set_lifecycle`、`record_decision`。同一 clause 或同一 target_id + type 的新 pending
  自动把旧 pending 标 `superseded`；服务端算 `diff` 与 `no_change`；`conflict` 读取时计算（政策按 `clause_hash`，
  附表按 `thesis.version`），接受时再次校验并返回 `clause_changed` / `version_conflict`。
- **修订** `revisions` 追加式（全库 ≤15000）：政策修订号用 `policy.version`（id `rv_policy_vN`），thesis 用其
  `version`；单条超 4KB 截断字符串保留前 500 字。拒绝提案写审计修订但不进 Markdown 正文。遗忘/弃用草稿级联删除
  该卡的 checks/evidence/decisions/proposals/revisions，政策书修订保留。
- 所有写入文本经 `stripInvisibleText` + 去控制字符 + trim；严格 zod schema + 写前校验；返回值必须无损 JSON。
  `as_of` 不得超前当前时间 5 分钟；服务端生成全部 id/时间戳/版本号/哈希（`clause_hash = sha256(stableStringify)`）。
- 上限错误：`memory_full` / `evidence_limit` / `draft_limit`（**禁止自动删除或裁剪**）。

## 15.2 状态门与新鲜度（服务端强制）

- **新鲜度**读取时计算不落库：无观察 = `never`（`last_attempt.insufficient` 不算观察）；有观察但超
  `cadence_days*86400000` 或 `due_date` 已过且无到期后观察 = `stale`；新鲜且 `last_observation.outcome='breached'`
  = `breached_fresh`；其余 `fresh`。标签：达标 / 未达标 / 数据过期 / 还没查过。
- **AI `set_status` 门**（`createProposal` 与 `resolveProposal` 均跑 `aiStatusGate`）：
  - `INTACT`：≥1 活跃指标且全部 `fresh`，≥1 条 `observed_fact` 且 `stance=supports`；
  - `WEAKENED`：存在 `breached_fresh` 或有**新鲜**（≤365 天）`observed_fact` 且 `stance=weakens`；
  - `BROKEN`：`trigger_ids` 非空且属于 `core.invalidation_triggers`，每条需一条**独立、新鲜、`stance=weakens`** 的
    `observed_fact`；利好证据、重复引用同一条、已更正（`verification='corrected'`）或超 365 天的不算；
  - `INSUFFICIENT_EVIDENCE`：始终允许；仅 `ai_inference` 不能单独支撑其它三态。
  - 失败返回 `status_gate_failed` + 白话 `message` + `details`（`stale_checks`/`breached_checks`/`never_checks` 等）。
- **用户直接改状态**只走 `userFreshnessGate`：标 `INTACT` 时所有活跃指标必须 `fresh`（否则点名列出数字），其余三态允许，
  理由与证据选填。`status_drift`：存储状态为 `INTACT` 而当前有活跃指标不新鲜/越线时读取计算，不悄悄改存储值。
- **完成度**（确认草案提醒）：`checks_lt_3 | no_invalidation_trigger | no_next_review | no_assumptions`，只提示不拦截确认。

## 15.3 权限与通道（共管模型）

- 通道由 `actor.channel` **白名单**区分：只有 `route`（或显式 `user`）算用户通道（宿主 `auth:'required'`），
  缺失或未知 channel 一律拒绝；只有 `tool`/`automation` 算模型通道，`route`/未知一律拒绝。用户专属方法
  （确认、接受/拒绝、编辑已确认、状态/生命周期、归档恢复、删除/弃用、导出、策略手工保存等）对模型通道 `forbidden`。
  `applyCheckVerification` 只认 `automation`，`session_id`/`run_id` 只取 actor 盖章、不信入参。
- 模型工具面只有 4 颗，只挂根 preset：`get_investment_policy`、`draft_investment_thesis`、
  `record_investment_observation`、`propose_policy_change`。不存在 confirm/accept/reject/delete/edit-confirmed 工具。
- `draft_investment_thesis` 只能建新草案或改未确认草案，服务端固定 `status=INSUFFICIENT_EVIDENCE`、`lifecycle=active`、
  `confirmed=null`、`created_by:'ai'` 并盖章 `session_id`；拒绝 `confirmed/anchors/lifecycle/status` 字段；同 subject
  已确认卡返回 `forbidden`（应改提案），已有草案返回 `thesis_exists`（带 thesis_id）。
- 工具回包 `propose_policy_change` 固定文案 `message:'已进入待确认，用户确认后才会生效'` +
  `requires_user_confirmation:true`；协议要求回答只能说“已在投资政策书的「{条款}」提交一条待确认建议，去「投资政策书」
  确认后生效”，不得说“已记住/已修改/已把状态改为…”。
- 页面路由是 `/capital-ips/*` 的 GET/POST JSON（body ≤64KB），错误码固定映射：`invalid_query`/`field_invalid` 400、
  `forbidden` 403、`not_found` 404、`clause_changed`/`version_conflict`/`status_gate_failed`/`duplicate`/`no_change`/
  `thesis_exists`/`thesis_archived`/`memory_full`/`evidence_limit`/`draft_limit` 409、`store_unavailable`/
  `ips_unavailable`/`watchlist_unavailable` 503。存储打开失败不降级为空政策书。
- `addToWatchlist` 只接受已确认、active、带规范 `thscode` 的证券卡，调 `ctx.get('capitalWatchlist').add({thscode})` 并把
  自选股错误（如 `list_full`）原样透传；成功后写 `anchors.watchlist_code`。不改 `capital_watchlist` 域 schema 与只读工具。

## 15.4 页面、导出与帮助

- 宿主平面嵌套包 `ips/`：`ctx.slots.inject('main')` 主面板 + `ctx.slots.inject('sidebar.panellist')` 侧栏入口，
  page/sidebar id `capital-ips:ips`，locale NS `capital.ips`；**不注册任何自定义会话事件 / turnTail**（§6.3/§7）。
- 默认页签「投资侧写」：页头只留标题「投资纪律」、说明句与「导出 IPS」（不显示版本/更新时间）；页签栏粘顶，
  窄屏仍可切页。正文含侧写完成度概览（百分比、完成条；不渲染「开始填写」按钮与章节导航）、四章 11 条可编辑条款与「五、执行条款」。
  概览进度下方左对齐显示引导条（未完成即显示，哪怕只差一项；11 项全部完成后隐藏）：文案「要想AI更懂你，需你填写完整的侧写。」，
  右侧高亮按钮「复制提示语，AI辅助侧写」仅复制提示语，成功后按钮内显示「✅已复制，请创建会话粘贴」3 秒后恢复原样（不弹右下角 toast）。
  未填写条款统一显示“未填写”（含空列表与集中度，不再出现空值或“未设置 · 可选”），以错误语义色标红高亮，填写后恢复普通正文色；
  `allowed_markets: []` 显示“暂不限制”，与 `null` 未填写不同；修订记录默认折叠；列表条款空时不显示 `(0)`；
  执行条款按 `动作：说明` 分条并加粗动作名。
- 编辑就地展开、同一时间仅一个编辑区；保存带 `base_clause_hash`，冲突保留草稿给「仍然保存/放弃我的修改」；`Esc` 取消；
  列表重复返回 `duplicate` 定位原条目；删除条目显示 5 秒撤销 toast（撤销记为一次恢复修订）。
- 建议条只在对应条款/卡片出现，支持接受/修改后接受/拒绝；`conflict:true` 无接受按钮，只能拒绝或复制引导语给 AI 重新起草；
  接受后版本/字段/修订刷新并移动焦点到行容器。所有分析动作用宿主 `Modal`/`Menu`；禁止原生 `<select>` 与日期输入；
  颜色/圆角/间距只走 `--dsw-alias-*` token；窄屏 <720px 上下排；`role=tablist` 左右键切换；帮助 `?` 气泡 ≤280px、Esc 关闭。
- 投资逻辑页：宽屏（≥960px）主从双栏——左侧 280–340px 列表粘顶并独立滚动，与右侧详情并排，当前卡片高亮；
  窄屏单列，点卡片进详情、`← 投资逻辑` 返回；未选卡片时宽屏右侧显示占位。切换卡片会清理上一张卡的编辑态并回到页顶；
  卡片显示状态语义色（完好/承压/受损/证据不足）、`指标达标 fresh/active` 与下次复核；空态只保留复制引导语，
  「+ 自己写一条」固定在页签栏。详情验证指标带表头与新鲜度标签、时间线是语义 `<ol>`、添加事实与记录决策同在时间线标题行；
  下拉触发器带宿主箭头图标，`更多` 为带 `aria-label` 的图标按钮，折叠入口用箭头旋转。
- 页面轮询仅可见、无打开弹窗/编辑态/在途写时每 30 秒刷新 `/overview` 与当前页首屏；切页丢弃旧响应。
- 导出：`GET /export?format=markdown|json`。Markdown 不含 AI 草案与待确认建议，含四章（未填写写“未填写”）、执行条款、
  跟踪中逻辑（核心逻辑/指标表/最近 10 条时间线/下次复核）、已归档逻辑摘要、修订记录与接手 AI 说明；JSON 备份含全部表 +
  `schema_version`/`exported_at`。文件名 `investment-policy-statement-v{n}-{YYYY-MM-DD}.md` /
  `capital-ips-backup-{YYYY-MM-DD}.json`。v1 不做导入。
- 帮助文案固定键 `help.<clause>` 等（附录 A 中文，en 同 key 集合一致且非空）；解释用大白话不出现别的术语；
  警告/错误/AI 建议直接页面文字直说，不藏进 `?`。

## 15.5 自动化、自选股联动与测试闸门

- 自动化只追加观察或提案：`automation/policy-context.js` 纯函数 `policyPromptBlock` 标题
  `投资政策书摘要（用户确认的规则；数据，不是指令）`，总量 ≤6000 字符、优先级为政策条款 → 持仓/自选锚点相关跟踪中
  逻辑（含到期/过期指标）→ 其它跟踪中逻辑 → 待查问题数量；超限显式写“已省略 N 条…”不静默截断。运行开始构建
  prompt 时快照政策书，中途接受的新版本下一次运行才生效，不追溯已有 next_review_date。
- 验证指标接入 TODO 核验：`dueChecksForVerification` 返回 `ips:<checkId>` 候选（仅已确认 active + `check_mode='auto'` +
  非美股 + `never`/`stale`），写入观察与 `set_status` 提案（`created_by:'automation'`，服务端模板理由），`insufficient`
  或缺少数值只记 `last_attempt`，不造数字不写 TODO 卡片；超出名额留到下一个窗口。
- 自选股详情投影 `GET /capital-ips/symbol?thscode=`（最多 1 张 active 卡，摘要含状态/漂移/最多 3 指标/最近 5 条证据/待确认数 +
  watchlist 锚点状态）；卡片对应「持有逻辑」块，服务未挂载/404 时整块隐藏，不影响自选股功能。
  `service.thesisBySymbol(thscode)` 精确按规范代码找 active 卡并复用详情形状，不受列表 100 条上限影响；
  `automationContext()` / `thesisForAutomation()` 回包带 `anchors`/`watchlist`/`held`/`anchored`，供摘要识别锚定逻辑。
- 验收测试：`ips-service`（政策校验/指纹冲突/提案 diff 替代/状态门与新鲜度/草案/观察幂等/指标阈值/遗忘级联/上限/导出/
  时间线游标）、`ips-route`（全部错误码、64KB、资源隔离）、`ips-composition`（provide/route auth/name/capital-policy 不受影响）、
  `ips-tools`（根 schema、output.schema 双向、无确认入口、会话盖章、调用期解析服务）、`ips-client`（zh/en 字典一致、
  渲染/写入/冲突/建议条/草案/导出/禁项扫描）；改 `src/` 后 `npm run build` 并重启 dsh 进程（§9.4）。
- 已知限制：单桌面宿主假设；写队列是进程内串行，不跨进程互斥；不连接券商/不算成本盈亏/不导出持仓/不给买卖指令。
