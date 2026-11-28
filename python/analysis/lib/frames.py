"""Dataset-view framing: columns, numeric cells, table reads and period-key indexing.

Views arrive from `context.read_dataset` as the shape the host staged (`shape == "rows"`). These
helpers are deliberately strict: a missing column is a named error, never an empty series.
"""
from __future__ import annotations

from .errors import AnalysisInputError


def columns_of(view):
    """Column names from the staged schema plus every row (heterogeneous rows still count)."""
    names = set()
    for item in view.get("columns") or []:
        if isinstance(item, dict):
            name = item.get("name")
            if isinstance(name, str):
                names.add(name)
    for row in view.get("rows") or []:
        if isinstance(row, dict):
            names |= set(row)
    return names


def number(row, name):
    """A finite numeric cell, else `None`: a bad cell is a gap, not a zero."""
    if row is None:
        return None
    value = row.get(name)
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    number_ = float(value)
    if number_ != number_ or number_ in (float("inf"), float("-inf")):
        return None
    return number_


def text(value):
    return value if isinstance(value, str) and value.strip() else None


def require_text(value, label, *, required=False):
    if value is None and not required:
        return None
    if not isinstance(value, str) or not value.strip():
        raise AnalysisInputError(f"{label} 必须是非空字符串")
    return value.strip()


def read_views(request, context, *, module_id, empty_message):
    """Read every Dataset of the request as a staged view; a document view is refused."""
    items = (request.get("inputs") or {}).get("datasets") or []
    if not items:
        raise AnalysisInputError(empty_message)
    views = {}
    for item in items:
        dataset_id = (item or {}).get("dataset_id")
        if not isinstance(dataset_id, str) or not dataset_id:
            raise AnalysisInputError("request.inputs.datasets 里有缺失 dataset_id 的条目")
        views[dataset_id] = context.read_dataset(dataset_id)
    for dataset_id, view in views.items():
        if view.get("shape") != "rows":
            raise AnalysisInputError(
                f"Dataset {dataset_id} 是 {view.get('shape')} 型：{module_id} 只吃表格数据，"
                "文档型输入请先走 profile 或证据"
            )
    return views


def index_rows(view, column, label):
    """Rows keyed by one period column; an empty or duplicated key is an input error."""
    indexed = {}
    for row in view.get("rows") or []:
        if not isinstance(row, dict):
            raise AnalysisInputError(f"{label}的数据行不是对象：无法计算")
        key = row.get(column)
        if isinstance(key, bool) or not isinstance(key, (int, float, str)) or key == "":
            raise AnalysisInputError(f"{label}的 {column} 列有空值：无法对齐报告期")
        if key in indexed:
            raise AnalysisInputError(f"{label}在报告期 {key} 出现多行：无法判断用哪一行（请先去重）")
        indexed[key] = row
    return indexed


def row_at(rows_by_role, key, role):
    row = rows_by_role.get(role, {}).get(key)
    return row if isinstance(row, dict) else None


def join_key(views, roles, *, period_keys, hint):
    """The first period column present in every role's view: the join axis for cross-statement rows."""
    for column in period_keys:
        if all(column in columns_of(views[dataset_id]) for dataset_id in roles.values()):
            return column
    raise AnalysisInputError(hint)
