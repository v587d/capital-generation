"""Time axis: IANA zones, epoch-ms/date-string parsing, day labels and trading-day sets.

Daily bars are labelled by their close day in the caller's zone (the dataset timezone is not
authoritative). `2024-01-01T16:00Z` under `Asia/Shanghai` is `2024-01-02` — the Shanghai-midnight
case that decides whether a bar is knowable before or after an `as_of` date.
"""
from __future__ import annotations

import re
from datetime import datetime, timezone

from .errors import AnalysisInputError
from .frames import columns_of

ISO_DAY = re.compile(r"^(\d{4}-\d{2}-\d{2})")
TIME_COLUMNS = ("trade_date_ms", "date_ms", "period_end_ms", "datetime", "date", "trade_date", "time")
# Disclosure columns come before period columns: "when was this knowable" beats "what period".
DISCLOSURE_COLUMNS = (
    "report_date_ms", "report_date", "announce_date_ms", "announce_date",
    "disclosure_date", "notice_date", "publish_date", "pub_date",
)
PERIOD_COLUMNS = ("period_end_ms", "period_end", "period", "report_period", "fiscal_year")


def timezone_of(name):
    """IANA zone when the caller names one; UTC otherwise (the dataset tz is not authoritative)."""
    if name is None:
        return timezone.utc
    try:
        from zoneinfo import ZoneInfo

        return ZoneInfo(name)
    except Exception as error:  # noqa: BLE001 - any load failure is a caller error
        raise AnalysisInputError(f"timezone={name!r} 无法加载（需要 IANA 时区名，如 Asia/Shanghai）") from error


def parse_time(value, tz):
    """Return `(sort_key, day_label)`; `None` when the value is not a usable time."""
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        number = float(value)
        if number != number or number in (float("inf"), float("-inf")):
            return None
        try:
            stamp = datetime.fromtimestamp(number / 1000.0, tz=tz)
        except (OverflowError, OSError, ValueError):
            return None
        return number, stamp.strftime("%Y-%m-%d")
    if isinstance(value, str):
        match = ISO_DAY.match(value.strip())
        if match is None:
            return None
        day = match.group(1)
        try:
            stamp = datetime.strptime(day, "%Y-%m-%d").replace(tzinfo=timezone.utc)
        except ValueError:
            return None
        return stamp.timestamp() * 1000.0, day
    return None


def iso_date(ms):
    return datetime.fromtimestamp(float(ms) / 1000, tz=timezone.utc).strftime("%Y-%m-%d")


def day_of(value):
    """ISO day of a date/timestamp cell, or `None` (disclosure dates may be ms or `YYYY-MM-DD`)."""
    parsed = parse_time(value, timezone.utc)
    return None if parsed is None else parsed[1]


def time_column(view, override):
    names = columns_of(view)
    if override is not None:
        if override not in names:
            raise AnalysisInputError(f"time_column={override} 不在 Dataset 的列里：可选 {sorted(names)}")
        return override
    axis = (view.get("time_axis") or {}).get("column")
    if isinstance(axis, str) and axis in names:
        return axis
    for name in TIME_COLUMNS:
        if name in names:
            return name
    raise AnalysisInputError(
        "找不到时间列：需要 time_coverage 列，或 trade_date_ms / date_ms / period_end_ms / datetime / date / trade_date 之一"
    )


def disclosure_column(columns):
    for name in DISCLOSURE_COLUMNS:
        if name in columns:
            return name
    return None


def period_column(columns):
    for name in PERIOD_COLUMNS:
        if name in columns:
            return name
    return None


def trading_days_from(view, column=None):
    """ISO days of a trading-calendar view: one row per day (or one row per day with a flag)."""
    names = columns_of(view)
    selected = column
    if selected is None:
        for candidate in ("trade_date_ms", "date", "trade_date", "datetime", "time"):
            if candidate in names:
                selected = candidate
                break
    if selected is None:
        raise AnalysisInputError("交易日历 Dataset 找不到日期列：需要 trade_date_ms / date / trade_date 之一")
    days = set()
    for row in view.get("rows") or []:
        if not isinstance(row, dict):
            continue
        parsed = parse_time(row.get(selected), timezone.utc)
        if parsed is not None:
            days.add(parsed[1])
    return days


def temporal_of(request):
    """The snapshot's temporal contract as the module sees it (v1 requests default to `ex_post`)."""
    temporal = request.get("temporal")
    if not isinstance(temporal, dict):
        return {"mode": "ex_post", "as_of": request.get("as_of"), "data_cutoff": None}
    return {
        "mode": temporal.get("mode") or "ex_post",
        "as_of": temporal.get("as_of") or request.get("as_of"),
        "data_cutoff": temporal.get("data_cutoff"),
    }


def as_of_day(temporal):
    raw = temporal.get("as_of") if isinstance(temporal, dict) else None
    if not isinstance(raw, str):
        return None
    match = ISO_DAY.match(raw.strip())
    return match.group(1) if match else None
