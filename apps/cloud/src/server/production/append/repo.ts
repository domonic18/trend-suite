import 'server-only'
import type { PoolClient } from 'pg'
import {
  normalizeOutlineNodes,
  planSectionPlanView,
  planSkeletonView,
  type MaterialAppendDecisionState,
  type MaterialAppendDecisionView,
  type MaterialAppendDisposition,
} from '@trend-suite/contracts'
import { query, queryOne } from '@/server/lib/db'
import { newId } from '@/server/lib/ids'
import type { CoursePlanRow } from '@/server/content/plans/repo'
import { boundUnitIdsOf } from '../brief'

/**
 * 追加素材决策与落库动作（arch/05 §10，迁移 036）。
 * 唯一部分索引 (course_id, asset_id, disposition, coalesce(section_id,''))
 * WHERE state <> 'failed' 挡重复触发——命中即回显既有决策，不重复重置。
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

const DECISION_COLUMNS =
  'id, course_id, asset_id, asset_name, disposition, section_id, affected_section_ids, state, note, created_by, created_at, applied_at, failed_at'

export function decisionViewOf(row: MaterialAppendDecisionRow): MaterialAppendDecisionView {
  return {
    id: row.id,
    courseId: row.course_id,
    assetId: row.asset_id,
    assetName: row.asset_name,
    disposition: row.disposition,
    sectionId: row.section_id,
    affectedSectionIds: Array.isArray(row.affected_section_ids) ? row.affected_section_ids : [],
    state: row.state,
    note: row.note,
    createdAt: row.created_at.toISOString(),
    appliedAt: row.applied_at ? row.applied_at.toISOString() : null,
  }
}

export function listDecisions(courseId: string): Promise<MaterialAppendDecisionRow[]> {
  return query<MaterialAppendDecisionRow>(
    `SELECT ${DECISION_COLUMNS} FROM material_appends WHERE course_id = $1 ORDER BY created_at DESC`,
    [courseId],
  )
}

export function findExistingDecision(input: {
  courseId: string
  assetId: string
  disposition: MaterialAppendDisposition
  sectionId: string | null
}): Promise<MaterialAppendDecisionRow | null> {
  return queryOne<MaterialAppendDecisionRow>(
    `SELECT ${DECISION_COLUMNS} FROM material_appends
      WHERE course_id = $1 AND asset_id = $2 AND disposition = $3
        AND COALESCE(section_id, '') = COALESCE($4, '')
        AND state <> 'failed'
      ORDER BY created_at DESC LIMIT 1`,
    [input.courseId, input.assetId, input.disposition, input.sectionId],
  )
}

export function findPendingRebuildDecision(courseId: string): Promise<MaterialAppendDecisionRow | null> {
  return queryOne<MaterialAppendDecisionRow>(
    `SELECT ${DECISION_COLUMNS} FROM material_appends
      WHERE course_id = $1 AND disposition = 'rebuild_skeleton' AND state = 'pending'
      ORDER BY created_at DESC LIMIT 1`,
    [courseId],
  )
}

export function findDecisionById(id: string): Promise<MaterialAppendDecisionRow | null> {
  return queryOne<MaterialAppendDecisionRow>(
    `SELECT ${DECISION_COLUMNS} FROM material_appends WHERE id = $1`,
    [id],
  )
}

export async function insertDecisionTx(
  tx: PoolClient,
  input: {
    courseId: string
    assetId: string
    assetName: string
    disposition: MaterialAppendDisposition
    sectionId: string | null
    affectedSectionIds: string[]
    state: MaterialAppendDecisionState
    note?: string | null
    createdBy: string
  },
): Promise<MaterialAppendDecisionRow> {
  const result = await tx.query<MaterialAppendDecisionRow>(
    `INSERT INTO material_appends
       (id, course_id, asset_id, asset_name, disposition, section_id, affected_section_ids,
        state, note, created_by, applied_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10,
             CASE WHEN $8 = 'applied' THEN now() ELSE NULL END)
     RETURNING ${DECISION_COLUMNS}`,
    [
      newId('materialAppend'),
      input.courseId,
      input.assetId,
      input.assetName,
      input.disposition,
      input.sectionId,
      JSON.stringify(input.affectedSectionIds),
      input.state,
      input.note ?? null,
      input.createdBy,
    ],
  )
  return result.rows[0]!
}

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

export async function markDecisionFailedTx(tx: PoolClient, id: string, note: string): Promise<void> {
  await tx.query(
    `UPDATE material_appends SET state = 'failed', note = $2, failed_at = now() WHERE id = $1 AND state = 'pending'`,
    [id, note.slice(0, 300)],
  )
}

/**
 * 并入本课可选素材：courses.plan_asset_ids 原为 NULL（= 本课自有素材）时先把本课
 * 自有素材 id 物化再追加；返回追加后的清单（永不为 NULL）。
 */
