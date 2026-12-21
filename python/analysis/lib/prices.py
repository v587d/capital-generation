"""Price series: column discovery, ordered points, bad-row handling and period-in-time gate.

A bad row is skipped and reported; the return that would have bridged the hole is **not** computed,
because counting a multi-day jump as one daily return would silently inflate volatility and Sharpe.
"""
from __future__ import annotations

from . import gaps
from .errors import AnalysisInputError
from .frames import columns_of, number
from .pit import require_bar_available
from .timeaxis import parse_time, temporal_of, time_column
PRICE_COLUMNS = ("close", "adj_close", "close_price", "price", "nav")
ADJUST_COLUMNS = ("adjust", "adjust_type", "adjustment", "price_adjust", "adjust_flag")
ADJUST_LABELS = {
    "qfq": "qfq", "前复权": "qfq", "forward": "qfq",
    "hfq": "hfq", "后复权": "hfq", "backward": "hfq",
    "none": "none", "不复权": "none", "raw": "none", "": "none",
}


def price_column(view, override):
    names = columns_of(view)
    if override is not None:
        if override not in names:
            raise AnalysisInputError(f"price_column={override} 不在 Dataset 的列里：可选 {sorted(names)}")
        return override
    for name in PRICE_COLUMNS:
        if name in names:
            return name
    raise AnalysisInputError(
        "找不到价格列：需要 close / adj_close / close_price / price / nav 之一（或用 price_column 指明）；"
        f"现有列：{sorted(names)}"
    )


def candidate(views, price_override, time_override):
    """Dataset ids that look like a price series (a time column plus a price column)."""
    candidates = []
    for dataset_id, view in sorted(views.items()):
        try:
            time_column(view, time_override)
            price_column(view, price_override)
        except AnalysisInputError:
            continue
        candidates.append((dataset_id, time_column(view, time_override)))
    return candidates


def adjustment_conflict(view):
    """Mixed adjustment regimes in one series make every return ambiguous; refuse instead of guessing."""
    names = columns_of(view)
    column = next((name for name in ADJUST_COLUMNS if name in names), None)
    if column is None:
        return None
    seen = set()
    for row in view.get("rows") or []:
        if not isinstance(row, dict):
            continue
        value = row.get(column)
        if value is None:
            continue
        label = ADJUST_LABELS.get(str(value).strip().lower(), str(value).strip().lower())
        seen.add(label)
    if len(seen) <= 1:
        return None
    return f"Dataset 的 {column} 列混用了 {sorted(seen)}：同一序列不能混用复权口径（{gaps.adjustment_unknown('请在取数时统一复权口径')}）"


def series(view, dataset_id, price_column_name, time_column_name, tz, *, request=None, temporal=None):
    """Ordered price points plus the raw values of the rows that were skipped.

    Under `as_known_then` a bar whose day is after `as_of` is a hard input error: the snapshot
    claims to be known-as-of that date, so using a later bar would leak the future into the result.
    """
    rows = view.get("rows") or []
    if not rows:
        raise AnalysisInputError(f"Dataset {dataset_id} 没有数据行：无法计算收益与风险")
    conflict = adjustment_conflict(view)
    if conflict is not None:
        raise AnalysisInputError(conflict, code="analysis_adjustment_unknown")
    resolved_temporal = temporal if temporal is not None else temporal_of(request or {})
    points, dropped, kind = [], [], None
    for index, row in enumerate(rows):
        if not isinstance(row, dict):
            raise AnalysisInputError(f"Dataset {dataset_id} 的数据行不是对象：无法计算")
        raw_time = row.get(time_column_name)
        row_kind = "ms" if isinstance(raw_time, (int, float)) and not isinstance(raw_time, bool) else "date"
        if kind is None:
            kind = row_kind
        elif row_kind != kind:
            raise AnalysisInputError(
                f"Dataset {dataset_id} 的 {time_column_name} 列混用了数值时间戳与日期字符串：无法排序，请取数时统一"
            )
        parsed = parse_time(raw_time, tz)
        price = number(row, price_column_name)
        if parsed is None or price is None or price <= 0:
            dropped.append(raw_time)
            continue
        key, day = parsed
        require_bar_available(day, resolved_temporal, dataset_id)
        points.append({"key": key, "day": day, "price": price, "row_index": index})
    points.sort(key=lambda item: item["key"])
    seen = set()
    for point in points:
        if point["day"] in seen:
            raise AnalysisInputError(
                f"Dataset {dataset_id} 在 {point['day']} 出现多行：无法判断用哪一行（请先去重；本模块仅支持日/周/月频，分钟级数据请先聚合或换适用模块）"
            )
        seen.add(point["day"])
    return points, dropped


def pair_returns(points, trading_days=None):
    """Adjacent-bar returns; a pair separated by a skipped row (or a missing calendar day) is a gap.

    Returns `(pairs, holes)`: `pairs` are `(previous_point, current_point, value)`, `holes` are gap
    strings for the returns that were deliberately not computed.
    """
    pairs, holes = [], []
    for previous, current in zip(points, points[1:]):
        if current["row_index"] != previous["row_index"] + 1:
            holes.append(gaps.time_unavailable(
                f"{previous['day']} 与 {current['day']} 之间有被跳过的行：这段收益未计入"
            ))
            continue
        if trading_days is not None:
            missing = sorted(
                day for day in trading_days
                if previous["day"] < day < current["day"]
            )
            if missing:
                shown = "、".join(missing[:5])
                more = f" 等 {len(missing)} 个交易日" if len(missing) > 5 else ""
                holes.append(gaps.time_unavailable(
                    f"{previous['day']} 与 {current['day']} 之间缺少交易日 {shown}{more}：这段收益未计入"
                ))
                continue
        pairs.append((previous, current, current["price"] / previous["price"] - 1.0))
    return pairs, holes
