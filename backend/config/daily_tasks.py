"""
每日任务：栏目开关 + 每天可不同的任务清单 + 当日状态（启用 / 完成）+ 跨天未完成备份。

配置：backend/config/daily_tasks.yaml（缺失时回退 .example）
状态：backend/data/daily_state.json

    {
      "version": 4,
      "section": {"enabled": true, "date": "2026-11-29"},   # 栏目开关：每天默认关闭，只认当天
      "days": {                                             # 只保留「今天」，跨天会被清理
        "2026-11-29": {"standup": {"enabled": true, "done": false}}
      },
      "lists": {                                            # 首页面板里直接编辑过的当天清单
        "2026-11-29": [{"id": "local-ab12cd34", "name": "整车电检"}]
      },
      "backlog": [                                          # 跨天未完成的备份，确认完成才删除
        {"taskId": "standup", "name": "每日站会", "owner": "邵明宇", "date": "2026-11-28"}
      ]
    }

任务清单按「天」解析，优先级从高到低：
0. 首页面板里直接编辑过的当天清单（`lists.<日期>`，存在即以此为准）；
1. 配置里的 `days.<日期>`：当天专用清单（可以写空列表表示当天没有任务）；
2. `source: feishu` 且配置了多维表格：从飞书表里筛「日期 = 今天」的记录；
3. `source: local`（默认）：`tasks` 里 weekdays 命中今天的条目。
飞书读取失败一律回退到下一条，绝不让首页报错。

栏目开关：**每天默认关闭**，只有当天人工开启过才显示；过零点自动收起。

跨天规则：每天第一次访问时清理过期日期，其中「启用且未完成」的任务转存 backlog。
"""
import json
import logging
import os
import tempfile
from datetime import date, datetime, time as dtime, timedelta

try:
    import yaml
except ImportError:  # pragma: no cover
    yaml = None

logger = logging.getLogger("daily_tasks")

_BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # backend/
_CONFIG = os.path.join(_BASE, "config", "daily_tasks.yaml")
_EXAMPLE = os.path.join(_BASE, "config", "daily_tasks.example.yaml")
_STATE = os.path.join(_BASE, "data", "daily_state.json")

_KEEP_DAYS = 30
_FEISHU_TTL = 60  # 飞书任务清单缓存秒数
_WEEKDAY_CN = {1: "周一", 2: "周二", 3: "周三", 4: "周四", 5: "周五", 6: "周六", 7: "周日"}

_DEFAULT_SECTION = {"enabled": True, "title": "每日任务"}
_DEFAULT_FEISHU_FIELDS = {
    "date": "日期",
    "name": "任务",
    "owner": "负责人",
    "time": "时间",
    "note": "说明",
    "done": "完成",
}

# 飞书读取缓存：{iso_date: (timestamp, tasks)}
_feishu_cache = {}


# ---------------- 配置 ----------------

def _config_path():
    return _CONFIG if os.path.exists(_CONFIG) else _EXAMPLE


def _normalize_task(t, index, day=None):
    """把一条配置/记录规范成内部结构；无效返回 None。

    支持一层子任务：{"name": "大任务", "children": [{"name": "小任务"}]}。
    子任务 id 默认 `<父id>-sub-序号`。
    """
    if not isinstance(t, dict) or not t.get("name"):
        return None

    weekdays = t.get("weekdays")
    if not isinstance(weekdays, list) or not weekdays:
        weekdays = [1, 2, 3, 4, 5, 6, 7]
    try:
        weekdays = [int(d) for d in weekdays if 1 <= int(d) <= 7]
    except (TypeError, ValueError):
        weekdays = [1, 2, 3, 4, 5, 6, 7]

    tid = t.get("id")
    if not tid:
        tid = f"daily-{day}-{index + 1}" if day else f"daily-{index + 1}"
    tid = str(tid)

    children = []
    raw_children = t.get("children")
    if isinstance(raw_children, list):
        for j, c in enumerate(raw_children):
            if not isinstance(c, dict) or not str(c.get("name") or "").strip():
                continue
            cid = str(c.get("id") or "").strip() or f"{tid}-sub-{j + 1}"
            children.append({"id": cid, "name": str(c["name"]).strip()[:120]})

    return {
        "id": tid,
        "name": str(t["name"]),
        "owner": (str(t.get("owner")) if t.get("owner") else None),
        "time": (str(t.get("time")) if t.get("time") else None),
        "note": (str(t.get("note")) if t.get("note") else None),
        "weekdays": weekdays,
        "children": children,
    }


