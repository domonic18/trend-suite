import 'server-only'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  AGENT_NOTE_KIND,
  DSL_VERSION,
  type BodyEditResponse,
  type CourseFiguresResponse,
  type FigureBlockPatchRequest,
  type FigureUploadResponse,
  type RevertRequest,
  type RevertResponse,
  type RevisionListResponse,
  type SectionBodyEditRequest,
  type SessionUser,
} from '@trend-suite/contracts'
import { parseDsl } from '@trend-suite/dsl'
import { revertKlineRevision } from '@/server/content/quotes/edit-service'
import { getCourseForUser, requireOwnedCourse } from '@/server/content/service'
import { recordSystemEvent } from '@/server/agent-runtime/repo'
import { newId } from '@/server/lib/ids'
import { badRequest, conflict, notFound, payloadTooLarge, unprocessableMedia } from '@/server/lib/http'
import { getMediaStore } from '@/server/pipeline/store'
import { assertSectionEditable, commitBody, toRevisionView } from './body-commit'
import { findRevisionById, listRevisions } from './revisions-repo'
import * as repo from './repo'
import { toFigureView } from './section-content'

/**
 * 教材轻量编辑（教师端需求 T17；arch/05 §12）：正文整节保存、`:::figure` 块换图 /
 * 删图、图片上传、修订列表与回退。写权限同其他课程写动作（producer 本人 / admin）；
 * 每笔改动恒为 draft、留痕可回退；K 线属性编辑在 quotes/edit-service（共用 body-commit）。
 */

export const FIGURE_UPLOAD_MAX_BYTES = 5 * 1024 * 1024
const CAPTION_MAX = 200
const FIGURE_ID_ATTR = /figureId=("?)fig_[0-9a-f]{16}("?)/

export async function editSectionBody(
  actor: SessionUser,
  courseId: string,
  sectionId: string,
  input: SectionBodyEditRequest,
): Promise<BodyEditResponse> {
  await requireOwnedCourse(actor, courseId)
  const result = await commitBody({
    actor,
    courseId,
    sectionId,
    body: input.body,
    baseHash: input.baseHash,
    kind: 'body',
    ...(input.note !== undefined ? { note: input.note } : {}),
  })
  await recordSystemEvent(
    courseId,
    'production',
    AGENT_NOTE_KIND.sectionBodyEdited,
    `「${result.sectionTitle}」正文已由教师直接修改（措辞 / 样式，保持草稿）。`,
    'info',
    { sectionId, sectionTitle: result.sectionTitle },
  )
  return { content: result.content, revision: result.revision }
}

export async function listSectionRevisions(
  actor: SessionUser,
  courseId: string,
  sectionId: string,
): Promise<RevisionListResponse> {
  await getCourseForUser(actor, courseId)
  const rows = await listRevisions(courseId, sectionId)
  return { revisions: rows.map(toRevisionView) }
}

export async function revertRevision(
  actor: SessionUser,
  courseId: string,
  sectionId: string,
  revisionId: string,
  input: RevertRequest,
): Promise<RevertResponse> {
  await requireOwnedCourse(actor, courseId)
  const revision = await findRevisionById(courseId, revisionId)
  if (!revision) throw notFound('修订不存在')
  if (revision.kind === 'kline') {
    return revertKlineRevision(actor, courseId, sectionId, revision.before_snapshot, input)
  }
  const before = revision.before_snapshot
  if (typeof before.body !== 'string') throw conflict('这笔修订没有正文快照，无法回退')
  const result = await commitBody({
    actor,
    courseId,
    sectionId,
    body: before.body,
    kind: 'revert',
    skipStructureGuard: true,
    ...(input.note !== undefined ? { note: input.note } : {}),
  })
  await recordSystemEvent(
    courseId,
    'production',
    AGENT_NOTE_KIND.sectionBodyReverted,
    `「${result.sectionTitle}」正文已回退到修订 ${revisionId.slice(-6)} 之前的状态。`,
    'info',
    { sectionId, sectionTitle: result.sectionTitle },
  )
  return { content: result.content, revision: result.revision }
}

// ---------------------------------------------------------------- :::figure 块专用操作

