import { z } from 'zod'
import { idShape } from './ids'
import { DIAGRAM_TEMPLATE_NAMES } from './figure-params'

/**
 * 图示五路（arch/05 §8 / arch/06 §3）：keyframe 讲师原始画面（按 source unit
 * 时间戳取帧）、diagram 确定性 SVG 模板图、generated 文生图（仅装饰，
 * 禁止承载教学信息）、svg 自由教学矢量图（模型自绘，服务端清洗器把关）、
 * uploaded 教师轻量编辑上传的本地图片（T17，字节落本地媒体目录）。
 * 配额：keyframe ≤6/节、diagram ≤4/节、svg ≤4/节、generated 章≤3 课≤24；uploaded 不设配额。
 */

export const figureKind = z.enum(['keyframe', 'diagram', 'generated', 'svg', 'uploaded'])
export type FigureKind = z.infer<typeof figureKind>

/**
 * 自由教学矢量图（arch/06 §3.1）的硬约束：清洗器与提示词共用同一份常量。
 * 体积按字节计（UTF-8），元素数与嵌套深度防「巨型 SVG 拖垮渲染」。
 */
export const SVG_MAX_BYTES = 48_000
export const SVG_MAX_ELEMENTS = 400
export const SVG_MAX_DEPTH = 12
export const SVG_ASPECT_MIN = 0.4
export const SVG_ASPECT_MAX = 4

/**
 * 自由 SVG 唯一允许的颜色来源：浅色族（base.css）与深色族（console-tokens.css）
 * 都有覆写的主题变量——硬编码颜色在深色主题下必然不可读，故清洗器直接拒。
 */
export const SVG_THEME_VARS = [
  '--p-ink',
  '--p-mut',
  '--p-faint',
  '--p-pri',
  '--p-pri-deep',
  '--p-pri-soft',
  '--p-soft',
  '--p-line',
  '--p-bg',
  '--p-acc',
  '--p-acc-soft',
  '--p-warn',
  '--p-warn-soft',
  '--p-err',
  '--p-err-soft',
  '--k-up',
  '--k-down',
] as const

/** diagram 模板白名单 v1（arch/06 §3）：扩模板需冻结版本并同步渲染器。 */
export const diagramTemplate = z.enum(DIAGRAM_TEMPLATE_NAMES)
export type DiagramTemplate = z.infer<typeof diagramTemplate>

export const figureView = z.object({
  id: z.string().regex(idShape.figure),
  /** 课程内大纲展示号（如 '1-1'），与 productionWorkspaceView 的节行 sectionId 同口径。 */
  sectionId: z.string().min(1),
  kind: figureKind,
  caption: z.string().min(1),
  unitId: z.string().nullable(),
  assetId: z.string().nullable(),
  /** keyframe 取帧秒（落所引 unit 窗内）；其余恒 null。 */
  sec: z.number().nullable(),
  template: diagramTemplate.nullable(),
  params: z.record(z.string(), z.unknown()).nullable(),
  /** diagram 模板渲好的 SVG / svg 自由矢量图经清洗器放行的原文。 */
  svg: z.string().nullable(),
  /** keyframe 帧图 / generated 成图 / uploaded 上传图的短时签名 URL；diagram 与 svg 恒 null。 */
  url: z.string().nullable(),
  /** generated 的生成提示词（审计）。 */
  prompt: z.string().nullable(),
})
export type FigureView = z.infer<typeof figureView>

export const figureListResponse = z.object({ figures: z.array(figureView) })
export type FigureListResponse = z.infer<typeof figureListResponse>
