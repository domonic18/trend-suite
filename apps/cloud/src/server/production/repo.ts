import 'server-only'
import type { PoolClient } from 'pg'
import { query, queryOne } from '@/server/lib/db'
import { newId } from '@/server/lib/ids'
import type { ProductionSectionCounts, SectionDesign, SectionQuality, SectionQualityRecord } from '@trend-suite/contracts'
import { sectionDesign, sectionQuality, sectionQualityRecord } from '@trend-suite/contracts'

/**
 * 节级生产的数据访问（arch/03 §2.2 sections）。
 * 不变量：sections.status pending → complete，对外只认 complete（绝不部分落库）；
 * 运行态在 run_* 列（pending / running / suspended / complete），挂起不混入对外 status。
 * production_tasks（旧九步逐步行）停写保留——溯源历史仍可查。
 */

export type SectionRow = {
  id: string
  course_id: string
  section_id: string
  title: string
  sort_order: number
  status: 'pending' | 'complete'
  run_status: 'pending' | 'running' | 'suspended' | 'complete' | null
  run_attempts: number
  run_last_error: string | null
  run_heartbeat_at: Date | null
  placeholder: Record<string, unknown>
  body_status: 'none' | 'draft' | 'rejected'
  /** 节级 Agent 的教学设计（T12 / arch/05 §7.1）；null = 还没写。 */
  design: Record<string, unknown> | null
  /** 质量复核记录 { result, error }（contracts sectionQualityRecord 的 jsonb 形态）。 */
  quality: Record<string, unknown> | null
  created_at: Date
  updated_at: Date
}

const SECTION_COLUMNS =
  'id, course_id, section_id, title, sort_order, status, run_status, run_attempts, run_last_error, run_heartbeat_at, placeholder, body_status, design, quality, created_at, updated_at'

/**
 * 批准方案时播种：只保证 sections 行（运行态默认 pending）。
 * 幂等：ON CONFLICT DO NOTHING——批准微调后新节补种，既有节不复活（断点语义）。
 */
export async function seedProduction(
  courseId: string,
  sections: { sectionId: string; title: string; order: number }[],
  tx?: PoolClient,
): Promise<void> {
  const exec: (sql: string, params: unknown[]) => Promise<unknown> = tx
    ? (sql, params) => tx.query(sql, params)
    : (sql, params) => query(sql, params)
  for (const section of sections) {
    await exec(
      `INSERT INTO sections (id, course_id, section_id, title, sort_order, run_status)
       VALUES ($1, $2, $3, $4, $5, 'pending')
       ON CONFLICT (course_id, section_id) DO NOTHING`,
      [newId('section'), courseId, section.sectionId, section.title, section.order],
    )
  }
}

export function listSections(courseId: string): Promise<SectionRow[]> {
  return query<SectionRow>(
    `SELECT ${SECTION_COLUMNS} FROM sections WHERE course_id = $1 ORDER BY sort_order ASC`,
    [courseId],
  )
}

export function findSection(courseId: string, sectionId: string): Promise<SectionRow | null> {
  return queryOne<SectionRow>(
    `SELECT ${SECTION_COLUMNS} FROM sections WHERE course_id = $1 AND section_id = $2`,
    [courseId, sectionId],
  )
}

/** 节运行开始：pending/suspended → running，attempts+1，心跳起跳。返回累计尝试序号（换新对话的重试按它分键）。 */
export async function startSectionRun(courseId: string, sectionId: string): Promise<number> {
  const rows = await query<{ run_attempts: number }>(
    `UPDATE sections
     SET run_status = 'running', run_attempts = run_attempts + 1,
         run_heartbeat_at = now(), updated_at = now()
     WHERE course_id = $1 AND section_id = $2 AND run_status <> 'complete'
     RETURNING run_attempts`,
    [courseId, sectionId],
  )
  return Number(rows[0]?.run_attempts ?? 0)
}

/**
 * 节运行完成：run_status 与对外 status 同事务翻 complete（绝不部分落库——
 * 这一步只有 submit_review 通过且产物齐备后才走到）。
 */
