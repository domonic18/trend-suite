import 'server-only'
import type { PoolClient } from 'pg'
import { query, queryOne } from '@/server/lib/db'

/**
 * 签批与发布的数据访问（教师端需求 T18；迁移 039）。
 * 发布/下线在事务里锁课程行复验状态，流水与状态同事务落库。
 */

export type ApprovalRow = {
  id: string
  course_id: string
  gate: 'final'
  verdict: 'approved'
  fingerprint: string
  structural_fingerprint: string
  approver_id: string
  created_at: Date
}

export type ApprovalWithNameRow = {
  id: string
  course_id: string
  gate: 'final'
  verdict: 'approved'
  fingerprint: string
  approver_id: string
  approver_name: string | null
  created_at: Date
}

export type PublicationWithNameRow = {
  id: string
  course_id: string
  action: 'publish' | 'unpublish'
  fingerprint: string
  actor_id: string
  actor_name: string | null
  created_at: Date
}

export type QueueCourseRow = {
  id: string
  title: string
  status: string
  updated_at: Date
}

export type LockedCourseRow = {
  id: string
  status: string
}

/** 最新一条签批记录（结构指纹用于待重签判定）。 */
export function latestApproval(courseId: string): Promise<ApprovalRow | null> {
  return queryOne<ApprovalRow>(
    `SELECT id, course_id, gate, verdict, fingerprint, structural_fingerprint, approver_id, created_at
       FROM approvals
      WHERE course_id = $1
      ORDER BY created_at DESC, id DESC
      LIMIT 1`,
    [courseId],
  )
}

export function listApprovals(courseId: string): Promise<ApprovalWithNameRow[]> {
  return query<ApprovalWithNameRow>(
    `SELECT a.id, a.course_id, a.gate, a.verdict, a.fingerprint, a.approver_id,
            u.display_name AS approver_name, a.created_at
       FROM approvals a
       LEFT JOIN users u ON u.id = a.approver_id
      WHERE a.course_id = $1
      ORDER BY a.created_at DESC, a.id DESC`,
    [courseId],
  )
}

/** 同内容（full + structural 指纹）重复签批只留一行：冲突即读回既有行。 */
export async function insertApprovalIfAbsent(input: {
  id: string
  courseId: string
  fingerprint: string
  structuralFingerprint: string
  approverId: string
}): Promise<ApprovalWithNameRow> {
  await query(
    `INSERT INTO approvals (id, course_id, gate, verdict, fingerprint, structural_fingerprint, approver_id)
     VALUES ($1, $2, 'final', 'approved', $3, $4, $5)
     ON CONFLICT (course_id, fingerprint, structural_fingerprint) DO NOTHING`,
    [input.id, input.courseId, input.fingerprint, input.structuralFingerprint, input.approverId],
  )
  const row = await queryOne<ApprovalWithNameRow>(
    `SELECT a.id, a.course_id, a.gate, a.verdict, a.fingerprint, a.approver_id,
            u.display_name AS approver_name, a.created_at
       FROM approvals a
       LEFT JOIN users u ON u.id = a.approver_id
      WHERE a.course_id = $1 AND a.fingerprint = $2 AND a.structural_fingerprint = $3`,
    [input.courseId, input.fingerprint, input.structuralFingerprint],
  )
  if (!row) throw new Error('签批记录写入失败')
  return row
}

export function listPublications(courseId: string): Promise<PublicationWithNameRow[]> {
  return query<PublicationWithNameRow>(
    `SELECT p.id, p.course_id, p.action, p.fingerprint, p.actor_id,
            u.display_name AS actor_name, p.created_at
       FROM course_publications p
       LEFT JOIN users u ON u.id = p.actor_id
      WHERE p.course_id = $1
      ORDER BY p.created_at DESC, p.id DESC`,
    [courseId],
  )
}

export function insertPublication(
  client: PoolClient,
  input: {
    id: string
    courseId: string
    action: 'publish' | 'unpublish'
    fingerprint: string
    actorId: string
  },
): Promise<PublicationWithNameRow> {
  return client
    .query<PublicationWithNameRow>(
      `WITH row AS (
         INSERT INTO course_publications (id, course_id, action, fingerprint, actor_id)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, course_id, action, fingerprint, actor_id, created_at
       )
       SELECT r.id, r.course_id, r.action, r.fingerprint, r.actor_id,
              u.display_name AS actor_name, r.created_at
         FROM row r
         LEFT JOIN users u ON u.id = r.actor_id`,
      [input.id, input.courseId, input.action, input.fingerprint, input.actorId],
    )
    .then((result) => {
      const row = result.rows[0]
      if (!row) throw new Error('发布流水写入失败')
      return row
    })
}

/** 锁课程行（发布/下线同事务复验状态）。 */
export async function lockCourseForUpdate(
  client: PoolClient,
  courseId: string,
): Promise<LockedCourseRow | null> {
  const result = await client.query<LockedCourseRow>(
    `SELECT id, status FROM courses WHERE id = $1 FOR UPDATE`,
    [courseId],
  )
  return result.rows[0] ?? null
}

export async function setCourseStatus(
  client: PoolClient,
  courseId: string,
  status: 'draft' | 'published',
): Promise<void> {
  await client.query(`UPDATE courses SET status = $2, updated_at = now() WHERE id = $1`, [
    courseId,
    status,
  ])
}

export function listCoursesForQueue(): Promise<QueueCourseRow[]> {
  return query<QueueCourseRow>(
    `SELECT id, title, status, updated_at FROM courses ORDER BY updated_at DESC, id ASC`,
  )
}

/** 本课是否有在跑的制作任务（运行中不可发布）。 */
export async function hasRunningProduction(courseId: string): Promise<boolean> {
  const row = await queryOne<{ found: number }>(
    `SELECT 1 AS found FROM sections WHERE course_id = $1 AND run_status = 'running' LIMIT 1`,
    [courseId],
  )
  return row !== null
}
