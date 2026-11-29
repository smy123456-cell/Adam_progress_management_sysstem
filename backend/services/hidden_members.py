"""
成员隐藏名单（只影响本系统显示，不动飞书）。

backend/data/hidden_members.json:
    {"names": ["张三", "李四"]}

规则：
- 被隐藏的成员不再出现在「成员」页、个人得分榜、任何人员列表里；
- 他们名下的任务如果还有别的执行人，分数只算给剩下的执行人；
- 如果一个任务的所有执行人都被隐藏，这个任务归到「未指定」继续统计，
  保证「个人总分 = 兵种总分 = 技术组总分 = 任务得分之和」始终成立；
- 飞书里新增的任务/执行人照常同步进来，默认可见；想隐藏再点删除即可。
"""
import json
import logging
import os
import tempfile

logger = logging.getLogger("hidden_members")

_BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # backend/
_STATE = os.path.join(_BASE, "data", "hidden_members.json")
MAX_NAME_LEN = 40


def _load():
    try:
        with open(_STATE, encoding="utf-8") as f:
            raw = json.load(f)
        names = raw.get("names") if isinstance(raw, dict) else None
        if isinstance(names, list):
            return [str(n).strip() for n in names if str(n or "").strip()]
        return []
    except FileNotFoundError:
        return []
    except Exception as e:
        logger.warning("读取隐藏成员失败（按空处理）: %s", e)
        return []


def _save(names):
    try:
        os.makedirs(os.path.dirname(_STATE), exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=os.path.dirname(_STATE), suffix=".tmp")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                json.dump({"names": sorted(set(names))}, f, ensure_ascii=False, indent=2)
            os.replace(tmp, _STATE)
        finally:
            if os.path.exists(tmp):
                os.remove(tmp)
        return True
    except Exception as e:
        logger.error("写入隐藏成员失败: %s", e)
        return False


def hidden_names():
    return set(_load())


def is_hidden(name):
    return str(name or "").strip() in hidden_names()


def hide(name):
    name = str(name or "").strip()[:MAX_NAME_LEN]
    if not name:
        raise ValueError("名字不能为空")
    names = _load()
    if name not in names:
        names.append(name)
        _save(names)
    return names


def unhide(name):
    name = str(name or "").strip()
    names = _load()
    rest = [n for n in names if n != name]
    if len(rest) == len(names):
        raise KeyError(name)
    _save(rest)
    return rest


def filter_owners(names):
    """从执行人列表里剔除被隐藏的，返回 (可见列表)。"""
    hidden = hidden_names()
    return [n for n in (names or []) if str(n).strip() and str(n).strip() not in hidden]


def mask_task(task):
    """把任务里被隐藏的执行人摘掉（返回副本，不动原始飞书数据）。

    - ownerNames / ownerCount 只保留可见的；
    - 若原主执行人被隐藏，换成第一个可见的；一个都不剩就置空（显示为「未指定」）。
    """
    names = task.get("ownerNames")
    if not isinstance(names, list) or not names:
        one = task.get("ownerName")
        names = [one] if one else []
    visible = filter_owners(names)

    if len(visible) == len([n for n in names if str(n or "").strip()]):
        return task  # 没有隐藏的人，原样返回

    item = dict(task)
    item["ownerNames"] = visible
    item["ownerCount"] = max(1, len(visible))
    if not visible:
        item["ownerName"] = None
        item["ownerId"] = None
        item["ownerAvatarUrl"] = None
    elif task.get("ownerName") not in visible:
        item["ownerName"] = visible[0]
        item["ownerId"] = None
        item["ownerAvatarUrl"] = None
    return item