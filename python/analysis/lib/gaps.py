"""Data-gap vocabulary: every gap starts with one of these prefixes.

The host rejects an unregistered prefix, because a free-text gap cannot be counted, aggregated or
turned into a rule. Prefixes are protocol, not prose.
"""
from __future__ import annotations

PREFIXES = (
    "source_unavailable",
    "field_missing",
    "period_conflict",
    "time_unavailable",
    "adjustment_unknown",
    "calendar_mismatch",
    "sample_insufficient",
    "assumption_missing",
)


def _gap(prefix, text):
    return f"{prefix}: {text}"


def source_unavailable(text):
    return _gap("source_unavailable", text)


def field_missing(text):
    return _gap("field_missing", text)


def period_conflict(text):
    return _gap("period_conflict", text)


def time_unavailable(text):
    return _gap("time_unavailable", text)


def adjustment_unknown(text):
    return _gap("adjustment_unknown", text)


def calendar_mismatch(text):
    return _gap("calendar_mismatch", text)


def sample_insufficient(text):
    return _gap("sample_insufficient", text)


def assumption_missing(text):
    return _gap("assumption_missing", text)

