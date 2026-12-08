'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AGENT_NOTE_KIND,
  friendlyModelError,
  type AgentEventView,
  type MediaAssetView,
  type PlanResponse,
  type TweakPlanRequest,
} from '@trend-suite/contracts'
import { ArrowLeft, ListTree, RefreshCw, Sparkles, Video } from 'lucide-react'
import Link from 'next/link'
import { routes } from '@/lib/routes'
import { ApiError } from '@/features/lib/http'
import { usePolling } from '@/features/lib/usePolling'
import { POLL_MS } from '@/lib/polling'
import { ackPlan, getPlan, tweakPlan } from '../api'
import { sendAgentMessage, streamAgent } from '@/features/agent-chat/api'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { classifyDraftFailure } from './draftFailure'
import { draftStepLabel } from './draftStep'
import { takeDraftNotice } from './draftNotice'
import { useCourses } from './CoursesProvider'
import { OutlineSkeleton } from './OutlineSkeleton'
import { OutlineTree } from './OutlineTree'
import dynamic from 'next/dynamic'

/**
 * 大纲生成页（教师端需求 T8「大纲优先交互」，仿 ai-presentaions generate 页）：
 * 建课点「生成大纲」后课程页是**单列大纲页**，不是 Agent 对话界面——
 * 课程主题卡（重新生成）+ 参与素材卡 + 大纲卡（生成中骨架 / 卡片编辑），
 * 底部「确认大纲，开始制作」= 批准方案并进入制作（服务端确定性执行），课程页
 * 随即切到 Agent 制作工作区；门禁不过时停在本页显示原因。
 *
 * 重新生成与换素材都是**对话动作**：消息进方案线程（留痕），Agent 据此重起草；
 * 本页只呈现起草任务（job）的进度与结果。
 *
 * 本页还读**线程快照**（streamAgent 一次拉取，不挂对话 UI）：Agent 轮次在途时
 * 显示「正在处理」，轮次失败（run_failed——如模型额度用尽）时给失败横幅 +
 * 「重新起草」——否则模型不可用时页面只剩死空态，教师以为能用（生产实案：
 * 上游 429 额度上限，失败只落在线程里，本页一无所知）。
 */
/** 素材选择弹窗懒加载：hls.js 预览只在首次打开弹窗时下载。 */
const AssetPickerDialog = dynamic(
  () => import('./AssetPickerDialog').then((m) => m.AssetPickerDialog),
  { ssr: false },
)

/**
 * 最后一条事件是否为轮次失败（是则给教师看归一后的原因）：
 * run_ended{failed|suspended|interrupted} 取 summary；其后的 run_failed
 * 留痕（note）才是最后一条时，剥掉对话流的包裹句只留原因。
 */
function lastRunFailedOf(events: AgentEventView[] | null): string | null {
  if (!events || events.length === 0) return null
  const last = events[events.length - 1]!
  if (last.kind === 'run_ended') {
    if (last.outcome === 'failed' || last.outcome === 'suspended' || last.outcome === 'interrupted') {
      return last.summary ?? friendlyModelError('')
    }
    return null
  }
  if (last.kind === 'note' && last.noteKind === AGENT_NOTE_KIND.runFailed) {
    const wrapped = /^本轮回复失败：(.+?)。你可以重发消息再试。?$/.exec(last.text)
    return wrapped?.[1] ?? last.text
  }
  return null
}

