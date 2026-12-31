import 'server-only'
import type { PoolClient } from 'pg'
import {
  DSL_VERSION,
  normalizeArtifactKey,
  type BodyEditResponse,
  type DslAst,
  type EditRevisionKind,
  type RevisionView,
  type SessionUser,
  type WidgetType,
} from '@trend-suite/contracts'
import { DslSyntaxError, diffStructure, parseDsl, structuralProfileOfAst } from '@trend-suite/dsl'
import { findSection, type SectionRow } from '@/server/content/repo'
import { withTransaction } from '@/server/lib/db'
import { badRequest, conflict, HttpError, notFound } from '@/server/lib/http'
import * as widgetsRepo from '@/server/content/widgets/repo'
import { checkSectionIntegrity, newIssuesOf } from './integrity'
import * as repo from './repo'
import { insertRevision, type RevisionRow } from './revisions-repo'
import { bodyHashOf, getSectionContent } from './section-content'
import { loadValidatorBundle } from './validator-deps'
import type { ValidatorDeps } from './validator'

/**
 * 轻量编辑的保存管线（教师端需求 T17；arch/05 §12）：正文编辑、图块专用操作、
 * K 线编辑、修订回退都从这里落库——运行互斥 → 乐观锁 → 语法 → 结构守卫 →
 * 完整性增量 → 正文与修订留痕同一事务。服务端自己改写的正文（图块 / K 线）
 * 与回退跳过结构守卫（结构差异如实记在修订的 structural 上）。
 */

/** 回放课件快照（K 线修订 before/after 里的课件三元：spec + 证明）。 */
export type WidgetSnapshot = {
  id: string
  type: WidgetType
  code: string
  specVersion: number
  spec: Record<string, unknown>
  proofs: { assertion: string; params: Record<string, unknown>; detail: string }[]
}

export type CommitBodyInput = {
  actor: SessionUser
  courseId: string
  sectionId: string
  body: string
  /** 乐观锁：与库内正文 sha256 不符即 409；回退不带（以当前正文为 before 快照）。 */
  baseHash?: string
  kind: EditRevisionKind
  note?: string
  skipStructureGuard?: boolean
  /** 快照附加字段（K 线修订带 stocks 与回放课件）；body 恒在。 */
  snapshot?: { before?: Record<string, unknown>; after?: Record<string, unknown> }
  /** 课件覆盖：K 线改代码后的课件在事务里落库，完整性检查先按这份新清单判。 */
  widgets?: {
    rows: widgetsRepo.WidgetRow[]
    validations: widgetsRepo.WidgetValidationRow[]
  }
  /** 与正文落库同一事务的附带写入。 */
  inTransaction?: (tx: PoolClient) => Promise<void>
}

export type EditableSection = {
  section: SectionRow
  content: repo.SectionContentRow
}

/** 编辑前置：节存在、不在制作中、baseHash（带则必比）与库内正文一致。 */
export async function assertSectionEditable(
  courseId: string,
  sectionId: string,
  baseHash?: string,
): Promise<EditableSection> {
  const section = await findSection(courseId, sectionId)
  if (!section) throw notFound('节不存在')
  if (section.run_status === 'running') throw conflict('本节正在制作中，等本轮结束再编辑')
  const content = await repo.findSectionContent(courseId, sectionId)
  if (!content) throw notFound('节不存在')
  if (content.body_format === 'deck') {
    throw new HttpError(409, 'deck_not_editable', '页版课件不支持轻量编辑，请重新制作后再改')
  }
  if (baseHash !== undefined && bodyHashOf(content.body) !== baseHash) {
    throw conflict('正文已被更新，请刷新后重试')
  }
  return { section, content }
}

export function toRevisionView(row: RevisionRow): RevisionView {
  return {
    id: row.id,
    sectionId: row.section_id,
    kind: row.kind,
    structural: row.structural,
    note: row.note,
    actorName: row.actor_name,
    createdAt: new Date(row.created_at).toISOString(),
  }
}

