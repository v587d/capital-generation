# simple_backtest fixtures

一组一份目录；`fixtures/` 不进发布包（`npm pack` 不含它），只随仓库走测试。

```text
<case>/
  datasets/<dataset_id>.json   # 价格序列（date/close[/adj_close/volume/…]）+ 可选交易日历（只有 date）
  params.json                  # 传给 run_analysis 的 params
  expected.json                # golden：status / metrics / data_gaps / simulation 摘要
                               #         + 约束模拟 case 的完整账本（days/orders/trades）
                               #         + signal_replay case 的 positions/equity
                               #         输入错误 case 是 error.code / error.message_contains
```

`expected.json` 是**按下面固定口径逐根算出/逐笔核对**的，不是从模块输出里录的；改口径时先改这里与
`module.json` 的 `assumptions` / `limitations`，再看模块是不是算错。约束模拟 case 的账本（逐日现金、持仓、
可卖数量、费用、订单状态）是**手算**的，统计指标再按公式从账本推出来。

## 输入与识别

- 一份价格 Dataset（`price_dataset_id` 可省略，只有一份像价格序列时自动识别）。时间只解析 ISO 日期开头或
  epoch 毫秒（数值时间轴按 `timezone` 标注，省略 UTC）；价格必须为正数。坏行跳过并计数，但**不回测**：
  bar 序号会跨过缺口，缺口处不拼接收益。
- 价格列省略时优先 `adj_close`（视为复权），再 `close / close_price / price / nav`；`price_basis`
  可强制 `adjusted / unadjusted`，省略按列名推断。
- 成交量列自动识别 `volume / vol / turnover_volume / share_volume / quantity / 成交量`；高/低/涨跌停列同理。
- 交易日历 Dataset 只有日期列（`calendar_dataset_id`）：**有成交量列 + 有日历**才进入
  `constrained_simulation`；缺一时 `auto` 降级为 `signal_replay` 并记缺口，`constrained` 直接
  `blocked + insufficient_data`，不虚构成交。
- 基准 Dataset 可选（`benchmark_dataset_id`，时间列 + 价格列）；省略时基准为同标的买入持有。

## 信号与成交

- 规则：`sma_cross`（快线严格上方做多、严格下方空仓、相等保持）与 `price_above_sma`（收盘严格高于均线做多）。
  均线 = 最近 `window` 根收盘的算术平均。窗口未满时信号是 `null`。
- **第 t 根收盘算出目标仓位，第 t+1 个交易日收盘成交**；第 t 根收盘不参与第 t 根的交易。只做多、空仓两态。
- `signal_replay`：按收盘到收盘重放信号；每次买入/卖出按 `1 − 成本率` 乘性扣费，`成本率 = commission_rate +
  transfer_fee_rate +（卖出时 stamp_duty_rate）+ slippage_bps/10000`；不模拟最低佣金、整手、涨跌停、停牌、
  T+1。`cost_basis` 为 `net`（有任何成本）或 `gross`。
- `constrained_simulation`：整数股账本，规则如下。

### A 股约束（constrained）

- **T+1**：当日买入的股数当日 `sellable=0`，次一交易日起可卖；卖出只能卖 `sellable` 股。
- **整手**：买入按 `lot_size`（默认 100）向下取整；买不起一手时订单拒绝（`insufficient_cash`），不产生成交。
- **涨跌停**：优先用 Dataset 的涨跌停列（`limit_up/down`）；没有该列时按前收盘 × (1 ± `limit_pct`)
  取两位小数推导（`rule_derived`，不保证与交易所精确到分一致）。收盘在涨停价上（或高/低同样封在限价）时
  买单拒绝（`limit_up`）；收盘在跌停价上时卖单拒绝（`limit_down`）。拒绝只影响当根，信号持续则下一交易日重试。
- **停牌/零成交**：交易日历里有、价格序列里没有的日期视为停牌，逐日账本仍记一行：`close` 为最后成交价、
  持仓不变、`equity` 不变、不产生成交。成交量 ≤ 0 的 bar 不成交（`suspended`）。
- **费用**（按成交日生效规则，币种原值）：
  - 佣金 `commission_rate`（默认 0.0003）与最低佣金 `min_commission`（默认 5）；
  - 印花税卖出单边：2023-08-28 起 0.05%，此前 0.1%（`stamp_duty_rate` 可覆盖）；
  - 过户费双边：2022-04-29 起 0.001%，此前 0.002%（`transfer_fee_rate` 可覆盖）；
  - 滑点 `slippage_bps`：买入成交价 = 收盘 × (1 + bps/10000)，卖出 = 收盘 × (1 − bps/10000)，
    成交价不越过当日涨跌停价。
