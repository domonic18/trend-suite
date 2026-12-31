import React, { useState } from 'react'
import type { StudentCourseSummary } from '@trend-suite/contracts'
import { errorText } from '../../lib/errors.js'
import type { Translate } from '../../lib/errors.js'
import { formatMonthDay } from '../../lib/format.js'
import { ArrowRightIcon, SearchIcon } from '../../lib/icons.js'
import { courseCardStatus, filterCourses } from './layout.js'
import { ErrorPanel, LoadingLine } from '../../lib/ui.js'

/** 课程卡状态文案：未开始 / 学习中 / 已完成。 */
function statusLabel(t: Translate, course: StudentCourseSummary, status: ReturnType<typeof courseCardStatus>): string {
  if (status === 'done') return t('course.statusDone')
  if (status === 'doing') return t('course.statusDoing')
  return t('course.statusIdle')
}

/** 进度行文案：未开始 / 已学 n / 共 m 节 / 已学完。 */
function progressLabel(t: Translate, course: StudentCourseSummary, status: ReturnType<typeof courseCardStatus>): string {
  if (status === 'done') return t('course.progressDone', { total: course.sectionCount })
  if (status === 'doing') return t('course.progressDoing', { done: course.completedSectionCount, total: course.sectionCount })
  return t('course.progressIdle')
}

/** 卡尾行动文案：学习中给「继续学习」，没学过给「开始学习」，学完给「再看一遍」。 */
function ctaLabel(t: Translate, status: ReturnType<typeof courseCardStatus>): string {
  if (status === 'done') return t('course.again')
  if (status === 'doing') return t('course.continue')
  return t('course.start')
}

/**
 * 我的课程（登录后的默认落地）：封面卡片网格 + 课程名搜索 + 学习进度。
 * 整卡可点，CTA 文案按进度定；无封面回退课程名首字色块（纯色，无渐变）。
 */
export function CourseListView({
  t,
  courses,
  loading,
  error,
  onOpen,
  onRetry,
}: {
  t: Translate
  courses: StudentCourseSummary[] | null
  loading: boolean
  error: unknown
  onOpen: (courseId: string) => void
  onRetry: () => void
}): React.ReactElement {
  const [query, setQuery] = useState('')
  const [brokenCovers, setBrokenCovers] = useState<ReadonlySet<string>>(() => new Set())
  const visible = courses === null ? [] : filterCourses(courses, query)

  return (
    <section className="tc-courseCards" aria-label={t('course.listTitle')}>
      <div className="tc-coursesHead">
        <h1>{t('course.listTitle')}</h1>
        {courses !== null ? (
          <p className="tc-coursesSub">{t('course.listSub', { count: courses.length })}</p>
        ) : null}
        {courses !== null && courses.length > 0 ? (
          <label className="tc-courseSearch">
            <SearchIcon size={14} />
            <input
              type="search"
              value={query}
              placeholder={t('course.searchPlaceholder')}
              aria-label={t('course.searchPlaceholder')}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
        ) : null}
      </div>

      {courses === null ? (
        loading ? (
          <LoadingLine label={t('courses.loading')} />
        ) : error !== null && error !== undefined ? (
          <ErrorPanel
            title={t('error.list')}
            message={errorText(error, t)}
            actionLabel={t('action.retry')}
            onAction={onRetry}
          />
        ) : null
      ) : courses.length === 0 ? (
        <div className="tc-coursesEmpty">
          <b>{t('courses.empty')}</b>
          {t('courses.emptyHint')}
        </div>
      ) : visible.length === 0 ? (
        <div className="tc-coursesEmpty">
          <b>{t('course.noMatch')}</b>
          {t('course.noMatchHint')}
        </div>
      ) : (
        <div className="tc-coursesGrid">
          {visible.map((course) => {
            const status = courseCardStatus(course)
            const pct = Math.min(Math.max(course.progress, 0), 100)
            return (
              <button
                type="button"
                key={course.id}
                className={`tc-courseCard${status === 'done' ? ' tc-courseCardDone' : ''}`}
                aria-label={`${course.title} · ${ctaLabel(t, status)}`}
                onClick={() => onOpen(course.id)}
              >
                <span className="tc-courseCardCover">
                  <span className="tc-courseCardMono" aria-hidden="true">
                    {Array.from(course.title.trim())[0] ?? '?'}
                  </span>
                  {course.coverUrl !== undefined && course.coverUrl !== null && !brokenCovers.has(course.id) ? (
                    <img
                      src={course.coverUrl}
                      alt=""
                      loading="lazy"
                      onError={() =>
                        setBrokenCovers((previous) => new Set(previous).add(course.id))
                      }
                    />
                  ) : null}
                </span>
                <span className="tc-courseCardBody">
                  <span className="tc-courseCardTitle">
                    <span className="tc-courseCardName">{course.title}</span>
                    <span
                      className={`tc-courseStatus${
                        status === 'doing' ? ' tc-courseStatusDoing' : status === 'done' ? ' tc-courseStatusDone' : ''
                      }`}
                    >
                      {statusLabel(t, course, status)}
                    </span>
                  </span>
                  <span className="tc-courseCardMeta">
                    {t('course.sections', { count: course.sectionCount })} ·{' '}
                    {t('course.updated', { date: formatMonthDay(course.updatedAt) })}
                  </span>
                  <span className="tc-courseCardProg">
                    <span>{progressLabel(t, course, status)}</span>
                    <b>{course.progress}%</b>
                  </span>
                  <span className="tc-courseCardBar">
                    <span className="tc-courseCardBarFill" style={{ inlineSize: `${pct}%` }} />
                  </span>
                </span>
                <span className="tc-courseCardCta">
                  {ctaLabel(t, status)}
                  <ArrowRightIcon size={14} />
                </span>
              </button>
            )
          })}
        </div>
      )}
    </section>
  )
}
