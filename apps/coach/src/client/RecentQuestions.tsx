import React, { useMemo, useSyncExternalStore } from 'react'
import {
  getChatStoreSnapshot,
  subscribeChatStore,
} from './chat-store.js'
import type { RecentQuestion } from './chat-storage.js'
import type { Translate } from './errors.js'
import { historyTimeLabel } from './history.js'

export interface RecentQuestionsProps {
  t: Translate
  activeCourseId: string | null
  onOpen: (entry: RecentQuestion) => void
}

function timeText(t: Translate, at: number): string {
  const label = historyTimeLabel(at, Date.now())
  if (label.kind === 'yesterday') return t('recent.yesterday')
  if (label.kind === 'daysAgo') return t('recent.daysAgo', { count: label.days })
  return label.text
}

/** 课程面板左列树底的「最近提问」：本机最近问过的问题，点开回到该课对话并定位到该问题。 */
export function RecentQuestions({
  t,
  activeCourseId,
  onOpen,
}: RecentQuestionsProps): React.ReactElement {
  const store = useSyncExternalStore(
    subscribeChatStore,
    getChatStoreSnapshot,
    getChatStoreSnapshot,
  )
  const rows = useMemo(() => {
    const recent = store.recent
    if (activeCourseId === null) return recent
    return [
      ...recent.filter((entry) => entry.courseId === activeCourseId),
      ...recent.filter((entry) => entry.courseId !== activeCourseId),
    ]
  }, [store.recent, activeCourseId])

  return (
    <div className="tc-recent">
      <div className="tc-recentHead">
        <span>{t('recent.title')}</span>
        <small>{t('recent.hint')}</small>
      </div>
      {rows.length === 0 ? (
        <p className="tc-recentEmpty">{t('recent.empty')}</p>
      ) : (
        <ul className="tc-recentList">
          {rows.map((entry) => {
            const time = timeText(t, entry.at)
            return (
              <li key={`${entry.courseId}:${entry.questionId}`}>
                <button
                  type="button"
                  className="tc-recentRow"
                  title={entry.title}
                  onClick={() => onOpen(entry)}
                >
                  <span className="tc-recentTitle">{entry.title || t('recent.untitled')}</span>
                  {entry.courseId !== activeCourseId && entry.courseTitle !== '' ? (
                    <span className="tc-recentCourse">{entry.courseTitle}</span>
                  ) : null}
                  {time !== '' ? <span className="tc-recentTime">{time}</span> : null}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