- 佣金与最低佣金是**券商惯例不是法规**，由调用方给出并原样披露；未给时按默认值并在 assumptions 里标注。
- **公司行为**：不单独建模；复权价视为已处理。未复权价格（`price_column: close` 且 `price_basis: auto`）里
  的除权跳变会原样进入净值，审计记为未覆盖风险。

## 账本（`outputs/ledger.json`）

```text
columns = ["date","close","position","shares","sellable","cash","equity","fees","benchmark"]
days[]  = 每个交易日一行（含停牌日）；signal_replay 的 shares/cash/sellable 为 null
orders[]= 每笔成交/拒单：signal_date/date/side/status(filled|rejected)/reason/price/close/quantity/amount/fees
trades[]= 完整往返与未平仓交易：entry/exit 日期与价格、shares、bars、price_return、net_return、fees、win
summary = 与结果 metrics 相同的统计（由账本可复算）
+ simulation（等级/约束/费用规则/审计）、benchmark_source、research_design、robustness、window、parameters
```

账本超过单文件预算时按段输出：`ledger.json` 是索引（`parts[]`），逐日记录在 `ledger_part_0001.json` 等。

## 统计口径

`initial_capital` 默认 100000。先算逐日权益：空仓日现金不变；持仓日 `equity = cash + shares × close`；
残差浮点按 6 位小数四舍五入。指标（无法计算时返回 `null` 并写 `sample_insufficient` 缺口，不写 0）：

- `total_return = equity[-1] / initial_capital − 1`；`final_equity = equity[-1]`。
- `annualized_return = (1 + total_return)^(periods_per_year / 收益期数) − 1`，`periods_per_year` 默认 252。
- `annualized_volatility` = 日收益样本标准差 × √ppy；`max_drawdown` = 净值相对历史峰值的最大跌幅（负数）；
  `max_drawdown_duration` = 低于前高的最长连续 bar 数。
- `sharpe_ratio = (年化收益 − risk_free_rate) / 年化波动`；`sortino_ratio` 用下行波动；
  `calmar_ratio = 年化收益 / |最大回撤|`；分母为 0 时 `null`。
- `benchmark_return` = 基准首末（同口径）收益；`excess_return = total_return − benchmark_return`；
  `tracking_error` = 主动收益标准差 × √ppy；`information_ratio = 年化超额 / tracking_error`。
- `exposure_ratio` = 收盘持仓 bar 数 / 账本交易日数；`turnover` = 累计成交金额 / 平均权益。
  （累计成交金额按成交额单边加总，不年化；是"换手规模"的近似，不是精确换手率。）
- 交易层面只统计**已平仓**交易：`trade_count`、`win_rate = 盈利笔数 / 平仓笔数`、`profit_factor =
  总盈利 / |总亏损|`、`payoff_ratio = 平均盈利 / 平均亏损`；未平仓交易单独标记，不计入分母。
- 成本：`total_fees` = 全部佣金 + 印花税 + 过户费；`slippage_cost` = 滑点造成的金额差；
  `cost_drag = (total_fees + slippage_cost) / initial_capital`。

## 等级与审计

- `simulation.grade`：`constrained_simulation`（成交量 + 交易日历齐备，成交受约束）/ `signal_replay`
  （只有价格序列，按收盘重放）/ `insufficient_data`（输入不足，`blocked`）。
- `simulation.cost_basis`：`net` / `gross`；`simulation.constraints` 逐项写日历、涨跌停来源、停牌、T+1、
  整手、佣金/最低佣金/印花税/过户费/滑点、容量、公司行为口径。
- `simulation.audit = { status: PASS|WARN|FAIL, reasons[], evidence[], uncovered_risks[] }`：`WARN` 表示
  有未覆盖风险或降级（如 signal_replay、未复权价、日历不匹配、跳过坏行）；`FAIL` 只用于
  `insufficient_data`。未覆盖风险至少包含容量/冲击成本与样本外有效性局限。
- `status`：`completed` 需等级为 constrained、无缺口、审计非 FAIL；`signal_replay` 的自动降级、任何
  `data_gaps`、未定义指标都降为 `partial`；`blocked` 只用于 `insufficient_data`。
- 摘要必须出现模拟等级、费用口径、区间收益、基准/超额、最大回撤、交易统计、费用/滑点、审计状态与
  「不预测、不构成策略推荐或收益承诺」；不得出现「实盘验证」「已证明可执行」「保证收益」等表述。

## 稳健性（`sensitivity.robustness` 与账本 `robustness`）

- 参数邻域：`fast_window ± 1`、`slow_window ± 1`（合法窗口，最多 4 个变体）；
- 起始日期：0% / 10% / 25% / 50% / 75% 处重新起算（保留此前价格用于均线预热）；
- 成本压力：成本参数 ×2、×3（含滑点与覆盖的费用率）；
- 滚动窗口：窗口 = min(120, max(20, n/3))，样本 ≥ 2 个窗口时给 min/median/max 收益。
- 展示全部变体，不选择最佳参数/最佳区间；样本超过 5000 根时跳过复算并记 `sample_insufficient` 缺口。
  `robustness_enabled=false` 时跳过（fixtures 默认关闭以缩小 golden）。

