"""
成员得分的人工加减分（只影响本系统，不动飞书）。

backend/data/member_adjust.json:
    {"张三": {"delta": 0.5, "updatedAt": "2026-11-29T15:10:00"}}

语义：`最终得分 = 任务计分 + delta`。delta 可正可负（如 +0.1 / +0.5 / -0.3 / -0.6），
多次点击累加；点「清零」把该成员的 delta 归零。
"""
import json
import logging
import os
import tempfile
from datetime import datetime

logger = logging.getLogger("member_adjust")

_BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # backend/
_STATE = os.path.join(_BASE, "data", "member_adjust.json")
MAX_NAME_LEN = 40
MAX_ABS = 999.0


def _load():
    try:
        with open(_STATE, encoding="utf-8") as f:
            raw = json.load(f)
        if not isinstance(raw, dict):
            return {}
        out = {}
        for k, v in raw.items():
            if isinstance(v, dict):
                try:
                    out[k] = {"delta": float(v.get("delta") or 0), "updatedAt": v.get("updatedAt")}
                except (TypeError, ValueError):
                    continue
        return out
    except FileNotFoundError:
        return {}
    except Exception as e:
        logger.warning("读取加减分失败（按空处理）: %s", e)
        return {}


def _save(data):
    try:
        os.makedirs(os.path.dirname(_STATE), exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=os.path.dirname(_STATE), suffix=".tmp")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                json.dump(data, f, ensure_ascii=False, indent=2, sort_keys=True)
            os.replace(tmp, _STATE)
        finally:
            if os.path.exists(tmp):
                os.remove(tmp)
        return True
    except Exception as e:
        logger.error("写入加减分失败: %s", e)
        return False


def all_deltas():
    return {k: v["delta"] for k, v in _load().items() if v["delta"]}


def delta_of(name):
    entry = _load().get(str(name or "").strip())
    return entry["delta"] if entry else 0.0


def adjust(name, delta):
    """累加一次加减分；delta=0 表示清零。"""
    name = str(name or "").strip()[:MAX_NAME_LEN]
    if not name:
        raise ValueError("名字不能为空")
    try:
        delta = round(float(delta), 2)
    except (TypeError, ValueError):
        raise ValueError("差值必须是数字")

    data = _load()
    entry = data.get(name) or {"delta": 0.0}
    new_delta = round(entry.get("delta", 0.0) + delta, 2)
    new_delta = max(-MAX_ABS, min(MAX_ABS, new_delta))

    if abs(new_delta) < 1e-9:
        data.pop(name, None)
    else:
        data[name] = {
            "delta": new_delta,
            "updatedAt": datetime.now().isoformat(timespec="seconds"),
        }
    _save(data)
    return new_delta


def reset(name):
    name = str(name or "").strip()
    data = _load()
    if name not in data:
        raise KeyError(name)
    data.pop(name, None)
    _save(data)
    return 0.0