export async function completeSectionRun(
  courseId: string,
  sectionId: string,
  verdict: 'pass' | 'needs_work',
): Promise<void> {
  await query(
    `UPDATE sections
     SET run_status = 'complete', status = 'complete',
         run_last_error = NULL, run_heartbeat_at = now(),
         placeholder = placeholder || $3::jsonb, updated_at = now()
     WHERE course_id = $1 AND section_id = $2`,
    [courseId, sectionId, JSON.stringify({ review: { verdict } })],
  )
}

/** 节运行挂起（工具拒绝超限 / 预算触线 / 模型不可用）：原因落 run_last_error。 */
export async function suspendSectionRun(courseId: string, sectionId: string, message: string): Promise<void> {
  await query(
    `UPDATE sections
     SET run_status = 'suspended', run_last_error = $3, run_heartbeat_at = now(), updated_at = now()
     WHERE course_id = $1 AND section_id = $2`,
    [courseId, sectionId, message.slice(0, 500)],
  )
}

/** 节运行回 pending（可重试的暂时性失败——同 job 内还会再试）。 */
export async function requeueSectionRun(courseId: string, sectionId: string, message: string): Promise<void> {
  await query(
    `UPDATE sections
     SET run_status = 'pending', run_last_error = $3, updated_at = now()
     WHERE course_id = $1 AND section_id = $2`,
    [courseId, sectionId, message.slice(0, 500)],
  )
}

/**
 * 停止后的节回 pending（成果保留，重跑覆盖写）——停止不是失败，不落原因。
 * runner 在工具边界读到 CANCELED 后调它；否则节会停在 running 态误导看板。
 */
export async function stopSectionRun(courseId: string, sectionId: string): Promise<void> {
  await query(
    `UPDATE sections
     SET run_status = 'pending', run_heartbeat_at = now(), updated_at = now()
     WHERE course_id = $1 AND section_id = $2 AND run_status = 'running'`,
    [courseId, sectionId],
  )
}

/**
 * 崩溃续跑：running 节回 pending（整节重跑，产物覆盖写——产物按工具原子落库，
 * 重跑不会产生半成品）。无条件重置是安全的：活跃 job 唯一索引保证每课只有一个
 * runner，job 起点的 running 节必是孤儿认领。
 */
export async function resetRunningSections(courseId: string): Promise<number> {
  const rows = await query<{ section_id: string }>(
    `UPDATE sections SET run_status = 'pending', updated_at = now()
     WHERE course_id = $1 AND run_status = 'running'
     RETURNING section_id`,
    [courseId],
  )
  return rows.length
}

/**
 * 重试挂起节：run_status 回 pending、attempts 清零、原因清空。
 * 返回 false = 节不在挂起态（调用方据此 409，无副作用）。
 */
export async function retrySectionRun(courseId: string, sectionId: string): Promise<boolean> {
  const rows = await query<{ section_id: string }>(
    `UPDATE sections SET run_status = 'pending', run_attempts = 0, run_last_error = NULL, updated_at = now()
     WHERE course_id = $1 AND section_id = $2 AND run_status = 'suspended'
     RETURNING section_id`,
    [courseId, sectionId],
  )
  return rows.length > 0
}

/** 正在跑的节（停止点：教师按下停止时停在哪节）。 */
export function listRunningSections(courseId: string): Promise<SectionRow[]> {
  return query<SectionRow>(
    `SELECT ${SECTION_COLUMNS} FROM sections
      WHERE course_id = $1 AND run_status = 'running'
      ORDER BY sort_order ASC`,
    [courseId],
  )
}

export type SectionProductCounts = ProductionSectionCounts

