'use client'

import { storageKeys } from '@/lib/storageKeys'

import { routes } from '@/lib/routes'
import { Button } from '@/components/ui/button'
import { Alert, AlertDescription } from '@/components/ui/alert'

import { WORKSPACE_TABS, EmptyPanel, type WorkspaceTabKey } from '@/features/courseware/ui/workspaceTabs'
import { Badge } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'

import Link from 'next/link'
import { ImageIcon, Plus } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import {
  buildOutlineTree,
  type CourseThemeId,
  type CoursewareFormat,
  type OutlineNodeView,
  type ProductionWorkspaceView,
  type ProductionSectionRow,
  type SectionContentView,
  type SectionQuotesView,
  type SourceUnitView,
} from '@trend-suite/contracts'
import { ClipCard } from '@/features/courseware/ui/ClipCard'
import { DslRenderer } from '@/features/courseware/ui/DslRenderer'
import { FigureCard } from '@/features/courseware/ui/FigureCard'
import { CoverDialog } from '@/features/courseware/ui/CoverDialog'
import { ThemePicker } from '@/features/courseware/ui/ThemePicker'
import { CoursewareFormatPicker } from '@/features/courseware/ui/CoursewareFormatPicker'
import { assertionSummary, widgetBlurb, WIDGET_TITLES, WidgetHost } from '@trend-suite/widgets'
import { humanizeSectionFailure, type FigureView } from '@trend-suite/contracts'
import { KlineChart } from '@/features/courseware/ui/KlineChart'
import { ReadinessChip } from '@/features/production/ui/readiness/ReadinessChip'
import { QualityChip, QualityMark, qualityMarkOf } from '@/features/production/ui/quality/QualityChip'

/**
 * 制作台右栏工作区（arch/08 §6）：页签 = 课件元素类别（大纲 / 课件 / 配图 /
 * 视频 / K线图 / 练习题 / 互动）；头部给标题、状态标与制作进度；页签状态本地
 * 持久化。只呈现产物与微调入口——工作交互都在左栏对话流。
 * 制作进度按节呈现（arch/05 §6 节级 Agent）：节行 = 标题 + 状态 + 产物计数。
 * 除大纲外的页签顶部有节选择器：各页签都按「当前节」呈现，可就地切节。
 */



/** K 线类课件：K 线标注练习 + 逐根回放决策。 */
const KLINE_TYPES = new Set<string>(['kline-annotator', 'bar-replay-decision'])
/** 练习题类：可作答可判分的测验组件（术语卡也算自测练习）。 */
const QUIZ_TYPES = new Set<string>(['mcq-quiz', 'pattern-quiz', 'calc-trainer', 'flashcards'])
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

export function sectionStateOf(section: ProductionSectionRow): string {
  if (section.status === 'complete') return '已完成'
  if (section.runStatus === 'running') return '制作中'
  if (section.runStatus === 'suspended') return '挂起待人工'
  if (section.runStatus === 'pending' && section.runAttempts > 0) return '推进中'
  return '排队中'
}

/** 节行副标：产物计数一行（案例股 / 图示 / 课件 / 正文），零项不列。 */
export function sectionCountsText(section: ProductionSectionRow): string {
  const { counts } = section
  const parts: string[] = []
  if (counts.caseStocks > 0) parts.push(`案例股 ${counts.caseStocks}`)
  if (counts.figures > 0) parts.push(`图示 ${counts.figures}`)
  const widgets = counts.widgets + counts.replayWidgets
  if (widgets > 0) parts.push(`课件 ${widgets}`)
  if (counts.bodyChars > 0) parts.push(`正文 ${counts.bodyChars} 字`)
  return parts.length > 0 ? parts.join(' · ') : '待产'
}

