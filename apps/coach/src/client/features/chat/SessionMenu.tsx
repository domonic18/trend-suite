import React, { useEffect, useMemo } from 'react'
import type { CourseChat } from './chat-storage.js'
import { groupSessions, sessionLabel, type SessionGroupKey } from './history.js'
import { SessionRow } from './SessionRow.js'
import type { Translate } from '../../lib/errors.js'
import { useDismissibleMenu } from '../../lib/hooks/useDismissibleMenu.js'
import { useNow } from '../../lib/hooks/useNow.js'
import { ChevronDownIcon, PlusIcon } from '../../lib/icons.js'

function groupLabel(key: SessionGroupKey, t: Translate): string {
  if (key === 'today') return t('chat.groupToday')
  if (key === 'yesterday') return t('chat.groupYesterday')
  return t('chat.groupEarlier')
}

/**
 * 会话切换器：当前会话标题即触发器，点开本机会话列表（按今天 / 昨天 / 更早分组）；
 * 顶部「新对话」，行 hover 出重命名 / 删除（删除两步行内确认）；外点 / Esc 收起。
 */
export function SessionMenu({
  t,
  courseId,
  chat,
  onNew,
}: {
  t: Translate
  courseId: string
  chat: CourseChat
  onNew: () => void
}): React.ReactElement {
  const { open, setOpen, menuId, rootRef, triggerRef, close } = useDismissibleMenu()
  const now = useNow(open)

  useEffect(() => {
    setOpen(false)
  }, [courseId, setOpen])

  const current = chat.sessions.find((session) => session.id === chat.currentId)
  const title = current === undefined ? t('chat.newSession') : sessionLabel(current, t)
  const groups = useMemo(() => groupSessions(chat.sessions, now), [chat.sessions, now])

  return (
    <div className="tc-chatSessionWrap" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="tc-chatSessionCur"
        title={t('chat.sessionList')}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="tc-chatSessionCurText">{title}</span>
        <ChevronDownIcon size={12} className="tc-chatSessionChev" />
      </button>
      {open ? (
        <div className="tc-chatHistoryPop" id={menuId} role="menu" aria-label={t('chat.sessionList')}>
          <button
            type="button"
            role="menuitem"
            className="tc-chatNew"
            onClick={() => {
              onNew()
              close()
            }}
          >
            <PlusIcon size={13} />
            {t('chat.newSession')}
          </button>
          <div className="tc-chatHistoryList">
            {groups.length === 0 ? (
              <div className="tc-chatHistoryEmpty">{t('chat.noSessions')}</div>
            ) : (
              groups.map((group) => (
                <React.Fragment key={group.key}>
                  <div className="tc-chatGrp">{groupLabel(group.key, t)}</div>
                  {group.sessions.map((session) => (
                    <SessionRow
                      key={session.id}
                      t={t}
                      courseId={courseId}
                      session={session}
                      current={session.id === chat.currentId}
                      now={now}
                      onPicked={close}
                    />
                  ))}
                </React.Fragment>
              ))
            )}
          </div>
        </div>
      ) : null}
    </div>
  )
}
