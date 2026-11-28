"""Test-only probe: exercises the shared PIT/price primitives without a product module.

It is handed to `runModuleOnSnapshot` with a manifest override (never registered), so it can assert
host-facing behaviour of `lib.pit` / `lib.prices` end to end.
"""
from __future__ import annotations

from lib.errors import AnalysisInputError
from lib.frames import read_views, text
from lib.pit import filter_known_rows, temporal_of
from lib.prices import pair_returns, price_column, series
from lib.timeaxis import time_column, timezone_of, trading_days_from

MODULE_ID = "pit_probe"


def analyze(request: dict, context) -> dict:
    params = request.get("params") or {}
    views = read_views(request, context, module_id=MODULE_ID, empty_message="probe 需要 Dataset")
    dataset_id = text(params.get("dataset_id")) or sorted(views)[0]
    if dataset_id not in views:
        raise AnalysisInputError(f"dataset_id={dataset_id} 不在快照里")
    view = views[dataset_id]
    temporal = temporal_of(request)
    mode = text(params.get("mode")) or "price"
    gaps = []

    if mode == "disclosure":
        kept, gap_texts = filter_known_rows(view, temporal, dataset_id)
        gaps.extend(gap_texts)
        metrics = {
            "mode": mode,
            "total_rows": len(view.get("rows") or []),
            "kept_rows": len(kept),
        }
        methodology = [f"按披露日过滤：保留 {len(kept)} 行", f"temporal_mode={temporal['mode']}"]
    else:
        tz = timezone_of(text(params.get("timezone")))
        points, dropped = series(
            view, dataset_id,
            price_column(view, text(params.get("price_column"))),
            time_column(view, text(params.get("time_column"))),
            tz,
            request=request,
        )
        calendar_id = text(params.get("calendar_dataset_id"))
        trading_days = trading_days_from(views[calendar_id]) if calendar_id is not None else None
        pairs, holes = pair_returns(points, trading_days)
        gaps.extend(holes)
        metrics = {
            "mode": mode,
            "observations": len(points),
            "dropped": len(dropped),
            "pairs": len(pairs),
            "holes": len(holes),
            "first_day": points[0]["day"] if points else None,
            "last_day": points[-1]["day"] if points else None,
        }
        methodology = [
            f"价格点 {len(points)} 个，跳过 {len(dropped)} 行",
            f"相邻收益 {len(pairs)} 个，缺口 {len(holes)} 处",
            f"temporal_mode={temporal['mode']}，as_of={temporal['as_of']}",
        ]

    return {
        "status": "partial" if gaps else "completed",
        "summary": f"probe {mode}: {metrics}",
        "metrics": metrics,
        "claims": [],
        "assumptions": ["probe 只验证共享原语"],
        "methodology_log": methodology,
        "sensitivity": {},
        "limitations": [],
        "data_gaps": gaps,
        "outputs": [],
    }
