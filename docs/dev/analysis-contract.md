# 分析契约：Snapshot / Run / Artifact 与校验（详情）

> 索引见仓库根 `AGENTS.md`；本文定义分析族 V2 的落盘契约与失败判据。改 `src/analysis/`、
> `python/analysis/` 的协议字段或 `capital-analysis/runs/` 布局之前读这里。§编号沿用全局命名空间。

## 1.10 Snapshot V2 与输入完整性

`capital-analysis/runs/<analysis_id>/` 下：

```text
snapshot.json                 # V2 元数据，提交标记；无 rows
inputs/{datasets,profiles,evidence}/   # 授权副本，唯一数据来源
run.json                      # 运行生命周期索引（V2，一行一个 module_run_id）
modules/<module_run_id>/{request,result}.json  outputs/  logs/
artifact.json                 # 最新产物指针（V2；V1 文件仍可读）
artifacts/rev-0001.json       # 不可变历史版本（按 revision 递增，写时不覆盖）
```

- `snapshot.json` 只存 refs、输入哈希/摘要、覆盖范围、限制与 `input_fingerprint`，**不存 rows**；
  不落宿主绝对路径，`inputs[].path` 是工作区相对路径。模型只拿 `analysis_snapshot_ref` 与 coverage。
- 每份输入记录 `sha256/byte_size/schema_digest/temporal_basis/available_at`；加载时逐份复核，失败即
  `analysis_input_hash_mismatch`。哈希用 `stableStringify` 的确定性 JSON，不受键序影响。
- `temporal_basis` 由宿主按列判定：有披露日列（`report_date*` / `announce_date*` / `disclosure_date` …）→
  `disclosure`（`available_at` = 最晚披露日）；有价格时间轴 → `exchange_time`（`available_at` = 最后一个 bar
  的日期，UTC 日）；只有报告期列 → `report_period`；其余 `unknown`。`as_known_then` 创建时做元数据门：
  `basis=unknown|report_period` → `analysis_event_time_missing`，`available_at > as_of` →
  `analysis_point_in_time_conflict`；证据没有 `published_at` 同样按 `analysis_event_time_missing` 拒。
- 创建顺序：先写 `inputs/`，最后写 `snapshot.json`；后者是提交标记。中途失败留下不可加载的孤儿副本，
  计入存储统计但**不提供删除接口**。`expires_at = min(创建 + 7d, 最早输入保留期)`，过期是逻辑失效。
- 预算在创建前预检：元数据目标 1 MiB / 硬上限 4 MiB，暂存输入总量 64 MiB、单文件 16 MiB、
  dataset + profile ≤ 16 份（evidence 仍为 ≤ 20 条、单条 ≤ 2 KiB）。上限必须低于 store 的 16 MiB
  JSON 读取闸门，否则快照可创建不可加载。
- `loadSnapshot` 从输入元数据重建，并逐份复核哈希与字节数；`inputs/` 的绝对路径由 store 的
  `resolveWorkspacePath` 或进程内映射补回。无 `schema_version` 的是 V1：可读，但 V2 契约开启时
  `run_analysis` / `submit_analysis` 一律 `analysis_snapshot_legacy`，不静默升级。
- 回滚开关是环境变量 `CG_ANALYSIS_V2=0`（只给支持/运维，不进设置卡）：关闭后新快照按 V1 形状写、
  V1 可运行；V2 文件不删。

## 1.11 ModuleRun / Calculation / Artifact V2

- `run.json`（`schema_version: 2`）以 `module_run_id` 为一行登记生命周期：起进程前尽力写 `running`，
  终态（completed/partial/blocked/failed/cancelled/timed_out）**先落盘再抛错**；行内记
  `module_code_hash`、`worker_protocol_version`、`runtime{python,pack_base}`、`params_digest`、
  `run_fingerprint`、`queued/started/finished_at`、`queue_ms/exec_ms`、`result_ref`（相对 analysis 目录的
  `modules/<run>/result.json`）、`output_refs`、`error`。抛给模型的错误统一带 `（run analysis_run:…）`。
