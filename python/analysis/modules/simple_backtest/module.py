"""Historical simulation of one moving-average rule (the "price series" input shape of the protocol).

This is a *simulation*, not a live-trading claim: the caller supplies explicit parameters, the signal
is computed from bar t's close and executed at bar t+1's close, and the module reports what the rule
would have done on that sample under the constraints it could actually verify.

Two simulation grades exist, and the result always says which one ran:

- `constrained_simulation`: the caller supplied a volume column and a trading-calendar Dataset, so the
  module can refuse fills at limit-up/limit-down, on suspended/zero-volume sessions, under A-share T+1
  and lot-size rules, and charge commission/stamp duty/transfer fee/slippage from effective-dated
  rules. Every order and rejection lands in the ledger.
- `signal_replay`: only a close series was available. The module replays the signal close-to-close and
  charges a flat percentage cost; fills are not simulated, and the audit lists what was not covered.
  This grade is deliberately weaker and must be read as such.

`simulation_mode="constrained"` refuses to fall back: missing volume/calendar marks the run
`insufficient_data` instead of pretending a constrained simulation happened.

Pure standard library on purpose: no numpy/pandas, so the ledger arithmetic is auditable line by line.
The result carries a `simulation` block (grade, constraints, fee rules, audit) that the host copies
into the artifact; `outputs/ledger.json` holds the immutable day/order/trade history so every summary
number can be recomputed from it.

Protocol: `docs/dev/senior-analysis.md` §1.9. `module.json` `assumptions` / `limitations` are repeated
verbatim in ASSUMPTIONS / LIMITATIONS so describe_analysis_module and run_analysis cannot contradict
each other.
"""
from __future__ import annotations

import json
import math

from lib import frames as _frames
from lib import gaps as gapvocab
from lib.errors import AnalysisInputError
from lib.frames import columns_of as _columns_of
from lib.frames import number as _number
from lib.frames import text as _text
from lib.jsonio import fmt6 as _fmt6
from lib.jsonio import pct as _pct
from lib.jsonio import round_metric as _round
from lib.jsonio import round_or_none as _round_or_none
from lib.jsonio import sample_values as _sample
from lib.metrics import (
    annualized_return,
    annualized_volatility,
    calmar,
    drawdown_duration,
    information_ratio,
    max_drawdown,
    payoff_ratio,
    profit_factor,
    quantile,
    sharpe,
    sortino,
    tracking_error,
)
from lib.pit import require_bar_available
from lib.prices import adjustment_conflict, series as price_series
from lib.timeaxis import parse_time as _parse_time
from lib.timeaxis import temporal_of as _temporal_of
from lib.timeaxis import time_column as _time_column
from lib.timeaxis import timezone_of as _timezone
from lib.timeaxis import trading_days_from as _trading_days_from

MODULE_ID = "simple_backtest"
MODULE_VERSION = "2.0.0"
OUTPUT_NAME = "ledger"
LEDGER_SCHEMA = "capital-simulation-ledger/v1"

RULES = ("sma_cross", "price_above_sma")
SIMULATION_MODES = ("auto", "constrained", "signal_replay")
BASIS_CHOICES = ("auto", "adjusted", "unadjusted")
MIN_OBSERVATIONS_FOR_STABLE = 20
ROBUSTNESS_MAX_BARS = 5000
LEDGER_INLINE_MAX_BYTES = 700_000
LEDGER_CHUNK_MAX_BYTES = 700_000
LEDGER_COLUMNS = ["date", "close", "position", "shares", "sellable", "cash", "equity", "fees", "benchmark"]

# Effective-dated A-share rules. The stamp duty is sell-side only; the transfer fee is charged on both
# sides (SH/SZ unified since 2015-08-01, halved 2022-04-29). Commission and its minimum are broker
# practice, not regulation, so they are caller parameters and are disclosed as assumptions.
STAMP_DUTY_RULES = (("2023-08-28", 0.0005), ("2008-09-19", 0.001))
TRANSFER_FEE_RULES = (("2022-04-29", 0.00001), ("2015-08-01", 0.00002))
A_SHARE_FEE_EFFECTIVE = "A 股费用规则按生效日分段（印花税 2023-08-28 起 0.05%，此前 0.1%；过户费 2022-04-29 起 0.001%，此前 0.002%）"

ASSUMPTIONS = [
    "信号在第 t 根收盘算出、按第 t+1 根收盘成交；不使用未来数据，也不假设盘中成交或收盘集合竞价成交",
    "只做多、空仓二态：持有期按收盘价标记，空仓日收益为 0；不做空、杠杆、组合或仓位管理",
    "constrained_simulation 按 A 股规则约束成交：T+1 可卖、整手、涨跌停不成交、停牌/零成交量不成交；" + A_SHARE_FEE_EFFECTIVE,
    "signal_replay 只按收盘价重放信号并扣固定比例成本：不模拟涨跌停、停牌、T+1、整手与最低佣金，等级会如实标注",
    "佣金费率与最低佣金是券商惯例而不是法规：由调用方给出并在结果里披露，未给出时按默认值并标注为假设",
    "复权价沿用 Dataset 的取数口径；未复权价格里的除权跳变会计入收益，公司行为不单独建模",
    "回测使用样本内价格：参数由调用方给定，模块不做参数寻优、不选择最佳窗口，也不做样本外检验",
    "结果只描述这段历史上该规则在给定假设下发生了什么；不构成策略推荐、收益预测或评级",
]

LIMITATIONS = [
    "历史模拟不是实盘验证：没有真实订单队列、盘口优先权、券源、融券或券商特殊规则，成交是收盘价上的规则化判断",
    "涨跌停价优先取 Dataset 的涨跌停列；没有该列时按前收盘 × (1 ± limit_pct) 推导并标注 rule_derived，不保证与交易所精确到分一致",
    "停牌与零成交量只在有成交量列或交易日历时可识别；两者都没有时降级为 signal_replay 并列入审计未覆盖风险",
    "公司行为（分红、送转、拆股）不单独建模：复权价视为已处理；未复权价格里的除权跳变会原样进入净值",
    "容量与冲击成本未建模：没有按分钟成交量或盘口深度约束成交数量，只按整手与现金约束",
    "只支持单标的日频序列；多标的组合、分钟级、做空与杠杆不适用；历史结果不预测未来",
]

DISCLAIMER = "样本内历史模拟、参数由调用方给定、未做参数寻优；不预测、不构成策略推荐或收益承诺。"

TRADE_ACTIONS = ("buy", "sell")
REJECT_REASONS = ("limit_up", "limit_down", "suspended", "insufficient_cash", "t_plus_one", "no_position")


# ── parameter handling ─────────────────────────────────────────────────────────────────────────


def _window(params, name, required):
    value = params.get(name)
    if value is None:
        if required:
            raise AnalysisInputError(f"sma_cross 需要 {name}（且必须大于 fast_window）")
        return None
    if isinstance(value, bool) or not isinstance(value, int):
        raise AnalysisInputError(f"{name}={value!r} 必须是整数")
    if value < 2:
        raise AnalysisInputError(f"{name}={value} 至少为 2（均线窗口不能是 1）")
    return value


def _number_param(params, name, default, *, minimum=None, maximum=None):
    value = params.get(name, default)
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise AnalysisInputError(f"{name}={value!r} 必须是数字")
    number = float(value)
    if number != number or number in (float("inf"), float("-inf")):
        raise AnalysisInputError(f"{name}={value!r} 必须是有限数字")
    if minimum is not None and number < minimum:
        raise AnalysisInputError(f"{name}={value!r} 不能小于 {minimum}")
    if maximum is not None and number >= maximum:
        raise AnalysisInputError(f"{name}={value!r} 必须小于 {maximum}")
    return number