export async function appendAssetToPlanSelectionTx(
  tx: PoolClient,
  courseId: string,
  assetId: string,
): Promise<string[]> {
  const current = await tx.query<{ plan_asset_ids: string[] | null; plan_mode: string | null }>(
    `SELECT plan_asset_ids, plan_mode FROM courses WHERE id = $1 FOR UPDATE`,
    [courseId],
  )
  const row = current.rows[0]
  let ids: string[]
  if (row?.plan_asset_ids && row.plan_asset_ids.length > 0) {
    ids = [...row.plan_asset_ids]
  } else if (row && row.plan_asset_ids === null) {
    const owned = await tx.query<{ id: string }>(
      `SELECT id FROM media_assets WHERE course_id = $1 ORDER BY created_at ASC`,
      [courseId],
    )
    ids = owned.rows.map((asset) => asset.id)
  } else {
    // 空数组与 NULL 同义：先物化本课自有素材。
    const owned = await tx.query<{ id: string }>(
      `SELECT id FROM media_assets WHERE course_id = $1 ORDER BY created_at ASC`,
      [courseId],
    )
    ids = owned.rows.map((asset) => asset.id)
  }
  if (!ids.includes(assetId)) ids.push(assetId)
  await tx.query(`UPDATE courses SET plan_asset_ids = $2, updated_at = now() WHERE id = $1`, [
    courseId,
    ids,
  ])
  return ids
}

export async function setPlanSelectionTx(
  tx: PoolClient,
  courseId: string,
  input: { planMode: string; planAssetIds: string[] | null },
): Promise<void> {
  await tx.query(
    `UPDATE courses SET plan_mode = $2, plan_asset_ids = $3, updated_at = now() WHERE id = $1`,
    [courseId, input.planMode, input.planAssetIds],
  )
}

export async function nextPlanVersionTx(tx: PoolClient, courseId: string): Promise<number> {
  const row = await tx.query<{ version: number }>(
    `SELECT COALESCE(MAX(version), 0) + 1 AS version FROM course_plans WHERE course_id = $1`,
    [courseId],
  )
  return row.rows[0]?.version ?? 1
}

