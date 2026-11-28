"""Event study: what a price did around evidence-dated events, against a caller-supplied benchmark.

The module answers one narrow question — were the event-window returns unusual relative to a
benchmark — and then bounds the claim: a sample of one is descriptive, clustered event days are not
independent observations, and a daily bar cannot show the intraday path. It never turns an
association into a cause.

Two expected-return models are available and the result always says which one ran:

- `market_adjusted`: `expected = benchmark return` for the same day (no beta is fitted).
- `market_model`: OLS `r = alpha + beta * rm` fitted on the estimation window that ends before the
  pre-event window, so the event window never informs its own expectation.

Four decisions are deliberately conservative and visible in `data_gaps` / `audit`:

- an event timestamp with only a date is placed on the first trading day **strictly after** it, since
  a day label alone cannot prove the news was tradeable that session;
- an after-close event reacts on the next trading day, not the same one;
- daily returns are only computed between adjacent trading days with adjacent bars: a suspension or a
  skipped row is a hole, never bridged, and an event window that needs a holed return is excluded;
- a missing benchmark is `blocked`, not silently replaced by the target itself.

The result carries an `event_study` facts block (host-validated, copied into the artifact) and
`outputs/detail.json` holds the per-event alignment, expected returns, AR series and estimation pairs
so every summary number can be recomputed from it.

Protocol: `docs/dev/senior-analysis.md` §1.9. `module.json` `assumptions` / `limitations` are repeated
verbatim in ASSUMPTIONS / LIMITATIONS so describe_analysis_module and run_analysis cannot contradict
each other.
"""
from __future__ import annotations

import math

from lib import frames as _frames
from lib import gaps as gapvocab
from lib.errors import AnalysisInputError
from lib.eventstudy import MARKET_MODELS, METHOD_VERSIONS, align_event, market_model, parse_event_time
from lib.frames import columns_of as _columns_of
from lib.frames import text as _text
from lib.jsonio import pct as _pct
from lib.jsonio import round_metric as _round_metric
from lib.metrics import quantile, variance
from lib.pit import as_of_day as _as_of_day
from lib.pit import temporal_of as _temporal_of
from lib.prices import series as price_series
from lib.timeaxis import time_column as _time_column
from lib.timeaxis import timezone_of as _timezone
from lib.timeaxis import trading_days_from as _trading_days_from

MODULE_ID = "event_study"
MODULE_VERSION = "1.0.0"
OUTPUT_NAME = "detail"
DETAIL_SCHEMA = "capital-event-study/v1"

BASIS_CHOICES = ("auto", "adjusted", "unadjusted")
PRICE_COLUMNS = ("adj_close", "close", "close_price", "price", "nav")
DEFAULT_TIMEZONE = "Asia/Shanghai"
DEFAULT_MARKET_OPEN = "09:30"
DEFAULT_MARKET_CLOSE = "15:00"
MAX_LISTED_DAYS = 3
METHOD_LABELS = {
    "market_adjusted": "基准收益调整（market_adjusted）",
    "market_model": "市场模型（market_model）",
}
CAUSAL_NOTE_DESCRIPTIVE = "单事件只做描述性统计；不构成因果证明"
CAUSAL_NOTE_ASSOCIATIONAL = "多事件也只做关联性统计；不构成因果证明"
ALTERNATIVE_EXPLANATIONS = ["同期市场/行业波动", "其他公告或事件", "预期已部分反映", "窗口与基准选择"]
MULTIPLE_TESTING_NOTE = "单窗口单模型；多窗口/多基准属探索性，需另行披露"

ASSUMPTIONS = [
    "事件时间取自证据条目的 published_at：盘前与盘中按当日对齐，盘后顺延到下一交易日，只有日期时按严格晚于该日期的第一个交易日对齐（保守）",
    "日收益只在相邻交易日且有相邻 bar 时计算：停牌、缺 bar 或坏行处不拼接收益，事件窗需要该日收益时该事件排除",
    "market_adjusted 用基准同日收益作预期收益（不拟合 beta）；market_model 用事件前估计窗的 OLS 拟合 alpha/beta，估计窗与事件窗不重叠",
    "CAR 为事件日及之后 event_window_after 个交易日异常收益之和；pre_event_car 为事件日之前 event_window_before 个交易日异常收益之和；数字按 6 位小数舍入",
    "没有交易日历 Dataset 时用价格序列日期代替交易日并记缺口：无法区分停牌与节假日",
    "基准由调用方指定（benchmark_dataset_id）：缺基准时模块不虚构基准，直接 blocked 并点名缺少的输入",
    "结果只描述历史价格相对基准的表现；统计关联不等于因果影响，也不构成评级或收益预测",
]

LIMITATIONS = [
    "日频 bar 无法区分盘中路径：盘中事件只能用收盘收益近似，无法估计事件时点前后的分钟级反应",
    "只支持单标的、单窗口、单基准模型：没有多窗口/多基准/多因子对照，也没有做多重检验校正",
    "事件样本少时统计量不稳定：1 个事件只有描述性意义，事件日聚集时 CAR 之间不独立",
    "估计窗、事件窗与基准的选择会影响结果：模块按调用方参数计算，不做参数寻优，也不宣称窗口最优",
    "停牌与缺 bar 会让收益无法对齐：这类事件会被排除，样本可能因此向数据完整的事件倾斜",
    "未建模交易成本、涨跌停与流动性约束：异常收益是价格层面的统计，不等于可实现的策略收益",
]

DISCLAIMER = "事件研究只描述历史价格相对基准的表现，不构成因果证明、评级或收益预测。"

