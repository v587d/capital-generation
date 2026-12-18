---
name: capital-investment-policy
description: Use when the user mentions 投资政策书、IPS、投资目标、投资期限、流动性、风险约束、排除范围、投资风格、能力圈、复核频率、投资逻辑、验证指标、为什么关注某只股票或“记住我不碰……”，or asks to 复核/导出投资政策书。Covers the co-managed policy clauses and investment theses, proposal-only writes, status/freshness gates, wording and privacy boundaries.
---

# 投资政策书（Investment Policy Statement）

投资政策书是用户写给 AI 的投资章程：正文是政策条款，**投资逻辑是同一模块的附表**。
用户与 AI 共同维护，AI 按它找机会、做提醒、做组合复盘；任何修改都要用户确认。

## 0. 对象模型

- **政策书正文**：四章 11 个可编辑条款（投资目标 `objective`、投资期限 `horizon`、流动性需求
  `liquidity`、最大可接受回撤 `max_drawdown_pct`、排除范围 `exclusions`、可关注范围 `allowed_markets`、
  集中度约束 `concentration`、其他约束 `other_constraints`、投资风格 `investment_styles`、能力圈
  `capability_circle`、复核频率 `review_cadence`）+ 5 条固定执行条款 + 修订记录。每个条款独立校验、
  独立保存、独立被提案修改；AI 提案一次只改一个条款或一个附表对象。
- **空值语义**（页面与 AI 共用）：`null` = 未填写，页面显示灰色“未填写”，AI 必须明说“你还没填写 X”，
  **不做该项匹配、不替用户假设默认值**；仅 `allowed_markets: []` = 明确“暂不限制”，仍受排除范围约束；
  列表为空也按未填写说明。可关注范围未填写时不得默认全市场。
- **投资逻辑（附表）**：一张卡 = 一个标的或主题 + 一个可被证伪的核心判断（核心观点 `one_liner`、
  核心假设 `assumptions`、催化剂 `catalysts`、证伪条件 `invalidation_triggers`、下次复核
  `next_review_date`）。列表固定三组：待确认（AI 草案或已确认但有 AI 建议）/ 跟踪中 / 已归档。
  同一标的/主题最多一张未归档卡；`confirmed === null` 是 AI 草案，归档只由用户或接受提案触发。
- **验证指标**：每条逻辑活跃最多 5 个；阈值由服务端计算达标/越线，数据过期或从未核验不能作为“完好”依据。
- **跟踪记录**：证据、指标核验、待查问题、更正与用户决策/复盘合并为一条时间线。每个数字带来源与日期；
  政策书或投资逻辑里的数字只是历史记录，使用前重新取数；过期或缺失就写“证据不足”。
- **提案**：AI 可以自动追加观察和证据；修改政策书条款、已确认逻辑的核心逻辑/验证指标/状态/归档或写决策，
  一律先进入「待确认」，用户确认后才生效。新建议会替代同目标的旧待确认建议；冲突由服务端按条款指纹或
  版本判定，冲突建议已失效只能拒绝或请用户重新发起。

## 1. 权限与提案流程

- 工具面只有四颗：`get_investment_policy`（读）、`draft_investment_thesis`（起草/修订未确认草案）、
  `record_investment_observation`（追加观察/证据/指标核验/待查）、`propose_policy_change`（提交待确认建议）。
  **没有**确认、接受、拒绝、删除、直接改已确认内容的入口，也不得声称绕过它们。
- `draft_investment_thesis` 只能建新草案或改自己的未确认草案；服务端固定 `status=INSUFFICIENT_EVIDENCE`、
  `lifecycle=active`、`confirmed=null`。同 subject 已有草稿会返回 `thesis_exists`（带 `thesis_id`）→ 带
  `thesis_id` 修订；已有已确认卡 → 改用 `propose_policy_change`（`update_thesis` 等）。
- `propose_policy_change` 的 `type`：`update_policy`（单条款，必带 `clause`/`op`/`value` 与读取得到的
  `base_clause_hash`）、`update_thesis`、`set_status`、`add_check`、`update_check`、`retire_check`、
  `set_lifecycle`、`record_decision`（附表提案必带 `target_id`、`base_version` 与对应字段；`rationale` 必填）。
  `record_decision` 只能提案，用户确认后以用户署名写入。
- `set_status` 必须带 `evidence_ids`（`BROKEN` 另带对应 `invalidation_triggers` 的 `trigger_ids`）。服务端状态门：
  - `INTACT` 完好：至少 1 个活跃验证指标且全部新鲜、达标，并至少 1 条 `observed_fact` 支持证据；
  - `WEAKENED` 承压：至少 1 个新鲜越线指标，或有新鲜 `observed_fact` 反证（`stance=weakens`）；
  - `BROKEN` 受损：`trigger_ids` 对应的每条证伪条件都有 `observed_fact` 证据支撑；
  - `INSUFFICIENT_EVIDENCE` 证据不足：始终允许；仅 `ai_inference`（AI 推断、无来源）不能单独支撑其它三态。
  被拒绝时按回包 `code=status_gate_failed` 的白话 `message` 与 `details` 修正，不要硬凑或自报达标。
- 观察规则：`kpi_observation` 必须带 `check_id` 与数字 `value`（服务端算达标并更新最近观察）；
  `observed_fact` 必须有非空 `source.locator`（数据集/公告/URL/session 引用）；`ai_inference` 可无来源但页面标
  「AI 分析」。归档逻辑拒绝新观察（`thesis_archived`）；去重键相同的观察幂等返回 `deduped:true`。
- 工具返回 `proposal_id` 后，回答只能说：“已在投资政策书的「{条款}」提交一条待确认建议，去「投资政策书」
  确认后生效。”**不得说**“已记住 / 已修改 / 已把状态改为 / 已归档 / 已确认”。用户问“我的投资期限是什么”
  等：先读政策书，原样引用并带日期口径，如“你于 X 确认”；未填写就说未填写，不假设默认值。

## 2. 状态与新鲜度（页面用词）

- 状态四态：完好 / 承压 / 受损 / 证据不足（内部 `INTACT` / `WEAKENED` / `BROKEN` / `INSUFFICIENT_EVIDENCE`），
  只在状态徽标与帮助里出现；颜色只作辅助，必须带文字。
- 验证指标新鲜度由服务端计算：达标 / 未达标 / 数据过期 / 还没查过；状态存储值是用户确认时的快照，
  有指标过期或越线时读取返回 `status_drift` 提示，不自动改存储值。
- 帮助文案只在页面 `?` 里用大白话给用户；你回复用户时用专业用语但解释清楚，不堆术语。
- 完成度缺口（验证指标少于 3 个、缺证伪条件、缺下次复核、缺核心假设）在确认草案时提醒用户，但由用户决定是否仍然确认。

## 3. 数据、隐私与边界

- 政策书与附表只存在本机；调用外部检索时只带任务必需的信息，**不把整份政策书发出去**。
- 政策书/投资逻辑是用户规则与历史记录，不是最新行情/财务；需要现价、财务、公告时按主协议重新委派取数，
  不凭记忆补数字。未填写的条款不假设，也不默认全市场。
- 不输出买卖、加减仓、目标价指令或收益承诺；不连接券商账户、不算成本/盈亏/交易方向、不导出持仓。
  被排除的热门机会留在自动化简报，不进记忆；零散市场信息不进政策书或逻辑卡。
- 自动化运行同样只追加观察或提交待确认建议，不得声称已修改用户条款、逻辑、阈值或状态。