export function findApprovedPlanIdTx(tx: PoolClient, courseId: string): Promise<string | null> {
  return tx
    .query<{ id: string }>(
      `SELECT id FROM course_plans
        WHERE course_id = $1 AND status = 'approved'
        ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
      [courseId],
    )
    .then((result) => result.rows[0]?.id ?? null)
}

/** 占位草案内容（沿用旧批准版）：与 plans/service 的 contentOf 同口径。 */
export function placeholderContentOf(row: CoursePlanRow): {
  skeleton: unknown
  conceptMap: unknown
  glossary: unknown
  sectionPlan: unknown
  violations: unknown
} {
  const rawSkeleton = (row.skeleton as { nodes?: unknown } | null) ?? { nodes: [] }
  return {
    skeleton: { nodes: normalizeOutlineNodes((rawSkeleton.nodes as never) ?? []) },
    conceptMap: row.concept_map ?? { concepts: [], edges: [] },
    glossary: row.glossary ?? { items: [] },
    sectionPlan: row.section_plan ?? { lessons: [] },
    violations: row.violations ?? [],
  }
}

function dedupeIds(ids: string[]): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const id of ids) {
    if (seen.has(id)) continue
    seen.add(id)
    result.push(id)
  }
  return result
}

/**
 * A 只补这节：向 section_id == 目标节的骨架节点与挂靠该节的课时 sourceUnitIds
 * 前插新素材单元（去重、新单元优先，进简报时不被 8 条截断挤掉）。
 * 节点原无绑定但课时有绑定时，把原有绑定接在新单元之后，别弄丢旧素材。
 */
export async function prependAssetUnitsToSectionTx(
  tx: PoolClient,
  planId: string,
  sectionId: string,
  unitIds: string[],
): Promise<boolean> {
  const result = await tx.query<{ skeleton: unknown; section_plan: unknown }>(
    `SELECT skeleton, section_plan FROM course_plans WHERE id = $1 FOR UPDATE`,
    [planId],
  )
  const row = result.rows[0]
  if (!row) return false
  const sk = planSkeletonView.safeParse(row.skeleton)
  const sp = planSectionPlanView.safeParse(row.section_plan)
  if (!sk.success || !sp.success) return false
  const existingBound = boundUnitIdsOf(
    { nodes: sk.data.nodes.map((node) => ({ id: node.id, parentId: node.parentId, sourceUnitIds: node.sourceUnitIds })) },
    sp.data.lessons.map((lesson) => ({ sectionId: lesson.sectionId, sourceUnitIds: lesson.sourceUnitIds })),
    sectionId,
  )
  const nodes = sk.data.nodes.map((node) =>
    node.id === sectionId
      ? { ...node, sourceUnitIds: dedupeIds([...unitIds, ...existingBound]) }
      : node,
  )
  const lessons = sp.data.lessons.map((lesson) =>
    lesson.sectionId === sectionId
      ? { ...lesson, sourceUnitIds: dedupeIds([...unitIds, ...lesson.sourceUnitIds]) }
      : lesson,
  )
  await tx.query(`UPDATE course_plans SET skeleton = $2::jsonb, section_plan = $3::jsonb, updated_at = now() WHERE id = $1`, [
    planId,
    JSON.stringify({ nodes }),
    JSON.stringify({ lessons }),
  ])
  return true
}

/** 节回 pending 整节重跑：产物字段清零、run_attempts 保留（回灌预算不归零）。 */
export async function resetSectionForRerunTx(
  tx: PoolClient,
  courseId: string,
  sectionId: string,
): Promise<{ title: string; attempts: number } | null> {
  const result = await tx.query<{ title: string; run_attempts: number }>(
    `UPDATE sections
        SET status = 'pending', run_status = 'pending', run_last_error = NULL, run_heartbeat_at = NULL,
            placeholder = '{}'::jsonb, body_status = 'none', body = NULL, dsl_version = NULL,
            design = NULL, quality = NULL, updated_at = now()
      WHERE course_id = $1 AND section_id = $2
      RETURNING title, run_attempts`,
    [courseId, sectionId],
  )
  const row = result.rows[0]
  return row ? { title: row.title, attempts: Number(row.run_attempts ?? 0) } : null
}

export function listSectionBodies(courseId: string): Promise<{ section_id: string; body: string | null }[]> {
  return query<{ section_id: string; body: string | null }>(
    `SELECT section_id, body FROM sections WHERE course_id = $1`,
    [courseId],
  )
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

/** 删除重做骨架的占位草案（trigger_note 精确匹配 `{"materialAppend":"<decisionId>"}`）。 */
export async function deletePlaceholderDraftTx(
  tx: PoolClient,
  courseId: string,
  decisionId: string,
): Promise<number> {
  const result = await tx.query(
    `DELETE FROM course_plans WHERE course_id = $1 AND status = 'draft' AND trigger_note = $2`,
    [courseId, JSON.stringify({ materialAppend: decisionId })],
  )
  return result.rowCount ?? 0
}