GAP_WRITERS = {
    "field_missing": gapvocab.field_missing,
    "time_unavailable": gapvocab.time_unavailable,
    "adjustment_unknown": gapvocab.adjustment_unknown,
    "calendar_mismatch": gapvocab.calendar_mismatch,
    "sample_insufficient": gapvocab.sample_insufficient,
    "assumption_missing": gapvocab.assumption_missing,
}


# ── parameters ────────────────────────────────────────────────────────────────────────────────


def _integer_param(params, name, default, *, minimum, maximum):
    value = params.get(name, default)
    if isinstance(value, bool) or not isinstance(value, int):
        raise AnalysisInputError(f"{name}={value!r} 必须是整数")
    if value < minimum or value > maximum:
        raise AnalysisInputError(f"{name}={value} 必须在 {minimum}..{maximum} 之间")
    return value


def _choice_param(params, name, choices, default):
    value = params.get(name, default)
    if value not in choices:
        raise AnalysisInputError(f"{name}={value!r} 只能是 {' / '.join(choices)}")
    return value


def _clock_minutes(value, label, default):
    text = _text(value)
    text = text if text is not None else default
    parts = text.split(":")
    if len(parts) != 2 or not all(part.isdigit() for part in parts):
        raise AnalysisInputError(f"{label}={text!r} 必须是 HH:MM（如 09:30）")
    hours, minutes = int(parts[0]), int(parts[1])
    if hours > 23 or minutes > 59:
        raise AnalysisInputError(f"{label}={text!r} 必须是合法的 HH:MM")
    return hours * 60 + minutes


def _evidence_ids_param(params):
    value = params.get("evidence_ids")
    if value is None:
        return None
    if not isinstance(value, list):
        raise AnalysisInputError("evidence_ids 必须是字符串数组")
    selected = []
    for item in value:
        if not isinstance(item, str) or not item.strip():
            raise AnalysisInputError(f"evidence_ids 里有非法条目：{item!r}")
        if item not in selected:
            selected.append(item)
    if not selected:
        raise AnalysisInputError("evidence_ids 不能是空数组：省略它表示使用快照里的全部证据")
    return selected


def _parameters(params):
    before = _integer_param(params, "event_window_before", 1, minimum=0, maximum=20)
    after = _integer_param(params, "event_window_after", 5, minimum=1, maximum=20)
    model = _choice_param(params, "benchmark_model", MARKET_MODELS, "market_adjusted")
    open_minute = _clock_minutes(params.get("market_open"), "market_open", DEFAULT_MARKET_OPEN)
    close_minute = _clock_minutes(params.get("market_close"), "market_close", DEFAULT_MARKET_CLOSE)
    if close_minute <= open_minute:
        raise AnalysisInputError(
            f"market_close={params.get('market_close')!r} 必须晚于 market_open={params.get('market_open')!r}"
        )
    return {
        "before": before,
        "after": after,
        "estimation_window": _integer_param(params, "estimation_window", 120, minimum=5, maximum=250),
        "min_estimation_observations": _integer_param(params, "min_estimation_observations", 60, minimum=2, maximum=250),
        "model": model,
        "price_basis": _choice_param(params, "price_basis", BASIS_CHOICES, "auto"),
        "timezone": _text(params.get("timezone")) or DEFAULT_TIMEZONE,
        "open_minute": open_minute,
        "close_minute": close_minute,
        "evidence_ids": _evidence_ids_param(params),
    }


# ── dataset selection ─────────────────────────────────────────────────────────────────────────


def _read_views(request, context):
    return _frames.read_views(
        request, context,
        module_id=MODULE_ID,
        empty_message="快照里没有任何 Dataset：先取标的行情与基准行情再建快照",
    )


def _pick_price_column(view, override, label="price_column"):
    names = _columns_of(view)
    if override is not None:
        if override not in names:
            raise AnalysisInputError(f"{label}={override} 不在 Dataset 的列里：可选 {sorted(names)}")
        return override, ("adjusted" if "adj" in override.lower() else "unadjusted")
    for candidate in PRICE_COLUMNS:
        if candidate in names:
            return candidate, ("adjusted" if "adj" in candidate.lower() else "unadjusted")
    raise AnalysisInputError(
        f"找不到价格列：需要 adj_close / close / close_price / price / nav 之一（或用 {label} 指明）；"
        f"现有列：{sorted(names)}"
    )


def _pick_price_view(views, params, benchmark_id=None):
    override_id = _text(params.get("price_dataset_id"))
    price_override = _text(params.get("price_column"))
    time_override = _text(params.get("time_column"))
    if override_id is not None:
        if override_id not in views:
            raise AnalysisInputError(f"price_dataset_id={override_id} 不在本次快照的 Dataset 里")
        _time_column(views[override_id], time_override)
        _pick_price_column(views[override_id], price_override)
        return override_id, views[override_id]
    candidates = []
    for dataset_id, view in sorted(views.items()):
        # A dataset the caller explicitly named as the benchmark is determined, not a competing target.
        if dataset_id == benchmark_id:
            continue
        try:
            _time_column(view, time_override)
            _pick_price_column(view, price_override)
        except AnalysisInputError:
            continue
        candidates.append(dataset_id)
    if len(candidates) > 1:
        raise AnalysisInputError(
            f"有 {len(candidates)} 份 Dataset 都像价格序列（{'、'.join(candidates)}）：用 price_dataset_id 指明标的行情"
        )
    if not candidates:
        detail = f"（time_column={time_override} 不在任何 Dataset 里）" if time_override else ""
        hint = ""
        if benchmark_id is not None and benchmark_id in views:
            try:
                _time_column(views[benchmark_id], time_override)
                _pick_price_column(views[benchmark_id], price_override)
            except AnalysisInputError:
                hint = ""
            else:
                hint = (
                    f"（benchmark_dataset_id={benchmark_id} 指定的 Dataset 本身像价格序列："
                    "标的与基准不能是同一份 Dataset，异常收益会恒为 0）"
                )
        columns = "；".join(
            f"{dataset_id} 现有列 {sorted(_columns_of(view))}" for dataset_id, view in sorted(views.items())
        )
        raise AnalysisInputError(
            f"没有可识别的价格序列 Dataset{detail}：需要时间列 + adj_close/close/close_price/price/nav 之一；{columns}{hint}"
        )
    return candidates[0], views[candidates[0]]