- 复用另写一行（新 run id + `reused_from` + 指向源 run 的 `result_ref`），不复制结果。只复用 completed；
  `partial/blocked` 需 `module.json` 的 `reuse.allow_partial/allow_blocked` 显式允许，failed 永不复用。
- 运行指纹 = Snapshot 输入指纹 + 模块 id/version + `module_code_hash`（entrypoint 字节 + `module.json` 字节 +
  `python/analysis/lib/**` 树摘要）+ worker 协议版本 + 运行时身份（Python 版本 + pack 版本）+ 参数摘要；
  改模块代码不升版本号同样导致新指纹。`limits` 只能收紧、`required_fields` 只认 request 路径，违反的
  manifest 在加载期即失败。
- 排队：全局 2 个执行槽位、同快照串行；从排到起进程的总等待上限 120s（`analysis_queue_timeout`），
  调用前已取消不起进程（`analysis_cancelled`），两者都写终态。
- 模块请求协议是 `capital.analysis/v2`，新增 `temporal: { mode, as_of, data_cutoff? }`（v1 请求按 `ex_post`
  兼容）；worker 原样把 request 交给模块，模块用 `lib.timeaxis.temporal_of(request)` 读。
- 模块 manifest 增加 `temporal_aware: boolean`（默认 false）与可选 `display_name`；`as_known_then` 快照上
  只有 `temporal_aware: true` 的模块可运行，否则 `analysis_point_in_time_conflict`（起进程前拒绝）。
- `Calculation` 由宿主绑定：模型只给 `analysis_run_ref + metric_key + unit(+period/display)`，宿主从该 run 的
  `result.json` 取权威值并写 `value/module_id/module_version/metric/metric_key/methodology_version/params_digest/
  input_refs`，`period` 缺省从 run 的 `request.params.period` 补齐。指标缺失/为 null →
  `analysis_metric_undefined`；非有限数值、`period` 与参数摘要不符、`calculation_id` 重复 →
  `analysis_metric_binding_invalid`；run 不存在 → `analysis_run_not_found`；run 不属于本快照、状态不可引用
  （failed/cancelled/timed_out）或结果缺失 → `analysis_run_binding_mismatch`；`methods_used` 版本与 run 不符、
  或声称没跑过的方法 → `analysis_method_version_mismatch`。`methods_used.module_run_ids` 接受 raw `module_run_...` 或本快照完整 `analysis_run_ref`。`run_analysis` 回执带 `module_code_hash`、
  `methodology`（≤4 条）、`output_refs`（`analysis_output:<analysis>/<run>/<name>` 不透明引用）。
- 单位目前只做结构校验（非空、1–32 字符）：模块 `result.metrics` 还不带单位元数据，宿主不去猜换算；
  M3 共享原语若给指标加 `metric_units`，再把这里升级成跨核对。
- 模拟结果（`simple_backtest`）：`run_analysis` 回执带 `simulation`（`grade`/`cost_basis`/`constraints`/`audit`），
  `result.json` 与账本同源；`submit_analysis` 只收 `simulation_run_ref`，宿主从该 run 的 `result.json` 复制
  `simulation` 进产物（模型不能自己填等级），并补 `analysis_run_ref`。引用的 run 没有 `simulation` 块 →
  `analysis_run_binding_mismatch`；引用了回测却没给 `simulation_run_ref` → Tier 2 `simulation_missing`（降级）。
  G5 只降级不硬拒：`grade=insufficient_data`、`audit.status=FAIL`、`audit.status=WARN` 却没列未覆盖风险都记
  Tier 2，产物最多 `partial`。
- 事件研究结果（`event_study`）：`run_analysis` 回执带 `event_study`（`method`/`methodology_version`/`window`/
  `sample_size`/`causal_strength`/`clustering`/`multiple_testing`/`audit`）；`submit_analysis` 只收 `event_study_run_ref`，
  宿主从该 run 复制事实进产物并补 `analysis_run_ref`。引用的 run 没有 `event_study` 块 → `analysis_run_binding_mismatch`；
  引用了事件研究却没给 ref → Tier 2 `event_study_missing`。时点对齐：盘前/盘中公告对齐当日 bar，盘后与非交易日对齐下一
  交易日，只有日期按下一交易日保守对齐（`time_unavailable`），停牌/缺 bar 顺延并记 `calendar_mismatch`；发布时间缺失、
  基准缺失或有效样本为 0 → `blocked` + `insufficient_data`，不写 0、不写显著性结论。
