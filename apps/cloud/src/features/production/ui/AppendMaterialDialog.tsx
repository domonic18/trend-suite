'use client'

import { useEffect, useState } from 'react'
import {
  MATERIAL_APPEND_DISPOSITION_LABEL,
  type ApplyMaterialAppendResponse,
  type MaterialAppendDecisionState,
  type MaterialAppendDisposition,
  type MediaAssetView,
} from '@trend-suite/contracts'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, Notice } from '@/components/kit/feedback'
import { FormDialog } from '@/components/kit/form-dialog'
import { StatusBadge, type StatusTone } from '@/components/kit/status-badge'
import { useAsyncResource } from '@/features/lib/useAsyncResource'
import { usePendingAction } from '@/features/lib/usePendingAction'
import { formatMinuteSecond } from '@/features/lib/format'
import { listAssets } from '@/features/pipeline/api'
import { ASSET_WALL_GRID_CLASS, AssetCard } from '@/features/pipeline/ui/AssetWall'
import { Video } from 'lucide-react'
import { applyMaterialAppend, getMaterialAppendPreview } from '../api'

/**
 * 追加素材弹窗（教师端需求 T9 / arch/05 §10）：制作做到一半补素材——
 * 选素材 → 只读展示影响面（哪些节会被重评）→ 三选一确认（A 只补这节 /
 * B 重做课程骨架 / C 只入库暂不生产）→ 结果与重复提示。
 * 制作进行中时 A / B 置灰并说明；素材未理解只能选 C。
 */

type Step = 'pick' | 'decide' | 'done'

const DISPOSITIONS: MaterialAppendDisposition[] = [
  'patch_section',
  'rebuild_skeleton',
  'store_only',
]

const DISPOSITION_HINT: Record<MaterialAppendDisposition, string> = {
  patch_section: '把素材补进指定的一节，只重做这一节；已落库产物会被覆盖更新，回灌预算保留。',
  rebuild_skeleton: '课程回到方案阶段重新起草，纳入新素材重新规划；批准方案后受影响节整节重做。',
  store_only: '素材入库并纳入本课可选素材，不触发任何重做。',
}

const DECISION_STATE_LABEL: Record<MaterialAppendDecisionState, string> = {
  pending: '待生效',
  applied: '已生效',
  failed: '未生效',
}

const DECISION_STATE_TONE: Record<MaterialAppendDecisionState, StatusTone> = {
  pending: 'neutral',
  applied: 'success',
  failed: 'warn',
}

const STEP_DESCRIPTION: Record<Step, string> = {
  pick: '从素材库选一份素材，先看影响面再决定怎么处置。',
  decide: '影响面只读：确认处置方式后才会执行。',
  done: '处置已提交，结果如下。',
}

/** 说明小字（提示 / 局部失败）。 */
const NOTE_CLASS = 'text-[11.5px] leading-[1.7] text-faint'

const durationBadge = formatMinuteSecond