# ── returns ──────────────────────────────────────────────────────────────────────────────────


def _return_table(points, index_of, trading_days, present_rows):
    """Adjacent-trading-day returns; a hole (bad row or missing calendar day) is never bridged."""
    by_day = {point["day"]: point for point in points}
    table = {}
    for point in points:
        index = index_of.get(point["day"])
        if index is None or index == 0:
            continue
        previous = by_day.get(trading_days[index - 1])
        if previous is None:
            continue
        low = min(previous["row_index"], point["row_index"])
        high = max(previous["row_index"], point["row_index"])
        if any(row not in present_rows for row in range(low + 1, high)):
            continue
        table[point["day"]] = {
            "return": point["price"] / previous["price"] - 1.0,
            "prev_day": previous["day"],
        }
    return table


def _compound(values):
    product = 1.0
    for value in values:
        product *= 1.0 + value
    return product - 1.0


def _metric(value):
    return None if value is None else _round_metric(value)


# ── events ───────────────────────────────────────────────────────────────────────────────────


def _raw_time(evidence):
    value = evidence.get("published_at")
    if value is None or isinstance(value, (str, int, float)) and not isinstance(value, bool):
        return value
    return str(value)


def _event_state(evidence, parsed, alignment, settings):
    return {
        "source_id": evidence.get("source_id"),
        "title": _text(evidence.get("title")),
        "kind": _text(evidence.get("kind")),
        "verification": _text(evidence.get("verification")),
        "raw_time": _raw_time(evidence),
        "published_day": parsed["day"],
        "has_time": parsed["has_time"],
        "alignment": alignment,
        "status": "included",
        "reason": None,
        "estimation": {
            "window": settings["estimation_window"],
            "observations": 0,
            "alpha": None,
            "beta": None,
        },
        "ar": [],
        "car_raw": None,
        "pre_event_car_raw": None,
        "window_return_raw": None,
        "window_benchmark_return_raw": None,
        "ar_zero_raw": None,
    }


def _exclude(state, gap):
    state["status"] = "excluded"
    state["reason"] = gap
    return gap


def _selected_evidence(request, context, settings):
    items = (request.get("inputs") or {}).get("evidence") or []
    available = []
    for item in items:
        source_id = (item or {}).get("source_id") if isinstance(item, dict) else None
        if isinstance(source_id, str) and source_id and source_id not in available:
            available.append(source_id)
    if not available:
        raise AnalysisInputError("快照里没有可用的证据条目：事件研究需要至少一条带发布时间的证据")
    wanted = settings["evidence_ids"]
    if wanted is not None:
        unknown = [source_id for source_id in wanted if source_id not in available]
        if unknown:
            raise AnalysisInputError(f"evidence_ids 里有快照中没有的证据：{'、'.join(unknown)}")
        selected = list(wanted)
    else:
        selected = list(available)
    rows = []
    for source_id in selected:
        evidence = context.read_evidence(source_id)
        if not isinstance(evidence, dict):
            raise AnalysisInputError(f"证据 {source_id} 的原文不是对象：无法读取发布时间")
        rows.append(evidence)
    return rows


def _missing_window_returns(settings, index, trading_days, target_bars, benchmark_bars, target_returns, benchmark_returns, calendar_source):
    missing = []
    for offset in range(-settings["before"], settings["after"] + 1):
        window_index = index + offset
        day = trading_days[window_index]
        for label, table, bars in (("标的", target_returns, target_bars), ("基准", benchmark_returns, benchmark_bars)):
            if table.get(day) is not None:
                continue
            cause = "time_unavailable"
            if calendar_source == "dataset" and (
                day not in bars or (window_index > 0 and trading_days[window_index - 1] not in bars)
            ):
                cause = "calendar_mismatch"
            missing.append((cause, f"{day} 的{label}日收益"))
    if not missing:
        return None
    prefix = "calendar_mismatch" if any(cause == "calendar_mismatch" for cause, _text_ in missing) else "time_unavailable"
    shown = "、".join(text for _cause, text in missing[:MAX_LISTED_DAYS])
    more = f" 等 {len(missing)} 处" if len(missing) > MAX_LISTED_DAYS else ""
    return prefix, f"事件窗缺少可用收益（{shown}{more}）"


def _estimation_pairs(settings, index, trading_days, target_returns, benchmark_returns):
    end = index - settings["before"] - 1
    start = max(0, index - settings["before"] - settings["estimation_window"])
    returns, market = [], []
    if end < 0:
        return returns, market
    for offset in range(start, end + 1):
        day = trading_days[offset]
        target = target_returns.get(day)
        bench = benchmark_returns.get(day)
        if target is None or bench is None:
            continue
        returns.append(target["return"])
        market.append(bench["return"])
    return returns, market


