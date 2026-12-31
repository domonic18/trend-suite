import 'server-only'
import {
  AGENT_EVENT_KIND,
  AGENT_NOTE_KIND,
  friendlyModelError,
  humanizeSectionFailure,
  type AgentNoteKind,
  type AgentPlanItemState,
  type AgentRunOutcome,
} from '@trend-suite/contracts'
import { newId } from '@/server/lib/ids'
import { LlmError } from '@/server/llm/errors'
import { insertEvent, recordSystemEvent } from '@/server/agent-runtime/repo'
import { findCourseById } from '@/server/content/repo'
import { MAX_SECTION_ATTEMPTS } from './limits'
import { runSectionAgent } from './agent'
import { runDeckSectionAgent } from './deck/agent'
import { markCoursePlanItem } from './plan-board'
import {
  findSection,
  qualityResultOf,
  requeueSectionRun,
  startSectionRun,
  stopSectionRun,
  suspendSectionRun,
  type SectionRow,
} from './repo'
import { REVIEW_PENDING_CODE } from './resync'
import { SectionRunContext } from './tools'
import type { SectionLiveHub } from './live-hub'

/**
 * 节执行（arch/05 §6 + arch/08 §4.2）：一节一次 agent 运行跑完全部产物，在对话流
 * 里是一个显式轮次——run_started{production, sectionId} 开、run_ended 收口；
 * 课程级总执行计划由引擎在节起止时确定性翻态（plan_item, run_id=null）。失败分级
 * （arch/05 §7 节级化）：工具三连拒的 FATAL 与预算触线 → 挂起；其余（模型超时/网络/
 * 评审未放行）→ 回 pending 由同 job 立即重试（attempts 上限 MAX_SECTION_ATTEMPTS；
 * 评审未放行续跑同一 checkpointer 对话，LLM 侧失败换新对话——分类见 resync.ts）；
 * 停止请求以工具边界生效——模型收到 CANCELED 结束后，这里再核一次取消即返回 stopped。
 * 节完成不问审阅——做完直接认领下一节（arch/08 §1）。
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
  const attempt = await startSectionRun(courseId, sectionId)
  const threadId = stream?.threadId ?? null
  const runId = threadId ? newId('agentRun') : null
  if (threadId && runId) {
    await insertEvent(
      threadId,
      AGENT_EVENT_KIND.runStarted,
      { runKind: 'production', sectionId, sectionTitle: section.title },
      { runId },
    ).catch(() => undefined)
    await markCoursePlanItem(threadId, sectionId, 'active')
  }
  const ctx = new SectionRunContext({ section, jobId })
  let failure: string | null = null
  /** 教师事件口径（模型侧精确原因进 last_error，事件用人话）。 */
  let failureHuman: string | null = null
  /** 终态失败（三连拒 FATAL / 预算触线）：自动重试只会重演，直接挂起。 */
  let fatal = false
  try {
    // 课件格式决定车道（arch/05 §6.2）：页版课走页版作者（写整叠页 + 眼睛），
    // 其余走文章版八产物车道。格式是课程级设置，一次运行内不变。
    const format = (await findCourseById(courseId))?.courseware_format ?? 'dsl'
    const result =
      format === 'deck'
        ? await runDeckSectionAgent({
            section,
            jobId,
            ctx,
            attempt,
            ...(stream ? { threadId: stream.threadId, hub: stream.hub } : {}),
            ...(runId ? { runId } : {}),
            ...(section.run_last_error ? { lastError: section.run_last_error } : {}),
          })
        : await runSectionAgent({
            section,
            jobId,
            ctx,
            attempt,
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
  // 拒绝遥测（arch/05 §7）：本节的工具调用数、拒绝分布（工具 + 遥测码）与自纠结果
  // 打一条结构化日志——验收口径（拒绝率 / 每节拒绝数 / 类型分布 / 挂起数）按它前后对比。
  console.log(
    `[production] tool-rejects ${JSON.stringify({ courseId, sectionId, attempt, ...ctx.rejectStats() })}`,
  )
  // 停止请求优先于一切失败分级：模型已被工具边界拉停，本节按已停处理。
  // cancelSeen 锁存兜住「停止后马上继续」的窗口——revokeCancel 清了请求，
  // 但这一轮确实是被停的，不能误判成评审未放行。
  if (ctx.cancelSeen || (await ctx.cancelled())) {
    await stopSectionRun(courseId, sectionId)
    await closeRun(threadId, runId, sectionId, 'stopped', null)
    return 'stopped'
  }
  if (failure !== null && fatal) {
    await suspendSectionRun(courseId, sectionId, failure)
    await closeRun(threadId, runId, sectionId, 'suspended', failureHuman ?? failure)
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
      // 收口摘要拼「人要知道的事」：质量待改留痕 + 互动实验降级原因——都不算失败，但不能静默。
      const summaryParts = [
        qualityResultOf(final)?.flagged === true
          ? '质量待改：复核未达标已放行，可在右栏「质量」芯片查看问题'
          : null,
        ctx.artifactDegraded ? `互动实验未生成：${ctx.artifactDegraded}（不算失败）` : null,
      ].filter((part): part is string => part !== null)
      if (qualityResultOf(final)?.flagged === true) {
        await recordSystemEvent(
          courseId,
          'production',
          AGENT_NOTE_KIND.sectionQualityFlagged,
          '质量待改：返工后复核仍未达标，已放行——右栏「质量」芯片可看六维分数与问题位置',
          'info',
          { sectionId, sectionTitle: section.title, retryable: false },
        )
      }
      await closeRun(threadId, runId, sectionId, 'completed', summaryParts.length > 0 ? summaryParts.join('；') : null)
      return 'completed'
    }
    // 模型口径（喂重试提示词，带工具名）与教师口径（run_ended/留痕，人话）分开；
    // review_pending 前缀是重试分类码（模型行为类 → 续跑对话，resync.retryKindOf）。
    failure = `${REVIEW_PENDING_CODE}: agent 运行结束但评审未放行——请检查产物齐备后重新调用 submit_review`
    failureHuman = '模型提前结束了本节，产物未全部就绪'
  }
  // 可重试失败（模型超时/网络/评审未放行）：回 pending 同 job 立即重跑——评审未放行
  // 续跑同一段对话，LLM 侧失败换新对话带对账清单；超上限挂起。
  const current = await findSection(courseId, sectionId)
  if ((current?.run_attempts ?? 0) < MAX_SECTION_ATTEMPTS) {
    await requeueSectionRun(courseId, sectionId, failure)
    await closeRun(threadId, runId, sectionId, 'failed', failureHuman ?? failure)
    await recordSectionEvent(
      section,
      AGENT_NOTE_KIND.sectionFailed,
      `第 ${current?.run_attempts ?? 0} 次尝试未通过，自动重试中：${failureHuman ?? failure}`,
      false,
    )
    return 'retryable'
  }
  await suspendSectionRun(courseId, sectionId, failure)
  await closeRun(threadId, runId, sectionId, 'suspended', failureHuman ?? failure)
  await recordSectionEvent(
    section,
    AGENT_NOTE_KIND.sectionSuspended,
    `连续 ${MAX_SECTION_ATTEMPTS} 次尝试未通过：${failureHuman ?? failure}。已完成的部分已保留`,
    true,
  )
  return 'suspended'
}

const PLAN_STATE_BY_OUTCOME: Record<AgentRunOutcome, AgentPlanItemState> = {
  completed: 'done',
  suspended: 'suspended',
  stopped: 'pending',
  failed: 'pending',
  interrupted: 'pending',
}

/** 轮次收口并同步课程级总计划条目（无线程则缺席——过程可见不参与业务判定）。 */
async function closeRun(
  threadId: string | null,
  runId: string | null,
  sectionId: string,
  outcome: AgentRunOutcome,
  summary: string | null,
): Promise<void> {
  if (!threadId || !runId) return
  await insertEvent(threadId, AGENT_EVENT_KIND.runEnded, { outcome, summary }, { runId }).catch(
    () => undefined,
  )
  await markCoursePlanItem(threadId, sectionId, PLAN_STATE_BY_OUTCOME[outcome])
}

/** 节级事实行（挂起/失败）审计留痕：note 不进对话流渲染，测试与排障靠它断言。 */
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