def _read_config():
    """读取并规范化配置；任何异常都回退到空配置。"""
    empty = {"section": dict(_DEFAULT_SECTION), "source": "local", "feishu": {}, "tasks": [], "days": {}}
    if yaml is None:
        logger.error("未安装 PyYAML，无法读取每日任务配置")
        return empty

    path = _config_path()
    try:
        with open(path, encoding="utf-8") as f:
            raw = yaml.safe_load(f) or {}
    except Exception as e:
        logger.error("读取每日任务配置失败（%s）: %s", path, e)
        return empty
    if not isinstance(raw, dict):
        return empty

    section = raw.get("section") if isinstance(raw.get("section"), dict) else {}
    merged_section = {
        "enabled": bool(section.get("enabled", True)),
        "title": str(section.get("title") or _DEFAULT_SECTION["title"]),
    }

    source = str(raw.get("source") or "local").strip().lower()
    if source not in ("local", "feishu"):
        source = "local"

    feishu_raw = raw.get("feishu") if isinstance(raw.get("feishu"), dict) else {}
    fields = dict(_DEFAULT_FEISHU_FIELDS)
    if isinstance(feishu_raw.get("fields"), dict):
        fields.update({k: v for k, v in feishu_raw["fields"].items() if v})
    feishu = {
        "app_token": str(feishu_raw.get("app_token") or ""),
        "table_id": str(feishu_raw.get("table_id") or ""),
        "fields": fields,
    }

    tasks = []
    for i, t in enumerate(raw.get("tasks") or []):
        item = _normalize_task(t, i)
        if item:
            tasks.append(item)

    days = {}
    days_raw = raw.get("days")
    if isinstance(days_raw, dict):
        for key, items in days_raw.items():
            try:
                iso = date.fromisoformat(str(key)).isoformat()
            except (ValueError, TypeError):
                logger.warning("每日任务 days 里的日期无效，已忽略: %s", key)
                continue
            if not isinstance(items, list):
                continue
            bucket = []
            for i, t in enumerate(items):
                item = _normalize_task(t, i, day=iso)
                if item:
                    bucket.append(item)
            days[iso] = bucket

    return {"section": merged_section, "source": source, "feishu": feishu, "tasks": tasks, "days": days}


# ---------------- 飞书来源（预留，可后续完善表结构映射） ----------------

def _as_text(v):
    if v is None:
        return None
    if isinstance(v, str):
        return v.strip() or None
    if isinstance(v, (int, float)):
        return str(v)
    if isinstance(v, list):
        parts = []
        for seg in v:
            if isinstance(seg, dict):
                parts.append(str(seg.get("text") or seg.get("name") or "").strip())
            else:
                parts.append(str(seg).strip())
        text = "".join(p for p in parts if p)
        return text or None
    if isinstance(v, dict):
        return _as_text(v.get("text") or v.get("name") or v.get("value"))
    return str(v)


def _as_date(v):
    """飞书日期字段可能是毫秒时间戳（int）或字符串，统一成 date。"""
    if v is None or v == "":
        return None
    if isinstance(v, (int, float)):
        try:
            return datetime.fromtimestamp(float(v) / 1000).date()
        except (ValueError, OSError):
            return None
    if isinstance(v, list) and v:
        return _as_date(v[0])
    if isinstance(v, dict):
        return _as_date(v.get("value") or v.get("text"))
    text = str(v).strip()
    for sep in ("T", " "):
        if sep in text:
            text = text.split(sep)[0]
    try:
        return date.fromisoformat(text)
    except ValueError:
        return None