export function OutlineStage({
  courseId,
  courseTitle = '',
}: {
  courseId: string
  courseTitle?: string
}) {
  const { refresh: refreshCourses } = useCourses()
  const [data, setData] = useState<PlanResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [regenOpen, setRegenOpen] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [acking, setAking] = useState(false)
  /** 线程快照：轮次在途 / 最新一次轮次失败（模型不可用等）——本页不挂对话 UI。 */
  const [agent, setAgent] = useState<{ busy: boolean; lastRunFailed: string | null }>({
    busy: false,
    lastRunFailed: null,
  })
  /**
   * 乐观在途保护窗：发起草意图后、线程 alive 真起来前，别让刷新把 busy 冲掉——
   * 立即对齐时 run 往往还没被 worker 认领（alive=false），一次刷新就把 busy 打回
   * false，轮询掉回 idle 60s，在途窗口与完成时刻双双错过。15s 兜底防 worker
   * 挂死常转；alive 一旦观测到即交接清零。
   */
  const optimisticBusyUntilRef = useRef(0)

  // 建课后触发起草失败的原因：课程已建好，提示带到这一页，别让教师再建一门课。
  useEffect(() => {
    setNotice(takeDraftNotice())
  }, [])

  const refresh = useCallback(async () => {
    try {
      const [planData, threadData] = await Promise.all([
        getPlan(courseId),
        streamAgent(courseId, 'plan', 0).catch(() => null),
      ])
      setData(planData)
      setError(null)
      const alive = threadData?.alive ?? false
      if (alive) optimisticBusyUntilRef.current = 0
      setAgent({
        busy: alive || Date.now() < optimisticBusyUntilRef.current,
        // 只认「最后一条事件就是失败收口」：之后有新对话（教师重试、Agent 回复）
        // 就不再当失败态——否则旧失败会一直压着空态。
        lastRunFailed: lastRunFailedOf(threadData?.events ?? null),
      })
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '大纲加载失败')
    } finally {
      setLoading(false)
    }
  }, [courseId])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const job = data?.job ?? null
  const running = job?.status === 'queued' || job?.status === 'running'
  usePolling(refresh, running || agent.busy ? POLL_MS.active : POLL_MS.idle)

  // 起草完成反馈行：亲眼看着生成跑完才给（刷新回来不显示）；重新生成/换
  // 素材会再进 running，反馈自动清掉。在途信号含 agent.busy（乐观置位 + 方案
  // 期「Agent 在途」即起草全程）——起草快时 job 的 running 态可能整个落在
  // 两次轮询之间，只看 job 状态会错过在途窗口。
  const wasRunningRef = useRef(false)
  const [draftDone, setDraftDone] = useState(false)
  useEffect(() => {
    if (running || agent.busy) {
      wasRunningRef.current = true
      setDraftDone(false)
    } else if (wasRunningRef.current) {
      wasRunningRef.current = false
      if (data?.plan) setDraftDone(true)
    }
  }, [running, agent.busy, data?.plan])

  const act = useCallback(
    async (fn: () => Promise<unknown>) => {
      setBusy(true)
      setError(null)
      try {
        await fn()
        await refresh()
      } catch (err) {
        setError(err instanceof ApiError ? err.message : '操作失败，请稍后再试')
      } finally {
        setBusy(false)
      }
    },
    [refresh],
  )

  const plan = data?.plan ?? null
  const review = data?.review ?? null
  const jobFailed = job?.status === 'failed'
  const failure = jobFailed ? classifyDraftFailure(job) : null
  const failureAction = failure?.action ?? null

  const selectedMaterials = (data?.materials ?? []).filter((material) => material.selected)
  const goal = data?.input?.goal ?? null

  function tweak(op: TweakPlanRequest) {
    void act(() => tweakPlan(courseId, op))
  }

  /**
   * 发起草意图（统一入口）：消息进方案线程留痕 → 乐观置位「Agent 在途」并
   * 清掉失败态 → **立即对齐一次**。不立即刷的话本页没有任何「在跑」的本地
   * 状态，轮询落在 idle 60s 一档——点完重试页面停在旧状态最长一分钟，
   * 骨架图出不来（生产实案：重试后只有退出重进才看到生成中）。
   */
  async function sendDraftIntent(text: string, origin: string): Promise<void> {
    await sendAgentMessage(courseId, 'plan', text, origin)
    optimisticBusyUntilRef.current = Date.now() + 15_000
    setAgent({ busy: true, lastRunFailed: null })
    void refresh()
  }

  /** 失败横幅与失败卡上的重试按钮：发起草意图，发失败要浮出来（不能吞）。 */
  function retryDraft(message: string, notice: string): void {
    setBusy(true)
    setError(null)
    sendDraftIntent(message, '重试起草')
      .then(() => setNotice(notice))
      .catch((err: unknown) =>
        setError(err instanceof ApiError ? err.message : '重试失败，请稍后再试'),
      )
      .finally(() => setBusy(false))
  }

  /** 重新生成 = 打回重起草：意见（可空）作为教师消息进方案线程，Agent 据此重起草。 */
  async function regenerate() {
    setBusy(true)
    setError(null)
    try {
      await sendDraftIntent(
        feedback.trim().length > 0
          ? `重新生成大纲：${feedback.trim()}`
          : '重新生成大纲（按课程目标与已选素材重新起草）',
        '重新生成大纲',
      )
      setRegenOpen(false)
      setFeedback('')
      setNotice('已让 Agent 重新起草——下方进度更新，完整过程与留痕在 Agent 对话流里。')
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '重新生成失败，请稍后再试')
    } finally {
      setBusy(false)
    }
  }

  /** 模型侧失败后的重试：重发一条起草意图（留痕进线程），轮次重新起跑。 */
  function retryAfterRunFailure(): void {
    retryDraft(
      '上一次大纲生成因模型调用失败中断。请继续按课程目标与已选素材起草课程大纲。',
      '已重新发起起草。',
    )
  }

  function confirmAssets(assets: MediaAssetView[]) {
    const list = assets.map((asset) => `${asset.fileName}（id：${asset.id}）`).join('、')
    setBusy(true)
    setError(null)
    sendDraftIntent(
      `已从素材库选择 ${assets.length} 份素材开始制作：${list}。请用这些素材重新起草课程方案。`,
      '选择素材',
    )
      .then(() => setNotice('素材已更新，Agent 会按新素材重新起草。'))
      .catch((err: unknown) => setError(err instanceof ApiError ? err.message : '素材更新失败'))
      .finally(() => setBusy(false))
  }

  /**
   * 确认大纲 = 批准方案并进入制作（服务端一步到位，不经模型、不发消息）；
   * 课程页随即切到制作工作区。门禁不过时停在本页显示原因。
   */
  async function confirmOutline() {
    if (acking) return
    setAking(true)
    setError(null)
    try {
      await ackPlan(courseId)
      await refreshCourses()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '确认失败，请稍后再试')
      setAking(false)
    }
  }

  const canConfirm = plan != null && !running && !jobFailed

  if (loading) {
    return (
      <div className="ogen" aria-busy="true">
        <div className="ogen-top">
          <Link href={routes.workbench.index} className="ogen-back" aria-label="返回我的课程">
            <ArrowLeft className="size-4" />
          </Link>
          <b>{courseTitle}</b>
        </div>
        <div className="ogen-wrap">
          <OutlineSkeleton />
        </div>
      </div>
    )
  }

  return (
    <>
      <AssetPickerDialog
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onConfirm={confirmAssets}
      />
      <div className="ogen" aria-label="大纲生成页">
        <div className="ogen-top">
          <Link href={routes.workbench.index} className="ogen-back" aria-label="返回我的课程">
            <ArrowLeft className="size-4" />
          </Link>
          <b>{courseTitle}</b>
          <div className="ogen-steps" aria-label="建课步骤">
            <span className="on">1 生成大纲</span>
            <i>›</i>
            <span>2 Agent 制作</span>
          </div>
        </div>

        <div className="ogen-wrap">
          {/* 课程主题：只读回显 + 重新生成入口（意见在下面展开输入）。 */}
          <div className="ogen-card">
            <div className="ogen-hd">
              <span className="ogen-ico pri">
                <ListTree className="size-3.5" aria-hidden="true" />
              </span>
              <b>课程主题</b>
              {running ? <span className="meta">生成中可重新生成</span> : null}
            </div>
            <div className="ogen-bd">
              <div className="ogen-topic">
                <span>{goal ?? '还没有课程主题——建课时填写'}</span>
                {running ? (
                  <span className="ogen-regen-ico" aria-hidden="true">
                    <RefreshCw className="size-4 ogen-spin" />
                  </span>
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy || !plan}
                    onClick={() => {
                      setRegenOpen((prev) => !prev)
                      setFeedback('')
                    }}
                  >
                    <RefreshCw className="size-3.5" aria-hidden="true" />
                    重新生成
                  </Button>
                )}
              </div>
              <p className="ogen-sub">
                <i />课程名取主题首行 · 主题同时是 Agent 的起草目标
              </p>
              {regenOpen ? (
                <div className="ogen-regen">
                  <input
                    value={feedback}
                    maxLength={2000}
                    placeholder="要调整什么？（可留空——按目标与素材重新起草）"
                    aria-label="重新生成的调整意见"
                    onChange={(e) => setFeedback(e.target.value)}
                  />
                  <Button size="sm" disabled={busy} onClick={() => void regenerate()}>
                    重新起草
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setRegenOpen(false)}>
                    取消
                  </Button>
                </div>
              ) : null}
            </div>
          </div>

          {/* 参与素材：chips + 换素材（弹窗多选，选完作为对话消息交给 Agent）。 */}
          <div className="ogen-card">
            <div className="ogen-hd">
              <span className="ogen-ico teal">
                <Video className="size-3.5" aria-hidden="true" />
              </span>
              <b>参与素材</b>
              {selectedMaterials.length > 0 ? (
                <span className="meta">
                  {selectedMaterials.length} 份 ·{' '}
                  {selectedMaterials.reduce((sum, item) => sum + item.pointCount, 0)} 条教学要点
                </span>
              ) : null}
            </div>
            <div className="ogen-bd">
              <div className="ogen-chips">
                {selectedMaterials.map((material) => (
                  <span className="ogen-chip" key={material.id}>
                    <i>MP4</i>
                    {material.fileName}
                    <em>
                      {material.durationS != null ? `${Math.round(material.durationS / 60)} 分钟 · ` : ''}
                      {material.pointCount} 要点
                    </em>
                  </span>
                ))}
                <button
                  type="button"
                  className="ogen-chip add"
                  disabled={busy}
                  onClick={() => setPickerOpen(true)}
                >
                  ＋ 换素材
                </button>
              </div>
            </div>
          </div>

          {/* 课程大纲：生成中骨架 / 草案卡片编辑 / 空态 / 失败态。 */}
          <div className="ogen-card">
            <div className="ogen-hd">
              <span className="ogen-ico slate">
                <ListTree className="size-3.5" aria-hidden="true" />
              </span>
              <b>课程大纲</b>
              {running ? (
                <span className="ogen-pill">
                  <i />
                  正在生成 · {draftStepLabel(job?.step ?? null) ?? '排队中'}
                </span>
              ) : plan ? (
                <span className="drag-tip">⠿ 拖拽排序 · 跨章移动</span>
              ) : null}
              {plan && !running ? (
                <span className="meta">
                  {plan.skeleton.nodes.filter((node) => node.level === 1).length} 篇 ·{' '}
                  {plan.skeleton.nodes.filter((node) => node.level === 2).length} 章 ·{' '}
                  {plan.skeleton.nodes.filter((node) => node.level === 3).length} 课时
                  {plan.coverage
                    ? ` · 覆盖 ${plan.coverage.coveredPoints}/${plan.coverage.totalPoints} 要点`
                    : ''}
                </span>
              ) : null}
            </div>

            {running ? (
              <div className="ogen-prog">
                <Progress value={job?.progress ?? 0} aria-label="大纲生成进度" />
                <span>{job?.progress ?? 0}%</span>
              </div>
            ) : null}

            <div className="ogen-bd">
              {error ? (
                <Alert variant="destructive" className="mb-3.5">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              ) : null}
              {notice ? (
                <Alert className="mb-3.5 border-transparent bg-warn-soft text-warn">
                  <AlertDescription>{notice}</AlertDescription>
                </Alert>
              ) : null}
              {failure ? (
                <Alert variant="destructive" className="mb-3.5">
                  <AlertDescription>
                    <p>{failure.text}</p>
                    {failureAction ? (
                      <Button
                        type="button"
                        variant="link"
                        size="sm"
                        disabled={busy}
                        className="px-0"
                        onClick={() => retryDraft(failureAction.message, '已重新发起起草。')}
                      >
                        {failureAction.label}
                      </Button>
                    ) : null}
                  </AlertDescription>
                </Alert>
              ) : null}

              {review && review.status === 'manual' ? (
                <div className="card">
                  <div className="card-top">
                    <b>自检未通过</b>
                    <span className="meta">{review.issues.length} 项</span>
                  </div>
                  <ul className="viol-list">
                    {review.issues.map((issue, index) => (
                      <li key={`${issue.code}-${index}`}>
                        <b>{issue.subject}</b>
                        <span>{issue.message}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {draftDone && plan ? (
                <div className="ogen-done" role="status">
                  已生成{' '}
                  {plan.skeleton.nodes.filter((node) => node.level === 1).length} 篇{' '}
                  {plan.skeleton.nodes.filter((node) => node.level === 2).length} 章{' '}
                  {plan.skeleton.nodes.filter((node) => node.level === 3).length} 课时，可继续调整
                </div>
              ) : null}

              {plan ? (
                <>
                  {plan.violations.length > 0 ? (
                    <details className="toolcard">
                      <summary>
                        <span className="tname">校验口径与拒绝记录</span>
                        <span className="targs">{plan.violations.length} 条</span>
                      </summary>
                      <div className="tout">
                        <ul className="viol-list">
                          {plan.violations.map((violation, index) => (
                            <li key={`${violation.kind}-${violation.subject}-${index}`}>
                              <b>{violation.subject}</b>
                              <span>{violation.reason}</span>
                              {violation.resolved ? (
                                <Badge className="tag ok">已自动处理</Badge>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      </div>
                    </details>
                  ) : null}
                  <OutlineTree
                    nodes={plan.skeleton.nodes}
                    lessons={plan.sectionPlan.lessons}
                    coverage={plan.coverage}
                    busy={busy}
                    onRename={(nodeId, title) => tweak({ op: 'rename_chapter', nodeId, title })}
                    onRemove={(nodeId) => tweak({ op: 'remove_chapter', nodeId })}
                    onAdd={(parentId, title) => tweak({ op: 'add_chapter', parentId, title })}
                    onMove={(nodeId, newParentId, position) =>
                      tweak({ op: 'move_node', nodeId, newParentId, position })
                    }
                    onSetGranularity={(lessonId, subLessonCount) =>
                      tweak({ op: 'set_granularity', lessonId, subLessonCount })
                    }
                  />
                  <details className="toolcard">
                    <summary>
                      <span className="tname">概念与术语表</span>
                      <span className="targs">{plan.conceptMap.concepts.length} 条</span>
                    </summary>
                    <div className="tout">
                      <ul className="viol-list">
                        {plan.conceptMap.concepts.map((concept) => (
                          <li key={concept.id}>
                            <b>{concept.name}</b>
                            <span>
                              {concept.aliases.length > 0
                                ? `别名：${concept.aliases.join('、')} · `
                                : ''}
                              {concept.definition ?? ''}
                            </span>
                          </li>
                        ))}
                      </ul>
                      <p className="note">术语别名在确认后于 Agent 对话里吩咐它增补。</p>
                    </div>
                  </details>
                </>
              ) : running ? (
                <>
                  <OutlineSkeleton />
                  <p className="ogen-callout">
                    Agent 正在按素材要点起草：<b>读要点 → 代拟目录 → 生成课时与术语 → 自检</b>
                    。骨架即最终版式，完成时内容原位长出、不跳版。
                  </p>
                </>
              ) : agent.lastRunFailed ? (
                <div className="ogen-fail">
                  <Alert variant="destructive">
                    <AlertDescription>大纲生成失败：{agent.lastRunFailed}</AlertDescription>
                  </Alert>
                  <Button disabled={busy} onClick={() => void retryAfterRunFailure()}>
                    <RefreshCw className="size-3.5" aria-hidden="true" />
                    重新起草
                  </Button>
                  <span className="meta">失败原因也会留在 Agent 对话流里（确认大纲后可见）</span>
                </div>
              ) : agent.busy ? (
                <div className="ogen-busy" aria-live="polite">
                  <span className="ogen-pill">
                    <i />
                    Agent 正在处理
                  </span>
                  <span className="meta">正在按课程主题与素材准备起草…</span>
                </div>
              ) : (
                <div className="ogen-empty">
                  <p className="note">还没有大纲——选定课程素材后，Agent 会按素材要点起草一版。</p>
                  <Button disabled={busy} onClick={() => setPickerOpen(true)}>
                    选择素材，开始制作
                  </Button>
                  <span className="meta">可从素材库多选（含其他课的素材），确认后自动起草</span>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="ogen-bottom">
          <Button className="ogen-cta" size="lg" disabled={!canConfirm || acking} onClick={() => void confirmOutline()}>
            <Sparkles className="size-4" aria-hidden="true" />
            {acking ? '正在进入 Agent 对话…' : '确认大纲，开始制作'}
          </Button>
        </div>
      </div>
    </>
  )

}