import type { Task, TeamMeta } from '../types'
import { GROUPS, ROBOTS } from '../config/constants'
import { daysUntil } from './format'

/** 矩阵单元格状态：配色只有三种——已完成（蓝）/ 即将超时（黄）/ 超时（红）；normal 表示不紧急、不染色 */
export type CellLevel = 'done' | 'soon' | 'overdue' | 'normal'

export interface RobotGroup {
  robot: string
  tasks: Task[]
  /** 该兵种的进度负责人 */
  owner: string | null
  /** 负责人来自 team.yaml 配置（false 表示从任务里推断） */
  fromConfig: boolean
}

export interface MatrixCellData {
  total: number
  /** 已完成数（蓝色） */
  done: number
  /** 即将超时数（黄色，≤7 天到期） */
  soon: number
  overdue: number
  /** 该组合内的超紧急任务（按截止日期升序） */
  urgent: Task[]
  /** 组内最早截止日期还剩几天（无截止日期为 null） */
  minDaysLeft: number | null
  /** 单元格状态：以最严重的为准（超时 > 即将超时 > 已完成） */
  level: CellLevel
}

export interface UrgentMatrixRow {
  robot: string
  cells: Record<string, MatrixCellData>
  total: number
  urgentCount: number
  /** 该兵种下的延期任务总数（行头黄/红频闪依据） */
  overdueCount: number
  /** 该兵种下的已完成任务数（蓝色） */
  doneCount: number
  owner: string | null
  ownerFromConfig: boolean
}

export interface UrgentMatrixData {
  rows: UrgentMatrixRow[]
  columns: string[]
  /** 每列任务总数（底部合计行） */
  totals: Record<string, number>
  /** 每列延期任务数（列头黄/红频闪依据） */
  overdueTotals: Record<string, number>
  /** 每个组别（列）的进度负责人 */
  columnOwners: Record<string, { owner: string | null; fromConfig: boolean }>
  /** 总进度负责人（team.yaml 的 total_owners） */
  totalOwners: string[]
  totalTasks: number
  urgentTotal: number
  /** 是否处于「无超紧急任务、回退显示重要紧急+延期」状态 */
  fallback: boolean
}

/** 兵种别名归一：null 表示该叫法禁用（视为未指定） */
export function canonicalRobot(
  robot: string | null | undefined,
  aliases: Record<string, string | null> = {}
): string {
  if (!robot) return '未指定'
  const mapped = aliases[robot]
  if (mapped === null) return '未指定'
  return mapped || robot
}

/** 组别别名归一：空值视为「未指定」 */
export function canonicalGroup(
  group: string | null | undefined,
  aliases: Record<string, string> = {}
): string {
  if (!group) return '未指定'
  return aliases[group] || group
}

/**
 * 选出「超级紧急」任务：优先取 priority=super_urgent；
 * 一条都没有时回退到「重要紧急 + 已延期」，保证大屏不空。
 */
export function pickUrgentTasks(tasks: Task[]): { list: Task[]; fallback: boolean } {
  const active = tasks.filter((t) => {
    if (t.statusKind === 'done') return false
    const s = t.status || ''
    return !(s.includes('完成') || s.includes('停滞') || s.includes('停止'))
  })
  const superList = active.filter((t) => t.priority === 'super_urgent')
  if (superList.length > 0) return { list: superList, fallback: false }
  return {
    list: active.filter((t) => t.priority === 'important_urgent' && t.overdue),
    fallback: true
  }
}

/**
 * 按兵种分组，并给出每组的进度负责人：
 * 1. team.yaml 的 robot_owners 显式配置优先；
 * 2. 未配置时取该兵种内任务最多的负责人（并列取截止更早那个任务的人）。
 * 兵种顺序按 team.yaml 的 robots，未指定排最后，未知兵种追加到末尾。
 */
