"""
「明日最紧急」聚合：从任务数据里挑出明天到期的未完成任务。

规则：
- 只看未完成（系统状态不是「已完成」，且没有实际完成日期）；
- 主口径：截止日期 = 明天；按优先级排序（超紧急限时 → 重要紧急 → …）；
- 明天一条都没有时，回退到「当前已逾期」的任务，保证栏目不空；
- 最多返回 MAX_ITEMS 条，另给 total 表示真实条数。
"""
from datetime import date, timedelta

PRIORITY_ORDER = {"super_urgent": -1, "important_urgent": 0, "important": 1, "normal": 2}
PRIORITY_LABEL = {
    "super_urgent": "超紧急限时",
    "important_urgent": "重要紧急",
    "important": "重要",
    "normal": "一般",
}
MAX_ITEMS = 6


def _is_open(t):
    if (t.get("statusKind") or "") == "done":
        return False
    if t.get("actualFinishDate"):
        return False
    return True


def digest(tasks, today=None):
    today = today or date.today()
    tomorrow = (today + timedelta(days=1)).isoformat()
    alive = [t for t in tasks if _is_open(t)]

    due_tomorrow = [t for t in alive if (t.get("dueDate") or "") == tomorrow]
    overdue = [t for t in alive if t.get("overdue")]
    fallback = not due_tomorrow
    pool = due_tomorrow if due_tomorrow else overdue

    pool.sort(
        key=lambda t: (
            PRIORITY_ORDER.get(t.get("priority"), 9),
            t.get("dueDate") or "9999-99-99",
            t.get("id") or "",
        )
    )

    items = []
    for t in pool[:MAX_ITEMS]:
        items.append(
            {
                "id": t.get("id"),
                "title": t.get("title"),
                "ownerName": t.get("ownerName"),
                "ownerAvatarUrl": t.get("ownerAvatarUrl"),
                "group": t.get("group"),
                "robot": t.get("robot"),
                "dueDate": t.get("dueDate"),
                "priority": t.get("priority"),
                "priorityLabel": PRIORITY_LABEL.get(t.get("priority"), "一般"),
                "overdue": bool(t.get("overdue")),
                "overdueDays": t.get("overdueDays"),
                "statusLabel": t.get("statusLabel"),
            }
        )

    return {
        "date": tomorrow,
        "fallback": fallback,
        "total": len(pool),
        "items": items,
    }