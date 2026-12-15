import 'server-only'
import type { PoolClient } from 'pg'
import { query, queryOne } from '@/server/lib/db'
import { newId } from '@/server/lib/ids'
import type { EditRevisionKind } from '@trend-suite/contracts'

/**
 * 轻量编辑修订留痕（教师端需求 T17；arch/03 §2.2，迁移 034）：每笔落库的编辑
 * 写一行 before/after 快照；回退 = 取 before_snapshot 走同一条保存管线。
 * 列名用 before_snapshot / after_snapshot——BEFORE 是 PG 保留字。
 */

export type RevisionRow = {
  id: string
  course_id: string
  section_id: string
  kind: EditRevisionKind
  structural: boolean
  actor_id: string | null
  actor_name: string
  note: string
  before_snapshot: Record<string, unknown>
  after_snapshot: Record<string, unknown>
  created_at: Date
}

const REVISION_COLUMNS =
  'id, course_id, section_id, kind, structural, actor_id, actor_name, note, before_snapshot, after_snapshot, created_at'

export async function insertRevision(
  input: {
    courseId: string
    sectionId: string
    kind: EditRevisionKind
    structural: boolean
    actorId: string | null
    actorName: string
    note?: string
    before: Record<string, unknown>
    after: Record<string, unknown>
  },
  tx?: PoolClient,
): Promise<RevisionRow> {
  const id = newId('revision')
  const params = [
    id,
    input.courseId,
    input.sectionId,
    input.kind,
    input.structural,
    input.actorId,
    input.actorName,
    input.note ?? '',
    JSON.stringify(input.before),
    JSON.stringify(input.after),
  ]
  const sql = `INSERT INTO section_edit_revisions
      (id, course_id, section_id, kind, structural, actor_id, actor_name, note, before_snapshot, after_snapshot)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb)
    RETURNING ${REVISION_COLUMNS}`
  if (tx) {
    const result = await tx.query<RevisionRow>(sql, params)
    const row = result.rows[0]
    if (!row) throw new Error('修订留痕落库未返回行')
    return row
  }
  const row = await queryOne<RevisionRow>(sql, params)
  if (!row) throw new Error('修订留痕落库未返回行')
  return row
}

export function listRevisions(courseId: string, sectionId: string): Promise<RevisionRow[]> {
  return query<RevisionRow>(
    `SELECT ${REVISION_COLUMNS} FROM section_edit_revisions
     WHERE course_id = $1 AND section_id = $2
     ORDER BY created_at DESC`,
    [courseId, sectionId],
  )
}

export function findRevisionById(courseId: string, revisionId: string): Promise<RevisionRow | null> {
  return queryOne<RevisionRow>(
    `SELECT ${REVISION_COLUMNS} FROM section_edit_revisions WHERE course_id = $1 AND id = $2`,
    [courseId, revisionId],
  )
}
