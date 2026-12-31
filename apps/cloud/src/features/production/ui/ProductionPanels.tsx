'use client'

import Link from 'next/link'
import {
  humanizeSectionFailure,
  type FigureView,
  type ProductionSectionRow,
  type SectionContentView,
  type SectionQuotesView,
  type SourceUnitView,
} from '@trend-suite/contracts'
import { assertionSummary, widgetBlurb, WIDGET_TITLES, WidgetHost } from '@trend-suite/widgets'
import { routes } from '@/lib/routes'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/kit/feedback'
import { StatusBadge } from '@/components/kit/status-badge'
import { EmptyPanel } from '@/features/courseware/ui/workspaceTabs'
import { ClipCard } from '@/features/courseware/ui/ClipCard'
import { DslRenderer } from '@/features/courseware/ui/DslRenderer'
import { FigureCard } from '@/features/courseware/ui/FigureCard'
import { KlineChart } from '@/features/courseware/ui/KlineChart'
import { sectionStateOf } from './ProductionOutline'
import { QualityChip } from './quality/QualityChip'
import { ReadinessChip } from './readiness/ReadinessChip'

/**
 * 制作工作区的六个产物页签面板（arch/08 §6）：课件 / 配图 / 视频 / K线图 / 练习题 /
 * 互动。每个面板只呈现「当前节」的产物；节选择、页签与进度在外层 ProductionWorkspace，
 * 面板之间不共享状态。大纲页签在 ProductionOutline。
 */

/** K 线类课件：K 线标注练习 + 逐根回放决策。 */
export const KLINE_TYPES = new Set<string>(['kline-annotator', 'bar-replay-decision'])
/** 练习题类：可作答可判分的测验组件（术语卡也算自测练习）。 */
export const QUIZ_TYPES = new Set<string>(['mcq-quiz', 'pattern-quiz', 'calc-trainer', 'flashcards'])
/** 正文页签的课件预览上限（完整课件在课件页签）。 */
const WIDGET_PREVIEW_MAX = 3
/** 视频卡片标题的兜底截断（无教学要点时用单元原文截断）。 */
const TEACHING_POINT_CLIP = 40

const FIGURE_KINDS: ReadonlyArray<{ kind: FigureView['kind']; label: string }> = [
  { kind: 'keyframe', label: '关键帧' },
  { kind: 'diagram', label: '示意图' },
  { kind: 'svg', label: '矢量图' },
  { kind: 'generated', label: '装饰图' },
  { kind: 'uploaded', label: '上传图' },
]

/** 列表头：与下方内容卡连成一块面板（只留上圆角、不带下边线）。 */
const BAR_CLASS =
  'flex items-center gap-2 rounded-t-xl border border-b-0 border-line bg-soft px-3.5 py-2.5 text-[12.5px] font-semibold text-ink'
/** 提示小字（说明 / 局部失败）。 */
const NOTE_CLASS = 'text-[11.5px] leading-[1.7] text-faint'

/** 没有选中节时的兜底说明。 */
function NoSection() {
  return <p className={NOTE_CLASS}>还没有选中节。</p>
}

