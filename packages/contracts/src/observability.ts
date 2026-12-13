import { z } from 'zod'

/**
 * 运行统计契约（运营台需求 §6）：以 `ai_runs` / `ai_usage_events` 账本为唯一真源的
 * Token 消耗分析。缓存与思考 Token 是输入/输出总量的**细分**（组成部分，不重复计入总量）；
 * 只做 Token 维度，不做单价与金额核算。
 */

export const usageSources = ['cloud', 'producer', 'student_qa'] as const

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
