import 'server-only'
import type { PoolClient } from 'pg'
import type {
  MaterialAppendDecisionState,
  MaterialAppendDisposition,
} from '@trend-suite/contracts'
import { queryOne } from '@/server/lib/db'
import { newId } from '@/server/lib/ids'

/**
 * 方案重批相关的节数据访问（arch/05 §10，迁移 036）：
 * 重做骨架决策的读取/落账 + 节对账（sections 与新骨架对齐）。
 * 真相源在 content（方案域的落库动作），production/append 经 re-export 消费。
 */

export type MaterialAppendDecisionRow = {
  id: string
  course_id: string
  asset_id: string
  asset_name: string
  disposition: MaterialAppendDisposition
  section_id: string | null
  affected_section_ids: string[]
  state: MaterialAppendDecisionState
  note: string | null
  created_by: string
  created_at: Date
  applied_at: Date | null
  failed_at: Date | null
}

export const DECISION_COLUMNS =
  'id, course_id, asset_id, asset_name, disposition, section_id, affected_section_ids, state, note, created_by, created_at, applied_at, failed_at'

/** 挂起重做骨架的决策：方案批准时若命中，走「新草案批准后对账」分支（arch/05 §10）。 */
export function findPendingRebuildDecision(courseId: string): Promise<MaterialAppendDecisionRow | null> {
  return queryOne<MaterialAppendDecisionRow>(
    `SELECT ${DECISION_COLUMNS} FROM material_appends
      WHERE course_id = $1 AND disposition = 'rebuild_skeleton' AND state = 'pending'
      ORDER BY created_at DESC LIMIT 1`,
    [courseId],
  )
}

/** 决策落账（同事务）：state → applied，受影响节清单以对账实际结果为准。 */
export async function markDecisionAppliedTx(
  tx: PoolClient,
  id: string,
  affectedSectionIds: string[],
): Promise<void> {
  await tx.query(
    `UPDATE material_appends
        SET state = 'applied', affected_section_ids = $2::jsonb, applied_at = now()
      WHERE id = $1 AND state = 'pending'`,
    [id, JSON.stringify(affectedSectionIds)],
  )
}

/**
 * 一节绑定的素材单元：节点自带绑定优先；没有则取挂靠该节（或其所属章）课时的绑定。
 * 骨架与课时都是方案域数据——简报（production/brief）与对账共用这一份解读。
 */
export function boundUnitIdsOf(
  skeleton: { nodes: { id: string; parentId: string | null; sourceUnitIds: string[] }[] },
  lessons: { sectionId: string | null; sourceUnitIds: string[] }[],
  sectionId: string,
): string[] {
  const node = skeleton.nodes.find((item) => item.id === sectionId)
  if (node && node.sourceUnitIds.length > 0) return [...node.sourceUnitIds]
  const chapterId = node?.parentId ?? null
  const ids = lessons
    .filter((lesson) => lesson.sectionId === sectionId || (chapterId !== null && lesson.sectionId === chapterId))
    .flatMap((lesson) => lesson.sourceUnitIds)
  return [...new Set(ids)]
}

function sameIdSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false
  const set = new Set(a)
  return b.every((id) => set.has(id))
}

/**
 * 重批对账（B 重做课程骨架，arch/05 §10）：新叶子节点对账 sections——
 * 新节补种（pending）；旧节更新标题与顺序；绑定集合或标题变化、以及决策受影响
 * 清单里的节重置（保留 run_attempts）；方案不再包含的节连同产物行删除。
 * 返回需清空模型对话的节（重置 + 删除）与决策实际重置集合。
 */
