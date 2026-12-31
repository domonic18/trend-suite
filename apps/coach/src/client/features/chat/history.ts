import type { Translate } from '../../lib/errors.js'
/**
 * 伴学会话列表的纯逻辑：会话按更新时间分成 今天 / 昨天 / 更早 三组，
 * 更新时间格式化为行内时间标签（今天显示时刻，昨天显示「昨天」，更早显示 N 天前或月-日）。
 */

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

export type SessionGroupKey = 'today' | 'yesterday' | 'earlier'

export interface SessionGroup<T> {
  key: SessionGroupKey
  sessions: T[]
}

/** 会话按更新时间倒序后分三组；没有会话的组不出现，同组内保持倒序。 */
export function groupSessions<T extends { id: string; updatedAt: number }>(
  sessions: readonly T[],
  now: number,
): SessionGroup<T>[] {
  const sorted = [...sessions].sort((left, right) => right.updatedAt - left.updatedAt)
  const groups: SessionGroup<T>[] = []
  for (const session of sorted) {
    const label = historyTimeLabel(session.updatedAt, now)
    const key: SessionGroupKey =
      label.kind === 'clock' ? 'today' : label.kind === 'yesterday' ? 'yesterday' : 'earlier'
    const last = groups.at(-1)
    if (last?.key === key) last.sessions.push(session)
    else groups.push({ key, sessions: [session] })
  }
  return groups
}

/** 会话标题：还没有首问定题时显示「未命名对话」。 */
export function sessionLabel(session: { title: string }, t: Translate): string {
  return session.title === '' ? t('chat.untitled') : session.title
}

/** 会话行的时间：一分钟内「刚刚」，今天显示时刻，昨天显示「昨天」，更早显示 N 天前或月-日。 */
export function sessionStamp(updatedAt: number, now: number, t: Translate): string {
  if (updatedAt > now - 60_000) return t('chat.justNow')
  const label = historyTimeLabel(updatedAt, now)
  if (label.kind === 'clock' || label.kind === 'date') return label.text
  if (label.kind === 'yesterday') return t('chat.groupYesterday')
  if (label.kind === 'daysAgo') return t('chat.daysAgo', { days: label.days })
  return ''
}
