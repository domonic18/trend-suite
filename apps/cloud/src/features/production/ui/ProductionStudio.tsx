'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import dynamic from 'next/dynamic'
import {
  AGENT_EVENT_KIND,
  type CourseThemeId,
  type CoursewareFormat,
  type ProductionWorkspaceView,
  type SectionContentView,
  type SectionQuotesView,
} from '@trend-suite/contracts'
import { ApiError } from '@/features/lib/http'
import { usePolling } from '@/features/lib/usePolling'
import { useRequestSeq } from '@/features/lib/useRequestSeq'
import { POLL_MS } from '@/lib/polling'
import { listAssets } from '@/features/pipeline/api'
import { AgentChat } from '@/features/agent-chat/AgentChat'
import { useAgentStream } from '@/features/agent-chat/useAgentStream'
import { WorkbenchSplit } from '@/features/shell/WorkbenchSplit'
import { getProductionWorkspace, syncSectionQuotes } from '../api'
import { getSectionContent, getSectionQuotes } from '@/features/courseware/api'
import { ProductionWorkspace } from './ProductionWorkspace'
import { retrySectionMessage } from './productionActions'

/** 追加素材弹窗按需加载：只在点开「追加素材」时进 chunk。 */
const AppendMaterialDialog = dynamic(
  () => import('./AppendMaterialDialog').then((m) => m.AppendMaterialDialog),
  { ssr: false },
)

/** 看板联动的触发事件：轮次起止与留痕（挂起/恢复等节状态变化都随它们落库）。 */
const BOARD_EVENT_KINDS = new Set<string>([
  AGENT_EVENT_KIND.runStarted,
  AGENT_EVENT_KIND.runEnded,
  AGENT_EVENT_KIND.note,
])
/** 工具行里只认产物写入与评审：产物计数及时刷新，检索类工具不惊动看板。 */
const BOARD_TOOL_PATTERN = /^(write_|submit_review)/

/**
 * 课件制作台（arch/08 chat-center，教师端需求 T21）：与方案页同一形态——
 * 中栏 = 制作 Agent 的真多轮对话（transcript 单源：节级事实、停止/继续/重试
 * 都是对话流事件）；右栏 = 制作工作区（页签：大纲 / 课件 / 配图 / 视频 /
 * K线图 / 练习题 / 互动），宽度可拖拽并持久化，节状态与总体百分比按节呈现。
 *
 * 本组件只做「取数 + 对话流」；右栏呈现与页签在 ProductionWorkspace。
 * 停止制作是**工具边界**安全中止：已落库产物保留，改完可继续。
 */

