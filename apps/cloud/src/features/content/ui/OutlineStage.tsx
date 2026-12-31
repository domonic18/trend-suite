'use client'

import { classifyDraftFailure, countOutlineLevels, type MediaAssetView } from '@trend-suite/contracts'
import { ArrowLeft, ListTree, RefreshCw, Sparkles, Video } from 'lucide-react'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { routes } from '@/lib/routes'
import { cn } from '@/lib/utils'
import { Notice } from '@/components/kit/feedback'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { draftStepLabel } from './draftStep'
import { useCourses } from './CoursesProvider'
import { OutlineSkeleton } from './OutlineSkeleton'
import { OutlineTree } from './OutlineTree'
import { ConceptCard, ReviewCard, ViolationsCard } from './PlanFacts'
import { useOutlineDraft } from './useOutlineDraft'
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

/** 页面环境渐变：color-mix 引 --p-* token（深色主题自动适配）。 */
const PAGE_CLASS =
  'flex min-h-full flex-col ' +
  'bg-[radial-gradient(1100px_560px_at_6%_-6%,color-mix(in_srgb,var(--p-pri)_9%,transparent)_0%,transparent_55%),' +
  'radial-gradient(900px_520px_at_97%_6%,color-mix(in_srgb,var(--p-acc)_7%,transparent)_0%,transparent_50%),' +
  'radial-gradient(1000px_640px_at_50%_112%,color-mix(in_srgb,var(--p-pri)_5%,transparent)_0%,transparent_55%)]'
const CARD_CLASS =
  'rounded-2xl border border-line bg-bg ' +
  'shadow-[0_1px_2px_color-mix(in_srgb,var(--p-ink)_5%,transparent),0_12px_32px_-14px_color-mix(in_srgb,var(--p-ink)_14%,transparent)]'
const ICON_TONE = {
  pri: 'bg-pri-soft text-pri',
  teal: 'bg-success-soft text-success',
  slate: 'bg-soft text-mut',
} as const

/** 顶栏：返回课程列表 + 课程名 + 建课步骤（当前在第 1 步）。 */
function StageTopBar({ courseTitle }: { courseTitle: string }) {
  return (
    <div className="flex items-center gap-3 px-[22px] pt-3 pb-1 text-[13px]">
      <Link
        href={routes.workbench.index}
        className="inline-flex size-[30px] items-center justify-center rounded-[9px] border border-line bg-bg text-mut hover:border-mut hover:text-ink"
        aria-label="返回我的课程"
      >
        <ArrowLeft className="size-4" />
      </Link>
      <b className="min-w-0 truncate text-sm">{courseTitle}</b>
      <div
        className="ml-auto flex shrink-0 items-center gap-[5px] rounded-full border border-line bg-bg/72 p-1"
        aria-label="建课步骤"
      >
        <span className="rounded-full bg-pri px-[11px] py-[3px] text-[11.5px] font-semibold whitespace-nowrap text-white">
          1 生成大纲
        </span>
        <i className="text-[11px] not-italic text-faint">›</i>
        <span className="rounded-full px-[11px] py-[3px] text-[11.5px] whitespace-nowrap text-faint">2 Agent 制作</span>
      </div>
    </div>
  )
}

/** 主题卡 / 素材卡的外壳：图标 + 标题 + 右侧说明，下面是内容。 */
function StageCard({
  icon: Icon,
  tone,
  title,
  meta,
  children,
}: {
  icon: typeof ListTree
  tone: keyof typeof ICON_TONE
  title: string
  meta?: ReactNode
  children: ReactNode
}) {
  return (
    <div className={CARD_CLASS}>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 px-5 pt-[15px]">
        <span className={cn('inline-flex size-7 flex-none items-center justify-center rounded-[9px]', ICON_TONE[tone])}>
          <Icon className="size-3.5" aria-hidden="true" />
        </span>
        <b className="whitespace-nowrap text-[15px]">{title}</b>
        {meta ? <span className="ml-auto flex flex-wrap items-center gap-2 text-xs text-faint">{meta}</span> : null}
      </div>
      <div className="px-5 pt-[13px] pb-[18px]">{children}</div>
    </div>
  )
}

