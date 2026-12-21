import { z } from 'zod'

/**
 * 运行统计契约（运营台需求 §6）：以 `ai_runs` / `ai_usage_events` 账本为唯一真源的
 * Token 消耗分析。缓存与思考 Token 是输入/输出总量的**细分**（组成部分，不重复计入总量）；
 * 只做 Token 维度，不做单价与金额核算。
 */

export const usageSources = ['cloud', 'producer', 'student_qa'] as const

/** 调用来源的教师口径标签（服务端 CSV 聚合与浏览器筛选项共用一份）。 */
export const USAGE_SOURCE_LABELS: Record<(typeof usageSources)[number], string> = {
  cloud: '云端任务',
  producer: '教师生产',
  student_qa: '学员问答',
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/** Asia/Shanghai 的「今天」（UTC+8 无夏令时，固定偏移即可）。 */
export function shanghaiToday(now = new Date()): string {
  const shifted = new Date(now.getTime() + 8 * 60 * 60 * 1000)
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}`
}

export function shiftDay(day: string, delta: number): string {
  const [y, m, d] = day.split('-').map(Number)
  const date = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1))
  date.setUTCDate(date.getUTCDate() + delta)
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`
}

const dayPattern = /^\d{4}-\d{2}-\d{2}$/

/** 省略 from/to 时服务端默认近 30 天（Asia/Shanghai 自然日，含首尾）。 */
export const usageQueryParams = z.object({
  from: z.string().regex(dayPattern).optional(),
  to: z.string().regex(dayPattern).optional(),
  courseId: z.string().min(1).optional(),
  taskKey: z.string().min(1).optional(),
  model: z.string().min(1).optional(),
  source: z.enum(usageSources).optional(),
  status: z.enum(['running', 'succeeded', 'failed']).optional(),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(25),
})

export type UsageQueryParams = z.input<typeof usageQueryParams>

export const usageSummaryView = z.object({
  totalCalls: z.number().int().min(0),
  succeededCalls: z.number().int().min(0),
  failedCalls: z.number().int().min(0),
  tokensIn: z.number().int().min(0),
  tokensOut: z.number().int().min(0),
  tokensCached: z.number().int().min(0),
  tokensReasoning: z.number().int().min(0),
  totalTokens: z.number().int().min(0),
  imageCount: z.number().int().min(0),
  asrCalls: z.number().int().min(0),
  p50LatencyMs: z.number().int().min(0).nullable(),
  p95LatencyMs: z.number().int().min(0).nullable(),
  /** `AI_TOKEN_BUDGET_DAILY` 未配置（0/缺省）时为 null，前端显示「未设上限」。 */
  dailyBudgetTokens: z.number().int().min(0).nullable(),
  /** 当日（Asia/Shanghai）生产端已用 Token，口径与预算硬停一致。 */
  todayUsedTokens: z.number().int().min(0),
})

export type UsageSummaryView = z.infer<typeof usageSummaryView>

export const usageDailyBucketView = z.object({
  date: z.string().regex(dayPattern),
  calls: z.number().int().min(0),
  failedCalls: z.number().int().min(0),
  tokensIn: z.number().int().min(0),
  tokensOut: z.number().int().min(0),
  tokensCached: z.number().int().min(0),
  tokensReasoning: z.number().int().min(0),
})

export type UsageDailyBucketView = z.infer<typeof usageDailyBucketView>

/** 按模型 / 任务阶段 / 来源的拆解行（label 由服务端给中文口径）。 */
export const usageBreakdownRowView = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  calls: z.number().int().min(0),
  failedCalls: z.number().int().min(0),
  tokensIn: z.number().int().min(0),
  tokensOut: z.number().int().min(0),
  tokensCached: z.number().int().min(0),
  tokensReasoning: z.number().int().min(0),
  totalTokens: z.number().int().min(0),
  avgLatencyMs: z.number().int().min(0).nullable(),
})

export type UsageBreakdownRowView = z.infer<typeof usageBreakdownRowView>

export const usageCourseRowView = z.object({
  courseId: z.string().min(1),
  courseTitle: z.string().min(1),
  calls: z.number().int().min(0),
  totalTokens: z.number().int().min(0),
  tokensIn: z.number().int().min(0),
  tokensOut: z.number().int().min(0),
  failedCalls: z.number().int().min(0),
})

export type UsageCourseRowView = z.infer<typeof usageCourseRowView>

/** 明细台账单行：`courseId` 为 null 表示无课程归属（旧数据或全局调用）。 */
export const usageCallRowView = z.object({
  id: z.string().min(1),
  createdAt: z.string().min(1),
  source: z.enum(usageSources),
  taskKey: z.string().min(1),
  refType: z.string().min(1),
  refId: z.string().min(1),
  courseId: z.string().nullable(),
  courseTitle: z.string().nullable(),
  actorName: z.string().nullable(),
  model: z.string().min(1),
  provider: z.string().min(1),
  status: z.enum(['running', 'succeeded', 'failed']),
  tokensIn: z.number().int().min(0).nullable(),
  tokensOut: z.number().int().min(0).nullable(),
  tokensCached: z.number().int().min(0).nullable(),
  tokensReasoning: z.number().int().min(0).nullable(),
  latencyMs: z.number().int().min(0).nullable(),
  /** 关联的 Agent 运行 ID（agent_events.ai_run_id 反查，供运行统计页直达诊断页）。 */
  agentRunId: z.string().min(1).nullable().default(null),
})

