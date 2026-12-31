import 'server-only'
import {
  countOutlineLevels,
  courseThemeId,
  parseOutlineText,
  type CourseSummaryView,
  type CourseStatus,
  type CourseThemeId,
  type CourseView,
  type CoursewareFormat,
  type SessionUser,
} from '@trend-suite/contracts'
import { HttpError, badRequest, forbidden, notFound, payloadTooLarge, unprocessableMedia } from '@/server/lib/http'
import { newId } from '@/server/lib/ids'
import { sniffImageExt } from '@/server/lib/image-sniff'
import { coverKeyOf, coversPrefixOf, getMediaStore } from '@/server/pipeline/store'
import { signCoverUrl } from './cover-url'
import * as repo from './repo'

/** 课程行里视图要用的那几列（整表行与摘要行都满足）。 */
type CourseViewRow = {
  id: string
  owner_id: string
  title: string
  status: string
  theme: string
  cover_path: string | null
  courseware_format: string
  created_at: Date
  updated_at: Date
}

function toCourseView(row: CourseViewRow): CourseView {
  return {
    id: row.id,
    title: row.title,
    status: row.status as CourseStatus,
    ownerId: row.owner_id,
    theme: courseThemeId.catch('classic').parse(row.theme),
    coverUrl: row.cover_path ? signCoverUrl(row.id) : null,
    coursewareFormat: row.courseware_format === 'deck' ? 'deck' : 'dsl',
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  }
}

/** 骨架里层级合法的节点——jsonb 是历史数据，只认得出层级的才算数。 */
function levelNodesOf(skeleton: unknown): { level: 1 | 2 | 3 }[] {
  if (!skeleton || typeof skeleton !== 'object') return []
  const nodes = (skeleton as { nodes?: unknown }).nodes
  if (!Array.isArray(nodes)) return []
  const out: { level: 1 | 2 | 3 }[] = []
  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue
    const level = (node as { level?: unknown }).level
    if (level === 1 || level === 2 || level === 3) out.push({ level })
  }
  return out
}

function toCourseSummaryView(row: repo.CourseSummaryRow): CourseSummaryView {
  const counts = countOutlineLevels(levelNodesOf(row.plan_skeleton))
  return {
    ...toCourseView(row),
    assetCount: row.asset_count,
    readyAssetCount: row.ready_asset_count,
    planStatus: row.plan_status === 'approved' ? 'approved' : row.plan_status === 'draft' ? 'draft' : 'none',
    planVersion: row.plan_version,
    planAcked: row.plan_ack_at != null,
    chapterCount: counts.chapters,
    lessonCount: counts.sections,
    sectionCount: row.section_count,
    doneSectionCount: row.done_section_count,
  }
}

/**
 * 新建课程（恒为草稿——producer 只写草稿，签批与发布是运营的事，arch/01 端职责边界）。
 *
 * 建课只给课程名、目标与人工目录先验；素材在方案页挑选（封面墙选完由
 * Agent 带参起草，勾选关系落 courses.plan_asset_ids）。
 */
export async function createCourse(
  ownerId: string,
  title: string,
  input: { outlineText?: string; goal?: string } = {},
): Promise<CourseView> {
  // 目录先验：文本与目录树同源。认不出的层级不拦建课——教师可在方案页改格式重提。
  const text = (input.outlineText ?? '').trim()
  let outline: unknown
  if (text.length > 0) {
    const parsed = parseOutlineText(text)
    if (parsed.issues.length === 0) outline = { nodes: parsed.nodes }
  }
  const goal = (input.goal ?? '').trim()
  const row = await repo.insertCourse({
    id: newId('course'),
    ownerId,
    title,
    ...(text.length > 0 ? { outlineText: text } : {}),
    ...(outline === undefined ? {} : { outline }),
    ...(goal.length > 0 ? { goal } : {}),
    // 有目录先验就沿用它做骨架；没有就让 Agent 依据目标与素材代拟一版。
    planMode: text.length > 0 ? 'follow_manual' : 'smart',
  })
  return toCourseView(row)
}

/** 教师看自己的课；运营与管理员看全部。 */
export function listCoursesFor(user: SessionUser): Promise<CourseView[]> {
  const rows =
    user.role === 'producer'
      ? repo.listCoursesByOwner(user.id)
      : repo.listAllCourses()
  return rows.then((list) => list.map(toCourseView))
}

/**
 * 课程列表（带进度摘要）：教师看自己的课；运营与管理员看全部。
 *
 * 工作台的课程卡与侧栏要显示「这门课到哪一步了」——素材数、方案状态、
 * 生产节数都从这里出，前端不再自己拼。
 */
export async function listCourseSummariesFor(user: SessionUser): Promise<CourseSummaryView[]> {
  const rows = await repo.listCourseSummaries(user.role === 'producer' ? user.id : null)
  return rows.map(toCourseSummaryView)
}

/**
 * 取一门课并校验可见性：教师只能碰自己的课，运营与管理员不限。
 * 素材、方案、生产等一切挂在课程下的动作都走这里。
 */