export async function patchFigureBlock(
  actor: SessionUser,
  courseId: string,
  sectionId: string,
  input: FigureBlockPatchRequest,
): Promise<BodyEditResponse> {
  await requireOwnedCourse(actor, courseId)
  const { section, content } = await assertSectionEditable(courseId, sectionId, input.baseHash)
  if (content.body === null) throw conflict('正文尚未落库，无法操作图示块')
  let ast
  try {
    ast = parseDsl(content.body, content.dsl_version ?? DSL_VERSION)
  } catch (err) {
    throw conflict(`正文解析失败，先修复语法再换图：${(err as Error).message}`)
  }
  const segment = ast.segments.find((item) => item.type === 'block' && item.block.line === input.line)
  if (!segment || segment.type !== 'block' || segment.block.directive !== 'figure') {
    throw badRequest(`第 ${input.line} 行不是图示块`, { path: 'line', message: `第 ${input.line} 行不是图示块` })
  }
  const oldFigureId = segment.block.attrs.figureId ?? ''
  const lines = content.body.split('\n')

  let body: string
  let kind: 'figure_replace' | 'figure_remove'
  let note: string
  let after: Record<string, unknown>
  if (input.action.type === 'replace') {
    const figure = await repo.findFigureById(input.action.figureId)
    if (!figure || figure.course_id !== courseId) throw notFound('图示不存在')
    // 跨节选图 = 复制一行进本节（复用字节 / SVG / 帧），本节图示集才认得这个 figureId。
    const inSection = figure.section_id === sectionId ? figure : await copyFigureToSection(figure, sectionId)
    const index = input.line - 1
    if (!FIGURE_ID_ATTR.test(lines[index] ?? '')) {
      throw badRequest('该图示块没有 figureId 属性，无法换图', { path: 'line', message: '图示块缺 figureId' })
    }
    lines[index] = lines[index]!.replace(FIGURE_ID_ATTR, (_m, quote: string) => `figureId=${quote}${inSection.id}${quote}`)
    body = lines.join('\n')
    kind = 'figure_replace'
    note = `换图「${inSection.caption}」`
    after = { figureId: inSection.id, caption: inSection.caption }
  } else {
    const closeAt = lines.findIndex((line, i) => i >= input.line && line.trim() === ':::')
    if (closeAt === -1) throw conflict('图示块未闭合，先修复语法再删图')
    lines.splice(input.line - 1, closeAt - input.line + 2)
    body = lines.join('\n')
    kind = 'figure_remove'
    note = '删除图示块'
    after = { figureId: null }
  }

  const result = await commitBody({
    actor,
    courseId,
    sectionId,
    body,
    kind,
    skipStructureGuard: true,
    snapshot: { before: { figureId: oldFigureId }, after },
  })
  await recordSystemEvent(
    courseId,
    'production',
    kind === 'figure_replace' ? AGENT_NOTE_KIND.figureReplaced : AGENT_NOTE_KIND.figureRemoved,
    `「${section.title}」${note}（第 ${input.line} 行的图示块）。`,
    'info',
    { sectionId, sectionTitle: section.title },
  )
  return { content: result.content, revision: result.revision }
}

async function copyFigureToSection(figure: repo.FigureRow, sectionId: string): Promise<repo.FigureRow> {
  const id = newId('figure')
  const caption = await uniqueCaption(figure.course_id, sectionId, figure.kind, figure.caption)
  await repo.upsertFigure({
    id,
    courseId: figure.course_id,
    sectionId,
    kind: figure.kind,
    caption,
    unitId: figure.unit_id,
    assetId: figure.asset_id,
    sec: figure.sec,
    template: figure.template,
    params: figure.params,
    prompt: figure.prompt,
    imageModelId: figure.image_model_id,
    path: figure.path,
    frameId: figure.frame_id,
    svg: figure.svg,
  })
  const row = await repo.findFigureById(id)
  if (!row) throw new Error('图示复制落库未返回行')
  return row
}

/** 课程图示库（素材库面板）：换图时按 id 选用，跨节的图复制进本节。 */
export async function listCourseFigureViews(
  actor: SessionUser,
  courseId: string,
): Promise<CourseFiguresResponse> {
  await getCourseForUser(actor, courseId)
  const rows = await repo.listCourseFigures(courseId)
  return { figures: rows.map(toFigureView) }
}

// ---------------------------------------------------------------- 图片上传

/** 魔数嗅探：只认 PNG / JPEG / WebP（扩展名不可信）。 */
export function sniffImageExt(bytes: Uint8Array): 'png' | 'jpg' | 'webp' | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'png'
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg'
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return 'webp'
  }
  return null
}

/**
 * 教师本地上传一张图：字节落本地媒体目录（与 generated 同一落位），登记为
 * uploaded 行——不自动替换正文，教师在素材库里点选换图。
 */
export async function uploadFigureImage(
  actor: SessionUser,
  courseId: string,
  sectionId: string,
  bytes: Uint8Array,
  name: string,
): Promise<FigureUploadResponse> {
  await requireOwnedCourse(actor, courseId)
  const { section } = await assertSectionEditable(courseId, sectionId)
  if (bytes.byteLength === 0) throw badRequest('上传内容为空')
  if (bytes.byteLength > FIGURE_UPLOAD_MAX_BYTES) throw payloadTooLarge('图片不能超过 5MB')
  const ext = sniffImageExt(bytes)
  if (!ext) throw unprocessableMedia('只支持 PNG / JPEG / WebP 图片（按文件内容识别）')

  const id = newId('figure')
  const base = (name.split(/[\\/]/).pop() ?? '').replace(/\.[^.]+$/, '').trim() || '上传图片'
  const caption = await uniqueCaption(courseId, sectionId, 'uploaded', base.slice(0, CAPTION_MAX))
  const dir = getMediaStore().figuresDir(id)
  const file = join(dir, `upload.${ext}`)
  await mkdir(dir, { recursive: true })
  await writeFile(file, Buffer.from(bytes))

  await repo.upsertFigure({
    id,
    courseId,
    sectionId,
    kind: 'uploaded',
    caption,
    unitId: null,
    assetId: null,
    sec: null,
    template: null,
    params: null,
    prompt: null,
    imageModelId: null,
    path: file,
    frameId: null,
    svg: null,
  })
  const row = await repo.findFigureById(id)
  if (!row) throw new Error('图示上传落库未返回行')
  await recordSystemEvent(
    courseId,
    'production',
    AGENT_NOTE_KIND.figureUploaded,
    `「${section.title}」上传了图片「${caption}」（素材库可选用）。`,
    'info',
    { sectionId, sectionTitle: section.title },
  )
  return { figure: toFigureView(row) }
}

async function uniqueCaption(
  courseId: string,
  sectionId: string,
  kind: repo.FigureRow['kind'],
  base: string,
): Promise<string> {
  const rows = await repo.listFigures(courseId, sectionId)
  const taken = new Set(rows.filter((row) => row.kind === kind).map((row) => row.caption))
  if (!taken.has(base)) return base
  for (let n = 2; ; n++) {
    const candidate = `${base.slice(0, CAPTION_MAX - String(n).length - 1)}-${n}`
    if (!taken.has(candidate)) return candidate
  }
}
