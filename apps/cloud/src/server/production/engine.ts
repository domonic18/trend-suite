import 'server-only'
import {
  AGENT_BOUND_ACTION,
  AGENT_EVENT_KIND,
  AGENT_NOTE_KIND,
  friendlyModelError,
  humanizeSectionFailure,
  type AgentNoteKind,
  type AgentRunOutcome,
} from '@trend-suite/contracts'
import { newId } from '@/server/lib/ids'
import { LlmError } from '@/server/content/agents/llm'
import { insertEvent, recordSystemEvent } from '@/server/agent-chat/repo'
import { MAX_SECTION_ATTEMPTS } from './limits'
import { runSectionAgent } from './agent'
import {
  findSection,
  requeueSectionRun,
  startSectionRun,
  stopSectionRun,
  suspendSectionRun,
  type SectionRow,
} from './repo'
import { SectionPlanTracker } from './section-plan'
import { SectionRunContext } from './tools'
import type { SectionLiveHub } from './live-hub'

/**
 * 节执行（arch/05 §6 + arch/08 §4.2）：一节一次 agent 运行跑完全部产物，在对话流
 * 里是一个显式轮次——run_started{production, sectionId} 开、run_ended 收口，
 * 引擎托管的制作清单（plan 事件）先于任何工具事件。失败分级（arch/05 §7 节级化）：
 * 工具三连拒的 FATAL 与预算触线 → 挂起；其余（模型超时/网络/评审未放行）→ 回
 * pending 由同 job 立即重试（attempts 上限 MAX_SECTION_ATTEMPTS，重试续跑同一
 * checkpointer 对话）；停止请求以工具边界生效——模型收到 CANCELED 结束后，这里
 * 再核一次取消即返回 stopped。
 */

export type SectionOutcome = 'completed' | 'suspended' | 'stopped' | 'retryable'

/** 过程可见的承载（arch/08 §4.2）：课程线程与 live hub 由 runner 解析，逐节透传。 */
export type SectionStream = {
  threadId: string | null
  hub: SectionLiveHub
}

export async function executeSection(
  section: SectionRow,
  jobId: string,
  stream?: SectionStream,
): Promise<SectionOutcome> {
  const courseId = section.course_id
  const sectionId = section.section_id
  await startSectionRun(courseId, sectionId)
  const threadId = stream?.threadId ?? null
  const runId = threadId ? newId('agentRun') : null
  if (threadId && runId) {
    await insertEvent(
      threadId,
      AGENT_EVENT_KIND.runStarted,
      { runKind: 'production', sectionId, sectionTitle: section.title },
      { runId },
    ).catch(() => undefined)
  }
  // 制作清单（引擎托管，不经模型）：plan 事件必须先于任何工具事件。
  const plan = threadId && runId ? new SectionPlanTracker(threadId, runId, section.title) : null
  await plan?.seed(section)
  const ctx = new SectionRunContext({ section, jobId, ...(plan ? { plan } : {}) })
  let failure: string | null = null
  /** 教师事件口径（模型侧精确原因进 last_error，事件用人话）。 */
  let failureHuman: string | null = null
  /** 终态失败（三连拒 FATAL / 预算触线）：自动重试只会重演，直接挂起。 */
  let fatal = false
  try {
    const result = await runSectionAgent({
      section,
      jobId,
      ctx,
      ...(stream ? { threadId: stream.threadId, hub: stream.hub } : {}),
      ...(runId ? { runId } : {}),
      ...(section.run_last_error ? { lastError: section.run_last_error } : {}),
    })
    if (result.fatal) {
      failure = result.fatal
      failureHuman = humanizeSectionFailure(result.fatal)
      fatal = true
    }
  } catch (err) {
    if (err instanceof LlmError && err.code === 'budget_exhausted') fatal = true
    failure =
      err instanceof LlmError
        ? `${err.code}: ${err.message}`
        : err instanceof Error
          ? err.message
          : String(err)
    failureHuman = friendlyModelError(failure)
  }
  // 停止请求优先于一切失败分级：模型已被工具边界拉停，本节按已停处理。
  if (await ctx.cancelled()) {
    await stopSectionRun(courseId, sectionId)
    await closeRun(threadId, runId, 'stopped', null)
    return 'stopped'
  }
  if (failure !== null && fatal) {
    await suspendSectionRun(courseId, sectionId, failure)
    await closeRun(threadId, runId, 'suspended', failureHuman ?? failure)
    await recordSectionEvent(
      section,
      AGENT_NOTE_KIND.sectionSuspended,
      `挂起待人工：${failureHuman ?? failure}。已完成的部分已保留`,
      true,
    )
    return 'suspended'
  }
  if (failure === null) {
    // 评审放行以 sections.status 为准：submit_review pass 且产物齐备才翻 complete。
    const final = await findSection(courseId, sectionId)
    if (final?.status === 'complete') {
      await closeRun(threadId, runId, 'completed', null)
      await maybePostSectionReview(threadId, runId, section)
      return 'completed'
    }
    failure = 'agent 运行结束但评审未放行——请检查产物齐备后重新调用 submit_review'
    failureHuman = failure
  }
  // 可重试失败（模型超时/网络/评审未放行）：回 pending 同 job 立即重跑，
  // checkpointer 续跑同一段对话；超上限挂起。
  const current = await findSection(courseId, sectionId)
  if ((current?.run_attempts ?? 0) < MAX_SECTION_ATTEMPTS) {
    await requeueSectionRun(courseId, sectionId, failure)
    await closeRun(threadId, runId, 'failed', failureHuman ?? failure)
    await recordSectionEvent(
      section,
      AGENT_NOTE_KIND.sectionFailed,
      `第 ${current?.run_attempts ?? 0} 次尝试未通过，自动重试中：${failureHuman ?? failure}`,
      false,
    )
    return 'retryable'
  }
  await suspendSectionRun(courseId, sectionId, failure)
  await closeRun(threadId, runId, 'suspended', failureHuman ?? failure)
  await recordSectionEvent(
    section,
    AGENT_NOTE_KIND.sectionSuspended,
    `连续 ${MAX_SECTION_ATTEMPTS} 次尝试未通过：${failureHuman ?? failure}。已完成的部分已保留`,
    true,
  )
  return 'suspended'
}