export function groupUrgentByRobot(tasks: Task[], meta: TeamMeta | null): RobotGroup[] {
  const { list } = pickUrgentTasks(tasks)
  const aliases = meta?.robotAliases ?? {}

  const buckets = new Map<string, Task[]>()
  for (const t of list) {
    const key = canonicalRobot(t.robot, aliases)
    const arr = buckets.get(key)
    if (arr) arr.push(t)
    else buckets.set(key, [t])
  }

  const order = [...(meta?.robots?.length ? meta.robots : ROBOTS), '未指定']
  const keys = [
    ...order.filter((r) => buckets.has(r)),
    ...[...buckets.keys()].filter((k) => !order.includes(k))
  ]

  const configured = meta?.robotOwners ?? {}

  return keys.map((robot) => {
    const arr = buckets.get(robot) ?? []
    // 组内按截止日期升序（最紧的在前），无截止的排最后
    const sorted = [...arr].sort((a, b) =>
      (a.dueDate || '9999-99-99').localeCompare(b.dueDate || '9999-99-99')
    )
    // team.yaml 里显式配置优先（null 表示明确"暂无"，不再推断）
    const hasFixed = Object.prototype.hasOwnProperty.call(configured, robot)
    const fromConfig = hasFixed
    let owner: string | null = hasFixed ? (configured[robot] || null) : null
    if (!hasFixed) {
      const counts = new Map<string, number>()
      for (const t of sorted) {
        if (!t.ownerName) continue
        counts.set(t.ownerName, (counts.get(t.ownerName) ?? 0) + 1)
      }
      let best: string | null = null
      let bestN = 0
      for (const [name, n] of counts) {
        if (n > bestN) {
          best = name
          bestN = n
        }
      }
      owner = best
    }
    return { robot, tasks: sorted, owner, fromConfig }
  })
}

/** 组件用的一步到位入口：分组结果 + 总数 + 是否处于回退模式 */
export function urgentOverview(
  tasks: Task[],
  meta: TeamMeta | null
): { groups: RobotGroup[]; total: number; fallback: boolean } {
  const { list, fallback } = pickUrgentTasks(tasks)
  return { groups: groupUrgentByRobot(tasks, meta), total: list.length, fallback }
}

/** 剩余天数 -> 单元格状态：<0 超时（红）/ ≤7 即将超时（黄）/ 其它正常 */
export function levelFromDays(days: number | null): CellLevel {
  if (days === null) return 'normal'
  if (days < 0) return 'overdue'
  if (days <= SOON_DAYS) return 'soon'
  return 'normal'
}

/** 「即将超时」的窗口：距截止 ≤7 天算黄色 */
export const SOON_DAYS = 7

/** 延期数量 -> 行/列头的频闪档次：≥3 红闪，≥2 黄闪，其余不闪 */
export function overdueBlinkOf(count: number): '' | 'mx-blink-amber' | 'urgent-blink' {
  if (count >= 3) return 'urgent-blink'
  if (count >= 2) return 'mx-blink-amber'
  return ''
}

/** 一组任务的时间紧急度：以最早截止的那条为准（全部无截止则视为正常） */
export function cellLevelOf(tasks: Task[]): { level: CellLevel; minDaysLeft: number | null } {
  let minDays: number | null = null
  for (const t of tasks) {
    if (!t.dueDate) continue
    const d = daysUntil(t.dueDate)
    if (minDays === null || d < minDays) minDays = d
  }
  return { level: levelFromDays(minDays), minDaysLeft: minDays }
}

/**
 * 兵种 × 组别 矩阵（超级紧急与兵种矩阵的合并视图）：
 * - 行：兵种（team.yaml 的 robots，末尾追加未指定），行头带进度负责人；
 * - 列：组别（team.yaml 的 groups，末尾追加未指定）；
 * - 单元格：该组合的任务总数、已延期数、其中的超紧急任务列表（按截止日期升序）。
 * 兵种/组别取值都先经 team.yaml 的别名归一。
 */
