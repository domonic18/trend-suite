'use client'

import { useState } from 'react'
import type {
  PlanJobView,
  PlanReviewView,
  PlanView,
  TweakPlanRequest,
} from '@trend-suite/contracts'
import { RefreshCw } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { classifyDraftFailure } from './draftFailure'
import { draftStepLabel } from './draftStep'
import { OutlineSkeleton } from './OutlineSkeleton'
import { OutlineTree } from './OutlineTree'

/**
 * 大纲编辑台（方案期主界面，arch/08 §6 布局翻转）：建课点「生成大纲」后
 * 教师先看到的是这里，不是 Agent 对话——生成中是**骨架卡 + 步骤进度**，
 * 生成完落到大纲卡片编辑（改名 / 悬停删除 / 加节点 / 拖拽挪位），
 * 重新生成带意见走对话（打回重起草是 Agent 动作，留痕在侧栏对话流里）。
 * Agent 对话在侧栏：解释依据、批准确认卡、打回重起草都在那条流里。
 */
export function OutlineEditor({
  plan,
  job,
  review,
  goal,
  materialsCount,
  busy,
  error,
  notice,
  onTweak,
  onAskAgent,
  onRegenerate,
  onPickAssets,
}: {
  plan: PlanView | null
  job: PlanJobView | null
  review: PlanReviewView | null
  /** 课程目标（建课时定的，编辑台头部回显）。 */
  goal: string | null
  /** 参与规划的素材数（建课勾选的素材库视角）。 */
  materialsCount: number | null
  busy: boolean
  error: string | null
  notice: string | null
  onTweak: (op: TweakPlanRequest) => void
  /** 失败横幅的行动按钮走这条：按钮即说话，意图交给 Agent。 */
  onAskAgent: (message: string) => void
  /** 重新生成：意见（可空）带进对话流——打回重起草（revise_plan）。 */
  onRegenerate: (feedback: string) => void
  /** 空态的素材选择入口（弹窗多选素材库视频）。 */
  onPickAssets: () => void
}) {
  const [regenerating, setRegenerating] = useState(false)
  const [feedback, setFeedback] = useState('')

  const running = job?.status === 'queued' || job?.status === 'running'
  // 失败与「有没有方案」无关：重起草失败时旧草案还在，编辑台也得让教师看见失败。
  const jobFailed = job?.status === 'failed'
  const failure = jobFailed ? classifyDraftFailure(job) : null
  const failureAction = failure?.action ?? null

  function submitRegenerate() {
    onRegenerate(feedback)
    setRegenerating(false)
    setFeedback('')
  }

  return (
    <div className="ped" aria-label="大纲编辑台">
      <div className="ped-head">
        <b>大纲编辑台</b>
        <span className="grow" />
        {materialsCount != null && materialsCount > 0 ? (
          <span className="meta">{materialsCount} 份素材</span>
        ) : null}
        {goal ? <span className="meta ped-goal" title={goal}>目标：{goal}</span> : null}
        {plan && !running ? (
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => {
              setRegenerating(true)
              setFeedback('')
            }}
          >
            <RefreshCw className="size-3.5" aria-hidden="true" />
            重新生成
          </Button>
        ) : null}
      </div>

      {regenerating ? (
        <div className="ped-regen">
          <input
            value={feedback}
            maxLength={2000}
            placeholder="要调整什么？（可留空——直接按目标与素材重新起草）"
            aria-label="重新生成的调整意见"
            onChange={(e) => setFeedback(e.target.value)}
          />
          <Button size="sm" disabled={busy} onClick={submitRegenerate}>
            重新起草
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setRegenerating(false)}>
            取消
          </Button>
        </div>
      ) : null}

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
                onClick={() => onAskAgent(failureAction.message)}
              >
                {failureAction.label}
              </Button>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}

      {running ? (
        <div className="ped-gen">
          <div className="gen-head">
            <span className="gen-pulse" aria-hidden="true" />
            <b>正在生成大纲</b>
            <span className="meta">{draftStepLabel(job?.step ?? null)}</span>
            <span className="grow" />
            <span className="meta">{job?.progress ?? 0}%</span>
          </div>
          <Progress value={job?.progress ?? 0} aria-label="大纲生成进度" />
          <OutlineSkeleton />
        </div>
      ) : plan ? (
        <>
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
                      {violation.resolved ? <Badge className="tag ok">已自动处理</Badge> : null}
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
            onRename={(nodeId, title) => onTweak({ op: 'rename_chapter', nodeId, title })}
            onRemove={(nodeId) => onTweak({ op: 'remove_chapter', nodeId })}
            onAdd={(parentId, title) => onTweak({ op: 'add_chapter', parentId, title })}
            onMove={(nodeId, newParentId, position) =>
              onTweak({ op: 'move_node', nodeId, newParentId, position })
            }
            onSetGranularity={(lessonId, subLessonCount) =>
              onTweak({ op: 'set_granularity', lessonId, subLessonCount })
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
                      {concept.aliases.length > 0 ? `别名：${concept.aliases.join('、')} · ` : ''}
                      {concept.definition ?? ''}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="note">术语别名在右侧对话里吩咐 Agent 增补（术语校验基准随之更新）。</p>
            </div>
          </details>
        </>
      ) : (
        <div className="ped-empty">
          <p className="note">还没有大纲——选定课程素材后，Agent 会按素材要点起草一版。</p>
          <Button disabled={busy} onClick={onPickAssets}>
            选择素材，开始制作
          </Button>
          <span className="meta">可从素材库多选（含其他课的素材），确认后自动起草</span>
        </div>
      )}
    </div>
  )
}