/** 轮次收口（无线程则缺席——过程可见不参与业务判定）。 */
async function closeRun(
  threadId: string | null,
  runId: string | null,
  outcome: AgentRunOutcome,
  summary: string | null,
): Promise<void> {
  if (!threadId || !runId) return
  await insertEvent(threadId, AGENT_EVENT_KIND.runEnded, { outcome, summary }, { runId }).catch(
    () => undefined,
  )
}

/**
 * 可审阅时服务端补发审阅确认卡（arch/08 §4.2）：选项绑定确定性动作——审阅通过 /
 * 重做本节由答案处理器直接执行，不经模型（红线）。
 */
async function maybePostSectionReview(
  threadId: string | null,
  runId: string | null,
  section: SectionRow,
): Promise<void> {
  if (!threadId || !runId) return
  await insertEvent(
    threadId,
    AGENT_EVENT_KIND.ask,
    {
      question: `「${section.title}」的全部产物已完成并通过自检，审阅通过吗？`,
      options: [
        {
          label: '审阅通过',
          description: '确认本节产物，这一节就此完成',
          recommended: true,
          action: AGENT_BOUND_ACTION.approveSection,
          sectionId: section.section_id,
        },
        {
          label: '重做本节',
          description: '整节重跑，已落库的产物会被覆盖更新',
          action: AGENT_BOUND_ACTION.redoSection,
          sectionId: section.section_id,
        },
        { label: '稍后再看', description: '先到右栏预览产物，稍后再定' },
      ],
      source: 'server',
      sectionId: section.section_id,
      sectionTitle: section.title,
    },
    { runId },
  ).catch(() => undefined)
}

/** 节级事实行（挂起/失败）入对话流：带 sectionId/sectionTitle，前端挂每节重试入口。 */
async function recordSectionEvent(
  section: SectionRow,
  noteKind: AgentNoteKind,
  text: string,
  retryable: boolean,
): Promise<void> {
  await recordSystemEvent(section.course_id, 'production', noteKind, text, 'err', {
    sectionId: section.section_id,
    sectionTitle: section.title,
    retryable,
  })
}
