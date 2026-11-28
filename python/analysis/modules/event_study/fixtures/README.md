# event_study fixtures

一组一份目录；`fixtures/` 不进发布包（`npm pack` 不含它），只随仓库走测试。

```text
<case>/
  datasets/<dataset_id>.json   # 标的行情 / 基准行情（date 或 trade_date_ms + close）+ 可选交易日历（只有 date）
  evidence/<source_id>.json    # 事件证据原文：source_id/kind/title/source/published_at/excerpt/verification
  params.json                  # 传给 run_analysis 的 params
  expected.json                # golden：status / metrics / data_gaps / 完整 event_study 事实块 / events 摘要
```

`expected.json` 是**独立复算**的 golden：复算自己读 `datasets/` 与 `evidence/`，价格与收益用
`Fraction` 精确有理数计算，只做最终 6 位舍入；不 import 模块、不读取模块输出。一次性复算与直跑脚本在
研发机 `.review/m6/`（gitignored、不随仓库发布），需要时按下面命令重跑：

```bash
python3 .review/m6/expected_single_after_close.py    # 复算并比对 expected.json（0 差异）
python3 .review/m6/run_case.py                       # 直跑模块 analyze，与 expected.json 全等
python3 .review/m6/run_case.py market_model          # 单个 case
node    .review/m6/host_validate.mjs                 # 结果过宿主 output_schema / event_study 事实块 schema
node    .review/m6/e2e_host.mjs                      # 走真实 snapshot + 私有 Python runtime 的端到端
```

`audit` 的 reasons/evidence/uncovered_risks 是规格 §5 的契约文本（宿主会 deepEqual），数值全部由 golden
独立复算。

## 输入与识别

- 标的行情 Dataset（`price_dataset_id` 可省略）：省略时按「有时间列 + 价格列」自动发现；**显式给出的基准
  Dataset 不参与标的候选**，因此「标的 + 基准」两份行情时仍可自动认出标的。多个非基准候选 -> 输入错误点名。
- 价格列：省略优先 `adj_close`（视为复权），再 `close / close_price / price / nav`；`price_column` 可指定。
  `price_basis` 可强制 `adjusted / unadjusted`，省略按列名推断（列名含 `adj` 即复权）。
- 基准行情必需（`benchmark_dataset_id`）：**缺省直接 blocked**，不拿标的自身当基准。基准价格列
  （`benchmark_price_column`）与时间列（`benchmark_time_column`）同样可省略。基准复权口径混用同样拒。
- 交易日历 Dataset（`calendar_dataset_id`，只有日期列）可选：省略时用标的 bar 日期当日历并记
  `assumption_missing` 缺口；给定但为空 -> 输入错误。
- 时间列只解析 ISO 日期开头（`YYYY-MM-DD` / `YYYY/MM/DD` / `YYYY-MM-DDTHH:MM[:SS]`）或 epoch 毫秒；
  数值时间轴按 `timezone`（默认 `Asia/Shanghai`）标注日历日——fixture `single_pre_open` 的
  `trade_date_ms` 就是上海 00:00，UTC 日会早一天，用来钉住时区口径。
- 事件来源：`request.inputs.evidence` 的 `source_id` 列表，逐个 `read_evidence` 取权威原文；
  `evidence_ids` 可只取其中一部分，未知名 -> 输入错误。

## 事件时间与对齐

`minute` 是发布时间的当地分钟数（`market_open` 默认 09:30、`market_close` 默认 15:00）：

| published_at | session | 事件窗基准日（scheduled_day） |
|---|---|---|
| 只有日期 `2024-03-15` | `date_only` | **严格晚于**该日期的第一个交易日（03-18） |
| 交易日 08:30（早于 open） | `pre_open` | 当日 |
| 交易日 11:00（open ≤ minute < close） | `intraday` | 当日 |
| 交易日 18:30（不早于 close） | `after_close` | 严格晚于该日期的第一个交易日 |
| 非交易日（周六 12:00） | `non_trading` | 严格晚于该日期的第一个交易日（03-18，不是机械 +1 天） |
| 日历有该交易日但价格无 bar（停牌） | 按上面的 session | `bar_day` = 第一个 ≥ scheduled_day 且有 bar 的交易日，`rolled=true` |