export async function getCourseForUser(user: SessionUser, courseId: string): Promise<CourseView> {
  const row = await repo.findCourseById(courseId)
  if (!row) throw notFound('课程不存在')
  if (user.role === 'producer' && row.owner_id !== user.id) {
    throw forbidden('该课程不属于你')
  }
  return toCourseView(row)
}

/**
 * 已发布课程写保护（教师端需求 T18）：发布后教师/Agent/MCP 的写操作全部被挡，
 * 先由运营下线再改，避免线上教材被草改。
 */
export function assertCourseEditable(course: Pick<CourseView, 'status'>): void {
  if (course.status === 'published') {
    throw new HttpError(409, 'course_published', '课程已发布：请先由运营下线后再修改')
  }
}

/**
 * 写动作的权限口径（唯一实现）：producer 只能动自己的课，admin 兼具 producer
 * 权限不限归属，operator 只读不可写。方案、对话、制作等一切写动作都走这里，
 * 此前 plans 与 agent-chat 各写一份，权限措辞已经漂过一次。
 */
export async function requireOwnedCourse(user: SessionUser, courseId: string): Promise<CourseView> {
  const course = await getCourseForUser(user, courseId)
  if (user.role !== 'admin' && (user.role !== 'producer' || course.ownerId !== user.id)) {
    throw forbidden('只有课程所属教师可以执行该操作')
  }
  assertCourseEditable(course)
  return course
}

/** 改名（教师只能改自己的课；运营与管理员不限）。 */
export async function renameCourse(user: SessionUser, courseId: string, title: string): Promise<CourseView> {
  const course = await getCourseForUser(user, courseId)
  assertCourseEditable(course)
  const row = await repo.updateCourseTitle(courseId, title.trim())
  if (!row) throw notFound('课程不存在')
  return toCourseView(row)
}

/** 切换课程主题色：写权限同改名（教师只改自己的课）；未知主题值契约层已挡。 */
export async function updateCourseTheme(
  user: SessionUser,
  courseId: string,
  theme: CourseThemeId,
): Promise<CourseView> {
  await requireOwnedCourse(user, courseId)
  const row = await repo.updateCourseTheme(courseId, theme)
  if (!row) throw notFound('课程不存在')
  return toCourseView(row)
}

/**
 * 切换课件格式（文章版 / 页版，arch/06 §14）：之后重产的节按新格式走，已产出的节
 * 保持落库时的格式——两种格式的节可以在同一门课里并存。写权限同改名。
 */
export async function updateCoursewareFormat(
  user: SessionUser,
  courseId: string,
  format: CoursewareFormat,
): Promise<CourseView> {
  await requireOwnedCourse(user, courseId)
  const row = await repo.updateCoursewareFormat(courseId, format)
  if (!row) throw notFound('课程不存在')
  return toCourseView(row)
}

export const COURSE_COVER_MAX_BYTES = 5 * 1024 * 1024

/**
 * 上传 / 替换课程封面（教师端需求 T1）：raw 字节一步直传，类型按魔数识别；
 * 每课只保留一张，先清前缀再写新键，避免旧扩展名残留。已发布课程不可改。
 */
export async function uploadCourseCover(
  user: SessionUser,
  courseId: string,
  bytes: Uint8Array,
): Promise<CourseView> {
  await requireOwnedCourse(user, courseId)
  if (bytes.byteLength === 0) throw badRequest('上传内容为空')
  if (bytes.byteLength > COURSE_COVER_MAX_BYTES) throw payloadTooLarge('封面图片不能超过 5MB')
  const ext = sniffImageExt(bytes)
  if (!ext) throw unprocessableMedia('只支持 PNG / JPEG / WebP 图片（按文件内容识别）')

  const store = getMediaStore()
  await store.removePrefix(coversPrefixOf(courseId))
  await store.putBytes(coverKeyOf(courseId, ext), Buffer.from(bytes))
  const row = await repo.updateCourseCoverPath(courseId, coverKeyOf(courseId, ext))
  if (!row) throw notFound('课程不存在')
  return toCourseView(row)
}

/** 移除课程封面（已发布课程不可改）：删对象字节并把列置空。 */
export async function removeCourseCover(user: SessionUser, courseId: string): Promise<CourseView> {
  await requireOwnedCourse(user, courseId)
  await getMediaStore().removePrefix(coversPrefixOf(courseId))
  const row = await repo.updateCourseCoverPath(courseId, null)
  if (!row) throw notFound('课程不存在')
  return toCourseView(row)
}

/**
 * 删除课程：挂在其下的素材、方案、生产与对话线程一并级联删除，不可恢复。
 * 幂等：课程不存在（已删过 / 列表 stale）视为删除成功——前端二次点击不再报 404。
 */
export async function deleteCourse(user: SessionUser, courseId: string): Promise<void> {
  const row = await repo.findCourseById(courseId)
  if (!row) return
  if (user.role === 'producer' && row.owner_id !== user.id) {
    throw forbidden('该课程不属于你')
  }
  assertCourseEditable(toCourseView(row))
  await repo.deleteCourseById(courseId)
  try {
    await getMediaStore().removePrefix(coversPrefixOf(courseId))
  } catch {
    // 封面字节清理失败不阻断删课：行已删，残留对象不可达。
  }
}
