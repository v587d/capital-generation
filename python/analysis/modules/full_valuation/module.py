"""Single-name forward valuation quick check: forward PE, EPS growth, PEG and PE digestion years.

Ports the upstream a-stock-data `full_valuation()` / `pe_digestion()` arithmetic as a params-only
analysis module. The caller supplies price and consensus EPS values; this module never fetches data,
never estimates a missing forecast, and writes null (not 0 or inf) when a metric has no economic
meaning: loss-making current EPS, non-growth forecast, or missing next-year EPS above the target PE.

Protocol: `docs/dev/senior-analysis.md` §1.9. Conclusions and claims belong to the senior analyst;
this module only produces reproducible arithmetic plus the assumptions behind it.
"""
from __future__ import annotations

import math

from lib import gaps as gapvocab
from lib.errors import AnalysisInputError
from lib.jsonio import fmt6 as _fmt6, pct as _pct, require_number, round_metric as _round

MODULE_ID = "full_valuation"
MODULE_VERSION = "1.0.0"
OUTPUT_NAME = "full_valuation"
DEFAULT_TARGET_PE = 30.0

ASSUMPTIONS = [
    "全部输入由调用方显式给出：现价与一致预期 EPS 来自哪份 Dataset / 工具由调用方负责，模块不取数、不估计 EPS、不猜缺失预测",
    "前向 PE = price / eps_current（用当年一致预期 EPS，不用 EPS_next）；eps_current 缺失或 <= 0 时前向 PE、EPS 增速、PEG、消化年数全部为 null，亏损扩大不会被算成正增长",
    "EPS 增速 = eps_next / eps_current − 1（小数）；只在 eps_current > 0 且 eps_next 存在时计算，否则为 null",
    "PEG = 前向 PE / (EPS 增速 × 100)；增速缺失或 <= 0 时无经济含义，写 null 而不是 inf 或负数",
    "PE 消化年数：前向 PE <= target_pe 时为 0；前向 PE > target_pe 且增速 > 0 时为 ln(PE / target_pe) / ln(1 + 增速)；前向 PE > target_pe 但增速缺失或 <= 0、或当年 EPS 缺失/非正时为 null（没有有限解，不是 0 年）",
    "target_pe 默认 30x 只是统一估值锚，不是行业结论；输出是给定输入的算术结果，不是目标价、评级或买卖建议",
]

LIMITATIONS = [
    "输入全部来自调用方：现价或一致预期 EPS 若滞后、口径不一或不是均值口径，结果会失真，模块无法识别",
    "前向 PE 与 PEG 只用当年与下一年两期 EPS；没有考虑多年复合增速、周期位置、会计口径差异与股本摊薄",
    "亏损公司（eps_current <= 0）不计算前向 PE/PEG/消化年数：这些指标对亏损股没有经济含义，不是「便宜」",
    "前向 PE 高于 target_pe 且盈利不增长或预测缺失时，消化年数写 null：表示没有有限解，不代表 0 年",
    "不构成投资建议，也不产生评级、目标价或收益承诺",
]


def _optional_number(params, name):
    if params.get(name) is None:
        return None
    return require_number(params.get(name), name)


def _optional_text(params, name):
    value = params.get(name)
    if value is None:
        return None
    if not isinstance(value, str) or len(value) > 64:
        raise AnalysisInputError(f"{name} 必须是长度不超过 64 的字符串，实际是 {value!r}")
    text = value.strip()
    return text if text else None


def _analyst_count(params):
    value = params.get("analyst_count")
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise AnalysisInputError(f"analyst_count 必须是非负整数，实际是 {value!r}")
    return value


def _digest_years(pe_forward, growth, target_pe):
    """PE digestion years; None means no finite solution (never 0 for a stalled company)."""
    if pe_forward is None:
        return None
    if pe_forward <= target_pe:
        return 0.0
    if growth is None or growth <= 0:
        return None
    try:
        years = math.log(pe_forward / target_pe) / math.log(1.0 + growth)
    except (ValueError, ZeroDivisionError, OverflowError):
        return None
    return years if math.isfinite(years) else None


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


