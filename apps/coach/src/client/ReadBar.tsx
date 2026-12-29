import React, { useState } from 'react'
import type { LessonHeading } from './course.js'
import type { Translate } from './errors.js'
import { SparkIcon } from './icons.js'

const READBAR_KEY = 'trend-coach.readbar.v1'

function loadOpen(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(READBAR_KEY) === '1'
  } catch {
    return false
  }
}

function saveOpen(open: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(READBAR_KEY, open ? '1' : '0')
  } catch {
    /* 存储不可用时只是不记住折叠状态 */
  }
}

export interface ReadBarProps {
  t: Translate
  numberLabel: string
  sectionTitle: string
  headings: readonly LessonHeading[]
  widgetCount: number
  quizCount: number
  widgetsAnchorId: string
  quizAnchorId: string
  activeAnchor: string | null
  onScrollTo: (id: string) => void
  watchPct: number
  watchedCount: number
  clipCount: number
  completed: boolean
  onAskSection: () => void
}

/** 阅读区顶部可折叠阅读条：原右栏「本节栏」并入此处——大纲、进度与向伴学问本节。 */
export function ReadBar({
  t,
  numberLabel,
  sectionTitle,
  headings,
  widgetCount,
  quizCount,
  widgetsAnchorId,
  quizAnchorId,
  activeAnchor,
  onScrollTo,
  watchPct,
  watchedCount,
  clipCount,
  completed,
  onAskSection,
}: ReadBarProps): React.ReactElement {
  const [open, setOpen] = useState<boolean>(loadOpen)
  const anchorClass = (id: string): string =>
    `tc-readBarAnchor${activeAnchor === id ? ' tc-readBarAnchorOn' : ''}`
  const pct = Math.min(Math.max(watchPct, 0), 100)
  const meta = `${t('readBar.meta', {
    progress: watchPct,
    watched: watchedCount,
    total: clipCount,
    quizzes: quizCount,
  })}${completed ? ` · ${t('course.completed')}` : ''}`
  const hasAnchors = headings.length > 0 || widgetCount > 0 || quizCount > 0

  return (
    <details
      className="tc-readBar"
      open={open}
      onToggle={(event) => {
        const next = event.currentTarget.open
        if (next === open) return
        setOpen(next)
        saveOpen(next)
      }}
    >
      <summary className="tc-readBarSummary">
        <span className="tc-readBarTitle">
          {numberLabel !== '' ? `${numberLabel} · ` : ''}
          {sectionTitle}
        </span>
        <span className="tc-readBarMeta">{meta}</span>
        <span className="tc-readBarChevron">{open ? t('readBar.collapse') : t('readBar.expand')}</span>
      </summary>
      <div className="tc-readBarPanel">
        {hasAnchors ? (
          <div className="tc-readBarToc">
            {headings.map((heading) => (
              <button
                key={heading.id}
                type="button"
                data-level={heading.level}
                className={anchorClass(heading.id)}
                onClick={() => onScrollTo(heading.id)}
              >
                {heading.text}
              </button>
            ))}
            {widgetCount > 0 ? (
              <button
                type="button"
                className={anchorClass(widgetsAnchorId)}
                onClick={() => onScrollTo(widgetsAnchorId)}
              >
                {t('readBar.widgets')}
              </button>
            ) : null}
            {quizCount > 0 ? (
              <button
                type="button"
                className={anchorClass(quizAnchorId)}
                onClick={() => onScrollTo(quizAnchorId)}
              >
                {t('readBar.quiz')}
              </button>
            ) : null}
          </div>
        ) : (
          <p className="tc-hint tc-readBarEmpty">{t('readBar.empty')}</p>
        )}
        <div className="tc-readBarFoot">
          <div
            className="tc-progressTrack"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={watchPct}
          >
            <div className="tc-progressFill" style={{ inlineSize: `${pct}%` }} />
          </div>
          <button
            type="button"
            className="tc-readBarAsk"
            title={t('readBar.askTitle')}
            onClick={onAskSection}
          >
            <SparkIcon size={12} />
            {t('readBar.ask')}
          </button>
        </div>
      </div>
    </details>
  )
}
