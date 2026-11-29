"""
「明日最紧急」栏目状态：开启/关闭 + 手工编写的内容（备忘）。

状态：backend/data/tomorrow_panel.json
    {"enabled": true, "date": "2026-11-29", "note": "…", "noteUpdatedAt": "…"}

栏目开关**每天默认关闭**：只有当天人工开启过才显示，过零点自动收起。
任务清单本身不存这里——由 services/tomorrow.py 从任务数据实时聚合。
读取一律容错，坏文件按默认值处理。
"""
import json
import logging
import os
import tempfile
from datetime import date, datetime

logger = logging.getLogger("tomorrow_panel")

_BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # backend/
_STATE = os.path.join(_BASE, "data", "tomorrow_panel.json")

TITLE = "明日最紧急"
MAX_NOTE_LEN = 4000


def _defaults():
    return {"enabled": False, "date": "", "note": "", "noteUpdatedAt": None}


def _load():
    try:
        with open(_STATE, encoding="utf-8") as f:
            raw = json.load(f)
        if not isinstance(raw, dict):
            return _defaults()
        note = raw.get("note")
        return {
            "enabled": bool(raw.get("enabled", False)),
            "date": str(raw.get("date") or ""),
            "note": note if isinstance(note, str) else "",
            "noteUpdatedAt": raw.get("noteUpdatedAt"),
        }
    except FileNotFoundError:
        return _defaults()
    except Exception as e:
        logger.warning("读取明日最紧急状态失败（按默认值）: %s", e)
        return _defaults()


def _save(state):
    try:
        os.makedirs(os.path.dirname(_STATE), exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=os.path.dirname(_STATE), suffix=".tmp")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                json.dump(state, f, ensure_ascii=False, indent=2)
            os.replace(tmp, _STATE)
        finally:
            if os.path.exists(tmp):
                os.remove(tmp)
        return True
    except Exception as e:
        logger.error("写入明日最紧急状态失败: %s", e)
        return False


def get_panel(day=None):
    """栏目状态。enabled 只在「开关记录是今天」时为 true，因此每天默认关闭。"""
    day = day or date.today()
    s = _load()
    enabled = s["enabled"] and s["date"] == day.isoformat()
    return {
        "section": {"enabled": enabled, "title": TITLE, "date": day.isoformat()},
        "note": s["note"],
        "noteUpdatedAt": s["noteUpdatedAt"],
    }


def set_enabled(enabled, day=None):
    day = day or date.today()
    s = _load()
    s["enabled"] = bool(enabled)
    s["date"] = day.isoformat()
    _save(s)
    return get_panel(day)


def set_note(text, day=None):
    day = day or date.today()
    s = _load()
    s["note"] = (text or "")[:MAX_NOTE_LEN]
    s["noteUpdatedAt"] = datetime.now().isoformat(timespec="seconds")
    if not s["date"]:
        s["date"] = day.isoformat()
    _save(s)
    return get_panel(day)