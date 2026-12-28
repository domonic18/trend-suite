import { z } from 'zod'
import { sessionUser } from './auth'
import { widgetView } from './widgets'

/**
 * 学员端插件 ↔ 云端的 HTTP 契约（arch/04 §3）。
 *
 * 所有目录读取、进度写入与问答都经学员设备令牌鉴权：
 * `Authorization: Bearer <accessToken>` + `x-device-id: <deviceId>`。
 * 插件只持有设备 grant；令牌续期、额度预检、检索与推理全在云端完成。
 *
 * 端点是 `/v1/*`（Next 的 `api` 段由 rewrite 隐去）：
 * - POST /v1/auth/device/code、POST /v1/auth/device/token
 * - POST /v1/auth/refresh、POST /v1/auth/revoke、GET /v1/auth/me
 * - GET  /v1/catalog/courses、GET /v1/catalog/courses/{id}
 * - GET  /v1/catalog/sections/{id}
 * - POST /v1/catalog/sections/{id}/playback
 * - POST /v1/catalog/progress
 * - POST /v1/qa/ask、POST /v1/qa/ask/stream（SSE）、GET /v1/billing/summary
 */

// ---------------------------------------------------------------- 设备授权

export const studentDeviceStartRequest = z.object({
  deviceLabel: z.string().trim().min(1).max(80).optional(),
})

export const studentDeviceStartResponse = z.object({
  deviceCode: z.string().min(1),
  /** 人工核对的短码，例如 ABCD-EFGH。 */
  userCode: z.string().min(1),
  verificationUri: z.string().url(),
  verificationUriComplete: z.string().url().optional(),
  expiresIn: z.number().int().min(1).max(3600),
  interval: z.number().int().min(1).max(60),
})

export const studentDevicePollRequest = z.object({
  deviceCode: z.string().min(1),
})

export const studentDevicePollStatus = z.enum([
  'pending',
  'slow_down',
  'approved',
  'denied',
  'expired',
])

/** 成功授权只在本机凭据库保存 grant；accessToken 不作为页面状态。 */
export const studentGrant = z.object({
  deviceId: z.string().min(1),
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
  expiresAt: z.string().min(1),
})

export const studentDevicePollResponse = z
  .object({
    status: studentDevicePollStatus,
    interval: z.number().int().min(1).max(60).optional(),
    grant: studentGrant.optional(),
  })
  .superRefine((value, ctx) => {
    if (value.status === 'approved' && value.grant === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['grant'],
        message: 'approved 响应必须携带 grant',
      })
    }
  })

export const studentGrantResponse = z.object({ grant: studentGrant })

export const studentRefreshRequest = z.object({
  refreshToken: z.string().min(1),
})

export const studentLogoutResponse = z.object({ ok: z.literal(true) })

export const studentUser = sessionUser.extend({ role: z.literal('student') })
export const studentMeResponse = z.object({ user: studentUser })

// ---------------------------------------------------------------- 课程目录

export const studentCourseSummary = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  overview: z.string().nullable(),
  sectionCount: z.number().int().nonnegative(),
  completedSectionCount: z.number().int().nonnegative(),
  /** 0–100（四舍五入后的学习进度）。 */
  progress: z.number().int().min(0).max(100),
  updatedAt: z.string().min(1),
})

export const studentCourseListResponse = z.object({
  courses: z.array(studentCourseSummary),
})

export const studentOutlineSection = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  order: z.number().int().min(1),
  completed: z.boolean(),
  /** 上次学习位置，0 表示还没开始。 */
  positionMs: z.number().int().nonnegative(),
})

export const studentOutlineChapter = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  order: z.number().int().min(1),
  sections: z.array(studentOutlineSection),
})

export const studentCourseOutline = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  overview: z.string().nullable(),
  chapters: z.array(studentOutlineChapter),
  updatedAt: z.string().min(1),
})

export const studentCourseOutlineResponse = z.object({
  course: studentCourseOutline,
})

export const studentClip = z.object({
  segmentId: z.string().min(1),
  label: z.string().min(1),
  fromMs: z.number().int().nonnegative(),
  toMs: z.number().int().positive(),
  playable: z.boolean(),
})

