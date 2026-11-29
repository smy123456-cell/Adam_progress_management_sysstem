import { Flag, Link2, NotebookText } from 'lucide-react'
import type { Task } from '../types'
import Avatar from './Avatar'
import ProgressBar from './ProgressBar'
import TaskStatusControl from './TaskStatusControl'
import { GroupBadge, OverdueBadge, PriorityBadge, RobotBadge, StaleBadge, BlockedBadge } from './Badge'
import { daysUntil, fmtDate } from '../lib/format'
import { taskProgress } from '../lib/progress'

interface TaskCardProps {
  task: Task
  onOpen: (task: Task) => void
}

/** 距截止越近底色越暖：0=正常 1=≤10天 2=≤7天(黄) 3=≤3天(红) 4=已逾期(深红)
 *  底色保持静态，闪烁只由进度条负责，避免"卡片红闪但进度条是黄的"这种矛盾。 */
function urgencyOf(task: Task): { level: number; days: number | null } {
  const days = task.dueDate ? daysUntil(task.dueDate) : null
  if (task.overdue || (days !== null && days < 0)) return { level: 4, days: days ?? -1 }
  if (days === null) return { level: 0, days: null }
  if (days <= 3) return { level: 3, days }
  if (days <= 7) return { level: 2, days }
  if (days <= 10) return { level: 1, days }
  return { level: 0, days }
}

const URGENCY_STYLE: Record<number, React.CSSProperties> = {
  0: {},
  1: { background: 'rgba(245,158,11,.04)' },
  2: { background: 'rgba(245,158,11,.10)' },
  3: { background: 'rgba(239,68,68,.10)' },
  4: { background: 'rgba(239,68,68,.20)' }
}

export default function TaskCard({ task, onOpen }: TaskCardProps) {
  const { level } = urgencyOf(task)
  const style = URGENCY_STYLE[level]
  const progress = taskProgress(task)
  return (
    <div
      onClick={() => onOpen(task)}
      style={style}
      className="panel clickable p-3 flex flex-col gap-2 hover:bg-base-800 card-lift"
    >
      <div className="flex items-center gap-2 flex-wrap">
        <span className="num-mono text-[11px] text-accent-bright font-semibold">{task.id}</span>
        {/* 分值：已完成全额计入，未完成显示"完成可得" */}
        {typeof task.fullScore === 'number' && (
          <span
            title={
              `周期 ${task.cycleDays ?? '-'} 天${task.cycleEstimated ? '（估算）' : ''} · 满分 ${task.fullScore.toFixed(2)}` +
              (task.scoreState === 'done' ? ' · 已完成，全额计入' : ' · 完成后计入')
            }
            className={`num-mono text-[9px] font-bold px-1 py-0.5 rounded border ${
              task.scoreState === 'done'
                ? 'text-emerald-600 border-emerald-500/40 bg-emerald-500/10'
                : 'text-base-400 border-base-600 bg-base-800'
            }`}
          >
            {task.scoreState === 'done'
              ? `+${(task.score ?? 0).toFixed(2)}`
              : `可得 ${task.fullScore.toFixed(2)}`}
          </span>
        )}
        <GroupBadge group={task.group} />
        <RobotBadge robot={task.robot} />
        <div className="ml-auto flex items-center gap-1.5">
          <PriorityBadge priority={task.priority} />
          {task.blocked && <BlockedBadge />}
          {task.overdue && <OverdueBadge days={task.overdueDays} />}
          {!task.overdue && task.daysSinceUpdate !== undefined && task.daysSinceUpdate >= 3 && (
            <StaleBadge days={task.daysSinceUpdate} />
          )}
        </div>
      </div>

      <p className="text-[15px] font-semibold leading-snug text-gray-100 line-clamp-2">{task.title}</p>

      {/* 时间进度条：≤7 天黄闪 / ≤3 天红闪 / 超时全红频闪 + 警告图标 */}
      <ProgressBar progress={progress} height={9} />

      {task.latestUpdate && (
        <div className="bg-base-800 rounded px-2 py-1.5 border border-base-600">
          <div className="flex items-center gap-1 text-[9px] text-base-400 tracking-[0.15em] uppercase mb-0.5">
            <NotebookText size={10} />
            最新进展
            {task.latestUpdateTime && (
              <span className="num-mono ml-auto">
                {task.latestUpdateTime.replace('T', ' ').slice(5, 16)}
              </span>
            )}
          </div>
          <p className="text-[11px] text-gray-400 leading-snug line-clamp-2">{task.latestUpdate}</p>
        </div>
      )}

      <div className="flex items-center gap-3 text-[10px] text-base-300 pt-3">
        <span className="flex items-center gap-1">
          <Avatar name={task.ownerName} url={task.ownerAvatarUrl} size={16} />
          {task.ownerName || '未指定'}
        </span>
        {task.dependency && (
          <span className="flex items-center gap-1 truncate max-w-[120px]">
            <Link2 size={11} className="text-base-400" />
            {task.dependency}
          </span>
        )}
        {/* 状态可在系统内直接切换：未开始 / 进行中 / 已完成 */}
        <TaskStatusControl task={task} compact className="ml-auto" />
        <span className="flex items-center gap-1.5 num-mono text-[15px] font-bold text-gray-100">
          <Flag size={15} className="text-gray-300" />
          {task.dueDate ? fmtDate(task.dueDate) : '--'}
        </span>
      </div>
    </div>
  )
}
