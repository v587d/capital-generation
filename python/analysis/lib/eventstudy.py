"""Event-study primitives: event timestamp parsing, session alignment and the market model.

An event study asks what a price did around a dated event. Two things decide whether the answer
means anything, and both live here so the modules cannot disagree about them:

- **When the event became knowable.** An announcement stamped `18:30` on a Friday is not tradeable
  until the next session, while `08:30` the same morning is tradeable that day. `align_event` maps
  the timestamp to the day whose return can legitimately react to it, and says when it had to roll.
- **What "expected" means.** `market_adjusted` takes the benchmark's same-day return as expected;
  `market_model` fits OLS `r = alpha + beta * rm` on an estimation window that must not overlap the
  event window. `market_model` returns raw coefficients; rounding stays at the JSON boundary.

Pure standard library on purpose: the arithmetic must be auditable line by line.
"""
from __future__ import annotations

import re
from bisect import bisect_left, bisect_right
from datetime import datetime, timedelta, timezone

MARKET_MODELS = ("market_adjusted", "market_model")
METHOD_VERSIONS = {
    "market_adjusted": "event-study/market-adjust-v1",
    "market_model": "event-study/market-model-v1",
}

DATE_ONLY = re.compile(r"^(\d{4})-(\d{2})-(\d{2})$")
SLASH_DATE_ONLY = re.compile(r"^(\d{4})/(\d{2})/(\d{2})$")
DATE_TIME = re.compile(
    r"^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(Z|[+-]\d{2}:\d{2})?$"
)
SECOND = 1000.0


def _stamp_from(fields, tz, offset):
    """Build an aware datetime; the offset form wins, naive input is read in the caller's zone."""
    year, month, day, hour, minute, second = fields
    if offset == "Z":
        zone = timezone.utc
    elif offset is not None:
        hours, minutes = int(offset[1:3]), int(offset[4:6])
        if hours > 23 or minutes > 59:
            return None
        sign = -1 if offset[0] == "-" else 1
        zone = timezone(sign * timedelta(hours=hours, minutes=minutes))
    else:
        zone = tz
    try:
        return datetime(year, month, day, hour, minute, second, tzinfo=zone).astimezone(tz)
    except ValueError:
        return None


def parse_event_time(value, tz):
    """Return `{"day", "has_time", "minute"}` for a usable event timestamp, else `None`.

    Accepted shapes: `YYYY-MM-DD`, `YYYY/MM/DD`, `YYYY-MM-DDTHH:MM[:SS]` with an optional `Z` or
    `±HH:MM` suffix, and epoch milliseconds. A timestamp with an offset is converted into `tz`
    before the local day and minute are read; a naive timestamp is read in `tz`. A date-only value
    keeps `has_time=False` and `minute=None` so the caller can align conservatively.
    """
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, (int, float)):
        number = float(value)
        if number != number or number in (float("inf"), float("-inf")):
            return None
        try:
            stamp = datetime.fromtimestamp(number / SECOND, tz=tz)
        except (OverflowError, OSError, ValueError):
            return None
        return {"day": stamp.strftime("%Y-%m-%d"), "has_time": True, "minute": stamp.hour * 60 + stamp.minute}
    if not isinstance(value, str):
        return None
    text = value.strip()
    match = DATE_ONLY.match(text) or SLASH_DATE_ONLY.match(text)
    if match is not None:
        year, month, day = (int(part) for part in match.groups())
        try:
            datetime(year, month, day)
        except ValueError:
            return None
        return {"day": f"{year:04d}-{month:02d}-{day:02d}", "has_time": False, "minute": None}
    match = DATE_TIME.match(text)
    if match is None:
        return None
    year, month, day, hour, minute = (int(part) for part in match.groups()[:5])
    second = int(match.group(6) or 0)
    stamp = _stamp_from((year, month, day, hour, minute, second), tz, match.group(7))
    if stamp is None:
        return None
    return {"day": stamp.strftime("%Y-%m-%d"), "has_time": True, "minute": stamp.hour * 60 + stamp.minute}


def session_of(minute, open_minute, close_minute):
    """Which part of the trading day a minute-of-day falls in (`pre_open` / `intraday` / `after_close`)."""
    if minute < open_minute:
        return "pre_open"
    if minute < close_minute:
        return "intraday"
    return "after_close"


def _first_after(days, day):
    index = bisect_right(days, day)
    return days[index] if index < len(days) else None


def align_event(event, trading_days, bar_days, open_minute=570, close_minute=900):
    """Map an event timestamp to the session expected to react to it.

    Returns `{"session", "scheduled_day", "bar_day", "rolled"}`. Conservative by construction:

    - a date-only event is placed on the first trading day **strictly after** its date, because a
      day label alone cannot prove the event was knowable before that session's close;
    - an event on a non-trading day rolls to the next trading day;
    - `pre_open` / `intraday` events land on their own trading day, `after_close` rolls forward;
    - `bar_day` additionally skips dates with no bar (suspension), and `rolled` records that skip.
    """
    days = sorted(set(trading_days))
    bars = sorted(set(bar_days))
    day = event["day"]
    if not event["has_time"]:
        session = "date_only"
        earliest = _first_after(days, day)
    elif day not in set(days):
        session = "non_trading"
        earliest = _first_after(days, day)
    else:
        session = session_of(event["minute"], open_minute, close_minute)
        earliest = _first_after(days, day) if session == "after_close" else day
    scheduled = None
    if earliest is not None:
        index = bisect_left(days, earliest)
        scheduled = days[index] if index < len(days) else None
    bar_day = None
    if scheduled is not None:
        index = bisect_left(bars, scheduled)
        bar_day = bars[index] if index < len(bars) else None
    return {
        "session": session,
        "scheduled_day": scheduled,
        "bar_day": bar_day,
        "rolled": bool(scheduled is not None and bar_day is not None and bar_day != scheduled),
    }


def market_model(returns, market_returns):
    """OLS `r = alpha + beta * rm`; `None` when there are fewer than two pairs or no market variance."""
    if len(returns) != len(market_returns) or len(returns) < 2:
        return None
    count = len(returns)
    mean_market = sum(market_returns) / count
    mean_return = sum(returns) / count
    covariance = 0.0
    variance = 0.0
    for value, market in zip(returns, market_returns):
        deviation = market - mean_market
        covariance += deviation * (value - mean_return)
        variance += deviation * deviation
    if variance == 0:
        return None
    beta = covariance / variance
    return {"alpha": mean_return - beta * mean_market, "beta": beta, "observations": count}