/** 节内图示：矢量图（diagram / svg）可内联 svg 原文，其余（或旧数据）取已签名地址 url；至少一项非空。 */
export const studentFigure = z
  .object({
    id: z.string().min(1),
    url: z.string().min(1).nullable(),
    svg: z.string().min(1).nullable(),
    alt: z.string().min(1),
    caption: z.string().nullable(),
  })
  .refine((f) => f.url !== null || f.svg !== null, { message: '图示至少要有 url 或 svg 之一' })

/**
 * 已发布节的只读视图。正文沿用教材 DSL，客户端用同一解析器读取；
 * 草稿、未完成节与未发布内容由云端过滤，不进入本响应。
 */
export const studentSection = z.object({
  id: z.string().min(1),
  courseId: z.string().min(1),
  courseTitle: z.string().min(1),
  title: z.string().min(1),
  /** 节在章内的顺序（1 起），与 studentOutlineSection.order 同源；无已批准方案骨架时回退课程全局 sort_order + 1。 */
  order: z.number().int().min(1),
  body: z.string().nullable(),
  dslVersion: z.number().int().min(1).nullable(),
  clips: z.array(studentClip),
  figures: z.array(studentFigure),
  /** 本节互动课件（12 类白名单的只读视图；回放行情随 bars 下发，作答只在本机判、不回传）。 */
  widgets: z.array(widgetView),
  updatedAt: z.string().min(1),
})

export const studentSectionResponse = z.object({ section: studentSection })

// ---------------------------------------------------------------- 播放与进度

export const studentPlaybackRequest = z
  .object({
    /** 节号在课程内复用，带课程 ID 时云端可据此消歧。 */
    courseId: z.string().min(1).optional(),
    segmentId: z.string().min(1).optional(),
    fromMs: z.number().int().nonnegative().optional(),
    toMs: z.number().int().positive().optional(),
  })
  .refine(
    (value) =>
      value.segmentId !== undefined ||
      (value.fromMs !== undefined && value.toMs !== undefined && value.fromMs < value.toMs),
    { message: '需要 segmentId，或同时给出有效的 fromMs/toMs' },
  )

export const studentPlayback = z.object({
  url: z.string().min(1),
  expiresAt: z.string().min(1),
  fromMs: z.number().int().nonnegative(),
  toMs: z.number().int().positive(),
  segmentId: z.string().optional(),
})

export const studentPlaybackResponse = z.object({ playback: studentPlayback })

export const studentProgressRequest = z.object({
  courseId: z.string().min(1),
  sectionId: z.string().min(1),
  positionMs: z.number().int().nonnegative(),
})

export const studentProgress = z.object({
  courseId: z.string().min(1),
  sectionId: z.string().min(1),
  positionMs: z.number().int().nonnegative(),
  completed: z.boolean(),
})

export const studentProgressResponse = z.object({ progress: studentProgress })

// ---------------------------------------------------------------- 问答与额度

export const studentQaContext = z.object({
  courseId: z.string().min(1).optional(),
  courseTitle: z.string().min(1).optional(),
  sectionId: z.string().min(1).optional(),
  sectionTitle: z.string().min(1).optional(),
  positionMs: z.number().int().nonnegative().optional(),
  /** 学员主动选中的原文；不是录音、不自动上云。 */
  selectedText: z.string().max(2000).optional(),
})

export const studentAskRequest = z.object({
  question: z.string().trim().min(1).max(2000),
  context: studentQaContext.optional(),
  /** 同一逻辑提问的重试复用，用于云端幂等扣费。 */
  idempotencyKey: z.string().min(8).max(128),
})

export const studentCitation = z.object({
  number: z.number().int().min(1),
  segmentId: z.string().min(1),
  label: z.string().min(1),
  courseId: z.string().min(1),
  sectionId: z.string().min(1),
  sectionTitle: z.string().min(1),
})

export const studentNearestTopic = z.object({
  courseId: z.string().min(1).optional(),
  sectionId: z.string().min(1),
  title: z.string().min(1),
})

export const studentQaUsage = z.object({
  /** 本次问答消耗的额度；空召回时为 0。 */
  charged: z.number().int().nonnegative(),
  balance: z.number().int().nonnegative().nullable(),
  unit: z.literal('次'),
})

