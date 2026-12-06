import 'server-only'
import { AGENT_EVENT_KIND, type AgentEventKind } from '@trend-suite/contracts'
import { LlmError } from '@/server/content/agents/llm'
import { recordProgressEvent, recordedToolRunIds } from '@/server/agent-chat/progress'
import { MAX_SECTION_ATTEMPTS } from './limits'
import { runSectionAgent } from './agent'
import {
  findSection,
  listSectionAiRuns,
  requeueSectionRun,
  startSectionRun,
  stopSectionRun,
  suspendSectionRun,
  type SectionRow,
} from './repo'
import { SectionRunContext } from './tools'
import type { SectionLiveHub } from './live-hub'

/**
 * 节执行（arch/05 §6 节级 Agent）：一节一次 agent 运行跑完全部产物。
 * 失败分级（arch/05 §7 节级化）：工具三连拒的 FATAL 与预算触线 → 挂起；
 * 其余（模型超时/网络/评审未放行）→ 回 pending 由同 job 立即重试（attempts
 * 上限 MAX_SECTION_ATTEMPTS，重试续跑同一 checkpointer 对话）；停止请求以
 * 工具边界生效——模型收到 CANCELED 结束后，这里再核一次取消即返回 stopped。
 */

export type SectionOutcome = 'completed' | 'suspended' | 'stopped' | 'retryable'

/** 过程可见的承载（arch/08 §6）：课程线程与 live hub 由 runner 解析，逐节透传。 */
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
  const ctx = new SectionRunContext({ section, jobId })
  let failure: string | null = null
  /** 终态失败（三连拒 FATAL / 预算触线）：自动重试只会重演，直接挂起。 */
  let fatal = false
  try {
    const result = await runSectionAgent({
      section,
      jobId,
      ctx,
      ...(stream ? { threadId: stream.threadId, hub: stream.hub } : {}),
      ...(section.run_last_error ? { lastError: section.run_last_error } : {}),
    })
    if (result.fatal) {
      failure = result.fatal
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
  }
  // 节级模型调用事实行（成败都记；重试各占一行）
  await recordSectionAiRuns(section)
  // 停止请求优先于一切失败分级：模型已被工具边界拉停，本节按已停处理。
  if (await ctx.cancelled()) {
    await stopSectionRun(courseId, sectionId)
    return 'stopped'
  }
  if (failure !== null && fatal) {
    await suspendSectionRun(courseId, sectionId, failure)
    await recordSectionEvent(courseId, section, AGENT_EVENT_KIND.sectionSuspended, `挂起待人工：${failure}`)
    return 'suspended'
  }
  if (failure === null) {
    // 评审放行以 sections.status 为准：submit_review pass 且产物齐备才翻 complete。
    const final = await findSection(courseId, sectionId)
    if (final?.status === 'complete') return 'completed'
    failure = 'agent 运行结束但评审未放行——请检查产物齐备后重新调用 submit_review'
  }
  // 可重试失败（模型超时/网络/评审未放行）：回 pending 同 job 立即重跑，
  // checkpointer 续跑同一段对话；超上限挂起。
  const current = await findSection(courseId, sectionId)
  if ((current?.run_attempts ?? 0) < MAX_SECTION_ATTEMPTS) {
    await requeueSectionRun(courseId, sectionId, failure)
    await recordSectionEvent(
      courseId,
      section,
      AGENT_EVENT_KIND.sectionFailed,
      `失败，本轮将自动重试（第 ${current?.run_attempts ?? 0} 次尝试）：${failure}`,
    )
    return 'retryable'
  }
  await suspendSectionRun(courseId, sectionId, failure)
  await recordSectionEvent(courseId, section, AGENT_EVENT_KIND.sectionSuspended, `挂起待人工：${failure}`)
  return 'suspended'
}

/** 节级事实行（挂起/失败）入对话流：带 sectionId/sectionTitle，前端可挂每节重试入口。 */
async function recordSectionEvent(
  courseId: string,
  section: SectionRow,
  kind: AgentEventKind,
  detail: string,
): Promise<void> {
  await recordProgressEvent(courseId, 'production', {
    kind,
    detail: `${section.title} ${detail}`,
    level: 'err',
    extra: { sectionId: section.section_id, sectionTitle: section.title },
  })
}

/**
 * 模型调用聚合成一行节级事实：只记次数、模型、总耗时、总 token，不记模型措辞
 * （ai_runs 里没有措辞列，措辞明细在用量账本按 runId 可查）。一节一轮动辄几十次
 * 调用，逐次写会淹没对话流；按未记 run 去重后聚合，节级重试的每次尝试各一行。
 */
async function recordSectionAiRuns(section: SectionRow): Promise<void> {
  const runs = await listSectionAiRuns(section.id)
  if (runs.length === 0) return
  const recorded = new Set(
    await recordedToolRunIds(section.course_id, 'production', runs.map((run) => run.id)),
  )
  const fresh = runs.filter((run) => !recorded.has(run.id))
  if (fresh.length === 0) return
  const models = [...new Set(fresh.map((run) => run.model))]
  const totalMs = fresh.reduce((sum, run) => sum + (run.latency_ms ?? 0), 0)
  const tokensIn = fresh.reduce((sum, run) => sum + (run.tokens_in ?? 0), 0)
  const tokensOut = fresh.reduce((sum, run) => sum + (run.tokens_out ?? 0), 0)
  const failed = fresh.filter((run) => run.status === 'failed')
  const parts = [
    section.title,
    `${fresh.length} 次模型调用（${models.join('、')}）`,
    `总耗时 ${(totalMs / 1000).toFixed(1)}s`,
    `tokens 共 ${tokensIn} / ${tokensOut}`,
  ]
  if (failed.length > 0) parts.push(`${failed.length} 次失败`)
  await recordProgressEvent(section.course_id, 'production', {
    kind: AGENT_EVENT_KIND.modelCall,
    detail: parts.join(' · '),
    // 个别失败由主备切换兜底，标 err 只留全败（节级失败另有 section_failed 事件带原因）。
    level: failed.length === fresh.length ? 'err' : 'info',
    extra: { runIds: fresh.map((run) => run.id), sectionId: section.section_id, sectionTitle: section.title },
  })
}
