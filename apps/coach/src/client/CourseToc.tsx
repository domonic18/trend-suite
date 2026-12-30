import React from 'react'
import type { StudentCourseOutline } from '@trend-suite/contracts'
import type { Translate } from './errors.js'
import { ChevronRightIcon } from './icons.js'
import { tocProgress } from './layout.js'

/**
 * 课件区顶部的 markdown 式「目录」块：章 → 节，可收起；点节切换当前节。
 * 数据来自已拉取的课程大纲，不另起请求；展开态由面板持有（面包屑点课程名可回到目录）。
 */
export function CourseToc({
  t,
  outline,
  open,
  currentSectionId,
  onToggle,
  onSelect,
}: {
  t: Translate
  outline: StudentCourseOutline
  open: boolean
  currentSectionId: string | undefined
  onToggle: (open: boolean) => void
  onSelect: (courseId: string, sectionId: string) => void
}): React.ReactElement {
  const progress = tocProgress(outline)
  return (
    <details className="tc-cwToc" open={open} onToggle={(event) => onToggle(event.currentTarget.open)}>
      <summary>
        <ChevronRightIcon size={12} className="tc-tocChev" />
        <span>{t('course.toc')}</span>
        <small>
          {outline.title} · {t('course.sections', { count: progress.total })} ·{' '}
          {t('course.tocProgress', { pct: progress.pct })}
        </small>
      </summary>
      <nav className="tc-tocBody" aria-label={t('course.toc')}>
        {outline.chapters.map((chapter) => (
          <div className="tc-tocGrp" key={chapter.id}>
            {/* 章标题原样显示（云端标题自带「第一章 …」），与节头眉题同源 */}
            <div className="tc-tocCh">{chapter.title}</div>
            <ol>
              {chapter.sections.map((item) => {
                const current = item.id === currentSectionId
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      className={`tc-tocSec${current ? ' tc-on' : ''}`}
                      aria-current={current ? 'page' : undefined}
                      onClick={() => onSelect(outline.id, item.id)}
                    >
                      <span className="tc-tocNo">{item.order}</span>
                      <span className="tc-tocTitle">{item.title}</span>
                      {item.completed ? (
                        <span className="tc-tocSt tc-tocStDone">{t('course.tocDone')}</span>
                      ) : item.positionMs > 0 ? (
                        <span className="tc-tocSt">{t('course.tocDoing')}</span>
                      ) : null}
                    </button>
                  </li>
                )
              })}
            </ol>
          </div>
        ))}
      </nav>
    </details>
  )
}