- 事件研究 G6 只降级不硬拒：`sample_size=0`、审计 `FAIL`、引用事件研究却没列替代解释都记 Tier 2，产物最多 `partial`；
  `causal_strength=descriptive`（单事件/零样本）时任何 `causal_with_assumptions` claim 与「公告导致股价」式表述是 Tier 1，
  错误码 `analysis_event_overclaim`；窗口与估计窗由调用方预声明，模块不做窗口寻优。
- 参数不合 `input_schema`、`required_fields` 缺失、运行时未就绪都在**起进程之前**拒绝，此时还没有 run，
  不写索引；起进程之后的失败、超时、取消一律有终态行。
- Artifact V2 按 revision 追加：每次接受先写 `artifacts/rev-0001.json`（不可变，`createIfAbsent`），再刷新
  `artifact.json`（最新版指针）。`artifact_hash = sha256(stableStringify(记录去掉 artifact_hash))`，裸 hex
  与 `input_fingerprint` 同格式；读取时重算，不一致按 `analysis_input_hash_mismatch` 拒，缺 revision/hash
  按 `analysis_snapshot_corrupt` 拒。`supersedes` 指上一版的 `analysis_artifact:<id>@<rev>`；ref 不带版解析
  最新、带 `@<rev>` 固定版本。写入撞已有 revision 时重载重试一次，仍冲突返回
  `analysis_artifact_revision_conflict`（不覆盖别人的文件）。
- 跨版本 diff 写进新版 `changes[]`，类别闭集：`data_update`（快照/run/参数/输入/缺口）、`method_change`
  （methods_used、计算集合、指标与模块版本）、`assumption_change`（假设来源/情景/假设型论据/限制）、
  `conclusion_change`（状态/证据等级/headline/thesis/正反论据/失效条件）；第一版为空数组。
- V1 产物（无 `schema_version`）只读可加载：`observation→inference`、`hypothesis→assumption` 仅用于显示，
  不进 revision 系列（`revision: 0`；新 V2 从 1 起算、不写 `supersedes`、不参与 diff）。
- `submit_analysis` 回执带 `credential`：`artifact_ref`（含 `@rev`）、`artifact_hash`、`revision`、`status`、
  `validation_status`、`methods`（`module@version` 去重排序）、`data_cutoff`、`temporal_mode`、`gaps`
  （`unresolved_gaps` 条数）、`limitations` 条数、`simulation_grade`、`event_sample_size`（未产生时为 null）。
  是否在最终答复里复述是模型纪律，不是宿主校验。

模块协议要点（本文件与 senior 边界的分界）：

- 静态 registry（`src/analysis/registry.ts`）是唯一白名单，不扫目录；只跑仓库内审查过的 13 颗模块。
- `manifest.capabilities` 是强制白名单：未声明 `dataset.read` 就不能 `context.read_dataset`。
- 输入形状三类：三表/两期报表、价格序列/组合、参数型；document 型 Dataset 在建快照时被拒。
- `read_dataset` 的行数组位置由 Dataset manifest 的 `row_key` 决定；超 `max_input_rows` 置
  `truncated=true`，模块必须写进 limitations。
- 模块结果必须无损 JSON，`assumptions` 与 `methodology_log` 非空，未知字段拒绝；大输出只进
  `outputs/`，`result.metrics` 只放可引用指标。
- 模块可在异常上声明 `analysis_code`（只认闭集内已登记码）；未声明异常一律 `MODULE_ERROR` →
  `analysis_output_invalid`。
- 每颗模块的 `fixtures/` 随仓库、不进发布包；`module.json` / entrypoint / LICENSE 必须进包，
  `test/packaging.test.mjs` 按 registry 逐模块断言。
- 模块安全面由 `test/analysis-security.test.mjs` 逐颗扫描：目录与静态 registry 一一对应、只导入 stdlib
  白名单与 `lib.*`、无动态导入/反射/文件/进程入口、context 只有五个方法；字节码由 `python/.npmignore` 排除在发布包外。

