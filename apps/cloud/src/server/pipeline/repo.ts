import 'server-only'
import { MEDIA_UPLOAD_TTL_SECONDS } from '@trend-suite/contracts'
import { query, queryOne } from '@/server/lib/db'

export type MediaAssetRow = {
  id: string
  course_id: string | null
  created_by: string | null
  original_name: string | null
  source_path: string | null
  sha256: string | null
  byte_size: string | null
  duration_s: string | null
  status: string
  hls_path: string | null
  video_ok: boolean
  audio_ok: boolean
  error_code: string | null
  error_message: string | null
  expected_byte_size: string | null
  expected_sha256: string | null
  upload_expires_at: Date | null
  process_step: string
  process_progress: string
  process_message: string | null
  segment_count: number
  frame_count: number
  created_at: Date
  updated_at: Date
}

/** 素材行全列（course_id / created_by 可空：素材独立上传，归属在建课勾选时建立）。 */
const COLUMNS = [
  'id',
  'course_id',
  'created_by',
  'original_name',
  'source_path',
  'sha256',
  'byte_size',
  'duration_s',
  'status',
  'hls_path',
  'video_ok',
  'audio_ok',
  'error_code',
  'error_message',
  'expected_byte_size',
  'expected_sha256',
  'upload_expires_at',
  'process_step',
  'process_progress',
  'process_message',
  'segment_count',
  'frame_count',
  'created_at',
  'updated_at',
].join(', ')

/**
 * 哪些方案引用了这些证据单元。
 *
 * 引用落在两处：骨架节点的 sourceUnitIds 与分节计划的课时 sourceUnitIds。
 * 删掉被引用的理解单元会让方案里的出处悬空——所以删前先问一句。
 *
 * 不按课程过滤：素材可以被多门课选用，别家的方案引用了这些单元同样要挡住删除。
 * 方案表（course_plans）归 content 域管，但这条守卫只服务素材重跑/删除
 * （stages 的 assertUnderstandingNotReferenced），留在 pipeline 免去反向依赖。
 */
export async function findPlansReferencingUnits(input: {
  unitIds: string[]
}): Promise<{ planId: string; version: number }[]> {
  if (input.unitIds.length === 0) return []
  const rows = await query<{ id: string; version: number }>(
    `SELECT id, version FROM course_plans
      WHERE (
        EXISTS (
          SELECT 1 FROM jsonb_array_elements(COALESCE(skeleton->'nodes', '[]'::jsonb)) AS node
           WHERE (node->'sourceUnitIds') ?| $1::text[])
        OR EXISTS (
          SELECT 1 FROM jsonb_array_elements(COALESCE(section_plan->'lessons', '[]'::jsonb)) AS lesson
           WHERE (lesson->'sourceUnitIds') ?| $1::text[])
      )
      ORDER BY version DESC`,
    [input.unitIds],
  )
  return rows.map((row) => ({ planId: row.id, version: row.version }))
}

/** 一批课程的标题：素材卡要标出归属课程（跨课程全局视角）。 */
export async function listCourseTitles(courseIds: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>()
  if (courseIds.length === 0) return map
  const rows = await query<{ id: string; title: string }>(
    `SELECT id, title FROM courses WHERE id = ANY($1::text[])`,
    [courseIds],
  )
  for (const row of rows) map.set(row.id, row.title)
  return map
}

/** 一批素材各自最早的关键帧 id（首帧缩略图）：DISTINCT ON 一次查齐，不逐素材打库。 */
export async function listFirstFrameIds(assetIds: string[]): Promise<Map<string, string>> {
  const map = new Map<string, string>()
  if (assetIds.length === 0) return map
  const rows = await query<{ asset_id: string; id: string }>(
    `SELECT DISTINCT ON (asset_id) asset_id, id
     FROM media_frames
     WHERE asset_id = ANY($1::text[])
     ORDER BY asset_id, at_ms ASC`,
    [assetIds],
  )
  for (const row of rows) map.set(row.asset_id, row.id)
  return map
}

export async function insertAsset(input: {
  id: string
  /** 可空：素材独立上传入库时不挂课程。 */
  courseId?: string | undefined
  createdBy: string
  fileName: string
  expectedByteSize: number
  expectedSha256?: string | undefined
}): Promise<MediaAssetRow> {
  const row = await queryOne<MediaAssetRow>(
    `INSERT INTO media_assets (id, course_id, created_by, original_name, expected_byte_size, expected_sha256, upload_expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, now() + make_interval(secs => $7))
     RETURNING ${COLUMNS}`,
    [
      input.id,
      input.courseId ?? null,
      input.createdBy,
      input.fileName,
      input.expectedByteSize,
      input.expectedSha256 ?? null,
      MEDIA_UPLOAD_TTL_SECONDS,
    ],
  )
  if (!row) throw new Error('素材写入失败')
  return row
}

