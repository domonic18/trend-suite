import type { DslAlign, DslSpanColor, DslSpanSize } from '@trend-suite/contracts'
import { parseAlignLine, parseSpanAttrs, spanMark, type SpanAttrs } from '@trend-suite/dsl'

/**
 * 散文段源码上的样式标记纯函数（教师端需求 T17；arch/06 §2.0）：工具条对选区包标记。
 * 把一行源码切成「运行段」（文本 / 粗 / 斜 / 代码 / 证据锚 / 样式标记内的子段），
 * 标记只落在选区内的非锚运行段上，未触及的运行段**原字节回写**（不改教师手写的源码）。
 * 规则：跨行选区不加样式；选区与 [[unit:]]/[[stock:]] 锚部分重叠时吸附到锚边界（锚不进样式）；
 * 选区首个运行段已带同一标记 → 整体取消，否则整体加上（粗与斜互斥，与渲染器一致）。
 */

export type Selection = { from: number; to: number }

export type Mark =
  | { type: 'bold' }
  | { type: 'italic' }
  | { type: 'underline' }
  | { type: 'color'; color: DslSpanColor }
  | { type: 'size'; size: DslSpanSize }
  | { type: 'clear' }

export type MarkOutcome = { ok: true; text: string; from: number; to: number } | { ok: false; reason: string }

export type SelectionState = {
  bold: boolean
  italic: boolean
  underline: boolean
  color: DslSpanColor | null
  size: DslSpanSize | null
}

type RunAttrs = SpanAttrs & { b?: true; i?: true }

type Run = {
  /** 源码原文（未触及的运行段按此回写；样式标记内的子段除外——见 wrapped）。 */
  raw: string
  /** 可见文本（粗 / 斜标记的星号不计）。 */
  text: string
  attrs: RunAttrs
  anchor: boolean
  start: number
  selected: boolean
  /** 在样式标记内：回写时总是重建标记（属性顺序归一为 c s u，语义不变）。 */
  wrapped: boolean
}

