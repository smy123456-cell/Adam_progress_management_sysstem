import { useState } from 'react'
import { Trophy, Users, Bot, Layers } from 'lucide-react'
import { useData } from '../store'
import Avatar from './Avatar'
import ScoreTrendChart from './ScoreTrendChart'
import type { ScoresPayload } from '../types'

/** 分数展示：正数带 +，保留两位 */
function fmtScore(n: number): string {
  const v = n.toFixed(2)
  return n > 0 ? `+${v}` : v
}

function scoreClass(n: number) {
  return n > 0 ? 'text-emerald-600' : n < 0 ? 'text-red-500' : 'text-base-300'
}

const RANK_STYLE = ['text-amber-500', 'text-base-300', 'text-amber-400']
/** 个人榜只显示前十 */
const TOP_PERSON = 10

type Scope = 'person' | 'robot' | 'group'

const TABS: { key: Scope; label: string; Icon: typeof Trophy; hint: string }[] = [
  { key: 'person', label: '个人得分', Icon: Trophy, hint: '按任务负责人汇总，显示前 10 名' },
  { key: 'robot', label: '兵种得分', Icon: Bot, hint: '负责该兵种全部事务的得分总和排名' },
  { key: 'group', label: '技术组得分', Icon: Layers, hint: '组内人员个人得分之和排名' }
]

/**
 * 得分栏（首页）：个人 / 兵种 / 技术组 三个可切换视角。
 *
 * 计分规则见 backend/services/scores.py：
 *   满分 = 周期天数 × 0.1；**完成后才加分**，延期每天从满分里扣 0.3（可为负）；
 *   未完成 0 分；每日任务不计分。
 * 兵种 = 该兵种全部任务得分之和；技术组 = 组内人员个人得分之和。
 * 「未指定」不参与名次，固定排最后。
 */
