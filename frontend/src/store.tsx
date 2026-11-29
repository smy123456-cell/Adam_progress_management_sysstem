import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode
} from 'react'
import { api } from './api/client'
import type {
  DailyTasksPayload,
  Dashboard,
  GroupSummary,
  Health,
  PeopleSummary,
  RobotSummary,
  ScoresPayload,
  Task,
  TaskStatusKind,
  TeamMeta,
  TomorrowPayload,
  WorktimePerson
} from './types'

/** 主数据（任务/看板/组别/兵种）刷新间隔：30s（后端有缓存，不直接打飞书） */
export const CORE_REFRESH_MS = 30_000
/** 工时/考勤/值日等扩展数据刷新间隔：5min */
export const EXTRA_REFRESH_MS = 5 * 60_000

interface DataState {
  tasks: Task[]
  dashboard: Dashboard | null
  groups: GroupSummary[]
  robots: RobotSummary[]
  worktimeWeek: WorktimePerson[]
  worktimeMonth: WorktimePerson[]
  people: PeopleSummary[]
  /** 已隐藏的成员（只在系统内不显示，飞书仍有） */
  hiddenMembers: string[]
  /** 从系统隐藏某成员；返回更新后的成员列表 */
  hideMember: (name: string) => Promise<void>
  /** 恢复被隐藏的成员 */
  unhideMember: (name: string) => Promise<void>
  /** 成员手动加减分（累加，0 表示清零） */
  adjustMember: (name: string, delta: number) => Promise<void>
  /** 清零某成员的手动加减分 */
  resetMemberAdjust: (name: string) => Promise<void>
  health: Health | null
  unchecked: string[]
  faceCheckin: string[]
  meta: TeamMeta | null
  /** 个人得分榜（每日任务不计分） */
  scores: ScoresPayload | null
  /** 每日任务（首页「每日任务」一栏），含今日启用状态 */
  dailyTasks: DailyTasksPayload | null
  /** 翻转某条每日任务的「今日启用」 */
  toggleDailyTask: (id: string) => Promise<void>
  /** 开启 / 关闭整个「每日任务」栏目 */
  setDailySection: (enabled: boolean) => Promise<void>
  /** 整体保存今天的每日任务清单（面板里直接编辑，可带子任务） */
  saveDailyTasks: (
    tasks: { id?: string; name: string; children?: { id?: string; name: string }[] }[]
  ) => Promise<void>
  /** 设置任务状态（未开始 / 进行中 / 已完成），null 表示恢复飞书原值 */
  setTaskStatus: (id: string, status: TaskStatusKind | null) => Promise<void>
  /** 「明日最紧急」栏目（含开关与手写内容） */
  tomorrow: TomorrowPayload | null
  setTomorrowSection: (enabled: boolean) => Promise<void>
  setTomorrowNote: (text: string) => Promise<void>
  /** 标记某条每日任务今日完成 / 未完成 */
  setDailyDone: (id: string, done: boolean) => Promise<void>
  /** 确认某条跨天未完成备份已完成（从备份移除） */
  confirmDailyBacklog: (key: string) => Promise<void>
  /** 正在显示缓存数据（飞书不可用 / 数据过期） */
  stale: boolean
  loading: boolean
  error: string | null
  lastRefresh: number
  refresh: () => void
}

const DataContext = createContext<DataState | null>(null)

