"""
任务计分与三个维度的排名。

计分规则（完成后才加分，延期从满分里扣，**扣成负数也照记**）：
- 任务满分 = 任务周期天数 × 0.1 分（周期 = 开始日期 → 截止日期，至少 1 天）；
- **只有确认完成才加分**：完成时得 `满分 − 0.3 × 延期天数`，**允许负分**；
  例：7 天任务（满分 0.7），按时完成 +0.7；延期 1 天 +0.4；延期 2 天 +0.1；
      延期 3 天 −0.2；延期 4 天 −0.5。
- 未完成：0 分（不加分也不扣分）；
- 延期天数 = 实际完成日期 − 截止日期（系统内手动标记完成时按当天算）；
- 每日任务（daily_tasks）不进任务列表，天然不计分。

三个排名维度（首页「个人 / 兵种 / 技术组」可切换）：
- 个人得分：按任务负责人汇总；
- 兵种得分：按任务所属兵种汇总（"负责该兵种事务"的得分总和）；
- 技术组得分：按组别汇总**组内人员个人得分之和**（机械 / 电控 / 算法 / 运营）。

周期缺失时（表格没填「开始日期」）按 DEFAULT_CYCLE_DAYS 天估算，
同时回传 cycleEstimated=True，前端可提示"周期为估算值"。
"""
from datetime import date, datetime

from config.team_config import (
    ALLOWED_GROUPS,
    ALLOWED_ROBOTS,
    GROUP_ALIASES,
    ROBOT_ALIASES,
    ROBOT_OWNERS,
)

POINT_PER_DAY = 0.1
PENALTY_PER_DAY = 0.3
DEFAULT_CYCLE_DAYS = 7

UNASSIGNED = "未指定"


# ---------------- 基础工具 ----------------

def _parse(iso):
    if not iso:
        return None
    try:
        return date.fromisoformat(str(iso)[:10])
    except (ValueError, TypeError):
        return None


def is_done(task):
    """完成判定：系统内人工状态覆盖优先（statusKind），否则看飞书字段。"""
    kind = task.get("statusKind")
    if kind is not None:
        return kind == "done"
    if task.get("actualFinishDate"):
        return True
    return "完成" in (task.get("status") or "")


def cycle_days(task):
    """任务周期天数；缺开始日期时返回 (默认值, True=估算)。"""
    start = _parse(task.get("startDate"))
    due = _parse(task.get("dueDate"))
    if start and due:
        return max(1, (due - start).days), False
    return DEFAULT_CYCLE_DAYS, True


def overdue_days(task, today=None):
    """未完成时的逾期天数（用于显示/状态判断，不参与扣分）。"""
    if is_done(task):
        return 0
    due = _parse(task.get("dueDate"))
    if not due:
        return 0
    today = today or date.today()
    return max(0, (today - due).days)


def finish_date(task, today=None):
    """完成日期：实际完成日期 > 系统内标记时间 > 未知（None）。

    注意：飞书表里很多记录「进展=已完成」但没填「实际完成日期」，
    这种情况下无法判断是否延期，按"视为按时完成"处理（见 finish_overdue_days）。
    """
    fin = _parse(task.get("actualFinishDate"))
    if fin:
        return fin
    stamp = _parse(task.get("statusUpdatedAt"))
    if stamp:
        return stamp
    return None


def finish_overdue_days(task, today=None):
    """完成时的延期天数。

    - 有完成日期：完成日期 − 截止日期（至少 0）；
    - 已完成但没有完成日期：**视为按时完成，不扣分**（返回 0）；
    - 未完成：返回 None。
    """
    if not is_done(task):
        return None
    due = _parse(task.get("dueDate"))
    fin = finish_date(task, today)
    if not due or not fin:
        return 0
    return max(0, (fin - due).days)


def score_of(full, late_days):
    """满分 − 0.3 × 延期天数；允许为负（延期超过 周期×0.1/0.3 天即倒扣）。"""
    return round(full - PENALTY_PER_DAY * (late_days or 0), 2)


# ---------------- 无截止日期任务的补充规则 ----------------
# 规则来源（2026-11 需求）：
# 1) 没有「截止日期」的任务，按经过天数每天 +0.02 分，一直累积到完成（或今天）；
# 2) 这类任务的完成用时还要分档奖惩：
#    ≤15 天 +3，≤30 天 +2，≤45 天 +1，≤60 天 0，≤75 天 -1，
#    之后每多 15 天再 -1（"以此类推"）。
# 有截止日期的任务仍走原来的「周期 × 0.1、完成得满分」规则。

