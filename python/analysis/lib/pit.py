"""Point-in-time helpers: what was knowable at `as_of`, and the two ways data can violate it.

Metatada-level checks (`available_at <= as_of`) run in the host when the snapshot is created. These
are the row-level primitives a module uses on the rows it actually reads.
"""
from __future__ import annotations

from . import gaps
from .errors import AnalysisInputError
from .timeaxis import as_of_day, day_of, disclosure_column, period_column, temporal_of

__all__ = [
    "as_of_day", "day_of", "disclosure_column", "period_column", "temporal_of",
    "require_bar_available", "filter_known_rows", "disclosure_day",
]


def require_bar_available(day, temporal, dataset_id):
    """A bar later than `as_of` must not be used under `as_known_then`; `ex_post` allows it."""
    if temporal.get("mode") != "as_known_then":
        return
    boundary = as_of_day(temporal)
    if boundary is None:
        raise AnalysisInputError(
            f"as_known_then 快照缺少可解析的 as_of：无法判断 Dataset {dataset_id} 的 bar 是否可知",
            code="analysis_point_in_time_conflict",
        )
    if day > boundary:
        raise AnalysisInputError(
            f"Dataset {dataset_id} 的 {day} 晚于 as_of {boundary}：as_known_then 不能使用未来 bar",
            code="analysis_point_in_time_conflict",
        )


def disclosure_day(row, column):
    return day_of((row or {}).get(column))


def filter_known_rows(view, temporal, dataset_id):
    """Keep only rows disclosed by `as_of`; a statement table without disclosure time is refused.

    Filtering is the statement analogue of "don't use the future": a report whose disclosure date is
    after `as_of` was simply not knowable then, so it drops out with a `period_conflict` gap.
    """
    rows = view.get("rows") or []
    if temporal.get("mode") != "as_known_then":
        return rows, []
    columns = set()
    for item in view.get("columns") or []:
        if isinstance(item, dict) and isinstance(item.get("name"), str):
            columns.add(item["name"])
    for row in rows[:1]:
        if isinstance(row, dict):
            columns |= set(row)
    column = disclosure_column(columns)
    if column is None:
        period = period_column(columns)
        detail = f"（只有报告期列 {period}，不能回填披露日）" if period is not None else ""
        raise AnalysisInputError(
            f"Dataset {dataset_id} 没有披露日列，as_known_then 下无法判断 {len(rows)} 行何时可知{detail}",
            code="analysis_event_time_missing",
        )
    boundary = as_of_day(temporal)
    if boundary is None:
        raise AnalysisInputError(
            f"as_known_then 快照缺少可解析的 as_of：无法过滤 Dataset {dataset_id} 的报告期",
            code="analysis_point_in_time_conflict",
        )
    kept, dropped = [], []
    for row in rows:
        day = disclosure_day(row, column)
        if day is None:
            dropped.append("（披露日无法解析）")
        elif day > boundary:
            dropped.append(day)
        else:
            kept.append(row)
    if not dropped:
        return kept, []
    shown = "、".join(str(item) for item in dropped[:5])
    more = f" 等 {len(dropped)} 行" if len(dropped) > 5 else ""
    return kept, [gaps.period_conflict(
        f"Dataset {dataset_id} 有 {len(dropped)} 行在 as_of {boundary} 之后才披露（{shown}{more}）：已按 PIT 排除"
    )]
