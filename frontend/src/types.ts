export type Group = '算法' | '电控' | '机械' | '运营'
export type Robot = '重装' | '步兵' | '哨兵' | '雷达' | '飞镖' | '无人机'
export type Priority = 'super_urgent' | 'important_urgent' | 'important' | 'normal'

export interface Task {
  id: string
  title: string
  group?: Group
  robot?: Robot | null
  ownerId?: string
  ownerName?: string
  ownerAvatarUrl?: string
  dueDate?: string
  /** 计划开始日期（计分用：周期 = 开始 → 截止） */
  startDate?: string
  actualFinishDate?: string
  overdue: boolean
  overdueDays?: number
  priority: Priority
  latestUpdate?: string
  latestUpdateTime?: string
  daysSinceUpdate?: number
  dependency?: string
  blocked?: boolean
  status?: string
  history?: TaskUpdate[]
  /* ---------- 计分字段（后端 /api/tasks 附带） ---------- */
  /** 任务周期天数 */
  cycleDays?: number
  /** 周期是否按默认值估算（缺开始日期） */
  cycleEstimated?: boolean
  /** 满分 = 周期天数 × 0.1 */
  fullScore?: number
  /** 当前得分：完成=满分；未完成超时=负扣分；未完成未超时=0 */
  score?: number
  scoreState?: 'done' | 'overdue' | 'open'
  /** 超时天数（未完成的逾期天数，仅用于显示） */
  penaltyDays?: number
  /** 完成时的延期天数（计分依据：满分 − 0.3 × 该值） */
  finishOverdueDays?: number | null
  /** 已完成但缺「实际完成日期」：暂不计分 */
  finishDateMissing?: boolean
  /** 多人执行任务的全部执行人（按人数均分计分） */
  ownerNames?: string[]
  ownerCount?: number
  /* ---------- 系统内可控状态（后端 task_overrides） ---------- */
  statusKind?: TaskStatusKind
  statusLabel?: string
  /** true 表示状态被系统人工覆盖，不再跟随飞书 */
  statusOverridden?: boolean
  /** 飞书字段推导出的原始状态（用于「恢复默认」提示） */
  statusDerived?: TaskStatusKind
}

export type TaskStatusKind = 'not_started' | 'in_progress' | 'done'

export const TASK_STATUS_LABEL: Record<TaskStatusKind, string> = {
  not_started: '未开始',
  in_progress: '进行中',
  done: '已完成'
}

/** 个人得分榜里的单条任务 */
export interface ScoreTask {
  id: string
  title: string
  group?: string | null
  robot?: string | null
  dueDate?: string | null
  cycleDays: number
  fullScore: number
  score: number
  scoreState: 'done' | 'overdue' | 'open'
  penaltyDays: number
}

export interface ScorePerson {
  rank: number
  userName: string
  userId?: string | null
  group?: string | null
  avatarUrl?: string | null
  score: number
  /** 任务计分原始分 / 手动加减分 */
  baseScore?: number
  adjust?: number
  doneCount: number
  overdueCount: number
  openCount: number
  totalCount: number
  tasks: ScoreTask[]
}

/** 兵种维度的一行：该兵种全部任务的得分之和 */
export interface ScoreRobotRow {
  /** null 表示「未指定」，不参与名次 */
  rank: number | null
  robot: string
  owner?: string | null
  score: number
  taskCount: number
  doneCount: number
  overdueCount: number
  openCount: number
  topOwners: { userName: string; taskCount: number }[]
}

/** 技术组维度的一行：组内人员个人得分之和 */
export interface ScoreGroupRow {
  rank: number | null
  group: string
  score: number
  personCount: number
  taskCount: number
  doneCount: number
  overdueCount: number
  members: { userName: string; score: number; taskCount: number }[]
}

interface ScoreScope<T> {
  rows: T[]
  totals: { score: number; count: number; tasks: number; done: number; overdue: number }
}

export interface ScoresPayload {
  updatedAt: string
  constants: { pointPerDay: number; penaltyPerDay: number; defaultCycleDays: number }
  /** 积分基线：清零后从 startedAt 起重新计分，已排除 baselinedCount 项历史完成 */
  baseline?: { startedAt: string | null; baselinedCount: number }
  /** 已完成但缺完成日期、暂不计分的任务 */
  pendingDate?: { count: number; fullScore: number; hint: string }
  person: ScoreScope<ScorePerson>
  robot: ScoreScope<ScoreRobotRow>
  group: ScoreScope<ScoreGroupRow>
}

/** 得分增长曲线（/api/scores/trend） */
export type ScoreScopeKey = 'person' | 'robot' | 'group'
export type ScorePeriodKey = 'day' | 'week' | 'month'

export interface ScoreTrendPayload {
  scope: ScoreScopeKey
  period: ScorePeriodKey
  periodLabel: string
  /** X 轴标签 */
  points: string[]
  dates: string[]
  series: { name: string; color: string; values: number[] }[]
}

export interface TaskUpdate {
  time?: string
  text?: string
}

export interface Milestone {
  id: string
  name: string
  date: string
  daysLeft: number
  overdue: boolean
  note?: string
}

/** 赛季节点（来自后端 /api/season，日期可在界面直接调整） */
export interface SeasonMilestone {
  id: string
  name: string
  date: string
  note?: string
  daysLeft: number
  overdue: boolean
  /** 人话版剩余时间："还有 118 天" / "已过 3 天" */
  remainingText: string
  /** 赛季进度 0~1（seasonStart → 该节点） */
  progress: number
  /** true = 用户改过日期，不是默认值 */
  custom?: boolean
}

export interface SeasonPayload {
  seasonStart: string
  today: string
  milestones: SeasonMilestone[]
  constants?: {
    defaultMilestones: { id: string; name: string; date: string; note?: string }[]
  }
}

