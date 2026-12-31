import React from 'react'
import type { StudentClip, StudentSection } from '@trend-suite/contracts'
import { DeckFrame, WidgetHost } from '@trend-suite/widgets'
import { errorText } from '../../lib/errors.js'
import type { Translate } from '../../lib/errors.js'
import { formatClock } from '../../lib/format.js'
import { ChevronLeftIcon, ChevronRightIcon, InfoIcon, SparkIcon } from '../../lib/icons.js'
import { ErrorPanel, LoadingLine } from '../../lib/ui.js'
import { ClipPlayer } from '../reader/ClipPlayer.js'
import { DslBody } from '../reader/DslBody.js'
import type { CourseReaderModel } from './panelModel.js'
import type { PlaybackState } from './panelState.js'

const WIDGETS_ANCHOR_ID = 'tc-widgets'
const QUIZ_ANCHOR_ID = 'tc-quiz'

/**
 * 阅读区：节头（章节 / 标题 / 进度与「问本节」）、引用回跳条、片段播放器与片段条、
 * 正文（文章版 DSL 或页版帧）、互动课件、随堂测验与课节导航；没有当前节时给出加载 / 失败 / 空态。
 * 全部状态来自视图模型，组件本身不取数。
 */
export function CourseReader({ t, model }: { t: Translate; model: CourseReaderModel }): React.ReactElement {
  const { section } = model
  return (
    <>
      {model.actionError !== null ? (
        <ErrorPanel title={t('error.actionFailed')} message={errorText(model.actionError, t)} />
      ) : null}

      {section !== null ? (
        <SectionHeader t={t} model={model} section={section} />
      ) : model.outlineError === null || model.outlineError === undefined ? (
        model.courseTitle !== '' ? (
          <header className="tc-readerHeader">
            <p className="tc-readerEyebrow">{t('course.toc')}</p>
            <h1 className="tc-courseTitle">{model.courseTitle}</h1>
          </header>
        ) : null
      ) : null}

      {section !== null ? (
        <>
          <Playback t={t} model={model} />
          <ClipBar t={t} model={model} section={section} />

          {model.deckDoc !== null ? (
            <DeckFrame doc={model.deckDoc} title={section.title} className="tc-deck" />
          ) : model.hasBody ? (
            <DslBody
              t={t}
              body={section.body!}
              version={section.dslVersion}
              figures={section.figures}
              widgets={section.widgets}
              clips={section.clips}
              activeSegmentId={model.activeSegmentId}
              onPlayClip={model.onPlayClip}
            />
          ) : (
            <div className="tc-empty">{t('section.emptyBody')}</div>
          )}

          {model.interactive.length > 0 ? (
            <WidgetSection
              t={t}
              id={WIDGETS_ANCHOR_ID}
              className="tc-widgets"
              title={t('section.widgets', { count: model.interactive.length })}
              model={model}
              widgets={model.interactive}
            />
          ) : null}

          {model.quizzes.length > 0 ? (
            <WidgetSection
              t={t}
              id={QUIZ_ANCHOR_ID}
              className="tc-widgets tc-quiz"
              title={t('course.quizzes', { count: model.quizzes.length })}
              model={model}
              widgets={model.quizzes}
              numbered
            />
          ) : null}

          {model.prev !== undefined || model.next !== undefined ? (
            <LessonNav t={t} model={model} />
          ) : null}
        </>
      ) : model.sectionLoading ? (
        <LoadingLine label={t('section.loading')} />
      ) : model.sectionError !== null && model.sectionError !== undefined ? (
        <ErrorPanel
          title={t('error.list')}
          message={errorText(model.sectionError, t)}
          actionLabel={t('action.retry')}
          onAction={model.onRetrySection}
        />
      ) : model.outlineLoading ? (
        <LoadingLine label={t('course.loading')} />
      ) : model.outlineError !== null && model.outlineError !== undefined ? (
        <ErrorPanel
          title={t('error.list')}
          message={errorText(model.outlineError, t)}
          actionLabel={t('action.retry')}
          onAction={model.onRetryOutline}
        />
      ) : (
        <div className="tc-empty">
          {model.outlineEmpty ? t('courses.noChapters') : t('course.pickSection')}
        </div>
      )}
    </>
  )
}

function SectionHeader({
  t,
  model,
  section,
}: {
  t: Translate
  model: CourseReaderModel
  section: StudentSection
}): React.ReactElement {
  return (
    <header className="tc-readerHeader">
      <p className="tc-readerEyebrow">{model.chapterTitle}</p>
      <h1 className="tc-courseTitle">
        {model.sectionNumber === undefined ? section.title : `${model.sectionNumber} ${section.title}`}
      </h1>
      <div className="tc-courseMetaChips">
        {model.sectionMeta.length > 1 ? (
          <span className={`tc-chip${model.sectionCompleted ? ' tc-chipDone' : ''}`}>
            {model.sectionMeta.join(' · ')}
          </span>
        ) : null}
        <span className="tc-chip tc-chipQuiet">{t('course.metaFree')}</span>
        <button
          type="button"
          className="tc-chip tc-chipAsk"
          title={t('course.askTitle')}
          onClick={model.onAskSection}
        >
          <SparkIcon size={12} />
          {t('course.askSection')}
        </button>
      </div>
    </header>
  )
}

