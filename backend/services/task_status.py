"""
任务状态人工覆盖：未开始 / 进行中 / 已完成。

为什么需要：飞书表里的「进展」是文字、也常常更新不及时。
系统里允许直接改状态，覆盖值存 backend/data/task_overrides.json：

    {"ALG-002": {"status": "done", "updatedAt": "2026-11-29T04:10:00"}}

覆盖是「以系统为准」，优先级高于飞书字段；删除该文件即全部回到飞书原值。
所有读取容错，坏文件按无覆盖处理，绝不影响首页。
"""
import json
import logging
import os
import tempfile
from datetime import datetime

logger = logging.getLogger("task_status")

_BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # backend/
_OVERRIDES = os.path.join(_BASE, "data", "task_overrides.json")

STATUS_LABELS = {
    "not_started": "未开始",
    "in_progress": "进行中",
    "done": "已完成",
}
STATUS_ORDER = ("not_started", "in_progress", "done")

_NOT_STARTED_HINTS = ("未开始", "待开始", "未启动", "未开展", "未动工")


def _load():
    try:
        with open(_OVERRIDES, encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except FileNotFoundError:
        return {}
    except Exception as e:
        logger.warning("读取任务状态覆盖失败（忽略）: %s", e)
        return {}


def _save(overrides):
    try:
        os.makedirs(os.path.dirname(_OVERRIDES), exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=os.path.dirname(_OVERRIDES), suffix=".tmp")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                json.dump(overrides, f, ensure_ascii=False, indent=2, sort_keys=True)
            os.replace(tmp, _OVERRIDES)
        finally:
            if os.path.exists(tmp):
                os.remove(tmp)
        return True
    except Exception as e:
        logger.error("写入任务状态覆盖失败: %s", e)
        return False


def derive_status(task):
    """飞书字段推导出的默认状态。"""
    text = task.get("status") or ""
    if task.get("actualFinishDate") or "完成" in text:
        return "done"
    if any(k in text for k in _NOT_STARTED_HINTS):
        return "not_started"
    return "in_progress"


def effective_status(task, overrides=None):
    """(状态, 是否来自人工覆盖)。"""
    ov = overrides if overrides is not None else _load()
    entry = ov.get(str(task.get("id"))) if isinstance(ov, dict) else None
    if isinstance(entry, dict) and entry.get("status") in STATUS_LABELS:
        return entry["status"], True
    return derive_status(task), False


def apply_overrides(tasks):
    """给任务列表补 statusKind / statusLabel / statusOverridden（返回副本，不污染缓存）。"""
    overrides = _load()
    out = []
    for t in tasks:
        item = dict(t)
        entry = overrides.get(str(t.get("id")))
        kind, overridden = effective_status(t, overrides)
        item["statusKind"] = kind
        item["statusLabel"] = STATUS_LABELS[kind]
        item["statusOverridden"] = overridden
        item["statusDerived"] = derive_status(t)
        # 人工标记完成的时间点，供计分算"完成日期"
        if overridden and isinstance(entry, dict):
            item["statusUpdatedAt"] = entry.get("updatedAt")
        if kind == "done":
            # 人工标完成的任务不再算延期，避免同一任务既"完成"又"逾期"
            item["overdue"] = False
            item["overdueDays"] = 0
        out.append(item)
    return out


def set_status(task_id, status):
    """设置某任务状态；status=None 表示清除覆盖、回到飞书原值。"""
    task_id = str(task_id)
    if status is not None and status not in STATUS_LABELS:
        raise ValueError(f"未知状态: {status}")

    overrides = _load()
    if status is None:
        overrides.pop(task_id, None)
    else:
        overrides[task_id] = {
            "status": status,
            "updatedAt": datetime.now().isoformat(timespec="seconds"),
        }
    _save(overrides)
    return status


def override_count():
    return len(_load())