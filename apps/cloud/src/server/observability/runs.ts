import 'server-only'
import type pg from 'pg'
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

/**
 * Agent 运行过程可视化诊断查询（运营台需求 §7）：
 * - 以 `agent_events.run_id` 为顶层运行单元，聚合起止时间、车道、步骤/工具/异常计数，
 *   关联 `ai_runs` 按去重 ai_run_id 累计模型调用与 Token；
 * - 详情页合并 `agent_events` + `agent_tool_traces`（按 call_id 补齐脱敏入参与回执）
 *   + `ai_runs`（按 ai_run_id 注入模型与 Token 拆解）；
 * - `producer` 强制仅见本人课程的运行记录（跨课详情 403）。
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

type RunAggRow = pg.QueryResultRow & {
  run_id: string
  thread_id: string
  course_id: string
  course_title: string
  lane: AgentRunLane
  section_id: string | null
  section_title: string | null
  status: AgentRunStatus
  outcome: string | null
  summary: string | null
  first_seq: string
  started_at: Date
  ended_at: Date | null
  step_count: number
  tool_call_count: number
  error_count: number
  model_call_count: number
  tokens_in: string
  tokens_out: string
  tokens_cached: string
  tokens_reasoning: string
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
    const baseConds: string[] = ['e.run_id IS NOT NULL']
    const values: unknown[] = []
    const addParam = (val: unknown): string => {
      values.push(val)
      return `$${values.length}`
    }

    if (actor.role === 'producer') {
      baseConds.push(`c.owner_id = ${addParam(actor.id)}`)
    }
    if (params.courseId) {
      baseConds.push(`t.course_id = ${addParam(params.courseId)}`)
    }

    const outerConds: string[] = []
    if (params.lane) {
      outerConds.push(`e.lane = ${addParam(params.lane)}`)
    }
    if (params.status) {
      outerConds.push(`e.status = ${addParam(params.status)}`)
    }
    if (cursorSeq !== null) {
      outerConds.push(`e.first_seq < ${addParam(cursorSeq)}::bigint`)
    }

    const limitParam = addParam(limit + 1)
    const outerWhere = outerConds.length > 0 ? `WHERE ${outerConds.join(' AND ')}` : ''

    const listSql = `
      WITH run_agg AS (
        SELECT
          e.run_id,
          MIN(e.thread_id) AS thread_id,
          MIN(e.seq) AS first_seq,
          MIN(e.created_at) AS started_at,
          MAX(e.created_at) FILTER (WHERE e.kind = 'run_ended') AS ended_at,
          MAX(e.payload->>'runKind') FILTER (WHERE e.kind = 'run_started') AS run_kind,
          MAX(e.payload->>'sectionId') FILTER (WHERE e.kind = 'run_started') AS section_id,
          MAX(e.payload->>'sectionTitle') FILTER (WHERE e.kind = 'run_started') AS section_title,
          (ARRAY_AGG(e.payload->>'outcome' ORDER BY e.seq DESC) FILTER (WHERE e.kind = 'run_ended'))[1] AS outcome,
          (ARRAY_AGG(e.payload->>'summary' ORDER BY e.seq DESC) FILTER (WHERE e.kind = 'run_ended'))[1] AS summary,
          COUNT(*)::int AS step_count,
          COUNT(*) FILTER (WHERE e.kind = 'tool_call')::int AS tool_call_count,
          COUNT(*) FILTER (
            WHERE (e.kind = 'tool_call' AND (e.payload->>'ok') = 'false')
               OR (e.kind = 'note' AND (e.payload->>'level') = 'err')
               OR (e.kind = 'run_ended' AND (e.payload->>'outcome') IN ('failed', 'interrupted'))
          )::int AS error_count,
          ARRAY_AGG(DISTINCT e.ai_run_id) FILTER (WHERE e.ai_run_id IS NOT NULL) AS ai_run_ids
        FROM agent_events e
        JOIN agent_threads t ON t.id = e.thread_id
        JOIN courses c ON c.id = t.course_id
        WHERE ${baseConds.join(' AND ')}
        GROUP BY e.run_id
      ),
      enriched AS (
        SELECT
          r.*,
          t.course_id,
          c.title AS course_title,
          CASE
            WHEN r.section_id IS NOT NULL THEN 'section'
            WHEN COALESCE(r.run_kind, t.phase) = 'plan' THEN 'plan_chat'
            ELSE 'prod_chat'
          END AS lane,
          CASE
            WHEN r.outcome IS NULL THEN 'running'
            WHEN r.outcome = 'completed' THEN 'done'
            WHEN r.outcome = 'suspended' THEN 'waiting'
            WHEN r.outcome = 'stopped' THEN 'stopped'
            ELSE 'failed'
          END AS status
        FROM run_agg r
        JOIN agent_threads t ON t.id = r.thread_id
        JOIN courses c ON c.id = t.course_id
      )
      SELECT
        e.run_id, e.thread_id, e.course_id, e.course_title, e.lane,
        e.section_id, e.section_title, e.status, e.outcome, e.summary,
        e.first_seq::text AS first_seq, e.started_at, e.ended_at,
        e.step_count, e.tool_call_count, e.error_count,
        COALESCE(a.model_call_count, 0)::int AS model_call_count,
        COALESCE(a.tokens_in, 0) AS tokens_in,
        COALESCE(a.tokens_out, 0) AS tokens_out,
        COALESCE(a.tokens_cached, 0) AS tokens_cached,
        COALESCE(a.tokens_reasoning, 0) AS tokens_reasoning
      FROM enriched e
      LEFT JOIN LATERAL (
        SELECT
          COUNT(*)::int AS model_call_count,
          COALESCE(SUM(COALESCE(ar.tokens_in, 0)), 0) AS tokens_in,
          COALESCE(SUM(COALESCE(ar.tokens_out, 0)), 0) AS tokens_out,
          COALESCE(SUM(COALESCE(ar.tokens_cached, 0)), 0) AS tokens_cached,
          COALESCE(SUM(COALESCE(ar.tokens_reasoning, 0)), 0) AS tokens_reasoning
        FROM ai_runs ar
        WHERE e.ai_run_ids IS NOT NULL AND ar.id = ANY(e.ai_run_ids)
      ) a ON true
      ${outerWhere}
      ORDER BY e.first_seq DESC
      LIMIT ${limitParam}`

    // 课程下拉候选只受角色约束，不随当前 courseId/lane/status 筛选收缩。
    const courseValues: unknown[] = []
    const courseOwnerFilter =
      actor.role === 'producer' ? `AND c.owner_id = $${courseValues.push(actor.id)}` : ''
    const coursesSql = `
      SELECT DISTINCT c.id AS course_id, c.title AS course_title
      FROM agent_events e
      JOIN agent_threads t ON t.id = e.thread_id
      JOIN courses c ON c.id = t.course_id
      WHERE e.run_id IS NOT NULL ${courseOwnerFilter}
      ORDER BY c.title ASC`

    const listRes = await client.query<RunAggRow>(listSql, values)
    const coursesRes = await client.query<{ course_id: string; course_title: string }>(
      coursesSql,
      courseValues,
    )

    const hasMore = listRes.rows.length > limit
    const slice = hasMore ? listRes.rows.slice(0, limit) : listRes.rows
    const nextCursor = hasMore ? (slice[slice.length - 1]?.first_seq ?? null) : null

    return {
      items: slice.map(summaryFromAgg),
      nextCursor,
      courses: coursesRes.rows.map((r) => ({ courseId: r.course_id, courseTitle: r.course_title })),
    }
  })
}

type EventDetailRow = pg.QueryResultRow & {
  seq: string
  thread_id: string
  kind: string
  payload: Record<string, unknown>
  ai_run_id: string | null
  created_at: Date
  course_id: string
  course_title: string
  course_owner_id: string
  thread_phase: string
}

type TraceRow = pg.QueryResultRow & {
  call_id: string
  args: Record<string, unknown>
  result: string | null
  ok: boolean
  latency_ms: number | null
  truncated: boolean
  ai_run_id: string | null
}

type AiRunMetaRow = pg.QueryResultRow & {
  id: string
  model: string | null
  provider: string | null
  task_key: string
  status: string
  tokens_in: number | null
  tokens_out: number | null
  tokens_cached: number | null
  tokens_reasoning: number | null
  latency_ms: number | null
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
    const { rows: events } = await client.query<EventDetailRow>(
      `SELECT
         e.seq::text AS seq, e.thread_id, e.kind, e.payload, e.ai_run_id, e.created_at,
         t.course_id, c.title AS course_title, c.owner_id AS course_owner_id, t.phase AS thread_phase
       FROM agent_events e
       JOIN agent_threads t ON t.id = e.thread_id
       JOIN courses c ON c.id = t.course_id
       WHERE e.run_id = $1
       ORDER BY e.seq ASC`,
      [runId],
    )
    const first = events[0]
    if (!first) throw notFound('找不到该次 Agent 运行记录')
    if (actor.role === 'producer' && first.course_owner_id !== actor.id) {
      throw forbidden('无权查看他人课程的运行记录')
    }

    const { rows: traces } = await client.query<TraceRow>(
      `SELECT call_id, args, result, ok, latency_ms, truncated, ai_run_id
       FROM agent_tool_traces
       WHERE run_id = $1
       ORDER BY created_at ASC`,
      [runId],
    )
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
      const { rows: aiRows } = await client.query<AiRunMetaRow>(
        `SELECT id, model, provider, task_key, status,
                tokens_in, tokens_out, tokens_cached, tokens_reasoning, latency_ms
         FROM ai_runs
         WHERE id = ANY($1::text[])`,
        [[...aiRunIds]],
      )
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
