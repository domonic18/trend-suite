import 'server-only'
import { query, queryOne } from '@/server/lib/db'

export type CourseRow = {
  id: string
  owner_id: string
  title: string
  status: string
  position: number
  theme: string
  cover_path: string | null
  courseware_format: 'dsl' | 'deck'
  created_at: Date
  updated_at: Date
}

const COURSE_COLUMNS =
  'id, owner_id, title, status, position, theme, cover_path, courseware_format, created_at, updated_at'

export async function insertCourse(input: {
  id: string
  ownerId: string
  title: string
  /** 目录先验（可选）：文本与目录树同源，落已有列（不加列）。 */
  outlineText?: string
  outline?: unknown
  /** 课程目标：建课时就给 Agent 的方向（落已有列 goal）。 */
  goal?: string
  /** 参与本课建设的素材 id（可跨课选用；落已有列 plan_asset_ids）。 */
  planAssetIds?: string[] | null
  /** 规划模式：有目录先验 = follow_manual，没有 = smart（Agent 代拟）。 */
  planMode?: string
}): Promise<CourseRow> {
  const row = await queryOne<CourseRow>(
    `INSERT INTO courses (id, owner_id, title, outline_text, outline, goal, plan_asset_ids, plan_mode)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7::text[], $8)
     RETURNING ${COURSE_COLUMNS}`,
    [
      input.id,
      input.ownerId,
      input.title,
      input.outlineText ?? null,
      input.outline === undefined ? null : JSON.stringify(input.outline),
      input.goal ?? null,
      input.planAssetIds && input.planAssetIds.length > 0 ? input.planAssetIds : null,
      input.planMode ?? null,
    ],
  )
  if (!row) throw new Error('课程写入失败')
  return row
}

/**
 * 这些素材里哪些真的属于这位教师：上传者本人（含独立上传、未归属课程的），
 * 或归属课程的属主（跨课选用素材归属课程不变，这门课只是把它选进来用）。
 */
export function listOwnedAssetIds(ownerId: string, assetIds: string[]): Promise<string[]> {
  if (assetIds.length === 0) return Promise.resolve([])
  return query<{ id: string }>(
    `SELECT m.id FROM media_assets m
       LEFT JOIN courses c ON c.id = m.course_id
      WHERE m.id = ANY($2::text[])
        AND ($1 = m.created_by OR $1 = c.owner_id)`,
    [ownerId, assetIds],
  ).then((rows) => rows.map((row) => row.id))
}

export function listCoursesByOwner(ownerId: string): Promise<CourseRow[]> {
  return query<CourseRow>(
    `SELECT ${COURSE_COLUMNS} FROM courses WHERE owner_id = $1 ORDER BY created_at DESC`,
    [ownerId],
  )
}

export function listAllCourses(): Promise<CourseRow[]> {
  return query<CourseRow>(`SELECT ${COURSE_COLUMNS} FROM courses ORDER BY created_at DESC`)
}

export function findCourseById(id: string): Promise<CourseRow | null> {
  return queryOne<CourseRow>(`SELECT ${COURSE_COLUMNS} FROM courses WHERE id = $1`, [id])
}

export async function updateCourseTitle(id: string, title: string): Promise<CourseRow | null> {
  return queryOne<CourseRow>(
    `UPDATE courses SET title = $2, updated_at = now() WHERE id = $1 RETURNING ${COURSE_COLUMNS}`,
    [id, title],
  )
}

export async function updateCourseTheme(id: string, theme: string): Promise<CourseRow | null> {
  return queryOne<CourseRow>(
    `UPDATE courses SET theme = $2, updated_at = now() WHERE id = $1 RETURNING ${COURSE_COLUMNS}`,
    [id, theme],
  )
}

/** 切换课件格式（文章版 / 页版）：之后重产的节按它走，已产出的节保持原格式。 */
export async function updateCoursewareFormat(id: string, format: 'dsl' | 'deck'): Promise<CourseRow | null> {
  return queryOne<CourseRow>(
    `UPDATE courses SET courseware_format = $2, updated_at = now() WHERE id = $1 RETURNING ${COURSE_COLUMNS}`,
    [id, format],
  )
}

