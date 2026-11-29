"""
得分增长曲线：按天 / 周 / 月回溯每个对象（个人 / 兵种 / 技术组）的历史积分。

思路：不存历史快照，而是用「把任务放回某一天重新计分」来还原：
- 该天之前已完成 → 加分 = 满分 − 0.3 × 延期天数（可为负）；
- 未完成 → 0（不加分也不扣分）。
所以曲线在任务完成那一天可能上跳也可能下跳，末点等于当前总分。

已知近似：系统内手动标记「已完成」没有历史日期，按当天作为完成日，
即历史点位仍为 0，到「今天」才跳到应得分数。
"""
import calendar
from datetime import date, timedelta

from services.scores import (
    POINT_PER_DAY,
    canonical_group,
    canonical_robot,
    cycle_days,
    finish_date,
    is_done,
    task_score,
)

PERIOD_LENGTH = {"day": 14, "week": 12, "month": 12}
PERIOD_LABEL = {"day": "日", "week": "周", "month": "月"}
MAX_SERIES = {"person": 10, "robot": 7, "group": 6}

_PALETTE = [
    "#0c7e7e", "#d97706", "#dc2626", "#2563eb", "#7c3aed",
    "#059669", "#db2777", "#0891b2", "#65a30d", "#a16207",
]


def _parse(iso):
    if not iso:
        return None
    try:
        return date.fromisoformat(str(iso)[:10])
    except (ValueError, TypeError):
        return None


def score_at(task, day, today=None):
    """把任务放回 day 这一天，算它当时已经拿到的分数。

    口径与积分表一致：**已完成全额计入（不扣延期分）**；未完成 0。
    没有完成日期时按截止日（没有截止日按开始日）作为完成时点。
    """
    today = today or date.today()
    start = _parse(task.get("startDate"))
    if start and day < start:
        return 0.0  # 任务那天还没开始

    if not is_done(task):
        return 0.0

    from services.score_baseline import is_baselined

    if is_baselined(task.get("id")):
        return 0.0  # 清零基线里的任务算历史成绩，不计入曲线

    days, _ = cycle_days(task)
    full = round(days * POINT_PER_DAY, 2)

    finish = finish_date(task, today) or _parse(task.get("dueDate")) or start or today
    if finish > day:
        return 0.0  # 那天还没完成

    return full


def _buckets(period, today):
    """返回 [(标签, 该桶的截止日)]，日期不晚于今天。"""
    n = PERIOD_LENGTH.get(period, 14)
    out = []

    if period == "week":
        for i in range(n - 1, -1, -1):
            end = today - timedelta(days=7 * i)
            out.append((end.strftime("%m.%d"), end))
        return out

    if period == "month":
        y, m = today.year, today.month
        months = []
        for i in range(n - 1, -1, -1):
            mm, yy = m - i, y
            while mm <= 0:
                mm += 12
                yy -= 1
            months.append((yy, mm))
        for yy, mm in months:
            last = calendar.monthrange(yy, mm)[1]
            end = date(yy, mm, last)
            if end > today:
                end = today
            out.append((f"{yy}-{mm:02d}", end))
        return out

    # day
    for i in range(n - 1, -1, -1):
        d = today - timedelta(days=i)
        out.append((d.strftime("%m.%d"), d))
    return out


def _key_of(task, scope):
    if scope == "robot":
        return canonical_robot(task.get("robot"))
    if scope == "group":
        return canonical_group(task.get("group"))
    return task.get("ownerName") or "未指定"


def trend(tasks, scope="person", period="day", today=None):
    """生成某维度、某周期的得分增长曲线。"""
    today = today or date.today()
    scope = scope if scope in ("person", "robot", "group") else "person"
    period = period if period in PERIOD_LENGTH else "day"

    buckets = _buckets(period, today)

    # 先按对象分组任务，避免重复扫描；
    # 口径与积分表一致：个人按执行人数均分，**未指定任务不参与**
    grouped = {}

    if scope == "group":
        # 技术组口径 = 「组内人员个人得分之和」，所以要先把人归到多数组，
        # 再按人把任务分数记到该人的组上（与积分表一致）。
        person_group_count = {}
        for t in tasks:
            owners = task_score(t, today)["ownerNames"] or []
            if not owners or owners == ["未指定"]:
                continue
            g = canonical_group(t.get("group"))
            for name in owners:
                m = person_group_count.setdefault(name, {})
                m[g] = m.get(g, 0) + 1
        person_group = {
            n: max(m, key=m.get) for n, m in person_group_count.items() if m
        }
        for t in tasks:
            owners = task_score(t, today)["ownerNames"] or []
            if not owners or owners == ["未指定"]:
                continue
            weight = 1.0 / len(owners)
            for name in owners:
                g = person_group.get(name, "未指定")
                if g == "未指定":
                    continue
                grouped.setdefault(g, []).append((t, weight))
    else:
        for t in tasks:
            owners = task_score(t, today)["ownerNames"] or []
            if not owners or owners == ["未指定"]:
                continue  # 未指定任务不计入
            if scope == "person":
                weight = 1.0 / len(owners)
                for name in owners:
                    grouped.setdefault(name, []).append((t, weight))
            else:
                key = _key_of(t, scope)
                if key == "未指定":
                    continue  # 兵种未指定：不计入
                grouped.setdefault(key, []).append((t, 1.0))

    rows = []
    for name, items in grouped.items():
        values = []
        for _, end in buckets:
            values.append(round(sum(score_at(t, end, today) * w for t, w in items), 2))
        rows.append({"name": name, "values": values, "last": values[-1] if values else 0.0})

    # 按最后一天得分降序，最多取 N 条（未指定永远排最后）
    rows.sort(key=lambda r: (r["name"] == "未指定", -r["last"], r["name"]))
    rows = rows[: MAX_SERIES.get(scope, 10)]

    series = []
    for i, r in enumerate(rows):
        series.append(
            {
                "name": r["name"],
                "color": _PALETTE[i % len(_PALETTE)],
                "values": r["values"],
            }
        )

    return {
        "scope": scope,
        "period": period,
        "periodLabel": PERIOD_LABEL[period],
        "points": [label for label, _ in buckets],
        "dates": [end.isoformat() for _, end in buckets],
        "series": series,
    }