import { AlertTriangle } from 'lucide-react'
import { countdownLabel, type Progress } from '../lib/progress'
import { useNow } from '../lib/useNow'

interface ProgressBarProps {
  progress: Progress
  /** 条高 px，默认 6 */
  height?: number
  /** 是否在右侧显示"还剩 X 天 / 超时 X 天"文字，默认显示 */
  showLabel?: boolean
  /** 覆盖默认文字 */
  label?: string
  className?: string
  /** 覆盖条宽（默认撑满剩余空间） */
  trackWidth?: number | string
}

/**
 * 统一进度条：
 *   正常     蓝色满格比例，不闪
 *   ≤7 天    黄色频闪
 *   ≤3 天    红色频闪
 *   已超时   全红频闪 + 警告图标
 *   已完成   绿色满格
 */
export default function ProgressBar({
  progress,
  height = 6,
  showLabel = true,
  label,
  className = '',
  trackWidth
}: ProgressBarProps) {
  const { level, percent, label: fallback, dueDate } = progress
  const warn = level === 'soon' || level === 'critical' || level === 'overdue'
  // ≤3 天且有截止日期：文案换成实时 时:分:秒 倒计时（共享秒级时钟，不额外开定时器）
  const counting = level === 'critical' && Boolean(dueDate)
  const now = useNow(counting)
  const text =
    label ?? (counting && dueDate ? countdownLabel(dueDate, now) : fallback)

  return (
    <div className={`flex items-center gap-2 min-w-0 ${className}`}>
      <div
        className={`rm-progress-track rm-progress-track-${level} ${trackWidth ? '' : 'flex-1'}`}
        style={{ height, width: trackWidth }}
        role="progressbar"
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={text}
        title={text}
      >
        <div
          className={`rm-progress-fill rm-progress-fill-${level}`}
          style={{ width: `${percent}%` }}
        />
      </div>

      {showLabel && (
        <span
          className={`rm-progress-label rm-progress-label-${level} shrink-0 num-mono text-[10px] font-bold flex items-center gap-0.5 whitespace-nowrap`}
        >
          {warn && (
            <AlertTriangle
              size={11}
              className={level === 'overdue' ? 'rm-blink-icon' : undefined}
            />
          )}
          {text}
        </span>
      )}
    </div>
  )
}