export type UsageCallRowView = z.infer<typeof usageCallRowView>

export const usageFiltersView = z.object({
  courses: z.array(
    z.object({
      courseId: z.string().min(1),
      courseTitle: z.string().min(1),
    }),
  ),
  models: z.array(z.string()),
  taskKeys: z.array(z.string()),
})

export type UsageFiltersView = z.infer<typeof usageFiltersView>

export const usageReportResponse = z.object({
  /** 服务端解析后的实际统计区间（自然日，含首尾）。 */
  from: z.string().regex(dayPattern),
  to: z.string().regex(dayPattern),
  summary: usageSummaryView,
  daily: z.array(usageDailyBucketView),
  byModel: z.array(usageBreakdownRowView),
  byTask: z.array(usageBreakdownRowView),
  bySource: z.array(usageBreakdownRowView),
  byCourse: z.array(usageCourseRowView),
  filters: usageFiltersView,
  items: z.array(usageCallRowView),
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1),
  total: z.number().int().min(0),
})

export type UsageReportResponse = z.infer<typeof usageReportResponse>

// ---------------------------------------------------------------- Agent 运行过程可视化诊断（运营台需求 §7）

export const agentRunLanes = ['plan_chat', 'prod_chat', 'section'] as const
export type AgentRunLane = (typeof agentRunLanes)[number]

export const agentRunStatuses = ['running', 'done', 'failed', 'waiting', 'stopped'] as const
export type AgentRunStatus = (typeof agentRunStatuses)[number]

export const agentTraceStepGroups = ['thinking', 'model', 'tool', 'message', 'question', 'system'] as const
export type AgentTraceStepGroup = (typeof agentTraceStepGroups)[number]

export const agentTraceStepStatuses = ['ok', 'err', 'running', 'info'] as const
export type AgentTraceStepStatus = (typeof agentTraceStepStatuses)[number]

export const agentRunsQueryParams = z.object({
  courseId: z.string().min(1).optional(),
  lane: z.enum(agentRunLanes).optional(),
  status: z.enum(agentRunStatuses).optional(),
  cursor: z.string().min(1).optional(),
  limit: z.number().int().min(1).max(100).default(30),
})

export type AgentRunsQueryParams = z.input<typeof agentRunsQueryParams>

export const agentRunSummaryView = z.object({
  runId: z.string().min(1),
  threadId: z.string().min(1),
  courseId: z.string().min(1),
  courseTitle: z.string().min(1),
  lane: z.enum(agentRunLanes),
  sectionId: z.string().nullable(),
  sectionTitle: z.string().nullable(),
  status: z.enum(agentRunStatuses),
  outcome: z.string().nullable(),
  startedAt: z.string().min(1),
  endedAt: z.string().nullable(),
  durationMs: z.number().int().min(0).nullable(),
  stepCount: z.number().int().min(0),
  toolCallCount: z.number().int().min(0),
  errorCount: z.number().int().min(0),
  modelCallCount: z.number().int().min(0),
  totalTokensIn: z.number().int().min(0),
  totalTokensOut: z.number().int().min(0),
  totalTokensCached: z.number().int().min(0),
  totalTokensReasoning: z.number().int().min(0),
  summary: z.string().nullable(),
})

export type AgentRunSummaryView = z.infer<typeof agentRunSummaryView>

export const agentRunListResponse = z.object({
  items: z.array(agentRunSummaryView),
  nextCursor: z.string().nullable(),
  courses: z.array(
    z.object({
      courseId: z.string().min(1),
      courseTitle: z.string().min(1),
    }),
  ),
})

export type AgentRunListResponse = z.infer<typeof agentRunListResponse>

export const agentTraceModelMetaView = z.object({
  aiRunId: z.string().min(1),
  model: z.string().min(1),
  provider: z.string().min(1),
  taskKey: z.string().min(1),
  status: z.enum(['running', 'succeeded', 'failed']),
  tokensIn: z.number().int().min(0).nullable(),
  tokensOut: z.number().int().min(0).nullable(),
  tokensCached: z.number().int().min(0).nullable(),
  tokensReasoning: z.number().int().min(0).nullable(),
  latencyMs: z.number().int().min(0).nullable(),
})

export type AgentTraceModelMetaView = z.infer<typeof agentTraceModelMetaView>

export const agentTraceStepView = z.object({
  seq: z.number().int().min(1),
  time: z.string().min(1),
  group: z.enum(agentTraceStepGroups),
  kind: z.string().min(1),
  label: z.string().min(1),
  toolName: z.string().nullable(),
  callId: z.string().nullable(),
  aiRunId: z.string().nullable(),
  status: z.enum(agentTraceStepStatuses),
  durationMs: z.number().int().min(0).nullable(),
  snippet: z.string(),
  modelMeta: agentTraceModelMetaView.nullable(),
  args: z.unknown().optional(),
  result: z.string().nullable().optional(),
  text: z.string().nullable().optional(),
  truncated: z.boolean().optional(),
})

export type AgentTraceStepView = z.infer<typeof agentTraceStepView>

export const agentRunTraceResponse = z.object({
  run: agentRunSummaryView,
  steps: z.array(agentTraceStepView),
})

export type AgentRunTraceResponse = z.infer<typeof agentRunTraceResponse>