def _evaluate_events(settings, evidence_rows, parsed_times, context):
    trading_days = context["trading_days"]
    index_of = context["index_of"]
    bar_days = context["bar_days"]
    target_bars = context["target_bars"]
    benchmark_bars = context["benchmark_bars"]
    target_returns = context["target_returns"]
    benchmark_returns = context["benchmark_returns"]
    calendar_source = context["calendar_source"]
    as_of_boundary = context["as_of_boundary"]

    states, gaps = [], []
    for evidence, parsed in zip(evidence_rows, parsed_times):
        alignment = align_event(parsed, trading_days, bar_days, settings["open_minute"], settings["close_minute"])
        state = _event_state(evidence, parsed, alignment, settings)
        states.append(state)
        source_id = state["source_id"]
        if as_of_boundary is not None and parsed["day"] > as_of_boundary:
            gaps.append(_exclude(state, gapvocab.time_unavailable(
                f"证据 {source_id} 的发布时间 {parsed['day']} 晚于 as_of {as_of_boundary}：as_known_then 下不能使用未来事件"
            )))
            continue
        if alignment["session"] == "date_only" and alignment["scheduled_day"] is not None:
            gaps.append(gapvocab.time_unavailable(
                f"证据 {source_id} 的发布时间只有日期（{parsed['day']}）：按严格晚于该日期的第一个交易日 "
                f"{alignment['scheduled_day']} 对齐（保守）"
            ))
        if alignment["rolled"]:
            gaps.append(gapvocab.calendar_mismatch(
                f"事件 {source_id} 的计划日 {alignment['scheduled_day']} 没有 bar（停牌/缺 bar）：顺延到 {alignment['bar_day']}"
            ))
        if alignment["scheduled_day"] is None or alignment["bar_day"] is None:
            gaps.append(_exclude(state, gapvocab.sample_insufficient(
                f"事件 {source_id} 的发布时间 {parsed['day']} 之后没有交易日/bar：数据在事件日之前结束"
            )))
            continue
        index = index_of[alignment["bar_day"]]
        before, after = settings["before"], settings["after"]
        if index - before < 0 or index + after >= len(trading_days):
            gaps.append(_exclude(state, gapvocab.sample_insufficient(
                f"事件 {source_id} 的事件日 {alignment['bar_day']} 在 {len(trading_days)} 个交易日里位于第 "
                f"{index + 1} 个：窗口 -{before}..+{after} 越界"
            )))
            continue
        alpha, beta = None, None
        if settings["model"] == "market_model":
            returns, market = _estimation_pairs(settings, index, trading_days, target_returns, benchmark_returns)
            state["estimation"]["observations"] = len(returns)
            fitted = market_model(returns, market) if len(returns) >= settings["min_estimation_observations"] else None
            if fitted is None:
                if len(returns) < settings["min_estimation_observations"]:
                    reason = gapvocab.sample_insufficient(
                        f"事件 {source_id} 的估计窗只有 {len(returns)} 个有效配对：少于 "
                        f"min_estimation_observations={settings['min_estimation_observations']}"
                    )
                else:
                    reason = gapvocab.sample_insufficient(
                        f"事件 {source_id} 的估计窗基准收益方差为 0：市场模型无法拟合 alpha/beta"
                    )
                gaps.append(_exclude(state, reason))
                continue
            alpha, beta = fitted["alpha"], fitted["beta"]
            state["estimation"]["alpha"] = alpha
            state["estimation"]["beta"] = beta
        missing = _missing_window_returns(
            settings, index, trading_days, target_bars, benchmark_bars, target_returns, benchmark_returns, calendar_source
        )
        if missing is not None:
            prefix, text = missing
            gaps.append(_exclude(state, GAP_WRITERS[prefix](f"事件 {source_id} {text}")))
            continue
        ar_raw = []
        post_returns, post_benchmark = [], []
        for offset in range(-before, after + 1):
            day = trading_days[index + offset]
            raw = target_returns[day]["return"]
            bench = benchmark_returns[day]["return"]
            expected = bench if settings["model"] == "market_adjusted" else alpha + beta * bench
            abnormal = raw - expected
            ar_raw.append((offset, abnormal))
            state["ar"].append({
                "t": offset,
                "day": day,
                "ar": _round_metric(abnormal),
                "raw_return": _round_metric(raw),
                "benchmark_return": _round_metric(bench),
                "expected_return": _round_metric(expected),
            })
            if offset >= 0:
                post_returns.append(raw)
                post_benchmark.append(bench)
        state["car_raw"] = sum(abnormal for offset, abnormal in ar_raw if offset >= 0)
        state["pre_event_car_raw"] = sum(abnormal for offset, abnormal in ar_raw if offset < 0)
        state["window_return_raw"] = _compound(post_returns)
        state["window_benchmark_return_raw"] = _compound(post_benchmark)
        state["ar_zero_raw"] = next(abnormal for offset, abnormal in ar_raw if offset == 0)
    return states, gaps


# ── aggregation ──────────────────────────────────────────────────────────────────────────────


def _clustering(valid_states):
    counts = {}
    for state in valid_states:
        day = state["alignment"]["bar_day"]
        counts[day] = counts.get(day, 0) + 1
    return {
        "event_days": len(counts),
        "max_events_per_day": max(counts.values()) if counts else 0,
        "clustered_days": sum(1 for count in counts.values() if count > 1),
    }


def _mean(values):
    return sum(values) / len(values)