export function DataProvider({ children }: { children: ReactNode }) {
  const [tasks, setTasks] = useState<Task[]>([])
  const [dashboard, setDashboard] = useState<Dashboard | null>(null)
  const [groups, setGroups] = useState<GroupSummary[]>([])
  const [robots, setRobots] = useState<RobotSummary[]>([])
  const [worktimeWeek, setWorktimeWeek] = useState<WorktimePerson[]>([])
  const [worktimeMonth, setWorktimeMonth] = useState<WorktimePerson[]>([])
  const [people, setPeople] = useState<PeopleSummary[]>([])
  const [hiddenMembers, setHiddenMembers] = useState<string[]>([])
  const [health, setHealth] = useState<Health | null>(null)
  const [unchecked, setUnchecked] = useState<string[]>([])
  const [faceCheckin, setFaceCheckin] = useState<string[]>([])
  const [meta, setMeta] = useState<TeamMeta | null>(null)
  const [scores, setScores] = useState<ScoresPayload | null>(null)
  const [tomorrow, setTomorrow] = useState<TomorrowPayload | null>(null)
  const [dailyTasks, setDailyTasks] = useState<DailyTasksPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  const [lastRefresh, setLastRefresh] = useState(Date.now())

  const refresh = useCallback(() => {
    setLoading(true)
    setTick((t) => t + 1)
  }, [])

  // 核心数据：tasks / dashboard / groups / robots / health / meta / scores
  const loadCore = useCallback(async () => {
    const results = await Promise.allSettled([
      api.tasks(),
      api.dashboard(),
      api.groups(),
      api.robots(),
      api.health(),
      api.meta(),
      api.scores(),
      api.tomorrow()
    ])
    const [t, d, g, r, h, m, sc, tm] = results
    if (t.status === 'fulfilled') setTasks(t.value)
    if (d.status === 'fulfilled') setDashboard(d.value)
    if (g.status === 'fulfilled') setGroups(g.value)
    if (r.status === 'fulfilled') setRobots(r.value)
    if (h.status === 'fulfilled') setHealth(h.value)
    if (m.status === 'fulfilled') setMeta(m.value)
    if (sc.status === 'fulfilled') setScores(sc.value)
    if (tm.status === 'fulfilled') setTomorrow(tm.value)
    const failed = results.filter((x) => x.status === 'rejected')
    if (failed.length) setError(`部分数据加载失败 (${failed.length})，正在显示缓存数据`)
    else setError(null)
  }, [])

  // 扩展数据：工时 / 未打卡 / 人脸打卡 / 成员 / 每日任务
  const loadExtra = useCallback(async () => {
    const results = await Promise.allSettled([
      api.worktime('week'),
      api.worktime('month'),
      api.unchecked(),
      api.faceCheckin(),
      api.people(),
      api.dailyTasks()
    ])
    const [ww, wm, u, fc, p, dt] = results
    if (ww.status === 'fulfilled') setWorktimeWeek(ww.value)
    if (wm.status === 'fulfilled') setWorktimeMonth(wm.value)
    if (u.status === 'fulfilled') setUnchecked(u.value.names ?? [])
    if (fc.status === 'fulfilled') setFaceCheckin(fc.value.names ?? [])
    if (p.status === 'fulfilled') {
      setPeople(p.value.members ?? [])
      setHiddenMembers(p.value.hidden ?? [])
    }
    if (dt.status === 'fulfilled') setDailyTasks(dt.value)
  }, [])

  /** 切换「今日是否启用」：成功即用接口返回的最新视图覆盖本地状态 */
  const toggleDailyTask = useCallback(async (id: string) => {
    try {
      const next = await api.toggleDailyTask(id)
      setDailyTasks(next)
    } catch (e) {
      setError(e instanceof Error ? e.message : '每日任务状态更新失败')
    }
  }, [])

  /** 开启 / 关闭整个「每日任务」栏目 */
  const setDailySection = useCallback(async (enabled: boolean) => {
    try {
      setDailyTasks(await api.setDailySection(enabled))
    } catch (e) {
      setError(e instanceof Error ? e.message : '每日任务栏目开关失败')
    }
  }, [])

  /** 整体保存今天的每日任务清单 */
  const saveDailyTasks = useCallback(
    async (
      items: { id?: string; name: string; children?: { id?: string; name: string }[] }[]
    ) => {
      try {
        setDailyTasks(await api.saveDailyTasks(items))
      } catch (e) {
        setError(e instanceof Error ? e.message : '每日任务保存失败')
      }
    },
    []
  )

  /** 设置任务状态；会连带刷新得分与统计（完成后得分变化） */
  const setTaskStatus = useCallback(async (id: string, status: TaskStatusKind | null) => {
    try {
      const res = await api.setTaskStatus(id, status)
      setTasks((prev) => prev.map((t) => (t.id === id ? { ...t, ...res.task } : t)))
      const [sc, dash] = await Promise.allSettled([api.scores(), api.dashboard()])
      if (sc.status === 'fulfilled') setScores(sc.value)
      if (dash.status === 'fulfilled') setDashboard(dash.value)
    } catch (e) {
      setError(e instanceof Error ? e.message : '任务状态更新失败')
    }
  }, [])

  /** 「明日最紧急」栏目开关与内容 */
  const setTomorrowSection = useCallback(async (enabled: boolean) => {
    try {
      setTomorrow(await api.setTomorrowSection(enabled))
    } catch (e) {
      setError(e instanceof Error ? e.message : '明日最紧急栏目开关失败')
    }
  }, [])

  const setTomorrowNote = useCallback(async (text: string) => {
    try {
      setTomorrow(await api.setTomorrowNote(text))
    } catch (e) {
      setError(e instanceof Error ? e.message : '内容保存失败')
    }
  }, [])

  /** 隐藏 / 恢复成员（只影响本系统显示，飞书不变） */
  const hideMember = useCallback(async (name: string) => {
    try {
      const next = await api.hideMember(name)
      setPeople(next.members ?? [])
      setHiddenMembers(next.hidden ?? [])
      // 个人得分榜也要跟着刷新（隐藏后不再出现）
      const sc = await api.scores()
      setScores(sc)
    } catch (e) {
      setError(e instanceof Error ? e.message : '隐藏成员失败')
    }
  }, [])

  const unhideMember = useCallback(async (name: string) => {
    try {
      const next = await api.unhideMember(name)
      setPeople(next.members ?? [])
      setHiddenMembers(next.hidden ?? [])
      const sc = await api.scores()
      setScores(sc)
    } catch (e) {
      setError(e instanceof Error ? e.message : '恢复成员失败')
    }
  }, [])

  /** 成员手动加减分：同时刷新成员表与得分表 */
  const adjustMember = useCallback(async (name: string, delta: number) => {
    try {
      const next = await api.adjustMember(name, delta)
      setPeople(next.members ?? [])
      setHiddenMembers(next.hidden ?? [])
      setScores(await api.scores())
    } catch (e) {
      setError(e instanceof Error ? e.message : '加减分失败')
    }
  }, [])

  const resetMemberAdjust = useCallback(async (name: string) => {
    try {
      const next = await api.resetMemberAdjust(name)
      setPeople(next.members ?? [])
      setHiddenMembers(next.hidden ?? [])
      setScores(await api.scores())
    } catch (e) {
      setError(e instanceof Error ? e.message : '清零失败')
    }
  }, [])

  /** 标记完成 / 取消完成 */
  const setDailyDone = useCallback(async (id: string, done: boolean) => {
    try {
      const next = await api.setDailyDone(id, done)
      setDailyTasks(next)
    } catch (e) {
      setError(e instanceof Error ? e.message : '每日任务完成状态更新失败')
    }
  }, [])

  /** 确认跨天未完成备份 */
  const confirmDailyBacklog = useCallback(async (key: string) => {
    try {
      const next = await api.confirmDailyBacklog(key)
      setDailyTasks(next)
    } catch (e) {
      setError(e instanceof Error ? e.message : '未完成备份确认失败')
    }
  }, [])

  // 初始 + 手动刷新：全部加载
  useEffect(() => {
    let alive = true
    const run = async () => {
      await loadCore()
      await loadExtra()
      if (!alive) return
      setLoading(false)
      setLastRefresh(Date.now())
    }
    void run()
    return () => {
      alive = false
    }
  }, [tick, loadCore, loadExtra])

  // 主数据周期刷新（30s）+ 扩展数据周期刷新（5min）
  // 标签页隐藏时暂停刷新；恢复可见时立即补一次
  useEffect(() => {
    let hidden = document.hidden

    const coreLoop = () => {
      if (document.hidden) return
      void loadCore()
      setLastRefresh(Date.now())
    }
    const extraLoop = () => {
      if (document.hidden) return
      void loadExtra()
    }
    const coreId = window.setInterval(coreLoop, CORE_REFRESH_MS)
    const extraId = window.setInterval(extraLoop, EXTRA_REFRESH_MS)

    const onVisibility = () => {
      const nowHidden = document.hidden
      const becameVisible = hidden && !nowHidden
      hidden = nowHidden
      if (becameVisible) {
        // 从隐藏恢复到可见：立即刷新一次（定时器休眠期间数据可能过期）
        coreLoop()
        extraLoop()
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      if (coreId !== undefined) window.clearInterval(coreId)
      if (extraId !== undefined) window.clearInterval(extraId)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [loadCore, loadExtra])

  const stale = health?.stale ?? false

  const value = useMemo<DataState>(
    () => ({
      tasks,
      dashboard,
      groups,
      robots,
      worktimeWeek,
      worktimeMonth,
      people,
      hiddenMembers,
      hideMember,
      unhideMember,
      adjustMember,
      resetMemberAdjust,
      health,
      unchecked,
      faceCheckin,
      meta,
      scores,
      dailyTasks,
      toggleDailyTask,
      setDailySection,
      saveDailyTasks,
      setDailyDone,
      confirmDailyBacklog,
      setTaskStatus,
      tomorrow,
      setTomorrowSection,
      setTomorrowNote,
      stale,
      loading,
      error,
      lastRefresh,
      refresh
    }),
    [tasks, dashboard, groups, robots, worktimeWeek, worktimeMonth, people, hiddenMembers, hideMember, unhideMember, adjustMember, resetMemberAdjust, health, unchecked, faceCheckin, meta, scores, dailyTasks, toggleDailyTask, setDailySection, saveDailyTasks, setDailyDone, confirmDailyBacklog, setTaskStatus, tomorrow, setTomorrowSection, setTomorrowNote, stale, loading, error, lastRefresh, refresh]
  )

  return <DataContext.Provider value={value}>{children}</DataContext.Provider>
}

export function useData(): DataState {
  const ctx = useContext(DataContext)
  if (!ctx) throw new Error('useData must be used within DataProvider')
  return ctx
}