/**
 * 重开一个直传凭据的有效期。签发与校验必须读到同一个到期点，
 * 所以到期点存在库里而不是各自现算（arch/05 §3.1）。
 */
export async function refreshUploadExpiry(id: string): Promise<Date> {
  const row = await queryOne<{ upload_expires_at: Date }>(
    `UPDATE media_assets
     SET upload_expires_at = now() + make_interval(secs => $2), updated_at = now()
     WHERE id = $1
     RETURNING upload_expires_at`,
    [id, MEDIA_UPLOAD_TTL_SECONDS],
  )
  if (!row) throw new Error('素材更新失败')
  return row.upload_expires_at
}

export function findAssetById(id: string): Promise<MediaAssetRow | null> {
  return queryOne<MediaAssetRow>(`SELECT ${COLUMNS} FROM media_assets WHERE id = $1`, [id])
}

/**
 * 同一上传者、同名、同大小、同归属（课程可空时 NULL 与 NULL 相配）的待上传素材——
 * 重试时复用它，不产生重复素材（教师端需求 T4）。
 */
export function findReusableAsset(input: {
  courseId: string | null
  createdBy: string
  fileName: string
  expectedByteSize: number
}): Promise<MediaAssetRow | null> {
  return queryOne<MediaAssetRow>(
    `SELECT ${COLUMNS} FROM media_assets
     WHERE course_id IS NOT DISTINCT FROM $1
       AND created_by = $2
       AND original_name = $3 AND expected_byte_size = $4 AND status = 'awaiting_upload'
     ORDER BY created_at DESC
     LIMIT 1`,
    [input.courseId, input.createdBy, input.fileName, input.expectedByteSize],
  )
}

/**
 * 课程可见的素材：本课自己的素材 + 规划时勾选的跨课素材。
 *
 * 素材库是跨课程的全局视角（需求 T4），一份素材可以被多门课选用：
 * 勾选关系落在 courses.plan_asset_ids，归属课程（media_assets.course_id）不变。
 */
export function listAssetsByCourse(courseId: string): Promise<MediaAssetRow[]> {
  return query<MediaAssetRow>(
    `SELECT ${COLUMNS} FROM media_assets
      WHERE course_id = $1
         OR id = ANY(COALESCE((SELECT plan_asset_ids FROM courses WHERE id = $1), ARRAY[]::text[]))
      ORDER BY created_at DESC`,
    [courseId],
  )
}

/** 按 id 取素材（教师勾选参与规划的那几份，可跨课）。 */
export function listAssetsByIds(assetIds: string[]): Promise<MediaAssetRow[]> {
  if (assetIds.length === 0) return Promise.resolve([])
  return query<MediaAssetRow>(
    `SELECT ${COLUMNS} FROM media_assets WHERE id = ANY($1::text[]) ORDER BY created_at DESC`,
    [assetIds],
  )
}

/**
 * 素材库视角（教师端需求 T4：素材独立上传，库全局）：上传者本人的素材
 * （含未归属课程的）+ 名下课程里的素材。ownerId 传 null = 全部（运营视角）。
 */
export function listAssetsByOwner(ownerId: string | null): Promise<MediaAssetRow[]> {
  return query<MediaAssetRow>(
    `SELECT ${COLUMNS} FROM media_assets
      WHERE ($1::text IS NULL
             OR created_by = $1
             OR course_id IN (SELECT id FROM courses WHERE owner_id = $1))
      ORDER BY updated_at DESC`,
    [ownerId],
  )
}

export async function markUploaded(
  id: string,
  input: {
    byteSize: number
    sha256: string
    durationS: number | null
    videoOk: boolean
    audioOk: boolean
    sourcePath: string
  },
): Promise<MediaAssetRow> {
  const row = await queryOne<MediaAssetRow>(
    `UPDATE media_assets
     SET status = 'uploaded', byte_size = $2, sha256 = $3, duration_s = $4,
         video_ok = $5, audio_ok = $6, source_path = $7,
         error_code = NULL, error_message = NULL, updated_at = now()
     WHERE id = $1
     RETURNING ${COLUMNS}`,
    [
      id,
      input.byteSize,
      input.sha256,
      input.durationS,
      input.videoOk,
      input.audioOk,
      input.sourcePath,
    ],
  )
  if (!row) throw new Error('素材更新失败')
  return row
}

export function deleteAsset(id: string): Promise<void> {
  return query(`DELETE FROM media_assets WHERE id = $1`, [id]).then(() => undefined)
}