export function buildUrgentMatrix(
  tasks: Task[],
  meta: TeamMeta | null,
  hiddenNames: string[] = []
): UrgentMatrixData {
  const robotAliases = meta?.robotAliases ?? {}
  const groupAliases = meta?.groupAliases ?? {}
  const { list: urgentList, fallback } = pickUrgentTasks(tasks)
  const urgentIds = new Set(urgentList.map((t) => t.id))
  const hidden = new Set(hiddenNames)

  // 已完成的任务也要进矩阵（蓝色），所以只排除「停滞/停止」和「执行人整组被隐藏」的任务
  const active = tasks.filter((t) => {
    const s = t.status || ''
    if (s.includes('停滞') || s.includes('停止')) return false
    const owners = (t.ownerNames?.length ? t.ownerNames : [t.ownerName]).filter(Boolean) as string[]
    if (owners.length > 0 && owners.every((n) => hidden.has(n))) return false
    return true
  })
  const doneOf = (t: Task): boolean =>
    t.statusKind === 'done' || Boolean(t.actualFinishDate) || (t.status || '').includes('完成')

  const canonGroup = (g: string | null | undefined): string => canonicalGroup(g, groupAliases)

  const baseRobots = meta?.robots?.length ? meta.robots : ROBOTS
  const baseGroups = meta?.groups?.length ? meta.groups : GROUPS

  const seenRobots = new Set(active.map((t) => canonicalRobot(t.robot, robotAliases)))
  const seenGroups = new Set(active.map((t) => canonGroup(t.group)))

  // 行/列都只保留**真的有任务**的兵种与组别：空的行列不再占位（2026-11 需求）
  const columns = [
    ...baseGroups.filter((g) => seenGroups.has(g)),
    ...[...seenGroups].filter((g) => !baseGroups.includes(g) && g !== '未指定'),
    ...(seenGroups.has('未指定') ? ['未指定'] : [])
  ]
  const robots = [
    ...baseRobots.filter((r) => seenRobots.has(r)),
    ...[...seenRobots].filter((r) => !baseRobots.includes(r) && r !== '未指定'),
    ...(seenRobots.has('未指定') ? ['未指定'] : [])
  ]

  const owners = robotOwnerMap(active, meta)

  const emptyCell = (): MatrixCellData => ({
    total: 0,
    done: 0,
    soon: 0,
    overdue: 0,
    urgent: [],
    minDaysLeft: null,
    level: 'normal'
  })
  const rowMap = new Map<string, Map<string, MatrixCellData>>()
  for (const robot of robots) {
    const m = new Map<string, MatrixCellData>()
    for (const g of columns) m.set(g, emptyCell())
    rowMap.set(robot, m)
  }

  for (const t of active) {
    const robot = canonicalRobot(t.robot, robotAliases)
    const group = canonGroup(t.group)
    const row = rowMap.get(robot)
    if (!row) continue
    const cell = row.get(group)
    if (!cell) continue
    cell.total += 1
    if (doneOf(t)) {
      cell.done += 1
    } else if (t.overdue) {
      cell.overdue += 1
    } else if (t.dueDate && daysUntil(t.dueDate) <= SOON_DAYS) {
      cell.soon += 1
    }
    if (urgentIds.has(t.id)) cell.urgent.push(t)
    if (t.dueDate) {
      const d = daysUntil(t.dueDate)
      if (cell.minDaysLeft === null || d < cell.minDaysLeft) cell.minDaysLeft = d
    }
  }

  for (const row of rowMap.values()) {
    for (const cell of row.values()) {
      cell.urgent.sort((a, b) =>
        (a.dueDate || '9999-99-99').localeCompare(b.dueDate || '9999-99-99')
      )
      cell.level =
        cell.overdue > 0
          ? 'overdue'
          : cell.soon > 0
            ? 'soon'
            : cell.total > 0 && cell.done === cell.total
              ? 'done'
              : levelFromDays(cell.minDaysLeft)
    }
  }

  const rows: UrgentMatrixRow[] = robots.map((robot) => {
    const cells: Record<string, MatrixCellData> = {}
    let total = 0
    let urgentCount = 0
    let overdueCount = 0
    let doneCount = 0
    for (const g of columns) {
      const cell = rowMap.get(robot)!.get(g)!
      cells[g] = cell
      total += cell.total
      urgentCount += cell.urgent.length
      overdueCount += cell.overdue
      doneCount += cell.done
    }
    const owner = owners.get(robot) ?? { owner: null, fromConfig: false }
    return {
      robot,
      cells,
      total,
      urgentCount,
      overdueCount,
      doneCount,
      owner: owner.owner,
      ownerFromConfig: owner.fromConfig
    }
  })

  const totals: Record<string, number> = {}
  const overdueTotals: Record<string, number> = {}
  for (const g of columns) {
    totals[g] = rows.reduce((s, r) => s + r.cells[g].total, 0)
    overdueTotals[g] = rows.reduce((s, r) => s + r.cells[g].overdue, 0)
  }

  // 列头（组别）的进度负责人
  const groupOwners = groupOwnerMap(active, meta)
  const columnOwners: Record<string, OwnerInfo> = {}
  for (const g of columns) {
    columnOwners[g] = groupOwners.get(g) ?? { owner: null, fromConfig: false }
  }

  return {
    rows,
    columns,
    totals,
    overdueTotals,
    columnOwners,
    totalOwners: Array.isArray(meta?.totalOwners) ? meta!.totalOwners : [],
    totalTasks: active.length,
    urgentTotal: urgentList.length,
    fallback
  }
}

