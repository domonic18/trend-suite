import { z } from 'zod'
import { dslErrorCode } from './dsl'
import { idShape } from './ids'

/**
 * 教材轻量编辑与发布就绪度契约（教师端需求 T15/T17；arch/05 §12）。
 * 轻量编辑只许改表现层与措辞——结构守卫（packages/dsl structure.ts）与完整性
 * 检查（checkSectionIntegrity）都在服务端保存管线里跑；这里只有入参与视图。
 * 并发用正文 bodyHash（sha256）做乐观锁：baseHash 与库内不符即 409。
 */

export const sha256Hex = /^[0-9a-f]{64}$/

export const editRevisionKind = z.enum([
  'body',
  'figure_replace',
  'figure_remove',
  'figure_upload',
  'kline',
  'revert',
])
export type EditRevisionKind = z.infer<typeof editRevisionKind>

/** 正文保存（PUT …/body）：body 为整节 DSL 原文；note 是教师备注（可空）。 */
export const sectionBodyEditRequest = z.object({
  body: z.string().min(1).max(30_000),
  baseHash: z.string().regex(sha256Hex),
  note: z.string().max(200).optional(),
})

/** 修订留痕行（section_edit_revisions）：before/after 快照只在服务端，教师面看摘要。 */
export const revisionView = z.object({
  id: z.string().regex(idShape.revision),
  sectionId: z.string().min(1),
  kind: editRevisionKind,
  structural: z.boolean(),
  note: z.string(),
  actorName: z.string(),
  createdAt: z.string(),
})
export type RevisionView = z.infer<typeof revisionView>

export const revisionListResponse = z.object({ revisions: z.array(revisionView) })
export type RevisionListResponse = z.infer<typeof revisionListResponse>

// ---------------------------------------------------------------- 发布就绪度

/**
 * 完整性检查自有码（不经 validateDsl，arch/05 §12）：widget_unproven 是必需要断言
 * 缺 pass 证明行（门禁同名）；body_missing / body_syntax_error 是正文未落库 / 解析
 * 失败（归 other 门）。
 */
export const integrityErrorCode = z.enum(['widget_unproven', 'body_missing', 'body_syntax_error'])
export type IntegrityErrorCode = z.infer<typeof integrityErrorCode>

/**
 * 五道门禁（arch/05 §12）：门禁码只是呈现层分组，校验真相源仍是 dslErrorCode。
 */
export const readinessGate = z.enum([
  'figure_unresolved',
  'widget_unproven',
  'clip_invalid',
  'annotation_unresolved',
  'replay_unproven',
  'other',
])
export type ReadinessGate = z.infer<typeof readinessGate>

export const readinessIssue = z.object({
  code: z.union([dslErrorCode, integrityErrorCode]),
  line: z.number().int().nullable(),
  message: z.string().min(1),
  /** widget_unproven：缺证明的课件。 */
  widgetIds: z.array(z.string().regex(idShape.widget)).optional(),
})
export type ReadinessIssue = z.infer<typeof readinessIssue>

export const readinessGateState = z.object({
  gate: readinessGate,
  ok: z.boolean(),
  issues: z.array(readinessIssue),
})
export type ReadinessGateState = z.infer<typeof readinessGateState>

export const sectionReadiness = z.object({
  sectionId: z.string().min(1),
  title: z.string(),
  ok: z.boolean(),
  gates: z.array(readinessGateState),
})

/** 签批三态：签批表与待重签状态机在后续迭代实建，此前恒为 unsigned。 */
export const courseApprovalState = z.enum(['unsigned', 'signed', 'stale'])
export type CourseApprovalState = z.infer<typeof courseApprovalState>

export const courseReadiness = z.object({
  courseId: z.string().regex(idShape.course),
  /** full 模式内容指纹（arch/05 §12）。 */
  fingerprint: z.string().regex(sha256Hex),
  approval: courseApprovalState,
  ready: z.boolean(),
  /** 待办数 = 全部已生产节的问题条数之和（未进制作的节不参与）。 */
  todoCount: z.number().int().min(0),
  sections: z.array(sectionReadiness),
})
export type CourseReadiness = z.infer<typeof courseReadiness>

export const courseReadinessResponse = z.object({ readiness: courseReadiness })

/** 课程卡徽标（批量取）。 */
export const readinessBadge = z.object({
  courseId: z.string().regex(idShape.course),
  ready: z.boolean(),
  todoCount: z.number().int().min(0),
  approval: courseApprovalState,
})
export type ReadinessBadge = z.infer<typeof readinessBadge>

export const readinessBatchRequest = z.object({
  courseIds: z.array(z.string().regex(idShape.course)).min(1).max(50),
})
export const readinessBatchResponse = z.object({ items: z.array(readinessBadge) })
export type ReadinessBatchResponse = z.infer<typeof readinessBatchResponse>