def _load_from_feishu(day):
    """从飞书多维表格读取当天任务；未配置/失败返回 None（由调用方回退）。"""
    import time as _time

    cfg = _read_config()
    fs = cfg["feishu"]
    if not (fs.get("app_token") and fs.get("table_id")):
        return None

    iso = day.isoformat()
    cached = _feishu_cache.get(iso)
    if cached and _time.time() - cached[0] < _FEISHU_TTL:
        return cached[1]

    app_id = os.environ.get("FEISHU_APP_ID", "").strip()
    app_secret = os.environ.get("FEISHU_APP_SECRET", "").strip()
    if not (app_id and app_secret):
        logger.info("每日任务来源=feishu，但未配置 FEISHU_APP_ID/SECRET，回退本地配置")
        return None

    try:
        from services.feishu.bitable import list_records
        from services.feishu.client import FeishuClient

        client = FeishuClient(app_id, app_secret)
        records = list_records(client, fs["app_token"], fs["table_id"], max_pages=5)
    except Exception as e:
        logger.warning("每日任务读取飞书失败，回退本地配置: %s", e)
        return None

    f = fs["fields"]
    out = []
    for i, rec in enumerate(records):
        fields = rec.get("fields") if isinstance(rec, dict) else None
        if not isinstance(fields, dict):
            continue
        rec_date = _as_date(fields.get(f["date"]))
        if rec_date != day:
            continue
        name = _as_text(fields.get(f["name"]))
        if not name:
            continue
        out.append(
            {
                "id": "feishu-" + str(rec.get("record_id") or i),
                "name": name,
                "owner": _as_text(fields.get(f["owner"])),
                "time": _as_text(fields.get(f["time"])),
                "note": _as_text(fields.get(f["note"])),
                "weekdays": [1, 2, 3, 4, 5, 6, 7],
            }
        )

    _feishu_cache[iso] = (_time.time(), out)
    return out


def load_tasks(day=None):
    """解析某一天的任务清单（见模块开头的优先级说明）。"""
    day = day or date.today()
    iso = day.isoformat()

    # 0) 首页面板里直接编辑过的当天清单（最高优先级）
    state = _load_state()
    edited = (state.get("lists") or {}).get(iso)
    if isinstance(edited, list):
        return edited

    cfg = _read_config()

    # 1) 配置里的当天专用清单
    if iso in cfg["days"]:
        return cfg["days"][iso]

    # 2) 飞书来源
    if cfg["source"] == "feishu":
        feishu_tasks = _load_from_feishu(day)
        if feishu_tasks is not None:
            return feishu_tasks

    # 3) 本地按星期匹配
    wd = day.isoweekday()
    return [t for t in cfg["tasks"] if wd in t["weekdays"]]


def all_config_tasks():
    """配置里出现过的全部任务（含各日期专用清单），用于回填 backlog 名称。"""
    cfg = _read_config()
    merged = {t["id"]: t for t in cfg["tasks"]}
    for items in cfg["days"].values():
        for t in items:
            merged.setdefault(t["id"], t)
    return merged


# ---------------- 状态读写 ----------------

def _empty_state():
    return {"version": 4, "section": {}, "days": {}, "lists": {}, "backlog": []}


def _clean_day(tasks):
    clean = {}
    if not isinstance(tasks, dict):
        return clean
    for tid, v in tasks.items():
        if isinstance(v, bool):
            clean[tid] = {"enabled": v, "done": False}
        elif isinstance(v, dict):
            clean[tid] = {"enabled": bool(v.get("enabled")), "done": bool(v.get("done"))}
    return clean