- 只有日期时不按「当日」处理：日期标签本身不能证明公告在该交易日收盘前已经可得，保守放在下一交易日。
- `bar_day` 与 `scheduled_day` 不同 -> 记 `calendar_mismatch` 缺口；`date_only` -> 记 `time_unavailable` 缺口。
- 计交易日索引 `i = index_of[bar_day]`；要求 `i - before >= 0` 且 `i + after < len(trading_days)`，否则排除
  （`sample_insufficient`，窗口越界）。
- as_known_then 快照下，发布时间晚于 `as_of` 的事件会被排除（`time_unavailable`），不把未来事件算进历史。

## 收益与预期收益

- 标的/基准日收益只在「相邻交易日」且「相邻 bar」时计算：`r = P_t / P_{t-1} - 1`，要求当前日与前一
  交易日的 bar 都存在，且中间没有被跳过的行。停牌、缺 bar、坏行处**不拼接收益**（记缺口，不记 0）。
  因此复牌日的收益不可用：跨停牌的那段收益不是单日收益。
- 事件窗 `t = -before .. +after`，事件日 `t=0`：
  - `raw_return` = 标的当日收益，`benchmark_return` = 基准当日收益；
  - `market_adjusted`：`expected_return = benchmark_return`（不拟合 beta）；
  - `market_model`：估计窗（`[i - before - estimation_window, i - before - 1]`，与事件窗不重叠）内取
    标的 + 基准同日对齐的配对，OLS 拟合 `r = alpha + beta * rm`：
    `beta = Σ(rm-mean_rm)(r-mean_r) / Σ(rm-mean_rm)²`、`alpha = mean_r - beta * mean_rm`；
    有效配对少于 `min_estimation_observations`（默认 60）或基准方差为 0 -> 排除该事件（`sample_insufficient`）；
  - `ar = raw_return - expected_return`；`expected_return = alpha + beta * benchmark_return`（market_model）。
- 事件窗任一日缺收益 -> 排除该事件（`time_unavailable` / `calendar_mismatch`，排除原因里只列 ≤3 个代表日期）。
  被排除事件的 `ar` 写 `[]`，不留半截序列。

## 聚合口径（`metrics`，6 位小数，无法定义时 `null` 不写 0）

有效事件 = 事件窗完整可算的事件，按 `bar_day` 稳定排序后：

- `event_count` 选中的证据数、`valid_sample_size`、`excluded_events = event_count - valid_sample_size`。
- `mean_car`（n≥1）、`median_car`（排序后线性插值分位）、`std_car`（样本标准差，n≥2）、`min_car`、`max_car`、
  `positive_share`（CAR > 0 占比，n≥2）。
- `mean_ar_0`（t=0 的 AR 均值）、`mean_pre_event_car`（n≥1）、`mean_window_return`、
  `mean_window_benchmark_return`（n≥1）。
- `car = Σ AR(0..+after)`；`pre_event_car = Σ AR(-before..-1)`；
  `window_return = Π(1+raw_return) - 1`（后窗）；`window_benchmark_return = Π(1+benchmark_return) - 1`。
- 舍入统一走 `lib.jsonio.round_metric`：6 位小数、`-0.0` 归零；`car` 等由未舍入的 AR 求和后再舍入
  （`detail.ar` 里是 6 位显示值，逐项相加可能与 `car` 差 1e-6 量级）。

## 状态、事实块与失败行为

- `status`：有效样本 0 -> `blocked`；部分事件被排除 -> `partial`；全部有效 -> `completed`。
  缺口本身不降级（`date_only` 就是 completed + `time_unavailable` 缺口），降级只由排除决定。
- `event_study` 事实块（宿主 schema `additionalProperties:false`，字段与 §5 逐字一致）：`method`、
  `methodology_version`、`sample_size`、`requested_events`、`excluded_events`、`window`、
  `estimation_window`、`estimation_observations`、`benchmark`、`calendar`、`causal_strength`、
  `point_in_time`、`clustering`、`multiple_testing`、`audit`。
  - `causal_strength`：sample_size ≥ 2 -> `associational`，否则 `descriptive`。
  - `estimation_observations`：market_model 取**有效事件里的最小值**（事实块是单一整数；最小值才是
    `min_estimation_observations` 的实际约束）；market_adjusted 或 blocked 为 0。
  - `clustering`：按有效事件的 `bar_day` 统计去重日数、单日最多事件数、聚集日数。
