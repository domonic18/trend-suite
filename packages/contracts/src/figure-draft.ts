import { z } from 'zod/v4'
import { SVG_MAX_BYTES } from './figures'
import {
  chipContrastParams,
  chipHorizontalParams,
  statInlineParams,
  timelineParams,
} from './figure-params'

/**
 * 图示**草稿**契约（arch/05 §8，zod/v4 子路径）：生产 agent 交给 write_figure_spec 的形状。
 *
 * 与 figure-params.ts 的关系：草稿里 diagram 的 params **就是**模板参数形状本身
 * （不是 record<string, unknown>）——模型看得见每个字段与取值域，就不会把
 * `items` 写成对象、把 `leftCount` 写成字符串（端到端实测踩过：形状只写在提示词
 * 散文里，草稿 schema 是自由键值对，模型看不见就乱填，服务端复检必然拒绝）。
 *
 * 模板与参数形状一一对应，故用四个 template 字面量的分支而非「template + 自由 params」。
 */

const caption = z.string().min(1).max(80)
const unitId = z.string().regex(/^su_[0-9a-f]{16}$/)

const keyframeDraft = z.strictObject({
  kind: z.literal('keyframe'),
  caption,
  /** 证据锚：素材单元 id（不可编造，服务端复检会查存在性）。 */
  unitId,
  /** 取帧毫秒（主推，与 search_source_units 的 startMs/endMs 同单位）；缺省取单元中点。 */
  atMs: z.number().int().min(0).optional(),
  /** 兼容旧字段：取帧秒（落单元窗内）；与 atMs 同传时以 atMs 为准。 */
  secHint: z.number().int().min(0).optional(),
})

const generatedDraft = z.strictObject({
  kind: z.literal('generated'),
  caption,
  /** 画面描述（装饰图，禁止承载教学信息）。 */
  prompt: z.string().min(1).max(500),
})

const diagramBase = {
  kind: z.literal('diagram'),
  caption,
  unitId: unitId.optional(),
}

/**
 * 自由教学矢量图（arch/06 §3.1）：模型自绘结构/逻辑/周期示意图，服务端清洗器
 * 按元素与属性白名单 + 主题变量颜色把关后才落库（形状关只管体积上限）。
 */
const svgDraft = z.strictObject({
  kind: z.literal('svg'),
  caption,
  /** 可选证据锚：本图若临摹讲师原片画面则指向该素材单元。 */
  unitId: unitId.optional(),
  /** SVG 原文（≤48KB）：只用白名单元素/属性，颜色一律 var(--p-*) / var(--k-*)。 */
  svg: z.string().min(1).max(SVG_MAX_BYTES),
})

export const figureDraft = z.union([
  keyframeDraft,
  generatedDraft,
  svgDraft,
  z.strictObject({
    ...diagramBase,
    template: z.literal('chip-contrast'),
    params: chipContrastParams,
  }),
  z.strictObject({
    ...diagramBase,
    template: z.literal('chip-horizontal'),
    params: chipHorizontalParams,
  }),
  z.strictObject({
    ...diagramBase,
    template: z.literal('timeline'),
    params: timelineParams,
  }),
  z.strictObject({
    ...diagramBase,
    template: z.literal('stat-inline'),
    params: statInlineParams,
  }),
])
export type FigureDraft = z.infer<typeof figureDraft>

/** 步骤 4 产物：图示规格数组。 */
export const figureDraftProduct = z.object({
  figures: z.array(figureDraft).min(1).max(12),
})
export type FigureDraftProduct = z.infer<typeof figureDraftProduct>