def _aggregate(states, event_count):
    valid = sorted(
        (state for state in states if state["status"] == "included"),
        key=lambda state: state["alignment"]["bar_day"],
    )
    cars = [state["car_raw"] for state in valid]
    pre_cars = [state["pre_event_car_raw"] for state in valid]
    metrics = {
        "event_count": event_count,
        "valid_sample_size": len(valid),
        "excluded_events": event_count - len(valid),
        "mean_car": _round_metric(_mean(cars)) if cars else None,
        "median_car": _round_metric(quantile(sorted(cars), 0.5)) if cars else None,
        "std_car": _round_metric(math.sqrt(variance(cars)[0])) if len(cars) >= 2 else None,
        "min_car": _round_metric(min(cars)) if cars else None,
        "max_car": _round_metric(max(cars)) if cars else None,
        "positive_share": _round_metric(sum(1 for car in cars if car > 0) / len(cars)) if len(cars) >= 2 else None,
        "mean_ar_0": _round_metric(_mean([state["ar_zero_raw"] for state in valid])) if valid else None,
        "mean_pre_event_car": _round_metric(_mean(pre_cars)) if pre_cars else None,
        "mean_window_return": _round_metric(_mean([state["window_return_raw"] for state in valid])) if valid else None,
        "mean_window_benchmark_return": (
            _round_metric(_mean([state["window_benchmark_return_raw"] for state in valid])) if valid else None
        ),
    }
    return metrics, valid


def _estimation_observations(settings, valid_states):
    if settings["model"] != "market_model" or not valid_states:
        return 0
    return min(state["estimation"]["observations"] for state in valid_states)


# ── audit & facts ────────────────────────────────────────────────────────────────────────────


def _audit(settings, states, valid_states, benchmark_id, calendar_source, temporal_mode):
    reasons, evidence, risks = [], [], []
    excluded = len(states) - len(valid_states)
    if excluded > 0:
        reasons.append(f"{excluded} 个事件被排除：聚合只按有效样本计算")
    if any(state["alignment"]["session"] == "date_only" for state in states):
        reasons.append("有事件的发布时间只有日期：按严格晚于该日期的交易日对齐（保守）")
    if any(state["alignment"]["rolled"] for state in states):
        reasons.append("有事件的计划日没有 bar：顺延到下一根可用 bar")
    if calendar_source == "price_axis":
        reasons.append("没有交易日历 Dataset：交易日以价格序列日期代替")
    if temporal_mode == "ex_post":
        reasons.append("ex_post 快照：事后研究，不是事件当时可得的判断")
    if len(valid_states) == 1:
        reasons.append("只有 1 个有效事件：只做描述性统计")
    clustering = _clustering(valid_states)
    if clustering["clustered_days"] > 0:
        reasons.append(f"{clustering['clustered_days']} 个交易日聚集了多个事件：CAR 之间不独立")
    for state in valid_states:
        alignment = state["alignment"]
        evidence.append(f"alignment={alignment['session']}:{state['published_day']}->{alignment['bar_day']}")
    evidence.append(f"window=-{settings['before']}..+{settings['after']}")
    evidence.append(f"benchmark={benchmark_id}")
    evidence.append(f"calendar={calendar_source}")
    risks.append("日频 bar 无法区分盘中：事件时点前后的分钟级反应不可识别")
    risks.append("单窗口单模型未做多重检验校正：多窗口/多基准结论需另行披露")
    if len(valid_states) == 1:
        risks.append("单事件只做描述性统计：不能外推到其它事件")
    if any(state["alignment"]["session"] == "date_only" for state in states):
        risks.append("只有日期的事件按下一交易日对齐：可能错过当日盘中反应")
    if calendar_source == "price_axis":
        risks.append("没有交易日历：停牌与节假日无法区分")
    if clustering["clustered_days"] > 0:
        risks.append("多个事件落在同一交易日：CAR 之间不独立")
    if settings["model"] == "market_adjusted":
        risks.append("market_adjusted 未拟合 beta：预期收益直接取基准同日收益")
    if temporal_mode == "ex_post":
        risks.append("ex_post 是事后研究：不是事件当时可得的判断")
    return {"status": "WARN" if reasons else "PASS", "reasons": reasons, "evidence": evidence, "uncovered_risks": risks}


def _facts(settings, temporal_mode, event_count, valid_states, benchmark_id, benchmark_source,
           calendar_source, estimation_observations, audit):
    sample_size = len(valid_states)
    return {
        "method": settings["model"],
        "methodology_version": METHOD_VERSIONS[settings["model"]],
        "sample_size": sample_size,
        "requested_events": event_count,
        "excluded_events": event_count - sample_size,
        "window": {"before": settings["before"], "after": settings["after"]},
        "estimation_window": settings["estimation_window"],
        "estimation_observations": estimation_observations,
        "benchmark": {"dataset_id": benchmark_id, "source": benchmark_source},
        "calendar": {"source": calendar_source},
        "causal_strength": "associational" if sample_size >= 2 else "descriptive",
        "point_in_time": temporal_mode,
        "clustering": _clustering(valid_states),
        "multiple_testing": {"comparisons": 1, "correction": "none"},
        "audit": audit,
    }


def _blocked_facts(settings, temporal_mode, event_count, benchmark_id, benchmark_source, calendar_source, reason, evidence, risks):
    return {
        "method": settings["model"],
        "methodology_version": METHOD_VERSIONS[settings["model"]],
        "sample_size": 0,
        "requested_events": event_count,
        "excluded_events": event_count,
        "window": {"before": settings["before"], "after": settings["after"]},
        "estimation_window": settings["estimation_window"],
        "estimation_observations": 0,
        "benchmark": {"dataset_id": benchmark_id, "source": benchmark_source},
        "calendar": {"source": calendar_source},
        "causal_strength": "descriptive",
        "point_in_time": temporal_mode,
        "clustering": {"event_days": 0, "max_events_per_day": 0, "clustered_days": 0},
        "multiple_testing": {"comparisons": 1, "correction": "none"},
        "audit": {"status": "FAIL", "reasons": [reason], "evidence": evidence, "uncovered_risks": risks},
    }


# ── result assembly ─────────────────────────────────────────────────────────────────────────


def _result(status, summary, metrics, methodology, limitations, gaps, outputs, event_study):
    return {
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
        "event_study": event_study,
    }