- blocked 三态：缺基准（`field_missing`）、证据无可用发布时间（`time_unavailable`）、全部事件被排除
  （对应缺口）。blocked 时 `metrics={}`、不写 `outputs`、`sample_size=0`、`excluded_events=event_count`、
  `audit.status=FAIL`、`benchmark.source=missing`（缺基准时）。
- `audit.status`：0 有效样本 `FAIL`；有排除、只有日期、顺延、无日历、`ex_post`、单事件、事件日聚集任一
  命中 `WARN`；全部干净 `PASS`。`uncovered_risks` 按本次命中的风险逐项写。
- 输入错误（`AnalysisInputError`）：快照无数据集、无证据、`evidence_ids` 未知、找不到时间/价格列、
  复权口径混用（`analysis_adjustment_unknown`）、有效观测不足（标的 <3、基准 <2）、参数非法、日历为空。

## 输出（`outputs/detail.json`）

`name=detail`，`schema=capital-event-study/v1`：`temporal` / `windows` / `target` / `benchmark` /
`calendar` / `events[]`（逐事件 `published_at`、`alignment`、`status`/`reason`、`estimation`、完整
`ar` 序列、`car`/`pre_event_car`/`window_return`/`window_benchmark_return`）/ `excluded[]` /
`aggregate`（与 `result.metrics` 相同）/ `causal_boundary` / `audit`。blocked 的 run 不写 outputs。

## 逐 case

价格/基准共用一组 2024-03-04..2024-03-20 的 13 根日频 bar（`single_pre_open` 用同一组价格的
`trade_date_ms` 版本；`market_model` 用 16 根；`event_day_suspended` 的价格与基准都缺 03-14 一根）。

| case | 覆盖 | 事件 -> 对齐日 | CAR | 缺口 / 状态 |
|---|---|---|---|---|
| `single_after_close` | 周五 18:30 盘后 -> 下一交易日 | ev_1 03-15T18:30 -> 03-18 | 0.009313 | 无 / completed |
| `single_pre_open` | 08:30 盘前 -> 当日；epoch 毫秒时间轴 | ev_1 03-12T08:30 -> 03-12 | 0.01129 | 无 / completed |
| `intraday_event` | 11:00 盘中 -> 当日；无日历降级 | ev_1 03-14T11:00 -> 03-14 | 0.009455 | `assumption_missing`（无日历）/ completed |
| `date_only` | 只有日期 -> 严格下一交易日 | ev_1 03-15 -> 03-18 | 0.009313 | `time_unavailable`（只有日期）/ completed |
| `weekend_event` | 周六 12:00 -> 周一（不是 +1 天） | ev_1 03-16T12:00 -> 03-18 | 0.009313 | 无 / completed |
| `multi_event_clustered` | 3 事件、2 个落在 03-12 | ev_1 03-11T20:00 -> 03-12；ev_2 03-12T08:00 -> 03-12；ev_3 03-14T11:00 -> 03-14 | 0.01129 / 0.01129 / 0.009455（mean 0.010678） | 无 / completed |
| `market_model` | market_model + 估计窗 20 + 最少 10 | ev_1 03-21T11:00 -> 03-21 | -0.002654 | 无 / completed |
| `event_day_suspended` | 日历有 03-14、价格无 bar：顺延 + 排除 | ev_1 03-11T20:00 -> 03-12（0.001676）；ev_2 03-14T10:00 -> bar 03-15 排除 | 0.001676 | `calendar_mismatch` ×2 / partial |
| `missing_benchmark` | 只有标的行情 | — | — | `field_missing` / blocked |
| `missing_event_time` | 证据无 published_at | — | — | `time_unavailable` / blocked |
| `partial_window` | 2 事件、1 个窗口越界 | ev_1 03-04T08:00 -> 03-04 排除；ev_2 03-14T11:00 -> 03-14 | 0.009455 | `sample_insufficient` / partial |

`event_day_suspended` 的 ev_2 为什么也排除：事件窗必须覆盖 bar_day 03-15 的收益，而 03-15 的前一交易日
03-14 停牌，03-15 的收益跨了停牌缺口、不是单日收益（`calendar_mismatch`）。这条 fixture 钉住的是
「顺延本身 + 复牌收益不可用」两个行为。

