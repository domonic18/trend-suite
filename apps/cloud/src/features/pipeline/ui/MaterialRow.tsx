'use client'

import type {
  MediaAssetView,
  MediaFrameView,
  MediaStage,
  MediaUnderstandingItem,
  TranscriptResponse,
} from '@trend-suite/contracts'
import { ChevronDown, Play, Trash2 } from 'lucide-react'
import { useCallback, useState } from 'react'
import { cn } from '@/lib/utils'
import { Notice } from '@/components/kit/feedback'
import { ConfirmDialog } from '@/components/kit/form-dialog'
import { StatusBadge } from '@/components/kit/status-badge'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { ApiError } from '@/features/lib/http'
import {
  cancelMaterial,
  deleteMaterial,
  deleteStage,
  getFrames,
  getTranscript,
  getUnderstanding,
  rerunStage,
  retryAsset,
} from '../api'
import { FrameGrid } from './FrameGrid'
import { formatDuration, formatSize, formatUploadedAt } from './format'
import { ProcessingSteps } from './ProcessingSteps'
import { READINESS_TEXT, READINESS_TONE, formatTimestamp, readinessOf } from './processing'
import {
  STAGE_LABELS,
  STAGE_ORDER,
  type StageTone,
  stageStatusText,
  stageTone,
  stageViewOf,
} from './stages'
import { TranscriptView } from './TranscriptView'

/**
 * 素材行（教师端需求 T4b）：一行一视频——首屏缩略图 + 文件名 + 加工进度 +
 * 状态，点行头展开：三段分析各一行（状态 + 查看 / 重新生成 / 删除结果），
 * 段产物在环节行下方展开查看。
 *
 * 三段各有 查看 / 重新生成 / 删除结果：
 * - 重新生成默认只补缺口（按块去重，不重复计费）；
 * - 删除结果只删该段产物，素材字节与另外两段不受影响；
 * - 理解结果被方案引用时服务端拒绝删除（409），错误原文透传给教师。
 */

type Detail = {
  transcript: TranscriptResponse | null
  frames: MediaFrameView[]
  understanding: MediaUnderstandingItem[]
}

const EMPTY_DETAIL: Detail = { transcript: null, frames: [], understanding: [] }

const STAGE_DOT: Record<StageTone, string> = {
  idle: 'bg-faint',
  run: 'bg-pri ring-[3px] ring-pri-soft',
  done: 'bg-success',
  warn: 'bg-warn',
  err: 'bg-destructive',
}

type Confirming = { title: string; description: string; destructive: boolean; run: () => void }

