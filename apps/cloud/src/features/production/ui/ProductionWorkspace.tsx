'use client'

import { storageKeys } from '@/lib/storageKeys'
import { Button } from '@/components/ui/button'
import { EmptyState, Notice } from '@/components/kit/feedback'
import { Progress } from '@/components/ui/progress'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { TabsContent } from '@/components/ui/tabs'
import { WORKSPACE_TABS, type WorkspaceTabKey } from '@/features/courseware/ui/workspaceTabs'
import { WorkspaceShell } from '@/features/courseware/ui/WorkspaceShell'
import { CoverDialog } from '@/features/courseware/ui/CoverDialog'
import { ThemePicker } from '@/features/courseware/ui/ThemePicker'
import { CoursewareFormatPicker } from '@/features/courseware/ui/CoursewareFormatPicker'
import { ImageIcon, Plus } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type {
  CourseThemeId,
  CoursewareFormat,
  ProductionWorkspaceView,
  ProductionSectionRow,
  SectionContentView,
  SectionQuotesView,
  SourceUnitView,
} from '@trend-suite/contracts'
import {
  ArtifactPanel,
  FiguresPanel,
  InteractivePanel,
  KLINE_TYPES,
  KlinePanel,
  QUIZ_TYPES,
  QuizPanel,
  VideoPanel,
} from './ProductionPanels'
import { OutlinePanel, sectionStateOf } from './ProductionOutline'

/**
 * 制作台右栏工作区（arch/08 §6）：页签 = 课件元素类别（大纲 / 课件 / 配图 /
 * 视频 / K线图 / 练习题 / 互动）；头部给标题、状态标与制作进度；页签状态本地
 * 持久化。只呈现产物与微调入口——工作交互都在左栏对话流。
 * 制作进度按节呈现（arch/05 §6 节级 Agent）：节行 = 标题 + 状态 + 产物计数。
 * 除大纲外的页签顶部有节选择器：各页签都按「当前节」呈现，可就地切节；
 * 各页签的呈现拆在 ProductionPanels / ProductionOutline。
 */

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
  const suspendedCount = sections.filter((section) => section.runStatus === 'suspended').length
  /** 就绪度刷新键：任一节的状态 / 运行态 / 产物计数一变就重取（看板随对话流事件刷新）。 */
  const readinessSig = sections
    .map((section) => `${section.sectionId}:${section.status}:${section.runStatus}:${section.bodyStatus}:${JSON.stringify(section.counts)}`)
    .join('|')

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
    <>
      <WorkspaceShell
        label="制作工作区"
        title={
          <>
            制作工作区
            <span className="flex-1" />
            <Button variant="outline" size="sm" onClick={onAppend}>
              <Plus className="size-3.5" aria-hidden="true" />
              追加素材
            </Button>
          </>
        }
        tools={
          <>
            {coursewareFormat ? (
              <CoursewareFormatPicker
                courseId={courseId}
                format={coursewareFormat}
                onChanged={(next) => onFormatChanged?.(next)}
              />
            ) : null}
            <ThemePicker
              courseId={courseId}
              theme={theme}
              onChange={(next) => onThemeChanged?.(next)}
              className="pt-0.5 pb-0"
            />
            <Button
              variant="outline"
              size="sm"
              className="ml-auto"
              title="课程封面"
              aria-label="课程封面"
              onClick={() => setCoverOpen(true)}
            >
              <ImageIcon className="size-3.5" aria-hidden="true" />
              封面
            </Button>
          </>
        }
        tab={tab}
        onTabChange={selectTab}
        counts={counts}
      >
        <div className={`theme-scope theme-${theme}`}>
          {error ? (
            <Notice tone="error" className="mb-3.5">
              {error}
            </Notice>
          ) : null}
          {!workspace ? (
            <div className="grid gap-2.5" aria-busy="true" aria-label="制作台加载中">
              <Skeleton className="h-4 w-2/5" />
              {[0, 1, 2, 3].map((index) => (
                <Skeleton key={index} className="h-[58px] rounded-lg" />
              ))}
            </div>
          ) : !ready ? (
            <EmptyState compact title="还没有节" />
          ) : (
            <>
              <div className="mx-0.5 mb-2 flex items-center gap-2">
                <Progress className="h-[5px] flex-1" value={workspace.pct} aria-label="课件制作完成进度" />
                <span className="font-mono text-[10.5px] font-medium whitespace-nowrap text-faint">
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
                <ArtifactPanel
                  courseId={courseId}
                  current={current}
                  content={content}
                  readinessKey={readinessSig}
                  onEvaluated={onEvaluated}
                />
              </TabsContent>

              <TabsContent value="figures" className="mt-0">
                <FiguresPanel current={current} content={content} />
              </TabsContent>

              <TabsContent value="video" className="mt-0">
                <VideoPanel current={current} unitsByAsset={unitsByAsset} assetNames={assetNames} />
              </TabsContent>

              <TabsContent value="kline" className="mt-0">
                <KlinePanel
                  current={current}
                  quotes={quotes}
                  quotesError={quotesError}
                  syncingQuotes={syncingQuotes}
                  onSyncQuotes={onSyncQuotes}
                  klineWidgets={klineWidgets}
                  figureMap={figureMap}
                />
              </TabsContent>

              <TabsContent value="quiz" className="mt-0">
                <QuizPanel current={current} quizWidgets={quizWidgets} figureMap={figureMap} />
              </TabsContent>

              <TabsContent value="interactive" className="mt-0">
                <InteractivePanel current={current} interactiveWidgets={interactiveWidgets} figureMap={figureMap} />
              </TabsContent>

              <TabsContent value="outline" className="mt-0">
                <OutlinePanel
                  workspace={workspace}
                  currentId={currentId}
                  onSelectSection={onSelectSection}
                  onRetry={onRetry}
                />
              </TabsContent>
            </>
          )}
        </div>
      </WorkspaceShell>
      <CoverDialog
        courseId={coverOpen ? courseId : null}
        coverUrl={coverUrl}
        onClose={() => setCoverOpen(false)}
        onUpdated={() => onCoverChanged?.()}
      />
    </>
  )
}
