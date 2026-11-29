import { useEffect, useState } from 'react'
import { AlertTriangle, Check, Flag, Pencil, X } from 'lucide-react'
import type { Milestone } from '../types'
import { fmtDate } from '../lib/format'
import { milestoneProgress } from '../lib/progress'
import { seasonStart } from '../config/season'
import { useCountUp } from '../lib/useCountUp'
import ProgressBar from './ProgressBar'

interface CountdownRowProps {
  milestones: Milestone[]
  /** 保存某个比赛节点的新日期；不传则卡片只读（不会出现编辑按钮） */
  onSaveDate?: (id: string, date: string) => Promise<void>
}

interface Remain {
  days: number
  hours: number
  minutes: number
  seconds: number
}

/** 精确剩余时间（到里程碑当天 0 点） */
function remaining(iso: string): Remain {
  const [y, m, d] = iso.split('-').map(Number)
  const target = new Date(y, (m || 1) - 1, d || 1).getTime()
  const diff = Math.max(0, target - Date.now())
  return {
    days: Math.floor(diff / 86400000),
    hours: Math.floor((diff % 86400000) / 3600000),
    minutes: Math.floor((diff % 3600000) / 60000),
    seconds: Math.floor((diff % 60000) / 1000)
  }
}

const pad = (n: number) => String(n).padStart(2, '0')

function MilestoneCard({
  m,
  i,
  onSaveDate
}: {
  m: Milestone
  i: number
  onSaveDate?: (id: string, date: string) => Promise<void>
}) {
  const [now, setNow] = useState(() => Date.now())
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(m.date)
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState('')

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])

  // 父组件刷新（改完日期后后端重算）时，编辑框跟着更新
  useEffect(() => {
    setDraft(m.date)
  }, [m.date])

  const overdue = m.daysLeft < 0
  const r = remaining(m.date)
  const days = useCountUp(overdue ? 0 : r.days)
  const [dh, dm, ds] = [pad(r.hours), pad(r.minutes), pad(r.seconds)]

  const save = async () => {
    if (!onSaveDate) return
    if (!/^\d{4}-\d{2}-\d{2}$/.test(draft)) {
      setErr('日期格式需要 YYYY-MM-DD')
      return
    }
    setSaving(true)
    setErr('')
    try {
      await onSaveDate(m.id, draft)
      setEditing(false)
    } catch {
      setErr('保存失败，请重试')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div
      className={`panel hud-frame p-4 flex flex-col items-center gap-1.5 pulse-slow anim-enter ${
        overdue ? 'border-red-500/50' : ''
      }`}
      style={{ animationDelay: `${i * 90}ms` }}
    >
      <div className="flex items-center gap-2">
        <span className="panel-title">{m.name}</span>
        <Flag size={14} className={overdue ? 'text-red-400' : 'text-accent-bright'} />
      </div>

      {overdue ? (
        <span className="text-3xl font-bold text-red-400 num-mono leading-none pulse-soft flex items-center gap-1.5">
          <AlertTriangle size={26} className="rm-blink-icon" />
          已超期
        </span>
      ) : (
        <>
          <div className="flex items-baseline gap-1.5">
            <span className="text-6xl font-bold text-accent-bright num-mono leading-none glow-num">
              {days}
            </span>
            <span className="text-[12px] tracking-[0.2em] text-base-300">天</span>
          </div>
          <div className="num-mono text-xl font-bold text-accent-bright tracking-[0.18em] flex items-center gap-1.5 pulse-soft">
            <span className="text-[11px] text-base-400">剩余</span>
            {dh}:{dm}:
            <span key={ds} className="tick-pop">
              {ds}
            </span>
          </div>
        </>
      )}

      {/* 赛季进度条：≤7 天黄闪 / ≤3 天红闪 / 超时全红频闪 */}
      <ProgressBar
        progress={milestoneProgress(m.date, seasonStart)}
        height={7}
        showLabel={false}
        className="w-full mt-1"
      />

      {editing ? (
        <div className="flex items-center gap-1">
          <input
            type="date"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className="bg-base-800 border border-base-600 rounded px-1 py-0.5 text-[12px] num-mono text-gray-100"
          />
          <button
            onClick={save}
            disabled={saving}
            title="保存（剩余时间会立刻重算）"
            className="flex items-center px-1.5 py-0.5 rounded border border-accent-dim/50 bg-accent-faint text-accent-bright clickable disabled:opacity-50"
          >
            <Check size={12} />
          </button>
          <button
            onClick={() => {
              setEditing(false)
              setDraft(m.date)
              setErr('')
            }}
            title="取消"
            className="flex items-center px-1.5 py-0.5 rounded border border-base-600 text-base-300 clickable"
          >
            <X size={12} />
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-1">
          <span className="num-mono text-[13px] text-base-300">
            {fmtDate(m.date)} · {m.note || '截止'}
          </span>
          {onSaveDate && (
            <button
              onClick={() => {
                setDraft(m.date)
                setEditing(true)
              }}
              title="调整日期，剩余时间随之变化"
              className="text-base-400 hover:text-accent-bright clickable"
            >
              <Pencil size={11} />
            </button>
          )}
        </div>
      )}
      {err && <span className="text-[10px] text-red-400">{err}</span>}
    </div>
  )
}

export default function CountdownRow({ milestones, onSaveDate }: CountdownRowProps) {
  if (!milestones || milestones.length === 0) return null
  return (
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
      {milestones.map((m, i) => (
        <MilestoneCard key={m.id} m={m} i={i} onSaveDate={onSaveDate} />
      ))}
    </div>
  )
}