export function MaterialRow(props: {
  asset: MediaAssetView
  onChanged: (asset: MediaAssetView) => void
  onRemoved: (assetId: string) => void
  onError: (message: string) => void
}) {
  const { asset, onChanged, onRemoved, onError } = props
  const [expanded, setExpanded] = useState(false)
  const [openStage, setOpenStage] = useState<MediaStage | null>(null)
  const [detail, setDetail] = useState<Detail>(EMPTY_DETAIL)
  const [loadingDetail, setLoadingDetail] = useState(false)
  const [busy, setBusy] = useState<MediaStage | null>(null)
  /** 待确认动作（删除结果 / 停止加工 / 删除素材）。 */
  const [confirming, setConfirming] = useState<Confirming | null>(null)

  const readiness = readinessOf(asset)

  const loadDetail = useCallback(
    async (stage: MediaStage) => {
      setLoadingDetail(true)
      try {
        if (stage === 'transcript') {
          const transcript = await getTranscript(asset.id).catch(() => null)
          setDetail((prev) => ({ ...prev, transcript }))
        } else if (stage === 'frames') {
          const frames = await getFrames(asset.id).catch(() => ({ items: [] }))
          setDetail((prev) => ({ ...prev, frames: frames.items }))
        } else {
          const understanding = await getUnderstanding(asset.id).catch(() => [])
          setDetail((prev) => ({ ...prev, understanding }))
        }
      } finally {
        setLoadingDetail(false)
      }
    },
    [asset.id],
  )

  const toggle = useCallback(() => setExpanded((prev) => !prev), [])

  const open = useCallback(
    (stage: MediaStage) => {
      const next = openStage === stage ? null : stage
      setOpenStage(next)
      if (next) void loadDetail(next)
    },
    [openStage, loadDetail],
  )

  const runStage = useCallback(
    async (stage: MediaStage, mode: 'rerun' | 'clear') => {
      setBusy(stage)
      try {
        if (mode === 'rerun') {
          onChanged(await rerunStage(asset.id, stage, false))
        } else {
          onChanged(await deleteStage(asset.id, stage))
        }
      } catch (err) {
        onError(err instanceof ApiError ? err.message : '操作失败，请稍后再试')
      } finally {
        setBusy(null)
      }
    },
    [asset.id, onChanged, onError],
  )

  const stop = useCallback(async () => {
    try {
      onChanged(await cancelMaterial(asset.id))
    } catch (err) {
      onError(err instanceof ApiError ? err.message : '停止失败，请稍后再试')
    }
  }, [asset.id, onChanged, onError])

  const retry = useCallback(async () => {
    try {
      onChanged((await retryAsset(asset.id)).asset)
    } catch (err) {
      onError(err instanceof ApiError ? err.message : '重新加工失败，请稍后再试')
    }
  }, [asset.id, onChanged, onError])

  const remove = useCallback(async () => {
    try {
      await deleteMaterial(asset.id)
      onRemoved(asset.id)
    } catch (err) {
      onError(err instanceof ApiError ? err.message : '删除失败，请稍后再试')
    }
  }, [asset.id, onRemoved, onError])

  const meta = [
    formatDuration(asset.durationS),
    asset.byteSize !== null ? formatSize(asset.byteSize) : null,
    formatUploadedAt(asset.createdAt),
  ]
    .filter((part) => part !== null)
    .join(' · ')

  return (
    <article className="overflow-hidden rounded-xl border border-line bg-bg shadow-sm">
      <button
        type="button"
        aria-expanded={expanded}
        onClick={toggle}
        className="grid w-full cursor-pointer grid-cols-[72px_minmax(0,1fr)_18px] items-center gap-x-2.5 gap-y-2 py-2.5 pr-3.5 pl-2.5 text-left transition-colors hover:bg-soft md:grid-cols-[96px_minmax(0,1fr)_170px_auto_18px] md:gap-3"
      >
        <span
          className="grid aspect-video w-[72px] place-items-center overflow-hidden rounded-lg border border-line bg-soft md:w-24"
          aria-hidden="true"
        >
          {/*
            首帧地址是短时签名地址，浏览器直接取图（同 FrameGrid）；
            还没抽帧的素材用淡底播放图标占位。
          */}
          {asset.posterUrl ? (
            <img src={asset.posterUrl} alt="" loading="lazy" className="block size-full object-cover" />
          ) : (
            <Play className="size-5 text-faint" />
          )}
        </span>
        <span className="flex min-w-0 flex-col gap-[3px]">
          <b className="truncate text-[13.5px] font-semibold text-ink">{asset.fileName}</b>
          <span className="text-[11.5px] text-faint">{meta}</span>
        </span>
        <span className="col-span-3 flex items-center gap-2 md:col-span-1">
          <Progress value={asset.processProgress} className="h-1.5 flex-1" />
          <span className="min-w-9 text-right font-mono text-[11.5px] font-semibold text-mut tabular-nums">
            {asset.processProgress}%
          </span>
        </span>
        <span className="col-span-3 justify-self-start md:col-span-1">
          <StatusBadge tone={READINESS_TONE[readiness]}>{READINESS_TEXT[readiness]}</StatusBadge>
        </span>
        <ChevronDown
          className={cn(
            'size-[18px] text-faint transition-transform duration-150 max-md:col-start-3 max-md:row-start-1',
            expanded && 'rotate-180',
          )}
          aria-hidden="true"
        />
      </button>

      {expanded ? (
        <div className="grid gap-2.5 border-t border-line bg-soft px-3.5 py-3">
          {readiness === 'failed' && asset.errorMessage ? (
            <Notice tone="error" className="mb-0">
              <span>{asset.errorMessage}</span>
              <Button variant="link" size="sm" onClick={() => void retry()}>
                重试（不重算已完成部分）
              </Button>
            </Notice>
          ) : null}

          <ProcessingSteps asset={asset} />

          <div className="overflow-hidden rounded-[9px] border border-line bg-bg">
            {STAGE_ORDER.map((stage, index) => {
              const view = stageViewOf(asset, stage)
              const tone = stageTone(view.status)
              const isOpen = openStage === stage
              return (
                <div
                  key={stage}
                  className={cn(
                    'flex flex-wrap items-center gap-2.5 px-3 py-[9px] text-[12.5px] md:flex-nowrap',
                    index > 0 && 'border-t border-line',
                  )}
                >
                  <i className={cn('size-[7px] shrink-0 rounded-full', STAGE_DOT[tone])} />
                  <b className="shrink-0 font-semibold text-ink">{STAGE_LABELS[stage]}</b>
                  {view.errorMessage ? (
                    <span className="min-w-0 flex-1 truncate text-[11.5px] text-destructive" title={view.errorMessage}>
                      {view.errorMessage}
                    </span>
                  ) : (
                    <span className="min-w-0 truncate text-mut">{stageStatusText(stage, view)}</span>
                  )}
                  <span className="ml-auto flex shrink-0 gap-1.5">
                    <Button variant="outline" size="sm" onClick={() => open(stage)} title="查看这一段的产物">
                      {isOpen ? '收起' : '查看'}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy !== null}
                      title="只补缺口，不重复计费（要清空重来，先「删除结果」再「重新生成」）"
                      onClick={() => void runStage(stage, 'rerun')}
                    >
                      {busy === stage ? '处理中…' : '重新生成'}
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy !== null}
                      onClick={() =>
                        setConfirming({
                          title: `删除「${STAGE_LABELS[stage]}」的结果？`,
                          description: '只删这一段的产物，素材文件与另外两段不受影响。',
                          destructive: true,
                          run: () => void runStage(stage, 'clear'),
                        })
                      }
                    >
                      删除结果
                    </Button>
                  </span>
                </div>
              )
            })}
          </div>

          {openStage ? (
            <div className="rounded-[9px] border border-dashed border-line bg-bg px-4 py-3">
              {openStage === 'transcript' ? (
                <div>
                  <h4 className="mb-2 flex items-center gap-2 text-[11.5px] font-bold text-mut">
                    ASR 逐字稿
                    <StatusBadge tone="neutral" dot={false}>
                      {detail.transcript ? detail.transcript.segments.length : asset.segmentCount} 段
                    </StatusBadge>
                  </h4>
                  {loadingDetail ? (
                    <p className="py-4 text-center text-[12.5px] text-mut">逐字稿加载中…</p>
                  ) : detail.transcript ? (
                    <TranscriptView transcript={detail.transcript} />
                  ) : (
                    <p className="py-4 text-center text-[12.5px] text-mut">还没有逐字稿结果。</p>
                  )}
                </div>
              ) : null}
              {openStage === 'frames' ? (
                <div>
                  <h4 className="mb-2 flex items-center gap-2 text-[11.5px] font-bold text-mut">
                    关键帧
                    <StatusBadge tone="neutral" dot={false}>
                      {asset.frameCount} 张
                    </StatusBadge>
                  </h4>
                  {loadingDetail ? (
                    <p className="py-4 text-center text-[12.5px] text-mut">关键帧加载中…</p>
                  ) : (
                    <FrameGrid frames={detail.frames} />
                  )}
                </div>
              ) : null}
              {openStage === 'understanding' ? (
                <div>
                  <h4 className="mb-2 flex items-center gap-2 text-[11.5px] font-bold text-mut">
                    视频理解
                    <StatusBadge tone="neutral" dot={false}>
                      {detail.understanding.length} 条
                    </StatusBadge>
                  </h4>
                  {loadingDetail ? (
                    <p className="py-4 text-center text-[12.5px] text-mut">理解结果加载中…</p>
                  ) : detail.understanding.length === 0 ? (
                    <p className="py-4 text-center text-[12.5px] text-mut">
                      还没有理解结果。理解是起草大纲的输入，先重跑这一段。
                    </p>
                  ) : (
                    <div className="grid gap-2">
                      {detail.understanding.map((unit) => (
                        <div className="flex items-start gap-2.5 text-[12.5px] leading-[1.7]" key={unit.id}>
                          <span className="shrink-0 pt-0.5 font-mono text-[11px] font-medium text-faint tabular-nums">
                            {formatTimestamp(unit.startMs)}
                          </span>
                          <div>
                            <div className="text-ink">{unit.text}</div>
                            {unit.teachingPoints.length > 0 ? (
                              <ul className="mt-[3px] list-disc pl-4 text-xs text-mut">
                                {unit.teachingPoints.map((point) => (
                                  <li key={point}>{point}</li>
                                ))}
                              </ul>
                            ) : null}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            {readiness === 'queued' || readiness === 'running' ? (
              <Button
                variant="outline"
                onClick={() =>
                  setConfirming({
                    title: '停止加工？',
                    description: '排队任务直接取消，运行中的在阶段边界安全中止，已产出的段落与关键帧会保留。',
                    destructive: false,
                    run: () => void stop(),
                  })
                }
              >
                停止加工
              </Button>
            ) : null}
            {readiness === 'stopped' ? (
              <Button variant="outline" onClick={() => void retry()}>
                重新加工
              </Button>
            ) : null}
            <span className="flex-1" />
            <Button
              variant="ghost"
              size="icon-xs"
              className="text-destructive hover:text-destructive"
              title="删除素材"
              aria-label="删除素材"
              onClick={() =>
                setConfirming({
                  title: `删除素材「${asset.fileName}」？`,
                  description: '段落、关键帧、理解结果与文件字节将一并清理，不可恢复。',
                  destructive: true,
                  run: () => void remove(),
                })
              }
            >
              <Trash2 />
            </Button>
          </div>
        </div>
      ) : null}

      <ConfirmDialog
        open={confirming !== null}
        onOpenChange={(open) => {
          if (!open) setConfirming(null)
        }}
        title={confirming?.title ?? ''}
        description={confirming?.description ?? ''}
        confirmLabel="确认"
        destructive={confirming?.destructive ?? false}
        onConfirm={() => {
          confirming?.run()
          setConfirming(null)
        }}
      />
    </article>
  )
}