def _detail_event(state):
    alignment = state["alignment"]
    estimation = state["estimation"]
    return {
        "source_id": state["source_id"],
        "title": state["title"],
        "kind": state["kind"],
        "verification": state["verification"],
        "published_at": {
            "raw": state["raw_time"],
            "day": state["published_day"],
            "has_time": state["has_time"],
            "granularity": "datetime" if state["has_time"] else "date",
            "session": alignment["session"],
        },
        "alignment": {
            "scheduled_day": alignment["scheduled_day"],
            "event_day": alignment["bar_day"],
            "rolled": alignment["rolled"],
        },
        "status": state["status"],
        "reason": state["reason"],
        "estimation": {
            "window": estimation["window"],
            "observations": estimation["observations"],
            "alpha": _metric(estimation["alpha"]),
            "beta": _metric(estimation["beta"]),
        },
        "ar": state["ar"],
        "car": _metric(state["car_raw"]),
        "pre_event_car": _metric(state["pre_event_car_raw"]),
        "window_return": _metric(state["window_return_raw"]),
        "window_benchmark_return": _metric(state["window_benchmark_return_raw"]),
    }


def _detail(settings, temporal, context, states, metrics, audit):
    return {
        "schema": DETAIL_SCHEMA,
        "module_id": MODULE_ID,
        "module_version": MODULE_VERSION,
        "methodology_version": METHOD_VERSIONS[settings["model"]],
        "temporal": {"mode": temporal.get("mode") or "ex_post", "as_of": temporal.get("as_of")},
        "windows": {
            "before": settings["before"],
            "after": settings["after"],
            "estimation_window": settings["estimation_window"],
            "model": settings["model"],
            "min_estimation_observations": settings["min_estimation_observations"],
        },
        "target": {
            "dataset_id": context["price_dataset_id"],
            "price_column": context["price_column"],
            "basis": context["basis"],
            "timezone": settings["timezone"],
            "bars": len(context["points"]),
        },
        "benchmark": {
            "dataset_id": context["benchmark_dataset_id"],
            "price_column": context["benchmark_price_column"],
            "returns": len(context["benchmark_returns"]),
        },
        "calendar": {"source": context["calendar_source"], "days": len(context["trading_days"])},
        "events": [_detail_event(state) for state in states],
        "excluded": [
            {"source_id": state["source_id"], "reason": state["reason"]}
            for state in states if state["status"] == "excluded"
        ],
        "aggregate": dict(metrics),
        "causal_boundary": {
            "strength": "associational" if metrics["valid_sample_size"] >= 2 else "descriptive",
            "note": CAUSAL_NOTE_ASSOCIATIONAL if metrics["valid_sample_size"] >= 2 else CAUSAL_NOTE_DESCRIPTIVE,
            "alternative_explanations": list(ALTERNATIVE_EXPLANATIONS),
            "clustering": _clustering([state for state in states if state["status"] == "included"]),
            "multiple_testing": {
                "comparisons": 1,
                "correction": "none",
                "note": MULTIPLE_TESTING_NOTE,
            },
        },
        "audit": audit,
    }


# ── entrypoint ──────────────────────────────────────────────────────────────────────────────


