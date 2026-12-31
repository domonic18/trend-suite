import React, { useRef, useState } from 'react'
import { SESSION_TITLE_MAX } from './chat-keys.js'
import type { ChatSession } from './chat-storage.js'
import { sessionLabel, sessionStamp } from './history.js'
import { renameSession, deleteSession, switchSession } from './chat-store.js'
import type { Translate } from '../../lib/errors.js'
import { PencilIcon, TrashIcon } from '../../lib/icons.js'

type RowMode = 'idle' | 'rename' | 'confirm'

/** 会话行：点行切换；hover 出重命名 / 删除；重命名行内输入（Enter / 失焦提交，Esc 取消），删除两步确认。 */
export function SessionRow({
  t,
  courseId,
  session,
  current,
  now,
  onPicked,
}: {
  t: Translate
  courseId: string
  session: ChatSession
  current: boolean
  now: number
  onPicked: () => void
}): React.ReactElement {
  const [mode, setMode] = useState<RowMode>('idle')
  const [draft, setDraft] = useState(session.title)
  const settledRef = useRef(false)
  const label = sessionLabel(session, t)
  const stamp = sessionStamp(session.updatedAt, now, t)

  const commitRename = (cancel: boolean): void => {
    if (settledRef.current) return
    settledRef.current = true
    if (!cancel) renameSession(courseId, session.id, draft)
    setMode('idle')
  }

  return (
    <div
      className={`tc-chatSessionRow${current ? ' tc-on' : ''}${mode === 'confirm' ? ' tc-confirm' : ''}`}
      data-session-id={session.id}
    >
      {mode === 'rename' ? (
        <input
          className="tc-chatRename"
          value={draft}
          maxLength={SESSION_TITLE_MAX}
          aria-label={t('chat.rename')}
          autoFocus
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={() => {
            if (settledRef.current) return
            settledRef.current = true
            renameSession(courseId, session.id, draft)
            setMode('idle')
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Enter') {
              event.preventDefault()
              commitRename(false)
            } else if (event.key === 'Escape') {
              // Esc 只取消重命名、不关会话列表。
              event.preventDefault()
              event.stopPropagation()
              commitRename(true)
            }
          }}
        />
      ) : mode === 'confirm' ? (
        <>
          <span className="tc-chatConfirmText">
            <b>{t('chat.delete')}</b>
            {t('chat.deleteConfirm')}
          </span>
          <button
            type="button"
            className="tc-chatConfirmYes"
            onClick={() => deleteSession(courseId, session.id)}
          >
            {t('chat.delete')}
          </button>
          <button type="button" className="tc-chatConfirmNo" autoFocus onClick={() => setMode('idle')}>
            {t('chat.cancel')}
          </button>
        </>
      ) : (
        <>
          <button
            type="button"
            role="menuitem"
            className="tc-chatSessionPick"
            title={label}
            aria-current={current ? 'true' : undefined}
            onClick={() => {
              switchSession(courseId, session.id)
              onPicked()
            }}
          >
            <span className="tc-chatSessionTitle">{label}</span>
            {stamp === '' ? null : (
              <time className="tc-chatSessionTime" dateTime={new Date(session.updatedAt).toISOString()}>
                {stamp}
              </time>
            )}
          </button>
          <span className="tc-chatSessionActs">
            <button
              type="button"
              title={t('chat.rename')}
              aria-label={t('chat.rename')}
              onClick={() => {
                settledRef.current = false
                setDraft(session.title)
                setMode('rename')
              }}
            >
              <PencilIcon size={12} />
            </button>
            <button
              type="button"
              className="tc-chatSessionDel"
              title={t('chat.delete')}
              aria-label={t('chat.delete')}
              onClick={() => setMode('confirm')}
            >
              <TrashIcon size={12} />
            </button>
          </span>
        </>
      )}
    </div>
  )
}