def _normalize_state(raw):
    """兼容 v3 / v2 / 旧格式 {date: {id: bool}}。"""
    if not isinstance(raw, dict):
        return _empty_state()

    if "days" in raw or "backlog" in raw or "section" in raw or "lists" in raw:
        days = raw.get("days") if isinstance(raw.get("days"), dict) else {}
        backlog = raw.get("backlog") if isinstance(raw.get("backlog"), list) else []
        section = raw.get("section") if isinstance(raw.get("section"), dict) else {}
        lists_raw = raw.get("lists") if isinstance(raw.get("lists"), dict) else {}
        lists = {}
        for d, items in lists_raw.items():
            if isinstance(items, list):
                cleaned = [t for t in (_normalize_task(x, i, d) for i, x in enumerate(items)) if t]
                lists[str(d)] = cleaned
        return {
            "version": 4,
            "section": {
                "enabled": bool(section.get("enabled", False)),
                "date": str(section.get("date") or ""),
            },
            "days": {d: _clean_day(v) for d, v in days.items()},
            "lists": lists,
            "backlog": [b for b in backlog if isinstance(b, dict)],
        }

    return {
        "version": 4,
        "section": {},
        "days": {d: _clean_day(v) for d, v in raw.items()},
        "lists": {},
        "backlog": [],
    }


def _load_state():
    try:
        with open(_STATE, encoding="utf-8") as f:
            return _normalize_state(json.load(f))
    except FileNotFoundError:
        return _empty_state()
    except Exception as e:
        logger.warning("读取每日任务状态失败（按空状态处理）: %s", e)
        return _empty_state()


def _save_state(state):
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
        logger.error("写入每日任务状态失败: %s", e)
        return False


# ---------------- 跨天清理 + 备份 ----------------

def _sweep(state, today):
    """清理所有早于今天的日期；其中未完成的任务转存 backlog。返回是否发生变化。

    只看顶层任务（子任务的完成态会汇总到父任务，不单独进备份）。
    """
    days = state.get("days") or {}
    backlog = state.get("backlog") or []
    today_iso = today.isoformat()
    existing = {(b.get("date"), b.get("taskId")) for b in backlog}
    changed = False

    for d in sorted(days.keys()):
        if d >= today_iso:
            continue
        try:
            day_tasks = load_tasks(date.fromisoformat(d))
        except Exception:
            day_tasks = []
        overrides = days.get(d) or {}

        for t in day_tasks:
            try:
                view = _task_view(t, overrides)
            except Exception:
                continue
            if view["enabled"] and not view["done"] and (d, t["id"]) not in existing:
                backlog.append(
                    {
                        "taskId": t["id"],
                        "name": t.get("name") or t["id"],
                        "owner": t.get("owner"),
                        "date": d,
                    }
                )
                existing.add((d, t["id"]))
        days.pop(d, None)
        changed = True

    state["days"] = days
    state["backlog"] = backlog
    return changed


def _prune_days(state, today):
    cutoff = (today - timedelta(days=_KEEP_DAYS)).isoformat()
    days = state.get("days") or {}
    for d in [k for k in days if isinstance(k, str) and k < cutoff]:
        days.pop(d, None)
    lists = state.get("lists") or {}
    for d in [k for k in lists if isinstance(k, str) and k < cutoff]:
        lists.pop(d, None)
    return state


# ---------------- 对外视图 ----------------

def section_state(day=None):
    """栏目开关：**每天默认关闭**，只有当天手动开启过才显示。

    状态文件里存 {"enabled": bool, "date": "YYYY-MM-DD"}；
    记录日期不是今天时视为关闭——所以过零点后自动收起，需要人工重新开启。
    """
    day = day or date.today()
    cfg = _read_config()["section"]
    state = _load_state()
    sec = state.get("section") or {}
    enabled = bool(sec.get("enabled")) and sec.get("date") == day.isoformat()
    return {"enabled": enabled, "title": cfg["title"], "source": _read_config()["source"], "date": day.isoformat()}


def set_section(enabled, day=None):
    """持久化栏目开关（记录到当天的日期）。"""
    day = day or date.today()
    state = _load_state()
    state["section"] = {"enabled": bool(enabled), "date": day.isoformat()}
    _save_state(state)
    return section_state(day)