/** 看板产物计数：从产物表现算（案例股/图示/课件/回放课件/正文字数）。 */
export async function sectionProductCounts(courseId: string, sectionId: string): Promise<ProductionSectionCounts> {
  const row = await queryOne<{
    case_stocks: number
    figures: number
    widgets: number
    replay_widgets: number
    body_chars: number
  }>(
    `SELECT
       (SELECT COUNT(*)::int FROM section_case_stocks cs WHERE cs.course_id = s.course_id AND cs.section_id = s.section_id) AS case_stocks,
       (SELECT COUNT(*)::int FROM figures f WHERE f.course_id = s.course_id AND f.section_id = s.section_id) AS figures,
       (SELECT COUNT(*)::int FROM widget_specs w WHERE w.course_id = s.course_id AND w.section_id = s.section_id AND w.type <> 'bar-replay-decision') AS widgets,
       (SELECT COUNT(*)::int FROM widget_specs w WHERE w.course_id = s.course_id AND w.section_id = s.section_id AND w.type = 'bar-replay-decision') AS replay_widgets,
       (SELECT COALESCE(LENGTH(s.body), 0)::int FROM sections s2 WHERE s2.id = s.id) AS body_chars
     FROM sections s
     WHERE s.course_id = $1 AND s.section_id = $2`,
    [courseId, sectionId],
  )
  return {
    caseStocks: Number(row?.case_stocks ?? 0),
    figures: Number(row?.figures ?? 0),
    widgets: Number(row?.widgets ?? 0),
    replayWidgets: Number(row?.replay_widgets ?? 0),
    bodyChars: Number(row?.body_chars ?? 0),
  }
}

/** 评审结论（submit_review 落 placeholder.review）；无记录为 null。 */
export function reviewVerdictOf(section: SectionRow): 'pass' | 'needs_work' | null {
  const review = section.placeholder?.review as { verdict?: unknown } | undefined
  return review?.verdict === 'pass' || review?.verdict === 'needs_work' ? review.verdict : null
}

/** 质量复核结果（右栏节行）：有分数才给；复核员出错 / 未复核 → null。 */
export function qualityResultOf(section: SectionRow): SectionQuality | null {
  const result = section.quality?.result
  if (!result || typeof result !== 'object') return null
  const parsed = sectionQuality.safeParse(result)
  return parsed.success ? parsed.data : null
}

/** 节级 Agent 落库的教学设计（右栏节行 / critic 快照）；没写或形状不合 → null。 */
export function designOf(section: SectionRow): SectionDesign | null {
  if (!section.design || typeof section.design !== 'object') return null
  const parsed = sectionDesign.safeParse(section.design)
  return parsed.success ? parsed.data : null
}

/** 落教学设计（可重写——节 Agent 返工时覆盖）。 */
export async function saveSectionDesign(sectionRowId: string, design: SectionDesign): Promise<void> {
  await query(`UPDATE sections SET design = $2::jsonb, updated_at = now() WHERE id = $1`, [
    sectionRowId,
    JSON.stringify(sectionDesign.parse(design)),
  ])
}

/** 落质量复核记录（最新一次覆盖）：有分数 → result；复核员出错 → result 为 null、error 带原因。 */
export async function saveSectionQuality(sectionRowId: string, record: SectionQualityRecord): Promise<void> {
  await query(`UPDATE sections SET quality = $2::jsonb, updated_at = now() WHERE id = $1`, [
    sectionRowId,
    JSON.stringify(sectionQualityRecord.parse(record)),
  ])
}

/** 溯源计数：本节累计的模型调用条数（旧逐步行与新节级 refType 都算）。 */
export async function countSectionRuns(courseId: string, sectionId: string): Promise<number> {
  const row = await queryOne<{ count: number }>(
    `SELECT COUNT(*)::int AS count
     FROM ai_runs r
     WHERE (
       (r.ref_type = 'production_task' AND r.ref_id IN (
         SELECT t.id FROM production_tasks t
         WHERE t.course_id = $1 AND t.section_id = $2
       ))
       OR (r.ref_type = 'production_section' AND r.ref_id = (
         SELECT s.id FROM sections s WHERE s.course_id = $1 AND s.section_id = $2
       ))
     )`,
    [courseId, sectionId],
  )
  return Number(row?.count ?? 0)
}
