'use client'

import { useCallback, useEffect, useState } from 'react'
import type { MediaAssetView, PlanResponse, TweakPlanRequest } from '@trend-suite/contracts'
import { ApiError } from '@/features/lib/http'
import { usePolling } from '@/features/lib/usePolling'
import { POLL_MS } from '@/lib/polling'
import { getPlan, tweakPlan } from '../api'
import { AgentChat } from '@/features/agent-chat/AgentChat'
import { useAgentStream } from '@/features/agent-chat/useAgentStream'
import { WorkbenchSplit } from '@/features/shell/WorkbenchSplit'
import { CourseWorkspaceSkeleton } from './OutlineSkeleton'
import { useCourses } from './CoursesProvider'
import dynamic from 'next/dynamic'
import { takeDraftNotice } from './draftNotice'
import { OutlineEditor } from './OutlineEditor'

/**
 * 方案页（arch/08 §6 布局翻转，教师端需求 T8）：**大纲编辑为主 + Agent 对话
 * 在侧栏**——建课点「生成大纲」后先看到大纲编辑台（生成中骨架卡 + 步骤进度，
 * 生成完落卡片编辑：改名 / 删除 / 加节点 / 拖拽挪位），不再是先进对话界面。
 * 对话侧栏承住三件事：自由文本（打回重起草、解释依据）、AskQuestion 确认卡
 * （规划方式与批准确认——批准只能从这里点，arch/08 §5 红线）、快捷指令。
 * 微调即时生效、不进对话（留痕走服务端的 plan_tweaked 事件）。
 */
/** 素材选择弹窗懒加载：hls.js 预览只在首次打开弹窗时下载。 */
const AssetPickerDialog = dynamic(
  () => import('./AssetPickerDialog').then((m) => m.AssetPickerDialog),
  { ssr: false },
)

export function PlanPanel({
  courseId,
  userName = '教师',
}: {
  courseId: string
  userName?: string
}) {
  const [data, setData] = useState<PlanResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)
  const stream = useAgentStream(courseId, 'plan')
  const { refresh: refreshCourses } = useCourses()

  // 建课后触发起草失败的原因：课程已建好，提示带到这一页，别让教师再建一门课。
  useEffect(() => {
    setNotice(takeDraftNotice())
  }, [])

  const refresh = useCallback(async () => {
    try {
      setData(await getPlan(courseId))
      setError(null)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : '方案加载失败')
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

  // 对话事件驱动编辑台重取（refreshKey = 最新消息 seq）：起草完成等事实落流即刷新。
  const lastSeq = stream.lastSeq
  useEffect(() => {
    if (lastSeq > 0) void refresh()
  }, [lastSeq, refresh])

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

  // 批准只走对话确认卡：方案转 approved 后侧栏课程列表跟着换制作形态。
  const approved = plan?.status === 'approved'
  useEffect(() => {
    if (approved) void refreshCourses()
  }, [approved, refreshCourses])

  function tweak(op: TweakPlanRequest) {
    void act(() => tweakPlan(courseId, op))
  }

  const materialsCount = data?.materials.filter((material) => material.selected).length ?? null

  if (loading) {
    return <CourseWorkspaceSkeleton />
  }

  // 快捷指令一点即发（主流 AskQuestion 口径）：未起草课一键进入起草对话。
  const chips = running
    ? []
    : plan
      ? ['重新梳理大纲', '合并相近章节', '调整分节粒度', '解释这一版']
      : ['开始起草方案']

  function confirmAssets(assets: MediaAssetView[]) {
    const list = assets.map((asset) => `${asset.fileName}（id：${asset.id}）`).join('、')
    void stream.send(`已从素材库选择 ${assets.length} 份素材开始制作：${list}。请用这些素材起草课程方案。`)
  }

  return (
    <>
      <AssetPickerDialog
        open={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onConfirm={confirmAssets}
      />
      <WorkbenchSplit
        storageKey="wb.ws.w.plan"
        main={
          <OutlineEditor
            plan={plan}
            job={job}
            review={data?.review ?? null}
            goal={data?.input?.goal ?? null}
            materialsCount={materialsCount}
            busy={busy}
            error={error}
            notice={notice}
            onTweak={tweak}
            onAskAgent={(message) => void stream.send(message)}
            onRegenerate={(feedback) =>
              void stream.send(
                feedback.trim().length > 0
                  ? `重新生成大纲：${feedback.trim()}`
                  : '重新生成大纲（按课程目标与已选素材重新起草）',
              )
            }
            onPickAssets={() => setPickerOpen(true)}
          />
        }
        rail={
          <AgentChat
            stream={stream}
            userName={userName}
            emptyHint="大纲在左侧编辑台改；打回重起草、解释依据、批准确认都在这条对话流里。"
            quickChips={chips}
          />
        }
      />
    </>
  )
}