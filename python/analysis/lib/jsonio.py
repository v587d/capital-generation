"""Numbers as they cross the JSON boundary: one rounding rule, one formatter set, no NaN escapes."""
from .errors import AnalysisInputError

ROUND_DIGITS = 6


def round_metric(value, digits=ROUND_DIGITS):
    """Six decimals by default; `-0.0` becomes `0.0` so the artifact never shows a signed zero."""
    rounded = round(float(value), digits)
    return 0.0 if rounded == 0 else rounded


def round_or_none(value, digits=ROUND_DIGITS):
    """Variant for modules that expose optional indicators: `None`/non-finite becomes `None`."""
    if value is None:
        return None
    number = float(value)
    if number != number or number in (float("inf"), float("-inf")):
        return None
    rounded = round(number, digits)
    return 0.0 if rounded == 0 else rounded


def pct(value):
    return f"{value * 100:.2f}%"


def ratio(value):
    return f"{value:.4f}"


def fmt6(value):
    """Six decimals with trailing zeros trimmed: the same shape the metrics are rounded to."""
    text = f"{round_metric(value):.6f}".rstrip("0").rstrip(".")
    return text if text not in ("", "-0") else "0"


def fmt6_fixed(value):
    """Six decimals without trimming: some methodology/adjustment texts must keep the scale."""
    return f"{value:.6f}"


def plain(value):
    """Integral floats as ints: the audit file then shows 100000000000, not 100000000000.0."""
    return int(value) if isinstance(value, float) and value.is_integer() else value


def require_number(value, label):
    """A caller parameter that must be a finite number; anything else is an input error."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise AnalysisInputError(f"{label} 必须是数字，实际是 {value!r}")
    number = float(value)
    if number != number or number in (float("inf"), float("-inf")):
        raise AnalysisInputError(f"{label} 必须是有限数字，实际是 {value!r}")
    return number


def sample_values(values):
    """First few raw values in a gap message; enough to locate the bad rows, not a data dump."""
    shown = "、".join(str(value) for value in values[:5])
    return shown if len(values) <= 5 else f"{shown} 等 {len(values)} 行"
