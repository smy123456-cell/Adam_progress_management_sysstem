import { useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, RotateCcw, Trash2, X } from 'lucide-react'
import { useData } from '../store'
import Avatar from '../components/Avatar'
import TaskCard from '../components/TaskCard'
import TaskDrawer from '../components/TaskDrawer'
import { GROUP_DOT } from '../components/Badge'
import { daysUntil, isTaskActive } from '../lib/format'
import type { Group, PeopleSummary, Task } from '../types'
import { GROUPS } from '../config/constants'

export default function People() {
  const { people, tasks, hiddenMembers, hideMember, unhideMember, adjustMember, resetMemberAdjust } =
    useData()
  const [group, setGroup] = useState<Group | ''>('')
  const [selectedPerson, setSelectedPerson] = useState<PeopleSummary | null>(null)
  const [selectedTask, setSelectedTask] = useState<Task | null>(null)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())

  const toggleExpand = (name: string) =>
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      return next
    })

  const list = useMemo(
    () => (group ? people.filter((p) => p.group === group) : people),
    [people, group]
  )

  // 选中人员的正在进行任务，按剩余时间升序
  const personTasks = useMemo(() => {
    if (!selectedPerson) return []
    return tasks
      .filter((t) => t.ownerName === selectedPerson.userName && isTaskActive(t))
      .sort((a, b) => {
        const da = a.dueDate ? daysUntil(a.dueDate) : 9999
        const db = b.dueDate ? daysUntil(b.dueDate) : 9999
        return da - db
      })
  }, [tasks, selectedPerson])

  return (
    <div className="p-5 space-y-4 max-w-[1400px]">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <h1 className="text-lg font-bold tracking-[0.15em] text-gray-100">成员</h1>
        <div className="flex items-center gap-1 flex-wrap">
          <button
            onClick={() => setGroup('')}
            className={`px-2 py-1 rounded text-[11px] border ${
              !group ? 'bg-accent-faint text-accent-bright border-accent-dim' : 'border-base-600 text-base-300'
            }`}
          >
            全部
          </button>
          {GROUPS.map((g) => (
            <button
              key={g}
              onClick={() => setGroup(group === g ? '' : g)}
              className={`px-2 py-1 rounded text-[11px] border ${
                group === g ? 'bg-accent-faint text-accent-bright border-accent-dim' : 'border-base-600 text-base-300'
              }`}
            >
              {g}
            </button>
          ))}
        </div>
      </div>

      {list.length === 0 && (
        <div className="panel p-8 text-center text-[12px] text-base-400">
          暂无成员（任务表里还没有「任务执行人」）
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
        {list.map((p) => (
          <div
            key={p.userName}
            onClick={() => setSelectedPerson(p)}
            className="panel p-4 flex items-center gap-3 clickable hover:bg-base-800 transition-colors relative group"
          >
            <button
              onClick={(e) => {
                e.stopPropagation()
                if (
                  window.confirm(
                    `从系统里隐藏「${p.userName}」？\n\n只在进度管理系统中不再显示，飞书表格不受影响；\n之后可在页面底部「已隐藏成员」里恢复。`
                  )
                ) {
                  void hideMember(p.userName)
                }
              }}
              title="从系统中隐藏该成员（不影响飞书）"
              className="absolute top-1.5 right-1.5 p-1 rounded text-base-500 opacity-0 group-hover:opacity-100 hover:text-red-500 hover:bg-base-700 clickable transition-opacity"
            >
              <Trash2 size={13} />
            </button>
            <Avatar name={p.userName} url={p.avatarUrl ?? undefined} size={40} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="text-[13px] font-semibold text-gray-100 truncate">{p.userName}</span>
                {p.group && (
                  <span className="flex items-center gap-1 text-[10px] text-base-300">
                    <span className="w-1.5 h-1.5 rounded-full" style={{ background: GROUP_DOT[p.group as Group] }} />
                    {p.group}
                  </span>
                )}
              </div>
              <div className="mt-1.5 grid grid-cols-2 gap-x-4 gap-y-1">
                <div>
                  <div className="kv-label">得分</div>
                  <div
                    className={`num-mono text-[13px] font-semibold ${
                      p.score > 0 ? 'text-emerald-600' : p.score < 0 ? 'text-red-500' : 'text-gray-200'
                    }`}
                  >
                    {p.score > 0 ? '+' : ''}
                    {p.score.toFixed(2)}
                  </div>
                </div>
                <div>
                  <div className="kv-label">任务数</div>
                  <div className="num-mono text-[13px] text-gray-200">{p.totalTasks}</div>
                </div>
                <div>
                  <div className="kv-label">进行中</div>
                  <div className="num-mono text-[13px] text-accent-bright font-semibold">{p.activeTasks}</div>
                </div>
                <div>
                  <div className="kv-label">延期</div>
                  <div
                    className={`num-mono text-[13px] ${p.overdueTasks > 0 ? 'text-red-400' : 'text-gray-200'}`}
                  >
                    {p.overdueTasks}
                  </div>
                </div>
              </div>

              {/* 手动加减分：只加到分数上，不影响任务数据 */}
              <div
                className="mt-2 pt-1.5 border-t border-base-700 flex items-center gap-1 flex-wrap"
                onClick={(e) => e.stopPropagation()}
              >
                {[0.1, 0.5, -0.3, -0.6].map((d) => (
                  <button
                    key={d}
                    onClick={() => void adjustMember(p.userName, d)}
                    title={`手动 ${d > 0 ? '+' : ''}${d} 分`}
                    className={`num-mono px-1.5 py-0.5 rounded border text-[10px] font-bold clickable ${
                      d > 0
                        ? 'border-emerald-500/40 text-emerald-600 hover:bg-emerald-500/15'
                        : 'border-red-500/40 text-red-500 hover:bg-red-500/15'
                    }`}
                  >
                    {d > 0 ? '+' : ''}
                    {d}
                  </button>
                ))}
                {(p.adjust ?? 0) !== 0 && (
                  <>
                    <span
                      className={`num-mono text-[10px] font-bold ml-auto ${
                        (p.adjust ?? 0) > 0 ? 'text-emerald-600' : 'text-red-500'
                      }`}
                      title={`任务计分 ${(p.baseScore ?? 0).toFixed(2)} + 手动 ${(p.adjust ?? 0).toFixed(2)}`}
                    >
                      手动 {(p.adjust ?? 0) > 0 ? '+' : ''}
                      {(p.adjust ?? 0).toFixed(2)}
                    </span>
                    <button
                      onClick={() => void resetMemberAdjust(p.userName)}
                      className="text-[9px] px-1 py-0.5 rounded border border-base-600 text-base-400 hover:text-gray-200 clickable"
                    >
                      清零
                    </button>
                  </>
                )}
                <button
                  onClick={(e) => {
                    e.stopPropagation()
                    toggleExpand(p.userName)
                  }}
                  className={`flex items-center gap-0.5 px-1.5 py-0.5 rounded border text-[9px] font-bold clickable ${
                    expanded.has(p.userName)
                      ? 'border-accent-dim text-accent-bright bg-accent-faint'
                      : 'border-base-600 text-base-400 hover:text-gray-200'
                  } ${(p.adjust ?? 0) === 0 ? 'ml-auto' : ''}`}
                  title="查看得分明细（每个任务贡献了多少分）"
                >
                  {expanded.has(p.userName) ? <ChevronDown size={9} /> : <ChevronRight size={9} />}
                  明细
                </button>
              </div>

              {/* 得分明细：来源任务 + 加/扣几分 */}
              {expanded.has(p.userName) && (
                <div
                  className="mt-1.5 pt-1 border-t border-base-700"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-center gap-1 text-[9px] text-base-400 mb-1">
                    <span>任务计分 {(p.baseScore ?? 0).toFixed(2)}</span>
                    {(p.adjust ?? 0) !== 0 && (
                      <span className={(p.adjust ?? 0) > 0 ? 'text-emerald-600' : 'text-red-500'}>
                        · 手动 {(p.adjust ?? 0) > 0 ? '+' : ''}
                        {(p.adjust ?? 0).toFixed(2)}
                      </span>
                    )}
                    <span className="ml-auto">= {p.score > 0 ? '+' : ''}{p.score.toFixed(2)}</span>
                  </div>

                  <div className="max-h-56 overflow-y-auto pr-0.5">
                    {(p.tasks ?? []).map((t) => {
                      const cls = t.baselined
                        ? 'text-base-500'
                        : t.scoreState !== 'done'
                          ? 'text-base-500'
                          : t.score > 0
                            ? 'text-emerald-600'
                            : 'text-gray-300'
                      return (
                        <div key={t.id} className="flex items-center gap-1.5 py-0.5 text-[10px]">
                          <span className="num-mono text-accent-bright w-[68px] shrink-0">{t.id}</span>
                          <span className="flex-1 truncate text-gray-300" title={t.title}>
                            {t.title}
                          </span>
                          {t.ownerCount > 1 && (
                            <span className="text-[9px] text-base-400 shrink-0">{t.ownerCount}人均分</span>
                          )}
                          <span className={`num-mono font-bold shrink-0 w-16 text-right ${cls}`}>
                            {t.baselined
                              ? '历史不计分'
                              : t.scoreState !== 'done'
                                ? '未完成'
                                : `${t.score > 0 ? '+' : ''}${t.score.toFixed(2)}`}
                          </span>
                        </div>
                      )
                    })}
                    {(p.tasks ?? []).length === 0 && (
                      <div className="text-[10px] text-base-400 py-1">暂无任务明细</div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* 已隐藏成员：可恢复（隐藏只影响本系统） */}
      {hiddenMembers.length > 0 && (
        <div className="panel p-3 border-amber-500/40">
          <div className="flex items-center gap-1.5 mb-1.5 text-[11px] text-amber-600 font-bold">
            <RotateCcw size={12} />
            已隐藏成员 {hiddenMembers.length} 人
            <span className="font-normal text-base-400 ml-1">
              只在本系统不显示，飞书表格里仍然有
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {hiddenMembers.map((name) => (
              <div
                key={name}
                className="flex items-center gap-1.5 rounded border border-base-600 bg-base-850 px-2 py-1 text-[11px]"
              >
                <span className="text-base-400 line-through">{name}</span>
                <button
                  onClick={() => void unhideMember(name)}
                  className="flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-emerald-500/40 bg-emerald-500/15 text-emerald-600 font-bold clickable hover:bg-emerald-500/25"
                >
                  <RotateCcw size={9} />
                  恢复
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 人员任务模态框 */}
      {selectedPerson && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/60" onClick={() => setSelectedPerson(null)} />
          <div className="relative panel w-full max-w-4xl max-h-[85vh] flex flex-col bg-base-900 border border-base-600 rounded-lg shadow-2xl">
            <div className="flex items-center gap-3 p-4 border-b border-base-600">
              <Avatar name={selectedPerson.userName} url={selectedPerson.avatarUrl ?? undefined} size={36} />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-[15px] font-bold text-gray-100">{selectedPerson.userName}</span>
                  {selectedPerson.group && (
                    <span className="flex items-center gap-1 text-[11px] text-base-300">
                      <span
                        className="w-1.5 h-1.5 rounded-full"
                        style={{ background: GROUP_DOT[selectedPerson.group as Group] }}
                      />
                      {selectedPerson.group}
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-base-400 mt-0.5">
                  得分 {selectedPerson.score > 0 ? '+' : ''}
                  {selectedPerson.score.toFixed(2)} · 共 {selectedPerson.totalTasks} 项 · 已完成{' '}
                  {selectedPerson.doneTasks} · 正在进行 {personTasks.length} 项
                </div>
              </div>
              <button
                onClick={() => setSelectedPerson(null)}
                className="p-1.5 rounded text-base-300 hover:text-gray-100 hover:bg-base-700 clickable"
              >
                <X size={18} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4">
              {personTasks.length === 0 ? (
                <div className="text-center text-[13px] text-base-400 py-12">
                  该成员当前没有正在进行的任务
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {personTasks.map((t) => (
                    <TaskCard key={t.id} task={t} onOpen={setSelectedTask} />
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <TaskDrawer task={selectedTask} onClose={() => setSelectedTask(null)} />
    </div>
  )
}
