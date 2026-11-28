"""Return/risk metrics, one implementation. Modules import these instead of copying the formulas.

Every function is a pure function over floats; rounding stays in `jsonio.round_metric`.
"""
from __future__ import annotations

import math

from .jsonio import round_metric


def returns_from_closes(closes):
    """Simple close-to-close returns; the caller guarantees the closes are adjacent bars."""
    return [closes[index] / closes[index - 1] - 1.0 for index in range(1, len(closes))]


def variance(values):
    mean = sum(values) / len(values)
    return sum((value - mean) ** 2 for value in values) / (len(values) - 1), mean


def quantile(values, q):
    if not values:
        return None
    position = (len(values) - 1) * q
    lower = int(math.floor(position))
    upper = int(math.ceil(position))
    if lower == upper:
        return values[lower]
    weight = position - lower
    return values[lower] * (1.0 - weight) + values[upper] * weight


def max_drawdown(values):
    """Deepest close/equity drawdown from a running peak, as a negative ratio (0.0 if none)."""
    peak, worst = values[0], 0.0
    for value in values:
        peak = max(peak, value)
        worst = min(worst, value / peak - 1.0)
    return worst


def total_return(values):
    return values[-1] / values[0] - 1.0


def drawdown_duration(values):
    """Longest run of bars below a previous peak (0 when the series only rises)."""
    peak, start, longest = values[0], 0, 0
    for index, value in enumerate(values):
        if value >= peak:
            peak, start = value, index
            continue
        longest = max(longest, index - start)
    return longest


def tracking_error(active_returns, periods_per_year):
    if len(active_returns) < 2:
        return None
    spread, _mean = variance(active_returns)
    return math.sqrt(spread) * math.sqrt(periods_per_year)


def information_ratio(annualized_excess, tracking_error_value):
    return annualized_excess / tracking_error_value if tracking_error_value and tracking_error_value > 0 else None


def profit_factor(net_returns):
    gains = sum(value for value in net_returns if value > 0)
    losses = -sum(value for value in net_returns if value < 0)
    return gains / losses if losses > 0 else None


def payoff_ratio(net_returns):
    wins = [value for value in net_returns if value > 0]
    losses = [value for value in net_returns if value < 0]
    if not wins or not losses:
        return None
    return (sum(wins) / len(wins)) / abs(sum(losses) / len(losses))


def annualized_return(returns_count, total, periods_per_year):
    return (1.0 + total) ** (periods_per_year / returns_count) - 1.0


def annualized_volatility(returns, periods_per_year):
    variance_, _mean = variance(returns)
    return math.sqrt(variance_) * math.sqrt(periods_per_year)


def sharpe(annualized, risk_free_rate, volatility):
    return (annualized - risk_free_rate) / volatility if volatility > 0 else None


def sortino(returns, annualized, risk_free_rate, periods_per_year):
    downside = math.sqrt(sum(min(value, 0.0) ** 2 for value in returns) / len(returns)) * math.sqrt(periods_per_year)
    return (annualized - risk_free_rate) / downside if downside > 0 else None


def calmar(annualized, drawdown):
    return annualized / abs(drawdown) if drawdown < 0 else None


def var_cvar(returns, confidence):
    """Historical one-period loss: positive numbers are losses (VaR/CVaR conventions)."""
    ordered = sorted(returns)
    cut = quantile(ordered, 1.0 - confidence)
    value_at_risk = 0.0 if cut is None or cut >= 0 else -cut
    tail = [value for value in returns if cut is not None and value <= cut]
    cvar = -sum(tail) / len(tail) if tail and cut is not None and cut < 0 else 0.0
    return value_at_risk, cvar


def risk_metrics(returns, total, drawdown, periods_per_year, risk_free_rate, confidence):
    """The interval risk block shared by the series modules (rounded like every other metric).

    `returns` are adjacent-bar returns only: a hole in the series must never be counted as one bar,
    so the caller drops the pair instead of bridging it, and `total`/`drawdown` come from the price
    levels the caller kept.
    """
    count = len(returns)
    annualized = annualized_return(count, total, periods_per_year)
    volatility = annualized_volatility(returns, periods_per_year)
    _variance, mean_return = variance(returns)
    value_at_risk, cvar = var_cvar(returns, confidence)
    metrics = {
        "returns_count": count,
        "total_return": round_metric(total),
        "annualized_return": round_metric(annualized),
        "annualized_volatility": round_metric(volatility),
        "max_drawdown": round_metric(drawdown),
        "mean_daily_return": round_metric(mean_return),
        "best_day": round_metric(max(returns)),
        "worst_day": round_metric(min(returns)),
        "positive_day_ratio": round_metric(sum(1 for value in returns if value > 0) / count),
        "var": round_metric(value_at_risk),
        "cvar": round_metric(cvar),
    }
    for name, value in (
        ("sharpe_ratio", sharpe(annualized, risk_free_rate, volatility)),
        ("sortino_ratio", sortino(returns, annualized, risk_free_rate, periods_per_year)),
        ("calmar_ratio", calmar(annualized, drawdown)),
    ):
        if value is not None:
            metrics[name] = round_metric(value)
    return metrics
