import { useMemo } from 'react'
import { Siren, ClockAlert, UserRound } from 'lucide-react'
import { useData } from '../store'
import { fmtDate } from '../lib/format'
import { urgentOverview } from '../lib/urgentGroups'
import type { Task } from '../types'

/** 每个兵种分组里最多展示几条，超出折叠成「还有 N 项」 */
const MAX_PER_GROUP = 3

/**
 * 超级紧急（首页独立一栏）：按兵种分组，每组标明进度负责人。
 *
 * 取数：优先「重要紧急程度 = 超紧急限时」；一条都没有时回退「重要紧急 + 已延期」。
 * 兵种经 team.yaml 的 robot_aliases 归一；负责人优先 robot_owners，未配置则取该兵种任务最多的人。
 * 与右侧「兵种 × 组别矩阵」互补：这里是任务明细，矩阵看分布。
 */
export default function SuperUrgent({ onOpen }: { onOpen: (t: Task) => void }) {
  const { tasks, meta } = useData()
  const { groups, total, fallback } = useMemo(() => urgentOverview(tasks, meta), [tasks, meta])

  return (
    <div className="panel hud-frame px-3 py-2 flex flex-col anim-enter-slow h-full">
      <div className="flex items-center justify-between mb-1.5">
        <span className="flex items-center gap-1.5 text-[13px] font-black tracking-[0.14em] text-red-600">
          <Siren size={14} className="pulse-soft" />
          超级紧急
        </span>
        <span className="text-[10px] text-red-400 font-bold">
          {fallback ? '重要紧急·已延期 ' : ''}
          {total} 项 · {groups.length} 个兵种
        </span>
      </div>

      {total === 0 ? (
        <div className="text-[11px] text-base-400 py-3 text-center">暂无超紧急任务</div>
      ) : (
        <div className="flex flex-col gap-2">
          {groups.map((g, gi) => (
            <div
              key={g.robot}
              className="rounded-md border border-red-500/25 bg-base-800/60 px-2 py-1.5 anim-enter"
              style={{ animationDelay: `${gi * 60}ms` }}
            >
              {/* 组头：兵种 + 数量 + 进度负责人 */}
              <div className="flex items-center gap-1.5 mb-1">
                <span className="text-[12px] font-black tracking-wide text-gray-100">{g.robot}</span>
                <span className="num-mono text-[9px] px-1 rounded bg-red-500/15 text-red-500 font-bold">
                  {g.tasks.length}
                </span>
                <span
                  className="ml-auto flex items-center gap-0.5 text-[10px] min-w-0"
                  title={
                    g.fromConfig
                      ? '来自 team.yaml 的 robot_owners 配置'
                      : '未配置，按该兵种内任务最多的负责人推断'
                  }
                >
                  <UserRound size={10} className="text-base-400 shrink-0" />
                  <span className="text-base-400 shrink-0">进度负责</span>
                  <span className="font-bold text-gray-100 truncate max-w-[132px]">
                    {g.owner ?? '暂无'}
                  </span>
                </span>
              </div>

              <div className="space-y-1">
                {g.tasks.slice(0, MAX_PER_GROUP).map((t, i) => (
                  <button
                    key={t.id}
                    onClick={() => onOpen(t)}
                    title={`${t.title}｜负责人 ${t.ownerName || '未分配'}｜截止 ${t.dueDate ? fmtDate(t.dueDate) : '—'}`}
                    className="w-full text-left rounded-md border px-2 py-1 card-lift anim-enter urgent-blink"
                    style={{ animationDelay: `${i * 60}ms` }}
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="num-mono text-[10px] font-bold text-red-600 shrink-0">{t.id}</span>
                      {t.overdue && (
                        <span className="flex items-center gap-0.5 text-[9px] text-red-600 font-bold shrink-0">
                          <ClockAlert size={9} />
                          延期{t.overdueDays ?? ''}天
                        </span>
                      )}
                      <span className="ml-auto text-[9px] text-base-400 truncate max-w-[72px] shrink-0">
                        {t.ownerName || '未分配'}
                      </span>
                    </div>
                    <span className="block text-[11px] font-semibold text-gray-100 leading-snug line-clamp-2 mt-0.5">
                      {t.title}
                    </span>
                    <div className="mt-0.5 num-mono text-[9px] text-base-400">
                      {t.dueDate ? fmtDate(t.dueDate) : '—'}
                    </div>
                  </button>
                ))}

                {g.tasks.length > MAX_PER_GROUP && (
                  <div className="text-[9px] text-base-400 text-right pr-0.5">
                    还有 {g.tasks.length - MAX_PER_GROUP} 项…
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
