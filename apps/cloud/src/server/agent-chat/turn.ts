import 'server-only'
import { AGENT_EVENT_KIND, AGENT_NOTE_KIND, agentLimits, type AgentRunOutcome } from '@trend-suite/contracts'
import { queryOne } from '@/server/lib/db'
import { newId } from '@/server/lib/ids'
import { isCancelRequested } from '@/server/pipeline/jobs/repo'
import { LiveTurnPublisher } from '@/server/agent-runtime/live'
import { insertEvent, type AgentEventRow, type AgentThreadRow } from '@/server/agent-runtime/repo'
import { type AnyAgent, consumeAgentStream, createIterationFlusher } from '@/server/agent-runtime/runtime'
import { chatLabelOf as labelOf, opOf } from '@/server/agent-runtime/tool-meta'
import { traceWriterFor } from '@/server/observability/trace'
import { promptText } from '@/server/prompts/catalog'
import type { TurnScope } from './tools-shared'
import { compactArgs, resultSummaryOf } from './tool-meta'
import { AI_RUN_LOOKBACK_MS, PENDING_RENDER_WINDOW } from './limits'
import { humanError, note, STOPPED_SUMMARY } from './receipts'

/**
 * 轮次运行时（arch/08 §4.2）：一个模型回合 = 一个显式轮次（run_started 开、
 * run_ended 收口），以及引擎循环要用的中断解析与待处理输入渲染。
 */

/** HITL 中断载荷（langchain humanInTheLoopMiddleware，batched 模式）。 */
type HitlRequest = {
  actionRequests?: { name?: string; args?: Record<string, unknown> }[]
}

/**
 * 迭代消息挂账（FIFO 消费制）：轮内模型调用严格按序，flush 顺序与之一致，
 * 取本轮最早未消费的 ai_run 即当前迭代——不比墙钟单点（主备切换一次调用记
 * 两条账，按序消费才能各归各）。
 */
async function takeChatAiRunId(threadId: string, used: Set<string>, since: number): Promise<string | null> {
  const row = await queryOne<{ id: string }>(
    `SELECT id FROM ai_runs
     WHERE ref_type = 'agent_thread' AND ref_id = $1 AND created_at >= $2 AND NOT (id = ANY($3::text[]))
     ORDER BY created_at ASC
     LIMIT 1`,
    [threadId, new Date(since - AI_RUN_LOOKBACK_MS), [...used]],
  )
  return row?.id ?? null
}

export function renderPending(rows: AgentEventRow[]): string {
  const lines: string[] = []
  for (const row of rows) {
    const payload = row.payload
    if (row.kind === AGENT_EVENT_KIND.userMessage) lines.push(`教师：${String(payload.text ?? '')}`)
    else if (row.kind === AGENT_EVENT_KIND.answer) {
      const label = String(payload.label ?? '')
      const note = typeof payload.note === 'string' && payload.note ? String(payload.note) : ''
      lines.push(`教师选择了确认卡选项：${label}${note ? `（附言：${note}）` : ''}`)
    } else if (row.kind === AGENT_EVENT_KIND.note) {
      const section = typeof payload.sectionTitle === 'string' && payload.sectionTitle ? `[${payload.sectionTitle}] ` : ''
      lines.push(`系统事件：${section}${String(payload.text ?? '')}`)
    }
  }
  // 制作期系统事件可能连续几十条（节级逐节留痕），只带最近一窗防上下文灌爆。
  const window = lines.slice(-PENDING_RENDER_WINDOW)
  return `${window.join('\n')}\n\n${promptText('agent-chat.pending.tail')}`
}

/** 挂起的 ask_question 中断（含 actionRequests）。 */
export function extractAskInterrupts(tasks: unknown[]): HitlRequest[] {
  const out: HitlRequest[] = []
  for (const task of tasks) {
    const interrupts = (task as { interrupts?: { value?: unknown }[] }).interrupts ?? []
    for (const interrupt of interrupts) {
      const value = interrupt.value as HitlRequest | undefined
      if (value?.actionRequests?.some((request) => request.name === 'ask_question')) out.push(value)
    }
  }
  return out
}

/** 中断卡的问题与选项（来自 ask_question 工具参数）；推荐位透传（至多一项由写入裁剪归一）。 */
function questionFromArgs(
  args: Record<string, unknown>,
): { text: string; options: { label: string; description: string | null; recommended?: boolean }[] } | null {
  const text = typeof args.text === 'string' ? args.text.trim() : ''
  const raw = Array.isArray(args.options) ? args.options : []
  const options = raw
    .map((option) => {
      const label = typeof (option as { label?: unknown })?.label === 'string' ? String((option as { label: string }).label) : ''
      const description = (option as { description?: unknown })?.description
      const recommended = (option as { recommended?: unknown })?.recommended === true
      return {
        label,
        description: typeof description === 'string' && description ? description : null,
        ...(recommended ? { recommended: true } : {}),
      }
    })
    .filter((option) => option.label.length > 0)
  if (!text || options.length < 2) return null
  return { text, options: options.slice(0, agentLimits.optionCount) }
}

