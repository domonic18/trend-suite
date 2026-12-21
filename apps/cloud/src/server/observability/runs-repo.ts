import 'server-only'
import type pg from 'pg'
import type { AgentRunLane, AgentRunStatus, AgentRunsQueryParams, SessionUser } from '@trend-suite/contracts'

/**
 * Agent 运行诊断的落库查询（observability 域的 repo 层）：
 * `agent_events` / `agent_tool_traces` / `ai_runs` 的 SQL 与行类型。
 * 游标校验、视图组装（步骤/轨迹合并）与权限语义在 runs.ts（service 层）。
 * 各查询均要求调用方传入事务 client（service 层 withTransaction 内一次快照）。
 */

export type RunAggRow = pg.QueryResultRow & {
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

/**
 * 顶层运行单元聚合（arch：以 agent_events.run_id 分组）+ 课程属主过滤 +
 * 车道/状态/游标过滤。producer 附加 `c.owner_id = 本人`（fail-closed）。
 */
export async function listRunAggRows(
  client: pg.PoolClient,
  input: { actor: SessionUser; params: AgentRunsQueryParams; cursorSeq: string | null; limit: number },
): Promise<RunAggRow[]> {
  const { actor, params, cursorSeq, limit } = input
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

  const limitParam = addParam(limit)
  const outerWhere = outerConds.length > 0 ? `WHERE ${outerConds.join(' AND ')}` : ''

  const { rows } = await client.query<RunAggRow>(
    `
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
      LIMIT ${limitParam}`,
    values,
  )
  return rows
}

/** 课程下拉候选：只受角色约束，不随当前 courseId/lane/status 筛选收缩。 */
export async function listRunCourseOptions(
  client: pg.PoolClient,
  actor: SessionUser,
): Promise<{ course_id: string; course_title: string }[]> {
  const courseValues: unknown[] = []
  const courseOwnerFilter =
    actor.role === 'producer' ? `AND c.owner_id = $${courseValues.push(actor.id)}` : ''
  const { rows } = await client.query<{ course_id: string; course_title: string }>(
    `
      SELECT DISTINCT c.id AS course_id, c.title AS course_title
      FROM agent_events e
      JOIN agent_threads t ON t.id = e.thread_id
      JOIN courses c ON c.id = t.course_id
      WHERE e.run_id IS NOT NULL ${courseOwnerFilter}
      ORDER BY c.title ASC`,
    courseValues,
  )
  return rows
}

export type EventDetailRow = pg.QueryResultRow & {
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

export type TraceRow = pg.QueryResultRow & {
  call_id: string
  args: Record<string, unknown>
  result: string | null
  ok: boolean
  latency_ms: number | null
  truncated: boolean
  ai_run_id: string | null
}

export type AiRunMetaRow = pg.QueryResultRow & {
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

export async function listRunEvents(client: pg.PoolClient, runId: string): Promise<EventDetailRow[]> {
  const { rows } = await client.query<EventDetailRow>(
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
  return rows
}

export async function listRunToolTraces(client: pg.PoolClient, runId: string): Promise<TraceRow[]> {
  const { rows } = await client.query<TraceRow>(
    `SELECT call_id, args, result, ok, latency_ms, truncated, ai_run_id
     FROM agent_tool_traces
     WHERE run_id = $1
     ORDER BY created_at ASC`,
    [runId],
  )
  return rows
}

export async function findAiRunMetaRows(client: pg.PoolClient, ids: string[]): Promise<AiRunMetaRow[]> {
  const { rows } = await client.query<AiRunMetaRow>(
    `SELECT id, model, provider, task_key, status,
            tokens_in, tokens_out, tokens_cached, tokens_reasoning, latency_ms
     FROM ai_runs
     WHERE id = ANY($1::text[])`,
    [ids],
  )
  return rows
}
