import React from 'react'
import type { StudentBillingSummaryResponse } from '@trend-suite/contracts'
import { ApiError } from '../../lib/api.js'
import { errorText } from '../../lib/errors.js'
import type { Translate } from '../../lib/errors.js'
import { AlertIcon, InfoIcon } from '../../lib/icons.js'
import { Prose } from '../reader/DslBody.js'
import { retryAnswer, stopStreaming } from './chat-store.js'
import type { ChatMessage } from './chat-storage.js'
import { CitationChips, NearestTopics, UsageNote } from './fences.js'

/**
 * 一条消息：用户气泡，或伴学回答（流式 / 已停止 / 失败 / 完成）。
 * 完成的回答后面跟引用芯片、相邻知识点与额度说明；额度耗尽给充值入口而不是重试。
 */
export function ChatMessageView({
  message,
  courseId,
  billing,
  t,
}: {
  message: ChatMessage
  courseId: string
  billing: StudentBillingSummaryResponse | null
  t: Translate
}): React.ReactElement {
  const questionId = message.questionId
  const questionAttr = questionId === undefined ? {} : { 'data-question-id': questionId }
  if (message.role === 'user') {
    return (
      <div className="tc-chatMsg tc-chatUser" data-role="user" {...questionAttr}>
        <div className="tc-chatBubble">{message.text}</div>
      </div>
    )
  }

  const streaming = message.status === 'streaming'
  const quotaBlocked = message.status === 'failed' && message.errorCode === 'quota_exhausted'
  const errorMessage =
    message.status === 'failed' && !quotaBlocked
      ? errorText(new ApiError(message.errorCode ?? 'unknown', 0, message.errorMessage ?? ''), t)
      : ''
  const retry = (): void => {
    if (questionId === undefined) return
    retryAnswer(courseId, questionId)
  }

  return (
    <div
      className={`tc-chatMsg tc-chatAi${streaming ? ' tc-chatStreaming' : ''}`}
      data-role="assistant"
      {...questionAttr}
      {...(streaming ? { 'aria-busy': 'true' } : {})}
    >
      <div className="tc-chatWho">
        <span className="tc-chatAva" aria-hidden="true">
          势
        </span>
        <span>{t('chat.title')}</span>
      </div>
      {message.text !== '' ? (
        <div className="tc-prose tc-chatProse">
          <Prose text={message.text} headingIds={false} />
        </div>
      ) : null}
      {streaming && message.text === '' ? (
        <div className="tc-chatThinking">
          <span className="tc-chatCursor" aria-hidden="true" />
          {t('chat.thinking')}
        </div>
      ) : null}
      {streaming ? (
        <div className="tc-chatActions">
          <button type="button" className="tc-chatStopBtn" onClick={() => stopStreaming(courseId)}>
            {t('chat.stop')}
          </button>
        </div>
      ) : null}
      {message.status === 'stopped' ? (
        <div className="tc-chatActions">
          <span className="tc-chatStopped">{t('chat.stopped')}</span>
          {questionId !== undefined ? (
            <button type="button" className="tc-chatRetry" onClick={retry}>
              {t('chat.retry')}
            </button>
          ) : null}
        </div>
      ) : null}
      {message.status === 'failed' ? (
        quotaBlocked ? (
          <div className="tc-chatNotice tc-chatNoticeWarn" role="alert">
            <AlertIcon size={14} />
            <div className="tc-chatNoticeBody">
              <b>{t('chat.quotaTitle')}</b> {t('chat.quotaBody')}
              {billing !== null && billing.rechargeUrl !== null ? (
                <>
                  {' '}
                  <a href={billing.rechargeUrl} target="_blank" rel="noopener noreferrer">
                    {t('chat.recharge')} →
                  </a>
                </>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="tc-chatActions">
            <span className="tc-chatStopped tc-error">
              {t('chat.failed')}：{errorMessage}
            </span>
            {questionId !== undefined ? (
              <button type="button" className="tc-chatRetry" onClick={retry}>
                {t('chat.retry')}
              </button>
            ) : null}
          </div>
        )
      ) : null}
      {message.status === 'done' ? (
        <>
          {message.outcome === 'not_covered' ? (
            <div className="tc-chatNotice" role="status">
              <InfoIcon size={14} />
              <div className="tc-chatNoticeBody">{t('chat.notCovered')}</div>
            </div>
          ) : null}
          {message.citations !== undefined && message.citations.length > 0 ? (
            <CitationChips citations={message.citations} t={t} />
          ) : null}
          {message.outcome === 'not_covered' &&
          message.nearest !== undefined &&
          message.nearest.length > 0 ? (
            <NearestTopics topics={message.nearest} t={t} />
          ) : null}
          {message.usage !== undefined ? <UsageNote usage={message.usage} t={t} /> : null}
        </>
      ) : null}
    </div>
  )
}
