"""Returns and risk for one price series (the "series" input shape of the module protocol).

Input is one Dataset with a time column and a positive price column, plus an optional benchmark
series. Every output is a stated formula over those rows — the module does not forecast, score,
rate or recommend, and it never fills a missing observation with zero. A bad price row is skipped
and reported as a gap; a duplicate or mixed-format time axis is an input error, because silently
picking one row would make every downstream number look sourced when it is not.

Pure standard library on purpose: no numpy/pandas, so the arithmetic is auditable line by line and
the module runs on the minimal analysis runtime.

Protocol: `docs/dev/senior-analysis.md` §1.9. Conclusions and claims belong to the senior analyst;
this module only produces reproducible risk figures plus the inputs behind each one.
"""
from __future__ import annotations

import math

from lib import gaps as gapvocab
from lib.errors import AnalysisInputError
from lib.frames import text as _text
from lib.jsonio import pct as _pct, ratio as _ratio, round_metric as _round, sample_values as _sample
from lib.metrics import max_drawdown, risk_metrics, variance as _variance
from lib.prices import candidate as _candidate, pair_returns as _pair_returns, price_column as _price_column, series as prices_series
from lib.timeaxis import temporal_of as _temporal_of, time_column as _time_column, timezone_of as _timezone, trading_days_from as _trading_days_from
from lib import frames as _frames

MODULE_ID = "returns_risk"
MODULE_VERSION = "1.0.0"
OUTPUT_NAME = "risk_metrics"

PERIODS_PER_YEAR_DEFAULT = 252
CONFIDENCE_DEFAULT = 0.95
MIN_RETURNS_FOR_STABLE = 30

ASSUMPTIONS = [
    "价格口径沿用 Dataset 的取数参数（qfq / hfq / none）；同一序列混用复权口径会被拒绝，不做自动换算",
    "年化用参数 periods_per_year（默认 252）与样本内几何收益；日历天数不参与年化",
    "波动率是日收益样本标准差（ddof=1）× sqrt(periods_per_year)",
    "夏普 / 索提诺 =（年化收益 − risk_free_rate）/ 对应年化风险；risk_free_rate 为年化小数，省略时按 0 披露",
    "VaR / CVaR 为历史法单期损失（正数 = 亏损幅度），置信度取参数",
    "被跳过的行与缺失交易日不拼接收益：跨缺口的区间收益不计入日收益序列，单独记为 time_unavailable",
    "beta / 相关按重叠交易日的日收益计算；基准与标的不同复权口径时 beta 有偏",
]

LIMITATIONS = [
    "历史风险不预测未来：样本期之外的波动、回撤与尾部损失可能显著更大",
    "样本越短年化指标越不稳定；少于 30 个收益观测时只能当作方向性参考",
    "不处理分红再投资、交易成本、停牌期间的机会成本与流动性折价",
    "数值时间轴按参数 timezone 标注日历日（省略按 UTC）；跨市场比较前先对齐时区",
    "不构成投资建议，也不产生评级、目标价或收益承诺",
]

























def _risk(points, pairs, periods_per_year, risk_free_rate, confidence):
    closes = [point["price"] for point in points]
    returns = [value for _previous, _current, value in pairs]
    metrics = risk_metrics(
        returns,
        closes[-1] / closes[0] - 1.0,
        max_drawdown(closes),
        periods_per_year,
        risk_free_rate,
        confidence,
    )
    metrics["observations"] = len(points)
    metrics.update({
        "confidence": confidence,
        "risk_free_rate": risk_free_rate,
        "annualization": periods_per_year,
    })
    return metrics, returns


def _benchmark(points, bench_day_prices):
    common = [point for point in points if point["day"] in bench_day_prices]
    overlap = len(common) - 1
    if overlap < 2:
        return None, f"基准与价格序列重叠少于 2 个日收益（实际 {max(overlap, 0)}）：beta / 相关未计算"
    asset_returns, bench_returns = [], []
    for previous, current in zip(common, common[1:]):
        asset_returns.append(current["price"] / previous["price"] - 1.0)
        bench_returns.append(bench_day_prices[current["day"]] / bench_day_prices[previous["day"]] - 1.0)
    bench_variance, bench_mean = _variance(bench_returns)
    asset_variance, asset_mean = _variance(asset_returns)
    if bench_variance <= 0 or asset_variance <= 0:
        return None, "基准或标的在重叠窗口内零波动：beta / 相关无经济含义，未计算"
    covariance = sum(
        (asset - asset_mean) * (bench - bench_mean)
        for asset, bench in zip(asset_returns, bench_returns)
    ) / (len(asset_returns) - 1)
    beta = covariance / bench_variance
    correlation = covariance / math.sqrt(asset_variance * bench_variance)
    benchmark_return = bench_day_prices[common[-1]["day"]] / bench_day_prices[common[0]["day"]] - 1.0
    return {
        "beta": _round(beta),
        "correlation": _round(correlation),
        "benchmark_overlap": overlap,
        "benchmark_total_return": _round(benchmark_return),
    }, None