export function ProductionWorkspace({
  workspace,
  courseId,
  current,
  currentId,
  content,
  theme = 'classic',
  onThemeChanged,
  coverUrl = null,
  onCoverChanged,
  coursewareFormat,
  onFormatChanged,
  quotes,
  assetNames,
  error,
  onSelectSection,
  onRetry,
  onSyncQuotes,
  onAppend,
  onEvaluated,
  syncingQuotes = false,
  quotesError = null,
}: {
  workspace: ProductionWorkspaceView | null
  courseId: string
  /** 当前展示的节（父组件按「跟随正在跑的节 + 教师钉住」推导，父组件也用它取正文与行情）。 */
  current: ProductionSectionRow | null
  currentId: string | null
  content: SectionContentView | null
  /** 课程主题色：课件呈现（正文/配图/互动课件）按它着色，色板入口在页头。 */
  theme?: CourseThemeId
  onThemeChanged?: (theme: CourseThemeId) => void
  /** 课程封面签名地址（无封面为 null）；封面弹窗与主题色板同排。 */
  coverUrl?: string | null
  /** 封面上传 / 移除后通知父组件重取课程列表。 */
  onCoverChanged?: (() => void) | undefined
  /** 课件格式（教师端需求 T22）：文章版 / 页版——决定生产车道与学员端呈现。 */
  coursewareFormat?: CoursewareFormat | undefined
  /** 格式切换成功后通知父组件重取课程列表（生产车道随格式走）。 */
  onFormatChanged?: ((format: CoursewareFormat) => void) | undefined
  quotes: SectionQuotesView | null
  assetNames: Map<string, string>
  error: string | null
  onSelectSection: (sectionId: string) => void
  onRetry: (sectionId: string) => void
  onSyncQuotes: () => void
  /** 打开追加素材弹窗（T9：先看影响面再选处置）。 */
  onAppend: () => void
  /** 质量复评落库后重取看板（节行 quality 刷新）。 */
  onEvaluated?: (() => void) | undefined
  /** 同步行情进行中（直连拉取，不经 Agent）。 */
  syncingQuotes?: boolean
  /** 同步行情失败的原因（局部错误，不与看板错误混用）。 */
  quotesError?: string | null
}) {
  const [tab, setTab] = useState<WorkspaceTabKey>('artifact')
  const [coverOpen, setCoverOpen] = useState(false)

  // 页签与宽度一样持久化：刷新后还在教师上次看的位置。
  useEffect(() => {
    const saved = window.localStorage.getItem(storageKeys.workspaceTab('production'))
    if (saved && WORKSPACE_TABS.some((item) => item.key === saved)) setTab(saved as WorkspaceTabKey)
  }, [])
  const selectTab = (next: WorkspaceTabKey) => {
    setTab(next)
    window.localStorage.setItem(storageKeys.workspaceTab('production'), next)
  }

  const sections = workspace?.sections ?? []
  const ready = workspace != null && sections.length > 0
  const runningSection = current?.runStatus === 'running'
  /** 就绪度刷新键：任一节的状态 / 运行态 / 产物计数一变就重取（看板随对话流事件刷新）。 */
  const readinessSig = sections
    .map((section) => `${section.sectionId}:${section.status}:${section.runStatus}:${section.bodyStatus}:${JSON.stringify(section.counts)}`)
    .join('|')

  // 大纲页签的树：sections 只有叶子节，章/节层级在 workspace.outline——
  // 按 parentId 归拢成树，脱离树上下文的章内序号才读得懂。
  const outlineNodes = useMemo(() => workspace?.outline ?? [], [workspace])
  const [closedNodes, setClosedNodes] = useState<string[]>([])
  const { chapters: outlineChapters, loose: outlineLoose } = useMemo(
    () => buildOutlineTree(outlineNodes),
    [outlineNodes],
  )
  const sectionByNodeId = useMemo(
    () => new Map(sections.map((section) => [section.sectionId, section])),
    [sections],
  )
  const outlineNodeIds = useMemo(
    () => new Set(outlineNodes.map((node) => node.id)),
    [outlineNodes],
  )
  // 目录树覆盖不到的节（演示课直插的 '1-1' 式节号等）：树底下照常平铺，不丢行。
  const looseSections = useMemo(
    () => sections.filter((section) => !outlineNodeIds.has(section.sectionId)),
    [sections, outlineNodeIds],
  )

  function toggleNode(id: string) {
    setClosedNodes((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    )
  }

  function branchStatsOf(lessons: OutlineNodeView[]): string {
    let complete = 0
    let total = 0
    for (const lesson of lessons) {
      const section = sectionByNodeId.get(lesson.id)
      if (!section) continue
      total += 1
      if (section.status === 'complete') complete += 1
    }
    return `${complete}/${total} 节完成`
  }

  function sectionRow(section: ProductionSectionRow) {
    const suspended = section.runStatus === 'suspended'
    return (
      <div key={section.sectionId}>
        <button
          type="button"
          className={`tnode ${section.sectionId === currentId ? 'on' : ''}`}
          aria-current={section.sectionId === currentId ? 'true' : undefined}
          onClick={() => onSelectSection(section.sectionId)}
        >
          <span className="tt">
            <b>{section.title}</b>
            <small>
              {sectionStateOf(section)} · {sectionCountsText(section)}
              {qualityMarkOf(section) ? <> · <QualityMark section={section} /></> : null}
            </small>
            {suspended && section.runLastError ? (
              <small className="err">{humanizeSectionFailure(section.runLastError)}</small>
            ) : null}
          </span>
        </button>
        {suspended ? (
          <div className="tnode-acts">
            <Button variant="link" size="sm" onClick={() => onRetry(section.sectionId)}>
              重试该节
            </Button>
          </div>
        ) : null}
      </div>
    )
  }

  /** 树上的课时行：有对应节就呈现制作状态，没有（微调后未重批的课时）亮「未进制作」。 */
  function lessonRow(lesson: OutlineNodeView) {
    const section = sectionByNodeId.get(lesson.id)
    return (
      <div className="pleaf" key={lesson.id}>
        {section ? (
          sectionRow(section)
        ) : (
          <div className="tnode ghost">
            <span className="tt">
              <b>{lesson.title}</b>
              <small>未进制作</small>
            </span>
          </div>
        )}
      </div>
    )
  }

  const suspendedCount = sections.filter((section) => section.runStatus === 'suspended').length


  /** 视频/出处页签：本节引用的素材按份分组，段内时间范围可回溯原视频并可回放。 */
  const unitsByAsset = useMemo(() => {
    const map = new Map<string, SourceUnitView[]>()
    for (const unit of content?.units ?? []) {
      const list = map.get(unit.assetId) ?? []
      list.push(unit)
      map.set(unit.assetId, list)
    }
    return [...map.entries()]
  }, [content])

  /** 按课件数据类型分拣 widget（K线 / 练习 / 其余互动）。 */
  const klineWidgets = useMemo(
    () => content?.widgets.filter((widget) => KLINE_TYPES.has(widget.type)) ?? [],
    [content],
  )
  const quizWidgets = useMemo(
    () => content?.widgets.filter((widget) => QUIZ_TYPES.has(widget.type)) ?? [],
    [content],
  )
  const interactiveWidgets = useMemo(
    () =>
      content?.widgets.filter(
        (widget) => !KLINE_TYPES.has(widget.type) && !QUIZ_TYPES.has(widget.type),
      ) ?? [],
    [content],
  )
  const figureMap = useMemo(
    () => new Map((content?.figures ?? []).map((figure) => [figure.id, figure])),
    [content],
  )

  const counts: Record<WorkspaceTabKey, string | null> = {
    outline: sections.length > 0 ? String(sections.length) : null,
    artifact: current && current.counts.bodyChars > 0 ? `${current.counts.bodyChars} 字` : null,
    figures:
      content && content.figures.length > 0 ? String(content.figures.length) : null,
    video: content && content.units.length > 0 ? String(content.units.length) : null,
    kline:
      quotes && quotes.stocks.length > 0
        ? String(quotes.stocks.length)
        : klineWidgets.length > 0
          ? String(klineWidgets.length)
          : null,
    quiz: quizWidgets.length > 0 ? String(quizWidgets.length) : null,
    interactive: interactiveWidgets.length > 0 ? String(interactiveWidgets.length) : null,
  }

  return (
    <Tabs
      value={tab}
      onValueChange={(value) => selectTab(value as WorkspaceTabKey)}
      className="ws"
      aria-label="制作工作区"
    >
      <div className="ws-head">
        <div className="ws-title">
          制作工作区
          <span className="grow" />
          <Button variant="outline" size="sm" onClick={onAppend}>
            <Plus className="size-3.5" aria-hidden="true" />
            追加素材
          </Button>
        </div>
        <div className="ws-tools">
          {coursewareFormat ? (
            <CoursewareFormatPicker courseId={courseId} format={coursewareFormat} onChanged={(next) => onFormatChanged?.(next)} />
          ) : null}
          <ThemePicker courseId={courseId} theme={theme} onChange={(next) => onThemeChanged?.(next)} />
          <Button
            variant="outline"
            size="sm"
            className="ws-cover-btn"
            title="课程封面"
            aria-label="课程封面"
            onClick={() => setCoverOpen(true)}
          >
            <ImageIcon className="size-3.5" aria-hidden="true" />
            封面
          </Button>
        </div>
        <CoverDialog
          courseId={coverOpen ? courseId : null}
          coverUrl={coverUrl}
          onClose={() => setCoverOpen(false)}
          onUpdated={() => onCoverChanged?.()}
        />
        <TabsList className="overflow-x-auto">
          {WORKSPACE_TABS.map((item) => (
            <TabsTrigger key={item.key} value={item.key}>
              <item.icon className="size-3.5" aria-hidden="true" />
              {item.label}
              {counts[item.key] ? <span className="n">{counts[item.key]}</span> : null}
            </TabsTrigger>
          ))}
        </TabsList>
      </div>

      <div className="ws-body">
        <div className={`theme-scope theme-${theme}`}>
        {error ? (
          <Alert variant="destructive" className="mb-3.5">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}
        {!workspace ? (
          <div className="empty">制作台加载中…</div>
        ) : !ready ? (
          <div className="empty">还没有节。</div>
        ) : (
          <>
            <div className="ws-prog-row">
              <Progress className="ws-prog" value={workspace.pct} aria-label="课件制作完成进度" />
              <span className="ws-prog-num">
                {workspace.pct}% · 已完成 {workspace.completed}/{workspace.total} 节
                {suspendedCount > 0 ? ` · ${suspendedCount} 节挂起` : ''}
              </span>
            </div>

            {/* 节选择器：课件/配图/视频/K线/练习/互动页签共用——不回大纲也能切节
                （大纲页签本身就是可点的导航树，不再重复放）。 */}
            {tab !== 'outline' ? (
              <div className="mb-3">
                <Select value={currentId ?? ''} onValueChange={onSelectSection}>
                  <SelectTrigger className="w-full text-xs" size="sm" aria-label="切换查看的节">
                    <SelectValue placeholder="选择节" />
                  </SelectTrigger>
                  <SelectContent>
                    {sections.map((section) => (
                      <SelectItem key={section.sectionId} value={section.sectionId}>
                        {section.title} · {sectionStateOf(section)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : null}

            <TabsContent value="artifact" className="mt-0">
              {current ? (
                <>
                  <div className="dh">
                    <b>{current.title}</b>
                    <Badge className={`tag ${runningSection ? 'processing' : current.status === 'complete' ? 'ready' : 'gray'}`}>
                      {runningSection ? '制作中' : sectionStateOf(current)}
                    </Badge>
                    <span className="right">
                      <QualityChip courseId={courseId} section={current} onEvaluated={onEvaluated} />
                      <ReadinessChip
                        courseId={courseId}
                        refreshKey={readinessSig}
                        currentSectionId={current.sectionId}
                      />
                      <Button variant="link" size="sm" asChild>
                        <Link href={routes.workbench.preview(courseId, current.sectionId)}>
                        本节预览
                      </Link>
                      </Button>
                    </span>
                  </div>
                  {current.runStatus === 'suspended' && current.runLastError ? (
                    <p className="note err">挂起原因：{humanizeSectionFailure(current.runLastError)}</p>
                  ) : null}
                  {content ? (
                    <>
                      <DslRenderer content={content} />
                      {content.widgets.length > 0 ? (
                        <div className="media3">
                          {content.widgets.slice(0, WIDGET_PREVIEW_MAX).map((widget) => (
                            <div className="mcard" key={widget.id}>
                              <div className="mh">
                                <span className="lbl">{WIDGET_TITLES[widget.type]}</span>
                                <span className="grow" />
                                <span className="tag gray">已产出</span>
                              </div>
                              <div className="mb">
                                {widgetBlurb(widget)}
                                <span className="note">{assertionSummary(widget.assertions)?.text}</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </>
                  ) : (
                    <div className="empty">本节还没产出。</div>
                  )}
                </>
              ) : (
                <p className="note">还没有节。</p>
              )}
            </TabsContent>

            <TabsContent value="figures" className="mt-0">
              {content && content.figures.length > 0 ? (
                FIGURE_KINDS.map(({ kind, label }) => {
                  const list = content.figures.filter((figure) => figure.kind === kind)
                  if (list.length === 0) return null
                  return (
                    <div key={kind}>
                      <div className="th">
                        {label} <span className="grow" />
                        <span className="tag gray">{list.length}</span>
                      </div>
                      {list.map((figure) => (
                        <FigureCard key={figure.id} figure={figure} />
                      ))}
                    </div>
                  )
                })
              ) : (
                current ? <EmptyPanel tabKey="figures" /> : <p className="note">还没有选中节。</p>
              )}
            </TabsContent>

            <TabsContent value="video" className="mt-0">
              {current ? (
                unitsByAsset.length > 0 ? (
                  unitsByAsset.map(([assetId, units]) => (
                    <div key={assetId} style={{ marginBottom: 12 }}>
                      <div className="th">
                        <b>{assetNames.get(assetId) ?? assetId}</b>
                        <span className="grow" />
                        <span className="tag gray">{units.length} 段</span>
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
                  ))
                ) : (
                  <EmptyPanel tabKey="video" />
                )
              ) : (
                <p className="note">还没有选中节。</p>
              )}
            </TabsContent>

            <TabsContent value="kline" className="mt-0">
              {current ? (
                <>
                  <div className="th">
                    案例股行情 <span className="grow" />
                    <Button variant="link" size="sm" onClick={onSyncQuotes} disabled={syncingQuotes}>
                      {syncingQuotes ? '同步中…' : '同步行情'}
                    </Button>
                  </div>
                  {quotesError ? <p className="note err">{quotesError}</p> : null}
                  {quotes && quotes.stocks.length > 0 ? (
                    quotes.stocks.map((stock) => (
                      <div key={stock.id} style={{ marginBottom: 14 }}>
                        <div className="th">
                          <b>
                            {stock.name} {stock.code}
                          </b>
                          <span className="grow" />
                          <span className="tag gray">
                            {stock.period === '1w' ? '周线' : '日线'} · {stock.windowStart} ~ {stock.windowEnd}
                          </span>
                        </div>
                        <KlineChart stock={stock} />
                      </div>
                    ))
                  ) : (
                    <p className="note">本节还没有案例股行情。</p>
                  )}
                  {content && klineWidgets.length > 0 ? (
                    <>
                      <div className="th">
                        K 线课件 <span className="grow" />
                        <span className="tag gray">{klineWidgets.length}</span>
                      </div>
                      {klineWidgets.map((widget) => (
                        <WidgetHost key={widget.id} widget={widget} figures={figureMap} />
                      ))}
                    </>
                  ) : null}
                </>
              ) : (
                <p className="note">还没有选中节。</p>
              )}
            </TabsContent>

            <TabsContent value="quiz" className="mt-0">
              {content && quizWidgets.length > 0 ? (
                <>
                  <div className="th">
                    本节练习题 <span className="grow" />
                    <span className="tag gray">共 {quizWidgets.length} 题</span>
                  </div>
                  {quizWidgets.map((widget, index) => (
                    <WidgetHost key={widget.id} widget={widget} figures={figureMap} quizNo={index + 1} />
                  ))}
                </>
              ) : (
                current ? <EmptyPanel tabKey="quiz" /> : <p className="note">还没有选中节。</p>
              )}
            </TabsContent>

            <TabsContent value="interactive" className="mt-0">
              {content && interactiveWidgets.length > 0 ? (
                interactiveWidgets.map((widget) => (
                  <WidgetHost key={widget.id} widget={widget} figures={figureMap} />
                ))
              ) : (
                current ? <EmptyPanel tabKey="interactive" /> : <p className="note">还没有选中节。</p>
              )}
            </TabsContent>

            <TabsContent value="outline" className="mt-0">
              <div className="th">
                大纲 <span className="grow" />
                <span className="tag gray">
                  {workspace.completed}/{workspace.total} 完成
                </span>
              </div>
              {suspendedCount > 0 ? (
                <p className="note err">{suspendedCount} 节挂起待人工——在节行上重试。</p>
              ) : null}
              {outlineChapters.map(({ chapter, lessons }) => {
                const chapterClosed = closedNodes.includes(chapter.id)
                return (
                  <div className="pchapter" key={chapter.id}>
                    <div className="pnode lvl1">
                      <button
                        type="button"
                        className="caret"
                        aria-label={chapterClosed ? '展开' : '折叠'}
                        aria-expanded={!chapterClosed}
                        onClick={() => toggleNode(chapter.id)}
                      />
                      <span className="lbl">章</span>
                      <span className="ttl">
                        <b>{chapter.title}</b>
                        <small>{branchStatsOf(lessons)}</small>
                      </span>
                    </div>
                    {!chapterClosed ? lessons.map(lessonRow) : null}
                  </div>
                )
              })}
              {outlineLoose.map(lessonRow)}
              {looseSections.map(sectionRow)}
            </TabsContent>
          </>
        )}
        </div>
      </div>
    </Tabs>
  )
}