function PlanBanners({
  error,
  notice,
  failure,
  busy,
  onRetry,
}: {
  error: string | null
  notice: string | null
  failure: { text: string; retryable: boolean } | null
  busy: boolean
  onRetry: () => void
}) {
  return (
    <>
      {error ? (
        <Notice tone="error" className="mb-3.5">
          {error}
        </Notice>
      ) : null}
      {notice ? (
        <Notice tone="warn" className="mb-3.5">
          {notice}
        </Notice>
      ) : null}
      {failure ? (
        <Notice tone="error" className="mb-3.5">
          <p>{failure.text}</p>
          {failure.retryable ? (
            <Button type="button" variant="link" size="sm" disabled={busy} className="px-0" onClick={onRetry}>
              <RefreshCw className="size-3.5" aria-hidden="true" />
              重新起草
            </Button>
          ) : null}
        </Notice>
      ) : null}
    </>
  )
}

export function OutlineStage({
  courseId,
  courseTitle = '',
}: {
  courseId: string
  courseTitle?: string
}) {
  const { refresh: refreshCourses } = useCourses()
  const draft = useOutlineDraft(courseId, () => refreshCourses())
  const { data, loading, error, notice, busy, acking, pickerOpen, setPickerOpen, draftDone } = draft

  const job = data?.job ?? null
  const plan = data?.plan ?? null
  const review = data?.review ?? null
  const running = job?.status === 'queued' || job?.status === 'running'
  const jobFailed = job?.status === 'failed'
  const failure = jobFailed ? classifyDraftFailure(job) : null
  const outlineCounts = plan ? countOutlineLevels(plan.skeleton.nodes) : null

  const selectedMaterials = (data?.materials ?? []).filter((material) => material.selected)
  const goal = data?.input?.goal ?? null

  const regenerate = () => draft.triggerDraft({ origin: '重新生成大纲' })
  const confirmAssets = (assets: MediaAssetView[]) =>
    draft.triggerDraft({ assetIds: assets.map((asset) => asset.id), origin: '选择素材' })
  const canConfirm = plan != null && !running && !jobFailed

  if (loading) {
    return (
      <div className={PAGE_CLASS} aria-busy="true">
        <StageTopBar courseTitle={courseTitle} />
        <div className="mx-auto mt-2.5 flex w-full max-w-[880px] flex-1 flex-col gap-4 px-5 pb-10">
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
        onConfirm={(assets) => confirmAssets(assets)}
      />
      <div className={PAGE_CLASS} aria-label="大纲生成页">
        <StageTopBar courseTitle={courseTitle} />

        <div className="mx-auto mt-2.5 flex w-full max-w-[880px] flex-1 flex-col gap-4 px-5 pb-10">
          {/* 课程主题：只读回显 + 重新生成（直接再入队一次起草）。 */}
          <StageCard
            icon={ListTree}
            tone="pri"
            title="课程主题"
            meta={running ? '生成中可重新生成' : null}
          >
            <div className="flex items-center gap-3 rounded-xl border-[1.5px] border-[color-mix(in_srgb,var(--p-pri)_26%,var(--p-line))] bg-[color-mix(in_srgb,var(--p-pri-soft)_36%,var(--p-bg))] px-[15px] py-3">
              <span className="min-w-0 flex-1 text-[15px] leading-[1.55] font-semibold">
                {goal ?? '还没有课程主题——建课时填写'}
              </span>
              {running ? (
                <span
                  className="inline-flex size-[34px] flex-none items-center justify-center rounded-[10px] bg-pri-soft text-pri"
                  aria-hidden="true"
                >
                  <RefreshCw className="size-4 animate-[spin_1.1s_linear_infinite]" />
                </span>
              ) : (
                <Button variant="outline" size="sm" disabled={busy || !plan} onClick={regenerate}>
                  <RefreshCw className="size-3.5" aria-hidden="true" />
                  重新生成
                </Button>
              )}
            </div>
            <p className="mt-2.5 flex items-center gap-[7px] text-xs text-faint">
              <i className="size-[5px] flex-none rounded-full bg-faint" />
              课程名取主题首行 · 主题同时是 Agent 的起草目标
            </p>
          </StageCard>

          {/* 参与素材：chips + 换素材（弹窗多选，选完直接触发起草）。 */}
          <StageCard
            icon={Video}
            tone="teal"
            title="参与素材"
            meta={
              selectedMaterials.length > 0
                ? `${selectedMaterials.length} 份 · ${selectedMaterials.reduce((sum, item) => sum + item.pointCount, 0)} 条教学要点`
                : null
            }
          >
            <div className="flex flex-wrap gap-[9px]">
              {selectedMaterials.map((material) => (
                <span
                  className="inline-flex items-center gap-2 rounded-[10px] border border-line bg-soft px-3 py-[7px] text-[12.5px] font-medium"
                  key={material.id}
                >
                  <i className="inline-flex h-[18px] min-w-[26px] items-center justify-center rounded-[5px] bg-pri-soft px-1 font-mono text-[9.5px] font-bold not-italic text-pri">
                    MP4
                  </i>
                  {material.fileName}
                  <em className="text-[11.5px] font-normal not-italic text-faint">
                    {material.durationS != null ? `${Math.round(material.durationS / 60)} 分钟 · ` : ''}
                    {material.pointCount} 要点
                  </em>
                </span>
              ))}
              <button
                type="button"
                className="inline-flex cursor-pointer items-center gap-2 rounded-[10px] border border-dashed border-line bg-transparent px-3 py-[7px] text-[12.5px] font-medium text-faint hover:border-pri hover:text-pri disabled:cursor-not-allowed disabled:opacity-50"
                disabled={busy}
                onClick={() => setPickerOpen(true)}
              >
                ＋ 换素材
              </button>
            </div>
          </StageCard>

          {/* 课程大纲：生成中骨架 / 任务失败横幅 / 草案卡片编辑 / 空态。 */}
          <div className={CARD_CLASS}>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 px-5 pt-[15px]">
              <span
                className={cn(
                  'inline-flex size-7 flex-none items-center justify-center rounded-[9px]',
                  ICON_TONE.slate,
                )}
              >
                <ListTree className="size-3.5" aria-hidden="true" />
              </span>
              <b className="whitespace-nowrap text-[15px]">课程大纲</b>
              <span className="ml-auto flex flex-wrap items-center gap-2 text-xs text-faint">
                {running ? (
                  <span className="inline-flex items-center gap-[7px] rounded-full border border-[color-mix(in_srgb,var(--p-pri)_26%,var(--p-line))] bg-pri-soft px-[11px] py-[3px] text-[11.5px] font-semibold text-pri">
                    <i className="size-1.5 flex-none animate-pulse rounded-full bg-pri" />
                    正在生成 · {draftStepLabel(job?.step ?? null) ?? '排队中'}
                  </span>
                ) : plan ? (
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-[color-mix(in_srgb,var(--p-pri)_30%,var(--p-line))] bg-pri-soft px-2.5 py-[3px] text-[11.5px] whitespace-nowrap text-pri">
                    ⠿ 拖拽排序 · 跨章移动
                  </span>
                ) : null}
                {plan && !running && plan.coverage ? (
                  <span>
                    覆盖 {plan.coverage.coveredPoints}/{plan.coverage.totalPoints} 要点
                  </span>
                ) : null}
              </span>
            </div>

            {running ? (
              <div className="flex items-center gap-3 px-5 pt-3">
                <Progress className="flex-1" value={job?.progress ?? 0} aria-label="大纲生成进度" />
                <span className="text-xs font-bold text-pri tabular-nums">{job?.progress ?? 0}%</span>
              </div>
            ) : null}

            <div className="px-5 pt-[13px] pb-[18px]">
              <PlanBanners error={error} notice={notice} failure={failure} busy={busy} onRetry={regenerate} />

              <div className="grid gap-3.5">
              {review && review.status === 'manual' ? <ReviewCard issues={review.issues} /> : null}

              {draftDone && outlineCounts ? (
                <div
                  className="flex items-center gap-[7px] rounded-lg bg-success-soft px-3 py-2 text-[13px] font-medium text-success"
                  role="status"
                >
                  已生成 {outlineCounts.chapters} 章 {outlineCounts.sections} 节，可继续调整
                </div>
              ) : null}

              {plan ? (
                <>
                  <ViolationsCard violations={plan.violations} />
                  <OutlineTree
                    nodes={plan.skeleton.nodes}
                    coverage={plan.coverage}
                    busy={busy}
                    onRename={(nodeId, title) => draft.tweak({ op: 'rename_chapter', nodeId, title })}
                    onRemove={(nodeId) => draft.tweak({ op: 'remove_chapter', nodeId })}
                    onAdd={(parentId, title) => draft.tweak({ op: 'add_chapter', parentId, title })}
                    onMove={(nodeId, newParentId, position) =>
                      draft.tweak({ op: 'move_node', nodeId, newParentId, position })
                    }
                  />
                  <ConceptCard concepts={plan.conceptMap.concepts} />
                </>
              ) : running ? (
                <>
                  <OutlineSkeleton />
                  <p className="rounded-xl border border-dashed border-[color-mix(in_srgb,var(--p-pri)_30%,var(--p-line))] bg-[linear-gradient(180deg,color-mix(in_srgb,var(--p-pri-soft)_55%,var(--p-bg)),var(--p-pri-soft))] px-[15px] py-[11px] text-[12.5px] leading-[1.75] text-ink">
                    Agent 正在按素材要点起草：<b className="text-pri">读要点 → 代拟目录 → 生成分节与术语 → 自检</b>
                    。骨架即最终版式，完成时内容原位长出、不跳版。
                  </p>
                </>
              ) : jobFailed ? null : (
                <div className="flex flex-col items-center gap-3 rounded-xl border-[1.5px] border-dashed border-line px-4 py-[46px]">
                  <p className="text-xs text-mut">还没有大纲——选定课程素材后自动起草一版。</p>
                  <Button disabled={busy} onClick={() => setPickerOpen(true)}>
                    选择素材，开始制作
                  </Button>
                  <span className="text-[11.5px] text-faint">可从素材库多选（含其他课的素材），确认后自动起草</span>
                </div>
              )}
              </div>
            </div>
          </div>
        </div>

        <div className="sticky bottom-0 z-10 flex h-[var(--shell-footer-h)] flex-none items-center justify-center gap-4 border-t border-line bg-bg/80 px-6 backdrop-blur-[10px]">
          <Button
            className="gap-2 bg-[linear-gradient(180deg,color-mix(in_srgb,var(--p-pri)_82%,white),var(--p-pri))] text-white shadow-[0_10px_26px_-10px_color-mix(in_srgb,var(--p-pri)_60%,transparent),inset_0_1px_0_rgba(255,255,255,0.25)] hover:bg-[linear-gradient(180deg,var(--p-pri),var(--p-pri-deep))] hover:text-white"
            size="lg"
            disabled={!canConfirm || acking}
            onClick={draft.confirmOutline}
          >
            <Sparkles className="size-4" aria-hidden="true" />
            {acking ? '正在进入 Agent 对话…' : '确认大纲，开始制作'}
          </Button>
        </div>
      </div>
    </>
  )
}
