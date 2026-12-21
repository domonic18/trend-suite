import 'server-only'
import {
  AGENT_EVENT_KIND,
  type AgentRunLane,
  type AgentRunListResponse,
  type AgentRunStatus,
  type AgentRunSummaryView,
  type AgentRunTraceResponse,
  type AgentRunsQueryParams,
  type AgentTraceModelMetaView,
  type AgentTraceStepView,
  type SessionUser,
} from '@trend-suite/contracts'
import { withTransaction } from '@/server/lib/db'
import { badRequest, forbidden, notFound } from '@/server/lib/http'
import {
  findAiRunMetaRows,
  listRunAggRows,
  listRunCourseOptions,
  listRunEvents,
  listRunToolTraces,
  type EventDetailRow,
  type RunAggRow,
  type TraceRow,
} from './runs-repo'

/**
 * Agent 运行过程可视化诊断查询（运营台需求 §7）：
 * - 以 `agent_events.run_id` 为顶层运行单元，聚合起止时间、车道、步骤/工具/异常计数，
 *   关联 `ai_runs` 按去重 ai_run_id 累计模型调用与 Token；
 * - 详情页合并 `agent_events` + `agent_tool_traces`（按 call_id 补齐脱敏入参与回执）
 *   + `ai_runs`（按 ai_run_id 注入模型与 Token 拆解）；
 * - `producer` 强制仅见本人课程的运行记录（跨课详情 403）。
 * SQL 与行类型在 runs-repo.ts；本文件管游标语义、视图组装与权限判断。
 */

const OUTCOME_LABELS: Record<string, string> = {
  completed: '运行完成',
  stopped: '已停止',
  failed: '运行失败',
  suspended: '已挂起，等待处理',
  interrupted: '连接中断',
}

function previewText(value: unknown, max = 140): string {
  if (typeof value !== 'string') return ''
  const compact = value.replace(/\s+/g, ' ').trim()
  return compact.length > max ? `${compact.slice(0, max - 1)}…` : compact
}

function statusFromOutcome(outcome: string | null): AgentRunStatus {
  if (outcome === null) return 'running'
  if (outcome === 'completed') return 'done'
  if (outcome === 'suspended') return 'waiting'
  if (outcome === 'stopped') return 'stopped'
  return 'failed'
}

function laneFromFields(
  sectionId: string | null,
  runKind: string | null,
  threadPhase: string,
): AgentRunLane {
  if (sectionId) return 'section'
  if ((runKind ?? threadPhase) === 'plan') return 'plan_chat'
  return 'prod_chat'
}

function summaryFromAgg(row: RunAggRow): AgentRunSummaryView {
  const startedAt = new Date(row.started_at)
  const endedAt = row.ended_at ? new Date(row.ended_at) : null
  const durationMs =
    endedAt !== null ? Math.max(0, endedAt.getTime() - startedAt.getTime()) : null
  return {
    runId: row.run_id,
    threadId: row.thread_id,
    courseId: row.course_id,
    courseTitle: row.course_title,
    lane: row.lane,
    sectionId: row.section_id,
    sectionTitle: row.section_title,
    status: row.status,
    outcome: row.outcome,
    startedAt: startedAt.toISOString(),
    endedAt: endedAt ? endedAt.toISOString() : null,
    durationMs,
    stepCount: row.step_count,
    toolCallCount: row.tool_call_count,
    errorCount: row.error_count,
    modelCallCount: row.model_call_count,
    totalTokensIn: Number(row.tokens_in),
    totalTokensOut: Number(row.tokens_out),
    totalTokensCached: Number(row.tokens_cached),
    totalTokensReasoning: Number(row.tokens_reasoning),
    summary: row.summary,
  }
}

export async function listAgentRuns(
  actor: SessionUser,
  params: AgentRunsQueryParams,
): Promise<AgentRunListResponse> {
  const limit = params.limit ?? 30
  let cursorSeq: string | null = null
  if (params.cursor !== undefined) {
    if (!/^\d+$/.test(params.cursor)) throw badRequest('游标参数不合法')
    cursorSeq = params.cursor
  }

  return withTransaction(async (client) => {
    const rows = await listRunAggRows(client, { actor, params, cursorSeq, limit: limit + 1 })
    const courseRows = await listRunCourseOptions(client, actor)

    const hasMore = rows.length > limit
    const slice = hasMore ? rows.slice(0, limit) : rows
    const nextCursor = hasMore ? (slice[slice.length - 1]?.first_seq ?? null) : null

    return {
      items: slice.map(summaryFromAgg),
      nextCursor,
      courses: courseRows.map((r) => ({ courseId: r.course_id, courseTitle: r.course_title })),
    }
  })
}