/** 模型返回空内容（没有正文也没有工具调用）：这一轮算「没产出」，不算失败。 */
function isEmptyCompletion(err: unknown): boolean {
  const e = err as { code?: string; message?: string }
  if (e?.code === 'llm_empty_content') return true
  return /返回空内容/.test(e?.message ?? '')
}

/** 教师在轮中点了停止：迭代边界收口用的哨兵（不是故障，不进失败留痕）。 */
class TurnCancelled extends Error {
  constructor() {
    super('turn_cancelled')
    this.name = 'TurnCancelled'
  }
}

export type TurnResult = { interrupted?: boolean; stopped?: boolean; empty?: boolean }

/**
 * 跑一个模型回合（一个显式轮次）：run_started 开 → 流式循环（live 行实时呈现，
 * 迭代边界落 thinking / assistant_message / tool_call 事件）→ run_ended 收口。
 * 图在本轮挂起 ask_question 中断时落 source='agent' 确认卡并按 suspended 收口。
 *
 * 停止响应在迭代边界：教师点停止后最多再等一次模型调用（而不是整轮跑完），
 * 已产出部分照常落库，轮次按 stopped 收口。
 */
export async function runTurn(
  agent: AnyAgent,
  input: unknown,
  thread: AgentThreadRow,
  scope: TurnScope,
  jobId: string,
): Promise<TurnResult> {
  const runId = newId('agentRun')
  scope.runId = runId
  await insertEvent(
    thread.id,
    AGENT_EVENT_KIND.runStarted,
    { runKind: thread.phase, sectionId: null, sectionTitle: null },
    { runId },
  )
  const config = { configurable: { thread_id: `chat/${thread.id}` } }
  const turnStart = Date.now()
  const live = new LiveTurnPublisher(thread.id)
  live.startHeartbeat()
  let outcome: AgentRunOutcome = 'completed'
  /** 轮次收口语（run_ended.summary，教师可见）：停止说明 / 失败人话原因。 */
  let endSummary: string | null = null

  const flushIteration = createIterationFlusher({
    threadId: thread.id,
    runId,
    sectionTitle: null,
    takeAiRunId: (used) => takeChatAiRunId(thread.id, used, turnStart),
    recordTrace: traceWriterFor({ threadId: thread.id, runId, courseId: thread.course_id, lane: 'chat' }),
    labelOf,
    opOf,
  })

  try {
    const { produced } = await consumeAgentStream({
      agent,
      input,
      config,
      flush: flushIteration,
      live,
      argsSummaryOf: compactArgs,
      toolResultOf: (output) => ({
        ok: !(output instanceof Error || (typeof output === 'string' && /^(Error|ERROR:)/.test(output))),
        summary: resultSummaryOf(output),
      }),
      // 停止响应在迭代边界：教师点停止后最多再等一次模型调用（而不是整轮跑完）。
      onIterationStart: async () => {
        if (await isCancelRequested(jobId).catch(() => false)) throw new TurnCancelled()
      },
      labelOf,
      opOf,
    })
    const after = await agent.getState(config)
    const interrupts = extractAskInterrupts((after as { tasks?: unknown[] }).tasks ?? [])
    const requests = interrupts.flatMap((request) =>
      (request.actionRequests ?? []).filter((action) => action.name === 'ask_question'),
    )
    const first = requests[0]
    if (first) {
      // 发卡即真停：确认卡落库、本轮 suspended 收口；教师作答后下一 job 从断点续跑。
      const question = questionFromArgs(first.args ?? {})
      if (question) {
        await insertEvent(
          thread.id,
          AGENT_EVENT_KIND.ask,
          {
            question: question.text,
            options: question.options,
            source: 'agent',
            sectionId: null,
            sectionTitle: null,
          },
          { runId },
        )
      }
      outcome = 'suspended'
      return { interrupted: true }
    }
    // 空回复不是失败，是「这一轮没产出」（流式路径不抛错，按产出判定）：
    // 水位已随 run_started 推进，要不要留痕由调用方按输入来源决定。
    if (!produced) return { empty: true }
    return {}
  } catch (err) {
    // 中断/出错时已产出部分的落库由 consumeAgentStream 兜底完成，这里只做分级。
    if (err instanceof TurnCancelled) {
      outcome = 'stopped'
      endSummary = STOPPED_SUMMARY
      await note(thread.id, AGENT_NOTE_KIND.chatStopped, STOPPED_SUMMARY, 'info', { runId })
      return { stopped: true }
    }
    if (isEmptyCompletion(err)) return { empty: true }
    outcome = 'failed'
    endSummary = `本轮回复失败：${humanError(err)}。你可以重发消息再试。`
    // 失败已由本轮 run_ended.summary 承载（outer catch 据此不再合成可见行）。
    scope.failureCarried = true
    throw err
  } finally {
    // 先删 live 行再落 run_ended：最终事件已入库，顺序反了会有一拍「live 叠在
    // 已收口轮次上」的重复正文。
    await live.close()
    await insertEvent(thread.id, AGENT_EVENT_KIND.runEnded, { outcome, summary: endSummary }, { runId }).catch(
      () => undefined,
    )
  }
}