def _task_view(cfg, day_overrides):
    """单条任务视图。

    有子任务时：父任务完成态 = 所有子任务都完成（自动汇总）；
    没有子任务时：看自己的 done 标记。
    """
    override = day_overrides.get(cfg["id"]) or {}
    enabled = bool(override["enabled"]) if "enabled" in override else True

    children = []
    for c in cfg.get("children") or []:
        cdone = bool((day_overrides.get(c["id"]) or {}).get("done"))
        children.append({"id": c["id"], "name": c["name"], "done": cdone})

    if children:
        done = all(c["done"] for c in children)
    else:
        done = bool(override.get("done"))

    return {
        "id": cfg["id"],
        "name": cfg["name"],
        "owner": cfg["owner"],
        "time": cfg["time"],
        "note": cfg["note"],
        "weekdays": cfg["weekdays"],
        "children": children,
        "enabled": enabled,
        "done": done and enabled,
        "source": "manual" if "enabled" in override else "schedule",
        "doneChildren": sum(1 for c in children if c["done"]),
    }


def _end_of_day_ms(today):
    nxt = datetime.combine(today + timedelta(days=1), dtime.min)
    return int(nxt.timestamp() * 1000)


def today_payload(today=None):
    """当天视图：栏目状态 + 任务清单 + 启用/完成 + 未完成备份 + 当日截止时间。"""
    today = today or date.today()
    day = today.isoformat()

    state = _load_state()
    changed = _sweep(state, today)
    state = _prune_days(state, today)
    if changed:
        _save_state(state)

    section = section_state(today)
    cfg_tasks = load_tasks(today)
    overrides = state["days"].get(day) or {}
    tasks = [_task_view(t, overrides) for t in cfg_tasks]

    backlog = sorted(
        (b for b in state["backlog"] if b.get("taskId") and b.get("date")),
        key=lambda b: (b.get("date") or "", b.get("taskId") or ""),
    )
    for b in backlog:
        try:
            b["daysAgo"] = (today - date.fromisoformat(b["date"])).days
        except ValueError:
            b["daysAgo"] = None
        b["key"] = f"{b['date']}:{b['taskId']}"

    return {
        "date": day,
        "weekday": _WEEKDAY_CN.get(today.isoweekday(), ""),
        "weekdayIso": today.isoweekday(),
        "deadline": _end_of_day_ms(today),
        "section": section,
        "enabledCount": sum(1 for x in tasks if x["enabled"]),
        "doneCount": sum(1 for x in tasks if x["done"]),
        "total": len(tasks),
        "tasks": tasks,
        "backlog": backlog,
    }


# ---------------- 写操作 ----------------

def _ensure_day(state, day):
    entry = state["days"].get(day)
    if not isinstance(entry, dict):
        entry = {}
        state["days"][day] = entry
    return entry


def _find_task(task_id, today):
    """按 id 找任务；同时支持子任务 id，返回 (父任务, 子任务或 None)。"""
    for t in load_tasks(today):
        if t["id"] == task_id:
            return t, None
        for c in t.get("children") or []:
            if c["id"] == task_id:
                return t, c
    return None, None


def toggle_task(task_id, today=None):
    """翻转某任务「今日启用」（仅顶层任务）。"""
    today = today or date.today()
    day = today.isoformat()
    cfg, child = _find_task(task_id, today)
    if cfg is None or child is not None:
        raise KeyError(task_id)

    state = _load_state()
    _sweep(state, today)
    entry = _ensure_day(state, day)

    current = _task_view(cfg, entry)
    new_value = not current["enabled"]

    row = entry.get(task_id) or {}
    row["enabled"] = new_value
    if not new_value:
        row["done"] = False
    entry[task_id] = row

    _prune_days(state, today)
    _save_state(state)
    return next(x for x in today_payload(today)["tasks"] if x["id"] == task_id)


