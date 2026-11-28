---
name: capital-analysis-synthesis
description: Use when writing the conclusion layer of a Capital analysis — turning module metrics and evidence into claims (fact / inference / assumption / scenario) with an explicit causal strength, counter-claims, alternative explanations, contradictions, scenarios and invalidation conditions, and assembling the AnalysisArtifact fields around them.
---

# 结论综合（完整版）

跑完模块、准备写产物时看这一册。它管**结论怎么组织**；数字锚点与提交校验在
`capital-analysis-validation`。

## 1. 产物长什么样

`submit_analysis` 的参数就是最终产物，字段是固定的（多一个字段会被 schema 拒）：

| 字段 | 内容 | 硬要求 |
|---|---|---|
| `analysis_id` / `task_id` / `snapshot_id` | 快照返回的 id | `snapshot_id` 必须等于 `analysis_id` |
| `status` | `completed` / `partial` / `blocked` | 有缺口写 partial/blocked |
| `evidence_level` | `sufficient` / `limited` / `insufficient` | insufficient 时 status 不能 completed |
| `headline` | 一句话结论（≤300 字符） | 数字要能追到锚点 |
| `thesis` | 主判断与依据（≤1200 字符） | 同上 |
| `support_claims` / `counter_claims` | 正反论据数组 | 每条 ≤600 字符 |
| `alternative_explanations` | 还能怎么解释同一组数据 | 空数组会记提示 |
| `contradictions` | 来源/口径之间的冲突 | 有冲突必须写 |
| `calculations` | 引用模块指标的计算记录 | 只填 id / `analysis_run_ref` / `metric_key` / `unit`（值由宿主从 run 取） |
| `scenarios` | 情景（≤8） | 每个必须有 `assumptions` |
| `invalidation_conditions` | 能推翻主判断的条件 | 至少一条，且引用 claim_id 或 calculation_id |
| `unresolved_gaps` | 还没解决的数据缺口 | 与 `data_gaps` 呼应 |
| `limitations` | 口径、样本、方法限制 | 不能为空 |
| `methods_used` | 用了哪个模块什么版本 | 必须与 registry 一致 |
| `peer_exchanges` | 与同行的补计算往返 | 有未回执项不能 completed |

**没有独立的 `assumptions` 字段**：模块假设在 `run_analysis` 返回的 `assumptions` 里，产物侧用
`scenarios[].assumptions`、`limitations`、`unresolved_gaps` 承接，不要自造字段。

## 2. claims 怎么写

四类 `type`（旧词 `observation` / `hypothesis` 已废弃，提交会被 schema 拒）：

- `fact`：可直接核对的事实（"2024 年报披露营业收入 1000 亿元，来源 ev_annual_2024"）。
- `inference`：从数据里算出来或推出来的观察与判断（"毛利率 18.00%，较上期提升 1.33 个百分点"）。
- `assumption`：本次分析采用的假设（"若原材料价格维持，毛利率有望保持"），不是证据。
- `scenario`：情景描述（"若需求下滑，收入承压"），不是预测。

因果强度 `causal_strength`（可选，默认按类型理解）决定这句话能被怎么读：

| 取值 | 允许写在哪 | 含义 |
|---|---|---|
| `descriptive` | 任意类型 | 只描述观察到的现象，不声称因果 |
| `associational` | `inference` | 与某因素相关，不排除其他解释 |
| `causal_with_assumptions` | `inference`，且必须带 `falsifier` | 在写明假设下成立；缺 `falsifier` 会被硬拒 |
| `not_supported` | `inference` / `assumption` | 目前没有证据支持因果关系 |

`fact` / `scenario` 只能写 `descriptive`；`assumption` 不能声称 `associational` 或
`causal_with_assumptions`。单事件、小样本一律不要写 `causal_with_assumptions`。

每条 claim 必填：

```json
{ "claim_id": "claim_margin_trend", "type": "inference",
  "statement": "毛利率 18.00%，较上期提升 1.33 个百分点",
  "evidence_refs": ["ev_annual_2024"],
  "number_anchors": [{ "value": 0.18, "unit": "ratio", "period": "2024-4",
                       "source": { "kind": "dataset", "ref": "ds_income" }, "precision": 6 }],
  "confidence": "medium", "confidence_basis": "由利润表直接计算，与现金流量表交叉无矛盾",
  "causal_strength": "descriptive",
  "falsifier": "若下期毛利率回落至本期以下，该观察不再成立" }
```

- `confidence` 必须带 `confidence_basis`（一句话说明依据），否则记警告。
- `causal_with_assumptions` 必须带 `falsifier`；其余强度下 `falsifier` 不是必填，但写出来会显著
  提高可审阅性。
- `claim_id` 起可读的名字（`claim_<主题>`），后面失效条件与回执都要引用它。
- 一条 claim 只讲一件事；把两个判断塞进一条 `statement`，审阅时无法分别推翻。

## 3. 正反两方都要写

- `support_claims` 支持主判断，`counter_claims` 明确反对或削弱主判断的证据。
- 只有正方的产物是**宣传**不是研究：至少写一条真实存在的反证，哪怕结论仍是同一方向。
- 反证不能写成"但是总体向好"这种垫话；要写清它在什么条件下会占上风。
- 没有反证可写时，在 `limitations` 里说明检索范围（"在已检索范围内未发现相反披露"），不要假装穷尽。

