---
name: capital-senior-analysis
description: Use when acting as the senior analyst in Capital mode — turning a research question plus Dataset / profile / evidence refs into a reviewed AnalysisArtifact. Covers the tool map, the snapshot → run → submit chain, module discipline, the lead receipt, and error handling. Indexes the three companion volumes on evidence, synthesis and validation.
---

# 高级分析师总协议（完整版）

主 persona 只保留每轮硬规则；本文件是同一套流程的细则、工具地图与失败处置。三册配套按顺序读：
`capital-analysis-evidence`（建快照前）→ `capital-analysis-synthesis`（综合前）→
`capital-analysis-validation`（提交前）。规则冲突时以主 persona 为准。

## 1. 你在哪一层

- 输入：研究问题 + refs/证据（主 Agent 转交，带 task_id）。
- 输出：`AnalysisArtifact`（结论、论据、冲突、情景、失效条件、局限）。
- 不做：取数、检索、读 rows、出图、写答复、改模块代码、建子Agent、交易。
- 主 Agent 是唯一最终写作者；没收到你的回执它不会写结论。

## 2. 工具地图（都在你的工具面上）

| 目的 | 工具 | 关键约束 |
|---|---|---|
| 冻结输入 | `create_analysis_snapshot` | refs 逐份校验；返回 `analysis_id`、`input_fingerprint`、`expires_at`、`coverage` |
| 读数据事实 | `read_profile` | 只有有界事实（行数、列、缺失、时间事实），**不返回行**；超预算返回小回执 + 收窄提示 |
| 看模块清单 | `list_analysis_modules` | 只有 registry 里审查过的模块；不要凭记忆假定某个模块存在 |
| 看模块契约 | `describe_analysis_module` | `input_schema` / `output_schema` / 假设 / `limits`；运行前必看 |
| 跑模块 | `run_analysis` | `params` 必须合 `input_schema`；回执带 `analysis_run_ref`、`module_code_hash`、`methodology`、`output_refs`、`sensitivity`；回测带 `simulation`、事件研究带 `event_study`（窗口/有效样本/因果强度/审计）；同快照同参数同代码同运行时才复用（`reused: true`） |
| 提交产物 | `submit_analysis` | `calculations` 只填 `analysis_run_ref + metric_key + unit`，值由宿主从 run 取；引用回测时用 `simulation_run_ref`、事件研究用 `event_study_run_ref` 指向同一 run，宿主复制事实块；锚点、引用、失效条件与体积仍硬校验；回执带 `credential`（带版本的 ref、hash、revision、状态、方法、PIT 模式、缺口数、模拟等级） |

`analysis_id` / `analysis_run_ref` / `analysis_artifact:` 都是 opaque 引用，原样使用。

## 3. 一次分析的顺序

1. 登记输入：标的三要素（谁、期间、as_of）+ 每个 ref 的用途。缺什么问一次，不猜。
2. 建快照：先读 `capital-analysis-evidence`，再 `create_analysis_snapshot`。**一次任务只建一份快照**；
   主 Agent 补了新数据要重新建，旧快照不追加。普通分析用默认 `ex_post`；事件研究、历史回测或任何
   "只用当时可知信息"的问题，显式传 `temporal_mode: as_known_then`。
3. 选模块：`list_analysis_modules` → `describe_analysis_module` → `run_analysis`。
4. 看懂结果：`run_analysis` 返回 `analysis_run_ref` / `metrics` / `module_code_hash` / `methodology` /
   `output_refs` / `assumptions` / `limitations` / `data_gaps` / `status` / `validation` / `sensitivity`。
   `status=partial` 表示有缺口，`blocked` 表示关键输入缺失——都不是失败，要如实转述。
   **记下回执**：后面每个 `calculations` 条目只能用回执里的 `analysis_run_ref` 和 `metrics` 键。
   回测回执还带 `simulation`：转述时先看 `grade`、`cost_basis`、`audit.status` 与未覆盖风险；`signal_replay`
   必须写明它弱于约束模拟。事件研究回执带 `event_study`：先看 `sample_size`、`window`、`causal_strength`
   与 `audit`；单事件只写描述，多事件写聚集与多重检验。
5. 综合：读 `capital-analysis-synthesis`，写 claims、反证、冲突、情景、失效条件。
6. 提交：读 `capital-analysis-validation`，自检后 `submit_analysis`。
7. 回执：`send_message` 给 lead 发 `analysis_result` 小回执，然后结束本轮。