def set_done(task_id, done=True, today=None):
    """标记今天某任务「已完成 / 未完成」。

    - 顶层任务带子任务时：整体置为 done 会同步所有子任务；
    - 勾选子任务：父任务完成态自动汇总（全部子任务完成 = 父任务完成）。
    """
    today = today or date.today()
    day = today.isoformat()
    cfg, child = _find_task(task_id, today)
    if cfg is None:
        raise KeyError(task_id)

    state = _load_state()
    _sweep(state, today)
    entry = _ensure_day(state, day)

    if child is not None:
        # 勾选 / 取消某个子任务
        crow = entry.get(child["id"]) or {}
        crow["done"] = bool(done)
        crow.setdefault("enabled", True)
        entry[child["id"]] = crow
        # 父任务 = 所有子任务都完成
        all_done = all(
            bool((entry.get(c["id"]) or {}).get("done")) for c in cfg.get("children") or []
        )
        prow = entry.get(cfg["id"]) or {}
        prow["done"] = all_done
        prow.setdefault("enabled", True)
        entry[cfg["id"]] = prow
    else:
        view = _task_view(cfg, entry)
        if not view["enabled"]:
            raise ValueError("任务今日未启用")
        prow = entry.get(task_id) or {}
        prow["done"] = bool(done)
        prow.setdefault("enabled", True)
        entry[task_id] = prow
        # 同步子任务
        for c in cfg.get("children") or []:
            crow = entry.get(c["id"]) or {}
            crow["done"] = bool(done)
            crow.setdefault("enabled", True)
            entry[c["id"]] = crow

    _prune_days(state, today)
    _save_state(state)
    return next(x for x in today_payload(today)["tasks"] if x["id"] == cfg["id"])


def confirm_backlog(key):
    """确认某条跨天未完成项已完成：从备份中删除。"""
    state = _load_state()
    backlog = state.get("backlog") or []
    rest = [b for b in backlog if f"{b.get('date')}:{b.get('taskId')}" != key]
    if len(rest) == len(backlog):
        raise KeyError(key)
    state["backlog"] = rest
    _save_state(state)
    return True


def set_today_tasks(items, today=None):
    """整体替换「今天」的任务清单（首页面板里直接编辑）。

    items: [{"id"?: str, "name": str}]，name 为空的条目会被忽略。
    items: [{"id"?: str, "name": str, "children"?: [{"id"?: str, "name": str}]}]
        空名称的条目会被忽略；子任务只支持一层。
    已存在的任务保留完成状态；从清单里删掉的任务，其当天状态一并清除。
    没有 id 的新任务自动分配 local-xxxxxxxx。
    """
    import uuid

    today = today or date.today()
    day = today.isoformat()

    cleaned = []
    seen = set()
    for i, it in enumerate(items or []):
        if not isinstance(it, dict):
            continue
        name = str(it.get("name") or "").strip()
        if not name:
            continue
        tid = str(it.get("id") or "").strip()
        if not tid or tid in seen:
            tid = f"local-{uuid.uuid4().hex[:8]}"
        seen.add(tid)

        children = []
        raw_children = it.get("children")
        if isinstance(raw_children, list):
            for j, c in enumerate(raw_children):
                if not isinstance(c, dict):
                    continue
                cname = str(c.get("name") or "").strip()
                if not cname:
                    continue
                cid = str(c.get("id") or "").strip()
                if not cid or cid in seen:
                    cid = f"{tid}-sub-{uuid.uuid4().hex[:6]}"
                seen.add(cid)
                children.append({"id": cid, "name": cname[:120]})

        cleaned.append(
            {
                "id": tid,
                "name": name[:120],
                "owner": None,
                "time": None,
                "note": None,
                "weekdays": [1, 2, 3, 4, 5, 6, 7],
                "children": children,
            }
        )

    state = _load_state()
    lists = state.get("lists") or {}
    lists[day] = cleaned
    state["lists"] = lists

    # 清掉已被删除任务当天残留的状态
    entry = state["days"].get(day)
    if isinstance(entry, dict):
        for tid in list(entry.keys()):
            if tid not in seen:
                entry.pop(tid, None)
        if not entry:
            state["days"].pop(day, None)

    _prune_days(state, today)
    _save_state(state)
    return today_payload(today)