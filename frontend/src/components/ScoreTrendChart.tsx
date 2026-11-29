import { useEffect, useMemo, useState } from 'react'
import { ChevronDown, ChevronUp, LineChart as LineChartIcon } from 'lucide-react'
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts'
import { api } from '../api/client'
import type { ScorePeriodKey, ScoreScopeKey, ScoreTrendPayload } from '../types'

const PERIODS: { key: ScorePeriodKey; label: string; hint: string }[] = [
  { key: 'day', label: '日', hint: '近 14 天' },
  { key: 'week', label: '周', hint: '近 12 周' },
  { key: 'month', label: '月', hint: '近 12 个月' }
]

/** 折叠状态存在浏览器本地，刷新后保持 */
const OPEN_KEY = 'rm-score-trend-open'

function readOpen(): boolean {
  try {
    return localStorage.getItem(OPEN_KEY) !== '0'
  } catch {
    return true
  }
}

/**
 * 得分增长曲线：把每张任务放回历史某一天重新计分，
 * 汇总成 个人 / 兵种 / 技术组 三条维度的折线（后端 services/score_trends.py）。
 *
 * 可整体收起：收起后只留一行标题，不再请求数据（省流量），
 * 折叠状态记在 localStorage，刷新后保持不变。
 */
export default function ScoreTrendChart({
  scope,
  height = 190
}: {
  scope: ScoreScopeKey
  height?: number
}) {
  const [period, setPeriod] = useState<ScorePeriodKey>('day')
  const [data, setData] = useState<ScoreTrendPayload | null>(null)
  const [loading, setLoading] = useState(false)
  const [open, setOpen] = useState(readOpen)

  useEffect(() => {
    try {
      localStorage.setItem(OPEN_KEY, open ? '1' : '0')
    } catch {
      /* 忽略隐私模式等写入失败 */
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    let alive = true
    setLoading(true)
    api
      .scoreTrend(scope, period)
      .then((d) => {
        if (alive) setData(d)
      })
      .catch(() => {
        if (alive) setData(null)
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [scope, period, open])

  // 转成 recharts 需要的行式数据：{label, 系列名1: v1, 系列名2: v2, ...}
  const rows = useMemo(() => {
    if (!data) return []
    return data.points.map((label, i) => {
      const row: Record<string, string | number> = { label }
      for (const s of data.series) row[s.name] = s.values[i] ?? 0
      return row
    })
  }, [data])

  const periodHint = PERIODS.find((p) => p.key === period)?.hint ?? ''

  return (
    <div className="mt-2 border-t border-base-700 pt-1.5">
      <div className="flex items-center gap-1.5 mb-1 flex-wrap">
        <button
          onClick={() => setOpen((v) => !v)}
          title={open ? '收起积分增长曲线' : '展开积分增长曲线'}
          className="flex items-center gap-1 text-[10px] font-bold clickable text-base-300 hover:text-gray-100"
        >
          <LineChartIcon size={11} className="text-accent-bright" />
          <span className="panel-title">积分增长</span>
          {open ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
          <span className="text-[9px] font-normal text-base-400">{open ? '收起' : '展开'}</span>
        </button>

        {open && (
          <>
            <span className="text-[9px] text-base-400">{periodHint}</span>
            <span className="ml-1 flex items-center rounded border border-base-600 overflow-hidden">
              {PERIODS.map(({ key, label }, i) => (
                <button
                  key={key}
                  onClick={() => setPeriod(key)}
                  className={`px-2 py-0.5 text-[10px] font-bold clickable ${
                    period === key
                      ? 'bg-accent-faint text-accent-bright'
                      : 'text-base-400 hover:text-gray-200'
                  } ${i > 0 ? 'border-l border-base-600' : ''}`}
                >
                  {label}
                </button>
              ))}
            </span>
            {loading && <span className="text-[9px] text-base-400">加载中…</span>}
            {!loading && data && data.series.length === 0 && (
              <span className="text-[9px] text-base-400">暂无数据</span>
            )}
          </>
        )}

        {!open && (
          <span className="text-[9px] text-base-400">已收起（点标题展开）</span>
        )}
      </div>

      {open && data && data.series.length > 0 && (
        <>
          <div style={{ height }}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={rows} margin={{ top: 4, right: 8, bottom: 0, left: -20 }}>
                <CartesianGrid stroke="#dbe1e8" strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 9, fill: '#6b7682' }}
                  tickLine={false}
                  axisLine={{ stroke: '#c7cfd8' }}
                  interval="preserveStartEnd"
                  minTickGap={12}
                />
                <YAxis
                  tick={{ fontSize: 9, fill: '#6b7682' }}
                  tickLine={false}
                  axisLine={false}
                  width={34}
                />
                <Tooltip
                  contentStyle={{
                    background: '#fff',
                    border: '1px solid #dbe1e8',
                    borderRadius: 6,
                    fontSize: 11,
                    color: '#2b343d'
                  }}
                  labelStyle={{ color: '#6b7682', fontSize: 10 }}
                  formatter={(v, name) => [Number(v).toFixed(2), String(name)]}
                />
                {data.series.map((s) => (
                  <Line
                    key={s.name}
                    type="monotone"
                    dataKey={s.name}
                    stroke={s.color}
                    strokeWidth={1.6}
                    dot={false}
                    activeDot={{ r: 3 }}
                    isAnimationActive={false}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>

          {/* 图例 */}
          <div className="flex items-center gap-2.5 flex-wrap mt-0.5">
            {data.series.map((s) => (
              <span key={s.name} className="flex items-center gap-1 text-[9px] text-base-400">
                <span
                  className="inline-block w-2.5 h-[2px] rounded"
                  style={{ background: s.color }}
                />
                {s.name}
              </span>
            ))}
          </div>
        </>
      )}
    </div>
  )
}