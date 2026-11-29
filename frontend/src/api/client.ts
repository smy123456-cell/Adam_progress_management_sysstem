import type {
  DailyTasksPayload,
  Dashboard,
  GroupSummary,
  Health,
  PeoplePayload,
  RobotSummary,
  ScoresPayload,
  ScorePeriodKey,
  SeasonPayload,
  ScoreScopeKey,
  ScoreTrendPayload,
  Task,
  TaskStatusKind,
  TeamMeta,
  TomorrowPayload,
  WorktimePerson
} from '../types'

/** 统一 API 错误：携带 HTTP 状态码（0 = 网络/超时） */
export class ApiError extends Error {
  readonly status: number
  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

/** 默认请求超时：15s（防止飞书慢接口挂住页面） */
export const DEFAULT_TIMEOUT_MS = 15_000

interface GetOptions {
  signal?: AbortSignal
  timeoutMs?: number
}

export async function get<T>(path: string, opts?: GetOptions): Promise<T> {
  return request<T>(path, { method: 'GET', headers: { Accept: 'application/json' } }, opts)
}

/** POST JSON；用于每日任务「今日启用」这类低风险开关 */
export async function post<T>(path: string, body?: unknown, opts?: GetOptions): Promise<T> {
  return request<T>(
    path,
    {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    },
    opts
  )
}

async function request<T>(path: string, init: RequestInit, opts?: GetOptions): Promise<T> {
  const ctrl = new AbortController()
  const timeout = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const timer = setTimeout(() => ctrl.abort(), timeout)
  const signal = opts?.signal ?? ctrl.signal
  try {
    const res = await fetch(path, { ...init, signal })
    if (!res.ok) {
      throw new ApiError(`API ${path} -> ${res.status}`, res.status)
    }
    return res.json() as Promise<T>
  } catch (e) {
    if (e instanceof ApiError) throw e
    if (e instanceof DOMException && e.name === 'AbortError') {
      throw new ApiError(`API ${path} 请求超时（${timeout}ms）`, 0)
    }
    throw new ApiError(`API ${path} 网络错误`, 0)
  } finally {
    clearTimeout(timer)
  }
}

export const api = {
  tasks: () => get<Task[]>('/api/tasks'),
  tomorrow: () => get<TomorrowPayload>('/api/tomorrow'),
  setTomorrowSection: (enabled: boolean) =>
    post<TomorrowPayload & { status: string }>('/api/tomorrow/section', { enabled }),
  setTomorrowNote: (text: string) =>
    post<TomorrowPayload & { status: string }>('/api/tomorrow/note', { text }),
  setTaskStatus: (id: string, status: TaskStatusKind | null) =>
    post<{ status: string; task: Task }>(`/api/tasks/${encodeURIComponent(id)}/status`, { status }),
  scores: () => get<ScoresPayload>('/api/scores'),
  /** 赛季节点（完整形态/联盟赛/区域赛）与实时剩余天数 */
  season: () => get<SeasonPayload>('/api/season'),
  /** 调整某个比赛节点的日期，返回重算后的剩余时间 */
  setSeasonDate: (id: string, date: string) =>
    post<SeasonPayload & { status: string }>('/api/season', { id, date }),
  scoreTrend: (scope: ScoreScopeKey, period: ScorePeriodKey) =>
    get<ScoreTrendPayload>(`/api/scores/trend?scope=${scope}&period=${period}`),
  dashboard: () => get<Dashboard>('/api/dashboard'),
  groups: () => get<GroupSummary[]>('/api/groups'),
  robots: () => get<RobotSummary[]>('/api/robots'),
  worktime: (range: 'week' | 'month' = 'week') =>
    get<WorktimePerson[]>(`/api/worktime/leaderboard?range=${range}`),
  unchecked: () =>
    get<{ names: string[]; date: string }>('/api/worktime/unchecked'),
  faceCheckin: () =>
    get<{ names: string[]; date: string }>('/api/attendance/face-checkin'),
  people: () => get<PeoplePayload>('/api/people'),
  hideMember: (name: string) =>
    post<PeoplePayload & { status: string }>('/api/people/hide', { name }),
  unhideMember: (name: string) =>
    post<PeoplePayload & { status: string }>('/api/people/unhide', { name }),
  adjustMember: (name: string, delta: number) =>
    post<PeoplePayload & { status: string; delta: number }>('/api/people/adjust', { name, delta }),
  resetMemberAdjust: (name: string) =>
    post<PeoplePayload & { status: string; delta: number }>('/api/people/adjust/reset', { name }),
  dailyTasks: () => get<DailyTasksPayload>('/api/daily-tasks'),
  setDailySection: (enabled: boolean) =>
    post<DailyTasksPayload & { status: string }>('/api/daily-tasks/section', { enabled }),
  saveDailyTasks: (
    tasks: { id?: string; name: string; children?: { id?: string; name: string }[] }[]
  ) => post<DailyTasksPayload & { status: string }>('/api/daily-tasks/tasks', { tasks }),
  toggleDailyTask: (id: string) =>
    post<DailyTasksPayload & { status: string }>(`/api/daily-tasks/${encodeURIComponent(id)}/toggle`),
  setDailyDone: (id: string, done: boolean) =>
    post<DailyTasksPayload & { status: string }>(`/api/daily-tasks/${encodeURIComponent(id)}/done`, {
      done
    }),
  confirmDailyBacklog: (key: string) =>
    post<DailyTasksPayload & { status: string }>(
      `/api/daily-tasks/backlog/${encodeURIComponent(key)}/confirm`
    ),
  health: () => get<Health>('/api/health'),
  meta: () => get<TeamMeta>('/api/meta')
}
