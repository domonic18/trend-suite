import { z } from 'zod'
import { sectionContentView } from './content'
import { dslErrorCode } from './dsl'
import { figureView } from './figures'
import { idShape } from './ids'
import { marketPeriod, sectionQuotesView } from './market'

/**
 * 教材轻量编辑与发布就绪度契约（教师端需求 T15/T17；arch/05 §12）。
 * 轻量编辑只许改表现层与措辞——结构守卫（packages/dsl structure.ts）与完整性
 * 检查（checkSectionIntegrity）都在服务端保存管线里跑；这里只有入参与视图。
 * 并发用正文 bodyHash（sha256）做乐观锁：baseHash 与库内不符即 409。
 */

export const sha256Hex = /^[0-9a-f]{64}$/

export const editRevisionKind = z.enum([
  'body',
  'figure_replace',
  'figure_remove',
  'figure_upload',
  'kline',
  'revert',
])
export type EditRevisionKind = z.infer<typeof editRevisionKind>

/** 正文保存（PUT …/body）：body 为整节 DSL 原文；note 是教师备注（可空）。 */
export const sectionBodyEditRequest = z.object({
  body: z.string().min(1).max(30_000),
  baseHash: z.string().regex(sha256Hex),
  note: z.string().max(200).optional(),
})
export type SectionBodyEditRequest = z.infer<typeof sectionBodyEditRequest>

/** 修订留痕行（section_edit_revisions）：before/after 快照只在服务端，教师面看摘要。 */
export const revisionView = z.object({
  id: z.string().regex(idShape.revision),
  sectionId: z.string().min(1),
  kind: editRevisionKind,
  structural: z.boolean(),
  note: z.string(),
  actorName: z.string(),
  createdAt: z.string(),
})
export type RevisionView = z.infer<typeof revisionView>

export const revisionListResponse = z.object({ revisions: z.array(revisionView) })
export type RevisionListResponse = z.infer<typeof revisionListResponse>

/** 一次成功落库的编辑：新内容视图（含新 bodyHash）+ 这笔修订。 */
export const bodyEditResponse = z.object({ content: sectionContentView, revision: revisionView })
export type BodyEditResponse = z.infer<typeof bodyEditResponse>

/** 回退（POST …/body/revisions/[revisionId]/revert）：按 before 快照走同一条保存管线。 */
export const revertRequest = z.object({ note: z.string().max(200).optional() })
export type RevertRequest = z.infer<typeof revertRequest>
export const revertResponse = bodyEditResponse
export type RevertResponse = BodyEditResponse

// ---------------------------------------------------------------- 图片专用操作

/**
 * `:::figure` 块的专用改动（PATCH …/body/figure-block）：教师不能手改容器块，
 * 换图 / 删图走这里——服务端只动该行的 figureId 属性或整块删除，结构守卫不适用，
 * 完整性检查照跑（新 figureId 必须可解析）。
 */
export const figureBlockPatchRequest = z.object({
  /** 块首行在正文中的 1-based 行号（parseDsl 的 block.line）。 */
  line: z.number().int().min(1),
  baseHash: z.string().regex(sha256Hex),
  action: z.union([
    z.object({ type: z.literal('replace'), figureId: z.string().regex(idShape.figure) }),
    z.object({ type: z.literal('remove') }),
  ]),
})
export type FigureBlockPatchRequest = z.infer<typeof figureBlockPatchRequest>

/** 图片上传（PUT …/figures/upload?name=…，raw body）：落一张 uploaded 图示，不自动替换正文。 */
export const figureUploadResponse = z.object({ figure: figureView })
export type FigureUploadResponse = z.infer<typeof figureUploadResponse>

/** 课程图示库（素材库面板）：全课程各节图示，换图时按 id 选用。 */
export const courseFiguresResponse = z.object({ figures: z.array(figureView) })
export type CourseFiguresResponse = z.infer<typeof courseFiguresResponse>

// ---------------------------------------------------------------- K 线编辑

const stockCode = z.string().regex(/^\d{6}$/)
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

/**
 * 案例股属性编辑（PATCH …/case-stocks）：改代码会同步改写正文引用与回放课件
 * （结构性修订，留痕可回退）；fetch=false 只用缓存行情（不拉源）。
 */
