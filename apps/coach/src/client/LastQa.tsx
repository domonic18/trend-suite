import React from 'react'
import type { StudentCitation } from '@trend-suite/contracts'
import type { CoachLastQa } from '../shared/model.js'
import type { Translate } from './errors.js'
import { SparkIcon } from './icons.js'

/**
 * 只展示 DSH 对话里最近一次云端答疑的引用卡片，供跳回原片。
 * 这里没有输入框、没有消息流；完整回答留在 DSH 自己的对话里。
 */
export function LastQa({
  t,
  lastQa,
  onOpenCitation,
  onOpenSection,
}: {
  t: Translate
  lastQa: CoachLastQa
  onOpenCitation: (citation: StudentCitation) => void
  onOpenSection: (courseId: string | undefined, sectionId: string, title: string) => void
}): React.ReactElement | null {
  if (lastQa.outcome === 'error') {
    return (
      <section className="tc-lastQa" aria-label={t('lastQa.title')}>
        <div className="tc-lastQaHead">
          <SparkIcon size={13} />
          <b>{t('lastQa.title')}</b>
        </div>
        <div className="tc-lastQaNote tc-error" role="alert">
          {t('lastQa.failed')}
          {lastQa.errorCode === 'quota_exhausted' ? ` ${t('ask.quotaTitle')}` : ''}
        </div>
      </section>
    )
  }
  if (lastQa.citations.length === 0 && lastQa.nearest.length === 0) return null
  return (
    <section className="tc-lastQa" aria-label={t('lastQa.title')}>
      <div className="tc-lastQaHead">
        <SparkIcon size={13} />
        <b>{t('lastQa.title')}</b>
        {lastQa.usage !== undefined ? (
          <span className="tc-lastQaUsage">
            {lastQa.usage.balance === null
              ? t('ask.usageNoBalance', { charged: lastQa.usage.charged })
              : t('ask.usage', {
                  charged: lastQa.usage.charged,
                  balance: lastQa.usage.balance,
                })}
          </span>
        ) : null}
      </div>
      {lastQa.outcome === 'not_covered' ? (
        <div className="tc-lastQaNote">{t('ask.notCovered')}</div>
      ) : null}
      {lastQa.citations.length > 0 ? (
        <div className="tc-citations">
          {lastQa.citations.map((citation) => (
            <button
              type="button"
              className="tc-citationChip"
              key={`${citation.segmentId}-${citation.number}`}
              title={`${citation.sectionTitle} · ${citation.label}`}
              onClick={() => onOpenCitation(citation)}
            >
              <b>{citation.number}</b>
              <span>{citation.label} · {citation.sectionTitle}</span>
            </button>
          ))}
        </div>
      ) : null}
      {lastQa.outcome === 'not_covered' && lastQa.nearest.length > 0 ? (
        <div className="tc-lastQaNearest">
          <span>{t('ask.nearest')}</span>
          <div className="tc-actions">
            {lastQa.nearest.map((topic) => (
              <button
                type="button"
                className="tc-suggestion"
                key={`${topic.courseId ?? ''}-${topic.sectionId}`}
                onClick={() => onOpenSection(topic.courseId, topic.sectionId, topic.title)}
              >
                {topic.title}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      <p className="tc-lastQaHint">
        {lastQa.citations.length > 0 ? t('lastQa.hint') : t('lastQa.hintNoCite')}
      </p>
    </section>
  )
}
