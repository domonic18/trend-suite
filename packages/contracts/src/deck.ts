import { z } from 'zod'

/**
 * 页版课件（deck，arch/06 §14）：一节课件是一叠页。作者（节 Agent）只写正文片段
 * ——HTML，无可执行代码、无外部资源；云端按白名单清洗后存 `sections.deck_html`，
 * 整页（外壳 + 套件 + 真实行情 + 关键帧）在读取时现场装配，宿主以零信任 iframe 承载。
 * 文章版（DSL）与页版是课程级的两种课件格式，同一节只存其中一种。
 */

/** 套件版本：随 `sections.deck_kit_version` 落库，渲染与装配按当前套件走（套件只增能力、不改既有标记）。 */
export const DECK_KIT_VERSION = 1
/** 作者片段的字节上限（不含装配时注入的行情与关键帧）。 */
export const DECK_FRAGMENT_MAX_BYTES = 96_000
/** 装配后整页的字节上限（含内嵌行情与关键帧）。 */
export const DECK_PAGE_MAX_BYTES = 600_000
export const DECK_SLIDES_MAX = 20
export const DECK_STYLE_MAX_BYTES = 12_000
/** 单个 JSON 数据块（标注 / 判断点 / 测验 / 示意图）的字节上限。 */
export const DECK_DATA_MAX_BYTES = 24_000

/** 宿主 iframe 高度限幅：内容多高就多高，不滚动。 */
export const DECK_HEIGHT_INITIAL = 1_200
export const DECK_HEIGHT_MIN = 200
export const DECK_HEIGHT_MAX = 60_000

/** 课件格式：dsl = 文章版（教材 DSL），deck = 页版。 */
export const coursewareFormat = z.enum(['dsl', 'deck'])
export type CoursewareFormat = z.infer<typeof coursewareFormat>

/** 装配好的整页（宿主 iframe 的 srcdoc）。宿主不解析、不改写。 */
export const deckView = z.object({
  doc: z.string().min(1),
  pages: z.number().int().min(1),
  kitVersion: z.number().int().positive(),
})
export type DeckView = z.infer<typeof deckView>