def analyze(request: dict, context) -> dict:
    params = request.get("params") or {}
    if params.get("price") is None:
        raise AnalysisInputError("price 缺失：前向估值至少需要现价（由调用方从行情 Dataset 取得）")
    price = require_number(params.get("price"), "price")
    if price <= 0:
        raise AnalysisInputError(f"price 必须 > 0，实际是 {price!r}")
    eps_current = _optional_number(params, "eps_current")
    eps_next = _optional_number(params, "eps_next")
    pe_ttm = _optional_number(params, "pe_ttm")
    pb = _optional_number(params, "pb")
    target_pe = _optional_number(params, "target_pe")
    if target_pe is None:
        target_pe = DEFAULT_TARGET_PE
    if target_pe <= 0:
        raise AnalysisInputError(f"target_pe 必须 > 0，实际是 {target_pe!r}")
    analyst_count = _analyst_count(params)
    ticker = _optional_text(params, "ticker")
    name = _optional_text(params, "name")

    gaps = []
    positive_eps = eps_current is not None and eps_current > 0
    growth = None
    pe_forward = None
    peg = None
    digest_years = None

    if eps_current is None:
        gaps.append(gapvocab.field_missing(
            "eps_current 缺失：前向 PE、EPS 增速、PEG 与 PE 消化年数无法计算（不按 0 处理）"
        ))
    elif not positive_eps:
        gaps.append(gapvocab.field_missing(
            f"eps_current 非正（{eps_current}）：亏损公司前向 PE、EPS 增速、PEG 与消化年数无经济含义，全部写 null"
        ))
    else:
        pe_forward = price / eps_current
        if eps_next is None:
            gaps.append(gapvocab.field_missing(
                "eps_next 缺失：EPS 增速、PEG 无法计算；PE 消化年数仅在 PE 已不高于 target_pe 时为 0，否则写 null（不猜预测）"
            ))
        else:
            growth = eps_next / eps_current - 1.0
        if growth is not None:
            if growth > 0:
                peg = pe_forward / (growth * 100.0)
                if not math.isfinite(peg):
                    peg = None
            else:
                gaps.append(gapvocab.field_missing(
                    f"下一年 EPS 不增长（eps_next={eps_next}，eps_current={eps_current}）：PEG 与 PE 消化年数无有限解，写 null（不返回 0 年或负 PEG）"
                ))
        digest_years = _digest_years(pe_forward, growth, target_pe)

    growth_pct = None if growth is None else growth * 100.0
    metrics = {
        "price": _round(price),
        "eps_current": None if eps_current is None else _round(eps_current),
        "eps_next": None if eps_next is None else _round(eps_next),
        "pe_ttm": None if pe_ttm is None else _round(pe_ttm),
        "pb": None if pb is None else _round(pb),
        "target_pe": _round(target_pe),
        "pe_forward": None if pe_forward is None else _round(pe_forward),
        "eps_growth_pct": None if growth_pct is None else _round(growth_pct),
        "peg": None if peg is None else _round(peg),
        "digest_years": None if digest_years is None else _round(digest_years),
        "analyst_count": analyst_count,
        "eps_current_positive": positive_eps,
    }

    def _show(value, suffix=""):
        return "null" if value is None else f"{_fmt6(value)}{suffix}"

    parts = []
    if ticker:
        parts.append(ticker)
    if name:
        parts.append(name)
    parts.append(
        f"现价 {_show(price)}、当年 EPS {_show(eps_current)}、下一年 EPS {_show(eps_next)}"
    )
    parts.append(
        f"前向 PE {_show(pe_forward)}、EPS 增速 {_show(growth_pct, '%')}、PEG {_show(peg)}、"
        f"PE 消化到 {_show(target_pe)}x 年数 {_show(digest_years, ' 年')}"
    )
    if eps_current is None:
        parts.append("当年 EPS 缺失，前向指标不计算")
    elif not positive_eps:
        parts.append("当年 EPS 非正（亏损），前向指标不适用")
    elif eps_next is None:
        parts.append("下一年 EPS 预测缺失")
    elif growth is not None and growth <= 0:
        parts.append("下一年 EPS 不增长")
    summary = "；".join(parts) + "。"
    if gaps:
        summary += "（有字段为 null，见 data_gaps）"
    summary += "这是给定输入的算术结果，不是目标价、不是评级、不构成投资建议。"

    methodology = [
        f"现金价格输入 price={_show(price)}；当前预测 EPS eps_current={_show(eps_current)}、"
        f"下一年预测 EPS eps_next={_show(eps_next)}；target_pe={_show(target_pe)}",
        f"positive_eps={positive_eps}；前向 PE = price / eps_current = {_show(pe_forward)}",
        f"EPS 增速 = eps_next / eps_current − 1 = {_show(growth)}（{_show(growth_pct, '%')}）",
        f"PEG = 前向 PE / (EPS 增速 × 100) = {_show(peg)}；增速缺失或 <= 0 时写 null",
        f"PE 消化年数：前向 PE <= target_pe → 0；否则 ln(前向 PE / target_pe) / ln(1 + 增速) = {_show(digest_years)}；无有限解写 null",
        f"共 {len(gaps)} 项缺口；pe_ttm / pb 只原样记录，不参与前向计算",
    ]

    payload = {
        "protocol": "capital.analysis/v2",
        "module_id": MODULE_ID,
        "module_version": MODULE_VERSION,
        "analysis_id": request.get("analysis_id"),
        "module_run_id": request.get("module_run_id"),
        "parameters": {
            "ticker": ticker,
            "name": name,
            "price": _round(price),
            "eps_current": None if eps_current is None else _round(eps_current),
            "eps_next": None if eps_next is None else _round(eps_next),
            "pe_ttm": None if pe_ttm is None else _round(pe_ttm),
            "pb": None if pb is None else _round(pb),
            "target_pe": _round(target_pe),
            "target_pe_source": "param" if params.get("target_pe") is not None else "default",
            "analyst_count": analyst_count,
        },
        "derived": {
            "positive_eps": positive_eps,
            "pe_forward": metrics["pe_forward"],
            "eps_growth": None if growth is None else _round(growth),
            "eps_growth_pct": metrics["eps_growth_pct"],
            "peg": metrics["peg"],
            "digest_years": metrics["digest_years"],
        },
        "assumptions": list(ASSUMPTIONS),
        "data_gaps": gaps,
    }
    ref = context.write_output(OUTPUT_NAME, payload)
    context.log(
        f"{MODULE_ID}: price={_show(price)} eps_current={_show(eps_current)} eps_next={_show(eps_next)} "
        f"pe_forward={_show(pe_forward)} peg={_show(peg)} digest_years={_show(digest_years)} gaps={len(gaps)}"
    )
    return _result(
        "partial" if gaps else "completed",
        summary,
        metrics,
        methodology,
        list(LIMITATIONS),
        gaps,
        [{"name": OUTPUT_NAME, "ref": ref}],
    )
