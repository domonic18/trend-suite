import { ANCHOR_SPLIT } from './inlineText'

/**
 * 散文段的 Markdown 子集展开（arch/06 §2.1 / §10）：解析与渲染分离——
 * 本文件是纯函数（可脱离浏览器单测），DslRenderer 只负责把节点映射成 React。
 *
 * 支持：标题（#~####）、段落、无序/有序列表、任务列表（- [ ] / - [x]）、
 * 引用（>）、GFM 表格（含对齐行）、行内粗体/斜体/代码，以及既有内联锚。
 * 刻意不做：图片、外链、脚注、HTML 片段——正文里的链接一律走 [[unit:…]] 证据锚。
 */

export type InlineToken =
  | { type: 'text'; text: string }
  | { type: 'bold'; text: string }
  | { type: 'italic'; text: string }
  | { type: 'code'; text: string }
  | { type: 'anchor'; kind: 'unit' | 'stock'; ref: string; label: string }

export type TableAlign = 'left' | 'center' | 'right' | null

export type ProseListItem = { text: string; checked: boolean | null }

export type ProseNode =
  | { type: 'heading'; level: number; text: string }
  | { type: 'paragraph'; text: string }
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
  let i = 0

  while (i < lines.length) {
    const line = lines[i]!.trim()
    if (line === '') {
      i += 1
      continue
    }

    const heading = HEADING.exec(line)
    if (heading) {
      nodes.push({ type: 'heading', level: heading[1]!.length, text: heading[2] ?? '' })
      i += 1
      continue
    }

    if (isTableStart(lines, i)) {
      const header = splitCells(line)
      const align = splitCells(lines[i + 1]!.trim()).map(alignOf)
      const rows: string[][] = []
      i += 2
      while (i < lines.length) {
        const row = lines[i]!.trim()
        if (row === '' || !row.includes('|')) break
        const cells = splitCells(row)
        rows.push(header.map((_cell, index) => cells[index] ?? ''))
        i += 1
      }
      nodes.push({ type: 'table', header, align, rows })
      continue
    }

    if (line.startsWith('>')) {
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
    nodes.push({ type: 'paragraph', text: paragraph.join('\n') })
  }

  return nodes
}

/** 行内切分：内联锚优先，其余按 代码 > 粗体 > 斜体 的顺序匹配。 */
export function parseInline(text: string): InlineToken[] {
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