function stepFromEvent(
  row: EventDetailRow,
  traceByCall: Map<string, TraceRow>,
  aiRunMap: Map<string, AgentTraceModelMetaView>,
): AgentTraceStepView {
  const seq = Number(row.seq)
  const time = new Date(row.created_at).toISOString()
  const payload = row.payload ?? {}
  const callId = typeof payload.callId === 'string' && payload.callId ? payload.callId : null
  const trace = callId ? traceByCall.get(callId) : undefined
  const aiRunId = row.ai_run_id ?? trace?.ai_run_id ?? null
  const modelMeta = aiRunId ? (aiRunMap.get(aiRunId) ?? null) : null

  switch (row.kind) {
    case AGENT_EVENT_KIND.runStarted: {
      const sectionTitle = typeof payload.sectionTitle === 'string' ? payload.sectionTitle : null
      const sectionId = typeof payload.sectionId === 'string' ? payload.sectionId : null
      const runKind = typeof payload.runKind === 'string' ? payload.runKind : null
      return {
        seq,
        time,
        group: 'system',
        kind: row.kind,
        label: sectionTitle ? '开始节级生产' : '开始对话轮次',
        toolName: null,
        callId: null,
        aiRunId,
        status: 'info',
        durationMs: null,
        snippet: sectionTitle
          ? [sectionId, sectionTitle].filter(Boolean).join(' · ')
          : runKind === 'plan'
            ? '方案对话'
            : '制作对话',
        modelMeta,
        args: payload,
      }
    }
    case AGENT_EVENT_KIND.runEnded: {
      const outcome = typeof payload.outcome === 'string' ? payload.outcome : null
      const summary = typeof payload.summary === 'string' ? payload.summary : null
      const status =
        outcome === 'failed' || outcome === 'interrupted'
          ? 'err'
          : outcome === 'completed'
            ? 'ok'
            : 'info'
      return {
        seq,
        time,
        group: 'system',
        kind: row.kind,
        label: `运行结束 · ${outcome ? (OUTCOME_LABELS[outcome] ?? outcome) : '已收口'}`,
        toolName: null,
        callId: null,
        aiRunId,
        status,
        durationMs: null,
        snippet: summary ?? (outcome ? (OUTCOME_LABELS[outcome] ?? outcome) : ''),
        modelMeta,
        text: summary,
        args: payload,
      }
    }
    case AGENT_EVENT_KIND.thinking: {
      const text = typeof payload.text === 'string' ? payload.text : ''
      const durationMs = typeof payload.durationMs === 'number' ? Math.max(0, Math.round(payload.durationMs)) : null
      return {
        seq,
        time,
        group: 'thinking',
        kind: row.kind,
        label: '模型思考',
        toolName: null,
        callId: null,
        aiRunId,
        status: 'info',
        durationMs,
        snippet: previewText(text, 140),
        modelMeta,
        text,
      }
    }
    case AGENT_EVENT_KIND.assistantMessage: {
      const text = typeof payload.text === 'string' ? payload.text : ''
      return {
        seq,
        time,
        group: 'model',
        kind: row.kind,
        label: '模型正文输出',
        toolName: null,
        callId: null,
        aiRunId,
        status: 'ok',
        durationMs: modelMeta?.latencyMs ?? null,
        snippet: previewText(text, 140),
        modelMeta,
        text,
      }
    }
    case AGENT_EVENT_KIND.toolCall: {
      const toolName = typeof payload.name === 'string' ? payload.name : null
      const label = typeof payload.label === 'string' && payload.label ? payload.label : (toolName ?? '工具调用')
      const ok = payload.ok !== false
      const durationMs =
        typeof payload.durationMs === 'number'
          ? Math.max(0, Math.round(payload.durationMs))
          : (trace?.latency_ms ?? null)
      const argsSummary = typeof payload.argsSummary === 'string' ? payload.argsSummary : null
      const resultSummary = typeof payload.resultSummary === 'string' ? payload.resultSummary : null
      const resultText = trace ? trace.result : resultSummary
      return {
        seq,
        time,
        group: 'tool',
        kind: row.kind,
        label,
        toolName,
        callId,
        aiRunId,
        status: ok ? 'ok' : 'err',
        durationMs,
        snippet: previewText(resultSummary ?? argsSummary ?? resultText ?? toolName ?? '', 140),
        modelMeta,
        ...(trace ? { args: trace.args } : {}),
        result: resultText,
        text: argsSummary,
        truncated: trace?.truncated ?? false,
      }
    }
    case AGENT_EVENT_KIND.plan: {
      const title = typeof payload.title === 'string' && payload.title ? payload.title : '更新待办清单'
      const count = Array.isArray(payload.items) ? payload.items.length : 0
      return {
        seq,
        time,
        group: 'question',
        kind: row.kind,
        label: title,
        toolName: 'todo_write',
        callId: null,
        aiRunId,
        status: 'info',
        durationMs: null,
        snippet: count > 0 ? `共 ${count} 项待办` : '更新待办清单',
        modelMeta,
        args: payload,
      }
    }
    case AGENT_EVENT_KIND.planItem: {
      const itemId = typeof payload.itemId === 'string' ? payload.itemId : ''
      const state = typeof payload.state === 'string' ? payload.state : ''
      return {
        seq,
        time,
        group: 'question',
        kind: row.kind,
        label: '待办状态变更',
        toolName: null,
        callId: null,
        aiRunId,
        status: state === 'done' ? 'ok' : 'info',
        durationMs: null,
        snippet: [itemId, state].filter(Boolean).join(' → '),
        modelMeta,
        args: payload,
      }
    }
    case AGENT_EVENT_KIND.ask: {
      const question = typeof payload.question === 'string' ? payload.question : ''
      const source = payload.source === 'server' ? '系统确认提问' : 'Agent 提问'
      return {
        seq,
        time,
        group: 'question',
        kind: row.kind,
        label: source,
        toolName: payload.source === 'agent' ? 'ask_question' : null,
        callId: null,
        aiRunId,
        status: 'info',
        durationMs: null,
        snippet: previewText(question, 140),
        modelMeta,
        text: question,
        args: payload,
      }
    }
    case AGENT_EVENT_KIND.answer: {
      const label = typeof payload.label === 'string' ? payload.label : ''
      const note = typeof payload.note === 'string' && payload.note ? payload.note : null
      return {
        seq,
        time,
        group: 'question',
        kind: row.kind,
        label: '教师回复确认',
        toolName: null,
        callId: null,
        aiRunId,
        status: 'ok',
        durationMs: null,
        snippet: previewText(note ? `${label}（${note}）` : label, 140),
        modelMeta,
        text: note ?? label,
        args: payload,
      }
    }
    case AGENT_EVENT_KIND.userMessage: {
      const text = typeof payload.text === 'string' ? payload.text : ''
      return {
        seq,
        time,
        group: 'message',
        kind: row.kind,
        label: '教师输入',
        toolName: null,
        callId: null,
        aiRunId,
        status: 'info',
        durationMs: null,
        snippet: previewText(text, 140),
        modelMeta,
        text,
      }
    }
    default: {
      const text = typeof payload.text === 'string' ? payload.text : ''
      const level = payload.level === 'err' ? 'err' : payload.level === 'ok' ? 'ok' : 'info'
      const noteKind = typeof payload.noteKind === 'string' ? payload.noteKind : null
      return {
        seq,
        time,
        group: 'system',
        kind: row.kind,
        label: noteKind ? `系统留痕 · ${noteKind}` : `事件 · ${row.kind}`,
        toolName: null,
        callId: null,
        aiRunId,
        status: level,
        durationMs: null,
        snippet: previewText(text, 140),
        modelMeta,
        text: text || null,
        args: payload,
      }
    }
  }
}