export const klineEditRequest = z.object({
  baseHash: z.string().regex(sha256Hex),
  stockId: z.string().regex(idShape.caseStock),
  patch: z
    .object({
      code: stockCode.optional(),
      period: marketPeriod.optional(),
      windowStart: isoDate.optional(),
    })
    .refine((patch) => Object.keys(patch).length > 0, '至少改一项'),
  fetch: z.boolean().default(true),
})
export type KlineEditRequest = z.infer<typeof klineEditRequest>

export const klineEditResponse = z.object({
  content: sectionContentView,
  quotes: sectionQuotesView,
  revision: revisionView,
  /** 自动修正说明（日线深度不足改周线 / 事件落窗外被剔除 / 行情源不可用等）。 */
  warnings: z.array(z.string()),
})
export type KlineEditResponse = z.infer<typeof klineEditResponse>

// ---------------------------------------------------------------- 发布就绪度

/**
 * 完整性检查自有码（不经 validateDsl，arch/05 §12）：widget_unproven 是必需要断言
 * 缺 pass 证明行（门禁同名）；body_missing / body_syntax_error 是正文未落库 / 解析
 * 失败（归 other 门）；figure_unrenderable 是图示投影到学员视图缺可渲染媒体或说明
 * 文字（归 figure_unresolved 门）。
 */
export const integrityErrorCode = z.enum([
  'widget_unproven',
  'body_missing',
  'body_syntax_error',
  'figure_unrenderable',
  // 页版课件（arch/06 §14）：片段未落库 / 未过白名单 / 引用的行情、关键帧、素材单元不存在
  'deck_missing',
  'deck_invalid',
  'deck_stock_unknown',
  'deck_stock_unavailable',
  'deck_frame_missing',
  'deck_unit_unknown',
])
export type IntegrityErrorCode = z.infer<typeof integrityErrorCode>

/**
 * 五道门禁（arch/05 §12）：门禁码只是呈现层分组，校验真相源仍是 dslErrorCode。
 */
export const readinessGate = z.enum([
  'figure_unresolved',
  'widget_unproven',
  'clip_invalid',
  'annotation_unresolved',
  'replay_unproven',
  'other',
])
export type ReadinessGate = z.infer<typeof readinessGate>

export const readinessIssue = z.object({
  code: z.union([dslErrorCode, integrityErrorCode]),
  line: z.number().int().nullable(),
  message: z.string().min(1),
  /** widget_unproven：缺证明的课件。 */
  widgetIds: z.array(z.string().regex(idShape.widget)).optional(),
})
export type ReadinessIssue = z.infer<typeof readinessIssue>

export const readinessGateState = z.object({
  gate: readinessGate,
  ok: z.boolean(),
  issues: z.array(readinessIssue),
})
export type ReadinessGateState = z.infer<typeof readinessGateState>

export const sectionReadiness = z.object({
  sectionId: z.string().min(1),
  title: z.string(),
  ok: z.boolean(),
  gates: z.array(readinessGateState),
})

/** 签批三态（arch/05 §12）：无签批记录 unsigned；记录的结构指纹与当前一致 signed；结构已变 stale。 */
export const courseApprovalState = z.enum(['unsigned', 'signed', 'stale'])
export type CourseApprovalState = z.infer<typeof courseApprovalState>

export const courseReadiness = z.object({
  courseId: z.string().regex(idShape.course),
  /** full 模式内容指纹（arch/05 §12）。 */
  fingerprint: z.string().regex(sha256Hex),
  approval: courseApprovalState,
  ready: z.boolean(),
  /** 待办数 = 全部已生产节的问题条数之和（未进制作的节不参与）。 */
  todoCount: z.number().int().min(0),
  sections: z.array(sectionReadiness),
})
export type CourseReadiness = z.infer<typeof courseReadiness>

export const courseReadinessResponse = z.object({ readiness: courseReadiness })

/** 课程卡徽标（批量取）。 */
export const readinessBadge = z.object({
  courseId: z.string().regex(idShape.course),
  ready: z.boolean(),
  todoCount: z.number().int().min(0),
  approval: courseApprovalState,
})
export type ReadinessBadge = z.infer<typeof readinessBadge>

export const readinessBatchRequest = z.object({
  courseIds: z.array(z.string().regex(idShape.course)).min(1).max(50),
})
export const readinessBatchResponse = z.object({ items: z.array(readinessBadge) })
export type ReadinessBatchResponse = z.infer<typeof readinessBatchResponse>