/** 引用回跳条 + 片段播放器：取播放地址中 / 失败可重试 / 就绪后交给 ClipPlayer。 */
function Playback({ t, model }: { t: Translate; model: CourseReaderModel }): React.ReactElement {
  const playback: PlaybackState = model.playback
  return (
    <>
      {playback.status !== 'idle' ? (
        <div className="tc-citationBanner" role="status">
          <SparkIcon size={14} />
          <span>{playback.label}</span>
        </div>
      ) : null}
      {playback.status === 'loading' ? <LoadingLine small label={t('player.loading')} /> : null}
      {playback.status === 'error' ? (
        <ErrorPanel
          title={t('player.loadFailed')}
          message={errorText(playback.error, t)}
          actionLabel={t('action.retry')}
          onAction={model.onRetryPlayback}
        />
      ) : null}
      {playback.status === 'ready' ? (
        <ClipPlayer
          key={`${playback.seq}:${playback.data.url}|${playback.data.fromMs}|${playback.data.toMs}`}
          t={t}
          playback={playback.data}
          autoplay={playback.autoplay}
          onProgress={model.onClipProgress}
        />
      ) : null}
    </>
  )
}

function ClipBar({
  t,
  model,
  section,
}: {
  t: Translate
  model: CourseReaderModel
  section: StudentSection
}): React.ReactElement | null {
  if (section.clips.length === 0) return null
  return (
    <div className="tc-segs" role="group" aria-label={t('section.clips')}>
      {section.clips.map((clip) => (
        <ClipChip
          key={clip.segmentId}
          clip={clip}
          active={clip.segmentId === model.activeSegmentId}
          onPlay={model.onPlayClip}
        />
      ))}
    </div>
  )
}

function ClipChip({
  clip,
  active,
  onPlay,
}: {
  clip: StudentClip
  active: boolean
  onPlay: (clip: StudentClip) => void
}): React.ReactElement {
  return (
    <button
      type="button"
      className={`tc-seg${active ? ' tc-segOn' : ''}`}
      disabled={!clip.playable}
      title={`${formatClock(clip.fromMs)} – ${formatClock(clip.toMs)}`}
      onClick={() => onPlay(clip)}
    >
      <span className="tc-segTime">{formatClock(clip.fromMs)}</span>
      <span className="tc-segLabel">{clip.label}</span>
    </button>
  )
}

/** 互动课件 / 随堂测验分区：课件只在阅读区本地渲染，作答不上云。 */
function WidgetSection({
  t,
  id,
  className,
  title,
  model,
  widgets,
  numbered = false,
}: {
  t: Translate
  id: string
  className: string
  title: string
  model: CourseReaderModel
  widgets: CourseReaderModel['interactive']
  numbered?: boolean
}): React.ReactElement {
  return (
    <section className={className} id={id}>
      <h3>{title}</h3>
      <p className="tc-infoNote">
        <InfoIcon size={13} />
        <span>{t('course.localOnly')}</span>
      </p>
      {widgets.map((widget, index) => (
        <WidgetHost
          key={widget.id}
          widget={widget}
          figures={model.widgetFigures}
          {...(numbered ? { quizNo: index + 1 } : {})}
        />
      ))}
    </section>
  )
}

function LessonNav({ t, model }: { t: Translate; model: CourseReaderModel }): React.ReactElement {
  const { prev, next } = model
  return (
    <nav className="tc-lessonNav" aria-label={t('course.navTitle')}>
      {prev !== undefined ? (
        <button
          type="button"
          className="tc-lessonNavBtn"
          onClick={() => model.onOpenSection(prev.courseId, prev.section.id)}
        >
          <ChevronLeftIcon size={14} />
          <span>
            <small>{t('course.prev')}</small>
            <b>
              {prev.number} {prev.section.title}
            </b>
          </span>
        </button>
      ) : (
        <span className="tc-lessonNavSpacer" />
      )}
      {next !== undefined ? (
        <button
          type="button"
          className="tc-lessonNavBtn tc-lessonNavNext"
          onClick={() => model.onOpenSection(next.courseId, next.section.id)}
        >
          <span>
            <small>{t('course.next')}</small>
            <b>
              {next.number} {next.section.title}
            </b>
          </span>
          <ChevronRightIcon size={14} />
        </button>
      ) : (
        <span className="tc-lessonNavSpacer" />
      )}
    </nav>
  )
}