## 4. 替代解释与冲突

- `alternative_explanations`：同一组数据还能怎么解释（收入确认时点、并表范围、汇率、会计政策变更）。
  这是产物的"防自大"字段，空着会被记提示。
- `contradictions`：两个来源打架时**先写冲突再写结论**，写清哪个来源、差多少、可能的解释。
  冲突被摘要吞掉，是这类产物最常见的事故。

## 5. 情景与敏感性

- `scenarios` ≤8 条，每条必须有非空 `assumptions`（否则记警告）：写假设、触发器与结果方向，不写假精度。
- 情景不是预测：不输出概率、目标价或收益承诺，除非有可复现模型并披露样本与失效条件。
- 敏感性只对模块支持参数变化的指标做；模块没给的敏感性不要编。

## 6. 失效条件（最容易被拒的一条）

- `invalidation_conditions` 至少一条，且必须引用某个 `claim_id` 或 `calculation_id`——
  不引用就无法核对它推翻的是哪条判断（记警告）。
- 好的失效条件是可观察、可证伪的："若 2025 年中报毛利率低于本期且经营现金流/净利润低于 1，主判断失效。"
- 坏的失效条件："若出现重大不利变化"——不可观察，等于没写。

## 7. status 与 evidence_level

| 证据等级 | 允许的 status | 说明 |
|---|---|---|
| `sufficient` | completed / partial | 关键输入齐、无未解释冲突 |
| `limited` | completed / partial | 有缺口但已点名，结论已降级 |
| `insufficient` | partial / blocked | 不能写 completed |

- 有任何 Tier 2 警告，宿主会把产物降级为 `partial` 并标 `validation.status = "warning"`。
- `unresolved_gaps` 非空时 `completed` 会降级为 `partial`：缺口没解决就不要声称完成。
- `blocked` 是诚实结果：写清缺什么、谁补、补上后能得出什么结论。

## 8. headline 与 thesis

- `headline` 一句话给结论方向 + 最关键的 1-2 个数字；`thesis` 展开依据与条件。
- 两者都是**给主 Agent 复述**的：不写"见上文""如上"，每句自身可读。
- 数字写法与锚点一一对应：写 18.00% 就备好 0.18 的锚点（`capital-analysis-validation`）。
- 不出现评级、目标价、买入/卖出建议；判断用"财务质量/偿债能力/现金转换"这类可核查的口径词。

## 9. 历史模拟结论怎么写

回测/模拟结果（`simple_backtest`）不是行情描述，也不是策略背书。写结论时：

- 先读 `run_analysis` 回执的 `simulation`：`grade`、`cost_basis`、`constraints`（T+1/涨跌停/停牌/整手/
  费用）、`audit.status` 与 `uncovered_risks`。**`grade` 与审计状态必须出现在 headline 或 thesis 里**
  （如「样本内 constrained_simulation，审计 WARN」），`signal_replay` 要写明它弱于约束模拟。
- `submit_analysis` 用 `simulation_run_ref` 指向回测 run，让宿主把等级与审计复制进产物；不要自己写
  `simulation` 字段，也不要引用没跑过的 run。
- 只描述这段样本内发生了什么：不给概率、目标价、仓位或买卖建议；因果强度最多 `associational`，
  单标的回测不具备「证明策略有效」的资格。
- 未覆盖风险至少点一名：容量/冲击成本、停牌与涨跌停不可成交、未复权跳变、样本长度、样本外有效性。
- 禁止「实盘验证」「已证明可执行」「保证收益」「稳赚」等表述——宿主会硬拒，否定句也别拿来暗示
  （「不是实盘验证，但基本等价」）。

## 10. 事件研究结论怎么写

事件研究（`event_study`）只回答"这次公告/事件前后，标的相对基准的表现如何"，不是因果证明。写结论时：

- 先读回执的 `event_study`：`method` / `methodology_version`、`window`（−before..+after）、`sample_size`、
  `excluded_events`、`causal_strength`、`clustering`、`multiple_testing`、`audit.status` 与 `uncovered_risks`。
  `sample_size`、窗口与 `audit.status` 必须出现在 headline 或 thesis 里（如「单事件，descriptive，审计 WARN」）。
- `submit_analysis` 用 `event_study_run_ref` 指向该 run，让宿主复制事件窗、样本与因果强度；不要自己写
  `event_study` 字段，也不要引用没跑过的 run。
- 单事件（`causal_strength=descriptive`）只写描述：CAR/AR 的数值、方向、事件前趋势，不写"导致""造成"；
  多事件写平均/中位 CAR 并点明事件日聚集（同一天多个事件）与多重检验未校正，`associational` 是上限。
- 写清替代解释：同期市场/行业波动、其他公告或事件、预期已部分反映、窗口与基准的选择。不写就按 Tier 2 降级。
- 失败处置：`sample_size=0` 或审计 FAIL 时不要给事件窗结论，按 `blocked`/`partial` 如实写缺什么；
  事件时间只有日期、停牌顺延、基准是单一指数都要进 `limitations`。

## 11. 回执里的 peer_exchanges

- 每条往返写 `{ "peer": "data-junior", "type": "analysis_calculation_request", "request_id": "...", "answered": true|false }`。
- 按实际往返填写，**不得超过 3 条**（超出会被宿主按预算拒）；有 `answered:false` 就不能写 completed。
