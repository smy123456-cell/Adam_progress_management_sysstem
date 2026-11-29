"""新增规则回归测试（2026-11）。

覆盖两条需求：
1. 无截止日期任务的补充积分规则：
   - 每天累积 0.02 分；
   - 完成时按用时天数分档：≤15 天 +3、≤30 +2、≤45 +1、≤60 0，之后每 15 天再 -1。
2. 有截止日期的任务**不受影响**，仍走「周期 × 0.1，完成得满分」的原规则。
3. 赛季节点（完整形态 / 联盟赛 / 区域赛）由后端下发，带实时剩余天数。
"""
from datetime import date, timedelta

import pytest

from services import scores, season


def _days_ago(n: int) -> str:
    return str(date.today() - timedelta(days=n))


def _nodue(**kw):
    base = {"id": "TEST-NODUE", "title": "无截止日期任务"}
    base.update(kw)
    return base


# ---------------- 分档边界 ----------------

@pytest.mark.parametrize(
    "days,expect",
    [
        (0, 3.0),
        (15, 3.0),
        (16, 2.0),
        (30, 2.0),
        (45, 1.0),
        (60, 0.0),
        (61, -1.0),
        (75, -1.0),
        (76, -2.0),
        (90, -2.0),
        (91, -3.0),
        (None, 0.0),
    ],
)
def test_no_due_tier_boundaries(days, expect):
    assert scores.no_due_tier_bonus(days) == pytest.approx(expect)


# ---------------- 每日累积 ----------------

def test_no_due_open_task_accrues_daily():
    s = scores.task_score(_nodue(id="TEST-NODUE-A", startDate=_days_ago(30), status="进行中"))
    assert s["noDue"] is True
    assert s["dailyPoints"] == pytest.approx(0.6)
    assert s["tierBonus"] == 0.0
    assert s["score"] == pytest.approx(0.6)


def test_no_due_done_within_15_days():
    s = scores.task_score(
        _nodue(id="TEST-NODUE-B", startDate=_days_ago(10), actualFinishDate=str(date.today()))
    )
    assert s["tierBonus"] == pytest.approx(3.0)
    assert s["score"] == pytest.approx(0.2 + 3.0)


def test_no_due_done_60_days_no_bonus():
    s = scores.task_score(
        _nodue(id="TEST-NODUE-C", startDate=_days_ago(60), actualFinishDate=str(date.today()))
    )
    assert s["tierBonus"] == pytest.approx(0.0)
    assert s["score"] == pytest.approx(1.2)


def test_no_due_done_80_days_penalty():
    s = scores.task_score(
        _nodue(id="TEST-NODUE-D", startDate=_days_ago(80), actualFinishDate=str(date.today()))
    )
    assert s["tierBonus"] == pytest.approx(-2.0)
    assert s["score"] == pytest.approx(1.6 - 2.0)


def test_no_due_without_start_date_scores_zero():
    s = scores.task_score(_nodue(id="TEST-NODUE-E", actualFinishDate=str(date.today())))
    assert s["dailyPoints"] == 0.0
    assert s["tierBonus"] == 0.0
    assert s["score"] == 0.0


# ---------------- 有截止日期：原规则不变 ----------------

def test_due_task_keeps_original_rule():
    s = scores.task_score(
        {
            "id": "TEST-DUE",
            "title": "有截止日期任务",
            "startDate": _days_ago(7),
            "dueDate": str(date.today()),
            "actualFinishDate": str(date.today()),
        }
    )
    assert s["noDue"] is False
    assert s["fullScore"] == pytest.approx(0.7)
    assert s["score"] == pytest.approx(0.7)


# ---------------- 赛季节点 ----------------

def test_season_payload_shape():
    payload = season.payload()
    names = [m["name"] for m in payload["milestones"]]
    assert names == ["完整形态", "联盟赛", "区域赛"] or set(names) == {"完整形态", "联盟赛", "区域赛"}
    for m in payload["milestones"]:
        assert isinstance(m["daysLeft"], int)
        assert m["date"][:2] == "20"
        assert m["remainingText"]
        assert 0.0 <= m["progress"] <= 1.0


def test_season_rejects_bad_date():
    with pytest.raises(ValueError):
        season.update("league", "2027-13-45")
    with pytest.raises(ValueError):
        season.update("not-a-milestone", "2027-03-20")