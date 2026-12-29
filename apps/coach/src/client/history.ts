/**
 * 课程面板「历史提问」列表的纯逻辑：从宿主的会话列表快照挑出学员可见的
 * 最近问答会话（过滤空白会话与子代理/侧会话，按最近更新排序，最多 20 条），
 * 并把更新时间格式化为可读标签。
 */

export const HISTORY_LIMIT = 20

export interface HistorySessionSummaryLike {
  id: string
  title?: string
  displayTitle?: string
  origin?: string
  blank?: boolean
  updatedAt?: number
}

export interface HistorySessionListLike {
  ids?: readonly string[]
  byId?: Readonly<Record<string, HistorySessionSummaryLike>>
}

export interface HistoryRow {
  id: string
  title: string
  updatedAt: number
}

const HIDDEN_ORIGINS = new Set(['subagent', 'side'])

export function selectHistoryRows(
  state: HistorySessionListLike | null | undefined,
  limit = HISTORY_LIMIT,
): HistoryRow[] {
  const byId = state?.byId ?? {}
  const ids =
    state?.ids && state.ids.length > 0 ? state.ids : Object.keys(byId)
  const rows: HistoryRow[] = []
  for (const id of ids) {
    const summary = byId[id]
    if (!summary) continue
    if (summary.blank === true) continue
    if (summary.origin !== undefined && HIDDEN_ORIGINS.has(summary.origin)) continue
    const title = (summary.title ?? '').trim()
    rows.push({
      id,
      title,
      updatedAt: typeof summary.updatedAt === 'number' ? summary.updatedAt : 0,
    })
  }
  rows.sort((left, right) => right.updatedAt - left.updatedAt)
  return rows.slice(0, Math.max(0, limit))
}

export type HistoryTimeLabel =
  | { kind: 'none'; text: '' }
  | { kind: 'clock'; text: string }
  | { kind: 'yesterday'; text: '' }
  | { kind: 'daysAgo'; text: ''; days: number }
  | { kind: 'date'; text: string }

const DAY_MS = 24 * 60 * 60 * 1000

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value)
}

export function historyTimeLabel(updatedAt: number, now: number): HistoryTimeLabel {
  if (!updatedAt || !Number.isFinite(updatedAt)) return { kind: 'none', text: '' }
  const then = new Date(updatedAt)
  const current = new Date(now)
  const startOfToday = new Date(
    current.getFullYear(),
    current.getMonth(),
    current.getDate(),
  ).getTime()
  const startOfThen = new Date(
    then.getFullYear(),
    then.getMonth(),
    then.getDate(),
  ).getTime()
  const days = Math.round((startOfToday - startOfThen) / DAY_MS)
  if (days <= 0) {
    return { kind: 'clock', text: `${pad2(then.getHours())}:${pad2(then.getMinutes())}` }
  }
  if (days === 1) return { kind: 'yesterday', text: '' }
  if (days < 7) return { kind: 'daysAgo', text: '', days }
  return { kind: 'date', text: `${then.getMonth() + 1}-${then.getDate()}` }
}