export async function updateCourseCoverPath(id: string, coverPath: string | null): Promise<CourseRow | null> {
  return queryOne<CourseRow>(
    `UPDATE courses SET cover_path = $2, updated_at = now() WHERE id = $1 RETURNING ${COURSE_COLUMNS}`,
    [id, coverPath],
  )
}

/** 删除课程：素材 / 方案 / 生产 / 会话线程全部级联（各表外键 ON DELETE CASCADE）。 */
export function deleteCourseById(id: string): Promise<void> {
  return query(`DELETE FROM courses WHERE id = $1`, [id]).then(() => undefined)
}

/** 课程摘要行：素材、方案、生产三处的进度合一行（教师端课程卡与侧栏要显示）。 */
export type CourseSummaryRow = {
  id: string
  owner_id: string
  title: string
  status: string
  theme: string
  cover_path: string | null
  courseware_format: 'dsl' | 'deck'
  created_at: Date
  updated_at: Date
  asset_count: number
  ready_asset_count: number
  plan_status: string | null
  plan_version: number | null
  plan_skeleton: unknown
  plan_ack_at: Date | null
  section_count: number
  done_section_count: number
}

/**
 * 课程摘要：一条 SQL 把素材数、当前方案、生产进度取齐。
 *
 * 用标量子查询而不是 join 聚合——join 三张表再 group by 会在素材多的课程上
 * 把行数放大三个量级；课程列表是每个页面都要打的接口。
 *
 * 当前方案 = 状态为 draft 或 approved 的最新版本（superseded/rejected 是历史）。
 */
export function listCourseSummaries(ownerId: string | null): Promise<CourseSummaryRow[]> {
  return query<CourseSummaryRow>(
    `SELECT c.id, c.owner_id, c.title, c.status, c.theme, c.cover_path, c.courseware_format, c.created_at, c.updated_at,
            (SELECT count(*)::int FROM media_assets m
              WHERE m.course_id = c.id) AS asset_count,
            (SELECT count(*)::int FROM media_assets m
              WHERE m.course_id = c.id AND m.status = 'ready') AS ready_asset_count,
            p.status AS plan_status,
            p.version AS plan_version,
            p.skeleton AS plan_skeleton,
            c.plan_ack_at,
            (SELECT count(*)::int FROM sections s
              WHERE s.course_id = c.id) AS section_count,
            (SELECT count(*)::int FROM sections s
              WHERE s.course_id = c.id AND s.status = 'complete') AS done_section_count
       FROM courses c
       LEFT JOIN LATERAL (
         SELECT status, version, skeleton FROM course_plans cp
          WHERE cp.course_id = c.id AND cp.status IN ('draft', 'approved')
          ORDER BY cp.version DESC
          LIMIT 1
       ) p ON TRUE
      WHERE ($1::text IS NULL OR c.owner_id = $1)
      ORDER BY c.created_at DESC`,
    [ownerId],
  )
}

// ---------------------------------------------------------------- sections（节行读取，arch/03 §2.2）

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
  /** 本节存的课件格式：dsl = body 是教材 DSL；deck = body 为空，内容在 deck_* 列。 */
  body_format: 'dsl' | 'deck'
  /** 节级 Agent 的教学设计（T12 / arch/05 §7.1）；null = 还没写。 */
  design: Record<string, unknown> | null
  /** 质量复核记录 { result, error }（contracts sectionQualityRecord 的 jsonb 形态）。 */
  quality: Record<string, unknown> | null
  created_at: Date
  updated_at: Date
}

const SECTION_COLUMNS =
  'id, course_id, section_id, title, sort_order, status, run_status, run_attempts, run_last_error, run_heartbeat_at, placeholder, body_status, body_format, design, quality, created_at, updated_at'

export { SECTION_COLUMNS }

/** 单节读取：content（正文提交）与 production（运行态）共用的一份节行真相。 */
export function findSection(courseId: string, sectionId: string): Promise<SectionRow | null> {
  return queryOne<SectionRow>(
    `SELECT ${SECTION_COLUMNS} FROM sections WHERE course_id = $1 AND section_id = $2`,
    [courseId, sectionId],
  )
}
