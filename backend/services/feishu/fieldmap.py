"""
列名解析：把配置里的字段名对到飞书表的实际列名。

先精确匹配 `FEISHU_FIELDS`；对不上的再用关键词兜底（同义列名往往只差几个字，
比如「任务是什么（通俗详细写，严禁用ai）」vs「任务名称」）。
同一个列不会被两个字段重复占用，避免串列。
"""
import logging

logger = logging.getLogger("fieldmap")

# 每个逻辑字段的候选关键词，按优先级从具体到宽泛排列
KEYWORDS = {
    "id": ["编号", "任务编号", "序号", "ID"],
    "title": ["任务名称", "任务标题", "任务是什么", "任务内容", "标题", "任务"],
    "overdue": ["是否延期", "是否逾期", "延期"],
    "actual_finish_date": ["实际完成日期", "实际完成时间", "实际完成", "完成日期"],
    "latest_update": ["最新进展记录", "最新进展", "进展记录", "最新状态"],
    "priority": ["重要紧急程度", "重要紧急", "紧急程度", "优先级"],
    "group": ["组别", "所属组", "组"],
    "robot": ["兵种", "机器人", "机型"],
    "owner": ["任务执行人", "执行人", "负责人", "责任人"],
    "due_date": ["预计完成日期", "计划完成日期", "截止日期", "计划完成", "截止"],
    "start_date": ["开始日期", "启动日期", "开始时间", "开始"],
    "dependency": ["依赖任务", "前置任务", "依赖"],
    "blocked": ["阻塞", "卡点"],
    "status": ["进展", "状态"],
    "latest_update_time": ["最近更新时间", "最后更新时间", "更新时间"],
    "history": ["进展历史", "更新历史", "历史记录"],
}


def resolve(columns, wanted):
    """返回 (实际映射 {key: 列名}, 无法解析的 key 列表)。"""
    cols = [c for c in columns if isinstance(c, str) and c]
    used = set()
    mapping = {}
    unresolved = []

    # 第一轮：精确匹配
    for key, name in (wanted or {}).items():
        if name and name in cols and name not in used:
            mapping[key] = name
            used.add(name)

    # 第二轮：关键词兜底
    for key, name in (wanted or {}).items():
        if key in mapping:
            continue
        hit = None
        for kw in KEYWORDS.get(key, []):
            cands = [c for c in cols if kw in c and c not in used]
            if cands:
                hit = min(cands, key=len)
                break
        if hit:
            mapping[key] = hit
            used.add(hit)
        elif name:
            unresolved.append(key)

    return mapping, unresolved


def diff_against(wanted, mapping):
    """配置名与最终映射不一致的字段，用于日志/诊断。"""
    changed = {}
    for key, name in (wanted or {}).items():
        got = mapping.get(key)
        if got and got != name:
            changed[key] = {"configured": name, "actual": got}
    return changed