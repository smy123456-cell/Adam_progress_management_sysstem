import { useEffect, useRef, useState } from 'react'
import {
  CalendarCheck2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  CornerDownRight,
  History,
  Plus,
  Power,
  PowerOff,
  Trash2
} from 'lucide-react'
import { useData } from '../store'
import { deadlineLevel, formatHMS, type DeadlineLevel } from '../lib/progress'
import { useNow } from '../lib/useNow'

/** 未完成时按剩余到今日 24:00 的时间上色 */
const LEVEL_ROW: Record<DeadlineLevel, string> = {
  normal: 'border-base-600',
  soon: 'border-amber-400/70 bg-amber-400/[0.06]',
  critical: 'border-red-500/70 bg-red-500/[0.08]'
}

const LEVEL_TIME: Record<DeadlineLevel, string> = {
  normal: 'text-base-400',
  soon: 'text-amber-400',
  critical: 'text-red-500 mx-num-blink'
}

interface DraftSub {
  id?: string
  name: string
}

interface DraftRow {
  id?: string
  name: string
  children: DraftSub[]
}

/**
 * 每日任务（首页一栏，可直接编辑，支持大任务下分小任务）。
 *
 * - 大任务一行：勾选 / 改文字 / 倒计时 / ＋子任务 / 删除；
 * - 小任务缩进显示，各自可勾选、改名、删除；
 * - 完成规则：勾完所有小任务 → 大任务自动完成；勾大任务 → 连带勾选所有小任务；
 * - 未完成带当日倒计时：> 12h 常规、≤ 12h 黄、≤ 6h 红并频闪；完成后变灰。
 */
