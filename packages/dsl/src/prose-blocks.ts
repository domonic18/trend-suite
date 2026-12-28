import type { DslAlign } from '@trend-suite/contracts'
import { SPAN_RE, parseAlignLine, parseSpanAttrs, type SpanAttrs } from './dsl-styles'
import { ANCHOR_SPLIT } from './inline-text'

/**
 * 散文段的 Markdown 子集展开（arch/06 §2.1 / §10）：解析与渲染分离——
 * 本文件是纯函数（可脱离浏览器单测），渲染器（云端 DslRenderer / 学员端 DslBody）
 * 只负责把节点映射成各自宿主的 React 元素。
 *
 * 支持：标题（#~####）、段落、无序/有序列表、任务列表（- [ ] / - [x]）、
 * 引用（>）、GFM 表格（含对齐行）、行内粗体/斜体/代码，以及既有内联锚；
 * 编辑器样式扩展（arch/06 §2.0）：行内 `[文字]{c s u}` 样式节点与段落属性行 `{align=…}`。
 * 刻意不做：图片、外链、脚注、HTML 片段——正文里的链接一律走 [[unit:…]] 证据锚。
 */

export type InlineToken =
  | { type: 'text'; text: string }
  | { type: 'bold'; text: string }
  | { type: 'italic'; text: string }
  | { type: 'code'; text: string }
  | { type: 'anchor'; kind: 'unit' | 'stock'; ref: string; label: string }
  | { type: 'span'; attrs: SpanAttrs; children: InlineToken[] }

export type TableAlign = 'left' | 'center' | 'right' | null

export type ProseListItem = { text: string; checked: boolean | null }

export type ProseNode =
  | { type: 'heading'; level: number; text: string; align?: DslAlign }
  | { type: 'paragraph'; text: string; align?: DslAlign }
  | { type: 'list'; ordered: boolean; items: ProseListItem[] }
  | { type: 'quote'; text: string }
  | { type: 'table'; header: string[]; align: TableAlign[]; rows: string[][] }