export default function ScoreBoard() {
  const { scores } = useData()
  const [scope, setScope] = useState<Scope>('person')

  if (!scores) return null
  const tab = TABS.find((t) => t.key === scope)!

  return (
    <div className="panel hud-frame px-3 py-2 anim-enter-slow">
      <div className="flex items-center justify-between mb-1.5 flex-wrap gap-1">
        <div className="flex items-center gap-1">
          {TABS.map(({ key, label, Icon }) => {
            const active = scope === key
            return (
              <button
                key={key}
                onClick={() => setScope(key)}
                className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-bold border clickable transition-colors ${
                  active
                    ? 'bg-accent-faint text-accent-bright border-accent-dim'
                    : 'border-base-600 text-base-400 hover:text-gray-200'
                }`}
              >
                <Icon size={11} />
                {label}
              </button>
            )
          })}
        </div>
        <span className="flex items-center gap-2 text-[10px] text-base-400 flex-wrap">
          <span>{tab.hint}</span>
          <span className="text-base-500">|</span>
          <span>
            周期 {scores.constants.pointPerDay} 分/天 · 已完成全额计入（不扣延期）· 未指定不计分
          </span>
          <span className="text-base-500">|</span>
          <span>每日任务不计分</span>
        </span>
      </div>

      {/* 积分基线：清零后只从那一刻开始计分 */}
      {scores.baseline?.startedAt && (
        <div className="mb-1 flex items-center gap-1 text-[10px] text-base-400">
          <span className="text-accent-bright">◎</span>
          <span className="num-mono">
            积分自 {scores.baseline.startedAt.replace('T', ' ').slice(5, 16)} 起重新计分
          </span>
          <span className="text-base-500">
            （已排除 {scores.baseline.baselinedCount} 项历史完成，之后完成的才计分）
          </span>
        </div>
      )}

      {scope === 'person' && <PersonView data={scores} />}
      {scope === 'robot' && <RobotView data={scores} />}
      {scope === 'group' && <GroupView data={scores} />}

      {/* 已完成但缺完成日期：暂不计分提示 */}
      {(scores.pendingDate?.count ?? 0) > 0 && (
        <div className="mt-1 flex items-center gap-1 rounded border border-amber-500/45 bg-amber-500/[0.06] px-2 py-1 text-[10px] text-amber-600">
          <span className="font-bold">还有 {scores.pendingDate!.count} 项已完成任务未计分</span>
          <span className="text-base-400">
            表里缺「实际完成日期」，补上后自动计入（待计入约 {scores.pendingDate!.fullScore} 分）
          </span>
        </div>
      )}

      {/* 当前视角的积分增长曲线：日 / 周 / 月 */}
      <ScoreTrendChart scope={scope} />
    </div>
  )
}

/* ---------------- 个人 ---------------- */

function PersonView({ data }: { data: ScoresPayload }) {
  const { rows, totals } = data.person
  const top = rows.slice(0, TOP_PERSON)
  const rest = rows.length - top.length

  return (
    <>
      <div className="text-[10px] text-base-400 mb-1">
        共 {totals.count} 人 · 团队总分{' '}
        <span className={`font-bold ${scoreClass(totals.score)}`}>{fmtScore(totals.score)}</span>
        <span className="ml-2">
          完成 {totals.done} · 逾期 {totals.overdue} · 共 {totals.tasks} 项
        </span>
      </div>
      <div className="divide-y divide-base-700">
        {top.map((p) => {
          const tip = [
            `${p.userName}　${fmtScore(p.score)}`,
            `完成 ${p.doneCount} · 逾期 ${p.overdueCount} · 进行 ${p.openCount} · 共 ${p.totalCount}`,
            '',
            ...p.tasks.slice(0, 8).map((t) => `${t.id}  ${fmtScore(t.score)} / 满 ${t.fullScore.toFixed(2)}`),
            p.tasks.length > 8 ? `…共 ${p.tasks.length} 项` : ''
          ]
            .filter(Boolean)
            .join('\n')

          return (
            <div key={p.userName} title={tip} className="flex items-center gap-2 py-1 min-w-0">
              <span
                className={`num-mono text-[10px] font-bold w-6 shrink-0 ${RANK_STYLE[p.rank - 1] ?? 'text-base-400'}`}
              >
                #{p.rank}
              </span>
              <Avatar name={p.userName} url={p.avatarUrl ?? undefined} size={16} />
              <span className="text-[12px] font-bold text-gray-100 truncate">{p.userName}</span>
              {p.group && <span className="text-[9px] text-base-400 shrink-0">{p.group}</span>}
              <span className="ml-auto num-mono text-[10px] text-base-400 shrink-0">
                完成{p.doneCount}
                {p.overdueCount > 0 && <span className="text-red-500 ml-1">逾期{p.overdueCount}</span>}
                <span className="text-base-500 ml-1">/{p.totalCount}</span>
              </span>
              <span className={`num-mono text-[14px] font-black w-16 text-right shrink-0 ${scoreClass(p.score)}`}>
                {fmtScore(p.score)}
              </span>
              {(p.adjust ?? 0) !== 0 && (
                <span
                  title={`任务计分 ${(p.baseScore ?? 0).toFixed(2)}；手动 ${(p.adjust ?? 0).toFixed(2)}`}
                  className={`num-mono text-[9px] shrink-0 ${
                    (p.adjust ?? 0) > 0 ? 'text-emerald-600' : 'text-red-500'
                  }`}
                >
                  {(() => {
                    const v = p.adjust ?? 0
                    return v > 0 ? `+${v.toFixed(1)}` : v.toFixed(1)
                  })()}
                </span>
              )}
            </div>
          )
        })}
      </div>
      {rest > 0 && (
        <div className="text-[10px] text-base-400 text-right pt-1">
          另有 {rest} 人未显示（共 {rows.length} 人）
        </div>
      )}
    </>
  )
}

/* ---------------- 兵种 ---------------- */

function RobotView({ data }: { data: ScoresPayload }) {
  const { rows, totals } = data.robot
  return (
    <>
      <div className="text-[10px] text-base-400 mb-1">
        共 {totals.count} 个兵种 · 合计{' '}
        <span className={`font-bold ${scoreClass(totals.score)}`}>{fmtScore(totals.score)}</span>
        <span className="ml-2">
          完成 {totals.done} · 逾期 {totals.overdue} · 共 {totals.tasks} 项
        </span>
      </div>
      <div className="divide-y divide-base-700">
        {rows.map((r) => {
          const tip = [
            `${r.robot}　${fmtScore(r.score)}`,
            `任务 ${r.taskCount} · 完成 ${r.doneCount} · 逾期 ${r.overdueCount} · 进行 ${r.openCount}`,
            r.owner ? `兵种负责：${r.owner}` : '',
            '',
            ...r.topOwners.map((o) => `${o.userName}　${o.taskCount} 项`),
            r.topOwners.length === 0 ? '暂无任务' : ''
          ]
            .filter(Boolean)
            .join('\n')

          return (
            <div
              key={r.robot}
              title={tip}
              className={`flex items-center gap-2 py-1 min-w-0 ${r.rank === null ? 'opacity-60' : ''}`}
            >
              <span
                className={`num-mono text-[10px] font-bold w-6 shrink-0 ${RANK_STYLE[(r.rank ?? 99) - 1] ?? 'text-base-400'}`}
              >
                {r.rank === null ? '—' : `#${r.rank}`}
              </span>
              <Bot size={13} className="text-accent-bright shrink-0" />
              <span className="text-[12px] font-bold text-gray-100 shrink-0">{r.robot}</span>
              <span className="text-[9px] text-base-400 shrink-0">
                负责 {r.owner || '—'}
              </span>
              <span className="text-[9px] text-base-500 shrink-0">|</span>
              <span className="text-[9px] text-base-400 truncate">
                {r.topOwners.length > 0
                  ? r.topOwners.map((o) => `${o.userName}(${o.taskCount})`).join(' ')
                  : '暂无任务'}
              </span>
              <span className="ml-auto num-mono text-[10px] text-base-400 shrink-0">
                任务{r.taskCount}
                {r.overdueCount > 0 && <span className="text-red-500 ml-1">逾期{r.overdueCount}</span>}
              </span>
              <span className={`num-mono text-[14px] font-black w-16 text-right shrink-0 ${scoreClass(r.score)}`}>
                {fmtScore(r.score)}
              </span>
            </div>
          )
        })}
      </div>
    </>
  )
}