/** 「课件」页签：本节运行条（状态 / 质量 / 就绪度 / 预览）+ 正文 + 课件预览卡。 */
export function ArtifactPanel({
  courseId,
  current,
  content,
  readinessKey,
  onEvaluated,
}: {
  courseId: string
  current: ProductionSectionRow | null
  content: SectionContentView | null
  /** 就绪度刷新键：任一节的状态 / 运行态 / 产物计数一变就重取。 */
  readinessKey: string
  /** 质量复评落库后重取看板（节行 quality 刷新）。 */
  onEvaluated?: (() => void) | undefined
}) {
  if (!current) return <NoSection />
  const running = current.runStatus === 'running'
  return (
    <>
      <div className={cn(BAR_CLASS, 'flex-wrap')}>
        <b className="text-[13px] text-ink">{current.title}</b>
        <StatusBadge tone={running ? 'info' : current.status === 'complete' ? 'success' : 'neutral'} dot={false}>
          {running ? '制作中' : sectionStateOf(current)}
        </StatusBadge>
        <span className="ml-auto flex items-center gap-2">
          <QualityChip courseId={courseId} section={current} onEvaluated={onEvaluated} />
          <ReadinessChip courseId={courseId} refreshKey={readinessKey} currentSectionId={current.sectionId} />
          <Button variant="link" size="sm" asChild>
            <Link href={routes.workbench.preview(courseId, current.sectionId)}>本节预览</Link>
          </Button>
        </span>
      </div>
      {current.runStatus === 'suspended' && current.runLastError ? (
        <p className={cn(NOTE_CLASS, 'mt-2 text-destructive')}>
          挂起原因：{humanizeSectionFailure(current.runLastError)}
        </p>
      ) : null}
      {content ? (
        <>
          <DslRenderer content={content} />
          {content.widgets.length > 0 ? (
            <div className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-2.5 px-4 pb-4">
              {content.widgets.slice(0, WIDGET_PREVIEW_MAX).map((widget) => (
                <div className="overflow-hidden rounded-[10px] border border-line bg-bg" key={widget.id}>
                  <div className="flex items-center gap-[7px] border-b border-line bg-soft px-2.5 py-[7px] text-[11.5px] text-mut">
                    <span>{WIDGET_TITLES[widget.type]}</span>
                    <span className="flex-1" />
                    <StatusBadge tone="neutral" dot={false}>
                      已产出
                    </StatusBadge>
                  </div>
                  <div className="px-2.5 py-[9px] text-[12.5px] leading-[1.6] break-all text-ink">
                    {widgetBlurb(widget)}
                    <span className={cn(NOTE_CLASS, 'mt-[3px] block')}>
                      {assertionSummary(widget.assertions)?.text}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          ) : null}
        </>
      ) : (
        <EmptyState compact title="本节还没产出" />
      )}
    </>
  )
}

/** 「配图」页签：本节图示按类型分组。 */
export function FiguresPanel({
  current,
  content,
}: {
  current: ProductionSectionRow | null
  content: SectionContentView | null
}) {
  if (!content || content.figures.length === 0) {
    return current ? <EmptyPanel tabKey="figures" /> : <NoSection />
  }
  return (
    <>
      {FIGURE_KINDS.map(({ kind, label }) => {
        const list = content.figures.filter((figure) => figure.kind === kind)
        if (list.length === 0) return null
        return (
          <div key={kind}>
            <div className={BAR_CLASS}>
              {label} <span className="flex-1" />
              <StatusBadge tone="neutral" dot={false}>
                {list.length}
              </StatusBadge>
            </div>
            {list.map((figure) => (
              <FigureCard key={figure.id} figure={figure} />
            ))}
          </div>
        )
      })}
    </>
  )
}

/** 「视频」页签：本节引用的素材按份分组，段内时间范围可回溯原视频并可回放。 */
export function VideoPanel({
  current,
  unitsByAsset,
  assetNames,
}: {
  current: ProductionSectionRow | null
  unitsByAsset: ReadonlyArray<[string, SourceUnitView[]]>
  assetNames: Map<string, string>
}) {
  if (!current) return <NoSection />
  if (unitsByAsset.length === 0) return <EmptyPanel tabKey="video" />
  return (
    <>
      {unitsByAsset.map(([assetId, units]) => (
        <div key={assetId} className="mb-3">
          <div className={BAR_CLASS}>
            <b>{assetNames.get(assetId) ?? assetId}</b>
            <span className="flex-1" />
            <StatusBadge tone="neutral" dot={false}>
              {units.length} 段
            </StatusBadge>
          </div>
          {units.map((unit) => (
            <ClipCard
              key={unit.id}
              assetId={assetId}
              from={Math.round(unit.startMs / 1000)}
              to={Math.round(unit.endMs / 1000)}
              caption={unit.teachingPoints[0] ?? unit.text.slice(0, TEACHING_POINT_CLIP)}
              unit={unit}
            />
          ))}
        </div>
      ))}
    </>
  )
}

/** 「K线图」页签：案例股行情（可直接同步）+ K 线类课件。 */
export function KlinePanel({
  current,
  quotes,
  quotesError,
  syncingQuotes,
  onSyncQuotes,
  klineWidgets,
  figureMap,
}: {
  current: ProductionSectionRow | null
  quotes: SectionQuotesView | null
  /** 同步行情失败的原因（局部错误，不与看板错误混用）。 */
  quotesError: string | null
  /** 同步行情进行中（直连拉取，不经 Agent）。 */
  syncingQuotes: boolean
  onSyncQuotes: () => void
  klineWidgets: SectionContentView['widgets']
  figureMap: Map<string, FigureView>
}) {
  if (!current) return <NoSection />
  return (
    <>
      <div className={BAR_CLASS}>
        案例股行情 <span className="flex-1" />
        <Button variant="link" size="sm" onClick={onSyncQuotes} disabled={syncingQuotes}>
          {syncingQuotes ? '同步中…' : '同步行情'}
        </Button>
      </div>
      {quotesError ? <p className={cn(NOTE_CLASS, 'text-destructive')}>{quotesError}</p> : null}
      {quotes && quotes.stocks.length > 0 ? (
        quotes.stocks.map((stock) => (
          <div key={stock.id} className="mb-3.5">
            <div className={BAR_CLASS}>
              <b>
                {stock.name} {stock.code}
              </b>
              <span className="flex-1" />
              <StatusBadge tone="neutral" dot={false}>
                {stock.period === '1w' ? '周线' : '日线'} · {stock.windowStart} ~ {stock.windowEnd}
              </StatusBadge>
            </div>
            <KlineChart stock={stock} />
          </div>
        ))
      ) : (
        <p className={NOTE_CLASS}>本节还没有案例股行情。</p>
      )}
      {klineWidgets.length > 0 ? (
        <>
          <div className={BAR_CLASS}>
            K 线课件 <span className="flex-1" />
            <StatusBadge tone="neutral" dot={false}>
              {klineWidgets.length}
            </StatusBadge>
          </div>
          {klineWidgets.map((widget) => (
            <WidgetHost key={widget.id} widget={widget} figures={figureMap} />
          ))}
        </>
      ) : null}
    </>
  )
}

/** 「练习题」页签：本节可作答可判分的测验组件。 */
export function QuizPanel({
  current,
  quizWidgets,
  figureMap,
}: {
  current: ProductionSectionRow | null
  quizWidgets: SectionContentView['widgets']
  figureMap: Map<string, FigureView>
}) {
  if (quizWidgets.length === 0) return current ? <EmptyPanel tabKey="quiz" /> : <NoSection />
  return (
    <>
      <div className={BAR_CLASS}>
        本节练习题 <span className="flex-1" />
        <StatusBadge tone="neutral" dot={false}>
          共 {quizWidgets.length} 题
        </StatusBadge>
      </div>
      {quizWidgets.map((widget, index) => (
        <WidgetHost key={widget.id} widget={widget} figures={figureMap} quizNo={index + 1} />
      ))}
    </>
  )
}

/** 「互动」页签：其余交互课件。 */
export function InteractivePanel({
  current,
  interactiveWidgets,
  figureMap,
}: {
  current: ProductionSectionRow | null
  interactiveWidgets: SectionContentView['widgets']
  figureMap: Map<string, FigureView>
}) {
  if (interactiveWidgets.length === 0) return current ? <EmptyPanel tabKey="interactive" /> : <NoSection />
  return (
    <>
      {interactiveWidgets.map((widget) => (
        <WidgetHost key={widget.id} widget={widget} figures={figureMap} />
      ))}
    </>
  )
}