def _integer_param(params, name, default, *, minimum=1):
    value = params.get(name, default)
    if isinstance(value, bool) or not isinstance(value, int):
        raise AnalysisInputError(f"{name}={value!r} 必须是整数")
    if value < minimum:
        raise AnalysisInputError(f"{name}={value!r} 不能小于 {minimum}")
    return value


def _choice(params, name, choices, default):
    value = params.get(name, default)
    if value not in choices:
        raise AnalysisInputError(f"{name}={value!r} 只能是 {' / '.join(choices)}")
    return value


def _parameters(params):
    rule = params.get("rule")
    if rule not in RULES:
        raise AnalysisInputError(f"rule={rule!r} 只能是 sma_cross 或 price_above_sma")
    fast = _window(params, "fast_window", required=True)
    slow = _window(params, "slow_window", required=rule == "sma_cross")
    if rule == "sma_cross" and slow <= fast:
        raise AnalysisInputError(f"slow_window={slow} 必须大于 fast_window={fast}：快慢线不能相等或反置")
    return {
        "rule": rule,
        "fast_window": fast,
        "slow_window": slow if rule == "sma_cross" else None,
        "initial_capital": _number_param(params, "initial_capital", 100_000.0, minimum=1e-9),
        "simulation_mode": _choice(params, "simulation_mode", SIMULATION_MODES, "auto"),
        "price_basis": _choice(params, "price_basis", BASIS_CHOICES, "auto"),
        "limit_pct": _number_param(params, "limit_pct", 0.10, minimum=0.001, maximum=1.0),
        "lot_size": _integer_param(params, "lot_size", 100),
        "commission_rate": _number_param(params, "commission_rate", 0.0003, minimum=0.0, maximum=1.0),
        "min_commission": _number_param(params, "min_commission", 5.0, minimum=0.0),
        "slippage_bps": _number_param(params, "slippage_bps", 0.0, minimum=0.0, maximum=500.0),
        "stamp_duty_rate": _number_param(params, "stamp_duty_rate", None, minimum=0.0, maximum=1.0)
        if params.get("stamp_duty_rate") is not None else None,
        "transfer_fee_rate": _number_param(params, "transfer_fee_rate", None, minimum=0.0, maximum=1.0)
        if params.get("transfer_fee_rate") is not None else None,
        "risk_free_rate": _number_param(params, "risk_free_rate", 0.0),
        "periods_per_year": _integer_param(params, "periods_per_year", 252),
        "robustness_enabled": _boolean_param(params, "robustness_enabled", True),
    }


def _boolean_param(params, name, default):
    value = params.get(name, default)
    if not isinstance(value, bool):
        raise AnalysisInputError(f"{name}={value!r} 必须是布尔值")
    return value


# ── dataset reading ───────────────────────────────────────────────────────────────────────────


def _read_views(request, context):
    return _frames.read_views(
        request, context,
        module_id=MODULE_ID,
        empty_message="快照里没有任何 Dataset：先取价格序列再建快照",
    )


VALUE_COLUMNS = {
    "volume": ("volume", "vol", "turnover_volume", "share_volume", "quantity", "成交量"),
    "high": ("high", "high_price", "最高价"),
    "low": ("low", "low_price", "最低价"),
    "limit_up": ("limit_up", "limit_up_price", "up_limit", "涨停价"),
    "limit_down": ("limit_down", "limit_down_price", "down_limit", "跌停价"),
}


def _optional_column(params, view, name, key):
    override = _text(params.get(name))
    names = _columns_of(view)
    if override is not None:
        if override not in names:
            raise AnalysisInputError(f"{name}={override} 不在 Dataset 的列里：可选 {sorted(names)}")
        return override
    for candidate in VALUE_COLUMNS[key]:
        if candidate in names:
            return candidate
    return None


def _pick_price_column(view, params):
    names = _columns_of(view)
    override = _text(params.get("price_column"))
    if override is not None:
        if override not in names:
            raise AnalysisInputError(f"price_column={override} 不在 Dataset 的列里：可选 {sorted(names)}")
        return override, "adjusted" if "adj" in override.lower() else "unadjusted"
    for candidate in ("adj_close", "close", "close_price", "price", "nav"):
        if candidate in names:
            return candidate, "adjusted" if "adj" in candidate.lower() else "unadjusted"
    raise AnalysisInputError(
        "找不到价格列：需要 close / adj_close / close_price / price / nav 之一（或用 price_column 指明）；"
        f"现有列：{sorted(names)}"
    )


def _pick_price_view(views, params):
    price_override = _text(params.get("price_column"))
    time_override = _text(params.get("time_column"))
    price_dataset_id = _text(params.get("price_dataset_id"))
    if price_dataset_id is not None:
        if price_dataset_id not in views:
            raise AnalysisInputError(f"price_dataset_id={price_dataset_id} 不在本次快照的 Dataset 里")
        return price_dataset_id, views[price_dataset_id]
    candidates = []
    for dataset_id, view in sorted(views.items()):
        try:
            _time_column(view, time_override)
            _pick_price_column(view, params)
        except AnalysisInputError:
            continue
        candidates.append(dataset_id)
    if len(candidates) > 1:
        raise AnalysisInputError(
            f"有 {len(candidates)} 份 Dataset 都像价格序列（{'、'.join(candidates)}）：用 price_dataset_id 指明用哪一份"
        )
    if not candidates:
        detail = f"（time_column={time_override} 不在任何 Dataset 里）" if time_override else ""
        columns = "；".join(f"{dataset_id} 现有列 {sorted(_columns_of(view))}" for dataset_id, view in sorted(views.items()))
        raise AnalysisInputError(
            f"没有可识别的价格序列 Dataset{detail}：需要时间列 + close/adj_close/close_price/price/nav 之一；{columns}"
        )
    return candidates[0], views[candidates[0]]


def _bars(points, rows, columns):
    """Attach the execution-relevant cells to each price point (same rows, same order)."""
    bars = []
    for point in points:
        row = rows[point["row_index"]] if point["row_index"] < len(rows) else None
        bar = {"day": point["day"], "close": point["price"], "row_index": point["row_index"]}
        for key, column in columns.items():
            bar[key] = None if column is None else _number(row, column)
        bars.append(bar)
    return bars


# ── fees and constraints ─────────────────────────────────────────────────────────────────────


def _rate_on(day, rules, fallback):
    for effective, rate in rules:
        if day >= effective:
            return rate, effective
    return fallback, None


def _fee_plan(params):
    return {
        "commission_rate": params["commission_rate"],
        "min_commission": params["min_commission"],
        "slippage_bps": params["slippage_bps"],
        "stamp_duty_override": params["stamp_duty_rate"],
        "transfer_fee_override": params["transfer_fee_rate"],
    }


def _costs(day, amount, side, params):
    plan = _fee_plan(params)
    commission = max(amount * plan["commission_rate"], plan["min_commission"]) if amount > 0 else 0.0
    if plan["transfer_fee_override"] is not None:
        transfer_rate, transfer_effective = plan["transfer_fee_override"], "caller_override"
    else:
        transfer_rate, transfer_effective = _rate_on(day, TRANSFER_FEE_RULES, 0.00001)
    transfer = amount * transfer_rate
    if side == "sell":
        if plan["stamp_duty_override"] is not None:
            stamp_rate, stamp_effective = plan["stamp_duty_override"], "caller_override"
        else:
            stamp_rate, stamp_effective = _rate_on(day, STAMP_DUTY_RULES, 0.001)
    else:
        stamp_rate, stamp_effective = 0.0, "sell_side_only"
    stamp = amount * stamp_rate
    return {
        "commission": _round(commission),
        "transfer_fee": _round(transfer),
        "stamp_duty": _round(stamp),
        "total": _round(commission + transfer + stamp),
        "stamp_duty_rate": stamp_rate,
        "stamp_duty_effective": stamp_effective,
        "transfer_fee_rate": transfer_rate,
        "transfer_fee_effective": transfer_effective,
    }


