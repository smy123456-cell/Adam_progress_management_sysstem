"""
积分基线：清零后「从现在开始计分」。

backend/data/score_baseline.json:
    {"startedAt": "2026-11-29T15:20:00", "done": ["TSK-001", "TSK-002", ...]}

语义：`done` 里记录的是**清零那一刻已经完成**的任务 id，这些任务永久计 0 分
（它们算"历史成绩"，不参与新积分）；
之后任何任务变成已完成、或新增的已完成任务，都会正常计入。

这样不需要依赖飞书的「实际完成日期」（很多任务没填），只靠"任务 id 是否在基线里"判断。
"""
import json
import logging
import os
import tempfile
import time
from datetime import datetime

logger = logging.getLogger("score_baseline")

_BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # backend/
_STATE = os.path.join(_BASE, "data", "score_baseline.json")

_cache = {"mtime": None, "data": None}


def _defaults():
    return {"startedAt": None, "done": []}


def load():
    """读取基线（带 mtime 缓存，避免每次请求都读盘）。"""
    try:
        mtime = os.path.getmtime(_STATE)
    except OSError:
        return _defaults()

    if _cache["mtime"] == mtime and _cache["data"] is not None:
        return _cache["data"]

    try:
        with open(_STATE, encoding="utf-8") as f:
            raw = json.load(f)
        data = {
            "startedAt": raw.get("startedAt"),
            "done": [str(x) for x in (raw.get("done") or []) if x],
        }
    except Exception as e:
        logger.warning("读取积分基线失败（按空处理）: %s", e)
        data = _defaults()

    _cache["mtime"] = mtime
    _cache["data"] = data
    return data


def _save(data):
    try:
        os.makedirs(os.path.dirname(_STATE), exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=os.path.dirname(_STATE), suffix=".tmp")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                json.dump(data, f, ensure_ascii=False, indent=2)
            os.replace(tmp, _STATE)
        finally:
            if os.path.exists(tmp):
                os.remove(tmp)
        _cache["mtime"] = None  # 让下次读取重新加载
        _cache["data"] = None
        return True
    except Exception as e:
        logger.error("写入积分基线失败: %s", e)
        return False


def info():
    data = load()
    return {"startedAt": data["startedAt"], "baselinedCount": len(data["done"])}


def is_baselined(task_id):
    data = _cache["data"] if _cache["data"] is not None else load()
    return str(task_id) in set(data.get("done") or [])


def reset(task_ids_done):
    """把当前已完成的任务记入基线：这些任务不计分，其它任务从零开始累计。"""
    data = {
        "startedAt": datetime.now().isoformat(timespec="seconds"),
        "done": sorted({str(x) for x in (task_ids_done or []) if x}),
    }
    _save(data)
    return info()