def _summary(metrics, start, end, gaps):
    parts = [
        f"{start}..{end}，{metrics['observations']} 个观测 / {metrics['returns_count']} 个收益",
        f"区间收益 {_pct(metrics['total_return'])}",
        f"年化收益 {_pct(metrics['annualized_return'])}",
        f"年化波动 {_pct(metrics['annualized_volatility'])}",
        f"最大回撤 {_pct(metrics['max_drawdown'])}",
    ]
    if "sharpe_ratio" in metrics:
        parts.append(f"夏普 {_ratio(metrics['sharpe_ratio'])}（rf={_pct(metrics['risk_free_rate'])}）")
    if "sortino_ratio" in metrics:
        parts.append(f"索提诺 {_ratio(metrics['sortino_ratio'])}")
    if "calmar_ratio" in metrics:
        parts.append(f"Calmar {_ratio(metrics['calmar_ratio'])}")
    parts.append(f"VaR{int(round(metrics['confidence'] * 100))} {_pct(metrics['var'])}")
    parts.append(f"CVaR {_pct(metrics['cvar'])}")
    if "beta" in metrics:
        parts.append(
            f"基准 beta {_ratio(metrics['beta'])}、相关 {_ratio(metrics['correlation'])}"
            f"（重叠 {metrics['benchmark_overlap']} 个日收益）"
        )
    head = "；".join(parts) + "。"
    if gaps:
        head += "（有缺口未计算，见 data_gaps）"
    return head


def _result(status, summary, metrics, methodology, limitations, gaps, outputs):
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
    }




def _read_views(request, context):
    return _frames.read_views(
        request, context,
        module_id=MODULE_ID,
        empty_message="快照里没有任何 Dataset：先取价格序列再建快照",
    )


def _series(view, dataset_id, price_column_name, time_column_name, tz, request):
    return prices_series(view, dataset_id, price_column_name, time_column_name, tz, request=request)


