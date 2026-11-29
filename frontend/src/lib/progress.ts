import type { Task } from '../types'
import { daysUntil } from './format'

/**
 * 进度条满格窗口（天）。
 *
 * 飞书任务表没有"开始日期"字段（只有截止日期），因此无法算真实的起止进度；
 * 这里用一个固定窗口把"还剩多少天"换算成时间进度：
 *   percent = (窗口 - 剩余天数) / 窗口
 * 即剩余 ≥14 天为 0%，今天到期为 100%，超时固定 100%。
 * 需要调整"多早开始涨进度"时只改这一个常量。
 */
export const PROGRESS_WINDOW_DAYS = 14

export type ProgressLevel = 'done' | 'normal' | 'soon' | 'critical' | 'overdue'

export interface Progress {
  level: ProgressLevel
  /** 0-100 */
  percent: number
  daysLeft: number | null
  label: string
  /** 截止日期（ISO），≤3 天时用于算时:分:秒倒计时 */
  dueDate?: string
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))

/**
 * 剩余天数 -> 进度条等级：
 *   > 7 天   normal   正常色，不闪
 *   ≤ 7 天   soon     黄色 + 频闪
 *   ≤ 3 天   critical 红色 + 频闪
 *   < 0 天   overdue  全红 + 频闪 + 警告图标
 * 已完成任务恒为 done（绿色满格，不闪）。
 */
export function levelOf(daysLeft: number | null, done = false): ProgressLevel {
  if (done) return 'done'
  if (daysLeft === null) return 'normal'
  if (daysLeft < 0) return 'overdue'
  if (daysLeft <= 3) return 'critical'
  if (daysLeft <= 7) return 'soon'
  return 'normal'
}

export function percentOf(daysLeft: number | null, done = false): number {
  if (done) return 100
  if (daysLeft === null) return 0
  if (daysLeft < 0) return 100
  const p = ((PROGRESS_WINDOW_DAYS - daysLeft) / PROGRESS_WINDOW_DAYS) * 100
  return clamp(Math.round(p), 0, 100)
}

export function labelOf(daysLeft: number | null, done = false): string {
  if (done) return '已完成'
  if (daysLeft === null) return '无截止'
  if (daysLeft < 0) return `超时 ${-daysLeft} 天`
  if (daysLeft === 0) return '今天截止'
  return `还剩 ${daysLeft} 天`
}

/** 任务进度（已完成的任务按 done 处理，不参与超时告警） */
export function taskProgress(task: Task): Progress {
  const status = task.status || ''
  const done = Boolean(task.actualFinishDate) || status.includes('完成')
  const daysLeft = task.dueDate ? daysUntil(task.dueDate) : null
  return {
    level: levelOf(daysLeft, done),
    percent: percentOf(daysLeft, done),
    daysLeft,
    label: labelOf(daysLeft, done),
    dueDate: task.dueDate
  }
}

/** 里程碑（赛季节点）进度：从赛季起始日到节点日的已过比例 */
export function milestoneProgress(date: string, seasonStart: string): Progress {
  const daysLeft = daysUntil(date)
  const elapsed = -daysUntil(seasonStart)
  const total = elapsed + daysLeft
  const percent =
    daysLeft < 0 ? 100 : total > 0 ? clamp(Math.round((elapsed / total) * 100), 0, 100) : 0
  return {
    level: levelOf(daysLeft),
    percent,
    daysLeft,
    label: labelOf(daysLeft),
    dueDate: date
  }
}

const pad2 = (n: number) => String(n).padStart(2, '0')

/** 目标日 0 点的本地时间戳（与 daysUntil 的日期口径一致） */
function midnightMs(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, (m || 1) - 1, d || 1).getTime()
}

/** 剩余时间格式化为时:分:秒；超过一天时带「X天」前缀，如 `2天 05:31:42` */
export function formatCountdown(iso: string, now: number = Date.now()): string {
  const diff = Math.max(0, midnightMs(iso) - now)
  const days = Math.floor(diff / 86400000)
  const hours = Math.floor((diff % 86400000) / 3600000)
  const minutes = Math.floor((diff % 3600000) / 60000)
  const seconds = Math.floor((diff % 60000) / 1000)
  const hms = `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`
  return days > 0 ? `${days}天 ${hms}` : hms
}

/** 倒计时文案：正常剩余显示「还剩 X天 HH:MM:SS」，已过 0 点则提示今天截止 */
export function countdownLabel(iso: string, now: number = Date.now()): string {
  if (midnightMs(iso) - now <= 0) return '今天截止'
  return `还剩 ${formatCountdown(iso, now)}`
}

/** 当日倒计时等级：>12h 正常 / ≤12h 黄 / ≤6h 红（频闪由调用方决定） */
export type DeadlineLevel = 'normal' | 'soon' | 'critical'

export function deadlineLevel(remainMs: number): DeadlineLevel {
  const hours = remainMs / 3_600_000
  if (hours > 12) return 'normal'
  if (hours > 6) return 'soon'
  return 'critical'
}

/** 毫秒 -> HH:MM:SS（当日倒计时最多 24 小时） */
export function formatHMS(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return `${pad2(h)}:${pad2(m)}:${pad2(s)}`
}