## 1.12 PIT 与校验分级

- `temporal_mode` 只能是 `as_known_then | ex_post`（快照创建时声明，缺省 `ex_post`）。`as_known_then`
  要求每份输入有 `temporal_basis/available_at`；模块 manifest 声明 `temporal_aware: true` 才允许运行，
  否则 `analysis_point_in_time_conflict`。行级前视过滤由共享 Python 原语完成，宿主只保证元数据级检查。
- 价格 bar 的可得时间按 bar 结束 + 收盘延迟推导；财报/公告优先用披露时间列；时间缺失返回
  `analysis_event_time_missing`，不得回填报告期。
- 数据缺口前缀是闭集：`source_unavailable:`、`field_missing:`、`period_conflict:`、`time_unavailable:`、
  `adjustment_unknown:`、`calendar_mismatch:`、`sample_insufficient:`、`assumption_missing:`；模块另有
  helper 一律走 `lib.gaps`，宿主对未登记前缀按 `analysis_output_invalid` 拒。未知指标一律 `null + data_gap`，
  不写 0。
- 共享原语：`python/analysis/lib/`（`LIB_VERSION`）。`timeaxis` 管时区/时间解析/交易日历；`frames` 管列与
  表格读取；`jsonio` 管舍入与格式化；`metrics` 是收益/波动/回撤/夏普/VaR 的唯一实现；`prices` 管价格序列、
  坏行与缺 bar（跨缺口不拼收益）；`pit` 管可得时间与披露日过滤；`gaps` 是缺口前缀的唯一出口；`errors` 是
  `AnalysisInputError` 的唯一实现。模块只准从 lib 导入，`test/analysis-shared-primitives.test.mjs` 钉住。
- PIT 行级：`as_known_then` 下价格 bar 的当地日历日晚于 `as_of` 直接拒（`analysis_point_in_time_conflict`，
  上海零点按调用方时区标注）；报表行按披露日过滤并在 `data_gaps` 记 `period_conflict`；同一序列混用复权
  口径拒为 `analysis_adjustment_unknown`。价格序列有缺口（坏行或日历缺失交易日）时该段收益不计入，记
  `time_unavailable`；基于 bar 序号的回测遇缺口直接 `blocked`，不跨缺口拼 bar。
- 校验分级：Tier 1 硬拒不落盘（schema/未知字段/无损 JSON、无锚点数字（日期与时刻不算待溯源数字）、refs 不存在、缺失效条件、
  Run 绑定、PIT、G4 Claim 语义）；Tier 2 落盘但降级 `partial`（confidence 缺 basis、limitations 为空、
  peer 未回执、未绑定 run 的计算值无锚点、`completed` 仍带 `unresolved_gaps`）；Tier 3 只计数不改状态。
  模拟/事件研究的等级与覆盖缺口由 Tier G5/G6 降级为 `partial/blocked`。
- G4（Claim 语义）：claim type 只认 V2 词汇（提交侧出现 `observation/hypothesis` 直接 schema 拒）；
  `causal_with_assumptions` 必须带 `falsifier`；`fact/scenario` 只能 `descriptive`；`assumption` 不能声称
  `associational/causal_with_assumptions`。`completed` 要求无 Tier 1/2 问题、`evidence_level≠insufficient`、
  有 limitations 与失效条件。
- 过度表述（Tier 1）：`headline`/`thesis`/claim 正文出现「实盘验证」「已证明可执行」「保证收益」「稳赚/必赚」
  「无风险套利」→ `analysis_simulation_overclaim`；出现「公告/事件…导致…股价/收益」「证明…因果」等把统计关联写成
  因果的表述 → `analysis_event_overclaim`；含否定词（不/非/未/无/不是）的句子放行。模拟等级、费用口径、事件窗与
  未覆盖风险不在宿主校验范围内复述，由 skill 约束。
- 错误码是闭集（`src/analysis/types.ts` 的 `ANALYSIS_ERROR_CODES`）：模块只能透传已登记码，
  宿主新增码必须同时补回归；`data_gaps` 用前缀而不是自由文本，才能被机检。