def _flat_cost_rate(day, side, params):
    """Signal-replay cost: one percentage applied multiplicatively, no minimums/lot sizing."""
    commission = params["commission_rate"]
    transfer = params["transfer_fee_rate"] if params["transfer_fee_rate"] is not None else _rate_on(day, TRANSFER_FEE_RULES, 0.00001)[0]
    stamp = 0.0
    if side == "sell":
        stamp = params["stamp_duty_rate"] if params["stamp_duty_rate"] is not None else _rate_on(day, STAMP_DUTY_RULES, 0.001)[0]
    slippage = params["slippage_bps"] / 10_000.0
    return commission + transfer + stamp + slippage


def _limit_prices(bar, previous_close, columns, params):
    if columns.get("limit_up") is not None and bar.get("limit_up") is not None:
        down = bar.get("limit_down") if columns.get("limit_down") is not None else None
        return bar["limit_up"], down, "dataset"
    if previous_close is None or previous_close <= 0:
        return None, None, "unavailable"
    pct = params["limit_pct"]
    return (round(previous_close * (1.0 + pct), 2), round(previous_close * (1.0 - pct), 2), "rule_derived")


def _at_limit_up(bar, limit_up):
    if limit_up is None:
        return False
    high = bar.get("high") if bar.get("high") is not None else bar["close"]
    return high >= limit_up - 0.005 and bar["close"] >= limit_up - 0.005


def _at_limit_down(bar, limit_down):
    if limit_down is None:
        return False
    low = bar.get("low") if bar.get("low") is not None else bar["close"]
    return low <= limit_down + 0.005 and bar["close"] <= limit_down + 0.005


def _suspended(bar):
    volume = bar.get("volume")
    return volume is not None and volume <= 0


