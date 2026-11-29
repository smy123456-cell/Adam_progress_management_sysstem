import { useEffect, useMemo, useState } from 'react'
import { useData } from '../store'
import CountdownRow from '../components/CountdownRow'
import DailyTasks from '../components/DailyTasks'
import ScoreBoard from '../components/ScoreBoard'
import SuperUrgent from '../components/SuperUrgent'
import TomorrowPanel from '../components/TomorrowPanel'
import UrgentMatrix from '../components/UrgentMatrix'
import TaskDrawer from '../components/TaskDrawer'
import TaskFeed from '../components/TaskFeed'
import UncheckedTicker from '../components/UncheckedTicker'
import { daysUntil } from '../lib/format'
import { seasonMilestones } from '../config/season'
import { api } from '../api/client'
import type { Milestone, SeasonPayload, Task } from '../types'

export default function Dashboard() {
  const { dashboard, tasks, loading } = useData()
  const [selected, setSelected] = useState<Task | null>(null)
  const [season, setSeason] = useState<SeasonPayload | null>(null)

  // 赛季节点改由后端下发：日期在界面上可改，改完剩余天数立刻重算
  useEffect(() => {
    let alive = true
    api
      .season()
      .then((s) => {
        if (alive) setSeason(s)
      })
      .catch(() => {
        /* 拿不到就用前端默认值兜底 */
      })
    return () => {
      alive = false
    }
  }, [])

  const saveSeasonDate = async (id: string, date: string) => {
    const next = await api.setSeasonDate(id, date)
    setSeason(next)
  }

  // 过滤掉已停滞 / 已完成的任务（只展示进行中的安排）
  const activeTasks = useMemo(
    () =>
      tasks.filter((t) => {
        const s = t.status || ''
        if (s.includes('完成') || s.includes('停滞') || s.includes('停止')) return false
        return true
      }),
    [tasks]
  )
  const timeline = useMemo(() => (dashboard?.timeline ?? []).filter((t) => activeTasks.includes(t)), [dashboard, activeTasks])

  // 任务动态：按"活跃度"排序（有最新进展 > 紧急 > 延期 > 未完成 > 表格顺序），
  // 让飞书里刚更新/推进的任务浮到动态前部，而不是固定取表格前 40 条。
  const feed = useMemo(() => {
    const score = (t: Task, i: number): number => {
      let s = 0
      if (t.latestUpdate) s += 100 // 有最新进展：正在推进
      if (t.priority === 'super_urgent' || t.priority === 'important_urgent') s += 40
      if (t.overdue) s += 20
      if (t.blocked) s += 10
      if (!t.actualFinishDate) s += 10
      return s + (activeTasks.length - i) / 1e6 // 保持表格顺序稳定兜底
    }
    return activeTasks
      .map((t, i) => ({ t, i }))
      .sort((a, b) => score(b.t, b.i) - score(a.t, a.i))
      .map((x) => x.t)
      .slice(0, 40)
  }, [activeTasks])
  const milestones = useMemo<Milestone[]>(() => {
    const fromApi = season?.milestones
    if (fromApi && fromApi.length > 0) {
      return fromApi.map((m) => ({
        id: m.id,
        name: m.name,
        date: m.date,
        daysLeft: m.daysLeft,
        overdue: m.overdue,
        note: m.note
      }))
    }
    // 后端不可用时回落到前端常量（保持大屏不空）
    return seasonMilestones.map((m) => ({
      id: m.id,
      name: m.name,
      date: m.date,
      daysLeft: daysUntil(m.date),
      overdue: daysUntil(m.date) < 0,
      note: m.note
    }))
  }, [season])

  return (
    <div className="p-5 space-y-4 max-w-[1500px]">
      {loading && tasks.length === 0 && (
        <div className="text-[11px] text-base-400 num-mono pulse-soft">加载中…</div>
      )}

      {/* 今日未打卡名单：倒计时上方，黑色醒目滚动 */}
      <UncheckedTicker />

      <CountdownRow milestones={milestones} onSaveDate={saveSeasonDate} />

      {/* 明日最紧急：红色频闪 + 可直接编写（可开关） */}
      <div className="anim-enter-slow" style={{ animationDelay: '80ms' }}>
        <TomorrowPanel />
      </div>

      {/* 任务动态：页面主角，横贯全宽，40 条横向滚动（按活跃度排序） */}
      <TaskFeed onOpen={setSelected} feed={feed} />

      {/* 左：超级紧急（任务明细，按兵种分组）| 右：兵种 × 组别矩阵（分布） */}
      <div className="grid grid-cols-1 xl:grid-cols-5 gap-4 items-start">
        <div className="xl:col-span-2 anim-enter-slow" style={{ animationDelay: '100ms' }}>
          <SuperUrgent onOpen={setSelected} />
        </div>
        <div className="xl:col-span-3 anim-enter-slow" style={{ animationDelay: '140ms' }}>
          <UrgentMatrix onOpen={setSelected} />
        </div>
      </div>

      {/* 个人得分（每日任务不计分） */}
      <div className="anim-enter-slow" style={{ animationDelay: '160ms' }}>
        <ScoreBoard />
      </div>

      {/* 每日任务：清单 + 今日是否启用（可点击切换） */}
      <div className="anim-enter-slow" style={{ animationDelay: '180ms' }}>
        <DailyTasks />
      </div>

      <TaskDrawer task={selected} onClose={() => setSelected(null)} />
    </div>
  )
}
