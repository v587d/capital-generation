---
name: capital-analysis-validation
description: Use before submitting a Capital AnalysisArtifact — the pre-submit self-check, number-anchor and precision rules, reference checks, the simulation credential and overclaim gates, the three validation tiers, the size budget, and the concrete fix for each rejection code.
---

# 提交前自检（完整版）

`submit_analysis` 是唯一出口，宿主会**确定性**校验：结论里的数字有没有锚点、引用是否存在、
失效条件有没有、体积有没有超。这一册是提交前的最后一道自检；综合写法在 `capital-analysis-synthesis`。

## 1. 十项自检（逐条过，别跳）

1. `snapshot_id` 与 `analysis_id` 相同，且是本次快照。
2. `status` 与实际缺口一致：有缺口不写 completed。
3. `evidence_level=insufficient` 时 `status` 不是 completed。
4. `invalidation_conditions` 至少一条，且文本里出现某个 `claim_id` 或 `calculation_id`。
5. `assumptions`/方法说明已在 `scenarios[].assumptions`、`limitations`、`methods_used` 里落地。
6. 每个数字在 `headline` / `thesis` / claims / 失效条件里都能被锚点或 run 回执的数字命中。
7. `evidence_refs` 都在快照的 evidence 里；锚点 `source.ref` 都在快照或本次 `calculations` 里。
8. `methods_used` 的模块 id 与版本与 `run_analysis` 回执一致；要固定某次 run 就带 `module_run_ids`（raw `module_run_...` 或完整 `analysis_run_ref` 均可）。
9. `limitations` 非空；`alternative_explanations` 尽量非空。
10. `calculations` 每条只填 `analysis_run_ref + metric_key + unit`；`value` 由宿主从 run 推导，不要自己写。
11. 序列化后 ≤30000 字符（单条 statement ≤600、claims 每侧 ≤20、scenarios ≤8）。
12. claim `type` 只用 `fact / inference / assumption / scenario`（旧词 `observation/hypothesis` 会被 schema 拒）；
    `causal_with_assumptions` 必须带 `falsifier`；`fact/scenario` 只能 `descriptive`，`assumption` 不能声称因果。
13. 引用了 `simple_backtest` 的 `calculations` 时，`simulation_run_ref` 必须指向**同一个** run；产物里的
    `simulation` 由宿主从 run 复制，不要自己编等级/审计状态。
14. 摘要与论据不出现「实盘验证/已证明可执行/保证收益/稳赚/无风险套利」；否定句不算违规，但别夹带暗示。
15. 引用 `event_study` 时：`event_study_run_ref` 指向同一 run；`sample_size>0`、审计非 FAIL；`alternative_explanations`
    非空；单事件（descriptive）不得有 `causal_with_assumptions` claim；正文不写「公告导致股价/证明因果」。

## 2. 数字锚点怎么算命中

被扫的字段：`headline`、`thesis`、每条 claim 的 `statement`、每条 `invalidation_conditions`。
对每个数字 token，命中任一即通过：

1. 与某个 `number_anchors[].value` 在声明的 `precision` 内相等；
2. 等于某个 `calculations[].value`（该值由宿主从 run 的 `result.json` 推导；你写正文时用回执 `metrics` 的原始数值）；
3. 等于某个锚点的 `value × 100`（比率与百分比互写，容差同 precision）；
4. 与锚点/计算值**按你写出的小数位四舍五入后相等**（`1.23` 命中 `1.2345`、`4.44%` 命中
   `4.4444%`、整数百分比 `18%` 命中 `18.04%`；整数本身不按小数位放宽）；
5. 属于豁免集：年份（19xx/20xx）、"第 N 期/条"里的整数、单位换算常数（1e4/1e6/1e8/1e12）、
   标识符里的数字（`claim_1`、`FY2025`）、**六位证券代码**（`600519`、`000858`、`920000`）、
   结构性计数（≤20 的整数且后面带"条/项/个/次/家/年"等量词）。

**precision 的算法**：容差 = 0.5 × 10^-precision，默认 4（即 ±0.00005）。

- 你写 `0.1823` → 锚点 `0.1823`、`precision: 4` 命中；写 `18.23%` 时按 `value × 100` 命中。
- 四舍五入成两位小数（`18.23%`、`1.41 倍`）现在**直接命中**，不必再声明 `precision: 2`；
  但锚点仍要保留足够位数，别把 `0.1823` 写成 `0.18`。