export async function reconcileSectionsTx(
  tx: PoolClient,
  courseId: string,
  input: {
    leaves: { sectionId: string; title: string; order: number }[]
    oldApproved: {
      nodes: { id: string; parentId: string | null; sourceUnitIds: string[] }[]
      lessons: { sectionId: string | null; sourceUnitIds: string[] }[]
    } | null
    newSkeleton: { nodes: { id: string; parentId: string | null; sourceUnitIds: string[] }[] }
    newLessons: { sectionId: string | null; sourceUnitIds: string[] }[]
    decisionAffected: string[]
  },
): Promise<{
  reset: { sectionId: string; title: string; attempts: number }[]
  deleted: { sectionId: string; attempts: number }[]
}> {
  const existingRows = await tx.query<{
    section_id: string
    title: string
    sort_order: number
    run_attempts: number
  }>(
    `SELECT section_id, title, sort_order, run_attempts FROM sections
      WHERE course_id = $1 ORDER BY sort_order ASC FOR UPDATE`,
    [courseId],
  )
  const existing = new Map(existingRows.rows.map((row) => [row.section_id, row]))
  const newIds = new Set(input.leaves.map((leaf) => leaf.sectionId))
  const decisionSet = new Set(input.decisionAffected)
  const reset: { sectionId: string; title: string; attempts: number }[] = []
  const deleted: { sectionId: string; attempts: number }[] = []

  const stale = existingRows.rows.filter((row) => !newIds.has(row.section_id))
  if (stale.length > 0) {
    const staleIds = stale.map((row) => row.section_id)
    await tx.query(`DELETE FROM figures WHERE course_id = $1 AND section_id = ANY($2::text[])`, [courseId, staleIds])
    await tx.query(`DELETE FROM widget_specs WHERE course_id = $1 AND section_id = ANY($2::text[])`, [courseId, staleIds])
    await tx.query(`DELETE FROM section_case_stocks WHERE course_id = $1 AND section_id = ANY($2::text[])`, [courseId, staleIds])
    await tx.query(`DELETE FROM section_edit_revisions WHERE course_id = $1 AND section_id = ANY($2::text[])`, [courseId, staleIds])
    await tx.query(`DELETE FROM sections WHERE course_id = $1 AND section_id = ANY($2::text[])`, [courseId, staleIds])
    for (const row of stale) {
      deleted.push({ sectionId: row.section_id, attempts: Number(row.run_attempts ?? 0) })
    }
  }

  for (const leaf of input.leaves) {
    const prev = existing.get(leaf.sectionId)
    if (!prev) {
      await tx.query(
        `INSERT INTO sections (id, course_id, section_id, title, sort_order, run_status)
         VALUES ($1, $2, $3, $4, $5, 'pending')
         ON CONFLICT (course_id, section_id) DO NOTHING`,
        [newId('section'), courseId, leaf.sectionId, leaf.title, leaf.order],
      )
      continue
    }
    const oldBound = input.oldApproved
      ? boundUnitIdsOf(input.oldApproved, input.oldApproved.lessons, leaf.sectionId)
      : null
    const newBound = boundUnitIdsOf(input.newSkeleton, input.newLessons, leaf.sectionId)
    const titleChanged = prev.title !== leaf.title
    const bindingChanged = oldBound !== null && !sameIdSet(oldBound, newBound)
    const resetThis = Boolean((input.oldApproved && (titleChanged || bindingChanged)) || decisionSet.has(leaf.sectionId))
    if (resetThis) {
      await tx.query(
        `UPDATE sections
            SET title = $3, sort_order = $4, status = 'pending', run_status = 'pending',
                run_last_error = NULL, run_heartbeat_at = NULL, placeholder = '{}'::jsonb,
                body_status = 'none', body = NULL, dsl_version = NULL, design = NULL, quality = NULL,
                updated_at = now()
          WHERE course_id = $1 AND section_id = $2`,
        [courseId, leaf.sectionId, leaf.title, leaf.order],
      )
      reset.push({ sectionId: leaf.sectionId, title: leaf.title, attempts: Number(prev.run_attempts ?? 0) })
    } else {
      await tx.query(
        `UPDATE sections SET title = $3, sort_order = $4, updated_at = now()
          WHERE course_id = $1 AND section_id = $2`,
        [courseId, leaf.sectionId, leaf.title, leaf.order],
      )
    }
  }
  return { reset, deleted }
}
