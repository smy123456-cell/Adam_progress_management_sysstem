"""
本赛季关键节点（完整形态 / 联盟赛 / 区域赛）的可配置日期。

背景：这些日期原来写死在前端 `config/season.ts`，改一次要重新编译部署。
现在改为 backend/data/season.json 持久化，界面直接改，剩余时间实时重算。

backend/data/season.json:
    {"milestones": {"league": "2027-04-10", ...}, "updatedAt": "..."}

接口：
- GET  /api/season   -> payload()
- POST /api/season   -> update(milestone_id, date)

payload 里每条里程碑带：
- daysLeft    ：距今天还有几天（负数表示已过）
- overdue     ：是否已过
- progress    ：赛季进度 0~1（seasonStart -> 该节点），用于进度条
- remainingText：人话版剩余时间（"还有 118 天" / "已过 3 天"）
"""
import json
import logging
import os
import tempfile
from datetime import date, datetime

logger = logging.getLogger("season")

_BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # backend/
_STATE = os.path.join(_BASE, "data", "season.json")

# 赛季起点：只用于进度条换算"赛季已过比例"
SEASON_START = "2026-08-10"

# 默认节点（与前端 config/season.ts 保持一致，作为未配置文件时的兜底）
DEFAULT_MILESTONES = [
    {
        "id": "full-build",
        "name": "完整形态",
        "date": "2027-01-10",
        "note": "官方完整形态考核",
    },
    {
        "id": "league",
        "name": "联盟赛",
        "date": "2027-03-20",
        "note": "RMUL 高校联盟赛 · 山东站",
    },
    {
        "id": "regional",
        "name": "区域赛",
        "date": "2027-05-20",
        "note": "RMUC 区域赛",
    },
]

ALLOWED_IDS = [m["id"] for m in DEFAULT_MILESTONES]


def _parse(iso):
    """把 'YYYY-MM-DD' 解析成 date；非法返回 None。"""
    if not iso:
        return None
    try:
        return date.fromisoformat(str(iso)[:10])
    except (ValueError, TypeError):
        return None


def _load():
    """读出用户改过的日期；文件不存在/损坏时回落默认值。"""
    try:
        with open(_STATE, encoding="utf-8") as f:
            raw = json.load(f)
    except (OSError, ValueError):
        return {}
    if not isinstance(raw, dict):
        return {}
    saved = raw.get("milestones")
    if not isinstance(saved, dict):
        return {}
    out = {}
    for mid, ds in saved.items():
        if mid in ALLOWED_IDS and _parse(ds):
            out[mid] = str(ds)[:10]
    return out


def _save(dates):
    os.makedirs(os.path.dirname(_STATE), exist_ok=True)
    data = {
        "milestones": dates,
        "updatedAt": datetime.now().isoformat(timespec="seconds"),
    }
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(_STATE), suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        os.replace(tmp, _STATE)
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


def _remaining_text(days_left):
    if days_left > 0:
        return f"还有 {days_left} 天"
    if days_left == 0:
        return "就是今天"
    return f"已过 {abs(days_left)} 天"


def _progress(target, today):
    """赛季进度：seasonStart -> 目标节点，0~1。"""
    start = _parse(SEASON_START)
    if not start or not target:
        return 0.0
    total = (target - start).days
    if total <= 0:
        return 1.0
    ratio = (today - start).days / total
    return max(0.0, min(1.0, round(ratio, 4)))


def payload(today=None):
    """给前端的完整赛季数据（含实时剩余天数）。"""
    today = today or date.today()
    saved = _load()
    milestones = []
    for m in DEFAULT_MILESTONES:
        iso = saved.get(m["id"], m["date"])
        target = _parse(iso)
        days_left = (target - today).days if target else 0
        milestones.append(
            {
                "id": m["id"],
                "name": m["name"],
                "date": iso,
                "note": m.get("note", ""),
                "daysLeft": days_left,
                "overdue": days_left < 0,
                "remainingText": _remaining_text(days_left),
                "progress": _progress(target, today),
                # True = 用户改过，不是默认值
                "custom": m["id"] in saved,
            }
        )
    # 按日期升序：最近要打的比赛排前面
    milestones.sort(key=lambda x: x["date"])
    return {
        "seasonStart": SEASON_START,
        "today": today.isoformat(),
        "milestones": milestones,
        "constants": {"defaultMilestones": DEFAULT_MILESTONES},
    }


def update(milestone_id, date_str):
    """改某个节点的日期。milestone_id 必须是已知节点，date_str 必须是合法 ISO 日期。"""
    mid = (milestone_id or "").strip()
    if mid not in ALLOWED_IDS:
        raise ValueError(f"未知的比赛节点：{milestone_id}（可选：{', '.join(ALLOWED_IDS)}）")
    target = _parse(date_str)
    if not target:
        raise ValueError(f"日期格式不对：{date_str}（需要 YYYY-MM-DD）")

    saved = _load()
    saved[mid] = target.isoformat()
    _save(saved)
    logger.info("season milestone updated: %s -> %s", mid, target.isoformat())
    return payload()


def reset(milestone_id=None):
    """恢复默认日期；不传 id 则全部恢复。"""
    saved = _load()
    if milestone_id:
        saved.pop(milestone_id, None)
    else:
        saved = {}
    _save(saved)
    return payload()