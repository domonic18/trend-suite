import type { DslAst } from '@trend-suite/contracts'
import { parseDsl } from '@trend-suite/dsl'

/**
 * 正文标题锚点（纯函数）：渲染器（DslBody）与大纲共用同一套编号，id 形如 tc-h-N。
 */

export function headingId(index: number): string {
  return `tc-h-${index}`
}

const HEADING_RE = /^(#{1,4})\s+(.+)$/

/** 正文标题里的行内标记去掉，只留可读文本（大纲条目）。 */
export function headingText(raw: string): string {
  return raw
    .replace(/\[\[(?:unit|stock):[^|\]]+\|([^\]]+)\]\]/g, '$1')
    .replace(/\[([^[\]]+)\]\{[^{}]*\}/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
}

function proseHeadingLines(text: string): Array<{ level: number; text: string }> {
  const headings: Array<{ level: number; text: string }> = []
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    const match = HEADING_RE.exec(line)
    if (match !== null) headings.push({ level: match[1]!.length, text: match[2]! })
  }
  return headings
}

/** 顶层散文段里的标题数量；块内 body 的标题不进大纲。 */
export function countHeadings(text: string): number {
  return proseHeadingLines(text).length
}

export interface LessonHeading {
  id: string
  text: string
  level: number
}

/**
 * 正文标题列表（右栏「本节大纲」的数据源）：解析成功时只取顶层散文段，
 * 解析失败回退为整段原文（与 DslBody 的回退渲染一致）。id 与渲染器一致。
 */
export function bodyHeadings(body: string, version: number | null): LessonHeading[] {
  let ast: DslAst | null = null
  try {
    ast = parseDsl(body, version ?? undefined)
  } catch {
    ast = null
  }
  const headings: LessonHeading[] = []
  if (ast === null) {
    for (const heading of proseHeadingLines(body)) {
      headings.push({
        id: headingId(headings.length),
        text: headingText(heading.text),
        level: heading.level,
      })
    }
    return headings
  }
  for (const segment of ast.segments) {
    if (segment.type !== 'prose') continue
    for (const heading of proseHeadingLines(segment.text)) {
      headings.push({
        id: headingId(headings.length),
        text: headingText(heading.text),
        level: heading.level,
      })
    }
  }
  return headings
}