/* ---------------- 技术组 ---------------- */

function GroupView({ data }: { data: ScoresPayload }) {
  const { rows, totals } = data.group
  return (
    <>
      <div className="text-[10px] text-base-400 mb-1">
        共 {totals.count} 个技术组 · 合计{' '}
        <span className={`font-bold ${scoreClass(totals.score)}`}>{fmtScore(totals.score)}</span>
        <span className="ml-2">
          完成 {totals.done} · 逾期 {totals.overdue} · 共 {totals.tasks} 项
        </span>
      </div>
      <div className="divide-y divide-base-700">
        {rows.map((r) => {
          const tip = [
            `${r.group}　${fmtScore(r.score)}`,
            `${r.personCount} 人 · 任务 ${r.taskCount} · 完成 ${r.doneCount} · 逾期 ${r.overdueCount}`,
            '',
            ...r.members.map((m) => `${m.userName}　${fmtScore(m.score)}（${m.taskCount} 项）`)
          ]
            .filter(Boolean)
            .join('\n')

          return (
            <div
              key={r.group}
              title={tip}
              className={`flex items-center gap-2 py-1 min-w-0 ${r.rank === null ? 'opacity-60' : ''}`}
            >
              <span
                className={`num-mono text-[10px] font-bold w-6 shrink-0 ${RANK_STYLE[(r.rank ?? 99) - 1] ?? 'text-base-400'}`}
              >
                {r.rank === null ? '—' : `#${r.rank}`}
              </span>
              <Users size={13} className="text-accent-bright shrink-0" />
              <span className="text-[12px] font-bold text-gray-100 shrink-0 w-10">{r.group}</span>
              <span className="text-[9px] text-base-400 shrink-0">{r.personCount} 人</span>
              <span className="text-[9px] text-base-500 shrink-0">|</span>
              <span className="text-[9px] text-base-400 truncate">
                {r.members.length > 0
                  ? r.members.map((m) => `${m.userName}(${fmtScore(m.score)})`).join(' ')
                  : '暂无成员'}
              </span>
              <span className="ml-auto num-mono text-[10px] text-base-400 shrink-0">
                任务{r.taskCount}
                {r.overdueCount > 0 && <span className="text-red-500 ml-1">逾期{r.overdueCount}</span>}
              </span>
              <span className={`num-mono text-[14px] font-black w-16 text-right shrink-0 ${scoreClass(r.score)}`}>
                {fmtScore(r.score)}
              </span>
            </div>
          )
        })}
      </div>
    </>
  )
}