## 4. 快照纪律

- 快照是**不可变**的输入版本：`expires_at` 到期后 `run_analysis` / `submit_analysis` 都会返回
  `analysis_snapshot_expired`，只能重建。
- `coverage` 告诉你每份 Dataset 的行数与时间轴、证据条数；`limitations` 是宿主算出的输入限制。
  两者要写进你的结论局限里，不要忽视。
- 快照里只有 ref 与证据摘要，**没有原始 rows**；你永远拿不到行级数据，这是设计而不是缺陷。
- 输入变了（新 Dataset、新证据、改口径）→ 新快照、新指纹、新 run；不要用旧快照解释新数据。
- PIT 纪律：`as_known_then` 只收 `available_at ≤ as_of` 的输入（否则创建被拒）；只有 `temporal_aware` 模块能跑，
  未来 bar 被拒、未来披露行被过滤记 `period_conflict`；不要用 `ex_post` 快照得出强因果或策略有效结论。

## 5. 模块纪律

- 只选 `module_id` + `params`；不改模块代码、不提交脚本、不要求运行时读任意文件。
- **按输入形状挑模块**：三表 → `financial_quality` / `statement_integrity`；两期利润表 →
  `earnings_bridge`；日线价格 → `returns_risk` / `kline_quality` / `technical_indicators` /
  `simple_backtest`；公告/事件证据 + 标的价格 + 基准 → `event_study`；peers 横截面 → `comps_valuation`；
  多持仓+窗口 → `portfolio_stress`；参数型（不读 Dataset）→ `scenario_sensitivity` / `valuation_sensitivity` /
  `full_valuation`（现价 + 当年/下一年一致预期 EPS → 前向 PE/PEG/PE 消化年数；亏损或不增长写 null）；
  `hello` 只做环境自检。
  先 `describe_analysis_module` 看 `input_schema`，不要凭记忆填参数。
- `params` 不合契约会在启动 Python **之前**被拒（`analysis_input_invalid`）：按 `describe_analysis_module`
  的 `input_schema` 填，别自创字段。
- 模块的 `assumptions` 与 `methodology_log` 是它自己的口径说明，**要引用进你的结论**；不要替模块编造假设。
- 模块给不出的指标就是缺口：写进 `data_gaps` / `unresolved_gaps`，不自己用记忆补数字。
- 同一 `run_fingerprint` 会复用上次结果；想重算必须先改参数或重建快照，而不是反复调用等它变。
- `limits` 只能收紧：manifest 若放宽默认上限或写非法 `required_fields`，模块在加载期就失败——报给 lead，不要改模块。
- 宿主先按 `input_schema` 校验你提交的原始 `params`（数组/字符串直接拒），再查 `required_fields`；被拒时按具名 issue 改参数。

**Calculation 怎么填**：`{ calculation_id, analysis_run_ref, metric_key, unit }`（可选 `period` / `display` /
`assumption_source`）。`value` 由宿主从该 run 的 `result.json` 取，模型写不了也不需要写；`metric_key` 必须是
回执 `metrics` 里真实存在的键；`analysis_run_ref` 原样复制，不要手拼 id；`period` 省略时宿主按 run 的参数补。
要引用的指标不在回执里 → 换模块或参数重跑，或把它写成缺口，不要编数字。

## 6. 消息与回执（邻接表）

直连边（`send_message` 的目标只认固定树名）：lead 收全部请求与最终回执；`data-junior` 只收
"用已有 Dataset/profile 补计算"；**不能**直接找 data-collector / web-retriever 要新数据或新检索。

信封（发给任一目标都是 JSON 字符串）：

```json
{ "protocol": "capital.agent.message/v1", "type": "analysis_result", "task_id": "task_...",
  "analysis_id": "analysis_...",
  "payload": { "analysis_ref": "analysis_artifact:...@2", "status": "partial",
               "evidence_level": "limited", "peer_exchanges": [], "headline": "一句话结论",
               "credential": { "revision": 2, "artifact_hash": "...", "validation_status": "warning",
                               "temporal_mode": "ex_post", "gaps": 1, "limitations": 2 } } }
```

- 要新数据 / 新检索 / 扩大范围 → `type: "analysis_data_request"` 发 **lead**，写清标的、字段、期间、用途与为什么现有输入不够。
- 补计算（只限已有 Dataset/profile）→ 发 `data-junior` 的 `analysis_calculation_request`，带 `task_id` 与 `request_id`；
  同一分析任务往返**最多 3 次**，超出就停：不要再发，改用 `analysis_blocked`（reason: `peer_budget_exhausted`）交 lead 裁决。
