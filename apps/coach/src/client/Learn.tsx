import React, { useEffect, useRef, useState } from 'react'
import type {
  StudentClip,
  StudentCourseOutline,
  StudentCourseOutlineResponse,
  StudentCourseSummary,
  StudentPlayback,
  StudentPlaybackRequest,
  StudentPlaybackResponse,
  StudentSection,
  StudentSectionResponse,
} from '@trend-suite/contracts'
import { apiRequest } from './api.js'
import { ClipPlayer } from './ClipPlayer.js'
import { errorText } from './errors.js'
import type { Translate } from './errors.js'
import { formatClock } from './format.js'
import { DslBody } from './DslBody.js'
import {
  BookIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  PlayIcon,
  SparkIcon,
} from './icons.js'
import type { JumpTarget, LearnNav } from './types.js'
import { ErrorPanel, LoadingLine } from './ui.js'

export function CoachLearn({
  t,
  courses,
  loading,
  error,
  onRetry,
  nav,
  onNavigate,
  onSectionLoaded,
  onAskSection,
  onClipProgress,
}: {
  t: Translate
  courses: StudentCourseSummary[] | null
  loading: boolean
  error: unknown
  onRetry: () => void
  nav: LearnNav
  onNavigate: (nav: LearnNav) => void
  onSectionLoaded: (section: StudentSection) => void
  onAskSection: (section: StudentSection) => void
  onClipProgress: (section: StudentSection, positionMs: number) => void
}): React.ReactElement {
  if (nav.kind === 'course') {
    return (
      <CourseOutline
        t={t}
        courseId={nav.courseId}
        onBack={() => onNavigate({ kind: 'courses' })}
        onOpenSection={(courseId, sectionId) =>
          onNavigate({ kind: 'section', courseId, sectionId })
        }
      />
    )
  }
  if (nav.kind === 'section') {
    return (
      <SectionReader
        t={t}
        courseId={nav.courseId}
        sectionId={nav.sectionId}
        jump={nav.jump}
        onNavigate={onNavigate}
        onSectionLoaded={onSectionLoaded}
        onAskSection={onAskSection}
        onClipProgress={onClipProgress}
      />
    )
  }

  return (
    <div className="tc-scroll">
      <div className="tc-sectionLead">
        <div>
          <h2>{t('courses.title')}</h2>
          <p>{t('courses.description')}</p>
        </div>
      </div>
      <p className="tc-infoNote">{t('learn.askHint')}</p>
      {courses === null ? (
        error !== null && error !== undefined ? (
          <ErrorPanel
            title={t('error.list')}
            message={errorText(error, t)}
            actionLabel={t('action.retry')}
            onAction={onRetry}
          />
        ) : (
          <LoadingLine label={t('courses.loading')} />
        )
      ) : (
        <>
          {error !== null && error !== undefined ? (
            <ErrorPanel
              title={t('error.list')}
              message={errorText(error, t)}
              actionLabel={t('courses.reload')}
              onAction={onRetry}
            />
          ) : null}
          {courses.length === 0 ? (
            <div className="tc-center">
              <BookIcon size={28} />
              <h2>{t('courses.empty')}</h2>
              <p>{t('courses.emptyHint')}</p>
            </div>
          ) : (
            <div className="tc-courseList">
              {courses.map((course) => (
                <article className="tc-courseCard" key={course.id}>
                  <div className="tc-courseHead">
                    <h3>{course.title}</h3>
                    <button
                      type="button"
                      className="tc-btn tc-btnSmall"
                      onClick={() => onNavigate({ kind: 'course', courseId: course.id })}
                    >
                      {t('courses.open')}
                      <ChevronRightIcon size={14} />
                    </button>
                  </div>
                  {course.overview ? (
                    <p className="tc-courseOverview">{course.overview}</p>
                  ) : null}
                  <div
                    className="tc-progressTrack"
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={course.progress}
                  >
                    <div
                      className="tc-progressFill"
                      style={{ inlineSize: `${Math.min(Math.max(course.progress, 0), 100)}%` }}
                    />
                  </div>
                  <div className="tc-courseMeta">
                    <span>
                      {t('courses.progress', {
                        completed: course.completedSectionCount,
                        total: course.sectionCount,
                      })}
                    </span>
                    <span>{t('courses.progressPct', { progress: course.progress })}</span>
                  </div>
                </article>
              ))}
            </div>
          )}
          {loading ? <LoadingLine small label={t('courses.loading')} /> : null}
        </>
      )}
    </div>
  )
}