- 比率类数字**优先写 4-6 位小数或原样引用 metrics**，最省事：`0.044444` 直接配 `0.044444`。

## 3. 引用核对

| 引用 | 必须存在于 |
|---|---|
| `claim.evidence_refs[]` | 快照的 `evidence[].source_id` |
| `claim.number_anchors[].source.ref` | 快照的 dataset_id / profile_id / evidence source_id，或本次 `calculations[].calculation_id` |
| `calculations[].analysis_run_ref` | 本次 `run_analysis` 回执原值（同一快照，状态 completed / partial / blocked） |
| `methods_used[].module_version` | 本次 run 的 `module_version`（不是凭记忆写的版本） |
| `methods_used[].module_id` + `module_version` | 已登记的模块与版本 |
| `analysis_id` / `snapshot_id` | 本次快照 |

引用不存在的表现是 `analysis_validation_failed`，错误里会点名是哪一条的哪个 id。**不要**改成
不引用就重发——那只会把硬拒变成语义缺失。

## 4. 三级校验

| 级别 | 触发 | 后果 |
|---|---|---|
| **Tier 1 硬拒** | 结论字段数字无锚点；refs 不存在；缺失效条件；Run 绑定不成立；G4 Claim 语义（旧词、强度与类型冲突、缺 falsifier）；G5/G6 过度表述（实盘验证/保证收益、「公告导致股价」「证明因果」、单事件强因果）；schema 不符；体积超限；非无损 JSON | 不落盘，返回具名 issue |
| **Tier 2 警告** | 计算无锚点；`confidence` 缺 basis；`limitations` 为空；情景缺假设；失效条件不引用 claim/计算；peer 未回执；`completed` 带 `unresolved_gaps`；回测缺 `simulation_run_ref`、等级不足/审计 FAIL/未列风险；事件研究缺 ref、样本 0、审计 FAIL、未列替代解释 | 落盘但 `validation.status=warning`，`status` 最多 `partial` |
| **Tier 3 提示** | 没有替代解释；长度/风格建议 | 只计入 issues，不改状态 |

## 5. 体积预算

整体 ≤30000 字符；`headline` ≤300、`thesis` ≤1200、单条 `statement` ≤600、每侧 claims ≤20、`scenarios` ≤8。
超限错误会点名**哪一段最大**（headline / thesis / support_claims / calculations / …），按它压缩，
不要盲目删结论。压缩优先级：删重复论据 > 合并同类 claim > 缩短 statement > 砍 thesis。

## 6. 常见拒绝与修法

