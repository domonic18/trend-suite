import { z } from 'zod'
import { courseThemeId } from './courses'
import { coursewareFormat, deckView } from './deck'
import { idShape } from './ids'
import { caseStockView } from './market'
import { figureView } from './figures'
import { widgetView } from './widgets'

/**
 * 节教材内容视图（迭代 6）：正文 DSL 原文 + 三路图示 + 被引用的 source units
 * 内联展开——管理台预览单次取全，锚点回溯不出二次请求。
 */

export const sourceUnitView = z.object({
  id: z.string().regex(idShape.sourceUnit),
  assetId: z.string().regex(idShape.mediaAsset),
  startMs: z.number().int().min(0),
  endMs: z.number().int().min(0),
  text: z.string(),
  visualDesc: z.string().nullable(),
  chartType: z.string().nullable(),
  teachingPoints: z.array(z.string()),
  frameIds: z.array(z.string()),
  /** 素材已产出 HLS 才可播（管理台预览片段卡/回溯卡用）。 */
  playable: z.boolean(),
})
export type SourceUnitView = z.infer<typeof sourceUnitView>

export const sectionContentBodyStatus = z.enum(['none', 'draft', 'rejected'])
export type SectionContentBodyStatus = z.infer<typeof sectionContentBodyStatus>

export const sectionContentView = z.object({
  courseId: z.string().regex(idShape.course),
  /** 课程内大纲展示号（如 '1-1'）。 */
  sectionId: z.string().min(1),
  title: z.string(),
  /** 课程主题色：课件正文、配图卡片与预览页背景按它呈现（课程级，可切换）。 */
  theme: courseThemeId,
  dslVersion: z.number().int().min(1).nullable(),
  /** 正文 DSL 原文（渲染在客户端现场完成，存渲染后 HTML 反例——arch/06 §10）。 */
  body: z.string().nullable(),
  /** 正文 sha256（无正文为 null）：轻量编辑的乐观锁基线（T17，baseHash 与此比对）。 */
  bodyHash: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
  bodyStatus: sectionContentBodyStatus,
  /** 本节课件格式：dsl = 读 body；deck = 读 deck（body 为 null）。 */
  format: coursewareFormat,
  /** 页版整页（format=deck 时给出；文章版为 null）。 */
  deck: deckView.nullable(),
  figures: z.array(figureView),
  /** 本节正文引用到的 source units（去重，按出现顺序）。 */
  units: z.array(sourceUnitView),
  caseStocks: z.array(caseStockView),
  /** 本节已落库的课件（11 类白名单）+ 断言证明状态（迭代 7）。 */
  widgets: z.array(widgetView),
})
  // 页版节没有正文：格式与内容自相矛盾的形状拒收（服务端永远不会产出，读侧防脏数据）。
  .refine((value) => value.format !== 'deck' || value.body === null, {
    path: ['body'],
    message: '页版节不带正文',
  })
export type SectionContentView = z.infer<typeof sectionContentView>

export const sectionContentResponse = z.object({ content: sectionContentView })
export type SectionContentResponse = z.infer<typeof sectionContentResponse>

/** 管理台预览播放签发（arch/06 §4 两种签发之一；学员端按节签发留迭代 9）。 */
export const hlsPlayback = z.object({
  url: z.string().min(1),
  expiresAt: z.string(),
})
export type HlsPlayback = z.infer<typeof hlsPlayback>
export const hlsPlaybackResponse = z.object({ playback: hlsPlayback })
export type HlsPlaybackResponse = z.infer<typeof hlsPlaybackResponse>
