'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import {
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
import { ackPlan, draftPlan, getPlan, tweakPlan } from '../api'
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
 * 大纲生成页（教师端需求 T8「大纲优先交互」，Sasan 式向导）：建课后课程页是
 * **单列大纲页**，不是 Agent 对话界面——课程主题卡 + 参与素材卡 + 大纲卡，
 * 底部「确认大纲，开始制作」= 批准方案并进入制作（服务端确定性执行），课程页
 * 随即切到 Agent 制作工作区；门禁不过时停在本页显示原因。
 *
 * 生成阶段没有模型轮次（arch/08 §4.3）：挑素材 / 重新生成**直接入队起草任务**
 * （留痕进方案线程、不叫醒模型），本页只读起草 job 的四态——生成中（骨架 +
 * 步骤进度）/ 任务失败（归因横幅 + 重新起草）/ 草案（卡片编辑 + 完成反馈行）/
 * 空态（选素材入口）。不读线程快照：模型在教师看不见的单列页自拟确认卡、
 * 轮次永久挂起的生产实案，根治就是这个阶段不再有轮次。
 */
/** 素材选择弹窗懒加载：hls.js 预览只在首次打开弹窗时下载。 */
const AssetPickerDialog = dynamic(
  () => import('./AssetPickerDialog').then((m) => m.AssetPickerDialog),
  { ssr: false },
)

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
  const [acking, setAking] = useState(false)

  // 建课后触发起草失败的原因：课程已建好，提示带到这一页，别让教师再建一门课。
  useEffect(() => {
    setNotice(takeDraftNotice())
  }, [])

  const refresh = useCallback(async () => {
    try {
      setData(await getPlan(courseId))
      setError(null)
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
  usePolling(refresh, running ? POLL_MS.active : POLL_MS.idle)

  // 起草完成反馈行：亲眼看着生成跑完才给（刷新回来不显示）；重新生成/换
  // 素材会再进 running，反馈自动清掉。起草快时 job 的 running 态可能整个
  // 落在两次轮询之间——直触响应会立刻带回 queued 快照，在途窗口不会错过。
  const wasRunningRef = useRef(false)
  const [draftDone, setDraftDone] = useState(false)
  useEffect(() => {
    if (running) {
      wasRunningRef.current = true
      setDraftDone(false)
    } else if (wasRunningRef.current) {
      wasRunningRef.current = false
      if (data?.plan) setDraftDone(true)
    }
  }, [running, data?.plan])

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

  const selectedMaterials = (data?.materials ?? []).filter((material) => material.selected)
  const goal = data?.input?.goal ?? null

  function tweak(op: TweakPlanRequest) {
    void act(() => tweakPlan(courseId, op))
  }

  /** 直触起草的统一收口：响应即最新快照（骨架立刻起），错误浮出来不吞。 */
  async function triggerDraft(input: { assetIds?: string[]; origin: '选择素材' | '重新生成大纲' }) {
    setBusy(true)
    setError(null)
    try {
      setData(await draftPlan(courseId, input))
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '起草发起失败，请稍后再试')
    } finally {
      setBusy(false)
    }
  }

  const confirmAssets = (assets: MediaAssetView[]) =>
    triggerDraft({ assetIds: assets.map((asset) => asset.id), origin: '选择素材' })

  const regenerate = () => triggerDraft({ origin: '重新生成大纲' })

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
        onConfirm={(assets) => void confirmAssets(assets)}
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
          {/* 课程主题：只读回显 + 重新生成（直接再入队一次起草）。 */}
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
                    onClick={() => void regenerate()}
                  >
                    <RefreshCw className="size-3.5" aria-hidden="true" />
                    重新生成
                  </Button>
                )}
              </div>
              <p className="ogen-sub">
                <i />课程名取主题首行 · 主题同时是 Agent 的起草目标
              </p>
            </div>
          </div>

          {/* 参与素材：chips + 换素材（弹窗多选，选完直接触发起草）。 */}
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

          {/* 课程大纲：生成中骨架 / 任务失败横幅 / 草案卡片编辑 / 空态。 */}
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
                    {failure.retryable ? (
                      <Button
                        type="button"
                        variant="link"
                        size="sm"
                        disabled={busy}
                        className="px-0"
                        onClick={() => void regenerate()}
                      >
                        <RefreshCw className="size-3.5" aria-hidden="true" />
                        重新起草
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
              ) : jobFailed ? null : (
                <div className="ogen-empty">
                  <p className="note">还没有大纲——选定课程素材后自动起草一版。</p>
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