## 逐 case

| case | 覆盖 | 期望 |
|---|---|---|
| `normal_sma_cross` | 10 根 close-only、fast2/slow3、单边成本 0.1% | `partial`；`signal_replay` + `assumption_missing` 降级缺口；total −5.0671%（与旧口径一致）、final 94932.85、maxDD −5.0671%、trade_count 1、exposure 4/10 |
| `price_above_sma` | 7 根、单均线、零成本 | `partial`；`signal_replay`（显式）+ payoff 缺口；total −2.9126%、final 97087.38、exposure 2/7、`cost_basis=gross` |
| `no_trades` | 单调上涨、未平仓一笔 | `partial`；trade_count 0 → win_rate/profit_factor/payoff 缺省 + 缺口；final 101960.78 |
| `flat` | 恒定价格、从不触发 | `partial`；total/maxDD/exposure 0；sharpe/sortino/calmar/information_ratio 缺省 + 缺口 |
| `limit_up_lock` | 买入信号落在涨停收盘：拒单，次日成交 | `partial`；`constrained_simulation`；订单 `rejected/limit_up` 后 `filled`；成交 8800 股、final 95492.1912、fees 107.8088 |
| `limit_down_lock` | 卖出信号落在跌停收盘：拒单，次日卖出 | `partial`；订单 `rejected/limit_down` 后 `filled`；成交 9400 股、final 84860.5856、涨跌停推导来源 `rule_derived` |
| `suspended` | 日历有 2024-03-06、价格序列没有：停牌不成交 | `partial`；账本 6 行（5 根价格 + 1 个停牌日），03-06 持仓不变、equity 与前一日相同、无订单；final 98089.1116 |
| `constrained_roundtrip` | 12 根、两次平仓（一胜一负）+ 一笔未平仓 | `completed`；`constrained_simulation`、审计 PASS；final 100019.4598、trade_count 2、win_rate 0.5、fees 260.5402 |
| `corporate_action` | 未复权 close 在除权日腰斩、adj_close 连续 | 默认取 `adj_close`：total +2.849%、权益曲线跨除权日连续（05-09→05-10 无假跌）；改 `price_column: close` 时出现 −50% 假跌且审计 WARN |
| `insufficient` | 3 根 + slow5（需 7 根） | `blocked`；`insufficient_data`、审计 FAIL、metrics `{}`、不写 outputs |
| `bad_rows` | 2 行坏行 | `blocked`；坏行点名 + `time_unavailable` 缺口；不回测、不写 outputs |
| `constrained_missing_inputs` | 只有 close、却要求 constrained | `blocked`；`insufficient_data`；`field_missing` 点名缺成交量列与交易日历，拒绝降级 |
| `invalid_rule` | `rule=momentum_reversal` 不在 enum | **启动 Python 前**宿主参数校验拒绝：`analysis_input_invalid`，无 module run |
| `missing_columns` | 只有 date/volume，没有价格列 | 模块内 `analysis_input_invalid`：列出各 Dataset 现有列 |

## 手算抽查（`limit_up_lock`）

价格 10.0 → 10.2 → **11.22（= 10.2 × 1.1 涨停，信号在 03-04 收盘为做多，03-05 收盘执行 → 拒单）** →
11.3（03-05 信号仍为 1，03-06 收盘买入）→ 11.0 → 10.8（03-07 信号翻空，03-08 收盘卖出）。

买入 8800 股 × 11.30 = 99 440.00；佣金 29.832、过户费 0.9944 → 现金 529.1736，权益 99 969.1736。
03-07 收 11.0：权益 529.1736 + 96 800 = 97 329.1736。03-08 卖出 8800 × 10.8 = 95 040，佣金 28.512、
印花税 47.52（2023-08-28 起 0.05%）、过户费 0.9504 → 现金 95 492.1912；net_return = −4.5078%，
price_return = −4.4248%。total_return = 95 492.1912 / 100 000 − 1 = −4.5078%。

## 手算抽查（`constrained_roundtrip`）

价格 10.0 / 10.5 / 10.8 / 11.5 / 11.9 / 11.2 / 11.5 / 12.0 / 11.6 / 11.3 / 11.8 / 12.1，SMA2 信号产生三次成交：
10.80 买 9200 → 11.50 卖（+6.48% 价格收益、+6.32% 净收益）；12.00 买 8800 → 11.30 卖（−5.83% / −5.90%）；
12.10 买 8200 未平仓。每日权益按 `cash + shares × close` 累计，最后一次买入后现金 799.4598、权益
100 019.4598 → total +0.0195%，trade_count 2、win_rate 0.5、profit_factor = 1.0717。