export const studentAskResponse = z.object({
  requestId: z.string().min(1),
  outcome: z.enum(['answered', 'not_covered']),
  answer: z.string(),
  citations: z.array(studentCitation),
  nearest: z.array(studentNearestTopic),
  usage: studentQaUsage,
})

/**
 * POST /v1/qa/ask/stream 的 SSE 事件（`data: <json>\n\n`，无 event 行）。
 * 正常顺序：citations? → delta* → done；done 的 response 与非流式 studentAskResponse
 * 同形（answered / not_covered 两种 outcome 都走 done）。流内失败以 error 收口。
 */
export const studentAskStreamEvent = z.discriminatedUnion('type', [
  z.object({ type: z.literal('citations'), requestId: z.string().min(1), citations: z.array(studentCitation) }),
  z.object({ type: z.literal('delta'), text: z.string().min(1) }),
  z.object({ type: z.literal('done'), response: studentAskResponse }),
  z.object({ type: z.literal('error'), code: z.string().min(1), message: z.string().min(1) }),
])

export const studentBillingEntry = z.object({
  id: z.string().min(1),
  delta: z.number().int(),
  reason: z.string().min(1),
  /** 维度摘要，不含问题原文。 */
  summary: z.string().nullable(),
  createdAt: z.string().min(1),
})

export const studentBillingSummaryResponse = z.object({
  balance: z.number().int().nonnegative(),
  unit: z.literal('次'),
  ledger: z.array(studentBillingEntry),
  /** 云端给出的充值入口；未配置时为 null。 */
  rechargeUrl: z.string().url().nullable(),
})

export type StudentDeviceStartRequest = z.infer<typeof studentDeviceStartRequest>
export type StudentDeviceStartResponse = z.infer<typeof studentDeviceStartResponse>
export type StudentDevicePollRequest = z.infer<typeof studentDevicePollRequest>
export type StudentDevicePollResponse = z.infer<typeof studentDevicePollResponse>
export type StudentGrant = z.infer<typeof studentGrant>
export type StudentGrantResponse = z.infer<typeof studentGrantResponse>
export type StudentUser = z.infer<typeof studentUser>
export type StudentMeResponse = z.infer<typeof studentMeResponse>
export type StudentCourseSummary = z.infer<typeof studentCourseSummary>
export type StudentCourseListResponse = z.infer<typeof studentCourseListResponse>
export type StudentOutlineSection = z.infer<typeof studentOutlineSection>
export type StudentOutlineChapter = z.infer<typeof studentOutlineChapter>
export type StudentCourseOutline = z.infer<typeof studentCourseOutline>
export type StudentCourseOutlineResponse = z.infer<typeof studentCourseOutlineResponse>
export type StudentClip = z.infer<typeof studentClip>
export type StudentFigure = z.infer<typeof studentFigure>
export type StudentSection = z.infer<typeof studentSection>
export type StudentSectionResponse = z.infer<typeof studentSectionResponse>
export type StudentPlaybackRequest = z.infer<typeof studentPlaybackRequest>
export type StudentPlayback = z.infer<typeof studentPlayback>
export type StudentPlaybackResponse = z.infer<typeof studentPlaybackResponse>
export type StudentProgressRequest = z.infer<typeof studentProgressRequest>
export type StudentProgress = z.infer<typeof studentProgress>
export type StudentProgressResponse = z.infer<typeof studentProgressResponse>
export type StudentQaContext = z.infer<typeof studentQaContext>
export type StudentAskRequest = z.infer<typeof studentAskRequest>
export type StudentCitation = z.infer<typeof studentCitation>
export type StudentNearestTopic = z.infer<typeof studentNearestTopic>
export type StudentQaUsage = z.infer<typeof studentQaUsage>
export type StudentAskResponse = z.infer<typeof studentAskResponse>
export type StudentAskStreamEvent = z.infer<typeof studentAskStreamEvent>
export type StudentBillingEntry = z.infer<typeof studentBillingEntry>
export type StudentBillingSummaryResponse = z.infer<typeof studentBillingSummaryResponse>
