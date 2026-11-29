import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { Siren, UserRound } from 'lucide-react'
import { useData } from '../store'
import { buildUrgentMatrix, overdueBlinkOf, type CellLevel } from '../lib/urgentGroups'
import { fmtDate } from '../lib/format'
import type { Task } from '../types'

/** 单元格配色只有三种：已完成（蓝）/ 即将超时（黄）/ 超时（红）；normal 为不紧急的常规色 */
const LEVEL_CLASS: Record<CellLevel, string> = {
  done: 'text-sky-400',
  soon: 'text-amber-400',
  overdue: 'text-red-500 mx-num-blink',
  normal: 'text-accent-bright'
}

const LEVEL_TEXT: Record<CellLevel, string> = {
  done: '已完成',
  soon: '即将超时',
  overdue: '已超时',
  normal: '进行中'
}

/**
 * 超级紧急 × 兵种矩阵（合并视图）。
 *
 * 一行 = 一个兵种（行头带进度负责人 + 该兵种超紧急任务数），
 * 一列 = 一个组别，单元格 = 该组合的任务数 / 延期数 / 其中的超紧急任务编号。
 * 点单元格 -> 任务中心按该组合过滤；点任务编号 -> 打开任务详情抽屉。
 */
export default function UrgentMatrix({ onOpen }: { onOpen: (t: Task) => void }) {
  const { tasks, meta, hiddenMembers } = useData()
  const nav = useNavigate()
  const data = useMemo(
    () => buildUrgentMatrix(tasks, meta, hiddenMembers),
    [tasks, meta, hiddenMembers]
  )

  const goTasks = (robot: string, group: string) => {
    const params = new URLSearchParams()
    params.set('robot', robot === '未指定' ? 'none' : robot)
    if (group !== '未指定') params.set('group', group)
    nav(`/tasks?${params.toString()}`)
  }

  const grandTotal = data.rows.reduce((s, r) => s + r.total, 0)
  const grandUrgent = data.rows.reduce((s, r) => s + r.urgentCount, 0)
  const grandDone = data.rows.reduce((s, r) => s + r.doneCount, 0)
  const grandOverdue = data.rows.reduce((s, r) => s + r.overdueCount, 0)
  const empty = data.columns.length === 0 || data.rows.length === 0

  return (
    <div className="panel hud-frame px-3 py-2 anim-enter-slow">
      <div className="flex items-center justify-between mb-1.5 flex-wrap gap-1">
        <span className="flex items-center gap-1.5 text-[13px] font-black tracking-[0.14em] text-red-600">
          <Siren size={14} className="pulse-soft" />
          超级紧急 · 兵种 × 组别
        </span>
        <span className="text-[10px] text-red-400 font-bold">
          {data.fallback ? '重要紧急·已延期 ' : ''}
          超紧急 {grandUrgent} 项 / 共 {grandTotal} 项
        </span>
      </div>

      {/* 三色图例：只表示三种状态 */}
      <div className="mb-1.5 flex items-center gap-3 text-[10px] num-mono">
        <span className="flex items-center gap-1">
          <i className="inline-block w-2 h-2 rounded-full bg-sky-400" />
          <span className="text-sky-400">已完成 {grandDone}</span>
        </span>
        <span className="flex items-center gap-1">
          <i className="inline-block w-2 h-2 rounded-full bg-amber-400" />
          <span className="text-amber-400">即将超时</span>
        </span>
        <span className="flex items-center gap-1">
          <i className="inline-block w-2 h-2 rounded-full bg-red-500" />
          <span className="text-red-500">超时 {grandOverdue}</span>
        </span>
      </div>

      {/* 总进度负责人（team.yaml 的 total_owners） */}
      {data.totalOwners.length > 0 && (
        <div className="mb-1.5 flex items-center gap-1 text-[10px] text-base-400 flex-wrap">
          <UserRound size={10} className="shrink-0" />
          <span>总进度负责</span>
          <span className="font-bold text-gray-100">{data.totalOwners.join(' / ')}</span>
        </div>
      )}

      {empty ? (
        <div className="py-6 text-center text-[11px] text-base-400">
          当前没有可展示的任务 —— 没有任务的兵种 / 组别不会出现在矩阵里
        </div>
      ) : (
      <div className="overflow-x-auto">
        <table className="w-full text-center text-[12px] border-separate border-spacing-0">
          <thead>
            <tr>
              <th className="py-1.5 px-3 text-left text-[10px] tracking-[0.18em] text-base-300 font-semibold border-b border-base-600">
                兵种 · 进度负责
              </th>
              {data.columns.map((g) => {
                const go = data.columnOwners[g]
                const overdueN = data.overdueTotals[g] ?? 0
                const blink = overdueBlinkOf(overdueN)
                return (
                  <th
                    key={g}
                    className={`py-1.5 px-2 text-[10px] tracking-[0.18em] text-base-300 font-semibold border-b border-base-600 ${blink}`}
                    title={
                      overdueN > 0
                        ? `${g}：${overdueN} 项延期${overdueN >= 3 ? '（红色频闪）' : overdueN >= 2 ? '（黄色频闪）' : ''}`
                        : `${g}：无延期`
                    }
                  >
                    <div className="flex flex-col items-center gap-0.5">
                      <span className="flex items-center gap-1">
                        {g}
                        {overdueN > 0 && (
                          <span
                            className={`num-mono text-[9px] px-1 rounded font-bold ${
                              overdueN >= 3
                                ? 'text-red-600 bg-red-500/15'
                                : 'text-amber-500 bg-amber-400/15'
                            }`}
                          >
                            延{overdueN}
                          </span>
                        )}
                      </span>
                      {/* 组别进度负责人 */}
                      <span
                        className="flex items-center gap-0.5 text-[9px] tracking-normal font-normal text-base-400 min-w-0"
                        title={
                          go?.fromConfig
                            ? '来自 team.yaml 的 group_owners 配置'
                            : '未配置，按该组内任务最多的负责人推断'
                        }
                      >
                        <UserRound size={8} className="shrink-0" />
                        <span className="truncate max-w-[76px]">{go?.owner ?? '暂无'}</span>
                      </span>
                    </div>
                  </th>
                )
              })}
              <th className="py-1.5 px-3 text-[10px] tracking-[0.18em] text-base-300 font-semibold border-b border-base-600">
                合计
              </th>
            </tr>
          </thead>

          <tbody>
            {data.rows.map((row, ri) => (
              <tr
                key={row.robot}
                className={`anim-enter ${row.robot === '未指定' ? 'opacity-70' : ''}`}
                style={{ animationDelay: `${ri * 40}ms` }}
              >
                {/* 行头：兵种 + 超紧急数 + 延期数 + 进度负责人；延期 ≥2 黄闪、≥3 红闪 */}
                {(() => {
                  const blink = overdueBlinkOf(row.overdueCount)
                  return (
                    <td
                      className={`py-1.5 px-3 text-left border-b border-base-700 align-top ${blink}`}
                      title={
                        row.overdueCount > 0
                          ? `${row.robot}：${row.overdueCount} 项延期${row.overdueCount >= 3 ? '（红色频闪）' : row.overdueCount >= 2 ? '（黄色频闪）' : ''}`
                          : `${row.robot}：无延期`
                      }
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="text-[12px] font-bold text-gray-100">{row.robot}</span>
                        {row.urgentCount > 0 && (
                          <span className="num-mono text-[9px] px-1 rounded bg-red-500/15 text-red-600 font-bold">
                            {row.urgentCount}
                          </span>
                        )}
                        {row.overdueCount > 0 && (
                          <span
                            className={`num-mono text-[9px] px-1 rounded font-bold ${
                              row.overdueCount >= 3
                                ? 'text-red-600 bg-red-500/15'
                                : 'text-amber-500 bg-amber-400/15'
                            }`}
                          >
                            延{row.overdueCount}
                          </span>
                        )}
                      </div>
                      <div
                        className="flex items-center gap-0.5 text-[9px] text-base-400 mt-0.5 min-w-0"
                        title={
                          row.ownerFromConfig
                            ? '来自 team.yaml 的 robot_owners'
                            : '未配置，按该兵种任务最多的负责人推断'
                        }
                      >
                        <UserRound size={9} className="shrink-0" />
                        <span className="shrink-0">进度负责</span>
                        <span className="font-semibold text-gray-200 truncate max-w-[132px]">
                          {row.owner ?? '暂无'}
                        </span>
                      </div>
                    </td>
                  )
                })()}

                {/* 各组合单元格 */}
                {data.columns.map((g) => {
                  const cell = row.cells[g]
                  const hasUrgent = cell.urgent.length > 0
                  return (
                    <td
                      key={g}
                      onClick={() => goTasks(row.robot, g)}
                      className={`py-1.5 px-1.5 border-b border-base-700 align-top cursor-pointer transition-colors ${
                        hasUrgent ? 'bg-red-500/[0.07] hover:bg-red-500/[0.14]' : 'hover:bg-base-800'
                      }`}
                      title={
                        cell.total === 0
                          ? '该组合暂无任务'
                          : `${row.robot} × ${g}：${cell.total} 项，延期 ${cell.overdue} 项，超紧急 ${cell.urgent.length} 项，最近截止 ${
                              cell.minDaysLeft === null ? '无' : cell.minDaysLeft < 0 ? `超时 ${-cell.minDaysLeft} 天` : `还剩 ${cell.minDaysLeft} 天`
                            }（${LEVEL_TEXT[cell.level]}）`
                      }
                    >
                      {cell.total === 0 ? (
                        <span className="text-base-500">—</span>
                      ) : (
                        <div className="flex flex-col items-center gap-0.5">
                          <span className="flex items-baseline gap-1">
                            <span
                              className={`num-mono text-[14px] font-bold ${LEVEL_CLASS[cell.level]}`}
                            >
                              {cell.total}
                            </span>
                            {cell.overdue > 0 && (
                              <span className="num-mono text-[9px] text-red-400 font-bold">
                                延{cell.overdue}
                              </span>
                            )}
                          </span>

                          {cell.urgent.slice(0, 2).map((t) => (
                            <button
                              key={t.id}
                              onClick={(e) => {
                                e.stopPropagation()
                                onOpen(t)
                              }}
                              title={`${t.title}｜${t.ownerName || '未分配'}｜截止 ${t.dueDate ? fmtDate(t.dueDate) : '—'}`}
                              className="num-mono text-[9px] px-1 rounded bg-red-500/15 text-red-600 hover:bg-red-500/30 clickable max-w-full truncate"
                            >
                              {t.id}
                            </button>
                          ))}
                          {cell.urgent.length > 2 && (
                            <span className="text-[9px] text-red-500 font-bold">
                              +{cell.urgent.length - 2}
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                  )
                })}

                <td className="py-1.5 px-3 border-b border-base-700 num-mono text-[12px] text-base-300 font-semibold">
                  {row.total}
                </td>
              </tr>
            ))}
          </tbody>

          <tfoot>
            <tr className="text-base-400">
              <td className="py-1.5 px-3 text-left text-[10px] tracking-[0.18em] font-semibold">合计</td>
              {data.columns.map((g) => (
                <td key={g} className="py-1.5 px-2 num-mono text-[11px]">
                  {data.totals[g] ?? 0}
                </td>
              ))}
              <td className="py-1.5 px-3 num-mono text-[11px] font-bold text-gray-200">{grandTotal}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      )}

      <div className="mt-1 flex items-center gap-3 text-[9px] text-base-400 flex-wrap">
        <span>数字＝任务数</span>
        <span className="text-sky-400">蓝＝已完成</span>
        <span className="text-amber-400">黄＝即将超时（≤7 天）</span>
        <span className="text-red-500">红＝已超时</span>
        <span>没任务的兵种 / 组别不显示</span>
        <span className="bg-red-500/[0.07] px-1 rounded">红底＝含超紧急</span>
        <span className="mx-blink-amber px-1 rounded">行/列头黄闪＝延期≥2</span>
        <span className="urgent-blink px-1 rounded">行/列头红闪＝延期≥3</span>
        <span>点单元格进任务中心 / 点编号看详情</span>
      </div>
    </div>
  )
}
