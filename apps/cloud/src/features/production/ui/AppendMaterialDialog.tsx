'use client'

import { useEffect, useRef, useState } from 'react'
import {
  MATERIAL_APPEND_DISPOSITION_LABEL,
  type ApplyMaterialAppendResponse,
  type MaterialAppendDecisionState,
  type MaterialAppendDisposition,
  type MaterialAppendPreviewResponse,
  type MediaAssetView,
} from '@trend-suite/contracts'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ApiError } from '@/features/lib/http'
import { listAssets } from '@/features/pipeline/api'
import { planningReadyOf, understandingCountOf } from '@/features/pipeline/ui/processing'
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

function durationBadge(seconds: number): string {
  const total = Math.round(seconds)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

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
  const [assets, setAssets] = useState<MediaAssetView[]>([])
  const [assetsLoading, setAssetsLoading] = useState(false)
  const [assetsError, setAssetsError] = useState<string | null>(null)
  const [picked, setPicked] = useState<MediaAssetView | null>(null)
  const [preview, setPreview] = useState<MaterialAppendPreviewResponse | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [disposition, setDisposition] = useState<MaterialAppendDisposition>('store_only')
  const [targetSectionId, setTargetSectionId] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [result, setResult] = useState<ApplyMaterialAppendResponse | null>(null)
  const requestSeq = useRef(0)

  useEffect(() => {
    if (!open) return
    const seq = ++requestSeq.current
    setStep('pick')
    setPicked(null)
    setPreview(null)
    setPreviewError(null)
    setSubmitError(null)
    setResult(null)
    setSubmitting(false)
    setAssetsError(null)
    setAssetsLoading(true)
    void listAssets()
      .then((items) => {
        if (seq === requestSeq.current) setAssets(items)
      })
      .catch((err: unknown) => {
        if (seq === requestSeq.current) {
          setAssetsError(err instanceof ApiError ? err.message : '素材列表加载失败')
        }
      })
      .finally(() => {
        if (seq === requestSeq.current) setAssetsLoading(false)
      })
  }, [open])

  function choose(asset: MediaAssetView) {
    const seq = ++requestSeq.current
    setPicked(asset)
    setStep('decide')
    setPreview(null)
    setPreviewError(null)
    setSubmitError(null)
    setPreviewLoading(true)
    void getMaterialAppendPreview(courseId, asset.id)
      .then((value) => {
        if (seq !== requestSeq.current) return
        setPreview(value)
        const firstAffected = value.sections.find((section) => section.affected)?.sectionId
        const defaultOk =
          defaultSectionId !== null &&
          value.sections.some((section) => section.sectionId === defaultSectionId)
        setTargetSectionId(firstAffected ?? (defaultOk ? defaultSectionId : value.sections[0]?.sectionId ?? ''))
        setDisposition(value.productionIdle && value.unitCount > 0 ? 'patch_section' : 'store_only')
      })
      .catch((err: unknown) => {
        if (seq !== requestSeq.current) return
        setPreviewError(err instanceof ApiError ? err.message : '影响面加载失败')
      })
      .finally(() => {
        if (seq === requestSeq.current) setPreviewLoading(false)
      })
  }

  function backToPick() {
    requestSeq.current += 1
    setStep('pick')
    setPicked(null)
    setPreview(null)
    setPreviewError(null)
    setSubmitError(null)
  }

  const hasPoints = (preview?.unitCount ?? 0) > 0
  const idle = preview?.productionIdle ?? false
  const drafting = preview?.drafting ?? false

  function disabledReasonOf(option: MaterialAppendDisposition): string | null {
    if (option === 'store_only') return null
    if (!hasPoints) return '素材还没有理解要点，只能选「只入库暂不生产」'
    if (!idle) return '本课制作任务正在进行中，等本轮结束再操作'
    if (option === 'rebuild_skeleton' && drafting) return '方案起草正在进行中，完成后会自动呈现'
    return null
  }
  const pickedDisabled = disabledReasonOf(disposition) !== null
  const canSubmit =
    preview !== null &&
    !submitting &&
    !pickedDisabled &&
    (disposition !== 'patch_section' || targetSectionId.length > 0)

  function submit() {
    if (!picked || !canSubmit) return
    setSubmitting(true)
    setSubmitError(null)
    void applyMaterialAppend(courseId, {
      assetId: picked.id,
      disposition,
      ...(disposition === 'patch_section' ? { sectionId: targetSectionId } : {}),
    })
      .then((response) => {
        setResult(response)
        setStep('done')
        onAppended()
      })
      .catch((err: unknown) => {
        setSubmitError(err instanceof ApiError ? err.message : '追加素材失败，请稍后再试')
      })
      .finally(() => setSubmitting(false))
  }

  /** 重做骨架的结果先展示决策记录，关闭弹窗时才让课程列表重取（页面切回方案阶段）。 */
  function finish() {
    if (result?.decision.disposition === 'rebuild_skeleton') onCourseChanged?.()
    onClose()
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !submitting && finish()}>
      <DialogContent className="sm:max-w-[640px]">
        <DialogHeader>
          <DialogTitle>
            {step === 'pick'
              ? '选择要追加的素材'
              : step === 'decide'
                ? `追加素材「${picked?.fileName ?? '素材'}」`
                : '追加素材已处理'}
          </DialogTitle>
          <DialogDescription className="sr-only">
            追加素材：先只读查看影响面，再选择处置方式。
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[62vh] overflow-y-auto px-4 pt-3 pb-1">
          {step === 'pick' ? (
            <>
              {assetsError ? (
                <Alert variant="destructive" className="mb-3.5">
                  <AlertDescription>{assetsError}</AlertDescription>
                </Alert>
              ) : null}
              {assetsLoading ? (
                <div className="empty">素材加载中…</div>
              ) : assets.length === 0 ? (
                <div className="empty">素材库还没有视频。</div>
              ) : (
                <div className="asset-grid">
                  {assets.map((asset) => {
                    const points = understandingCountOf(asset)
                    const ready = planningReadyOf(asset)
                    return (
                      <button
                        key={asset.id}
                        type="button"
                        className="asset-card"
                        onClick={() => choose(asset)}
                      >
                        <span className="asset-poster">
                          {asset.posterUrl ? (
                            <img src={asset.posterUrl} alt="" draggable={false} loading="lazy" />
                          ) : (
                            <span className="asset-ph" aria-hidden="true">
                              <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                                <rect x="3" y="4.5" width="18" height="15" rx="2.5" />
                                <path d="M10.6 9.6l3.6 2.4-3.6 2.4z" fill="currentColor" stroke="none" />
                              </svg>
                            </span>
                          )}
                          {asset.durationS !== null ? (
                            <span className="asset-dur">{durationBadge(asset.durationS)}</span>
                          ) : null}
                        </span>
                        <span className="asset-name">{asset.fileName}</span>
                        <span className="asset-sub">
                          {asset.courseTitle ? `${asset.courseTitle} · ` : ''}
                          {ready ? `${points} 要点` : points > 0 ? '理解未完成' : '还没理解'}
                        </span>
                      </button>
                    )
                  })}
                </div>
              )}
            </>
          ) : null}

          {step === 'decide' ? (
            <>
              {previewError ? (
                <Alert variant="destructive" className="mb-3.5">
                  <AlertDescription>{previewError}</AlertDescription>
                </Alert>
              ) : null}
              {previewLoading ? (
                <div className="empty">正在计算影响面…</div>
              ) : preview ? (
                <div className="grid gap-3.5">
                  <p className="text-[12.5px] text-mut">
                    {preview.asset.fileName}
                    {preview.asset.durationS !== null ? ` · ${durationBadge(preview.asset.durationS)}` : ''}
                    {` · 证据单元 ${preview.unitCount} 段 · 教学要点 ${preview.pointCount} 条`}
                    {preview.asset.alreadyInCourse ? ' · 已在本课规划素材里' : ''}
                  </p>

                  {!hasPoints ? (
                    <p className="note">
                      该素材还没有理解要点，不能补进节或重做骨架，只能选「只入库暂不生产」。
                    </p>
                  ) : null}
                  {!idle ? (
                    <p className="note">
                      本课制作任务正在进行中：「只补这节」与「重做课程骨架」需等本轮结束后再操作，现在只能选「只入库暂不生产」。
                    </p>
                  ) : null}
                  {idle && drafting ? (
                    <p className="note">
                      方案起草正在进行中：「重做课程骨架」需等起草完成后操作。
                    </p>
                  ) : null}

                  <div>
                    <div className="mb-1.5 flex items-center gap-2 text-[12.5px] font-semibold text-ink">
                      <span>影响面</span>
                      <span className={`tag ${preview.affectedCount > 0 ? 'processing' : 'gray'}`}>
                        {preview.affectedCount > 0
                          ? `预计 ${preview.affectedCount} 节会被重评`
                          : '没有节会被重评'}
                      </span>
                    </div>
                    {preview.sections.length === 0 ? (
                      <p className="note">本课还没有节。</p>
                    ) : (
                      <ul className="grid gap-1.5">
                        {preview.sections.map((section) => (
                          <li
                            key={section.sectionId}
                            className="rounded-lg border border-line bg-bg px-2.5 py-2"
                          >
                            <div className="flex items-center gap-1.5">
                              <b className="min-w-0 flex-1 truncate text-[12.5px] text-ink">
                                {section.title}
                              </b>
                              <span className={`tag ${section.affected ? 'processing' : 'gray'}`}>
                                {section.affected ? '会被重评' : '不受影响'}
                              </span>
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

                  {disposition === 'patch_section' && preview.sections.length > 0 ? (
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
                          {preview.sections.map((section) => (
                            <SelectItem key={section.sectionId} value={section.sectionId}>
                              {section.title}
                              {section.affected ? ' · 会被重评' : ''}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  ) : null}

                  {preview.decisions.length > 0 ? (
                    <div>
                      <div className="mb-1.5 text-[12.5px] font-semibold text-ink">历史追加决策</div>
                      <ul className="grid gap-1">
                        {preview.decisions.map((decision) => (
                          <li
                            key={decision.id}
                            className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-mut"
                          >
                            <span className="min-w-0 truncate text-ink">{decision.assetName}</span>
                            <span>{MATERIAL_APPEND_DISPOSITION_LABEL[decision.disposition]}</span>
                            <span
                              className={`tag ${
                                decision.state === 'applied'
                                  ? 'ready'
                                  : decision.state === 'failed'
                                    ? 'draft'
                                    : 'gray'
                              }`}
                            >
                              {DECISION_STATE_LABEL[decision.state]}
                            </span>
                            <span>{decisionWhen(decision.createdAt)}</span>
                            {decision.note ? <span>{decision.note}</span> : null}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}

                  {submitError ? (
                    <Alert variant="destructive">
                      <AlertDescription>{submitError}</AlertDescription>
                    </Alert>
                  ) : null}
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
                <p className="note">重复触发不会再次重置该节，也不会重复排队。</p>
              ) : null}
            </div>
          ) : null}
        </div>

        <DialogFooter className="gap-2 border-t border-line px-4 py-3 sm:justify-end">
          {step === 'pick' ? (
            <Button variant="outline" onClick={finish}>
              取消
            </Button>
          ) : step === 'decide' ? (
            <>
              <Button variant="outline" onClick={backToPick} disabled={submitting}>
                上一步
              </Button>
              <Button onClick={submit} disabled={!canSubmit}>
                {submitting ? '执行中…' : `确认执行：${MATERIAL_APPEND_DISPOSITION_LABEL[disposition]}`}
              </Button>
            </>
          ) : (
            <Button onClick={finish}>完成</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
