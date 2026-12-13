import 'server-only'
import type pg from 'pg'
import type { SessionUser, UsageQueryParams, UsageReportResponse } from '@trend-suite/contracts'
import { withTransaction } from '@/server/lib/db'
import { TASK_SLOTS } from '@/server/models/service'

/**
 * 运行统计（运营台需求 §6）：`ai_runs` / `ai_usage_events` 账本的只读聚合。
 * 口径钉死三条——
 *   1. 自然日一律 Asia/Shanghai 切分（空日补零）；「当日预算消耗」例外，
 *      与预算硬停（channel.ts assertProducerBudget 的 date_trunc）同一口径，
 *      否则进度条与真实拦截点对不上。
 *   2. tokens_cached / tokens_reasoning 是 tokens_in / tokens_out 的细分，
 *      只做拆解展示，totalTokens 不重复计入。
 *   3. producer 强制只看本人课程的调用（fail-closed：无课程归属的行也不给看）。
 */

const SOURCE_LABELS: Record<string, string> = {
  cloud: '云端任务',
  producer: '教师生产',
  student_qa: '学员问答',
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

/** Asia/Shanghai 的「今天」（UTC+8 无夏令时，固定偏移即可）。 */
export function shanghaiToday(now = new Date()): string {
  const shifted = new Date(now.getTime() + 8 * 60 * 60 * 1000)
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`
}

function shiftDay(day: string, delta: number): string {
  const [y, m, d] = day.split('-').map(Number)
  const date = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1))
  date.setUTCDate(date.getUTCDate() + delta)
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`
}

export function resolveRange(params: UsageQueryParams): { from: string; to: string } {
  const to = params.to ?? shanghaiToday()
  const from = params.from ?? shiftDay(to, -29)
  return { from, to }
}

type Scope = {
  whereSql: string
  values: unknown[]
}

/**
 * 聚合过滤条件：区间（Asia/Shanghai 自然日含首尾）+ 可选维度 + 角色范围。
 * producer 附加 `course_id IN (本人课程)`——NULL course_id 的行被 IN 自然排除。
 */
function buildScope(actor: SessionUser, params: UsageQueryParams, range: { from: string; to: string }): Scope {
  const conditions = [
    `r.created_at >= ($1::date)::timestamp AT TIME ZONE 'Asia/Shanghai'`,
    `r.created_at <  ($2::date + 1)::timestamp AT TIME ZONE 'Asia/Shanghai'`,
  ]
  const values: unknown[] = [range.from, range.to]
  const add = (sql: string, value: unknown): void => {
    values.push(value)
    conditions.push(sql.replace('?', `$${values.length}`))
  }
  if (params.courseId) add(`r.course_id = ?`, params.courseId)
  if (params.taskKey) add(`r.task_key = ?`, params.taskKey)
  if (params.model) add(`r.model = ?`, params.model)
  if (params.source) add(`r.source = ?`, params.source)
  if (params.status) add(`r.status = ?`, params.status)
  if (actor.role === 'producer') {
    values.push(actor.id)
    conditions.push(
      `r.course_id IN (SELECT id FROM courses WHERE owner_id = $${values.length})`,
    )
  }
  return { whereSql: conditions.join(' AND '), values }
}

type SummaryRow = pg.QueryResultRow & {
  total_calls: number
  succeeded_calls: number
  failed_calls: number
  tokens_in: string
  tokens_out: string
  tokens_cached: string
  tokens_reasoning: string
  p50: number | string | null
  p95: number | string | null
}

type BreakdownRow = pg.QueryResultRow & {
  key: string
  calls: number
  failed_calls: number
  tokens_in: string
  tokens_out: string
  tokens_cached: string
  tokens_reasoning: string
  avg_latency: number | string | null
}

function breakdownOf(row: BreakdownRow, label: string): UsageReportResponse['byModel'][number] {
  const tokensIn = Number(row.tokens_in)
  const tokensOut = Number(row.tokens_out)
  return {
    key: row.key,
    label,
    calls: row.calls,
    failedCalls: row.failed_calls,
    tokensIn,
    tokensOut,
    tokensCached: Number(row.tokens_cached),
    tokensReasoning: Number(row.tokens_reasoning),
    totalTokens: tokensIn + tokensOut,
    avgLatencyMs: row.avg_latency === null ? null : Math.round(Number(row.avg_latency)),
  }
}

const BREAKDOWN_SELECT = `
  COALESCE(SUM(COALESCE(r.tokens_in, 0)), 0) AS tokens_in,
  COALESCE(SUM(COALESCE(r.tokens_out, 0)), 0) AS tokens_out,
  COALESCE(SUM(COALESCE(r.tokens_cached, 0)), 0) AS tokens_cached,
  COALESCE(SUM(COALESCE(r.tokens_reasoning, 0)), 0) AS tokens_reasoning,
  COUNT(*)::int AS calls,
  COUNT(*) FILTER (WHERE r.status = 'failed')::int AS failed_calls,
  AVG(r.latency_ms) AS avg_latency`

async function summaryOf(client: pg.PoolClient, scope: Scope): Promise<UsageReportResponse['summary']> {
  const { rows } = await client.query<SummaryRow>(
    `SELECT
       COUNT(*)::int AS total_calls,
       COUNT(*) FILTER (WHERE r.status = 'succeeded')::int AS succeeded_calls,
       COUNT(*) FILTER (WHERE r.status = 'failed')::int AS failed_calls,
       ${BREAKDOWN_SELECT},
       percentile_cont(0.5) WITHIN GROUP (ORDER BY r.latency_ms) AS p50,
       percentile_cont(0.95) WITHIN GROUP (ORDER BY r.latency_ms) AS p95
     FROM ai_runs r
     WHERE ${scope.whereSql}`,
    scope.values,
  )
  const events = await eventsCountOf(client, scope)
  const row = rows[0]
  if (!row) throw new Error('usage summary 为空')
  return {
    totalCalls: row.total_calls,
    succeededCalls: row.succeeded_calls,
    failedCalls: row.failed_calls,
    tokensIn: Number(row.tokens_in),
    tokensOut: Number(row.tokens_out),
    tokensCached: Number(row.tokens_cached),
    tokensReasoning: Number(row.tokens_reasoning),
    totalTokens: Number(row.tokens_in) + Number(row.tokens_out),
    imageCount: events.imageCount,
    asrCalls: events.asrCalls,
    p50LatencyMs: row.p50 === null ? null : Math.round(Number(row.p50)),
    p95LatencyMs: row.p95 === null ? null : Math.round(Number(row.p95)),
    dailyBudgetTokens: null,
    todayUsedTokens: 0,
  }
}

/** 图片 / ASR 计量事件计数（与调用明细同一筛选口径）。 */
async function eventsCountOf(
  client: pg.PoolClient,
  scope: Scope,
): Promise<{ imageCount: number; asrCalls: number }> {
  const { rows } = await client.query<pg.QueryResultRow & { image_count: number; asr_calls: number }>(
    `SELECT COUNT(*) FILTER (WHERE e.kind = 'images')::int AS image_count,
            COUNT(*) FILTER (WHERE e.kind = 'asr')::int AS asr_calls
     FROM ai_usage_events e
     JOIN ai_runs r ON r.id = e.run_id
     WHERE ${scope.whereSql}`,
    scope.values,
  )
  return { imageCount: rows[0]?.image_count ?? 0, asrCalls: rows[0]?.asr_calls ?? 0 }
}

/** 当日生产端已用 Token——与预算硬停（assertProducerBudget）同一 SQL 口径。 */
async function todayUsageOf(client: pg.PoolClient): Promise<number> {
  const { rows } = await client.query<{ total: string }>(
    `SELECT COALESCE(SUM(COALESCE(e.tokens_in, 0) + COALESCE(e.tokens_out, 0)), 0) AS total
     FROM ai_usage_events e
     JOIN ai_runs r ON r.id = e.run_id
     WHERE r.source = 'producer' AND r.created_at >= date_trunc('day', now())`,
  )
  return Number(rows[0]?.total ?? 0)
}

async function dailyOf(client: pg.PoolClient, scope: Scope): Promise<UsageReportResponse['daily']> {
  const { rows } = await client.query<
    pg.QueryResultRow & {
      day: string
      calls: number
      failed_calls: number
      tokens_in: string
      tokens_out: string
      tokens_cached: string
      tokens_reasoning: string
    }
  >(
    `SELECT to_char(r.created_at AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM-DD') AS day,
       ${BREAKDOWN_SELECT}
     FROM ai_runs r
     WHERE ${scope.whereSql}
     GROUP BY 1
     ORDER BY 1`,
    scope.values,
  )
  const byDay = new Map(rows.map((row) => [row.day, row]))
  const out: UsageReportResponse['daily'] = []
  let cursor = scope.values[0] as string
  const end = scope.values[1] as string
  while (cursor <= end) {
    const row = byDay.get(cursor)
    out.push({
      date: cursor,
      calls: row?.calls ?? 0,
      failedCalls: row?.failed_calls ?? 0,
      tokensIn: Number(row?.tokens_in ?? 0),
      tokensOut: Number(row?.tokens_out ?? 0),
      tokensCached: Number(row?.tokens_cached ?? 0),
      tokensReasoning: Number(row?.tokens_reasoning ?? 0),
    })
    cursor = shiftDay(cursor, 1)
  }
  return out
}

async function breakdownBy(
  client: pg.PoolClient,
  scope: Scope,
  groupExpr: string,
): Promise<BreakdownRow[]> {
  const { rows } = await client.query<BreakdownRow>(
    `SELECT ${groupExpr} AS key, ${BREAKDOWN_SELECT}
     FROM ai_runs r
     WHERE ${scope.whereSql}
     GROUP BY 1
     ORDER BY SUM(COALESCE(r.tokens_in, 0)) + SUM(COALESCE(r.tokens_out, 0)) DESC, key`,
    scope.values,
  )
  return rows
}

type CourseRow = pg.QueryResultRow & {
  course_id: string
  course_title: string
  calls: number
  failed_calls: number
  tokens_in: string
  tokens_out: string
}

async function byCourseOf(client: pg.PoolClient, scope: Scope): Promise<UsageReportResponse['byCourse']> {
  const { rows } = await client.query<CourseRow>(
    `SELECT r.course_id, c.title AS course_title, ${BREAKDOWN_SELECT}
     FROM ai_runs r
     JOIN courses c ON c.id = r.course_id
     WHERE ${scope.whereSql}
     GROUP BY r.course_id, c.title
     ORDER BY SUM(COALESCE(r.tokens_in, 0)) + SUM(COALESCE(r.tokens_out, 0)) DESC
     LIMIT 50`,
    scope.values,
  )
  return rows.map((row) => ({
    courseId: row.course_id,
    courseTitle: row.course_title,
    calls: row.calls,
    failedCalls: row.failed_calls,
    tokensIn: Number(row.tokens_in),
    tokensOut: Number(row.tokens_out),
    totalTokens: Number(row.tokens_in) + Number(row.tokens_out),
  }))
}

async function filtersOf(client: pg.PoolClient, scope: Scope): Promise<UsageReportResponse['filters']> {
  const { rows } = await client.query<
    pg.QueryResultRow & {
      course_id: string | null
      course_title: string | null
      model: string | null
      task_key: string
    }
  >(
    `SELECT DISTINCT r.course_id, c.title AS course_title, r.model, r.task_key
     FROM ai_runs r
     LEFT JOIN courses c ON c.id = r.course_id
     WHERE ${scope.whereSql}
     ORDER BY r.task_key, r.model`,
    scope.values,
  )
  const courses = new Map<string, string>()
  const models = new Set<string>()
  const taskKeys = new Set<string>()
  for (const row of rows) {
    if (row.course_id && row.course_title) courses.set(row.course_id, row.course_title)
    if (row.model) models.add(row.model)
    taskKeys.add(row.task_key)
  }
  return {
    courses: [...courses].map(([courseId, courseTitle]) => ({ courseId, courseTitle })),
    models: [...models].sort(),
    taskKeys: [...taskKeys].sort(),
  }
}

type ItemRow = pg.QueryResultRow & {
  id: string
  created_at: Date
  source: string
  task_key: string
  ref_type: string
  ref_id: string
  course_id: string | null
  course_title: string | null
  actor_name: string | null
  model: string | null
  provider: string | null
  status: string
  tokens_in: number | null
  tokens_out: number | null
  tokens_cached: number | null
  tokens_reasoning: number | null
  latency_ms: number | null
  agent_run_id: string | null
}

const ITEM_SELECT = `
  r.id, r.created_at, r.source, r.task_key, r.ref_type, r.ref_id,
  r.course_id, c.title AS course_title,
  COALESCE(u.display_name, u.username) AS actor_name,
  r.model, r.provider, r.status,
  r.tokens_in, r.tokens_out, r.tokens_cached, r.tokens_reasoning, r.latency_ms,
  (SELECT ae.run_id FROM agent_events ae
   WHERE ae.ai_run_id = r.id AND ae.run_id IS NOT NULL
   ORDER BY ae.seq ASC LIMIT 1) AS agent_run_id
FROM ai_runs r
LEFT JOIN courses c ON c.id = r.course_id
LEFT JOIN users u ON u.id = r.actor_id`

function itemOf(row: ItemRow): UsageReportResponse['items'][number] {
  return {
    id: row.id,
    createdAt: new Date(row.created_at).toISOString(),
    source: row.source as UsageReportResponse['items'][number]['source'],
    taskKey: row.task_key,
    refType: row.ref_type,
    refId: row.ref_id,
    courseId: row.course_id,
    courseTitle: row.course_title,
    actorName: row.actor_name,
    model: row.model ?? '—',
    provider: row.provider ?? '—',
    status: row.status as UsageReportResponse['items'][number]['status'],
    tokensIn: row.tokens_in,
    tokensOut: row.tokens_out,
    tokensCached: row.tokens_cached,
    tokensReasoning: row.tokens_reasoning,
    latencyMs: row.latency_ms,
    agentRunId: row.agent_run_id,
  }
}

async function itemsOf(
  client: pg.PoolClient,
  scope: Scope,
  page: number,
  pageSize: number,
): Promise<{ items: UsageReportResponse['items']; total: number }> {
  const { rows: countRows } = await client.query<{ total: number }>(
    `SELECT COUNT(*)::int AS total FROM ai_runs r WHERE ${scope.whereSql}`,
    scope.values,
  )
  const total = countRows[0]?.total ?? 0
  const values = [...scope.values, pageSize, (page - 1) * pageSize]
  const { rows } = await client.query<ItemRow>(
    `SELECT ${ITEM_SELECT}
     WHERE ${scope.whereSql}
     ORDER BY r.created_at DESC
     LIMIT $${values.length - 1} OFFSET $${values.length}`,
    values,
  )
  return { items: rows.map(itemOf), total }
}

function taskLabel(taskKey: string): string {
  return TASK_SLOTS.find((slot) => slot.task === taskKey)?.label ?? taskKey
}

export async function getUsageReport(
  actor: SessionUser,
  params: UsageQueryParams,
): Promise<UsageReportResponse> {
  const range = resolveRange(params)
  const pageNum = params.page ?? 1
  const pageSize = params.pageSize ?? 25
  return withTransaction(async (client) => {
    const scope = buildScope(actor, params, range)
    // 筛选下拉候选只受时间区间与角色约束，选中单个课程/模型后仍可直接切到其他项。
    const filterScope = buildScope(actor, { page: 1, pageSize: 25 }, range)
    const [summary, daily, byModel, byTask, bySource, byCourse, filters, page] = await Promise.all([
      summaryOf(client, scope),
      dailyOf(client, scope),
      breakdownBy(client, scope, `COALESCE(r.model, '—')`),
      breakdownBy(client, scope, 'r.task_key'),
      breakdownBy(client, scope, 'r.source'),
      byCourseOf(client, scope),
      filtersOf(client, filterScope),
      itemsOf(client, scope, pageNum, pageSize),
    ])
    const budget = Number(process.env.AI_TOKEN_BUDGET_DAILY ?? 0)
    summary.dailyBudgetTokens = Number.isFinite(budget) && budget > 0 ? budget : null
    summary.todayUsedTokens = await todayUsageOf(client)
    return {
      from: range.from,
      to: range.to,
      summary,
      daily,
      byModel: byModel.map((row) => breakdownOf(row, row.key)),
      byTask: byTask.map((row) => breakdownOf(row, taskLabel(row.key))),
      bySource: bySource.map((row) => breakdownOf(row, SOURCE_LABELS[row.key] ?? row.key)),
      byCourse,
      filters,
      items: page.items,
      page: pageNum,
      pageSize,
      total: page.total,
    }
  })
}

/** CSV 导出：当前筛选条件的全集明细（不分页），UTF-8 BOM 头保证 Excel 直接可读。 */
export async function getUsageCsv(actor: SessionUser, params: UsageQueryParams): Promise<string> {
  const range = resolveRange(params)
  const scope = buildScope(actor, params, range)
  return withTransaction(async (client) => {
    const { rows } = await client.query<ItemRow>(
      `SELECT ${ITEM_SELECT}
       WHERE ${scope.whereSql}
       ORDER BY r.created_at DESC
       LIMIT 10000`,
      scope.values,
    )
    const header = '时间,来源,任务阶段,课程,操作者,模型,厂商,状态,输入Token,输出Token,缓存命中,思考,耗时ms'
    const esc = (value: string): string => {
      const s = value.replace(/"/g, '""')
      return /[",\n]/.test(s) ? `"${s}"` : s
    }
    const lines = rows.map((raw) => {
      const row = itemOf(raw)
      return [
        row.createdAt,
        SOURCE_LABELS[row.source] ?? row.source,
        taskLabel(row.taskKey),
        row.courseTitle ?? '',
        row.actorName ?? '',
        row.model,
        row.provider,
        row.status,
        row.tokensIn ?? '',
        row.tokensOut ?? '',
        row.tokensCached ?? '',
        row.tokensReasoning ?? '',
        row.latencyMs ?? '',
      ]
        .map((cell) => esc(String(cell)))
        .join(',')
    })
    return `﻿${[header, ...lines].join('\r\n')}`
  })
}