def _affordable(cash, price, params):
    lot = params["lot_size"]
    if price <= 0:
        return 0
    lots = int(cash // (price * lot))
    while lots > 0:
        quantity = lots * lot
        amount = quantity * price
        fees = _costs("1970-01-01", amount, "buy", params)["total"]
        if amount + fees <= cash + 1e-9:
            return quantity
        lots -= 1
    return 0


# ── signal & engines ────────────────────────────────────────────────────────────────────────


def _sma(closes, window):
    n = len(closes)
    prefix, total = [], 0.0
    for close in closes:
        total += close
        prefix.append(total)
    values = [None] * n
    for index in range(window - 1, n):
        before = prefix[index - window] if index >= window else 0.0
        values[index] = (prefix[index] - before) / window
    return values


def _targets(closes, rule, fast, slow):
    n = len(closes)
    fast_sma = _sma(closes, fast)
    slow_sma = _sma(closes, slow) if slow is not None else None
    targets = [None] * n
    if rule == "price_above_sma":
        for index in range(fast - 1, n):
            targets[index] = 1 if closes[index] > fast_sma[index] else 0
        return targets, fast_sma, slow_sma
    state = 0
    for index in range(slow - 1, n):
        if fast_sma[index] > slow_sma[index]:
            state = 1
        elif fast_sma[index] < slow_sma[index]:
            state = 0
        targets[index] = state
    return targets, fast_sma, slow_sma


def _benchmark_equity(axis_days, benchmark_points):
    """Carry the last known benchmark close onto the strategy axis; missing days are flat."""
    by_day = {point["day"]: point["price"] for point in benchmark_points}
    values, last = [], None
    for day in axis_days:
        if day in by_day:
            last = by_day[day]
        values.append(last)
    first = next((value for value in values if value is not None), None)
    if first is None or first <= 0:
        return [None] * len(axis_days), 0
    return [None if value is None else value / first * 1000.0 for value in values], sum(1 for value in values if value is None)


def _run_constrained(bars, targets, axis_days, columns, params, initial_capital):
    """Walk the calendar once with integer shares, T+1, lot size, limit and suspension rules."""
    by_day = {bar["day"]: bar for bar in bars}
    index_by_day = {bar["day"]: index for index, bar in enumerate(bars)}
    cash, shares, position, sellable = initial_capital, 0, 0, 0
    last_close, buy_day = None, None
    rows, orders, trades = [], [], []
    fees_total, slippage_total, traded_amount = 0.0, 0.0, 0.0
    entry = None
    for day in axis_days:
        if day not in by_day:
            if buy_day is not None and day > buy_day:
                sellable = shares
            equity = cash + shares * (last_close if last_close is not None else 0.0)
            rows.append([day, _round(last_close) if last_close is not None else None, position, shares, sellable,
                         _round(cash), _round(equity), 0.0, None])
            continue
        bar = by_day[day]
        index = index_by_day[day]
        close = bar["close"]
        if buy_day is not None and day > buy_day:
            sellable = shares
        day_fees, day_slippage = 0.0, 0.0
        if index >= 1:
            target = targets[index - 1]
            previous_close = bars[index - 1]["close"]
            limit_up, limit_down, _source = _limit_prices(bar, previous_close, columns, params)
            suspended = _suspended(bar)
            if target == 1 and position == 0:
                reason = None
                if suspended:
                    reason = "suspended"
                elif _at_limit_up(bar, limit_up):
                    reason = "limit_up"
                price = close * (1.0 + params["slippage_bps"] / 10_000.0)
                if limit_up is not None and price > limit_up - 0.005:
                    price = limit_up
                if reason is None and limit_up is not None and close >= limit_up - 0.005:
                    reason = "limit_up"
                quantity = 0 if reason else _affordable(cash, price, params)
                if reason is None and quantity == 0:
                    reason = "insufficient_cash"
                if reason is not None:
                    orders.append({"signal_date": bars[index - 1]["day"], "date": day, "side": "buy",
                                   "status": "rejected", "reason": reason, "price": _round(close), "quantity": 0})
                else:
                    amount = quantity * price
                    costs = _costs(day, amount, "buy", params)
                    cash -= amount + costs["total"]
                    shares, position, buy_day, sellable = quantity, 1, day, 0
                    day_fees += costs["total"]
                    day_slippage += quantity * (price - close)
                    fees_total += costs["total"]
                    slippage_total += quantity * (price - close)
                    traded_amount += amount
                    entry = {"date": day, "index": index, "close": close, "price": price,
                             "shares": quantity, "equity_before": cash + amount + costs["total"], "fees": costs["total"]}
                    orders.append({"signal_date": bars[index - 1]["day"], "date": day, "side": "buy",
                                   "status": "filled", "reason": None, "price": _round(price), "close": _round(close),
                                   "quantity": quantity, "amount": _round(amount), "fees": costs})
            elif target == 0 and position == 1:
                reason = None
                if suspended:
                    reason = "suspended"
                elif _at_limit_down(bar, limit_down):
                    reason = "limit_down"
                elif sellable <= 0:
                    reason = "t_plus_one"
                if reason is not None:
                    orders.append({"signal_date": bars[index - 1]["day"], "date": day, "side": "sell",
                                   "status": "rejected", "reason": reason, "price": _round(close),
                                   "quantity": shares})
                else:
                    price = close * (1.0 - params["slippage_bps"] / 10_000.0)
                    if limit_down is not None and price < limit_down + 0.005:
                        price = limit_down
                    amount = shares * price
                    costs = _costs(day, amount, "sell", params)
                    proceeds = amount - costs["total"]
                    cash += proceeds
                    day_fees += costs["total"]
                    day_slippage += shares * (close - price)
                    fees_total += costs["total"]
                    slippage_total += shares * (close - price)
                    traded_amount += amount
                    net_return = cash / entry["equity_before"] - 1.0 if entry is not None else None
                    trades.append({
                        "open": False,
                        "entry_date": entry["date"] if entry is not None else None,
                        "entry_close": _round(entry["close"]) if entry is not None else None,
                        "entry_price": _round(entry["price"]) if entry is not None else None,
                        "exit_date": day,
                        "exit_close": _round(close),
                        "exit_price": _round(price),
                        "shares": shares,
                        "bars": index - entry["index"] if entry is not None else None,
                        "price_return": _round(close / entry["close"] - 1.0) if entry is not None else None,
                        "net_return": _round(net_return) if net_return is not None else None,
                        "fees": _round(entry["fees"] + costs["total"]) if entry is not None else None,
                        "win": bool(net_return is not None and net_return > 0),
                    })
                    shares, position, sellable, entry = 0, 0, 0, None
                    orders.append({"signal_date": bars[index - 1]["day"], "date": day, "side": "sell",
                                   "status": "filled", "reason": None, "price": _round(price), "close": _round(close),
                                   "quantity": trades[-1]["shares"], "amount": _round(amount), "fees": costs})
        last_close = close
        equity = cash + shares * close
        rows.append([day, _round(close), position, shares, sellable, _round(cash), _round(equity), _round(day_fees), None])
    if entry is not None:
        trades.append({
            "open": True,
            "entry_date": entry["date"],
            "entry_close": _round(entry["close"]),
            "entry_price": _round(entry["price"]),
            "last_date": bars[-1]["day"],
            "last_close": _round(bars[-1]["close"]),
            "shares": shares,
            "bars": len(bars) - entry["index"],
            "price_return": _round(bars[-1]["close"] / entry["close"] - 1.0),
            "fees": _round(entry["fees"]),
        })
    return {
        "rows": rows,
        "orders": orders,
        "trades": trades,
        "equity": [row[6] for row in rows],
        "positions": [row[2] for row in rows],
        "fees_total": fees_total,
        "slippage_total": slippage_total,
        "traded_amount": traded_amount,
        "shares_final": shares,
    }


def _run_signal_replay(bars, targets, axis_days, params, initial_capital):
    """Close-to-close replay with a flat percentage cost; no fill constraints are simulated."""
    by_day = {bar["day"]: bar for bar in bars}
    index_by_day = {bar["day"]: index for index, bar in enumerate(bars)}
    equity, position = initial_capital, 0
    rows, orders, trades = [], [], []
    fees_total, traded_amount = 0.0, 0.0
    entry, last_close = None, None
    for day in axis_days:
        if day not in by_day:
            rows.append([day, _round(last_close) if last_close is not None else None, position, None, None,
                         None, _round(equity), 0.0, None])
            continue
        bar = by_day[day]
        index = index_by_day[day]
        close = bar["close"]
        day_fees = 0.0
        if index >= 1:
            if position == 1:
                equity *= close / bars[index - 1]["close"]
            target = targets[index - 1]
            side = "buy" if target == 1 and position == 0 else ("sell" if target == 0 and position == 1 else None)
            if side is not None:
                rate = _flat_cost_rate(day, side, params)
                cost = equity * rate
                equity -= cost
                day_fees += cost
                fees_total += cost
                if side == "buy":
                    traded_amount += equity + cost
                    position = 1
                    entry = {"date": day, "index": index, "close": close, "equity_before": equity + cost}
                    orders.append({"signal_date": bars[index - 1]["day"], "date": day, "side": "buy",
                                   "status": "filled", "reason": None, "model": "signal_replay",
                                   "price": _round(close), "cost": _round(cost)})
                else:
                    traded_amount += equity + cost
                    net_return = equity / entry["equity_before"] - 1.0 if entry is not None else None
                    trades.append({
                        "open": False,
                        "entry_date": entry["date"] if entry is not None else None,
                        "entry_close": _round(entry["close"]) if entry is not None else None,
                        "entry_price": _round(entry["close"]) if entry is not None else None,
                        "exit_date": day,
                        "exit_close": _round(close),
                        "exit_price": _round(close),
                        "bars": index - entry["index"] if entry is not None else None,
                        "price_return": _round(close / entry["close"] - 1.0) if entry is not None else None,
                        "net_return": _round(net_return) if net_return is not None else None,
                        "fees": None,
                        "win": bool(net_return is not None and net_return > 0),
                    })
                    orders.append({"signal_date": bars[index - 1]["day"], "date": day, "side": "sell",
                                   "status": "filled", "reason": None, "model": "signal_replay",
                                   "price": _round(close), "cost": _round(cost)})
                    position, entry = 0, None
        last_close = close
        rows.append([day, _round(close), position, None, None, None, _round(equity), _round(day_fees), None])
    if entry is not None:
        trades.append({
            "open": True,
            "entry_date": entry["date"],
            "entry_close": _round(entry["close"]),
            "entry_price": _round(entry["close"]),
            "last_date": bars[-1]["day"],
            "last_close": _round(bars[-1]["close"]),
            "bars": len(bars) - entry["index"],
            "price_return": _round(bars[-1]["close"] / entry["close"] - 1.0),
        })
    return {
        "rows": rows,
        "orders": orders,
        "trades": trades,
        "equity": [row[6] for row in rows],
        "positions": [row[2] for row in rows],
        "fees_total": fees_total,
        "slippage_total": 0.0,
        "traded_amount": traded_amount,
        "shares_final": 0,
    }


# ── metrics ──────────────────────────────────────────────────────────────────────────────────


def _performance(equity, benchmark_equity, trades, axis_days, params, fees_total, slippage_total, traded_amount):
    initial = equity[0]
    total = equity[-1] / initial - 1.0
    returns = [equity[index] / equity[index - 1] - 1.0 for index in range(1, len(equity)) if equity[index - 1] > 0]
    ppy = params["periods_per_year"]
    annualized = annualized_return(len(returns), total, ppy) if returns else None
    volatility = annualized_volatility(returns, ppy) if len(returns) >= 2 else None
    drawdown = max_drawdown(equity)
    bench_values = [value for value in benchmark_equity if value is not None]
    benchmark_return = bench_values[-1] / bench_values[0] - 1.0 if len(bench_values) >= 2 else None
    excess = total - benchmark_return if benchmark_return is not None else None
    closed = [trade for trade in trades if not trade.get("open")]
    wins = [trade["net_return"] for trade in closed if isinstance(trade.get("net_return"), (int, float))]
    active = []
    if benchmark_return is not None:
        for index in range(1, len(equity)):
            left, right = benchmark_equity[index - 1], benchmark_equity[index]
            if left and right and equity[index - 1] > 0:
                active.append((equity[index] / equity[index - 1] - 1.0) - (right / left - 1.0))
    benchmark_returns = []
    for index in range(1, len(benchmark_equity)):
        left, right = benchmark_equity[index - 1], benchmark_equity[index]
        if left and right:
            benchmark_returns.append(right / left - 1.0)
    te = tracking_error(active, ppy) if len(active) >= 2 else None
    excess_annualized = annualized_return(len(returns), excess, ppy) if (excess is not None and returns) else None
    metrics = {
        "observations": len(equity),
        "trading_days": len(axis_days),
        "total_return": _round(total),
        "annualized_return": _round_or_none(annualized),
        "benchmark_return": _round_or_none(benchmark_return),
        "excess_return": _round_or_none(excess),
        "annualized_volatility": _round_or_none(volatility),
        "max_drawdown": _round(drawdown),
        "max_drawdown_duration": drawdown_duration(equity),
        "sharpe_ratio": _round_or_none(sharpe(annualized, params["risk_free_rate"], volatility) if annualized is not None and volatility else None),
        "sortino_ratio": _round_or_none(sortino(returns, annualized, params["risk_free_rate"], ppy) if annualized is not None and returns else None),
        "calmar_ratio": _round_or_none(calmar(annualized, drawdown) if annualized is not None else None),
        "tracking_error": _round_or_none(te),
        "information_ratio": _round_or_none(information_ratio(excess_annualized, te) if excess_annualized is not None and te else None),
        "exposure_ratio": None,
        "turnover": _round(traded_amount / (sum(equity) / len(equity))) if traded_amount > 0 else 0.0,
        "trade_count": len(closed),
        "win_rate": _round(sum(1 for value in wins if value > 0) / len(wins)) if wins else None,
        "profit_factor": _round_or_none(profit_factor(wins)),
        "payoff_ratio": _round_or_none(payoff_ratio(wins)),
        "total_fees": _round(fees_total),
        "slippage_cost": _round(slippage_total),
        "cost_drag": _round((fees_total + slippage_total) / initial) if initial > 0 else None,
        "final_equity": _round(equity[-1]),
    }
    return metrics, returns, benchmark_returns, closed, wins


# ── simulation block ────────────────────────────────────────────────────────────────────────


def _blocked_simulation(reason, evidence, columns=None, has_calendar=False):
    return {
        "grade": "insufficient_data",
        "cost_basis": "gross",
        "out_of_sample": False,
        "restated_history": False,
        "constraints": {
            "calendar": "dataset" if has_calendar else "unavailable",
            "limit_prices": "unavailable",
            "suspension": "unavailable",
            "zero_volume": bool(columns and columns.get("volume")),
            "t_plus_one": False,
            "lot_size": None,
            "commission": False,
            "min_commission": False,
            "stamp_duty": False,
            "transfer_fee": False,
            "slippage": False,
            "capacity": False,
            "corporate_actions": "unknown",
            "execution_price": "none",
        },
        "audit": {"status": "FAIL", "reasons": [reason], "evidence": evidence,
                  "uncovered_risks": ["样本或输入不足：不能做任何模拟结论"]},
    }


def _constraints_block(grade, columns, calendar_days, adjusted, params, fees):
    return {
        "calendar": "dataset" if calendar_days is not None else "unavailable",
        "limit_prices": "dataset" if columns.get("limit_up") is not None else "rule_derived",
        "suspension": "volume" if columns.get("volume") is not None else ("calendar" if calendar_days is not None else "unavailable"),
        "zero_volume": columns.get("volume") is not None,
        "t_plus_one": grade == "constrained_simulation",
        "lot_size": params["lot_size"] if grade == "constrained_simulation" else None,
        "commission": fees["commission_rate"] > 0,
        "min_commission": fees["min_commission"] > 0,
        "stamp_duty": True,
        "transfer_fee": True,
        "slippage": params["slippage_bps"] > 0,
        "capacity": False,
        "corporate_actions": "adjusted_price_series" if adjusted else "unadjusted_price_series",
        "execution_price": "close" if grade == "constrained_simulation" else "close_to_close_replay",
    }


def _audit(grade, adjusted, dropped, calendar_mismatch, benchmark_source, robustness_skipped, closed_trades, params):
    reasons, evidence, risks = [], [], []
    if grade == "signal_replay":
        reasons.append("缺少成交量列或交易日历：未模拟涨跌停之外的成交约束")
        evidence.append("grade=signal_replay：只按收盘价重放信号，成本按固定比例扣除")
        risks.append("未模拟涨跌停、停牌、零成交量、T+1 与整手约束；成交假设比 constrained_simulation 弱")
    if not adjusted:
        reasons.append("价格未声明为复权价：除权跳变会进入收益")
        evidence.append("constraints.corporate_actions=unadjusted_price_series")
        risks.append("分红/送转/拆股未单独建模，除权日可能出现非经济性跳变")
    else:
        risks.append("涨跌停判断基于复权价，与交易所原始价按分取整可能有差异")
    if benchmark_source == "same_instrument_buy_and_hold":
        risks.append("基准是同标的买入持有，不含指数或行业基准，超额收益的解释力有限")
    if calendar_mismatch:
        reasons.append("价格序列包含不在交易日历里的日期")
        evidence.append(f"calendar_mismatch={calendar_mismatch}")
    if dropped:
        evidence.append(f"跳过 {len(dropped)} 行无法解析的时间/价格")
    if robustness_skipped is not None:
        reasons.append(f"稳健性检查跳过：{robustness_skipped}")
    risks.append("未模拟容量与冲击成本、盘口深度、券商拒单与真实撮合顺序")
    risks.append("参数由调用方给定且为样本内结果：不构成样本外有效性证据")
    status = "WARN" if (grade != "constrained_simulation" or not adjusted or calendar_mismatch or dropped) else "PASS"
    return {"status": status, "reasons": reasons, "evidence": evidence, "uncovered_risks": risks}


def _fee_rules(rows):
    last = rows[-1][0] if rows else None
    first = rows[0][0] if rows else None
    if last is None:
        return []
    stamp = _rate_on(last, STAMP_DUTY_RULES, 0.001)
    transfer = _rate_on(last, TRANSFER_FEE_RULES, 0.00001)
    return [
        {"name": "stamp_duty", "side": "sell", "rate": stamp[0], "effective_from": stamp[1], "checked_date": last},
        {"name": "transfer_fee", "side": "both", "rate": transfer[0], "effective_from": transfer[1], "checked_date": last},
        {"name": "stamp_duty_history", "side": "sell", "rule": [[day, rate] for day, rate in STAMP_DUTY_RULES], "period": [first, last]},
        {"name": "transfer_fee_history", "side": "both", "rule": [[day, rate] for day, rate in TRANSFER_FEE_RULES], "period": [first, last]},
    ]


# ── robustness ──────────────────────────────────────────────────────────────────────────────


def _variant_metrics(bars, axis_days, targets, columns, params, initial_capital, grade):
    if grade == "constrained_simulation":
        run = _run_constrained(bars, targets, axis_days, columns, params, initial_capital)
    else:
        run = _run_signal_replay(bars, targets, axis_days, params, initial_capital)
    closed = [trade for trade in run["trades"] if not trade.get("open")]
    return {
        "total_return": _round(run["equity"][-1] / run["equity"][0] - 1.0),
        "max_drawdown": _round(max_drawdown(run["equity"])),
        "trade_count": len(closed),
    }


def _robustness(bars, closes, targets, columns, params, initial_capital, grade):
    n = len(bars)
    if not params["robustness_enabled"]:
        return {"enabled": False, "skipped": "robustness_enabled=false"}, "调用方关闭了稳健性检查"
    if n > ROBUSTNESS_MAX_BARS:
        return ({"enabled": True, "skipped": "sample_too_large",
                 "limit_bars": ROBUSTNESS_MAX_BARS, "observations": n},
                f"样本 {n} 根超过 {ROBUSTNESS_MAX_BARS} 根，未做参数邻域/起始日期/成本压力复算")
    start_indices = sorted({0, int(n * 0.1), int(n * 0.25), int(n * 0.5), int(n * 0.75)})
    parameter, starts, costs = [], [], []
    rule, fast, slow = params["rule"], params["fast_window"], params["slow_window"]
    variants = []
    if rule == "price_above_sma":
        for candidate in (fast - 1, fast + 1):
            if candidate >= 2:
                variants.append({"fast_window": candidate})
    else:
        for candidate in (fast - 1, fast + 1):
            if candidate >= 2 and candidate < slow:
                variants.append({"fast_window": candidate})
        for candidate in (slow - 1, slow + 1):
            if candidate > fast:
                variants.append({"slow_window": candidate})
    for index, override in enumerate(variants[:4]):
        variant_fast = override.get("fast_window", fast)
        variant_slow = override.get("slow_window", slow)
        variant_targets, _f, _s = _targets(closes, rule, variant_fast, variant_slow)
        variant_params = dict(params, **override)
        try:
            result = _variant_metrics(bars, [bar["day"] for bar in bars], variant_targets, columns, variant_params, initial_capital, grade)
        except (AnalysisInputError, ZeroDivisionError):
            continue
        parameter.append({"variant": index + 1, "params": override, **result})
    for index in start_indices:
        if index >= n - 2:
            continue
        sliced_bars = bars[index:]
        sliced_targets = targets[index:]
        sliced_axis = [bar["day"] for bar in sliced_bars]
        if len(sliced_bars) < 3:
            continue
        try:
            result = _variant_metrics(sliced_bars, sliced_axis, sliced_targets, columns, params, initial_capital, grade)
        except (AnalysisInputError, ZeroDivisionError):
            continue
        starts.append({"start": bars[index]["day"], "bars": len(sliced_bars), **result})
    if params["commission_rate"] > 0 or params["slippage_bps"] > 0:
        for factor in (2.0, 3.0):
            stressed = dict(params, commission_rate=params["commission_rate"] * factor,
                            slippage_bps=params["slippage_bps"] * factor,
                            stamp_duty_rate=None if params["stamp_duty_rate"] is None else params["stamp_duty_rate"] * factor,
                            transfer_fee_rate=None if params["transfer_fee_rate"] is None else params["transfer_fee_rate"] * factor)
            try:
                result = _variant_metrics(bars, [bar["day"] for bar in bars], targets, columns, stressed, initial_capital, grade)
            except (AnalysisInputError, ZeroDivisionError):
                continue
            costs.append({"cost_multiplier": factor, **result})
    rolling = None
    equity = None
    if grade == "constrained_simulation":
        equity = _run_constrained(bars, targets, [bar["day"] for bar in bars], columns, params, initial_capital)["equity"]
    else:
        equity = _run_signal_replay(bars, targets, [bar["day"] for bar in bars], params, initial_capital)["equity"]
    window = min(120, max(20, n // 3))
    if n >= window * 2:
        window_returns = []
        for index in range(window, len(equity), window):
            start_value = equity[index - window]
            if start_value > 0:
                window_returns.append(equity[index] / start_value - 1.0)
        if window_returns:
            ordered = sorted(window_returns)
            rolling = {
                "window_bars": window,
                "count": len(window_returns),
                "min_return": _round(ordered[0]),
                "median_return": _round(quantile(ordered, 0.5)),
                "max_return": _round(ordered[-1]),
            }
    return {
        "enabled": True,
        "skipped": None,
        "parameter_neighborhood": parameter,
        "start_date": starts,
        "cost_stress": costs,
        "rolling_windows": rolling,
        "note": "展示全部变体，不选择最佳参数或最佳区间",
    }, None


# ── result assembly ────────────────────────────────────────────────────────────────────────


def _result(status, summary, metrics, methodology, limitations, gaps, outputs, simulation=None):
    result = {
        "status": status,
        "summary": summary,
        "metrics": metrics,
        "claims": [],
        "assumptions": list(ASSUMPTIONS),
        "methodology_log": methodology,
        "sensitivity": {},
        "limitations": limitations,
        "data_gaps": gaps,
        "outputs": outputs,
    }
    if simulation is not None:
        result["simulation"] = simulation
    return result


def _rule_text(rule, fast, slow):
    if rule == "sma_cross":
        return f"sma_cross（fast {fast} / slow {slow}）"
    return f"price_above_sma（close 对 SMA{fast}）"


def _benchmark_label(source):
    if source == "same_instrument_buy_and_hold":
        return "同标的买入持有"
    if isinstance(source, str) and source.startswith("dataset:"):
        return f"外部基准 {source.split(':', 1)[1]}"
    return str(source)


def _mode_text(mode):
    return {"auto": "auto（有成交量与日历时约束模拟，否则降级）",
            "constrained": "constrained（缺关键数据即拒绝）",
            "signal_replay": "signal_replay（只重放信号）"}[mode]


def _blocked_summary(rule, fast, slow, points, required):
    start, end = points[0]["day"], points[-1]["day"]
    return (
        f"{start}..{end}（有效观测 {len(points)} 个）：{_rule_text(rule, fast, slow)} 样本不足，未回测"
        f"（需要 max 窗口 + 2 = {required} 个有效观测）。"
        f"模拟等级 insufficient_data。" + DISCLAIMER
    )


def _ledger_outputs(context, ledger_header, days):
    """Write the ledger inline when it fits one output, otherwise split it into numbered parts."""
    inline = dict(ledger_header, columns=LEDGER_COLUMNS, days=days)
    text = json.dumps(inline, ensure_ascii=False, separators=(",", ":"))
    if len(text.encode("utf-8")) <= LEDGER_INLINE_MAX_BYTES:
        ref = context.write_output(OUTPUT_NAME, inline)
        return [{"name": OUTPUT_NAME, "ref": ref}], None
    parts, chunk, size = [], [], 0
    for row in days:
        row_text = json.dumps(row, ensure_ascii=False, separators=(",", ":"))
        if chunk and size + len(row_text) > LEDGER_CHUNK_MAX_BYTES:
            parts.append(list(chunk))
            chunk, size = [], 0
        chunk.append(row)
        size += len(row_text) + 1
    if chunk:
        parts.append(list(chunk))
    outputs = []
    part_meta = []
    for number, rows in enumerate(parts, start=1):
        name = f"ledger_part_{number:04d}"
        ref = context.write_output(name, {"schema": LEDGER_SCHEMA, "part": number, "columns": LEDGER_COLUMNS, "days": rows})
        outputs.append({"name": name, "ref": ref})
        part_meta.append({"name": name, "rows": len(rows), "from": rows[0][0], "to": rows[-1][0]})
    index = dict(ledger_header, columns=LEDGER_COLUMNS, row_count=len(days), parts=part_meta)
    ref = context.write_output(OUTPUT_NAME, index)
    outputs.insert(0, {"name": OUTPUT_NAME, "ref": ref})
    return outputs, {
        "reason": "账本超过单文件预算，按段输出（ledger.json 为索引）",
        "parts": part_meta,
    }


def analyze(request: dict, context) -> dict:
    params = request.get("params") or {}
    settings = _parameters(params)
    rule, fast, slow = settings["rule"], settings["fast_window"], settings["slow_window"]
    initial_capital = settings["initial_capital"]

    views = _read_views(request, context)
    price_dataset_id, price_view = _pick_price_view(views, params)
    time_column = _time_column(price_view, _text(params.get("time_column")))
    price_column, inferred_basis = _pick_price_column(price_view, params)
    if settings["price_basis"] != "auto":
        inferred_basis = settings["price_basis"]
    adjusted = inferred_basis == "adjusted"
    tz_name = _text(params.get("timezone")) or "UTC"
    tz = _timezone(_text(params.get("timezone")))
    points, dropped = price_series(price_view, price_dataset_id, price_column, time_column, tz, request=request)
    if not points:
        raise AnalysisInputError(f"Dataset {price_dataset_id} 没有有效价格观测：无法回测")
    rows = price_view.get("rows") or []
    columns = {
        "volume": _optional_column(params, price_view, "volume_column", "volume"),
        "high": _optional_column(params, price_view, "high_column", "high"),
        "low": _optional_column(params, price_view, "low_column", "low"),
        "limit_up": _optional_column(params, price_view, "limit_up_column", "limit_up"),
        "limit_down": _optional_column(params, price_view, "limit_down_column", "limit_down"),
    }
    bars = _bars(points, rows, columns)
    closes = [bar["close"] for bar in bars]
    n = len(bars)
    max_window = max(fast, slow if slow is not None else 0)
    required = max_window + 2

    calendar_dataset_id = _text(params.get("calendar_dataset_id"))
    calendar_days = None
    if calendar_dataset_id is not None:
        if calendar_dataset_id not in views:
            raise AnalysisInputError(f"calendar_dataset_id={calendar_dataset_id} 不在本次快照的 Dataset 里")
        calendar_days = _trading_days_from(views[calendar_dataset_id])

    has_volume = columns["volume"] is not None
    requested = settings["simulation_mode"]
    if requested == "constrained" and not (has_volume and calendar_days is not None):
        missing = []
        if not has_volume:
            missing.append("成交量列")
        if calendar_days is None:
            missing.append("交易日历 Dataset")
        gaps = [gapvocab.field_missing(f"constrained_simulation 需要{'与'.join(missing)}：缺这些输入时无法判断停牌与零成交量，未模拟成交")]
        simulation = _blocked_simulation(
            "调用方要求 constrained_simulation，但缺少 " + "、".join(missing),
            ["simulation_mode=constrained"], columns, calendar_days is not None,
        )
        return _result(
            "blocked",
            f"{points[0]['day']}..{points[-1]['day']}：constrained_simulation 需要{'与'.join(missing)}，未回测。"
            f"模拟等级 insufficient_data。" + DISCLAIMER,
            {}, ["读取价格序列", f"simulation_mode=constrained 但缺少 {'、'.join(missing)}：拒绝降级"],
            list(LIMITATIONS), gaps, [],
            simulation,
        )

    if n < required:
        gaps = [gapvocab.sample_insufficient(
            f"有效观测不足 {required} 个（实际 {n} 个）：{rule} 用 fast_window={fast}"
            + (f" / slow_window={slow}" if slow is not None else "")
            + f"，需要 max 窗口 + 2 = {required} 个有效观测（填满窗口才出信号、下一根才成交）"
        )]
        simulation = _blocked_simulation(
            "有效观测不足", [f"observations={n} < required={required}"], columns, calendar_days is not None,
        )
        return _result(
            "blocked", _blocked_summary(rule, fast, slow, points, required), {},
            [f"价格 Dataset {price_dataset_id}：时间列 {time_column}、价格列 {price_column}",
             f"有效观测 {n} < {required}：未计算净值曲线、交易与统计"],
            list(LIMITATIONS), gaps, [], simulation,
        )

    if dropped:
        gaps = [
            gapvocab.field_missing(
                f"价格列 {price_column} 有 {len(dropped)} 行不是正数或时间无法解析（已跳过）：{_sample(dropped)}"
            ),
            gapvocab.time_unavailable(
                f"价格序列有 {len(dropped)} 行被跳过：bar 序号会跨过缺口，回测要求连续 bar，未回测"
            ),
        ]
        simulation = _blocked_simulation(
            "价格序列有被跳过的坏行", [f"skipped_rows={len(dropped)}"], columns, calendar_days is not None,
        )
        return _result(
            "blocked",
            f"{points[0]['day']}..{points[-1]['day']}：价格序列有 {len(dropped)} 行坏行，缺口处不拼接收益，未回测。"
            f"模拟等级 insufficient_data。" + DISCLAIMER,
            {},
            [f"价格 Dataset {price_dataset_id}：时间列 {time_column}、价格列 {price_column}",
             f"跳过 {len(dropped)} 行：bar 必须连续，未计算净值与统计"],
            list(LIMITATIONS), gaps, [], simulation,
        )

    axis_days = [bar["day"] for bar in bars]
    calendar_mismatch = []
    if calendar_days is not None:
        start, end = axis_days[0], axis_days[-1]
        in_range = sorted(day for day in calendar_days if start <= day <= end)
        not_in_calendar = [day for day in axis_days if day not in calendar_days]
        if not_in_calendar:
            calendar_mismatch = not_in_calendar[:5]
        axis_days = sorted(set(in_range) | set(axis_days))

    grade = "signal_replay"
    if has_volume and calendar_days is not None:
        grade = "constrained_simulation"
    if requested == "signal_replay":
        grade = "signal_replay"
    targets, fast_sma, slow_sma = _targets(closes, rule, fast, slow)

    benchmark_dataset_id = _text(params.get("benchmark_dataset_id"))
    benchmark_source = "same_instrument_buy_and_hold"
    benchmark_equity = None
    benchmark_missing_days = 0
    if benchmark_dataset_id is not None:
        if benchmark_dataset_id not in views:
            raise AnalysisInputError(f"benchmark_dataset_id={benchmark_dataset_id} 不在本次快照的 Dataset 里")
        benchmark_view = views[benchmark_dataset_id]
        benchmark_time = _time_column(benchmark_view, _text(params.get("benchmark_time_column")))
        benchmark_price_column, _basis = _pick_price_column(benchmark_view, {})
        benchmark_points, benchmark_dropped = price_series(
            benchmark_view, benchmark_dataset_id, benchmark_price_column, benchmark_time, tz, request=request
        )
        if len(benchmark_points) < 2:
            raise AnalysisInputError(f"基准 Dataset {benchmark_dataset_id} 有效观测不足 2 个：无法对齐")
        benchmark_equity, benchmark_missing_days = _benchmark_equity(axis_days, benchmark_points)
        benchmark_source = f"dataset:{benchmark_dataset_id}"
    if benchmark_equity is None:
        by_day = {bar["day"]: bar["close"] for bar in bars}
        last = None
        benchmark_equity = []
        for day in axis_days:
            last = by_day.get(day, last)
            benchmark_equity.append(last)
        benchmark_equity, benchmark_missing_days = _benchmark_equity(
            axis_days, [{"day": day, "price": value} for day, value in zip(axis_days, benchmark_equity) if value is not None]
        )

    sim_params = dict(settings)
    if grade == "constrained_simulation":
        run = _run_constrained(bars, targets, axis_days, columns, sim_params, initial_capital)
    else:
        run = _run_signal_replay(bars, targets, axis_days, sim_params, initial_capital)

    positions = run["positions"]
    exposure_bars = sum(1 for position in positions if position == 1)
    equity = run["equity"]
    metrics, returns, _benchmark_returns, closed, wins = _performance(
        equity, benchmark_equity, run["trades"], axis_days, settings, run["fees_total"], run["slippage_total"],
        run["traded_amount"],
    )
    metrics["exposure_ratio"] = _round(exposure_bars / len(equity)) if equity else None
    removed_keys = []
    gaps = []
    if dropped:
        gaps.append(gapvocab.field_missing(
            f"价格列 {price_column} 有 {len(dropped)} 行不是正数或时间无法解析（已跳过）：{_sample(dropped)}"
        ))
    if calendar_mismatch:
        gaps.append(gapvocab.calendar_mismatch(
            f"价格序列有 {len(calendar_mismatch)} 个日期不在交易日历里（按交易日处理）：{'、'.join(calendar_mismatch)}"
        ))
    if benchmark_missing_days:
        gaps.append(gapvocab.time_unavailable(
            f"基准序列有 {benchmark_missing_days} 天没有有效收盘（按前值标记）"
        ))
    for name in ("win_rate", "profit_factor", "payoff_ratio"):
        if metrics.get(name) is None:
            gaps.append(gapvocab.sample_insufficient(f"没有可用于该统计的已平仓交易：{name} 无定义（不写 0）"))
            removed_keys.append(name)
    if metrics.get("sharpe_ratio") is None:
        gaps.append(gapvocab.sample_insufficient("波动率为 0 或样本不足：sharpe_ratio 无定义"))
        removed_keys.append("sharpe_ratio")
    if metrics.get("sortino_ratio") is None:
        gaps.append(gapvocab.sample_insufficient("下行波动为 0 或样本不足：sortino_ratio 无定义"))
        removed_keys.append("sortino_ratio")
    if metrics.get("calmar_ratio") is None:
        gaps.append(gapvocab.sample_insufficient("没有回撤：calmar_ratio 无定义"))
        removed_keys.append("calmar_ratio")
    if metrics.get("tracking_error") is None:
        gaps.append(gapvocab.sample_insufficient("主动收益样本不足：tracking_error 无定义"))
        removed_keys.append("tracking_error")
    if metrics.get("information_ratio") is None:
        gaps.append(gapvocab.sample_insufficient("tracking_error 无定义或无超额：information_ratio 无定义"))
        removed_keys.append("information_ratio")
    for name in removed_keys:
        if name in metrics:
            metrics[name] = None
    robustness, robustness_skipped = _robustness(bars, closes, targets, columns, settings, initial_capital, grade)
    audit = _audit(grade, adjusted, dropped, calendar_mismatch, benchmark_source, robustness_skipped, len(closed), settings)
    fees_block = _fee_plan(settings)
    simulation = {
        "grade": grade,
        "cost_basis": "net" if (settings["commission_rate"] > 0 or settings["slippage_bps"] > 0) else "gross",
        "out_of_sample": False,
        "restated_history": False,
        "constraints": _constraints_block(grade, columns, calendar_days, adjusted, settings, fees_block),
        "fee_rules": _fee_rules(run["rows"]),
        "audit": audit,
    }
    if requested == "auto" and grade == "signal_replay":
        gaps.insert(0, gapvocab.assumption_missing(
            "缺少成交量列或交易日历：自动降级为 signal_replay（模拟等级与未覆盖风险见 simulation.audit）"
        ))
    if has_volume is False and requested != "signal_replay":
        simulation["audit"]["uncovered_risks"].append("没有成交量列：零成交量与停牌无法从数据识别")
    if calendar_days is None and requested != "signal_replay":
        simulation["audit"]["uncovered_risks"].append("没有交易日历：节假日与停牌日无法区分")
    if robustness.get("skipped") == "sample_too_large":
        gaps.append(gapvocab.sample_insufficient(
            f"样本 {n} 根超过稳健性复算上限 {ROBUSTNESS_MAX_BARS} 根：参数邻域/起始日期/成本压力未计算"
        ))
    status = "completed"
    if grade == "signal_replay" and requested == "auto":
        status = "partial"
    if gaps:
        status = "partial"
    if audit["status"] == "FAIL":
        status = "blocked"
    if status == "blocked":
        simulation["audit"]["status"] = "FAIL"

    ledger_header = {
        "schema": LEDGER_SCHEMA,
        "module_id": MODULE_ID,
        "module_version": MODULE_VERSION,
        "protocol": request.get("protocol"),
        "analysis_id": request.get("analysis_id"),
        "module_run_id": request.get("module_run_id"),
        "price_dataset_id": price_dataset_id,
        "time_column": time_column,
        "price_column": price_column,
        "rule": rule,
        "parameters": {
            "rule": rule,
            "fast_window": fast,
            "slow_window": slow,
            "initial_capital": initial_capital,
            "timezone": tz_name,
            "simulation_mode": requested,
            "price_basis": inferred_basis,
            "limit_pct": settings["limit_pct"],
            "lot_size": settings["lot_size"],
            "commission_rate": settings["commission_rate"],
            "min_commission": settings["min_commission"],
            "slippage_bps": settings["slippage_bps"],
            "stamp_duty_rate": settings["stamp_duty_rate"],
            "transfer_fee_rate": settings["transfer_fee_rate"],
            "risk_free_rate": settings["risk_free_rate"],
            "periods_per_year": settings["periods_per_year"],
            "benchmark_dataset_id": benchmark_dataset_id,
            "calendar_dataset_id": calendar_dataset_id,
        },
        "window": {
            "start": axis_days[0],
            "end": axis_days[-1],
            "observations": n,
            "axis_days": len(axis_days),
            "skipped_rows": len(dropped),
        },
        "simulation": simulation,
        "benchmark_source": benchmark_source,
        "research_design": {
            "in_sample": True,
            "out_of_sample": False,
            "parameter_selection": "caller_supplied",
            "data_snooping_disclosed": True,
            "survivorship_bias_note": "单标的/显式集合；不宣称无幸存者偏差，也不把当前存活标的当作历史全市场",
        },
        "summary": metrics,
        "robustness": robustness,
        "orders": run["orders"],
        "trades": run["trades"],
    }
    outputs, ledger_split = _ledger_outputs(context, ledger_header, run["rows"])
    if ledger_split is not None:
        gaps.append(gapvocab.assumption_missing(ledger_split["reason"] + "：ledger.json 为索引，逐日记录在 parts 里"))
        limitations = list(LIMITATIONS) + [ledger_split["reason"]]
        status = "partial" if status == "completed" else status
    else:
        limitations = list(LIMITATIONS)
    if dropped:
        limitations.append(f"跳过 {len(dropped)} 行：时间无法解析或价格非正")
    if calendar_mismatch:
        limitations.append(f"{len(calendar_mismatch)} 个价格日期不在交易日历里：按交易日处理并记缺口")
    if not adjusted:
        limitations.append("未复权价格：除权跳变会原样进入净值，公司行为未单独建模")
    if settings["commission_rate"] == 0 and settings["slippage_bps"] == 0:
        limitations.append("本次 commission_rate=0、slippage_bps=0：净值不含交易成本，不是策略本身没有成本")
    if grade == "signal_replay":
        limitations.append("signal_replay：未模拟涨跌停/停牌/T+1/整手，成交假设弱于 constrained_simulation")
    if benchmark_dataset_id is None:
        limitations.append("没有外部基准：基准为同标的买入持有，不含指数或行业基准")
    if n < MIN_OBSERVATIONS_FOR_STABLE:
        limitations.append(f"只有 {n} 个有效观测：样本很短，胜率与净值对个别交易日敏感，只能作方向性参考")

    trade_text = f"完整往返 {len(closed)} 笔"
    if metrics.get("win_rate") is None:
        trade_text += "（没有平仓交易，胜率无定义）"
    else:
        trade_text += f"、胜率 {_pct(metrics['win_rate'])}"
    open_trades = len(run["trades"]) - len(closed)
    if open_trades:
        trade_text += f"、未平仓 {open_trades} 笔"
    summary = (
        f"{axis_days[0]}..{axis_days[-1]}（有效观测 {n} 个"
        + (f"，跳过 {len(dropped)} 行" if dropped else "")
        + f"）：{_rule_text(rule, fast, slow)}，模拟等级 {grade}、费用口径 {simulation['cost_basis']}。"
        f"区间收益 {_pct(metrics['total_return'])}；"
        f"基准（{_benchmark_label(benchmark_source)}）{_pct(metrics['benchmark_return'])}"
        + (f"，超额 {_pct(metrics['excess_return'])}" if metrics.get('excess_return') is not None else "")
        + f"；最大回撤 {_pct(metrics['max_drawdown'])}（持续 {metrics['max_drawdown_duration']} 根）；"
        f"{trade_text}；持有占比 {_pct(metrics['exposure_ratio'])}；"
        f"费用 {_fmt6(metrics['total_fees'])}、滑点 {_fmt6(metrics['slippage_cost'])}；"
        f"审计 {audit['status']}（未覆盖风险 {len(audit['uncovered_risks'])} 项，见 simulation.audit）。"
        + (f"有 {len(gaps)} 项缺口，见 data_gaps。" if gaps else "")
        + DISCLAIMER
    )
    methodology = [
        f"价格 Dataset {price_dataset_id}：时间列 {time_column}、价格列 {price_column}（{inferred_basis}）；"
        f"数值时间轴按 {tz_name} 标注日历日",
        f"模拟模式 {_mode_text(requested)}；simulation_mode={requested}、limit_pct={settings['limit_pct']:g}、"
        f"lot_size={settings['lot_size']}、commission_rate={settings['commission_rate']:g}、"
        f"min_commission={settings['min_commission']:g}、slippage_bps={settings['slippage_bps']:g}",
        f"规则 {_rule_text(rule, fast, slow)}；initial_capital={_fmt6(initial_capital)}；"
        f"信号在第 t 根收盘算出、第 t+1 根收盘执行",
        f"账本 {len(run['orders'])} 条订单（{len(closed)} 笔平仓、{open_trades} 笔未平仓）、{len(axis_days)} 个交易日；"
        f"涨跌停来源 {simulation['constraints']['limit_prices']}、交易日历 "
        f"{'dataset' if calendar_days is not None else 'none'}、基准 {benchmark_source}",
    ]
    context.log(
        f"{MODULE_ID}: {status} grade={grade} audit={audit['status']} bars={len(axis_days)} "
        f"trades={len(closed)} open={open_trades} gaps={len(gaps)}"
    )
    result = _result(status, summary, metrics, methodology, limitations, gaps, outputs, simulation)
    result["sensitivity"] = {"robustness": robustness}
    return result