## 手算抽查（`single_after_close`）

价格（标的 / 基准）：03-14 105.00 / 309.00；03-15 104.50 / 308.00；03-18 106.00 / 312.00；
03-19 107.00 / 313.00；03-20 106.50 / 311.00。`market_adjusted`，窗口 -1..+2，预期收益 = 基准同日收益：

| t | 日期 | 标的 r | 基准 rm | AR = r − rm |
|---|---|---|---|---|
| -1 | 03-15 | −0.0047619048 | −0.0032362460 | −0.0015256588 -> **−0.001526** |
| 0 | 03-18 | +0.0143540670 | +0.0129870130 | +0.0013670540 -> **0.001367** |
| 1 | 03-19 | +0.0094339623 | +0.0032051282 | +0.0062288341 -> **0.006229** |
| 2 | 03-20 | −0.0046728972 | −0.0063897764 | +0.0017168792 -> **0.001717** |

- CAR = 0.0013670540 + 0.0062288341 + 0.0017168792 = 0.0093127673 -> **0.009313**
- pre_event_car = −0.0015256588 -> **−0.001526**；mean_ar_0 = 0.001367。
- window_return = 106.00/104.50 × 107.00/106.00 × 106.50/107.00 − 1 = 106.50/104.50 − 1 = **0.019139**
- window_benchmark_return = 312/308 × 313/312 × 311/313 − 1 = 311/308 − 1 = **0.00974**

对齐：03-15 是周五交易日，18:30 不早于 close（15:00）-> `after_close` -> 严格晚于 03-15 的第一个交易日
03-18；`scheduled_day = bar_day = 03-18`，`rolled=false`。

## 手算抽查（`multi_event_clustered`）

窗口 -1..+2，market_adjusted。逐日 AR（标的 r / 基准 rm）：

| 日期 | r | rm | AR |
|---|---|---|---|
| 03-11 | −0.0048543689 | −0.0032679739 | −0.0015863951 |
| 03-12 | +0.0146341463 | +0.0098360656 | +0.0047980808 |
| 03-13 | −0.0096153846 | −0.0064935065 | −0.0031218781 |
| 03-14 | +0.0194174757 | +0.0098039216 | +0.0096135542 |
| 03-15 | −0.0047619048 | −0.0032362460 | −0.0015256588 |
| 03-18 | +0.0143540670 | +0.0129870130 | +0.0013670540 |

- ev_1（周一 20:00 盘后 -> 03-12）与 ev_2（周二 08:00 盘前 -> 03-12）窗口相同：t=-1 03-11、t=0 03-12、
  t=1 03-13、t=2 03-14。CAR = 0.0047980808 − 0.0031218781 + 0.0096135542 = **0.01129**；
  pre = **−0.001586**；window_return = (104/102.5)(103/104)(105/103) − 1 = 105/102.5 − 1 = **0.02439**；
  window_benchmark_return = 309/305 − 1 = **0.013115**。
- ev_3（周四 11:00 盘中 -> 03-14）：t=-1 03-13、t=0 03-14、t=1 03-15、t=2 03-18。
  CAR = −0.0031218781 + 0.0096135542 − 0.0015256588 + 0.0013670540 = **0.009455**；
  pre = **−0.003122**；window_return = 106/103 − 1 = **0.029126**；window_benchmark_return = 312/306 − 1 = **0.019608**。
- 聚合：mean_car = (0.0112897569 × 2 + 0.0094549494) / 3 = **0.010678**；median = 0.0112897569 -> **0.01129**；
  std = √[Σ(car−mean)² / 2] = √(1.122175e-6) = **0.001059**；positive_share = 3/3 = **1.0**；
  mean_ar_0 = (0.0047980808 × 2 + 0.0096135542) / 3 = **0.006403**；
  mean_pre_event_car = (−0.0015863951 × 2 − 0.0031218781) / 3 = **−0.002098**。
- clustering = {event_days: 2, max_events_per_day: 2, clustered_days: 1}；`causal_strength=associational`
  （sample 3）；审计仍 WARN（ex_post + 同日聚集）。

## 手算抽查（`market_model`）

16 根 bar 的标的 r 与基准 rm（指数 1..11 参与估计，事件日索引 13 = 03-21）：

