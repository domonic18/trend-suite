import {
  DSL_ALIGNS,
  DSL_SPAN_COLORS,
  DSL_SPAN_SIZES,
  type DslAlign,
  type DslSpanColor,
  type DslSpanSize,
} from '@trend-suite/contracts'

/**
 * 编辑器样式扩展的语法层（arch/06 §2.0；教师轻量编辑专用，不进生产 Agent 提示词）：
 * 行内 `[文字]{c=blue s=lg u}` 与段落属性行 `{align=left|center|right}`。
 * 纯函数、无 server-only——工具条写标记、渲染器切分、结构守卫去标记三处同源。
 * 不在白名单的键 / 值整段按字面文本呈现（不吞字）。
 */

export type SpanAttrs = { c?: DslSpanColor; s?: DslSpanSize; u?: true }

const ANCHOR_SRC = String.raw`\[\[(?:unit|stock):[^\|\]\s]+\|[^\]]+\]\]`
const ANCHOR_GLOBAL = /\[\[(unit|stock):([^\|\]\s]+)\|([^\]]+)\]\]/g

/**
 * 行内样式标记：内容不允许嵌套 `[`（完整的 [[unit:]] / [[stock:]] 锚除外），
 * 属性段不含花括号与换行；键是否合法由 parseSpanAttrs 判——不合法整段按字面。
 * 捕获组：1 = 内容，2 = 属性原文。
 */
export const SPAN_RE = new RegExp(
  String.raw`\[((?:${ANCHOR_SRC}|[^\[\]\n])+)\]\{([^{}\n]*)\}`,
  'g',
)

const ATTR_TOKEN = /^([a-z]+)(?:=([a-z]+))?$/

function oneOf<T extends string>(list: readonly T[], value: string): value is T {
  return (list as readonly string[]).includes(value)
}

/** 属性段 → 结构化；任一键 / 值不在白名单（或属性为空）返回 null，调用方按字面呈现。 */
export function parseSpanAttrs(raw: string): SpanAttrs | null {
  const attrs: SpanAttrs = {}
  for (const token of raw.trim().split(/\s+/)) {
    if (token === '') continue
    const match = ATTR_TOKEN.exec(token)
    if (!match) return null
    const key = match[1]!
    const value = match[2]
    if (key === 'u') {
      if (value !== undefined) return null
      attrs.u = true
    } else if (key === 'c') {
      if (value === undefined || !oneOf(DSL_SPAN_COLORS, value)) return null
      attrs.c = value
    } else if (key === 's') {
      if (value === undefined || !oneOf(DSL_SPAN_SIZES, value)) return null
      attrs.s = value
    } else {
      return null
    }
  }
  return Object.keys(attrs).length === 0 ? null : attrs
}

/** 段落属性行（整行、紧贴段落上一行）：`{align=left|center|right}`。 */
export const ALIGN_RE = new RegExp(String.raw`^\{align=(${DSL_ALIGNS.join('|')})\}$`)

export function parseAlignLine(line: string): DslAlign | null {
  const match = ALIGN_RE.exec(line.trim())
  return match ? (match[1] as DslAlign) : null
}

/** 属性 → 标记文本（工具条写回源码用；顺序固定 c s u，便于测试与阅读）。 */
export function spanMark(text: string, attrs: SpanAttrs): string {
  const parts: string[] = []
  if (attrs.c) parts.push(`c=${attrs.c}`)
  if (attrs.s) parts.push(`s=${attrs.s}`)
  if (attrs.u) parts.push('u')
  return `[${text}]{${parts.join(' ')}}`
}

/**
 * 去掉全部行内标记得纯文本：样式 → 内容、锚 → 标签、粗 / 斜 / 代码 → 内容。
 * 结构守卫算「带锚段落的数字」与「容器块签名」用，措辞与样式的差异不该惊动它。
 */
export function stripInlineMarks(text: string): string {
  return text
    .replace(SPAN_RE, (match, content: string, attrs: string) =>
      parseSpanAttrs(attrs) ? content : match,
    )
    .replace(ANCHOR_GLOBAL, (_match, _kind: string, _ref: string, label: string) => label.trim())
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/\*([^*\n]+)\*/g, '$1')
}
