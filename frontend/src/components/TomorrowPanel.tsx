import { useEffect, useRef, useState } from 'react'
import { AlarmClock, Check, Flame, Power, PowerOff, Save } from 'lucide-react'
import { useData } from '../store'
import Avatar from './Avatar'
import { fmtDate } from '../lib/format'

/**
 * 明日最紧急（首页一栏）。
 *
 * - 任务：明天到期的未完成任务，按优先级排序（超紧急限时 → 重要紧急 → …）；
 *   明天没有到期任务时回退显示当前已逾期的任务；
 * - 强调：红色边框 + 频闪（urgent-blink），一眼能看到；
 * - 开关：可整栏收起，收起后仍留「开启栏目」入口；
 * - 编写：开启后可直接在下方文本框里写安排/提醒，保存到
 *   backend/data/tomorrow_panel.json（失焦自动保存，Ctrl+Enter 也可）。
 */
export default function TomorrowPanel() {
  const { tomorrow, setTomorrowSection, setTomorrowNote } = useData()
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [savedAt, setSavedAt] = useState<string | null>(null)
  const dirtyRef = useRef(false)

  const note = tomorrow?.note ?? ''
  useEffect(() => {
    if (!dirtyRef.current) setDraft(note)
  }, [note])

  if (!tomorrow) return null

  const { section, digest } = tomorrow
  const on = section.enabled

  const save = async (text: string) => {
    if (saving) return
    setSaving(true)
    try {
      await setTomorrowNote(text)
      dirtyRef.current = false
      setSavedAt(new Date().toLocaleTimeString('zh-CN', { hour12: false }))
    } finally {
      setSaving(false)
    }
  }

  // 栏目关闭：收起成细栏，保留开启入口
  if (!on) {
    return (
      <div className="panel hud-frame px-3 py-1.5 flex items-center gap-2 anim-enter-slow opacity-80">
        <PowerOff size={13} className="text-base-400 shrink-0" />
        <span className="text-[12px] font-bold text-base-400">{section.title}</span>
        <span className="text-[10px] text-base-500">栏目已关闭</span>
        <span className="ml-auto text-[10px] text-base-400 num-mono">
          明日 {fmtDate(digest.date)} · {digest.total} 项
        </span>
        <button
          onClick={() => void setTomorrowSection(true)}
          className="flex items-center gap-0.5 px-2 py-0.5 rounded border border-red-500/50 bg-red-500/10 text-red-500 text-[10px] font-bold clickable hover:bg-red-500/20"
        >
          <Power size={10} />
          开启栏目
        </button>
      </div>
    )
  }

  return (
    <div className="panel hud-frame px-3 py-2 anim-enter-slow border-red-500/45">
      <div className="flex items-center justify-between mb-1.5 flex-wrap gap-1">
        <span className="flex items-center gap-1.5 text-[13px] font-black tracking-[0.14em] text-red-600">
          <Flame size={14} className="pulse-soft" />
          {section.title}
          <span className="num-mono text-[10px] font-normal tracking-normal text-red-400">
            明日 {fmtDate(digest.date)}
          </span>
        </span>
        <span className="flex items-center gap-2 text-[10px] text-base-400">
          {digest.fallback && (
            <span className="text-amber-500" title="明天没有到期的未完成任务，改显示当前已逾期的">
              明天无到期 · 显示当前逾期
            </span>
          )}
          <span className="text-red-500 font-bold">
            {digest.total} 项{digest.items.length < digest.total ? `（列前 ${digest.items.length}）` : ''}
          </span>
          <button
            onClick={() => void setTomorrowSection(false)}
            title="关闭整个「明日最紧急」栏目（随时可重新开启）"
            className="flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-base-600 text-base-400 hover:text-gray-200 text-[9px] font-bold clickable"
          >
            <PowerOff size={9} />
            关闭栏目
          </button>
        </span>
      </div>

      {/* 任务：红色频闪 */}
      {digest.items.length === 0 ? (
        <div className="text-[11px] text-base-400 py-2 text-center">
          明天没有到期任务，也没有逾期任务 👍
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-1.5">
          {digest.items.map((t, i) => (
            <div
              key={t.id}
              className="urgent-blink rounded-md border px-2 py-1 flex flex-col gap-0.5"
              style={{ animationDelay: `${i * 80}ms` }}
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="num-mono text-[10px] font-bold text-red-600 shrink-0">{t.id}</span>
                <span className="text-[9px] font-bold text-red-500 shrink-0">{t.priorityLabel}</span>
                {t.overdue && (
                  <span className="flex items-center gap-0.5 text-[9px] text-red-600 font-bold shrink-0">
                    <AlarmClock size={9} />
                    逾期{t.overdueDays ?? ''}天
                  </span>
                )}
                <span className="ml-auto flex items-center gap-1 shrink-0 text-[9px] text-base-400">
                  <Avatar name={t.ownerName ?? undefined} url={t.ownerAvatarUrl ?? undefined} size={12} />
                  <span className="truncate max-w-[64px]">{t.ownerName || '未分配'}</span>
                </span>
              </div>
              <span className="text-[12px] font-semibold text-gray-100 leading-snug line-clamp-2">
                {t.title}
              </span>
              <div className="flex items-center gap-1.5 text-[9px] text-base-400">
                {t.group && <span>{t.group}</span>}
                {t.robot && <span>{t.robot}</span>}
                <span className="ml-auto num-mono">{t.dueDate ? fmtDate(t.dueDate) : '—'}</span>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* 直接在这里编写 */}
      <div className="mt-2">
        <div className="flex items-center gap-1.5 mb-1">
          <span className="panel-title">在此编写</span>
          <span className="text-[9px] text-base-400">明天的安排 / 提醒 / 临时任务，失焦自动保存</span>
          {savedAt && <span className="text-[9px] text-emerald-600">已保存 {savedAt}</span>}
        </div>
        <textarea
          value={draft}
          onChange={(e) => {
            dirtyRef.current = true
            setDraft(e.target.value)
          }}
          onBlur={() => {
            if (dirtyRef.current && draft !== note) void save(draft)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault()
              void save(draft)
            }
          }}
          rows={3}
          placeholder="例如：\n10:00 前完成整车电检，电控组配合\n下午把哨兵导航依赖全部拉齐\n提醒：明天下午飞书表格要更新一次"
          className="w-full resize-y bg-base-800 border border-base-600 rounded px-2 py-1.5 text-[11px] leading-relaxed text-gray-200 placeholder:text-base-500 outline-none focus:border-red-500/50"
        />
        <div className="flex items-center gap-1.5 mt-1">
          <button
            onClick={() => void save(draft)}
            disabled={saving || draft === note}
            className={`flex items-center gap-0.5 px-2 py-0.5 rounded border text-[10px] font-bold clickable ${
              draft === note
                ? 'border-base-600 text-base-500'
                : 'border-red-500/50 bg-red-500/10 text-red-500 hover:bg-red-500/20'
            }`}
          >
            {draft === note ? <Check size={10} /> : <Save size={10} />}
            {draft === note ? '已是最新' : saving ? '保存中…' : '保存'}
          </button>
          <span className="text-[9px] text-base-500">Ctrl + Enter 快速保存</span>
          {tomorrow.noteUpdatedAt && (
            <span className="ml-auto text-[9px] text-base-500 num-mono">
              上次保存 {tomorrow.noteUpdatedAt.replace('T', ' ').slice(5, 16)}
            </span>
          )}
        </div>
      </div>
    </div>
  )
}