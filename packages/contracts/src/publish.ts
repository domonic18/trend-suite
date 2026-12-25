import { z } from 'zod'
import { courseView } from './courses'
import { courseApprovalState, courseReadiness, sha256Hex } from './editing'
import { courseStatus } from './enums'
import { idShape } from './ids'

/**
 * 签批 · 发布 · 下线契约（教师端需求 T18；arch/05 §12）。
 * 签批表记签批时刻的 full + structural 指纹：措辞/换图等非结构改动不失效，
 * 结构改动转 stale 需重签；发布与下线在事务里锁课程行复验状态。
 */

export const approvalRecord = z.object({
  id: z.string().regex(idShape.approval),
  courseId: z.string().regex(idShape.course),
  gate: z.literal('final'),
  verdict: z.literal('approved'),
  /** 签批时刻 full 指纹。 */
  fingerprint: z.string().regex(sha256Hex),
  approverId: z.string().regex(idShape.user),
  approverName: z.string().nullable(),
  createdAt: z.string(),
})
export type ApprovalRecord = z.infer<typeof approvalRecord>

export const publicationRecord = z.object({
  id: z.string().regex(idShape.publication),
  courseId: z.string().regex(idShape.course),
  action: z.enum(['publish', 'unpublish']),
  fingerprint: z.string().regex(sha256Hex),
  actorId: z.string().regex(idShape.user),
  actorName: z.string().nullable(),
  createdAt: z.string(),
})
export type PublicationRecord = z.infer<typeof publicationRecord>

export const publishQueueItem = z.object({
  courseId: z.string().regex(idShape.course),
  title: z.string(),
  status: courseStatus,
  ready: z.boolean(),
  todoCount: z.number().int().min(0),
  approval: courseApprovalState,
  fingerprint: z.string().regex(sha256Hex),
  updatedAt: z.string(),
})
export type PublishQueueItem = z.infer<typeof publishQueueItem>

export const publishQueueResponse = z.object({ items: z.array(publishQueueItem) })
export type PublishQueueResponse = z.infer<typeof publishQueueResponse>

export const publishCourseDetailResponse = z.object({
  course: courseView,
  readiness: courseReadiness,
  approvals: z.array(approvalRecord),
  publications: z.array(publicationRecord),
})
export type PublishCourseDetailResponse = z.infer<typeof publishCourseDetailResponse>

export const courseSignoffRequest = z.object({
  fingerprint: z.string().regex(sha256Hex),
})
export type CourseSignoffRequest = z.infer<typeof courseSignoffRequest>

export const courseSignoffResponse = z.object({
  approval: approvalRecord,
  readiness: courseReadiness,
})
export type CourseSignoffResponse = z.infer<typeof courseSignoffResponse>

export const coursePublishRequest = z.object({
  fingerprint: z.string().regex(sha256Hex),
})
export type CoursePublishRequest = z.infer<typeof coursePublishRequest>

export const coursePublishResponse = z.object({
  courseId: z.string().regex(idShape.course),
  status: z.literal('published'),
  publication: publicationRecord,
  readiness: courseReadiness,
})
export type CoursePublishResponse = z.infer<typeof coursePublishResponse>

export const courseUnpublishResponse = z.object({
  courseId: z.string().regex(idShape.course),
  status: z.literal('draft'),
  publication: publicationRecord,
  readiness: courseReadiness,
})
export type CourseUnpublishResponse = z.infer<typeof courseUnpublishResponse>
