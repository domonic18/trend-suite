'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { PlanResponse, TweakPlanRequest } from '@trend-suite/contracts'
import { ApiError } from '@/features/lib/http'
import { useAsyncResource } from '@/features/lib/useAsyncResource'
import { usePendingAction } from '@/features/lib/usePendingAction'
import { usePolling } from '@/features/lib/usePolling'
import { POLL_MS } from '@/lib/polling'
import { ackPlan, draftPlan, getPlan, tweakPlan } from '../api'
import { takeDraftNotice } from './draftNotice'

/**
 * 大纲生成页的数据与动作（页面只负责编排）：
 * 读起草 job 的四态（生成中 / 任务失败 / 草案 / 空态）+ 轮询 + 三种主动作
 * （微调、重新起草、确认大纲）。
 */
export type OutlineDraft = {
  data: PlanResponse | null
  loading: boolean
  /** 最近一次失败的原因（取数失败或动作失败）。 */
  error: string | null
  /** 建课后带过来的提示（课程已建好但起草没起来）。 */
  notice: string | null
  /** 是否有动作在途。 */
  busy: boolean
  /** 确认大纲在途（成功后由上层切到制作工作区）。 */
  acking: boolean
  pickerOpen: boolean
  setPickerOpen: (open: boolean) => void
  /** 亲眼看着起草跑完才给完成反馈；重新生成时自动清掉。 */
  draftDone: boolean
  tweak: (op: TweakPlanRequest) => void
  /** 直触起草：响应即最新快照（骨架立刻起），错误浮出来不吞。 */
  triggerDraft: (input: { assetIds?: string[]; origin: '选择素材' | '重新生成大纲' }) => void
  confirmOutline: () => void
}

export function useOutlineDraft(courseId: string, onAcked: () => void): OutlineDraft {
  const resource = useAsyncResource(() => getPlan(courseId), [courseId], { errorMessage: '大纲加载失败' })
  const action = usePendingAction()
  const [notice, setNotice] = useState<string | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [acking, setAking] = useState(false)

  // 建课后触发起草失败的原因：课程已建好，提示带到这一页，别让教师再建一门课。
  useEffect(() => {
    setNotice(takeDraftNotice())
  }, [])

  const data = resource.data
  const job = data?.job ?? null
  const running = job?.status === 'queued' || job?.status === 'running'
  usePolling(resource.reload, running ? POLL_MS.active : POLL_MS.idle)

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

  // 微调不防连点：每次调用一个独立 key，连续拖拽 / 改名 + 删除都要落到服务端。
  const tweakSeq = useRef(0)
  const tweak = useCallback(
    (op: TweakPlanRequest) => {
      void action.run(
        `tweak:${++tweakSeq.current}`,
        async () => {
          await tweakPlan(courseId, op)
          resource.reload()
        },
        { errorMessage: '操作失败，请稍后再试' },
      )
    },
    [action, courseId, resource],
  )

  const triggerDraft = useCallback(
    (input: { assetIds?: string[]; origin: '选择素材' | '重新生成大纲' }) => {
      void action.run('draft', async () => resource.setData(await draftPlan(courseId, input)), {
        errorMessage: '起草发起失败，请稍后再试',
      })
    },
    [action, courseId, resource],
  )

  /**
   * 确认大纲 = 批准方案并进入制作（服务端一步到位，不经模型、不发消息）；
   * 课程页随即切到制作工作区。门禁不过时停在本页显示原因。
   */
  const confirmOutline = useCallback(async () => {
    if (acking) return
    setAking(true)
    action.clearError()
    try {
      await ackPlan(courseId)
      onAcked()
    } catch (err) {
      action.setError(err instanceof ApiError ? err.message : '确认失败，请稍后再试')
      setAking(false)
    }
  }, [acking, action, courseId, onAcked])

  return {
    data,
    loading: resource.loading,
    error: action.error ?? resource.error,
    notice,
    busy: action.pending,
    acking,
    pickerOpen,
    setPickerOpen,
    draftDone,
    tweak,
    triggerDraft,
    confirmOutline: () => void confirmOutline(),
  }
}
