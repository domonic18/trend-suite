import React from 'react'
import type { RefObject } from 'react'
import type { StudentBillingSummaryResponse } from '@trend-suite/contracts'
import { stopStreaming } from './chat-store.js'
import type { Translate } from '../../lib/errors.js'
import { SendIcon } from '../../lib/icons.js'

const INPUT_MAX = 2000

/**
 * 输入区：多行输入（Enter 发送、Shift+Enter 换行、输入法合成中不发送）、
 * 额度条（有充值链接时可点）、流式时的停止钮与发送钮。
 */
export function ChatComposer({
  t,
  courseId,
  streaming,
  input,
  billing,
  inputRef,
  onInput,
  onSubmit,
}: {
  t: Translate
  courseId: string | null
  streaming: boolean
  input: string
  billing: StudentBillingSummaryResponse | null
  inputRef: RefObject<HTMLTextAreaElement | null>
  onInput: (text: string) => void
  onSubmit: () => void
}): React.ReactElement {
  const onInputKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
    event.preventDefault()
    onSubmit()
  }
  return (
    <div className="tc-chatComposer">
      <div className="tc-chatInputWrap">
        <textarea
          ref={inputRef}
          className="tc-chatInput"
          value={input}
          rows={2}
          maxLength={INPUT_MAX}
          placeholder={t('chat.placeholder')}
          aria-label={t('chat.placeholder')}
          disabled={courseId === null}
          onChange={(event) => onInput(event.target.value)}
          onKeyDown={onInputKeyDown}
        />
        <div className="tc-chatBar">
          {billing !== null ? (
            billing.rechargeUrl !== null ? (
              <a
                className="tc-chatQuota"
                href={billing.rechargeUrl}
                target="_blank"
                rel="noopener noreferrer"
                title={t('chat.quotaTitle')}
              >
                {t('chat.quota', { balance: billing.balance })}
              </a>
            ) : (
              <span className="tc-chatQuota">{t('chat.quota', { balance: billing.balance })}</span>
            )
          ) : null}
          {streaming && courseId !== null ? (
            <button type="button" className="tc-chatStopBtn" onClick={() => stopStreaming(courseId)}>
              {t('chat.stop')}
            </button>
          ) : null}
          <button
            type="button"
            className="tc-chatSend"
            title={t('chat.send')}
            aria-label={t('chat.send')}
            disabled={courseId === null || streaming || input.trim() === ''}
            onClick={onSubmit}
          >
            <SendIcon size={14} />
          </button>
        </div>
      </div>
      <div className="tc-chatHint">
        <span>{t('chat.inputHint')}</span>
        <span>{input.length > 0 ? t('chat.count', { count: input.length }) : t('chat.localNote')}</span>
      </div>
    </div>
  )
}