export function ProductionStudio({
  courseId,
  userName = '教师',
  coverUrl = null,
  coursewareFormat,
  onCourseChanged,
}: {
  courseId: string
  userName?: string
  /** 课程封面签名地址（无封面为 null）；经右栏封面弹窗读写。 */
  coverUrl?: string | null
  /** 课件格式（教师端需求 T22）：文章版 / 页版，经右栏格式切换读写。 */
  coursewareFormat?: CoursewareFormat | undefined
  /** 重做课程骨架 / 更换封面 / 切换课件格式后让课程列表重取（课程回到方案阶段原地切换形态）。 */
  onCourseChanged?: () => void
}) {
  const [workspace, setWorkspace] = useState<ProductionWorkspaceView | null>(null)
  const [pinned, setPinned] = useState<string | null>(null)
  const [content, setContent] = useState<SectionContentView | null>(null)
  const [quotes, setQuotes] = useState<SectionQuotesView | null>(null)
  const [assetNames, setAssetNames] = useState<Map<string, string>>(new Map())
  const [error, setError] = useState<string | null>(null)
  const [syncingQuotes, setSyncingQuotes] = useState(false)
  const [quotesError, setQuotesError] = useState<string | null>(null)
  /** 课程主题色：课件呈现按它着色；选色乐观更新，content 重取后与服务端对齐。 */
  const [theme, setTheme] = useState<CourseThemeId>('classic')
  const [appendOpen, setAppendOpen] = useState(false)
  const stream = useAgentStream(courseId, 'production')

  // 请求序号防乱序覆盖：事件触发的重取与兜底拍可能并发，晚到的旧响应作废。
  const requestSeq = useRequestSeq()
  const refreshWorkspace = useCallback(async () => {
    const seq = requestSeq.next()
    try {
      const next = await getProductionWorkspace(courseId)
      if (!requestSeq.isLatest(seq)) return
      setWorkspace(next)
      setError(null)
    } catch (err) {
      if (!requestSeq.isLatest(seq)) return
      setError(err instanceof ApiError ? err.message : '制作台加载失败')
    }
  }, [courseId, requestSeq])

  useEffect(() => {
    void refreshWorkspace()
  }, [refreshWorkspace])

  /**
   * 看板吃事件流（arch/08 §6）：轮次起止 / 留痕 / write_*·submit_review 工具行
   * 一到就重取——submit_review 事件先于 run_ended 落库，看板翻 100% 不等收口。
   */
  const boardSeq = useMemo(
    () =>
      stream.events.reduce((max, event) => {
        const relevant =
          BOARD_EVENT_KINDS.has(event.kind) ||
          (event.kind === 'tool_call' && BOARD_TOOL_PATTERN.test(event.name))
        return relevant ? Math.max(max, event.seq) : max
      }, 0),
    [stream.events],
  )
  useEffect(() => {
    if (boardSeq > 0) void refreshWorkspace()
  }, [boardSeq, refreshWorkspace])
  // 固定快拍退为兜底：事件流是看板刷新的主通道，60s 只兜事件丢帧的场景。
  usePolling(refreshWorkspace, POLL_MS.idle)

  useEffect(() => {
    void listAssets(courseId)
      .then((assets) => setAssetNames(new Map(assets.map((asset) => [asset.id, asset.fileName]))))
      .catch(() => undefined)
  }, [courseId])

  const sections = workspace?.sections ?? []
  /** 节在跑或对话流有活性（服务端算的事件新鲜度）都算制作在途。 */
  const inFlight =
    sections.some((section) => section.runStatus === 'running') || stream.alive

  /** 当前展示的节：默认跟随正在跑的那节，教师点选后钉住。 */
  const currentId = useMemo(() => {
    const runningSection = sections.find((section) => section.runStatus === 'running')
    return (
      pinned ??
      runningSection?.sectionId ??
      sections.find((section) => section.status !== 'complete')?.sectionId ??
      sections[0]?.sectionId ??
      null
    )
  }, [sections, pinned])
  const current = useMemo(
    () => sections.find((section) => section.sectionId === currentId) ?? null,
    [sections, currentId],
  )

  // 正文随生产实时刷新：节产物计数或正文状态一变就重取。
  const contentSig = current
    ? `${current.sectionId}:${JSON.stringify(current.counts)}:${current.bodyStatus}`
    : ''
  useEffect(() => {
    if (!currentId) {
      setContent(null)
      return
    }
    let stale = false
    void getSectionContent(courseId, currentId)
      .then((value) => {
        if (!stale) {
          setContent(value)
          setTheme(value.theme)
        }
      })
      .catch(() => undefined)
    return () => {
      stale = true
    }
  }, [courseId, currentId, contentSig])

  // 重试该节走对话流（右栏按钮只是把动作说给 Agent）；同步行情是例外，见下。
  const retry = useCallback(
    (sectionId: string) => {
      const section = sections.find((item) => item.sectionId === sectionId)
      if (!section) return
      void stream.send(retrySectionMessage(section))
    },
    [sections, stream],
  )

  // 行情随节切换重取：K线页签直接画案例股的 K 线（不等课件步产出）。
  useEffect(() => {
    if (!currentId) {
      setQuotes(null)
      return
    }
    let stale = false
    void getSectionQuotes(courseId, currentId)
      .then((value) => {
        if (!stale) setQuotes(value)
      })
      .catch(() => undefined)
    return () => {
      stale = true
    }
  }, [courseId, currentId])

  /**
   * 同步行情：直连拉取，不经 Agent 工作流——服务端与节内落库后的自动同步同源
   * （拉行情源写缓存），差别只是不排队；教师当场看到 K 线重画。
   * 动作仍留痕进对话流（服务端落 quotes_resynced 事件）。
   */
  const syncQuotes = useCallback(() => {
    if (!currentId || syncingQuotes) return
    setSyncingQuotes(true)
    setQuotesError(null)
    void syncSectionQuotes(courseId, currentId)
      .then((result) => setQuotes(result.quotes))
      .catch((err) =>
        setQuotesError(err instanceof ApiError ? err.message : '同步行情失败'),
      )
      .finally(() => setSyncingQuotes(false))
  }, [courseId, currentId, syncingQuotes])

  return (
    <>
      <WorkbenchSplit
        storageKey="wb.ws.w.production"
        main={
          <AgentChat
            stream={stream}
            userName={userName}
            // 进度事实由右栏看板与流内活动行承载，心跳只表达「还活着」。
            draftingLabel={inFlight ? 'Agent 正在制作课件…' : null}
            stopTitle="停止制作：跑完当前工具即停，已落库的产物保留"
            emptyHint="还没有对话——每节的制作事实会自动留在这里；也可以直接吩咐 Agent 停止、继续或重试。"
          />
        }
        rail={
          <ProductionWorkspace
            workspace={workspace}
            courseId={courseId}
            current={current}
            currentId={currentId}
            content={content}
            theme={theme}
            onThemeChanged={setTheme}
            coverUrl={coverUrl}
            onCoverChanged={onCourseChanged}
            coursewareFormat={coursewareFormat}
            onFormatChanged={onCourseChanged}
            quotes={quotes}
            assetNames={assetNames}
            error={error}
            onSelectSection={setPinned}
            onRetry={retry}
            onSyncQuotes={syncQuotes}
            onAppend={() => setAppendOpen(true)}
            onEvaluated={refreshWorkspace}
            syncingQuotes={syncingQuotes}
            quotesError={quotesError}
          />
        }
      />
      {appendOpen ? (
        <AppendMaterialDialog
          open={appendOpen}
          courseId={courseId}
          defaultSectionId={currentId}
          onClose={() => setAppendOpen(false)}
          onAppended={() => void refreshWorkspace()}
          onCourseChanged={onCourseChanged}
        />
      ) : null}
    </>
  )
}