def analyze(request: dict, context) -> dict:
    params = request.get("params") or {}
    settings = _parameters(params)
    temporal = _temporal_of(request)
    temporal_mode = temporal.get("mode") or "ex_post"
    tz_name = settings["timezone"]

    views = _read_views(request, context)
    benchmark_id = _text(params.get("benchmark_dataset_id"))
    price_override_id = _text(params.get("price_dataset_id"))
    if benchmark_id is not None and benchmark_id not in views:
        raise AnalysisInputError(f"benchmark_dataset_id={benchmark_id} 不在本次快照的 Dataset 里")
    if benchmark_id is not None and price_override_id == benchmark_id:
        raise AnalysisInputError(
            f"price_dataset_id 与 benchmark_dataset_id 不能是同一份 Dataset（{benchmark_id}）：异常收益会恒为 0"
        )
    price_dataset_id, price_view = _pick_price_view(views, params, benchmark_id)
    time_column = _time_column(price_view, _text(params.get("time_column")))
    price_column, inferred_basis = _pick_price_column(price_view, _text(params.get("price_column")))
    basis = inferred_basis if settings["price_basis"] == "auto" else settings["price_basis"]
    tz = _timezone(tz_name)
    points, dropped = price_series(
        price_view, price_dataset_id, price_column, time_column, tz, request=request,
    )
    if len(points) < 3:
        raise AnalysisInputError(
            f"标的 Dataset {price_dataset_id} 只有 {len(points)} 个有效价格观测：事件研究至少需要 3 个"
        )
    bar_days = sorted(point["day"] for point in points)
    target_bar_set = set(bar_days)
    present_rows = {point["row_index"] for point in points}
    start_day, end_day = bar_days[0], bar_days[-1]

    evidence_rows = _selected_evidence(request, context, settings)
    event_count = len(evidence_rows)

    calendar_id = _text(params.get("calendar_dataset_id"))
    calendar_source = "dataset" if calendar_id is not None else "price_axis"
    if benchmark_id is None:
        gap = gapvocab.field_missing(
            "缺少基准行情 Dataset（benchmark_dataset_id）：没有基准就无法定义事件窗的异常收益，本次未做事件研究"
        )
        facts = _blocked_facts(
            settings, temporal_mode, event_count, None, "missing", calendar_source,
            "缺少基准行情 Dataset：无法计算异常收益",
            ["benchmark=missing"],
            ["缺少基准：不能做任何事件窗的异常收益结论"],
        )
        methodology = [
            f"标的 Dataset {price_dataset_id}：时间列 {time_column}、价格列 {price_column}（{basis}）；"
            f"有效 bar {len(points)} 个（{start_day}..{end_day}）",
            "benchmark_dataset_id 缺失：异常收益没有预期收益基准，事件研究未执行",
        ]
        return _result(
            "blocked",
            f"{start_day}..{end_day}（有效标的 bar {len(points)} 个）：缺少基准行情 Dataset（benchmark_dataset_id），"
            f"事件研究未执行；{event_count} 个证据没有可对照的基准。" + DISCLAIMER,
            {}, methodology, list(LIMITATIONS), [gap], [], facts,
        )

    if benchmark_id == price_dataset_id:
        raise AnalysisInputError(
            f"price_dataset_id 与 benchmark_dataset_id 不能是同一份 Dataset（{benchmark_id}）：异常收益会恒为 0"
        )
    benchmark_view = views[benchmark_id]
    benchmark_time_column = _time_column(benchmark_view, _text(params.get("benchmark_time_column")))
    benchmark_price_column, _benchmark_basis = _pick_price_column(
        benchmark_view, _text(params.get("benchmark_price_column")), label="benchmark_price_column",
    )
    benchmark_points, benchmark_dropped = price_series(
        benchmark_view, benchmark_id, benchmark_price_column, benchmark_time_column, tz, request=request,
    )
    if len(benchmark_points) < 2:
        raise AnalysisInputError(
            f"基准 Dataset {benchmark_id} 只有 {len(benchmark_points)} 个有效价格观测：至少需要 2 个"
        )
    benchmark_bar_set = {point["day"] for point in benchmark_points}

    if calendar_id is not None:
        if calendar_id not in views:
            raise AnalysisInputError(f"calendar_dataset_id={calendar_id} 不在本次快照的 Dataset 里")
        trading_days = sorted(_trading_days_from(views[calendar_id]))
        if not trading_days:
            raise AnalysisInputError(f"交易日历 Dataset {calendar_id} 没有可用日期：无法对齐事件日")
    else:
        trading_days = list(bar_days)
    index_of = {day: index for index, day in enumerate(trading_days)}

    parsed_times = []
    for evidence in evidence_rows:
        parsed = parse_event_time(evidence.get("published_at"), tz)
        if parsed is None:
            published = evidence.get("published_at")
            source_id = evidence.get("source_id")
            gap = gapvocab.time_unavailable(
                f"证据 {source_id} 没有可用的发布时间（published_at={published!r}）：无法对齐事件日，事件研究未执行"
            )
            facts = _blocked_facts(
                settings, temporal_mode, event_count, benchmark_id, "dataset", calendar_source,
                f"证据 {source_id} 没有可用的发布时间：事件日无法确定",
                [f"benchmark={benchmark_id}", f"calendar={calendar_source}"],
                ["事件时间缺失：事件窗位置不确定，不能做任何异常收益结论"],
            )
            methodology = [
                f"标的 Dataset {price_dataset_id}：时间列 {time_column}、价格列 {price_column}（{basis}）；"
                f"有效 bar {len(points)} 个（{start_day}..{end_day}）",
                f"基准 Dataset {benchmark_id}：时间列 {benchmark_time_column}、价格列 {benchmark_price_column}；"
                f"有效 bar {len(benchmark_points)} 个",
                f"证据 {source_id} 的 published_at 无法解析成事件时间：事件日无法对齐，事件研究未执行",
            ]
            return _result(
                "blocked",
                f"{start_day}..{end_day}（{len(trading_days)} 个交易日）：{event_count} 个证据里有 1 个没有可用的发布时间，"
                f"事件研究未执行；发布时间是事件对齐的前提。" + DISCLAIMER,
                {}, methodology, list(LIMITATIONS), [gap], [], facts,
            )
        parsed_times.append(parsed)

    target_returns = _return_table(points, index_of, trading_days, present_rows)
    benchmark_returns = _return_table(benchmark_points, index_of, trading_days, {point["row_index"] for point in benchmark_points})

    gaps = []
    if calendar_source == "price_axis":
        gaps.append(gapvocab.assumption_missing(
            "没有交易日历 Dataset（calendar_dataset_id）：交易日以标的与基准价格序列的日期代替，停牌与节假日无法区分"
        ))
    if dropped:
        gaps.append(gapvocab.time_unavailable(
            f"标的价格列 {price_column} 有 {len(dropped)} 行不是正数或时间无法解析（已跳过）：跨这些行的收益不计算，"
            f"需要它的窗口事件会被排除"
        ))
    if benchmark_dropped:
        gaps.append(gapvocab.time_unavailable(
            f"基准价格列 {benchmark_price_column} 有 {len(benchmark_dropped)} 行不是正数或时间无法解析（已跳过）："
            f"跨这些行的收益不计算"
        ))

    as_of_boundary = _as_of_day(temporal) if temporal_mode == "as_known_then" else None
    states, event_gaps = _evaluate_events(settings, evidence_rows, parsed_times, {
        "trading_days": trading_days,
        "index_of": index_of,
        "bar_days": bar_days,
        "target_bars": target_bar_set,
        "benchmark_bars": benchmark_bar_set,
        "target_returns": target_returns,
        "benchmark_returns": benchmark_returns,
        "calendar_source": calendar_source,
        "as_of_boundary": as_of_boundary,
    })
    gaps.extend(event_gaps)

    valid_states = [state for state in states if state["status"] == "included"]
    if not valid_states:
        facts = _blocked_facts(
            settings, temporal_mode, event_count, benchmark_id, "dataset", calendar_source,
            f"全部 {event_count} 个事件都被排除：没有可用于聚合的样本",
            [f"window=-{settings['before']}..+{settings['after']}", f"benchmark={benchmark_id}", f"calendar={calendar_source}"],
            ["没有有效样本：不能给出任何 CAR 统计量"],
        )
        methodology = [
            f"标的 Dataset {price_dataset_id}：时间列 {time_column}、价格列 {price_column}（{basis}）；"
            f"有效 bar {len(points)} 个（{start_day}..{end_day}）",
            f"基准 Dataset {benchmark_id}：时间列 {benchmark_time_column}、价格列 {benchmark_price_column}；"
            f"有效 bar {len(benchmark_points)} 个",
            f"{event_count} 个事件全部被排除：事件窗越界/估计窗不足/窗口日缺收益，未汇总",
        ]
        return _result(
            "blocked",
            f"{start_day}..{end_day}（{len(trading_days)} 个交易日）：{event_count} 个事件全部被排除，没有可汇总的样本。"
            + DISCLAIMER,
            {}, methodology, list(LIMITATIONS), gaps, [], facts,
        )

    metrics, ordered_valid = _aggregate(states, event_count)
    estimation_observations = _estimation_observations(settings, ordered_valid)
    audit = _audit(settings, states, ordered_valid, benchmark_id, calendar_source, temporal_mode)
    facts = _facts(
        settings, temporal_mode, event_count, ordered_valid, benchmark_id, "dataset",
        calendar_source, estimation_observations, audit,
    )
    detail = _detail(
        settings, temporal, {
            "price_dataset_id": price_dataset_id,
            "price_column": price_column,
            "basis": basis,
            "points": points,
            "benchmark_dataset_id": benchmark_id,
            "benchmark_price_column": benchmark_price_column,
            "benchmark_returns": benchmark_returns,
            "calendar_source": calendar_source,
            "trading_days": trading_days,
        },
        states, metrics, audit,
    )
    ref = context.write_output(OUTPUT_NAME, detail)
    outputs = [{"name": OUTPUT_NAME, "ref": ref}]

    excluded_events = event_count - len(ordered_valid)
    status = "partial" if excluded_events > 0 else "completed"
    limitations = list(LIMITATIONS)
    if calendar_source == "price_axis":
        limitations.append("没有交易日历 Dataset：交易日以价格序列日期代替，停牌与节假日无法区分")
    if any(state["alignment"]["session"] == "date_only" for state in states):
        limitations.append("有事件只有日期：按严格晚于该日期的交易日对齐，可能错过当日盘中反应")
    if excluded_events > 0:
        limitations.append(f"{excluded_events} 个事件被排除：聚合只按 {len(ordered_valid)} 个有效事件计算")
    if len(ordered_valid) == 1:
        limitations.append("只有 1 个有效事件：只有描述性意义，不能外推到其它事件")
    if basis != "adjusted":
        limitations.append("价格未声明为复权价：除权跳变会原样进入收益，公司行为未单独建模")

    # The host shows at most four methodology lines (runtime `boundedMethodology`); keep it to four.
    methodology = [
        f"标的 Dataset {price_dataset_id}：时间列 {time_column}、价格列 {price_column}（{basis}）；"
        f"数值时间轴按 {tz_name} 标注日历日；有效 bar {len(points)} 个（{start_day}..{end_day}）",
        f"基准 Dataset {benchmark_id}：时间列 {benchmark_time_column}、价格列 {benchmark_price_column}；"
        f"有效 bar {len(benchmark_points)} 个、对齐后有效日收益 {len(benchmark_returns)} 个",
        f"交易日历 {calendar_source}（{len(trading_days)} 天）；收益只在相邻交易日且有相邻 bar 时计算，"
        f"停牌/缺 bar/坏行处不拼接；模型 {METHOD_LABELS[settings['model']]}，事件窗 "
        f"-{settings['before']}..+{settings['after']}、CAR=ΣAR(0..+{settings['after']})、"
        f"pre_event_car=ΣAR(-{settings['before']}..-1)、估计窗 {settings['estimation_window']} 天"
        f"（最少 {settings['min_estimation_observations']} 个配对）",
        f"请求 {event_count} 个事件，有效 {len(ordered_valid)} 个、排除 {excluded_events} 个；"
        f"审计 {audit['status']}（未覆盖风险 {len(audit['uncovered_risks'])} 项）",
    ]
    clustering = facts["clustering"]
    cluster_note = (
        f"事件日 {clustering['event_days']} 个、同日最多 {clustering['max_events_per_day']} 个事件（CAR 可能重叠）；"
        if len(ordered_valid) >= 2 else ""
    )
    summary = (
        f"{start_day}..{end_day}（{len(trading_days)} 个交易日，标的 bar {len(points)} 根）："
        f"{METHOD_LABELS[settings['model']]}，事件窗 -{settings['before']}..+{settings['after']}；"
        f"请求 {event_count} 个事件，有效 {len(ordered_valid)}、排除 {excluded_events}；"
        f"平均 CAR {_pct(metrics['mean_car'])}、事件窗收益 {_pct(metrics['mean_window_return'])}、"
        f"基准 {_pct(metrics['mean_window_benchmark_return'])}；{cluster_note}审计 {audit['status']}"
        f"（未覆盖风险 {len(audit['uncovered_risks'])} 项）。"
        + (f"有 {len(gaps)} 项缺口，见 data_gaps。" if gaps else "")
        + DISCLAIMER
    )
    context.log(
        f"{MODULE_ID}: {status} model={settings['model']} events={event_count} valid={len(ordered_valid)} "
        f"excluded={excluded_events} days={len(trading_days)} audit={audit['status']} gaps={len(gaps)}"
    )
    return _result(status, summary, metrics, methodology, limitations, gaps, outputs, facts)
