import 'server-only'
import { AGENT_EVENT_KIND, friendlyModelError, type AgentEventKind } from '@trend-suite/contracts'
import { LlmError } from '@/server/content/agents/llm'
import { recordProgressEvent } from '@/server/agent-chat/progress'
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
import { SectionRunContext } from './tools'
import { SectionTodoTracker } from './todo'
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

/**
 * 节失败文案的教师口径（arch/08 §6）：内部码与工具名不进对话流。
 * 工具名换工序名、剥结构化码前缀（issue_code@L12 与断言名）——给模型的精确原因
 * 原样留在 last_error（重试提示词用它自纠），教师事件只看人话。
 */
const SECTION_TOOL_LABELS: Record<string, string> = {
  write_case_stocks: '选定案例股',
  write_figure_spec: '绘制图示',
  write_replay_widget: '生成回放课件',
  write_section_draft: '撰写正文',
  write_widgets: '生成课件',
  submit_review: '收尾自检',
}

export function humanizeSectionFailure(raw: string): string {
  let text = raw
  for (const [name, label] of Object.entries(SECTION_TOOL_LABELS)) {
    text = text.replaceAll(name, label)
  }
  text = text.replace(/^(FATAL|REJECTED): /, '')
  // 复检拒绝行的结构化前缀：`issue_code@L12（中文说明）` → `中文说明`。
  text = text.replace(/[a-z][a-z0-9]*(?:_[a-z0-9]+)+(@L\d+)?（/g, '（')
  return text.replaceAll('复检拒绝', '未通过检查').replaceAll('needs_work', '需返工')
}

export async function executeSection(
  section: SectionRow,
  jobId: string,
  stream?: SectionStream,
): Promise<SectionOutcome> {
  const courseId = section.course_id
  const sectionId = section.section_id
  await startSectionRun(courseId, sectionId)
  const todo = stream?.threadId ? new SectionTodoTracker(stream.threadId, section.title) : null
  await todo?.seed(section)
  const ctx = new SectionRunContext({ section, jobId, ...(todo ? { todo } : {}) })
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
    return 'stopped'
  }
  if (failure !== null && fatal) {
    await suspendSectionRun(courseId, sectionId, failure)
    await recordSectionEvent(
      courseId,
      section,
      AGENT_EVENT_KIND.sectionSuspended,
      `挂起待人工：${failureHuman ?? failure}。已完成的部分已保留`,
    )
    return 'suspended'
  }
  if (failure === null) {
    // 评审放行以 sections.status 为准：submit_review pass 且产物齐备才翻 complete。
    const final = await findSection(courseId, sectionId)
    if (final?.status === 'complete') return 'completed'
    failure = 'agent 运行结束但评审未放行——请检查产物齐备后重新调用 submit_review'
    failureHuman = failure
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
      `失败，自动重试中（第 ${current?.run_attempts ?? 0} 次尝试未通过）：${failureHuman ?? failure}`,
    )
    return 'retryable'
  }
  await suspendSectionRun(courseId, sectionId, failure)
  await recordSectionEvent(
    courseId,
    section,
    AGENT_EVENT_KIND.sectionSuspended,
    `挂起待人工：${failureHuman ?? failure}。已完成的部分已保留`,
  )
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