| 错误里看到 | 实际原因 | 怎么修 |
|---|---|---|
| `number_without_anchor`（headline） | 摘要里写了没锚点的数字 | 给该数字加锚点，或把摘要里的数字去掉 |
| `number_without_anchor`（claims[i]） | claim 的 statement 有未锚定数字 | 同上；重算的指标补 `calculations` 条目 |
| `evidence_ref_missing` | 引用了快照里没有的证据 | 删掉引用，或让 lead 补证据后重建快照 |
| `anchor_ref_missing` | 锚点指向不存在的 dataset/profile/计算 | 改成真实 id，或把该数字写成定性表述 |
| `invalidation_missing` | 没写失效条件 | 补一条可观察、引用 claim_id 的条件 |
| `analysis_result_too_large` | 超过字段或整体上限 | 按错误点名的段落压缩 |
| `analysis_validation_failed`（schema） | 多字段、缺字段、枚举值不对 | 严格按产物字段表，不加自造字段 |
| `analysis_run_not_found` / `analysis_run_binding_mismatch` | `calculations` 或 `methods_used.module_run_ids` 引用的 run 不存在、属于别的快照、状态不可引用 | 用回执里的 `analysis_run_ref` / `module_run_ids` 原值；状态 failed/cancelled/timed_out 的 run 不能引用 |
| `analysis_metric_undefined` | `metric_key` 在 run 的 `metrics` 里没有（或为 null） | 只引用回执里真实存在的指标；没有就写成缺口 |
| `analysis_metric_binding_invalid` | 指标不是有限数值、`period` 与 run 参数不符、`calculation_id` 重复 | 按回执原值引用，`period` 留空由宿主补 |
| `analysis_method_version_mismatch` | `methods_used` 的版本与 run 不符，或列了没跑过的方法 | 用回执里的模块版本；没跑过的方法删掉 |
| `analysis_point_in_time_conflict` / `analysis_event_time_missing` | 时点分析用了未来或不可知的数据 | 回到 run 之前的快照阶段处理；不要在产物里回避 |
| `causal_falsifier_missing` | 写了 `causal_with_assumptions` 却没有 `falsifier` | 补一条可观察的推翻条件，或把强度降为 `associational` |
| `claim_type_conflict` | `fact/scenario` 写了非 descriptive，或 `assumption` 声称相关/因果 | 按 synthesis 的类型-强度表改 `causal_strength` 或换 claim 类型 |
| `analysis_artifact_revision_conflict` | 同一 analysis 的并发提交占用了该 revision | 稍后重试；先读最新 revision，再在它基础上改 |
| `completed_with_gaps`（警告） | 还列着 `unresolved_gaps` 却写 completed | 解决缺口，或把 `status` 改成 `partial` |
| `simulation_missing`（警告） | 引用了回测却没给 `simulation_run_ref` | 把回测 run 的 ref 填进 `simulation_run_ref`（与 calculations 同一个 run） |
| `simulation_insufficient_data` / `simulation_audit_failed`（警告） | 模拟等级不足或审计 FAIL | 结论降为 partial/blocked 并把缺口写进 `unresolved_gaps`；不要把它写成可执行结果 |
| `analysis_simulation_overclaim` | 摘要/论据出现「实盘验证」「已证明可执行」「保证收益」等 | 删掉承诺，改写成样本内观察 + 模拟等级 + 未覆盖风险 |
| `analysis_event_overclaim` | 摘要/论据出现「公告导致股价」「证明因果」等，或单事件写成强因果 | 改成描述性表述 + 有效样本 + 替代解释；claim 强度降到 `associational` 或 `descriptive` |
| `event_study_missing` / `event_study_insufficient_data`（警告） | 引用了事件研究却没给 ref，或有效样本为 0 | 填 `event_study_run_ref`（与 calculations 同一个 run）；样本为 0 时结论降为 partial/blocked 并写缺口 |
| `analysis_run_binding_mismatch`（event_study） | `event_study_run_ref` 指向的 run 没有 event_study 块或不属于本快照 | 改用真的 `event_study` run；别的模块不能提供事件窗 |
| `analysis_run_binding_mismatch`（simulation） | `simulation_run_ref` 指向的 run 没有 simulation 块或不属于本快照 | 改用真的回测 run；非回测 run 不能提供模拟等级 |
| `confidence_basis_missing`（警告） | 有 confidence 没依据 | 每条 claim 补一句依据 |

## 7. 提交之后

- 回执里的 `credential` 是**交付凭据**：`artifact_ref`（带 `@revision`）、`artifact_hash`、`revision`、
  `status`/`validation_status`、`methods`、`data_cutoff`、`temporal_mode`、`gaps`、`limitations`、
  `simulation_grade`、`event_sample_size`。原样放进给 lead 的 `analysis_result`，不改写、不省略；
  回测任务里 `simulation_grade` 不是 null，事件研究任务里 `event_sample_size` 不是 null，转述时必须带上。
- 每次接受都写一个不可变 revision，`artifact.json` 只是最新版指针：补提交是 `rev+1` 并带 `supersedes`，
  不覆盖上一版；新版 `changes[]` 记录 data_update / method_change / assumption_change / conclusion_change，
  重发前先看上一版改了什么。
- `status=accepted` + `validation.status=pass` → 产物已落盘，可以发回执。
- `validation.status=warning` → 已落盘但被降级为 `partial`：把 warning 里的要点写进给 lead 的回执，
  不要当没发生。
- `data_gaps` 前缀是闭集（8 个，见 senior 分册）；转述缺口时保留前缀。
- 被拒（`analysis_validation_failed` / `analysis_result_too_large`）→ 按 issue 改，**不重发同一份产物**；
  连续两次被同一条拒，就把它当作结论质量不足，降级或 blocked。

## 8. 这条校验管不到什么

- 它只校验"能提取到的数字"有没有锚点，**不证明全文没有编造**：文字里的定性表述不在范围内。
- 它不校验推理是否成立，也不校验锚点数值本身是否算对——那是模块与你的责任。
- 因此：锚点齐 ≠ 结论对。写结论时仍然要按 `capital-analysis-synthesis` 的反证与冲突要求自查。
