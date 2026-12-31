import 'server-only'
import { query, queryOne } from '@/server/lib/db'

/**
 * 页版课件的数据访问（arch/03 §2.2 sections 的 deck_* 列，迁移 043）：
 * 一节只存一种格式——页版节 `body` 为空，内容在 `deck_html`（清洗后的片段）与
 * `deck_text`（纯文本）；整页不落库，读取时现场装配。
 */

export type DeckMeta = {
  /** 学完能做到的事（2~4 条）。 */
  objectives: string[]
  /** 带得走的判断（1~3 条）。 */
  takeaways: string[]
  /** 页数。 */
  pages: number
  /** 第几版（每次保存 / 修改 +1）。 */
  version: number
}

export type SectionDeckRow = {
  id: string
  course_id: string
  section_id: string
  body_format: 'dsl' | 'deck'
  body_status: 'none' | 'draft' | 'rejected'
  deck_html: string | null
  deck_text: string | null
  deck_kit_version: number | null
  deck_meta: Record<string, unknown>
  updated_at: Date
}

const DECK_COLUMNS =
  'id, course_id, section_id, body_format, body_status, deck_html, deck_text, deck_kit_version, deck_meta, updated_at'

export function findSectionDeck(courseId: string, sectionId: string): Promise<SectionDeckRow | null> {
  return queryOne<SectionDeckRow>(
    `SELECT ${DECK_COLUMNS} FROM sections WHERE course_id = $1 AND section_id = $2`,
    [courseId, sectionId],
  )
}

/** 整节替换（原子）：页版与文章版互斥——落页版即清掉正文列。 */
export async function saveSectionDeck(input: {
  courseId: string
  sectionId: string
  html: string
  text: string
  kitVersion: number
  meta: DeckMeta
}): Promise<void> {
  await query(
    `UPDATE sections
     SET body_format = 'deck', body = NULL, dsl_version = NULL, body_status = 'draft',
         deck_html = $3, deck_text = $4, deck_kit_version = $5, deck_meta = $6::jsonb, updated_at = now()
     WHERE course_id = $1 AND section_id = $2`,
    [
      input.courseId,
      input.sectionId,
      input.html,
      input.text,
      input.kitVersion,
      JSON.stringify(input.meta),
    ],
  )
}

export function deckMetaOf(row: SectionDeckRow): DeckMeta {
  const meta = row.deck_meta ?? {}
  const list = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
  const num = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0)
  return {
    objectives: list(meta.objectives),
    takeaways: list(meta.takeaways),
    pages: num(meta.pages),
    version: num(meta.version),
  }
}