export async function commitBody(input: CommitBodyInput): Promise<BodyEditResponse & { sectionTitle: string }> {
  const { actor, courseId, sectionId } = input
  const { section, content } = await assertSectionEditable(courseId, sectionId, input.baseHash)
  const dslVersion = content.dsl_version ?? DSL_VERSION

  let ast: DslAst
  try {
    ast = parseDsl(input.body, dslVersion)
  } catch (err) {
    const message = err instanceof DslSyntaxError ? err.message : '正文解析失败'
    throw badRequest(`正文语法有误：${message}`, { path: 'body', message })
  }

  let reasons: string[] = []
  if (content.body !== null) {
    try {
      reasons = diffStructure(structuralProfileOfAst(parseDsl(content.body, dslVersion)), structuralProfileOfAst(ast))
    } catch {
      reasons = ['原正文无法解析']
    }
  }
  if (!input.skipStructureGuard && reasons.length > 0) {
    throw new HttpError(422, 'edit_rejected', `结构性改动走生产回灌：${reasons.join('；')}`)
  }

  const bundle = await loadValidatorBundle(courseId, sectionId)
  const widgets = input.widgets?.rows ?? bundle.widgets
  const validations =
    input.widgets?.validations ?? (widgets.length === 0 ? [] : await widgetsRepo.listValidations(widgets.map((row) => row.id)))
  const deps = input.widgets
    ? { ...bundle.deps, ...replayCodesOf(widgets), ...labKeysOf(widgets) }
    : bundle.deps
  const after = checkSectionIntegrity({ ast, deps, widgets, validations, figures: bundle.figures })
  let fresh = after
  if (content.body !== null) {
    try {
      fresh = newIssuesOf(
        checkSectionIntegrity({ ast: parseDsl(content.body, dslVersion), deps, widgets, validations, figures: bundle.figures }),
        after,
      )
    } catch {
      // 原正文本就解析失败：新正文必须干净。
    }
  }
  if (fresh.length > 0) {
    const first = fresh[0]!
    const message = first.line === null ? first.message : `${first.message}（第 ${first.line} 行）`
    throw new HttpError(422, 'edit_rejected', `改动未通过完整性检查：${message}`, { path: 'body', message })
  }

  const revision = await withTransaction(async (tx) => {
    await repo.saveSectionBody({ courseId, sectionId, dslVersion, body: input.body }, tx)
    await input.inTransaction?.(tx)
    return insertRevision(
      {
        courseId,
        sectionId,
        kind: input.kind,
        structural: reasons.length > 0,
        actorId: actor.id,
        actorName: actor.displayName ?? actor.username,
        ...(input.note !== undefined ? { note: input.note } : {}),
        before: { ...input.snapshot?.before, body: content.body },
        after: { ...input.snapshot?.after, body: input.body },
      },
      tx,
    )
  })

  const { content: view } = await getSectionContent(actor, courseId, sectionId)
  return { content: view, revision: toRevisionView(revision), sectionTitle: section.title }
}

function replayCodesOf(widgets: widgetsRepo.WidgetRow[]): Pick<ValidatorDeps, 'replayCodes'> {
  const replayCodes = new Map<string, number>()
  for (const row of widgets) {
    if (row.type !== 'bar-replay-decision' || !row.code) continue
    replayCodes.set(row.code, (replayCodes.get(row.code) ?? 0) + 1)
  }
  return { replayCodes }
}

function labKeysOf(widgets: widgetsRepo.WidgetRow[]): Pick<ValidatorDeps, 'labKeys'> {
  const labKeys = new Map<string, number>()
  for (const row of widgets) {
    if (row.type !== 'interactive-artifact' || !row.code) continue
    const key = normalizeArtifactKey(row.code)
    labKeys.set(key, (labKeys.get(key) ?? 0) + 1)
  }
  return { labKeys }
}