const HEADING = /^(#{1,4})\s+(.*)$/
const UNORDERED = /^[-*]\s+(.*)$/
const ORDERED = /^\d+[.)]\s+(.*)$/
const TASK = /^\[([ xX])\]\s+(.*)$/
const DELIMITER_CELL = /^:?-+:?$/
const INLINE = /`([^`]+)`|\*\*(.+?)\*\*|\*([^*\n]+)\*/g

export function parseProse(text: string): ProseNode[] {
  const lines = text.split('\n')
  const nodes: ProseNode[] = []
  let pendingAlign: DslAlign | null = null
  let i = 0

  while (i < lines.length) {
    const line = lines[i]!.trim()
    if (line === '') {
      pendingAlign = null
      i += 1
      continue
    }

    // 属性行只认紧贴段落 / 标题的上一行；列表 / 表格 / 引用前的属性行被吞掉不生效。
    const align = parseAlignLine(line)
    if (align !== null) {
      pendingAlign = align
      i += 1
      continue
    }

    const heading = HEADING.exec(line)
    if (heading) {
      const level = heading[1]!.length
      const text = heading[2] ?? ''
      nodes.push(pendingAlign ? { type: 'heading', level, text, align: pendingAlign } : { type: 'heading', level, text })
      pendingAlign = null
      i += 1
      continue
    }

    if (isTableStart(lines, i)) {
      pendingAlign = null
      const header = splitCells(line)
      const alignRow = splitCells(lines[i + 1]!.trim()).map(alignOf)
      const rows: string[][] = []
      i += 2
      while (i < lines.length) {
        const row = lines[i]!.trim()
        if (row === '' || !row.includes('|')) break
        const cells = splitCells(row)
        rows.push(header.map((_cell, index) => cells[index] ?? ''))
        i += 1
      }
      nodes.push({ type: 'table', header, align: alignRow, rows })
      continue
    }

    if (line.startsWith('>')) {
      pendingAlign = null
      const quoted: string[] = []
      while (i < lines.length && lines[i]!.trim().startsWith('>')) {
        quoted.push(lines[i]!.trim().replace(/^>\s?/, ''))
        i += 1
      }
      nodes.push({ type: 'quote', text: quoted.join('\n').trim() })
      continue
    }

    const unordered = UNORDERED.exec(line)
    const ordered = ORDERED.exec(line)
    if (unordered || ordered) {
      pendingAlign = null
      const isOrdered = Boolean(ordered)
      const items: ProseListItem[] = []
      while (i < lines.length) {
        const current = lines[i]!.trim()
        const match = isOrdered ? ORDERED.exec(current) : UNORDERED.exec(current)
        if (!match) break
        const body = match[1] ?? ''
        const task = TASK.exec(body)
        items.push(
          task
            ? { text: task[2] ?? '', checked: task[1]!.toLowerCase() === 'x' }
            : { text: body, checked: null },
        )
        i += 1
      }
      nodes.push({ type: 'list', ordered: isOrdered, items })
      continue
    }

    const paragraph: string[] = []
    while (i < lines.length) {
      const current = lines[i]!.trim()
      if (current === '' || HEADING.test(current) || current.startsWith('>')) break
      if (UNORDERED.test(current) || ORDERED.test(current) || isTableStart(lines, i)) break
      paragraph.push(current)
      i += 1
    }
    const text = paragraph.join('\n')
    nodes.push(pendingAlign ? { type: 'paragraph', text, align: pendingAlign } : { type: 'paragraph', text })
    pendingAlign = null
  }

  return nodes
}

/** 行内切分：样式标记优先（锚可整体在内容里），其余内联锚优先、再按 代码 > 粗体 > 斜体 匹配。 */
export function parseInline(text: string): InlineToken[] {
  const tokens: InlineToken[] = []
  let last = 0
  for (const match of text.matchAll(SPAN_RE)) {
    const attrs = parseSpanAttrs(match[2] ?? '')
    // 不在白名单的标记整段按字面：不推进 last，随下一段切片按普通文本出去。
    if (!attrs) continue
    const index = match.index ?? 0
    if (index > last) tokens.push(...anchorTokens(text.slice(last, index)))
    tokens.push({ type: 'span', attrs, children: parseInline(match[1]!) })
    last = index + match[0].length
  }
  if (last < text.length) tokens.push(...anchorTokens(text.slice(last)))
  return tokens
}

function anchorTokens(text: string): InlineToken[] {
  const tokens: InlineToken[] = []
  let last = 0
  for (const match of text.matchAll(ANCHOR_SPLIT)) {
    const index = match.index ?? 0
    if (index > last) tokens.push(...emphasisTokens(text.slice(last, index)))
    tokens.push({
      type: 'anchor',
      kind: match[1] as 'unit' | 'stock',
      ref: match[2]!,
      label: match[3]!.trim(),
    })
    last = index + match[0].length
  }
  if (last < text.length) tokens.push(...emphasisTokens(text.slice(last)))
  return tokens
}

function emphasisTokens(text: string): InlineToken[] {
  const tokens: InlineToken[] = []
  let last = 0
  for (const match of text.matchAll(INLINE)) {
    const index = match.index ?? 0
    if (index > last) tokens.push({ type: 'text', text: text.slice(last, index) })
    if (match[1] !== undefined) tokens.push({ type: 'code', text: match[1] })
    else if (match[2] !== undefined) tokens.push({ type: 'bold', text: match[2] })
    else tokens.push({ type: 'italic', text: match[3]! })
    last = index + match[0].length
  }
  if (last < text.length) tokens.push({ type: 'text', text: text.slice(last) })
  return tokens
}

function isTableStart(lines: string[], index: number): boolean {
  const line = lines[index]!.trim()
  if (!line.includes('|')) return false
  const next = lines[index + 1]?.trim()
  if (!next || !next.includes('|')) return false
  const cells = splitCells(next)
  return cells.length > 0 && cells.every((cell) => DELIMITER_CELL.test(cell))
}

function splitCells(line: string): string[] {
  // 转义竖线 \| 先换成不可能出现在正文里的占位符，切分后再还原。
  const cells = line.replaceAll('\\|', '\u0000').split('|')
  if (cells.length > 0 && cells[0]!.trim() === '') cells.shift()
  if (cells.length > 0 && cells[cells.length - 1]!.trim() === '') cells.pop()
  return cells.map((cell) => cell.replaceAll('\u0000', '|').trim())
}

function alignOf(cell: string): TableAlign {
  const left = cell.startsWith(':')
  const right = cell.endsWith(':')
  if (left && right) return 'center'
  if (left) return 'left'
  if (right) return 'right'
  return null
}
