'use client'

import { useState } from 'react'
import {
  classifyDraftFailure,
  type PlanJobView,
  type PlanReviewView,
  type PlanView,
  type TweakPlanRequest,
} from '@trend-suite/contracts'
import { WORKSPACE_TABS, EmptyPanel, type WorkspaceTabKey } from '@/features/courseware/ui/workspaceTabs'
import { Notice } from '@/components/kit/feedback'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { OutlineSkeleton } from './OutlineSkeleton'
import { OutlineTree } from './OutlineTree'
import { ReviewCard, ViolationsCard } from './PlanFacts'

/**
 * 方案页右栏课件工作区（arch/08 §6）：页签统一为**课件元素类别**（大纲 /
 * 课件 / 配图 / 视频 / K线图 / 练习题 / 互动，与制作台同构）——教师从方案
 * 阶段看到的就是最终课件的元素维度；方案阶段只有大纲（骨架树），其余元素
 * 批准制作后逐节生成。微调即时生效、不进对话；不放横幅与动作按钮——
 * 批准只有一个入口：中栏对话里的确认卡（arch/08 §5 红线）。
 */

/** 失败横幅的重试意图：这个阶段有大纲已确认、调整走对话——按钮即说话。 */
const RETRY_ASK = '上一次方案起草失败了，请按课程目标与已选素材重新起草一版方案。'

export function PlanWorkspace({
  plan,
  job,
  review,
  busy,
  error,
  notice,
  onTweak,
  onAskAgent,
}: {
  plan: PlanView | null
  job: PlanJobView | null
  review: PlanReviewView | null
  busy: boolean
  error: string | null
  notice: string | null
  onTweak: (op: TweakPlanRequest) => void
  /** 把意图说给 Agent（按钮即说话）：失败横幅的行动按钮走这条，不直接干活。 */
  onAskAgent: (message: string) => void
}) {
  const [tab, setTab] = useState<WorkspaceTabKey>('outline')

  const running = job?.status === 'queued' || job?.status === 'running'
  // 失败与「有没有方案」无关：重起草失败时旧草案还在，右栏也得让教师看见失败。
  const jobFailed = job?.status === 'failed'
  const failure = jobFailed ? classifyDraftFailure(job) : null

  const counts: Record<WorkspaceTabKey, string | null> = {
    outline: plan ? String(plan.skeleton.nodes.length) : null,
    artifact: null,
    figures: null,
    video: null,
    kline: null,
    quiz: null,
    interactive: null,
  }

  return (
    <Tabs
      value={tab}
      onValueChange={(value) => setTab(value as WorkspaceTabKey)}
      className="ws"
      aria-label="课件工作区"
    >
      <div className="ws-head">
        <div className="ws-title">课件工作区</div>
        <TabsList className="overflow-x-auto">
          {WORKSPACE_TABS.map((item) => (
            <TabsTrigger key={item.key} value={item.key}>
              <item.icon className="size-3.5" aria-hidden="true" />
              {item.label}
              {counts[item.key] ? <span className="n">{counts[item.key]}</span> : null}
            </TabsTrigger>
          ))}
        </TabsList>
      </div>

      <div className="ws-body">
        <TabsContent value="outline" className="mt-0">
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
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  disabled={busy}
                  className="px-0"
                  onClick={() => onAskAgent(RETRY_ASK)}
                >
                  让 Agent 重新起草
                </Button>
              ) : null}
            </Notice>
          ) : null}

          <div className="grid gap-3.5">
            {review && review.status === 'manual' ? <ReviewCard issues={review.issues} /> : null}

            {plan ? (
              <>
                <ViolationsCard violations={plan.violations} />
                <OutlineTree
                  nodes={plan.skeleton.nodes}
                  coverage={plan.coverage}
                  busy={busy}
                  onRename={(nodeId, title) => onTweak({ op: 'rename_chapter', nodeId, title })}
                  onRemove={(nodeId) => onTweak({ op: 'remove_chapter', nodeId })}
                  onAdd={(parentId, title) => onTweak({ op: 'add_chapter', parentId, title })}
                  onMove={(nodeId, newParentId, position) =>
                    onTweak({ op: 'move_node', nodeId, newParentId, position })
                  }
                />
              </>
            ) : running ? (
              <OutlineSkeleton />
            ) : (
              <p className="text-xs text-mut">还没有方案。</p>
            )}
          </div>
        </TabsContent>

        {WORKSPACE_TABS.filter((item) => item.key !== 'outline').map((item) => (
          <TabsContent value={item.key} key={item.key} className="mt-0">
            <EmptyPanel tabKey={item.key} />
          </TabsContent>
        ))}
      </div>
    </Tabs>
  )
}