export async function getAgentRunTrace(
  actor: SessionUser,
  runId: string,
): Promise<AgentRunTraceResponse> {
  return withTransaction(async (client) => {
    const events = await listRunEvents(client, runId)
    const first = events[0]
    if (!first) throw notFound('找不到该次 Agent 运行记录')
    if (actor.role === 'producer' && first.course_owner_id !== actor.id) {
      throw forbidden('无权查看他人课程的运行记录')
    }

    const traces = await listRunToolTraces(client, runId)
    const traceByCall = new Map<string, TraceRow>()
    for (const tr of traces) traceByCall.set(tr.call_id, tr)

    const aiRunIds = new Set<string>()
    for (const ev of events) {
      if (ev.ai_run_id) aiRunIds.add(ev.ai_run_id)
    }
    for (const tr of traces) {
      if (tr.ai_run_id) aiRunIds.add(tr.ai_run_id)
    }

    const aiRunMap = new Map<string, AgentTraceModelMetaView>()
    if (aiRunIds.size > 0) {
      const aiRows = await findAiRunMetaRows(client, [...aiRunIds])
      for (const r of aiRows) {
        aiRunMap.set(r.id, {
          aiRunId: r.id,
          model: r.model ?? '—',
          provider: r.provider ?? '—',
          taskKey: r.task_key,
          status: r.status as AgentTraceModelMetaView['status'],
          tokensIn: r.tokens_in,
          tokensOut: r.tokens_out,
          tokensCached: r.tokens_cached,
          tokensReasoning: r.tokens_reasoning,
          latencyMs: r.latency_ms,
        })
      }
    }

    const startEv = events.find((e) => e.kind === AGENT_EVENT_KIND.runStarted)
    const endEv = [...events].reverse().find((e) => e.kind === AGENT_EVENT_KIND.runEnded)
    const startPayload = startEv?.payload ?? {}
    const endPayload = endEv?.payload ?? {}
    const sectionId = typeof startPayload.sectionId === 'string' ? startPayload.sectionId : null
    const sectionTitle = typeof startPayload.sectionTitle === 'string' ? startPayload.sectionTitle : null
    const runKind = typeof startPayload.runKind === 'string' ? startPayload.runKind : null
    const outcome = typeof endPayload.outcome === 'string' ? endPayload.outcome : null
    const summaryText = typeof endPayload.summary === 'string' ? endPayload.summary : null

    const startedAt = new Date(first.created_at)
    const endedAt = endEv ? new Date(endEv.created_at) : null
    const durationMs = endedAt ? Math.max(0, endedAt.getTime() - startedAt.getTime()) : null

    const steps = events.map((ev) => stepFromEvent(ev, traceByCall, aiRunMap))
    const toolCallCount = steps.filter((s) => s.kind === AGENT_EVENT_KIND.toolCall).length
    const errorCount = steps.filter((s) => s.status === 'err').length

    let totalTokensIn = 0
    let totalTokensOut = 0
    let totalTokensCached = 0
    let totalTokensReasoning = 0
    for (const meta of aiRunMap.values()) {
      totalTokensIn += meta.tokensIn ?? 0
      totalTokensOut += meta.tokensOut ?? 0
      totalTokensCached += meta.tokensCached ?? 0
      totalTokensReasoning += meta.tokensReasoning ?? 0
    }

    const run: AgentRunSummaryView = {
      runId,
      threadId: first.thread_id,
      courseId: first.course_id,
      courseTitle: first.course_title,
      lane: laneFromFields(sectionId, runKind, first.thread_phase),
      sectionId,
      sectionTitle,
      status: statusFromOutcome(outcome),
      outcome,
      startedAt: startedAt.toISOString(),
      endedAt: endedAt ? endedAt.toISOString() : null,
      durationMs,
      stepCount: steps.length,
      toolCallCount,
      errorCount,
      modelCallCount: aiRunMap.size,
      totalTokensIn,
      totalTokensOut,
      totalTokensCached,
      totalTokensReasoning,
      summary: summaryText,
    }

    return { run, steps }
  })
}

/** 导出 NDJSON（.jsonl）诊断日志：首行 run 汇总，其余每行一条步骤。 */
export function formatRunTraceJsonl(trace: AgentRunTraceResponse): string {
  const lines = [
    JSON.stringify({ type: 'run', ...trace.run }),
    ...trace.steps.map((step) => JSON.stringify({ type: 'step', ...step })),
  ]
  return `${lines.join('\n')}\n`
}