function BackRow({
  t,
  label,
  onClick,
  crumb,
}: {
  t: Translate
  label: string
  onClick: () => void
  crumb?: string
}): React.ReactElement {
  return (
    <div className="tc-backRow">
      <button type="button" className="tc-backBtn" onClick={onClick}>
        <ChevronLeftIcon size={15} />
        {label}
      </button>
      {crumb ? (
        <>
          <span className="tc-crumbSep">/</span>
          <span className="tc-crumb">{crumb}</span>
        </>
      ) : null}
    </div>
  )
}

function CourseOutline({
  t,
  courseId,
  onBack,
  onOpenSection,
}: {
  t: Translate
  courseId: string
  onBack: () => void
  onOpenSection: (courseId: string, sectionId: string) => void
}): React.ReactElement {
  const [outline, setOutline] = useState<StudentCourseOutline | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<unknown>(null)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    setOutline(null)
    void (async () => {
      try {
        const response = await apiRequest<StudentCourseOutlineResponse>(
          `/courses/${encodeURIComponent(courseId)}`,
        )
        if (cancelled) return
        setOutline(response.course)
      } catch (failure) {
        if (cancelled) return
        setError(failure)
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [courseId, reload])

  return (
    <div className="tc-scroll">
      <BackRow t={t} label={t('courses.title')} onClick={onBack} />
      {outline === null ? (
        loading ? (
          <LoadingLine label={t('course.loading')} />
        ) : (
          <ErrorPanel
            title={t('error.list')}
            message={errorText(error, t)}
            actionLabel={t('action.retry')}
            onAction={() => setReload((value) => value + 1)}
          />
        )
      ) : (
        <>
          <header className="tc-readerHeader">
            <p className="tc-readerEyebrow">{t('courses.title')}</p>
            <h2 className="tc-readerTitle">{outline.title}</h2>
            {outline.overview ? <p className="tc-readerMeta">{outline.overview}</p> : null}
          </header>
          <p className="tc-infoNote">{t('learn.askHint')}</p>
          {outline.chapters.length === 0 ? (
            <div className="tc-empty">{t('courses.noChapters')}</div>
          ) : (
            <div className="tc-outline">
              {outline.chapters.map((chapter) => (
                <section className="tc-chapter" key={chapter.id}>
                  <h3 className="tc-chapterTitle">
                    {chapter.title}
                  </h3>
                  <ol className="tc-sectionList">
                    {chapter.sections.map((section) => (
                      <li key={section.id}>
                        <button
                          type="button"
                          className="tc-sectionBtn"
                          onClick={() => onOpenSection(outline.id, section.id)}
                        >
                          <span className="tc-sectionNum">
                            {chapter.order}.{section.order}
                          </span>
                          <span className="tc-sectionName">{section.title}</span>
                          {section.completed ? (
                            <span className="tc-sectionState">
                              <CheckIcon size={13} className="tc-doneIcon" />
                              {t('course.completed')}
                            </span>
                          ) : null}
                        </button>
                      </li>
                    ))}
                  </ol>
                </section>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}

type PlaybackState =
  | { status: 'idle' }
  | { status: 'loading'; label: string; request: StudentPlaybackRequest }
  | { status: 'ready'; label: string; request: StudentPlaybackRequest; data: StudentPlayback }
  | { status: 'error'; label: string; request: StudentPlaybackRequest; error: unknown }

function SectionReader({
  t,
  courseId,
  sectionId,
  jump,
  onNavigate,
  onSectionLoaded,
  onAskSection,
  onClipProgress,
}: {
  t: Translate
  courseId: string | undefined
  sectionId: string
  jump: JumpTarget | undefined
  onNavigate: (nav: LearnNav) => void
  onSectionLoaded: (section: StudentSection) => void
  onAskSection: (section: StudentSection) => void
  onClipProgress: (section: StudentSection, positionMs: number) => void
}): React.ReactElement {
  const [section, setSection] = useState<StudentSection | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<unknown>(null)
  const [reload, setReload] = useState(0)
  const [playback, setPlayback] = useState<PlaybackState>({ status: 'idle' })
  const playbackToken = useRef(0)

  const runPlayback = async (request: StudentPlaybackRequest, label: string): Promise<void> => {
    const token = ++playbackToken.current
    setPlayback({ status: 'loading', label, request })
    try {
      const response = await apiRequest<StudentPlaybackResponse>(
        `/sections/${encodeURIComponent(sectionId)}/playback`,
        { method: 'POST', body: request },
      )
      if (token !== playbackToken.current) return
      setPlayback({ status: 'ready', label, request, data: response.playback })
    } catch (failure) {
      if (token !== playbackToken.current) return
      setPlayback({ status: 'error', label, request, error: failure })
    }
  }

  useEffect(() => {
    let cancelled = false
    playbackToken.current += 1
    setLoading(true)
    setError(null)
    setSection(null)
    setPlayback({ status: 'idle' })
    void (async () => {
      try {
        const query = courseId === undefined ? '' : `?courseId=${encodeURIComponent(courseId)}`
        const response = await apiRequest<StudentSectionResponse>(
          `/sections/${encodeURIComponent(sectionId)}${query}`,
        )
        if (cancelled) return
        setSection(response.section)
        setLoading(false)
        onSectionLoaded(response.section)
        if (jump !== undefined) {
          void runPlayback(
            { courseId: response.section.courseId, segmentId: jump.segmentId },
            t('section.citation', { number: jump.number, label: jump.label }),
          )
        }
      } catch (failure) {
        if (cancelled) return
        setError(failure)
        setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
    // runPlayback/onSectionLoaded 的闭包随本次读取生效，不因身份变化重试。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sectionId, courseId, jump?.segmentId, reload])

  useEffect(
    () => () => {
      playbackToken.current += 1
    },
    [],
  )

  const backCourseId = section?.courseId ?? courseId
  const goBack = (): void => {
    onNavigate(
      backCourseId === undefined
        ? { kind: 'courses' }
        : { kind: 'course', courseId: backCourseId },
    )
  }

  if (section === null) {
    return (
      <div className="tc-scroll">
        <BackRow t={t} label={t('action.back')} onClick={goBack} />
        {loading ? (
          <LoadingLine label={t('section.loading')} />
        ) : (
          <ErrorPanel
            title={t('error.list')}
            message={errorText(error, t)}
            actionLabel={t('action.retry')}
            onAction={() => setReload((value) => value + 1)}
          />
        )}
      </div>
    )
  }

  const hasBody = section.body !== null && section.body.trim() !== ''
  const playbackLabel =
    playback.status === 'idle' ? undefined : playback.label

  return (
    <div className="tc-scroll">
      <BackRow t={t} label={t('action.back')} onClick={goBack} crumb={section.courseTitle} />
      <header className="tc-readerHeader">
        <p className="tc-readerEyebrow">{section.courseTitle}</p>
        <h2 className="tc-readerTitle">{section.title}</h2>
        <div className="tc-actions">
          <button
            type="button"
            className="tc-btn tc-btnPrimary tc-btnSmall"
            onClick={() => onAskSection(section)}
          >
            <SparkIcon size={14} />
            {t('section.ask')}
          </button>
        </div>
      </header>

      {playbackLabel !== undefined ? (
        <div className="tc-citationBanner" role="status">
          <SparkIcon size={14} />
          <span>{playbackLabel}</span>
        </div>
      ) : null}

      {playback.status === 'loading' ? (
        <LoadingLine small label={t('player.loading')} />
      ) : null}
      {playback.status === 'error' ? (
        <ErrorPanel
          title={t('player.loadFailed')}
          message={errorText(playback.error, t)}
          actionLabel={t('action.retry')}
          onAction={() => void runPlayback(playback.request, playback.label)}
        />
      ) : null}
      {playback.status === 'ready' ? (
        <ClipPlayer
          key={`${playback.data.url}|${playback.data.fromMs}|${playback.data.toMs}`}
          t={t}
          playback={playback.data}
          onProgress={(ms) => onClipProgress(section, ms)}
        />
      ) : null}

      {hasBody ? (
        <DslBody
          t={t}
          body={section.body!}
          version={section.dslVersion}
          figures={section.figures}
          clips={section.clips}
          onPlayClip={(clip: StudentClip) =>
            void runPlayback(
              { courseId: section.courseId, segmentId: clip.segmentId },
              clip.label,
            )
          }
        />
      ) : (
        <div className="tc-empty">{t('section.emptyBody')}</div>
      )}

      {section.clips.length > 0 ? (
        <section className="tc-clips">
          <h3>{t('section.clips')}</h3>
          {section.clips.map((clip) => (
            <div className="tc-clipRow" key={clip.segmentId}>
              <span>{clip.label}</span>
              <span className="tc-clipTime">
                {formatClock(clip.fromMs)} – {formatClock(clip.toMs)}
              </span>
              <button
                type="button"
                className="tc-btn tc-btnSmall"
                disabled={!clip.playable}
                onClick={() =>
                  void runPlayback(
                    { courseId: section.courseId, segmentId: clip.segmentId },
                    clip.label,
                  )
                }
              >
                <PlayIcon size={13} />
                {clip.playable ? t('section.play') : t('section.cannotPlay')}
              </button>
            </div>
          ))}
        </section>
      ) : null}
    </div>
  )
}