type OwnerInfo = { owner: string | null; fromConfig: boolean }

/**
 * 通用：按某个维度（兵种 / 组别）汇总进度负责人。
 * 1. team.yaml 显式配置优先；值为 null 表示明确「暂无负责人」，不会再自动推断；
 * 2. 没配置的 key 才回退到「该维度下全部进行中任务里出现最多的负责人」。
 */
function ownersBy(
  tasks: Task[],
  keyOf: (t: Task) => string,
  configured: Record<string, string | null>,
  baseKeys: string[]
): Map<string, OwnerInfo> {
  const counts = new Map<string, Map<string, number>>()
  for (const t of tasks) {
    const s = t.status || ''
    if (s.includes('完成') || s.includes('停滞') || s.includes('停止')) continue
    if (!t.ownerName) continue
    const key = keyOf(t)
    const m = counts.get(key) ?? new Map<string, number>()
    m.set(t.ownerName, (m.get(t.ownerName) ?? 0) + 1)
    counts.set(key, m)
  }

  const keys = new Set<string>([...baseKeys, '未指定', ...counts.keys()])
  const out = new Map<string, OwnerInfo>()
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(configured, key)) {
      const fixed = configured[key]
      out.set(key, { owner: fixed ? fixed : null, fromConfig: true })
      continue
    }
    const m = counts.get(key)
    let best: string | null = null
    let bestN = 0
    if (m) {
      for (const [name, n] of m) {
        if (n > bestN) {
          best = name
          bestN = n
        }
      }
    }
    out.set(key, { owner: best, fromConfig: false })
  }
  return out
}

/** 兵种 -> 进度负责人（矩阵行头） */
export function robotOwnerMap(tasks: Task[], meta: TeamMeta | null): Map<string, OwnerInfo> {
  const aliases = meta?.robotAliases ?? {}
  return ownersBy(
    tasks,
    (t) => canonicalRobot(t.robot, aliases),
    meta?.robotOwners ?? {},
    meta?.robots ?? ROBOTS
  )
}

/** 组别 -> 进度负责人（矩阵列头） */
export function groupOwnerMap(tasks: Task[], meta: TeamMeta | null): Map<string, OwnerInfo> {
  const aliases = meta?.groupAliases ?? {}
  return ownersBy(
    tasks,
    (t) => canonicalGroup(t.group, aliases),
    meta?.groupOwners ?? {},
    meta?.groups ?? GROUPS
  )
}