| i | 日期 | r | rm |
|---|---|---|---|
| 1 | 03-05 | 0.0150000000 | 0.0083333333 |
| 2 | 03-06 | −0.0068965517 | −0.0042975207 |
| 3 | 03-07 | 0.0148809524 | 0.0119521912 |
| 4 | 03-08 | 0.0078201369 | 0.0042650919 |
| 5 | 03-11 | −0.0048496605 | −0.0026135250 |
| 6 | 03-12 | 0.0155945419 | 0.0101539469 |
| 7 | 03-13 | −0.0076775432 | −0.0048638132 |
| 8 | 03-14 | 0.0164410058 | 0.0107526882 |
| 9 | 03-15 | −0.0038058991 | −0.0025789813 |
| 10 | 03-18 | 0.0152817574 | 0.0106658048 |
| 11 | 03-19 | −0.0037629351 | −0.0028781580 |

- n = 11，mean_r = 0.0052750732，mean_rm = 0.0035355507；
  Sxx = Σ(rm−mean_rm)² = 0.0004893622，Sxy = Σ(rm−mean_rm)(r−mean_r) = 0.0007294844；
  beta = 0.0007294844 / 0.0004893622 = 1.4906841 -> **1.490684**；
  alpha = 0.0052750732 − 1.4906841 × 0.0035355507 = 0.0000046839 -> **0.000005**（5e-06）。
- 估计窗区间：[i − before − estimation_window, i − before − 1] = [13−1−20, 13−1−1] = [−8, 11]，
  越界部分按可用数据截断 -> 索引 0..11，索引 0 无前一日收益 -> **11 个有效配对**（满足最少 10）。
- 事件窗 AR = r − (alpha + beta × rm)：

| t | 日期 | r | rm | expected | AR |
|---|---|---|---|---|---|
| -1 | 03-20 | 0.0141643059 | 0.0086593970 | 0.0129131094 | **0.001251** |
| 0 | 03-21 | 0.0074487896 | 0.0054054054 | 0.0080624358 | **−0.000614** |
| 1 | 03-22 | −0.0055452865 | −0.0034788109 | −0.0051811242 | **−0.000364** |
| 2 | 03-25 | 0.0139405204 | 0.0104728658 | 0.0156164183 | **−0.001676** |

- CAR = 0.0012511966 − 0.0006136462 − 0.0003641623 − 0.0016758979 = **−0.002654**；
  pre_event_car = **0.001251**；window_return = 108.2/107.4 × 107.6/108.2 × 109.1/107.6 − 1 = **0.015829**；
  window_benchmark_return = 318.4/316.2 − 1 = **0.012401**。

## 限制

- 日频 bar 看不到盘中路径：盘前/盘中/盘后对齐只决定「哪一天的收益算事件窗」，不能识别分钟级反应。
- 只支持单标的、单窗口、单基准模型；`multiple_testing = {comparisons: 1, correction: "none"}`，
  多窗口/多基准属探索性，本模块未做，也未做多重检验校正。
- 样本少时统计量不稳定：1 个事件只有描述性意义；同日聚集时 CAR 不独立（`clustering` 如实报出）。
- 停牌/缺 bar 会让事件被排除，样本可能因此向「数据完整」的事件倾斜；未建模交易成本与流动性。
- 估计窗、事件窗与基准是调用方给定参数：模块不做参数寻优，也不宣称窗口最优。

## 与规格未覆盖处的保守选择

- **`status` 只由样本决定**：`date_only`（§7 明确 completed + 缺口）说明缺口不降级，因此 `partial` 只在
  部分事件被排除时出现，`blocked` 只在有效样本为 0 时出现。
- **事实块 `estimation_observations`** 取有效事件估计观测的**最小值**（0 表示无估计窗/blocked），
  而不是求和：最小值才是 `min_estimation_observations` 约束的实际松紧。
- **自动发现标的**时跳过显式指定的基准 Dataset（否则「标的 + 基准」两份行情永远被判为歧义）。
- **无日历**时交易日 = 标的 bar 日期（不含只在基准里出现的日期）；只在基准出现的日期不产生交易日。
- **`timezone` 缺省 `Asia/Shanghai`**（规格 §3），不是 `lib.timeaxis` 的 UTC 缺省。
- **as_known_then 下发布时间晚于 `as_of` 的事件排除**（`time_unavailable`），没有对应 fixture，但保留
  PIT 纪律。
