import React, { useMemo } from 'react'
import type { Translate } from './errors.js'
import {
  historyTimeLabel,
  selectHistoryRows,
  type HistorySessionListLike,
  type HistoryTimeLabel,
} from './history.js'

interface SessionsSelectorHook {
  <Selected>(
    selector: (state: HistorySessionListLike) => Selected,
    equal?: (left: Selected, right: Selected) => boolean,
  ): Selected
}

export interface HistoryListProps {
  t: Translate
  /** 打开本机历史会话并切到对话面。 */
  openSession: (sessionId: string) => void
  /** 宿主全局标准 prop：会话列表快照选择器。 */
  useSessions: SessionsSelectorHook
}

export function historyTimeText(t: Translate, label: HistoryTimeLabel): string {
  if (label.kind === 'yesterday') return t('history.yesterday')
  if (label.kind === 'daysAgo') return t('history.daysAgo', { count: label.days })
  return label.text
}

/** 课程面板左列树底的「历史提问」：本机最近问答会话，点开走宿主 openSession。 */
export function HistoryList({ t, openSession, useSessions }: HistoryListProps): React.ReactElement {
  const list = useSessions((state) => state)
  const rows = useMemo(() => selectHistoryRows(list), [list])
  return (
    <div className="tc-hist" data-tc-history="">
      <div className="tc-histHead">
        <span>{t('history.title')}</span>
        <small>{t('history.hint')}</small>
      </div>
      {rows.length === 0 ? (
        <p className="tc-histEmpty">{t('history.empty')}</p>
      ) : (
        <ul className="tc-histList">
          {rows.map((row) => {
            const time = historyTimeText(t, historyTimeLabel(row.updatedAt, Date.now()))
            return (
              <li key={row.id}>
                <button
                  type="button"
                  className="tc-histRow"
                  title={row.title || t('history.untitled')}
                  onClick={() => openSession(row.id)}
                >
                  <span className="tc-histTitle">{row.title || t('history.untitled')}</span>
                  {time ? <span className="tc-histTime">{time}</span> : null}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