def analyze(request: dict, context) -> dict:
    params = request.get("params") or {}
    views = _read_views(request, context)
    price_override = _text(params.get("price_column"))
    time_override = _text(params.get("time_column"))

    price_dataset_id = _text(params.get("price_dataset_id"))
    if price_dataset_id is not None:
        if price_dataset_id not in views:
            raise AnalysisInputError(f"price_dataset_id={price_dataset_id} 不在本次快照的 Dataset 里")
        price_view = views[price_dataset_id]
    else:
        candidates = _candidate(views, price_override, time_override)
        if len(candidates) > 1:
            raise AnalysisInputError(
                f"有 {len(candidates)} 份 Dataset 都像价格序列（{'、'.join(item[0] for item in candidates)}）："
                "用 price_dataset_id 指明用哪一份（基准用 benchmark_dataset_id）"
            )
        if not candidates:
            detail = f"（time_column={time_override} 不在任何 Dataset 里）" if time_override else ""
            raise AnalysisInputError(
                f"没有可识别的价格序列 Dataset{detail}：需要时间列 + close/adj_close/close_price/price/nav 之一"
            )
        price_dataset_id = candidates[0][0]
        price_view = views[price_dataset_id]

    time_column = _time_column(price_view, time_override)
    price_column = _price_column(price_view, price_override)
    tz = _timezone(_text(params.get("timezone")))
    temporal = _temporal_of(request)
    points, dropped = _series(price_view, price_dataset_id, price_column, time_column, tz, request)
    calendar_dataset_id = _text(params.get("calendar_dataset_id"))
    if calendar_dataset_id is not None:
        if calendar_dataset_id not in views:
            raise AnalysisInputError(f"calendar_dataset_id={calendar_dataset_id} 不在本次快照的 Dataset 里")
        trading_days = _trading_days_from(views[calendar_dataset_id])
    else:
        trading_days = None
    pairs, holes = _pair_returns(points, trading_days)

    periods_per_year = params.get("periods_per_year", PERIODS_PER_YEAR_DEFAULT)
    if isinstance(periods_per_year, bool) or not isinstance(periods_per_year, int) or not 1 <= periods_per_year <= 366:
        raise AnalysisInputError(f"periods_per_year={periods_per_year!r} 不在 1..366")
    risk_free_rate = params.get("risk_free_rate", 0.0)
    if isinstance(risk_free_rate, bool) or not isinstance(risk_free_rate, (int, float)) or not -1 <= float(risk_free_rate) <= 1:
        raise AnalysisInputError(f"risk_free_rate={risk_free_rate!r} 不在 -1..1")
    risk_free_rate = float(risk_free_rate)
    confidence = params.get("confidence", CONFIDENCE_DEFAULT)
    if isinstance(confidence, bool) or not isinstance(confidence, (int, float)) or not 0.5 <= float(confidence) <= 0.999:
        raise AnalysisInputError(f"confidence={confidence!r} 不在 0.5..0.999")
    confidence = float(confidence)

    methodology = [
        f"价格 Dataset {price_dataset_id}：时间列 {time_column}、价格列 {price_column}",
        f"按时间升序取 {len(points)} 个正价格观测；跳过 {len(dropped)} 行（时间无法解析或价格非正）",
    ]
    limitations = list(LIMITATIONS)
    gaps = []

    if len(points) < 3 or len(pairs) < 2:
        gaps.append(gapvocab.sample_insufficient(
            f"有效观测不足：{len(points)} 个观测只有 {len(pairs)} 个相邻收益（至少需要 2 个）"
            + ("；缺口未拼接，见 time_unavailable" if holes else "")
        ))
        if dropped:
            gaps.append(gapvocab.field_missing(f"跳过 {len(dropped)} 行（时间无法解析或价格非正）：{_sample(dropped)}"))
        return _result(
            "blocked",
            "价格序列有效观测或相邻收益不足：无法计算收益与风险（缺口不拼接）。",
            {},
            methodology + ["未计算任何指标：有效价格点不足"],
            limitations,
            gaps,
            [],
        )

    if dropped:
        gaps.append(gapvocab.field_missing(
            f"价格列 {price_column} 有 {len(dropped)} 行不是正数或时间无法解析（已跳过）：{_sample(dropped)}"
        ))
    gaps.extend(holes)
    if holes:
        limitations.append(f"系列有 {len(holes)} 处缺口：跨缺口的收益未计入，年化按实际收益个数计算")

    metrics, returns = _risk(points, pairs, periods_per_year, risk_free_rate, confidence)
    if metrics["returns_count"] < MIN_RETURNS_FOR_STABLE:
        limitations.append(f"只有 {metrics['returns_count']} 个收益观测：年化指标不稳定，只能作方向性参考")
    limitations.append(f"年化因子取 {periods_per_year}；换因子会改变年化收益、波动与夏普")

    benchmark_payload = None
    benchmark_dataset_id = _text(params.get("benchmark_dataset_id"))
    if benchmark_dataset_id is not None:
        if benchmark_dataset_id not in views:
            raise AnalysisInputError(f"benchmark_dataset_id={benchmark_dataset_id} 不在本次快照的 Dataset 里")
        bench_view = views[benchmark_dataset_id]
        bench_time = _time_column(bench_view, None)
        bench_price = _price_column(bench_view, None)
        bench_points, bench_dropped = _series(bench_view, benchmark_dataset_id, bench_price, bench_time, tz, request)
        bench_day_prices = {point["day"]: point["price"] for point in bench_points}
        benchmark, benchmark_gap = _benchmark(points, bench_day_prices)
        if benchmark_gap is not None:
            gaps.append(gapvocab.sample_insufficient(benchmark_gap))
        else:
            metrics.update(benchmark)
            benchmark_payload = {
                "dataset_id": benchmark_dataset_id,
                "time_column": bench_time,
                "price_column": bench_price,
                "observations": len(bench_points),
                "skipped_rows": len(bench_dropped),
                **{key: benchmark[key] for key in ("beta", "correlation", "benchmark_overlap", "benchmark_total_return")},
            }
            methodology.append(
                f"基准 {benchmark_dataset_id}：重叠 {benchmark['benchmark_overlap']} 个日收益，"
                f"beta={_ratio(benchmark['beta'])}、corr={_ratio(benchmark['correlation'])}"
            )
    else:
        limitations.append("未提供基准 Dataset：beta 与相关未计算")

    status = "partial" if gaps else "completed"
    methodology.append(
        f"计算 {len([key for key in metrics if isinstance(metrics[key], (int, float))])} 项数值指标；{len(gaps)} 项缺口"
    )
    if temporal.get("mode") == "as_known_then":
        methodology.append(f"temporal_mode=as_known_then（as_of {temporal.get('as_of')}）：bar 与披露时间不晚于 as_of")
    if trading_days is not None:
        methodology.append(f"用交易日历对齐缺 bar：{len(trading_days)} 个交易日")

    pair_returns_by_row = {current["row_index"]: value for _previous, current, value in pairs}
    start_day, end_day = points[0]["day"], points[-1]["day"]
    payload = {
        "protocol": "capital.analysis/v2",
        "module_id": MODULE_ID,
        "module_version": MODULE_VERSION,
        "analysis_id": request.get("analysis_id"),
        "module_run_id": request.get("module_run_id"),
        "price_dataset_id": price_dataset_id,
        "time_column": time_column,
        "price_column": price_column,
        "parameters": {
            "periods_per_year": periods_per_year,
            "risk_free_rate": risk_free_rate,
            "confidence": confidence,
        },
        "window": {"start": start_day, "end": end_day, "observations": len(points)},
        "metrics": metrics,
        "benchmark": benchmark_payload,
        "series": [
            {
                "date": point["day"],
                "close": point["price"],
                **(
                    {"return": _round(pair_returns_by_row[point["row_index"]])}
                    if point["row_index"] in pair_returns_by_row
                    else {}
                ),
            }
            for point in points
        ],
        "data_gaps": gaps,
    }
    ref = context.write_output(OUTPUT_NAME, payload)
    context.log(f"{MODULE_ID}: {status} observations={len(points)} metrics={len(metrics)} gaps={len(gaps)}")

    return _result(
        status,
        _summary(metrics, start_day, end_day, gaps),
        metrics,
        methodology,
        limitations,
        gaps,
        [{"name": OUTPUT_NAME, "ref": ref}],
    )