const ANCHOR_SRC = String.raw`\[\[(?:unit|stock):[^\|\]\s]+\|[^\]]+\]\]`
const ANCHOR_G = /\[\[(unit|stock):([^\|\]\s]+)\|([^\]]+)\]\]/g
const SPAN_OR_ANCHOR = new RegExp(String.raw`${ANCHOR_SRC}|\[((?:${ANCHOR_SRC}|[^\[\]\n])+)\]\{([^{}\n]*)\}`, 'g')
const EMPHASIS = /`([^`]+)`|\*\*(.+?)\*\*|\*([^*\n]+)\*/g

const padOf = (attrs: RunAttrs) => (attrs.b ? 2 : attrs.i ? 1 : 0)

function rawOf(text: string, attrs: RunAttrs): string {
  const pad = '**'.slice(0, padOf(attrs))
  return pad ? `${pad}${text}${pad}` : text
}

/** 运行段 → 源码：粗斜包裹后再套样式标记（`[**x**]{c=blue}`，渲染器同源可解析）。 */
function emit(run: Run): string {
  const out = rawOf(run.text, run.attrs)
  const span: SpanAttrs = {}
  if (run.attrs.c) span.c = run.attrs.c
  if (run.attrs.s) span.s = run.attrs.s
  if (run.attrs.u) span.u = true
  return span.c || span.s || span.u ? spanMark(out, span) : out
}

function plain(raw: string, start: number, attrs: RunAttrs, wrapped: boolean): Run {
  return { raw, text: raw, attrs, anchor: false, start, selected: false, wrapped }
}

function emphasisRuns(slice: string, base: number, attrs: RunAttrs, wrapped: boolean): Run[] {
  const out: Run[] = []
  let last = 0
  for (const match of slice.matchAll(EMPHASIS)) {
    const index = match.index ?? 0
    if (index > last) out.push(plain(slice.slice(last, index), base + last, attrs, wrapped))
    // 行内代码按普通文本原样保留（反引号留在文本里，可被样式标记包住）。
    if (match[1] !== undefined) out.push(plain(match[0], base + index, attrs, wrapped))
    else if (match[2] !== undefined) {
      out.push({ raw: match[0], text: match[2], attrs: { ...attrs, b: true }, anchor: false, start: base + index, selected: false, wrapped })
    } else {
      out.push({ raw: match[0], text: match[3] ?? '', attrs: { ...attrs, i: true }, anchor: false, start: base + index, selected: false, wrapped })
    }
    last = index + match[0].length
  }
  if (last < slice.length) out.push(plain(slice.slice(last), base + last, attrs, wrapped))
  return out
}

/** 一行（或多行）源码 → 运行段；样式标记的子段递归切分并继承其属性。 */
function tokenize(text: string, base: number, attrs: RunAttrs, wrapped: boolean): Run[] {
  const out: Run[] = []
  let last = 0
  for (const match of text.matchAll(SPAN_OR_ANCHOR)) {
    const index = match.index ?? 0
    const content = match[1]
    const isAnchor = content === undefined
    const spanAttrs = content === undefined ? null : parseSpanAttrs(match[2] ?? '')
    // 不在白名单的样式标记按字面：不推进 last，随下一段普通文本出去（与 parseInline 同口径）。
    if (!isAnchor && !spanAttrs) continue
    if (index > last) out.push(...emphasisRuns(text.slice(last, index), base + last, attrs, wrapped))
    if (isAnchor) {
      out.push({ ...plain(match[0], base + index, attrs, wrapped), anchor: true })
    } else {
      out.push(...tokenize(content, base + index + 1, { ...attrs, ...spanAttrs }, true))
    }
    last = index + match[0].length
  }
  if (last < text.length) out.push(...emphasisRuns(text.slice(last), base + last, attrs, wrapped))
  return out
}

/** 可见文本在源码中的区间（粗 / 斜的星号不计）：[start + pad, start + pad + text.length)。 */
function textRange(run: Run): { from: number; to: number } {
  const from = run.start + padOf(run.attrs)
  return { from, to: from + run.text.length }
}

/** 在偏移处切开所在运行段（只切可见文本内部；星号与锚不可切）。 */
function splitAt(runs: Run[], offset: number): Run[] {
  const index = runs.findIndex((run) => {
    const range = textRange(run)
    return !run.anchor && range.from < offset && offset < range.to
  })
  if (index === -1) return runs
  const run = runs[index]!
  const cut = offset - textRange(run).from
  const headText = run.text.slice(0, cut)
  const tailText = run.text.slice(cut)
  const head: Run = { ...run, text: headText, raw: rawOf(headText, run.attrs) }
  const tail: Run = { ...run, text: tailText, raw: rawOf(tailText, run.attrs), start: offset - padOf(run.attrs) }
  return [...runs.slice(0, index), head, tail, ...runs.slice(index + 1)]
}

/** 选区校验 + 吸附锚边界：锚要么整段在选区内，要么整段在选区外。 */
function snapSelection(text: string, sel: Selection): { ok: true; from: number; to: number } | { ok: false; reason: string } {
  const from = sel.from
  const to = sel.to
  if (!(0 <= from && from < to && to <= text.length)) return { ok: false, reason: '请先选中要加样式的文字' }
  if (text.slice(from, to).includes('\n')) return { ok: false, reason: '跨行选区不能加样式，请在一行内选择' }
  let f = from
  let t = to
  for (const match of text.matchAll(ANCHOR_G)) {
    const a = match.index ?? 0
    const b = a + match[0].length
    if (a < f && f < b) {
      if (t <= b) return { ok: false, reason: '证据锚不能加样式' }
      f = b
    }
    if (a < t && t < b) {
      if (f >= a) return { ok: false, reason: '证据锚不能加样式' }
      t = a
    }
  }
  if (f >= t) return { ok: false, reason: '请先选中要加样式的文字' }
  return { ok: true, from: f, to: t }
}

function runsInSelection(text: string, sel: Selection): { ok: true; runs: Run[]; from: number; to: number } | { ok: false; reason: string } {
  const snapped = snapSelection(text, sel)
  if (!snapped.ok) return snapped
  let runs = tokenize(text, 0, {}, false)
  runs = splitAt(runs, snapped.to)
  runs = splitAt(runs, snapped.from)
  for (const run of runs) {
    const range = textRange(run)
    run.selected = !run.anchor && range.from >= snapped.from && range.to <= snapped.to && run.text.length > 0
  }
  if (!runs.some((run) => run.selected)) return { ok: false, reason: '请先选中要加样式的文字' }
  return { ok: true, runs, from: snapped.from, to: snapped.to }
}

function hasMark(attrs: RunAttrs, mark: Mark): boolean {
  switch (mark.type) {
    case 'bold':
      return attrs.b === true
    case 'italic':
      return attrs.i === true
    case 'underline':
      return attrs.u === true
    case 'color':
      return attrs.c === mark.color
    case 'size':
      return attrs.s === mark.size
    case 'clear':
      return attrs.b === true || attrs.i === true || attrs.u === true || !!attrs.c || !!attrs.s
  }
}

function applied(attrs: RunAttrs, mark: Mark, on: boolean): RunAttrs {
  const next: RunAttrs = { ...attrs }
  switch (mark.type) {
    case 'bold':
      if (on) {
        next.b = true
        delete next.i
      } else delete next.b
      break
    case 'italic':
      if (on) {
        next.i = true
        delete next.b
      } else delete next.i
      break
    case 'underline':
      if (on) next.u = true
      else delete next.u
      break
    case 'color':
      if (on) next.c = mark.color
      else if (next.c === mark.color) delete next.c
      break
    case 'size':
      if (on) next.s = mark.size
      else if (next.s === mark.size) delete next.s
      break
    case 'clear':
      delete next.b
      delete next.i
      delete next.u
      delete next.c
      delete next.s
      break
  }
  return next
}

const attrKey = (attrs: RunAttrs) => `${attrs.c ?? ''}|${attrs.s ?? ''}|${attrs.u ? 1 : 0}|${attrs.b ? 1 : 0}|${attrs.i ? 1 : 0}`

/** 相邻且同属性的选中运行段合并（取消标记 / 整体上色后源码不碎成一片）。 */
function mergeSelected(runs: Run[]): Run[] {
  const out: Run[] = []
  for (const run of runs) {
    const previous = out[out.length - 1]
    if (previous && previous.selected && run.selected && attrKey(previous.attrs) === attrKey(run.attrs)) {
      previous.text += run.text
      previous.raw = rawOf(previous.text, previous.attrs)
      continue
    }
    out.push({ ...run })
  }
  return out
}

/** 回写：选中的运行段重建，样式标记内的子段也重建（标记归一），其余原字节。选区落在可见文本上。 */
function rebuild(runs: Run[]): { text: string; from: number; to: number } {
  let text = ''
  let from = -1
  let to = -1
  for (const run of runs) {
    const piece = run.selected || run.wrapped ? emit(run) : run.raw
    if (run.selected) {
      const inner = text.length + (run.wrapped ? 1 : 0) + padOf(run.attrs)
      if (from === -1) from = inner
      to = inner + run.text.length
    }
    text += piece
  }
  return { text, from, to }
}

/** 对选区加 / 取消标记（整体切换，方向看选区首个运行段）；返回新文本与新选区。 */
export function applyMark(text: string, sel: Selection, mark: Mark): MarkOutcome {
  const scoped = runsInSelection(text, sel)
  if (!scoped.ok) return scoped
  const targets = scoped.runs.filter((run) => run.selected)
  const on = !hasMark(targets[0]!.attrs, mark)
  for (const run of targets) run.attrs = applied(run.attrs, mark, on)
  const result = rebuild(mergeSelected(scoped.runs))
  if (result.from === -1) return { ok: false, reason: '请先选中要加样式的文字' }
  return { ok: true, ...result }
}

/** 选区上的样式状态（工具条高亮用）；选区不合法时全空。 */
export function selectionState(text: string, sel: Selection): SelectionState {
  const scoped = runsInSelection(text, sel)
  const empty: SelectionState = { bold: false, italic: false, underline: false, color: null, size: null }
  if (!scoped.ok) return empty
  const targets = scoped.runs.filter((run) => run.selected)
  const every = (pick: (attrs: RunAttrs) => string | boolean | undefined) => {
    const values = targets.map((run) => pick(run.attrs))
    return values.length > 0 && values.every((value) => value === values[0]) ? values[0] : undefined
  }
  return {
    bold: every((attrs) => attrs.b === true) === true,
    italic: every((attrs) => attrs.i === true) === true,
    underline: every((attrs) => attrs.u === true) === true,
    color: (every((attrs) => attrs.c) as DslSpanColor | undefined) ?? null,
    size: (every((attrs) => attrs.s) as DslSpanSize | undefined) ?? null,
  }
}

// ---------------------------------------------------------------- 段落对齐

/** 段首 `{align=…}` 行（没有则 null）。 */
export function alignOf(segText: string): DslAlign | null {
  return parseAlignLine(segText.split('\n')[0] ?? '')
}

/** 切换段落对齐：同一值再点一次取消；属性行始终是段的第一行（arch/06 §2.0）。 */
export function toggleAlign(segText: string, align: DslAlign): string {
  const lines = segText.split('\n')
  const current = alignOf(segText)
  const rest = current ? lines.slice(1) : lines
  if (current === align) return rest.join('\n')
  return [`{align=${align}}`, ...rest].join('\n')
}

const LIST_LINE = /^(?:[-*]\s+|\d+[.)]\s+)/
const TABLE_DELIMITER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?\s*$/

/** 对齐只对段落 / 标题生效（列表 / 表格 / 引用前的属性行会被渲染器吞掉）。 */
export function alignable(segText: string): boolean {
  const lines = segText.split('\n')
  const first = (alignOf(segText) ? lines[1] : lines[0])?.trim() ?? ''
  if (first === '' || first.startsWith('>') || LIST_LINE.test(first)) return false
  if (first.includes('|') && TABLE_DELIMITER.test(lines[alignOf(segText) ? 2 : 1] ?? '')) return false
  return true
}