function decisionWhen(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function resultText(result: ApplyMaterialAppendResponse): string {
  if (result.duplicate) return '该决策此前已执行过，本次未重复重置。'
  const name = result.decision.assetName
  switch (result.decision.disposition) {
    case 'patch_section':
      return `已把素材「${name}」补进目标节：本节将整节重做，已落库产物会被覆盖更新，回灌预算保留。`
    case 'rebuild_skeleton':
      return `已发起重做课程骨架：新素材「${name}」已纳入课程规划，起草完成后课程会回到方案阶段，请重新批准方案。`
    case 'store_only':
      return `素材「${name}」已入库并纳入本课可选素材，暂不生产。`
  }
}

export function AppendMaterialDialog({
  open,
  courseId,
  defaultSectionId = null,
  onClose,
  onAppended,
  onCourseChanged,
}: {
  open: boolean
  courseId: string
  /** 默认目标节（当前查看的节）：它落在影响面里就默认选它，否则取第一个受影响的节。 */
  defaultSectionId?: string | null
  onClose: () => void
  /** 执行成功后让制作看板重取（A 的节被重置 / C 的素材入列）。 */
  onAppended: () => void
  /** 重做骨架成功后让课程列表重取（课程回到方案阶段）。 */
  onCourseChanged?: (() => void) | undefined
}) {
  const [step, setStep] = useState<Step>('pick')
  const [picked, setPicked] = useState<MediaAssetView | null>(null)
  const [disposition, setDisposition] = useState<MaterialAppendDisposition>('store_only')
  const [targetSectionId, setTargetSectionId] = useState('')
  const [result, setResult] = useState<ApplyMaterialAppendResponse | null>(null)

  // 素材库每次打开重拉（deps = open）；关闭时不发请求。
  const assets = useAsyncResource(listAssets, [open], {
    enabled: open,
    errorMessage: '素材列表加载失败',
  })
  // 选中素材后只读拉影响面；换素材 / 退回上一步即重取。
  const preview = useAsyncResource(() => getMaterialAppendPreview(courseId, picked!.id), [courseId, picked?.id], {
    enabled: picked !== null,
    errorMessage: '影响面加载失败',
  })
  const submit = usePendingAction()
  const submitting = submit.pending
  const previewData = preview.data

  // 影响面到手后定默认处置：制作空闲且素材有要点 → 默认「只补这节」，否则「只入库」。
  useEffect(() => {
    if (!previewData) return
    const firstAffected = previewData.sections.find((section) => section.affected)?.sectionId
    const defaultOk =
      defaultSectionId !== null &&
      previewData.sections.some((section) => section.sectionId === defaultSectionId)
    setTargetSectionId(
      firstAffected ?? (defaultOk ? defaultSectionId : previewData.sections[0]?.sectionId ?? ''),
    )
    setDisposition(previewData.productionIdle && previewData.unitCount > 0 ? 'patch_section' : 'store_only')
  }, [previewData, defaultSectionId])

  function choose(asset: MediaAssetView) {
    setPicked(asset)
    setStep('decide')
    submit.clearError()
  }

  function backToPick() {
    setPicked(null)
    setStep('pick')
    submit.clearError()
  }

  const hasPoints = (previewData?.unitCount ?? 0) > 0
  const idle = previewData?.productionIdle ?? false
  const drafting = previewData?.drafting ?? false

  function disabledReasonOf(option: MaterialAppendDisposition): string | null {
    if (option === 'store_only') return null
    if (!hasPoints) return '素材还没有理解要点，只能选「只入库暂不生产」'
    if (!idle) return '本课制作任务正在进行中，等本轮结束再操作'
    if (option === 'rebuild_skeleton' && drafting) return '方案起草正在进行中，完成后会自动呈现'
    return null
  }
  const pickedDisabled = disabledReasonOf(disposition) !== null
  const canSubmit =
    previewData !== null &&
    !submitting &&
    !pickedDisabled &&
    (disposition !== 'patch_section' || targetSectionId.length > 0)

  function submitAppend() {
    if (!picked || !canSubmit) return
    void submit.run(
      'append',
      async () => {
        const response = await applyMaterialAppend(courseId, {
          assetId: picked.id,
          disposition,
          ...(disposition === 'patch_section' ? { sectionId: targetSectionId } : {}),
        })
        setResult(response)
        setStep('done')
        onAppended()
      },
      { errorMessage: '追加素材失败，请稍后再试' },
    )
  }

  /** 重做骨架的结果先展示决策记录，关闭弹窗时才让课程列表重取（页面切回方案阶段）。 */
  function finish() {
    if (result?.decision.disposition === 'rebuild_skeleton') onCourseChanged?.()
    onClose()
  }

  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => !next && !submitting && finish()}
      title={
        step === 'pick'
          ? '选择要追加的素材'
          : step === 'decide'
            ? `追加素材「${picked?.fileName ?? '素材'}」`
            : '追加素材已处理'
      }
      description={STEP_DESCRIPTION[step]}
      size="lg"
      onSubmit={(event) => {
        event.preventDefault()
        submitAppend()
      }}
      footer={
        step === 'pick' ? (
          <Button type="button" variant="outline" onClick={finish}>
            取消
          </Button>
        ) : step === 'decide' ? (
          <>
            <Button type="button" variant="outline" onClick={backToPick} disabled={submitting}>
              上一步
            </Button>
            <Button type="submit" disabled={!canSubmit}>
              {submitting ? '执行中…' : `确认执行：${MATERIAL_APPEND_DISPOSITION_LABEL[disposition]}`}
            </Button>
          </>
        ) : (
          <Button type="button" onClick={finish}>
            完成
          </Button>
        )
      }
    >
      {step === 'pick' ? (
        <>
          {assets.error ? (
            <Notice tone="error" className="mb-3.5">
              {assets.error}
            </Notice>
          ) : null}
          {assets.loading ? (
            <div className={ASSET_WALL_GRID_CLASS} aria-busy="true">
              {[0, 1, 2, 3].map((index) => (
                <Skeleton key={index} className="h-[168px] rounded-[var(--r-ctrl)]" />
              ))}
            </div>
          ) : (assets.data ?? []).length === 0 ? (
            <EmptyState compact icon={Video} title="素材库还没有视频" />
          ) : (
            <div className={ASSET_WALL_GRID_CLASS}>
              {(assets.data ?? []).map((asset) => (
                <AssetCard
                  key={asset.id}
                  asset={asset}
                  poster={asset.posterUrl ?? null}
                  onClick={() => choose(asset)}
                />
              ))}
            </div>
          )}
        </>
      ) : null}

      {step === 'decide' ? (
        <>
          {preview.error ? (
            <Notice tone="error" className="mb-3.5">
              {preview.error}
            </Notice>
          ) : null}
          {preview.loading ? (
            <div className="grid gap-3" aria-busy="true">
              <Skeleton className="h-4 w-3/5" />
              <Skeleton className="h-10 w-full rounded-lg" />
              <Skeleton className="h-10 w-full rounded-lg" />
              <Skeleton className="h-16 w-full rounded-lg" />
            </div>
          ) : previewData ? (
            <div className="grid gap-3.5">
              <p className="text-[12.5px] text-mut">
                {previewData.asset.fileName}
                {previewData.asset.durationS !== null ? ` · ${durationBadge(previewData.asset.durationS)}` : ''}
                {` · 证据单元 ${previewData.unitCount} 段 · 教学要点 ${previewData.pointCount} 条`}
                {previewData.asset.alreadyInCourse ? ' · 已在本课规划素材里' : ''}
              </p>

              {!hasPoints ? (
                <p className={NOTE_CLASS}>
                  该素材还没有理解要点，不能补进节或重做骨架，只能选「只入库暂不生产」。
                </p>
              ) : null}
              {!idle ? (
                <p className={NOTE_CLASS}>
                  本课制作任务正在进行中：「只补这节」与「重做课程骨架」需等本轮结束后再操作，现在只能选「只入库暂不生产」。
                </p>
              ) : null}
              {idle && drafting ? (
                <p className={NOTE_CLASS}>
                  方案起草正在进行中：「重做课程骨架」需等起草完成后操作。
                </p>
              ) : null}

              <div>
                <div className="mb-1.5 flex items-center gap-2 text-[12.5px] font-semibold text-ink">
                  <span>影响面</span>
                  <StatusBadge
                    tone={previewData.affectedCount > 0 ? 'info' : 'neutral'}
                    dot={false}
                    className="ml-auto"
                  >
                    {previewData.affectedCount > 0
                      ? `预计 ${previewData.affectedCount} 节会被重评`
                      : '没有节会被重评'}
                  </StatusBadge>
                </div>
                {previewData.sections.length === 0 ? (
                  <p className={NOTE_CLASS}>本课还没有节。</p>
                ) : (
                  <ul className="grid gap-1.5">
                    {previewData.sections.map((section) => (
                      <li
                        key={section.sectionId}
                        className="rounded-lg border border-line bg-bg px-2.5 py-2"
                      >
                        <div className="flex items-center gap-1.5">
                          <b className="min-w-0 flex-1 truncate text-[12.5px] text-ink">
                            {section.title}
                          </b>
                          <StatusBadge
                            tone={section.affected ? 'info' : 'neutral'}
                            dot={false}
                            className="ml-auto"
                          >
                            {section.affected ? '会被重评' : '不受影响'}
                          </StatusBadge>
                        </div>
                        {section.reasons.length > 0 ? (
                          <small className="mt-0.5 block text-[11.5px] text-mut">
                            {section.reasons.join('；')}
                          </small>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="grid gap-2" role="radiogroup" aria-label="处置方式">
                {DISPOSITIONS.map((option) => {
                  const disabledReason = disabledReasonOf(option)
                  const on = disposition === option
                  const disabled = disabledReason !== null || submitting
                  return (
                    <button
                      key={option}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      disabled={disabled}
                      title={disabledReason ?? undefined}
                      onClick={() => setDisposition(option)}
                      className={`flex w-full items-start gap-2.5 rounded-lg border p-2.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-55 ${
                        on ? 'border-pri bg-soft' : 'border-line bg-bg'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border ${on ? 'border-pri' : 'border-line'}`}
                      >
                        {on ? <span className="size-2 rounded-full bg-pri" /> : null}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[12.5px] font-semibold text-ink">
                          {MATERIAL_APPEND_DISPOSITION_LABEL[option]}
                        </span>
                        <small className="mt-0.5 block text-[11.5px] text-mut">
                          {DISPOSITION_HINT[option]}
                        </small>
                        {disabledReason !== null ? (
                          <small className="mt-0.5 block text-[11.5px] text-faint">
                            {disabledReason}
                          </small>
                        ) : null}
                      </span>
                    </button>
                  )
                })}
              </div>

              {disposition === 'patch_section' && previewData.sections.length > 0 ? (
                <div className="grid gap-1.5">
                  <label
                    htmlFor="append-target-section"
                    className="text-[12px] font-medium text-mut"
                  >
                    目标节
                  </label>
                  <Select
                    value={targetSectionId}
                    onValueChange={setTargetSectionId}
                    disabled={submitting}
                  >
                    <SelectTrigger
                      id="append-target-section"
                      className="w-full text-xs"
                      size="sm"
                      aria-label="选择要补的节"
                    >
                      <SelectValue placeholder="选择目标节" />
                    </SelectTrigger>
                    <SelectContent>
                      {previewData.sections.map((section) => (
                        <SelectItem key={section.sectionId} value={section.sectionId}>
                          {section.title}
                          {section.affected ? ' · 会被重评' : ''}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ) : null}

              {previewData.decisions.length > 0 ? (
                <div>
                  <div className="mb-1.5 text-[12.5px] font-semibold text-ink">历史追加决策</div>
                  <ul className="grid gap-1">
                    {previewData.decisions.map((decision) => (
                      <li
                        key={decision.id}
                        className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-mut"
                      >
                        <span className="min-w-0 truncate text-ink">{decision.assetName}</span>
                        <span>{MATERIAL_APPEND_DISPOSITION_LABEL[decision.disposition]}</span>
                        <StatusBadge tone={DECISION_STATE_TONE[decision.state]} dot={false}>
                          {DECISION_STATE_LABEL[decision.state]}
                        </StatusBadge>
                        <span>{decisionWhen(decision.createdAt)}</span>
                        {decision.note ? <span>{decision.note}</span> : null}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {submit.error ? <Notice tone="error">{submit.error}</Notice> : null}
            </div>
          ) : null}
        </>
      ) : null}

      {step === 'done' && result ? (
        <div className="grid gap-2.5 py-2">
          <p className="text-[13px] text-ink">{resultText(result)}</p>
          <p className="text-[12px] text-mut">
            决策记录：{result.decision.assetName} ·{' '}
            {MATERIAL_APPEND_DISPOSITION_LABEL[result.decision.disposition]} ·{' '}
            {DECISION_STATE_LABEL[result.decision.state]}
            {result.decision.note ? `（${result.decision.note}）` : ''}
          </p>
          {result.duplicate ? (
            <p className={NOTE_CLASS}>重复触发不会再次重置该节，也不会重复排队。</p>
          ) : null}
        </div>
      ) : null}
    </FormDialog>
  )
}
