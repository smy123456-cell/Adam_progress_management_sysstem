import { useState } from 'react'
import { Circle, CircleDot, CircleCheck } from 'lucide-react'
import { useData } from '../store'
import { TASK_STATUS_LABEL, type Task, type TaskStatusKind } from '../types'

const SEGMENTS: { key: TaskStatusKind; Icon: typeof Circle; on: string; off: string }[] = [
  {
    key: 'not_started',
    Icon: Circle,
    on: 'bg-base-600/70 text-gray-100 border-base-500',
    off: 'border-base-600 text-base-400 hover:text-gray-300'
  },
  {
    key: 'in_progress',
    Icon: CircleDot,
    on: 'bg-accent-faint text-accent-bright border-accent-dim',
    off: 'border-base-600 text-base-400 hover:text-gray-300'
  },
  {
    key: 'done',
    Icon: CircleCheck,
    on: 'bg-emerald-500/20 text-emerald-600 border-emerald-500/50',
    off: 'border-base-600 text-base-400 hover:text-gray-300'
  }
]

/**
 * 任务状态切换：未开始 / 进行中 / 已完成。
 *
 * 点击后写入 backend/data/task_overrides.json，优先级高于飞书字段，
 * 并会连带影响面板统计与个人得分；再点当前档位可恢复飞书原值。
 */
export default function TaskStatusControl({
  task,
  compact = false,
  className = ''
}: {
  task: Task
  compact?: boolean
  className?: string
}) {
  const { setTaskStatus } = useData()
  const [busy, setBusy] = useState(false)
  const current = task.statusKind ?? 'in_progress'

  const pick = async (key: TaskStatusKind, e: React.MouseEvent) => {
    e.stopPropagation()
    e.preventDefault()
    if (busy) return
    setBusy(true)
    try {
      // 再点当前档：清除覆盖，回到飞书原值
      await setTaskStatus(task.id, current === key && task.statusOverridden ? null : key)
    } finally {
      setBusy(false)
    }
  }

  const size = compact ? 9 : 11
  const pad = compact ? 'px-1 py-0.5' : 'px-2 py-1'
  const text = compact ? 'text-[9px]' : 'text-[11px]'

  return (
    <span
      className={`inline-flex items-center rounded border border-base-600 overflow-hidden shrink-0 ${className}`}
      title={
        task.statusOverridden
          ? `系统内手动设置为「${TASK_STATUS_LABEL[current]}」（再点一次恢复飞书原值 ${TASK_STATUS_LABEL[task.statusDerived ?? 'in_progress']}）`
          : `当前「${TASK_STATUS_LABEL[current]}」（来自飞书），点击可修改`
      }
    >
      {SEGMENTS.map(({ key, Icon, on, off }, i) => {
        const active = current === key
        return (
          <button
            key={key}
            onClick={(e) => pick(key, e)}
            disabled={busy}
            className={`flex items-center gap-0.5 ${pad} ${text} font-bold transition-colors ${compact ? '' : 'gap-1'} ${
              active ? on : off
            } ${i > 0 ? 'border-l border-base-600' : ''} ${busy ? 'opacity-50' : 'clickable'}`}
          >
            <Icon size={size} />
            {!compact && TASK_STATUS_LABEL[key]}
          </button>
        )
      })}
    </span>
  )
}