export interface MatrixCell {
  total: number
  overdue: number
}

export interface MatrixRow {
  robot: Robot | null
  cells: Record<Group, MatrixCell>
}

export interface TrendPoint {
  date: string
  done: number
  cum: number
}

export interface Dashboard {
  counts: {
    total: number
    done: number
    overdue: number
    critical: number
    blocked: number
    stale: number
    dueSoon: number
  }
  highlights: Task[]
  timeline: Task[]
  matrix: MatrixRow[]
  trend: TrendPoint[]
}

export interface GroupSummary {
  group: Group
  total: number
  overdue: number
  critical: number
  blocked: number
  stale: number
}

export interface RobotSummary {
  robot: Robot | 'none'
  total: number
  done: number
  overdue: number
  critical: number
  blocked: number
  stale: number
  dueSoon: number
}

export interface WorktimePerson {
  userId: string
  userName: string
  group?: string
  avatarUrl?: string
  weekMinutes: number
  monthMinutes: number
}

/** 成员卡片里的单个任务得分明细 */
export interface MemberTaskScore {
  id: string
  title: string
  group?: string | null
  robot?: string | null
  dueDate?: string | null
  /** 本人分到的分数（多人任务已均分） */
  score: number
  /** 该任务总得分 */
  taskScore: number
  fullScore: number
  scoreState: 'done' | 'overdue' | 'open'
  ownerCount: number
  /** 清零基线里的历史任务，不参与新积分 */
  baselined?: boolean
}

/** 成员（来自任务执行人，不再是工时表） */
export interface PeopleSummary {
  userId?: string | null
  userName: string
  group?: string | null
  avatarUrl?: string | null
  /** 得分（多人任务已按人数均分，含手动加减分） */
  score: number
  /** 任务计分部分的原始分（不含手动加减） */
  baseScore?: number
  /** 手动加减分（可正可负） */
  adjust?: number
  totalTasks: number
  activeTasks: number
  doneTasks: number
  overdueTasks: number
  /** 得分明细：每个任务贡献了多少分 */
  tasks?: MemberTaskScore[]
  /** 兼容旧字段，已不再使用 */
  weekMinutes?: number
  monthMinutes?: number
}

export interface PeoplePayload {
  total: number
  members: PeopleSummary[]
  /** 已被隐藏（仅在系统内不显示）的成员姓名 */
  hidden: string[]
}

export interface Health {
  status: string
  version: string
  dataSource: 'mock' | 'feishu'
  data_source?: 'mock' | 'feishu'
  feishu: 'ok' | 'degraded'
  last_success_sync?: string | null
  cache_age?: number | null
  stale: boolean
  timestamp: string
}

/** 每日任务（backend/config/daily_tasks.yaml） */
/** 每日任务的子任务（一层） */
export interface DailySubTask {
  id: string
  name: string
  done: boolean
}

export interface DailyTask {
  id: string
  name: string
  owner?: string | null
  /** 建议执行时间，如 09:00 */
  time?: string | null
  note?: string | null
  /** ISO 星期：1=周一 … 7=周日 */
  weekdays: number[]
  /** 子任务（大任务下分小任务）；父任务完成态 = 子任务全完成 */
  children: DailySubTask[]
  /** 已完成的子任务数 */
  doneChildren?: number
  /** 今日是否启用 */
  enabled: boolean
  /** 今日是否已完成（只有启用的任务才有完成态） */
  done: boolean
  /** schedule=按 weekdays 排班；manual=今日人工覆盖 */
  source: 'manual' | 'schedule'
}

/** 跨天未完成的备份项（确认完成后才消失） */
export interface DailyBacklogItem {
  key: string
  taskId: string
  name: string
  owner?: string | null
  /** 未完成那天（YYYY-MM-DD） */
  date: string
  daysAgo?: number | null
}

export interface DailyTasksPayload {
  date: string
  weekday: string
  weekdayIso: number
  /** 当日 24:00 的时间戳（ms），前端据此算当日倒计时 */
  deadline: number
  /** 栏目级开关与标题 */
  section: { enabled: boolean; title: string; source: string }
  enabledCount: number
  doneCount: number
  total: number
  tasks: DailyTask[]
  backlog: DailyBacklogItem[]
}

/** 「明日最紧急」栏目 */
export interface TomorrowItem {
  id: string
  title: string
  ownerName?: string | null
  ownerAvatarUrl?: string | null
  group?: string | null
  robot?: string | null
  dueDate?: string | null
  priority?: Priority
  priorityLabel: string
  overdue: boolean
  overdueDays?: number | null
  statusLabel?: string | null
}

export interface TomorrowPayload {
  section: { enabled: boolean; title: string }
  /** 栏目里手写的内容 */
  note: string
  noteUpdatedAt?: string | null
  digest: {
    date: string
    /** true = 明天没有到期任务，回退显示当前逾期 */
    fallback: boolean
    total: number
    items: TomorrowItem[]
  }
}

/** 统一队伍配置（GET /api/meta，来源 backend/config/team.yaml） */
export interface TeamMeta {
  teamName: string
  groups: string[]
  robots: string[]
  groupAliases: Record<string, string>
  robotAliases: Record<string, string | null>
  /** 兵种 -> 进度负责人（team.yaml 的 robot_owners；null = 明确暂无） */
  robotOwners?: Record<string, string | null>
  /** 组别 -> 进度负责人（team.yaml 的 group_owners；null = 明确暂无） */
  groupOwners?: Record<string, string | null>
  /** 总进度负责人（team.yaml 的 total_owners） */
  totalOwners?: string[]
  priorityLabels: Record<string, string>
}