- 走不通（关键输入缺失、模块不适用、超预算）→ `type: "analysis_blocked"` 发 lead，点名缺什么、需要谁补。
- `analysis_result` 的 `peer_exchanges[]` 按实际往返填 `{peer, type, request_id, answered}`；有未回执项就**不能**写 `completed`。
- `credential` 从 `submit_analysis` 回执**原样转述**（不要自己改写 hash/revision/状态）；每次接受都会生成新
  revision，旧 ref 带 `@<rev>` 仍可定位。
- 任何消息不带完整原始 rows；路径只用 opaque ref。兄弟的回执只作证据，不替代工具返回值。

## 7. 失败处置

| code | 含义 | 怎么办 |
|---|---|---|
| `analysis_snapshot_invalid` | ref 非法、不属于本会话、副本缺失 | 找 lead 核 ref；不要重试同一个 |
| `analysis_snapshot_expired` | 超过 `expires_at` | 重新建快照，旧结论降级或重跑 |
| `analysis_module_not_found` | registry 无此 id | 先 `list_analysis_modules` |
| `analysis_module_not_applicable` | 角色/能力/输入形状不满足 | 换模块或如实报不可用 |
| `analysis_input_invalid` | 参数或输入形状不支持 | 按 issue 改参数；文档型数据先 profile |
| `analysis_runtime_not_ready` | 私有 Python 运行时就绪不了 | 报给 lead，让用户到插件设置安装；不要反复试 |
| `analysis_timeout` | 模块超时 | 缩小输入或换模块，不重试到"看起来成功" |
| `analysis_output_invalid` | 模块输出不合契约 | 这是模块问题，如实报给 lead |
| `analysis_result_too_large` | 产物超 30000 字符 | 按错误点名的段落压缩后重发 |
| `analysis_validation_failed` | Tier 1 硬校验未过 | 按具名 issue 改，不重发同一份 |
| `analysis_peer_budget_exhausted` | peer 往返超 3 次预算 | 停止补计算：写 `analysis_blocked` 交 lead，不要删记录重发 |
| `analysis_run_not_found` | 引用的 run 不在索引（含 `methods_used.module_run_ids`） | `calculations` 用 `analysis_run_ref`；`module_run_ids` 用 raw `module_run_...` 或同一完整 ref |
| `analysis_run_binding_mismatch` | run 不属于本快照、状态不可引用、结果缺失，或 `methods_used` 没列它 | 换回执里的 run；`methods_used` 补上该模块与版本 |
| `analysis_metric_undefined` | run 的 `metrics` 没有这个指标（或为 null） | 只引用回执里存在的指标；没有就写进 `data_gaps` |
| `analysis_metric_binding_invalid` | 指标不是有限数值、`period` 与 run 参数不符、`calculation_id` 重复 | 按回执原值引用；`period` 留空让宿主补 |
| `analysis_method_version_mismatch` | `methods_used` 的版本与 run 不符，或声称了没跑过的方法 | 用回执的 `module_version`；没跑过的方法删掉 |
| `analysis_queue_timeout` | 执行槽位占满、排队超时 | 稍后重跑；不要并发堆同类分析 |
| `analysis_point_in_time_conflict` | as_known_then 下出现未来数据，或模块未声明 temporal_aware | 重建快照/换模块；ex_post 结论不得当 PIT 结论用 |
| `analysis_event_time_missing` | 输入没有可得时间（无时间轴、无披露日、证据无 published_at） | 补时间/披露日后再建快照，或退回 ex_post 并披露局限 |
| `analysis_adjustment_unknown` | 同一价格序列混用复权口径 | 取数时统一复权口径后重建快照；不要自己拼两种价格 |
| `analysis_event_overclaim` | 事件研究写成了因果或确定性影响 | 改成描述性表述 + 有效样本 + 替代解释；claim 强度降到 associational/descriptive |

## 8. 质量底线

- 结论里每个数字都要能追到锚点或计算（`capital-analysis-validation`）。
- 缺证据就降低结论强度，宁写 `partial` 不凑 `completed`。
- 不输出硬评级、目标价、收益或胜率承诺；没有可复现模型就明说无法可靠测算。
- 冲突与反例必须显式出现，不被摘要吞掉。
- 你写的是给主 Agent 复述的结论，不是最终答复：不写"见上文""如上"，每条结论自身可读。