NO_DUE_DAILY = 0.02                       # 每个自然日累积的分
NO_DUE_TIERS = [(15, 3.0), (30, 2.0), (45, 1.0), (60, 0.0)]  # (用时上限, 加分)
NO_DUE_STEP_DAYS = 15                     # 超过 60 天后，每 15 天再扣 1 分
NO_DUE_STEP_POINTS = -1.0


def no_due_tier_bonus(days):
    """无截止日期任务的完成用时奖惩。

    days 为 None（缺开始日期，算不出来）时返回 0，不奖不罚。
    """
    if days is None:
        return 0.0
    if days < 0:
        days = 0
    for limit, bonus in NO_DUE_TIERS:
        if days <= limit:
            return bonus
    # 超过 60 天：61~75 → -1，76~90 → -2，依此类推
    steps = -(-(days - NO_DUE_TIERS[-1][0]) // NO_DUE_STEP_DAYS)  # 向上取整
    return round(NO_DUE_STEP_POINTS * steps, 2)


def no_due_elapsed_days(task, today=None):
    """无截止日期任务的经过天数：开始日期 → 完成日期（未完成则到今天）。

    缺「开始日期」时返回 None（无法计算，相关加分按 0 处理）。
    """
    start = _parse(task.get("startDate"))
    if not start:
        return None
    end = finish_date(task, today) if is_done(task) else (today or date.today())
    if not end:
        end = today or date.today()
    return max(0, (end - start).days)


def no_due_score(task, today=None):
    """无截止日期任务的得分拆解：{'days','daily','tier','score'}。"""
    days = no_due_elapsed_days(task, today)
    daily = round(NO_DUE_DAILY * days, 2) if days is not None else 0.0
    tier = no_due_tier_bonus(days) if is_done(task) else 0.0
    return {"days": days, "daily": daily, "tier": tier, "score": round(daily + tier, 2)}


def owners_of(task):
    """任务的全部执行人（多人任务：按人数均分计分）。

    被隐藏的成员会被剔除；如果一个都不剩，归到「未指定」，
    这样团队总分始终等于任务得分之和。
    """
    names = task.get("ownerNames")
    if isinstance(names, list):
        cleaned = [str(n).strip() for n in names if str(n or "").strip()]
    else:
        one = task.get("ownerName")
        cleaned = [str(one).strip()] if one else []

    from services.hidden_members import filter_owners

    cleaned = filter_owners(cleaned)
    return cleaned or [UNASSIGNED]


def task_score(task, today=None):
    """单任务计分结果。

    两条分支：
    - **有截止日期**：沿用原规则——完成即全额计满分（周期 × 0.1），未完成记 0；
    - **无截止日期**：走新规则——每天累积 0.02 分，完成时再按用时天数分档奖惩，
      得分 = 每日累积 + 分档奖惩（可能为负）。
    """
    days, estimated = cycle_days(task)
    full = round(days * POINT_PER_DAY, 2)
    done = is_done(task)
    no_due = _parse(task.get("dueDate")) is None

    from services.score_baseline import is_baselined

    baselined = is_baselined(task.get("id"))
    daily_points = 0.0
    tier_bonus = 0.0

    if no_due:
        # ---- 无截止日期：新规则 ----
        detail = no_due_score(task, today)
        daily_points = detail["daily"]
        tier_bonus = detail["tier"]
        score = 0.0 if baselined else detail["score"]
        full = detail["score"]
        state = "done" if done else ("overdue" if overdue_days(task, today) > 0 else "open")
        late = finish_overdue_days(task, today)
    elif done:
        score = 0.0 if baselined else full
        state = "done"
        late = finish_overdue_days(task, today)  # 仅作展示，不参与计分
    else:
        score = 0.0
        late = None
        # 未完成：不加分也不扣分；仍标记逾期状态便于看板显示
        state = "overdue" if overdue_days(task, today) > 0 else "open"

    owners = owners_of(task)
    return {
        "cycleDays": days,
        "cycleEstimated": estimated,
        "fullScore": full,
        "score": score,
        "scoreState": state,
        "penaltyDays": 0,
        "finishOverdueDays": late,
        # 缺完成日期不再影响计分
        "finishDateMissing": False,
        "ownerNames": owners,
        "ownerCount": len(owners),
        # True = 清零基线里的历史任务，不参与新积分
        "baselined": baselined,
        # 无截止日期任务的新规则拆解（有截止日期时为 0 / False）
        "noDue": no_due,
        "dailyPoints": daily_points,
        "tierBonus": tier_bonus,
        "elapsedDays": no_due_elapsed_days(task, today) if no_due else None,
    }


def enrich_tasks(tasks, today=None):
    """给任务列表补上计分字段（供 /api/tasks 与详情抽屉使用）。"""
    out = []
    for t in tasks:
        item = dict(t)
        item.update(task_score(t, today))
        out.append(item)
    return out


def canonical_robot(robot):
    """兵种归一：别名映射，null 表示禁用（视为未指定）。"""
    if not robot:
        return UNASSIGNED
    if robot in ROBOT_ALIASES:
        mapped = ROBOT_ALIASES[robot]
        return mapped if mapped else UNASSIGNED
    return robot


def canonical_group(group):
    if not group:
        return UNASSIGNED
    return GROUP_ALIASES.get(group) or group


# ---------------- 三个维度 ----------------

def _person_rows(tasks, today=None):
    """按负责人汇总。多人任务按人数均分；**没有执行人（未指定）的任务不计入积分表**。"""
    people = {}

    for t in tasks:
        s = task_score(t, today)
        owners = s["ownerNames"] or [UNASSIGNED]
        if owners == [UNASSIGNED]:
            continue  # 未指定：不进积分表
        share = s["score"] / len(owners)

        for name in owners:
            item = people.get(name)
            if item is None:
                item = people[name] = {
                    "userName": name,
                    "userId": t.get("ownerId") if name == t.get("ownerName") else None,
                    "group": None,
                    "avatarUrl": t.get("ownerAvatarUrl") if name == t.get("ownerName") else None,
                    "score": 0.0,
                    "doneCount": 0,
                    "overdueCount": 0,
                    "openCount": 0,
                    "totalCount": 0,
                    "_groups": {},
                    "tasks": [],
                }
            item["score"] += share
            item["totalCount"] += 1
            if s["scoreState"] == "done":
                item["doneCount"] += 1
            elif s["scoreState"] == "overdue":
                item["overdueCount"] += 1
            else:
                item["openCount"] += 1
            g = canonical_group(t.get("group"))
            item["_groups"][g] = item["_groups"].get(g, 0) + 1
            item["tasks"].append(
                {
                    "id": t.get("id"),
                    "title": t.get("title"),
                    "group": t.get("group"),
                    "robot": t.get("robot"),
                    "dueDate": t.get("dueDate"),
                    "cycleDays": s["cycleDays"],
                    "fullScore": s["fullScore"],
                    "score": round(share, 2),
                    "taskScore": s["score"],
                    "ownerCount": len(owners),
                    "scoreState": s["scoreState"],
                    "penaltyDays": s["penaltyDays"],
                    "finishDateMissing": s["finishDateMissing"],
                }
            )

    rows = list(people.values())
    from services.member_adjust import delta_of

    for p in rows:
        p["baseScore"] = round(p["score"], 2)
        p["adjust"] = round(delta_of(p["userName"]), 2)
        p["score"] = round(p["baseScore"] + p["adjust"], 2)
        # 组别取该人任务里最多的那个，避免"第一个任务决定身份"的不稳定
        groups = p.pop("_groups", {})
        p["group"] = max(groups, key=groups.get) if groups else None
        p["tasks"].sort(key=lambda x: (-x["score"], x["id"] or ""))

    rows.sort(key=lambda p: (-p["score"], -p["doneCount"], p["overdueCount"], p["userName"]))
    for i, p in enumerate(rows, 1):
        p["rank"] = i
    return rows


def _robot_rows(tasks, today=None):
    """按兵种汇总：该兵种全部任务的得分之和。"""
    buckets = {}

    def bucket(key):
        b = buckets.get(key)
        if b is None:
            b = buckets[key] = {
                "robot": key,
                "owner": ROBOT_OWNERS.get(key),
                "score": 0.0,
                "taskCount": 0,
                "doneCount": 0,
                "overdueCount": 0,
                "openCount": 0,
                "owners": {},
            }
        return b

    # 先占位：配置里的兵种即使没有任务也出现（0 分）
    for r in ALLOWED_ROBOTS:
        bucket(r)

    for t in tasks:
        s = task_score(t, today)
        if (s["ownerNames"] or [UNASSIGNED]) == [UNASSIGNED]:
            continue  # 执行人未指定：不进积分表
        robot = canonical_robot(t.get("robot"))
        if robot == UNASSIGNED:
            continue  # 兵种未指定：不进兵种积分表
        b = bucket(robot)
        b["score"] = round(b["score"] + s["score"], 2)
        b["taskCount"] += 1
        if s["scoreState"] == "done":
            b["doneCount"] += 1
        elif s["scoreState"] == "overdue":
            b["overdueCount"] += 1
        else:
            b["openCount"] += 1
        name = t.get("ownerName")
        if name:
            b["owners"][name] = b["owners"].get(name, 0) + 1

    rows = []
    for b in buckets.values():
        owners = b.pop("owners", {})
        top = sorted(owners.items(), key=lambda kv: (-kv[1], kv[0]))[:3]
        b["topOwners"] = [{"userName": n, "taskCount": c} for n, c in top]
        rows.append(b)

    rows.sort(key=lambda r: (-r["score"], -r["doneCount"], r["overdueCount"], r["robot"]))
    return _rank(rows, "robot")


def _group_rows(person_rows, tasks, today=None):
    """按组别汇总：组内人员个人得分之和。"""
    buckets = {}

    def bucket(key):
        b = buckets.get(key)
        if b is None:
            b = buckets[key] = {
                "group": key,
                "score": 0.0,
                "personCount": 0,
                "taskCount": 0,
                "doneCount": 0,
                "overdueCount": 0,
                "members": [],
            }
        return b

    for g in ALLOWED_GROUPS:
        bucket(g)

    for p in person_rows:
        group = p.get("group") or UNASSIGNED
        if group == UNASSIGNED:
            continue  # 组别未指定：不进技术组积分表
        b = bucket(group)
        b["score"] = round(b["score"] + p["score"], 2)
        b["personCount"] += 1
        b["taskCount"] += p["totalCount"]
        b["doneCount"] += p["doneCount"]
        b["overdueCount"] += p["overdueCount"]
        b["members"].append(
            {"userName": p["userName"], "score": p["score"], "taskCount": p["totalCount"]}
        )

    rows = []
    for b in buckets.values():
        b["members"].sort(key=lambda m: (-m["score"], m["userName"]))
        rows.append(b)

    rows.sort(key=lambda r: (-r["score"], -r["doneCount"], r["group"]))
    return _rank(rows, "group")


def _rank(rows, key_name):
    """正式条目按分数排名，「未指定」永远排最后且不占名次。"""
    real = [r for r in rows if r.get(key_name) != UNASSIGNED]
    other = [r for r in rows if r.get(key_name) == UNASSIGNED]
    real.sort(key=lambda r: (-r["score"], -r["doneCount"], r.get("overdueCount", 0), r.get(key_name)))
    for i, r in enumerate(real, 1):
        r["rank"] = i
    for r in other:
        r["rank"] = None
    return real + other


def _totals(rows, score_key="score"):
    return {
        "score": round(sum(r.get(score_key, 0) for r in rows), 2),
        "count": len(rows),
    }


def members_payload(tasks, today=None):
    """成员列表：按**任务执行人**聚合（多人任务均分），供「成员」页使用。

    不再依赖考勤/工时表——任务表里出现过的人就是成员。
    """
    today = today or date.today()
    people = {}

    for t in tasks:
        s = task_score(t, today)
        owners = s["ownerNames"] or [UNASSIGNED]
        share = s["score"] / len(owners)

        for name in owners:
            item = people.get(name)
            if item is None:
                item = people[name] = {
                    "userId": t.get("ownerId") if name == t.get("ownerName") else None,
                    "userName": name,
                    "group": None,
                    "avatarUrl": t.get("ownerAvatarUrl") if name == t.get("ownerName") else None,
                    "score": 0.0,
                    "totalTasks": 0,
                    "activeTasks": 0,
                    "doneTasks": 0,
                    "overdueTasks": 0,
                    "tasks": [],
                    "_groups": {},
                }
            item["score"] += share
            item["totalTasks"] += 1
            if s["scoreState"] == "done":
                item["doneTasks"] += 1
            else:
                item["activeTasks"] += 1
                if s["scoreState"] == "overdue":
                    item["overdueTasks"] += 1
            item["tasks"].append(
                {
                    "id": t.get("id"),
                    "title": t.get("title"),
                    "group": t.get("group"),
                    "robot": t.get("robot"),
                    "dueDate": t.get("dueDate"),
                    "score": round(share, 2),
                    "taskScore": s["score"],
                    "fullScore": s["fullScore"],
                    "scoreState": s["scoreState"],
                    "ownerCount": len(owners),
                    "baselined": s.get("baselined", False),
                }
            )
            g = canonical_group(t.get("group"))
            item["_groups"][g] = item["_groups"].get(g, 0) + 1

    rows = []
    from services.member_adjust import delta_of

    for p in people.values():
        if p["userName"] == UNASSIGNED:
            continue  # 「未指定」不是真实成员，不在成员列表里展示
        p["baseScore"] = round(p["score"], 2)
        p["adjust"] = round(delta_of(p["userName"]), 2)
        p["score"] = round(p["baseScore"] + p["adjust"], 2)
        groups = p.pop("_groups", {})
        p["group"] = max(groups, key=groups.get) if groups else None
        # 明细：得分高的排前面，未完成（0 分）的排后面
        p["tasks"].sort(key=lambda x: (-x["score"], x["id"] or ""))
        rows.append(p)

    rows.sort(key=lambda p: (-p["score"], -p["doneTasks"], p["userName"]))

    from services.hidden_members import hidden_names

    return {"total": len(rows), "members": rows, "hidden": sorted(hidden_names())}


def scores_payload(tasks, today=None):
    """首页得分栏：个人 / 兵种 / 技术组 三个维度。"""
    today = today or date.today()
    people = _person_rows(tasks, today)
    robots = _robot_rows(tasks, today)
    groups = _group_rows(people, tasks, today)

    # 已完成但缺完成日期（暂不计分）的任务，用于界面提示
    pending = [t for t in tasks if task_score(t, today)["finishDateMissing"]]

    from services.score_baseline import info as baseline_info

    return {
        "updatedAt": datetime.now().isoformat(timespec="seconds"),
        "baseline": baseline_info(),
        "constants": {
            "pointPerDay": POINT_PER_DAY,
            "penaltyPerDay": PENALTY_PER_DAY,
            "defaultCycleDays": DEFAULT_CYCLE_DAYS,
            # 无截止日期任务的新规则（前端用于规则说明/提示）
            "noDueDaily": NO_DUE_DAILY,
            "noDueTiers": [{"maxDays": d, "bonus": b} for d, b in NO_DUE_TIERS],
            "noDueStepDays": NO_DUE_STEP_DAYS,
            "noDueStepPoints": NO_DUE_STEP_POINTS,
        },
        "pendingDate": {
            "count": len(pending),
            "fullScore": round(sum(days * POINT_PER_DAY for days, _ in (cycle_days(t) for t in pending)), 2),
            "hint": "已完成但表里没填「实际完成日期」，暂不计分；补上日期后自动计入",
        },
        "person": {
            "rows": people,
            "totals": {
                "score": round(sum(p["score"] for p in people), 2),
                "count": len(people),
                "tasks": sum(p["totalCount"] for p in people),
                "done": sum(p["doneCount"] for p in people),
                "overdue": sum(p["overdueCount"] for p in people),
            },
        },
        "robot": {
            "rows": robots,
            "totals": {
                "score": round(sum(r["score"] for r in robots), 2),
                "count": len(robots),
                "tasks": sum(r["taskCount"] for r in robots),
                "done": sum(r["doneCount"] for r in robots),
                "overdue": sum(r["overdueCount"] for r in robots),
            },
        },
        "group": {
            "rows": groups,
            "totals": {
                "score": round(sum(g["score"] for g in groups), 2),
                "count": len(groups),
                "tasks": sum(g["taskCount"] for g in groups),
                "done": sum(g["doneCount"] for g in groups),
                "overdue": sum(g["overdueCount"] for g in groups),
            },
        },
    }