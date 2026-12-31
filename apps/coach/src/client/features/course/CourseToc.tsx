import React from 'react'
import type { StudentCourseOutline } from '@trend-suite/contracts'
import type { Translate } from '../../lib/errors.js'
import { PanelLeftIcon } from '../../lib/icons.js'
import { tocProgress } from './layout.js'

export const COURSE_TOC_ID = 'tc-course-toc'

/**
 * 课件整体左侧的课程目录：功能菜单栏与阅读区之间，章 → 节，点节切换当前节。
 * 宽屏是可收起的独立列，窄屏是左侧抽屉；数据来自已拉取的课程大纲，不另起请求。
 */
export function CourseToc({
  t,
  outline,
  open,
  collapsed,
  currentSectionId,
  onToggle,
  onSelect,
}: {
  t: Translate
  outline: StudentCourseOutline
  open: boolean
  collapsed: boolean
  currentSectionId: string | undefined
  onToggle: () => void
  onSelect: (courseId: string, sectionId: string) => void
}): React.ReactElement {
  const progress = tocProgress(outline)
  const summary = `${outline.title} · ${t('course.sections', { count: progress.total })} · ${t('course.tocProgress', { pct: progress.pct })}`
  return (
    <aside
      id={COURSE_TOC_ID}
      className={`tc-courseToc${collapsed ? ' tc-collapsed' : ''}`}
      aria-label={t('course.toc')}
      aria-hidden={!open}
    >
      <div className="tc-tocHeader">
        <div className="tc-tocHeading">
          <strong>{t('course.toc')}</strong>
          <small title={summary}>{summary}</small>
        </div>
        <button
          type="button"
          className="tc-iconBtn tc-tocCollapse"
          title={t('layout.collapseToc')}
          aria-label={t('layout.collapseToc')}
          onClick={onToggle}
        >
          <PanelLeftIcon size={15} />
        </button>
      </div>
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
    </aside>
  )
}
