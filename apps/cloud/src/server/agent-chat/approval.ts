import 'server-only'
import { AGENT_BOUND_ACTION, type AgentBoundAction, AGENT_EVENT_KIND } from '@trend-suite/contracts'
import { coursePlanAcked, insertEvent, type AgentThreadRow } from '@/server/agent-runtime/repo'
import { latestAsk } from './repo'
import * as plansRepo from '@/server/content/plans/repo'

type BoundOption = {
  label: string
  description?: string | null
  recommended?: boolean
  action?: AgentBoundAction
  planId?: string
}

/**
 * 方案就绪且门禁无未决项时，服务端补发「是否批准」确认卡（source='server'，选项绑定确定性动作）。
 * 只对已确认大纲的课程发：未确认时教师在大纲页（没有对话界面），点「确认大纲」
 * 即直接批准——此时发卡没人看得到，批准后还会留一张点了只会报错的旧卡。
 */
export async function maybePostApprovalQuestion(thread: AgentThreadRow): Promise<void> {
  if (thread.phase !== 'plan') return
  if (!(await coursePlanAcked(thread.course_id))) return
  const draft = await plansRepo.findDraftPlan(thread.course_id)
  if (!draft) return
  const skeleton = (draft.skeleton as { nodes?: { matchStatus?: string }[] } | null)?.nodes ?? []
  const violations = (draft.violations as { resolved?: boolean }[] | null) ?? []
  const blocked =
    skeleton.some((node) => node.matchStatus === 'low_match') ||
    violations.some((violation) => !violation.resolved)
  if (blocked) return
  // 防重发：最新一张卡已是本草案的批准卡就不再发（教师选「继续微调」后同一
  // 草案不会再催；新草案版本 planId 变了自然会再发）。
  const latest = await latestAsk(thread.id)
  const firstOption = (latest?.payload as { options?: BoundOption[] } | undefined)?.options?.[0]
  if (firstOption?.action === AGENT_BOUND_ACTION.approvePlan && firstOption.planId === draft.id) return
  await insertEvent(
    thread.id,
    AGENT_EVENT_KIND.ask,
    {
      question: `方案 v${draft.version} 已通过门禁（骨架匹配与违规裁决无未决项），是否批准并解锁制作？`,
      options: [
        {
          label: '批准并解锁制作',
          description: '锁定为基准版，逐节生产解锁',
          recommended: true,
          action: AGENT_BOUND_ACTION.approvePlan,
          planId: draft.id,
        },
        { label: '继续微调', description: '在右栏直接调整，或继续对话说明想改哪里' },
        { label: '打回修订', description: '带意见重新起草（按默认意见提交）', action: AGENT_BOUND_ACTION.revisePlan, planId: draft.id },
      ],
      source: 'server',
      sectionId: null,
      sectionTitle: null,
    },
  )
}
