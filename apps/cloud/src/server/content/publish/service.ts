import 'server-only'
import {
  publishRoles,
  type ApprovalRecord,
  type CoursePublishResponse,
  type CourseReadiness,
  type CourseSignoffResponse,
  type CourseStatus,
  type CourseUnpublishResponse,
  type PublicationRecord,
  type PublishCourseDetailResponse,
  type PublishQueueItem,
  type SessionUser,
} from '@trend-suite/contracts'
import { getCourseForUser } from '@/server/content/service'
import { inspectCourseIntegrity } from '@/server/content/textbook/integrity'
import { withTransaction } from '@/server/lib/db'
import { HttpError, forbidden, notFound } from '@/server/lib/http'
import { newId } from '@/server/lib/ids'
import * as repo from './repo'

/**
 * 签批 · 发布 · 下线（教师端需求 T18；arch/05 §12）：只允许 operator / admin。
 * 签批要求就绪度已过且请求指纹与当前一致；发布要求无运行中制作、就绪度过、
 * 签批未过期且指纹一致；发布/下线在事务里锁课程行复验状态。
 */

export function assertPublisher(actor: SessionUser): void {
  if (!(publishRoles as readonly string[]).includes(actor.role)) {
    throw forbidden('只有运营或管理员可以签批或发布课程')
  }
}

function toApprovalRecord(row: repo.ApprovalWithNameRow): ApprovalRecord {
  return {
    id: row.id,
    courseId: row.course_id,
    gate: row.gate,
    verdict: row.verdict,
    fingerprint: row.fingerprint,
    approverId: row.approver_id,
    approverName: row.approver_name,
    createdAt: row.created_at.toISOString(),
  }
}

function toPublicationRecord(row: repo.PublicationWithNameRow): PublicationRecord {
  return {
    id: row.id,
    courseId: row.course_id,
    action: row.action,
    fingerprint: row.fingerprint,
    actorId: row.actor_id,
    actorName: row.actor_name,
    createdAt: row.created_at.toISOString(),
  }
}

/** 签批终审：就绪度过 + 指纹一致；同内容重复签批幂等返回既有记录。 */
export async function signOff(
  actor: SessionUser,
  courseId: string,
  input: { fingerprint: string },
): Promise<CourseSignoffResponse> {
  assertPublisher(actor)
  await getCourseForUser(actor, courseId)
  const snapshot = await inspectCourseIntegrity(courseId)
  if (!snapshot.readiness.ready) {
    throw new HttpError(409, 'course_not_ready', '课程就绪度未过，请先处理全部待办再签批')
  }
  if (input.fingerprint !== snapshot.fullFingerprint) {
    throw new HttpError(409, 'fingerprint_mismatch', '课程内容已变化，请刷新后重新签批')
  }
  const row = await repo.insertApprovalIfAbsent({
    id: newId('approval'),
    courseId,
    fingerprint: snapshot.fullFingerprint,
    structuralFingerprint: snapshot.structuralFingerprint,
    approverId: actor.id,
  })
  const readiness: CourseReadiness = { ...snapshot.readiness, approval: 'signed' }
  return { approval: toApprovalRecord(row), readiness }
}

/** 发布：就绪度过 + 签批有效（signed）+ 指纹一致；事务内锁行复验仍为草稿。 */
export async function publishCourse(
  actor: SessionUser,
  courseId: string,
  input: { fingerprint: string },
): Promise<CoursePublishResponse> {
  assertPublisher(actor)
  await getCourseForUser(actor, courseId)
  if (await repo.hasRunningProduction(courseId)) {
    throw new HttpError(409, 'course_not_ready', '本课制作任务正在进行中，完成后才能发布')
  }
  const snapshot = await inspectCourseIntegrity(courseId)
  if (!snapshot.readiness.ready) {
    throw new HttpError(409, 'course_not_ready', '课程就绪度未过，暂不能发布')
  }
  if (snapshot.readiness.approval === 'unsigned') {
    throw new HttpError(409, 'approval_required', '课程尚未签批，请先由运营终审签批')
  }
  if (snapshot.readiness.approval === 'stale') {
    throw new HttpError(409, 'approval_stale', '签批后课程结构已变化，请重新签批')
  }
  if (input.fingerprint !== snapshot.fullFingerprint) {
    throw new HttpError(409, 'fingerprint_mismatch', '课程内容已变化，请刷新后重新发布')
  }
  const publication = await withTransaction(async (client) => {
    const locked = await repo.lockCourseForUpdate(client, courseId)
    if (!locked) throw notFound('课程不存在')
    if (locked.status !== 'draft') {
      throw new HttpError(409, 'course_already_published', '课程已发布，无需重复发布')
    }
    await repo.setCourseStatus(client, courseId, 'published')
    return repo.insertPublication(client, {
      id: newId('publication'),
      courseId,
      action: 'publish',
      fingerprint: snapshot.fullFingerprint,
      actorId: actor.id,
    })
  })
  return {
    courseId,
    status: 'published',
    publication: toPublicationRecord(publication),
    readiness: snapshot.readiness,
  }
}

/** 下线：事务内锁行复验已发布 → 退回草稿；审批记录保留（内容未变可再发布）。 */
export async function unpublishCourse(
  actor: SessionUser,
  courseId: string,
): Promise<CourseUnpublishResponse> {
  assertPublisher(actor)
  await getCourseForUser(actor, courseId)
  const snapshot = await inspectCourseIntegrity(courseId)
  const publication = await withTransaction(async (client) => {
    const locked = await repo.lockCourseForUpdate(client, courseId)
    if (!locked) throw notFound('课程不存在')
    if (locked.status !== 'published') {
      throw new HttpError(409, 'course_not_published', '课程未发布，无需下线')
    }
    await repo.setCourseStatus(client, courseId, 'draft')
    return repo.insertPublication(client, {
      id: newId('publication'),
      courseId,
      action: 'unpublish',
      fingerprint: snapshot.fullFingerprint,
      actorId: actor.id,
    })
  })
  return {
    courseId,
    status: 'draft',
    publication: toPublicationRecord(publication),
    readiness: snapshot.readiness,
  }
}

export async function listPublishQueue(actor: SessionUser): Promise<PublishQueueItem[]> {
  assertPublisher(actor)
  const courses = await repo.listCoursesForQueue()
  return Promise.all(
    courses.map(async (course): Promise<PublishQueueItem> => {
      const readiness = await inspectCourseIntegrity(course.id)
      return {
        courseId: course.id,
        title: course.title,
        status: course.status as CourseStatus,
        ready: readiness.readiness.ready,
        todoCount: readiness.readiness.todoCount,
        approval: readiness.readiness.approval,
        fingerprint: readiness.readiness.fingerprint,
        updatedAt: course.updated_at.toISOString(),
      }
    }),
  )
}

export async function getPublishCourseDetail(
  actor: SessionUser,
  courseId: string,
): Promise<PublishCourseDetailResponse> {
  assertPublisher(actor)
  const course = await getCourseForUser(actor, courseId)
  const [snapshot, approvals, publications] = await Promise.all([
    inspectCourseIntegrity(courseId),
    repo.listApprovals(courseId),
    repo.listPublications(courseId),
  ])
  return {
    course,
    readiness: snapshot.readiness,
    approvals: approvals.map(toApprovalRecord),
    publications: publications.map(toPublicationRecord),
  }
}