export default function DailyTasks() {
  const { dailyTasks, setDailyDone, confirmDailyBacklog, setDailySection, saveDailyTasks } =
    useData()
  const [busy, setBusy] = useState<string | null>(null)
  const [rows, setRows] = useState<DraftRow[]>([])
  const [adding, setAdding] = useState('')
  const [subFor, setSubFor] = useState<string | null>(null)
  const [subText, setSubText] = useState('')
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const dirtyRef = useRef(false)

  const sectionOn = dailyTasks?.section?.enabled ?? true
  const pending = sectionOn && (dailyTasks?.tasks.some((t) => t.enabled && !t.done) ?? false)
  const now = useNow(pending)

  const serverRows: DraftRow[] = (dailyTasks?.tasks ?? []).map((t) => ({
    id: t.id,
    name: t.name,
    children: (t.children ?? []).map((c) => ({ id: c.id, name: c.name }))
  }))
  const serverKey = serverRows
    .map((r) => `${r.id}:${r.name}[${r.children.map((c) => `${c.id}:${c.name}`).join(',')}]`)
    .join('|')

  useEffect(() => {
    if (!dirtyRef.current) setRows(serverRows)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverKey])

  if (!dailyTasks) return null

  const { deadline, backlog, section } = dailyTasks
  const remainMs = Math.max(0, deadline - now)
  const level = deadlineLevel(remainMs)
  const taskMap = new Map(dailyTasks.tasks.map((t) => [t.id, t]))

  const run = async (key: string, fn: () => Promise<void>) => {
    if (busy) return
    setBusy(key)
    try {
      await fn()
    } finally {
      setBusy(null)
    }
  }

  const persist = async (next: DraftRow[]) => {
    dirtyRef.current = false
    const cleaned = next
      .filter((r) => r.name.trim())
      .map((r) => ({
        id: r.id,
        name: r.name.trim(),
        children: r.children.filter((c) => c.name.trim()).map((c) => ({ id: c.id, name: c.name.trim() }))
      }))
    setRows(cleaned)
    await run('save', () => saveDailyTasks(cleaned))
  }

  const patchRow = (i: number, patch: Partial<DraftRow>) => {
    dirtyRef.current = true
    setRows((prev) => prev.map((r, k) => (k === i ? { ...r, ...patch } : r)))
  }

  const patchChild = (i: number, j: number, name: string) => {
    dirtyRef.current = true
    setRows((prev) =>
      prev.map((r, k) =>
        k === i ? { ...r, children: r.children.map((c, m) => (m === j ? { ...c, name } : c)) } : r
      )
    )
  }

  const toggleCollapse = (id?: string) => {
    if (!id) return
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  // 栏目关闭：收成细栏
  if (!sectionOn) {
    return (
      <div className="panel hud-frame px-3 py-1.5 flex items-center gap-2 anim-enter-slow opacity-80">
        <PowerOff size={13} className="text-base-400 shrink-0" />
        <span className="text-[12px] font-bold text-base-400">{section.title}</span>
        <span className="text-[13px] font-black tracking-[0.22em] text-accent-bright drop-shadow-[0_0_10px_rgba(56,189,248,0.45)]">
          今日事，今日毕
        </span>
        <span className="text-[10px] text-base-500">栏目已关闭</span>
        <span className="ml-auto text-[10px] text-base-400 num-mono">
          {dailyTasks.date} · {dailyTasks.weekday}
        </span>
        <button
          onClick={() => run('section', () => setDailySection(true))}
          className="flex items-center gap-0.5 px-2 py-0.5 rounded border border-accent-dim/50 bg-accent-faint text-accent-bright text-[10px] font-bold clickable"
        >
          <Power size={10} />
          开启栏目
        </button>
      </div>
    )
  }

  return (
    <div className="panel hud-frame px-3 py-2 anim-enter-slow">
      <div className="flex items-center justify-between mb-1.5 flex-wrap gap-1">
        <span className="flex items-center gap-1.5 text-[13px] font-black tracking-[0.14em] text-gray-100">
          <CalendarCheck2 size={14} className="text-accent-bright" />
          {section.title}
          <span className="text-[10px] font-normal tracking-normal text-base-400 ml-1">不计入得分</span>
        </span>
        <span className="flex items-center gap-2 text-[10px] text-base-400">
          <span className="num-mono">
            {dailyTasks.date} · {dailyTasks.weekday}
          </span>
          <span className="text-accent-bright font-bold">
            完成 {dailyTasks.doneCount}/{dailyTasks.tasks.length}
          </span>
          <span className={`num-mono flex items-center gap-0.5 ${LEVEL_TIME[level]}`} title="距离今日 24:00">
            <Clock size={10} />
            {formatHMS(remainMs)}
          </span>
          <button
            onClick={() => run('section', () => setDailySection(false))}
            title="关闭整个每日任务栏目"
            className="flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-base-600 text-base-400 hover:text-gray-200 text-[9px] font-bold clickable"
          >
            <PowerOff size={9} />
            关闭栏目
          </button>
        </span>
      </div>

      {/* 可编辑清单（大任务 + 小任务） */}
      <div className="divide-y divide-base-700">
        {rows.map((r, i) => {
          const task = r.id ? taskMap.get(r.id) : undefined
          const done = task?.done ?? false
          const kids = task?.children ?? []
          const doneKids = kids.filter((c) => c.done).length
          const rowLevel = done ? 'normal' : level
          const isCollapsed = r.id ? collapsed.has(r.id) : false

          return (
            <div key={r.id ?? `new-${i}`} className="py-1">
              {/* 大任务 */}
              <div className={`flex items-center gap-2 border-l-2 pl-2 ${LEVEL_ROW[rowLevel]} ${done ? 'opacity-55' : ''}`}>
                <button
                  onClick={() => task && run('done-' + r.id, () => setDailyDone(task.id, !done))}
                  disabled={!task || busy === 'done-' + r.id}
                  title={done ? '撤销完成' : '标记完成'}
                  className={`shrink-0 clickable ${done ? 'text-emerald-600' : 'text-base-400 hover:text-gray-200'}`}
                >
                  {done ? (
                    <CheckCircle2 size={15} />
                  ) : (
                    <span className="block w-[15px] h-[15px] rounded-full border border-base-500" />
                  )}
                </button>

                <input
                  value={r.name}
                  onChange={(e) => patchRow(i, { name: e.target.value })}
                  onBlur={() => {
                    if (dirtyRef.current) void persist(rows)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur()
                    else if (e.key === 'Escape') {
                      dirtyRef.current = false
                      setRows(serverRows)
                    }
                  }}
                  className={`flex-1 min-w-0 bg-transparent border-0 outline-none text-[12.5px] px-0 py-0.5 ${
                    done ? 'text-base-400 line-through' : 'text-gray-100'
                  }`}
                  placeholder="任务内容"
                />

                {kids.length > 0 && (
                  <button
                    onClick={() => toggleCollapse(r.id)}
                    title={isCollapsed ? '展开子任务' : '收起子任务'}
                    className="shrink-0 flex items-center gap-0.5 text-[9px] text-base-400 hover:text-gray-200 clickable"
                  >
                    {isCollapsed ? <ChevronRight size={11} /> : <ChevronDown size={11} />}
                    {doneKids}/{kids.length}
                  </button>
                )}

                <span className={`num-mono text-[10px] shrink-0 ${done ? 'text-emerald-600' : LEVEL_TIME[rowLevel]}`}>
                  {done ? '已完成' : formatHMS(remainMs)}
                </span>

                <button
                  onClick={() => {
                    setSubFor(r.id ?? null)
                    setSubText('')
                  }}
                  title="给这个任务加一个小任务"
                  className="shrink-0 text-base-500 hover:text-accent-bright clickable"
                >
                  <CornerDownRight size={12} />
                </button>

                <button
                  onClick={() => void persist(rows.filter((_, k) => k !== i))}
                  title="删除这条（含子任务）"
                  className="shrink-0 text-base-500 hover:text-red-500 clickable"
                >
                  <Trash2 size={12} />
                </button>
              </div>

              {/* 小任务 */}
              {!isCollapsed &&
                r.children.map((c, j) => {
                  const child = kids.find((x) => x.id === c.id)
                  const cdone = child?.done ?? false
                  return (
                    <div key={c.id ?? `sub-${i}-${j}`} className="flex items-center gap-2 pl-8 py-0.5">
                      <button
                        onClick={() =>
                          child && run('cdone-' + c.id, () => setDailyDone(child.id, !cdone))
                        }
                        disabled={!child || busy === 'cdone-' + c.id}
                        title={cdone ? '撤销完成' : '标记完成'}
                        className={`shrink-0 clickable ${cdone ? 'text-emerald-600' : 'text-base-400 hover:text-gray-300'}`}
                      >
                        {cdone ? (
                          <CheckCircle2 size={12} />
                        ) : (
                          <span className="block w-[12px] h-[12px] rounded-full border border-base-500" />
                        )}
                      </button>
                      <input
                        value={c.name}
                        onChange={(e) => patchChild(i, j, e.target.value)}
                        onBlur={() => {
                          if (dirtyRef.current) void persist(rows)
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') e.currentTarget.blur()
                        }}
                        className={`flex-1 min-w-0 bg-transparent border-0 outline-none text-[11.5px] px-0 py-0.5 ${
                          cdone ? 'text-base-400 line-through' : 'text-gray-300'
                        }`}
                        placeholder="小任务内容"
                      />
                      <button
                        onClick={() =>
                          void persist(
                            rows.map((x, k) =>
                              k === i ? { ...x, children: x.children.filter((_, m) => m !== j) } : x
                            )
                          )
                        }
                        title="删除这个小任务"
                        className="shrink-0 text-base-500 hover:text-red-500 clickable"
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>
                  )
                })}

              {/* 新增小任务的输入框 */}
              {subFor === (r.id ?? null) && (
                <div className="flex items-center gap-2 pl-8 py-0.5">
                  <CornerDownRight size={11} className="text-accent-bright shrink-0" />
                  <input
                    autoFocus
                    value={subText}
                    onChange={(e) => setSubText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && subText.trim()) {
                        const text = subText.trim()
                        setSubText('')
                        setSubFor(null)
                        void persist(
                          rows.map((x, k) =>
                            k === i ? { ...x, children: [...x.children, { name: text }] } : x
                          )
                        )
                      } else if (e.key === 'Escape') {
                        setSubFor(null)
                        setSubText('')
                      }
                    }}
                    onBlur={() => {
                      setSubFor(null)
                      setSubText('')
                    }}
                    placeholder="小任务内容，回车添加"
                    className="flex-1 min-w-0 bg-transparent border-0 outline-none text-[11.5px] text-gray-200 placeholder:text-base-500 py-0.5"
                  />
                </div>
              )}
            </div>
          )
        })}

        {rows.length === 0 && (
          <div className="text-[11px] text-base-400 py-2 text-center">今天还没有任务，在下面添加</div>
        )}
      </div>

      {/* 新增大任务 */}
      <div className="flex items-center gap-1.5 mt-1.5 pt-1.5 border-t border-base-700">
        <Plus size={12} className="text-accent-bright shrink-0" />
        <input
          value={adding}
          onChange={(e) => setAdding(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && adding.trim()) {
              const next = [...rows, { name: adding.trim(), children: [] }]
              setAdding('')
              void persist(next)
            }
          }}
          placeholder="添加一条大任务，回车保存（行尾 ⤷ 可加小任务）"
          className="flex-1 min-w-0 bg-transparent border-0 outline-none text-[12px] text-gray-200 placeholder:text-base-500 py-0.5"
        />
        <button
          onClick={() => {
            if (!adding.trim()) return
            const next = [...rows, { name: adding.trim(), children: [] }]
            setAdding('')
            void persist(next)
          }}
          disabled={!adding.trim()}
          className={`flex items-center gap-0.5 px-1.5 py-0.5 rounded border text-[9px] font-bold clickable ${
            adding.trim()
              ? 'border-accent-dim text-accent-bright hover:bg-accent-faint'
              : 'border-base-600 text-base-500'
          }`}
        >
          <Check size={9} />
          添加
        </button>
        <span className="text-[9px] text-base-500">改完按回车或点空白处自动保存</span>
      </div>

      {/* 跨天未完成的备份 */}
      {backlog.length > 0 && (
        <div className="mt-2 rounded-md border border-amber-500/45 bg-amber-500/[0.06] px-2 py-1.5">
          <div className="flex items-center gap-1 text-[10px] font-bold text-amber-500 mb-1">
            <History size={11} />
            未完成遗留（备份 {backlog.length} 项）
            <span className="font-normal text-base-400 ml-1">
              昨天没做完的已自动清理，确认完成后才会从备份中消失
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {backlog.map((b) => (
              <div
                key={b.key}
                className="flex items-center gap-1.5 rounded border border-base-600 bg-base-850 px-2 py-1 text-[10px]"
              >
                <span className="font-semibold text-gray-100">{b.name}</span>
                <span className="num-mono text-base-400">{b.date}</span>
                <button
                  onClick={() => run('bk-' + b.key, () => confirmDailyBacklog(b.key))}
                  disabled={busy === 'bk-' + b.key}
                  className="flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-emerald-500/40 bg-emerald-500/15 text-emerald-600 font-bold clickable hover:bg-emerald-500/25"
                >
                  <CheckCircle2 size={9} />
                  确认完成
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}