import {
  DECK_DATA_MAX_BYTES,
  DECK_FRAGMENT_MAX_BYTES,
  DECK_SLIDES_MAX,
  DECK_STYLE_MAX_BYTES,
} from '@trend-suite/contracts'

/**
 * 页版片段清洗器（arch/06 §14）：作者写的 HTML 片段 → 白名单重建后的片段。
 * 纯函数、零依赖：分词 → 语法树 → 元素 / 属性 / 类名 / 数据块逐项校验 → 由语法树
 * 重新序列化——任何原文片段（`<script>`、`on*`、外链、`javascript:`）都不可能绕过
 * 重建直接进浏览器。有问题即整体不通过（problems 非空），由调用方退回作者修正。
 *
 * 只管「事实」：哪些标签与属性允许、组件要的字段在不在、日期与占位符的形状、
 * 每页一个标题。版面好不好看不在这里判——那由作者自己看渲染结果。
 */

export type DeckProblemRule =
  | 'tag'
  | 'attr'
  | 'class'
  | 'data'
  | 'structure'
  | 'json'
  | 'css'
  | 'placeholder'
  | 'size'

export type DeckProblem = {
  rule: DeckProblemRule
  /** 片段里的行号（1 起）。 */
  line: number
  snippet: string
  why: string
}

export type DeckSlideKind = 'cover' | 'lecture' | 'quiz' | 'replay' | 'summary'

export type DeckOption = { label: string; ok: boolean; feedback: string }
export type DeckQuiz = { question: string; hint: string; options: DeckOption[] }
export type DeckStop = { at: string; question: string; hint: string; options: DeckOption[]; reveal: string }
export type DeckVisual = {
  kind: 'chart' | 'sketch' | 'frame'
  caption: string
  stock: string | null
  frame: string | null
}

export type DeckSlide = {
  /** 页序（1 起）。 */
  index: number
  kind: DeckSlideKind
  title: string
  /** 本页文字的纯文本（不含题目、选项与数据块）。 */
  text: string
  unitIds: string[]
  stockCodes: string[]
  frameRefs: string[]
  visuals: DeckVisual[]
  quizzes: DeckQuiz[]
  replays: DeckStop[]
  /** 本页的 data-* 组件参数（按出现顺序，`名=值`；不含引用类属性与术语释义 data-def）。 */
  params: string[]
  /** 本页的数据块原值（测验 / 判断点 / 标注 / 手绘）。 */
  data: { cls: string; value: unknown }[]
}

export type DeckInfo = {
  slides: DeckSlide[]
  /** 片段引用到的全部标的（去重，按出现顺序）。 */
  stockCodes: string[]
  /** 关键帧引用（`#编号` 或帧 id，原样）。 */
  frameRefs: string[]
  /** 证据锚（`data-unit`）引用的素材单元 id。 */
  unitIds: string[]
  styleBytes: number
}

export type DeckSanitizeResult = {
  ok: boolean
  /** 重建后的片段（ok=false 时是尽力而为的结果，调用方不得落库）。 */
  html: string
  problems: DeckProblem[]
  info: DeckInfo
}

const DATE = /^\d{4}-\d{2}-\d{2}$/
const UNIT_ID = /^su_[0-9a-f]{16}$/
const FRAME_REF = /^(?:#?\d{1,3}|frm_[0-9a-f]{16})$/
const CLASS_TOKEN = /^(?:k|x|is)-[a-z0-9-]+$/
const ROLE = /^[a-z]+$/
const ARIA = /^aria-[a-z-]+$/
const INT_1_12 = /^(?:[1-9]|1[0-2])$/

/** 行情占位符 `{{代码|日期|字段}}` / `{{代码|起..止|字段}}`（与套件脚本里的同名正则同形）。 */
export const DECK_PLACEHOLDER =
  /^\{\{\s*(\d{6})\s*\|\s*(\d{4}-\d{2}-\d{2})(?:\s*\.\.\s*(\d{4}-\d{2}-\d{2}))?\s*\|\s*([a-z]+)(?:\s*\|\s*(\d+))?\s*\}\}$/

const DATA_ATTRS: Record<string, RegExp> = {
  'data-unit': UNIT_ID,
  'data-stock': /^\d{6}$/,
  'data-date': DATE,
  'data-from': DATE,
  'data-to': DATE,
  'data-start': DATE,
  'data-ma': /^\d{1,3}(?:,\d{1,3}){0,3}$/,
  'data-height': /^\d{2,4}$/,
  'data-volume': /^off$/,
  'data-field': /^(?:open|high|low|close|chg|range|days|hi|lo|volx|vol|maoff)$/,
  'data-def': /^[\s\S]{1,400}$/,
  'data-frame': FRAME_REF,
}

const ALLOWED_TAGS = new Set([
  'section',
  'div',
  'h2',
  'h3',
  'h4',
  'p',
  'ul',
  'ol',
  'li',
  'b',
  'strong',
  'i',
  'em',
  'small',
  'blockquote',
  'cite',
  'span',
  'data',
  'dfn',
  'figure',
  'figcaption',
  'details',
  'summary',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'label',
  'input',
  'img',
  'br',
  'script',
  'style',
])

const VOID_TAGS = new Set(['br', 'img', 'input'])
/** 这些标签开新块时，上一个未闭合的 <p> 自动闭合（与浏览器一致）。 */
const CLOSES_P = new Set([
  'section',
  'div',
  'h2',
  'h3',
  'h4',
  'p',
  'ul',
  'ol',
  'li',
  'blockquote',
  'figure',
  'figcaption',
  'details',
  'summary',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'label',
])
const BLOCK_TAGS = new Set([
  'section',
  'div',
  'h2',
  'h3',
  'h4',
  'p',
  'ul',
  'ol',
  'li',
  'blockquote',
  'figure',
  'figcaption',
  'details',
  'summary',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'label',
])

const REFERENCE_ATTRS = new Set(['data-unit', 'data-stock', 'data-frame'])
const JSON_CLASSES = new Set(['k-anno', 'k-stops', 'k-quiz-data', 'k-sketch-data'])
/** 数据块只能挂在这些组件里（套件按这个父子关系找数据）。 */
const JSON_PARENT: Record<string, string> = {
  'k-anno': 'k-chart',
  'k-stops': 'k-replay',
  'k-quiz-data': 'k-quiz',
  'k-sketch-data': 'k-sketch',
}

const MAX_DEPTH = 16
const MAX_NODES = 4000
const MAX_ATTR_VALUE = 2000

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  copy: '©',
  reg: '®',
  trade: '™',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  laquo: '«',
  raquo: '»',
  times: '×',
  divide: '÷',
  plusmn: '±',
  deg: '°',
  middot: '·',
  bull: '•',
  dagger: '†',
  sect: '§',
  para: '¶',
  frac12: '½',
  frac14: '¼',
  frac34: '¾',
  sup2: '²',
  sup3: '³',
  micro: 'µ',
  euro: '€',
  pound: '£',
  yen: '¥',
  cent: '¢',
  rarr: '→',
  larr: '←',
  harr: '↔',
  ne: '≠',
  le: '≤',
  ge: '≥',
  minus: '−',
  ensp: ' ',
  emsp: ' ',
  thinsp: ' ',
  shy: '­',
}

type Attr = { name: string; value: string }

type Node =
  | { type: 'text'; value: string; at: number }
  | { type: 'element'; tag: string; attrs: Attr[]; children: Node[]; raw: string | null; at: number }

// ---------------------------------------------------------------- 文本与实体

const ENTITY = /&(?:#x([0-9a-fA-F]{1,7})|#(\d{1,7})|([a-zA-Z][a-zA-Z0-9]{1,31}));/g

/** 实体解码成字符（未知实体保持原样，序列化时再转义）。 */
export function decodeEntities(text: string): string {
  return text.replace(ENTITY, (whole, hex: string | undefined, dec: string | undefined, named: string | undefined) => {
    if (named !== undefined) return NAMED_ENTITIES[named] ?? NAMED_ENTITIES[named.toLowerCase()] ?? whole
    const code = hex !== undefined ? Number.parseInt(hex, 16) : Number.parseInt(dec ?? '', 10)
    if (!Number.isInteger(code) || code < 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return whole
    return String.fromCodePoint(code)
  })
}

function escapeText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function escapeAttr(value: string): string {
  return escapeText(value).replace(/"/g, '&quot;')
}

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length
}

// ---------------------------------------------------------------- 分词

const TAG_NAME = /^[a-zA-Z][a-zA-Z0-9-]*/
const ATTR_NAME = /[^\s=/>"'<]+/y

type ParseOutput = { nodes: Node[]; problems: DeckProblem[] }

function parseFragment(src: string, lineStarts: number[]): ParseOutput {
  const problems: DeckProblem[] = []
  const root: Node[] = []
  const stack: (Extract<Node, { type: 'element' }> & { children: Node[] })[] = []
  const current = (): Node[] => (stack.length > 0 ? stack[stack.length - 1]!.children : root)
  const lineOf = (at: number): number => {
    let lo = 0
    let hi = lineStarts.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (lineStarts[mid]! <= at) lo = mid
      else hi = mid - 1
    }
    return lo + 1
  }
  const snippet = (at: number): string =>
    src.slice(Math.max(0, at - 20), at + 60).replace(/\s+/g, ' ').trim()
  const push = (rule: DeckProblemRule, at: number, why: string): void => {
    if (problems.length >= 40) return
    problems.push({ rule, line: lineOf(at), snippet: snippet(at), why })
  }

  let i = 0
  let textStart = 0
  let nodes = 0
  const flushText = (end: number): void => {
    if (end > textStart) current().push({ type: 'text', value: src.slice(textStart, end), at: textStart })
  }

  while (i < src.length) {
    if (src[i] !== '<') {
      i += 1
      continue
    }
    const rest = src.slice(i, i + 4)
    if (rest.startsWith('<!--')) {
      flushText(i)
      const end = src.indexOf('-->', i + 4)
      if (end < 0) {
        push('tag', i, '注释没有闭合（<!-- … -->）')
        i = src.length
      } else i = end + 3
      textStart = i
      continue
    }
    if (rest.startsWith('<!') || rest.startsWith('<?')) {
      flushText(i)
      const end = src.indexOf('>', i)
      push('tag', i, '页面片段里不能写 DOCTYPE / 处理指令——外壳由系统装配')
      i = end < 0 ? src.length : end + 1
      textStart = i
      continue
    }
    if (rest.startsWith('</')) {
      const match = TAG_NAME.exec(src.slice(i + 2))
      const end = src.indexOf('>', i)
      if (match) {
        flushText(i)
        const name = match[0].toLowerCase()
        const at = stack.findLastIndex((node) => node.tag === name)
        if (at >= 0) stack.length = at
      }
      i = end < 0 ? src.length : end + 1
      textStart = i
      continue
    }
    const match = TAG_NAME.exec(src.slice(i + 1))
    if (!match) {
      i += 1
      continue
    }
    flushText(i)
    const tagAt = i
    const tag = match[0].toLowerCase()
    i += 1 + match[0].length
    const attrs: Attr[] = []
    const seen = new Set<string>()
    let selfClosing = false
    let closed = false
    while (i < src.length) {
      while (i < src.length && /\s/.test(src[i]!)) i += 1
      if (src.startsWith('/>', i)) {
        selfClosing = true
        i += 2
        closed = true
        break
      }
      if (src[i] === '>') {
        i += 1
        closed = true
        break
      }
      ATTR_NAME.lastIndex = i
      const nameMatch = ATTR_NAME.exec(src)
      if (!nameMatch) {
        i += 1
        continue
      }
      const name = nameMatch[0].toLowerCase()
      i = ATTR_NAME.lastIndex
      while (i < src.length && /\s/.test(src[i]!)) i += 1
      let value = ''
      if (src[i] === '=') {
        i += 1
        while (i < src.length && /\s/.test(src[i]!)) i += 1
        const quote = src[i]
        if (quote === '"' || quote === "'") {
          const end = src.indexOf(quote, i + 1)
          if (end < 0) {
            i = src.length
            break
          }
          value = src.slice(i + 1, end)
          i = end + 1
        } else {
          const start = i
          while (i < src.length && !/[\s>]/.test(src[i]!)) i += 1
          value = src.slice(start, i)
        }
      }
      if (!seen.has(name)) {
        seen.add(name)
        attrs.push({ name, value })
      }
    }
    if (!closed) push('tag', tagAt, `<${tag}> 没有闭合`)
    if (i > src.length) i = src.length
    textStart = i

    nodes += 1
    if (nodes > MAX_NODES) {
      push('size', tagAt, `元素超过 ${MAX_NODES} 个`)
      i = src.length
      break
    }
    if (stack.length >= MAX_DEPTH) {
      push('structure', tagAt, `嵌套超过 ${MAX_DEPTH} 层`)
      continue
    }
    // 与浏览器一致：<li> 后面再开 <li>、<p> 后面再开块级元素，前一个自动闭合。
    const top = stack[stack.length - 1]
    if (top && ((tag === 'li' && top.tag === 'li') || (CLOSES_P.has(tag) && top.tag === 'p'))) stack.pop()
    const node: Extract<Node, { type: 'element' }> = {
      type: 'element',
      tag,
      attrs,
      children: [],
      raw: null,
      at: tagAt,
    }
    current().push(node)
    if (VOID_TAGS.has(tag) || selfClosing) continue

    if (tag === 'script' || tag === 'style') {
      const closeAt = src.toLowerCase().indexOf(`</${tag}`, i)
      const end = closeAt < 0 ? src.length : closeAt
      node.raw = src.slice(i, end)
      if (closeAt < 0) push('tag', tagAt, `<${tag}> 没有闭合`)
      const gt = src.indexOf('>', end)
      i = gt < 0 ? src.length : gt + 1
      textStart = i
      continue
    }
    stack.push(node)
  }
  flushText(src.length)
  return { nodes: root, problems }
}

// ---------------------------------------------------------------- 校验与重建

type WalkContext = {
  depth: number
  slide: DeckSlide | null
  /** 从外到内的类名栈（判数据块挂在哪个组件里）。 */
  classes: string[]
}

function attrOf(node: Extract<Node, { type: 'element' }>, name: string): string | undefined {
  return node.attrs.find((attr) => attr.name === name)?.value
}

function classesOf(node: Extract<Node, { type: 'element' }>): string[] {
  return (attrOf(node, 'class') ?? '').split(/\s+/).filter(Boolean)
}

function hasClass(node: Extract<Node, { type: 'element' }>, name: string): boolean {
  return classesOf(node).includes(name)
}

function isElement(node: Node): node is Extract<Node, { type: 'element' }> {
  return node.type === 'element'
}

function textOf(nodes: readonly Node[]): string {
  const parts: string[] = []
  const walk = (node: Node): void => {
    if (node.type === 'text') {
      parts.push(decodeEntities(node.value))
      return
    }
    if (node.tag === 'script' || node.tag === 'style') return
    const block = BLOCK_TAGS.has(node.tag)
    if (block) parts.push('\n')
    for (const child of node.children) walk(child)
    if (block) parts.push('\n')
  }
  for (const node of nodes) walk(node)
  return parts.join('').replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim()
}

function pushUnique(list: string[], value: string): void {
  if (!list.includes(value)) list.push(value)
}

/** 后代里有没有满足条件的元素（与套件的 querySelector 同口径）。 */
function hasDescendant(node: Extract<Node, { type: 'element' }>, predicate: (el: Extract<Node, { type: 'element' }>) => boolean): boolean {
  return node.children.some((child) => isElement(child) && (predicate(child) || hasDescendant(child, predicate)))
}

function kindOfSlide(node: Extract<Node, { type: 'element' }>): DeckSlideKind {
  if (hasClass(node, 'k-cover')) return 'cover'
  if (hasDescendant(node, (el) => hasClass(el, 'k-replay'))) return 'replay'
  if (hasDescendant(node, (el) => hasClass(el, 'k-quiz'))) return 'quiz'
  if (hasClass(node, 'k-summary')) return 'summary'
  return 'lecture'
}

/** JSON 里的行情占位符：每个 `{{…}}` 都要是完整占位符，否则会原样露给学员。 */
function checkPlaceholders(text: string, at: number, push: (rule: DeckProblemRule, at: number, why: string) => void): void {
  let from = text.indexOf('{{')
  while (from >= 0) {
    const end = text.indexOf('}}', from + 2)
    if (end < 0) {
      push('placeholder', at, '占位符没有闭合：{{代码|日期|字段}}')
      return
    }
    const whole = text.slice(from, end + 2)
    if (!DECK_PLACEHOLDER.test(whole)) {
      push('placeholder', at, `占位符写错了：${whole.slice(0, 60)}（形状是 {{代码|日期|字段}} 或 {{代码|起..止|字段}}）`)
    }
    from = text.indexOf('{{', end + 2)
  }
}

function checkJsonStrings(value: unknown, at: number, push: (rule: DeckProblemRule, at: number, why: string) => void): void {
  const walk = (node: unknown): void => {
    if (typeof node === 'string') {
      if (node.includes('{{')) checkPlaceholders(node, at, push)
      return
    }
    if (Array.isArray(node)) {
      for (const item of node) walk(item)
      return
    }
    if (node !== null && typeof node === 'object') for (const item of Object.values(node)) walk(item)
  }
  walk(value)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function optionsOf(value: unknown, at: number, what: string, push: (rule: DeckProblemRule, at: number, why: string) => void): DeckOption[] {
  if (!Array.isArray(value) || value.length < 2 || value.length > 4) {
    push('json', at, `${what}的 options 要有 2~4 个选项`)
    return []
  }
  const options: DeckOption[] = []
  let right = 0
  for (const [index, raw] of value.entries()) {
    if (!isRecord(raw) || typeof raw.label !== 'string' || raw.label.trim() === '') {
      push('json', at, `${what}的第 ${index + 1} 个选项缺 label`)
      continue
    }
    const ok = raw.ok === true
    if (ok) right += 1
    options.push({ label: raw.label, ok, feedback: typeof raw.feedback === 'string' ? raw.feedback : '' })
  }
  if (right !== 1) push('json', at, `${what}的选项里要恰好一个 "ok": true（现在 ${right} 个）`)
  return options
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function checkDate(value: unknown, at: number, what: string, push: (rule: DeckProblemRule, at: number, why: string) => void): void {
  if (typeof value !== 'string' || !DATE.test(value)) push('json', at, `${what} 的日期要写成 YYYY-MM-DD`)
}

/** 数据块按类名校验形状：只查套件渲染必需的事实，不判内容好不好。 */
function checkDataBlock(
  cls: string,
  data: unknown,
  at: number,
  push: (rule: DeckProblemRule, at: number, why: string) => void,
): void {
  if (cls === 'k-stops') {
    if (!Array.isArray(data) || data.length === 0) {
      push('json', at, 'k-stops 要是非空数组（每个判断点一项）')
      return
    }
    checkJsonStrings(data, at, push)
    for (const [index, raw] of data.entries()) {
      if (!isRecord(raw)) {
        push('json', at, `第 ${index + 1} 个判断点要写成对象`)
        continue
      }
      checkDate(raw.at, at, `第 ${index + 1} 个判断点`, push)
      if (str(raw.question).trim() === '') push('json', at, `第 ${index + 1} 个判断点缺 question`)
      optionsOf(raw.options, at, `第 ${index + 1} 个判断点`, push)
    }
    return
  }
  if (!isRecord(data)) {
    push('json', at, `${cls} 的内容要是一个 JSON 对象`)
    return
  }
  checkJsonStrings(data, at, push)
  if (cls === 'k-quiz-data') {
    optionsOf(data.options, at, '测验', push)
    return
  }
  if (cls === 'k-sketch-data') {
    const path = data.path
    const okPoint = (point: unknown): boolean =>
      Array.isArray(point) && point.length >= 2 && typeof point[0] === 'number' && typeof point[1] === 'number'
    if (!Array.isArray(path) || path.length < 2 || !path.every(okPoint)) {
      push('json', at, '示意图的 path 至少两个点，每个点写成 [x, y]（0~100 的数字）')
    }
    return
  }
  // k-anno：标注用日期定位，日期形状不对图上会报错
  for (const [index, raw] of (Array.isArray(data.markers) ? data.markers : []).entries()) {
    if (isRecord(raw)) checkDate(raw.date, at, `第 ${index + 1} 个标注`, push)
  }
  for (const key of ['zones', 'levels'] as const) {
    for (const [index, raw] of (Array.isArray(data[key]) ? data[key] : []).entries()) {
      if (!isRecord(raw)) continue
      checkDate(raw.from, at, `${key} 第 ${index + 1} 项的 from`, push)
      checkDate(raw.to, at, `${key} 第 ${index + 1} 项的 to`, push)
      if (key === 'levels' && raw.atDate !== undefined) checkDate(raw.atDate, at, `levels 第 ${index + 1} 项的 atDate`, push)
    }
  }
  for (const [index, raw] of (Array.isArray(data.lines) ? data.lines : []).entries()) {
    if (!isRecord(raw)) continue
    for (const end of ['a', 'b'] as const) {
      if (isRecord(raw[end])) checkDate((raw[end] as Record<string, unknown>).date, at, `线段第 ${index + 1} 条的 ${end}`, push)
    }
  }
}

const CSS_FORBIDDEN: [RegExp, string][] = [
  [/@import\b/i, '不能 @import'],
  [/\burl\s*\(/i, '不能用 url()（颜色与图片都不用外链）'],
  [/expression\s*\(/i, '不能写 expression()'],
  [/behavior\s*:/i, '不能写 behavior:'],
  [/-moz-binding/i, '不能写 -moz-binding'],
  [/javascript\s*:/i, '不能写 javascript:'],
  [/image-set\s*\(|element\s*\(/i, '不能写 image-set() / element()'],
  [/@(?:font-face|charset|namespace)\b/i, '不能写 @font-face / @charset / @namespace'],
  [/<!--|-->/, '样式里不能写 HTML 注释'],
]

function checkCss(css: string, at: number, push: (rule: DeckProblemRule, at: number, why: string) => void): void {
  if (byteLength(css) > DECK_STYLE_MAX_BYTES) push('size', at, `<style> 超过 ${DECK_STYLE_MAX_BYTES} 字节`)
  for (const [pattern, why] of CSS_FORBIDDEN) {
    if (pattern.test(css)) push('css', at, `样式里${why}`)
  }
  for (const match of css.matchAll(/@([a-z-]+)/gi)) {
    const name = match[1]!.toLowerCase()
    if (name !== 'media' && name !== 'supports' && name !== 'keyframes') {
      push('css', at, `样式里不支持 @${name}（只允许 @media / @supports / @keyframes）`)
    }
  }
  const opens = (css.match(/\{/g) ?? []).length
  const closes = (css.match(/\}/g) ?? []).length
  if (opens !== closes) push('css', at, '样式的花括号不配对')
}

export function sanitizeDeckFragment(raw: string): DeckSanitizeResult {
  const src = typeof raw === 'string' ? raw : ''
  const lineStarts = [0]
  for (let i = 0; i < src.length; i++) if (src[i] === '\n') lineStarts.push(i + 1)
  const parsed = parseFragment(src, lineStarts)
  const problems = parsed.problems
  const info: DeckInfo = { slides: [], stockCodes: [], frameRefs: [], unitIds: [], styleBytes: 0 }
  const lineOf = (at: number): number => {
    let lo = 0
    let hi = lineStarts.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (lineStarts[mid]! <= at) lo = mid
      else hi = mid - 1
    }
    return lo + 1
  }
  const push = (rule: DeckProblemRule, at: number, why: string): void => {
    if (problems.length >= 40) return
    problems.push({
      rule,
      line: lineOf(at),
      snippet: src.slice(Math.max(0, at - 20), at + 60).replace(/\s+/g, ' ').trim(),
      why,
    })
  }

  if (byteLength(src) > DECK_FRAGMENT_MAX_BYTES) {
    push('size', 0, `片段超过 ${DECK_FRAGMENT_MAX_BYTES} 字节`)
  }

  const serialize = (node: Node, ctx: WalkContext): string => {
    if (node.type === 'text') {
      const value = decodeEntities(node.value)
      if (ctx.depth === 0 && value.trim() !== '') {
        push('structure', node.at, '页外面不要放文字——每一块内容都要放进某个 <section class="k-slide"> 里')
      }
      if (value.includes('{{')) checkPlaceholders(value, node.at, push)
      return escapeText(value)
    }
    const tag = node.tag
    if (tag === 'h1') {
      push('tag', node.at, '页头（章名 + 本节标题）由系统写，不要写 <h1>')
      return ''
    }
    if (!ALLOWED_TAGS.has(tag)) {
      push('tag', node.at, `<${tag}> 不在页版白名单里`)
      return node.children.map((child) => serialize(child, ctx)).join('')
    }
    const classes = classesOf(node)
    const outAttrs: string[] = []
    const attr = (name: string, value: string): void => {
      outAttrs.push(`${name}="${escapeAttr(decodeEntities(value))}"`)
    }
    for (const item of node.attrs) {
      const { name, value } = item
      if (tag === 'style' || (tag === 'script' && name !== 'class' && name !== 'type')) {
        push('attr', node.at, `<${tag}> 上只能写${tag === 'script' ? ' type 与 class' : '样式本身'}，不带 ${name}`)
        continue
      }
      if (name === 'src' || name === 'href' || name === 'xlink:href' || name === 'poster' || name === 'action') {
        push('attr', node.at, `属性 ${name} 不允许：页面不引用任何地址（图片用 <img data-frame="#编号">，由系统内嵌）`)
        continue
      }
      if (value.length > MAX_ATTR_VALUE) {
        push('attr', node.at, `属性 ${name} 的值超过 ${MAX_ATTR_VALUE} 字符`)
        continue
      }
      if (name === 'class') {
        if (tag === 'style') {
          push('attr', node.at, '<style> 不带属性')
          continue
        }
        if (tag === 'script') {
          if (classes.length !== 1 || !JSON_CLASSES.has(classes[0]!)) {
            push('class', node.at, `数据块的 class 只能是 ${[...JSON_CLASSES].join(' / ')} 之一`)
            continue
          }
        }
        const bad = classes.find((token) => !CLASS_TOKEN.test(token))
        if (bad !== undefined) {
          push('class', node.at, `类名「${bad.slice(0, 40)}」不合规：套件类名用 k- 开头，自定义类名用 x- 开头，只含小写字母、数字、连字符`)
          continue
        }
        attr('class', classes.join(' '))
        continue
      }
      if (name.startsWith('data-')) {
        const pattern = DATA_ATTRS[name]
        if (!pattern) {
          push('attr', node.at, `属性 ${name} 不允许（data-* 只放行情、证据锚、关键帧与组件参数）`)
          continue
        }
        if (!pattern.test(value)) {
          push('data', node.at, `属性 ${name} 的值「${value.slice(0, 40)}」形状不对`)
          continue
        }
        if (name === 'data-unit') {
          if (ctx.slide) pushUnique(ctx.slide.unitIds, value)
          pushUnique(info.unitIds, value)
        }
        if (name === 'data-stock') {
          if (ctx.slide) pushUnique(ctx.slide.stockCodes, value)
          pushUnique(info.stockCodes, value)
        }
        if (name === 'data-frame') {
          if (ctx.slide) pushUnique(ctx.slide.frameRefs, value)
          pushUnique(info.frameRefs, value)
        }
        // 引用类属性（证据锚 / 标的 / 关键帧）另有清单；术语释义是措辞——都不进组件参数。
        if (ctx.slide && !REFERENCE_ATTRS.has(name) && name !== 'data-def') {
          ctx.slide.params.push(`${name}=${value}`)
        }
        attr(name, value)
        continue
      }
      if (name === 'role' && ROLE.test(value)) {
        attr('role', value)
        continue
      }
      if (ARIA.test(name) && value.length <= 200) {
        attr(name, value)
        continue
      }
      if (name === 'title' && tag !== 'script' && tag !== 'style' && value.length <= 300) {
        attr('title', value)
        continue
      }
      if (tag === 'img' && name === 'alt' && value.trim() !== '' && value.length <= 300) {
        attr('alt', value)
        continue
      }
      if (tag === 'input' && name === 'type') {
        if (value.toLowerCase() !== 'checkbox') push('attr', node.at, '表单控件只允许 <input type="checkbox">（自检清单）')
        else attr('type', 'checkbox')
        continue
      }
      if (tag === 'input' && name === 'checked') {
        attr('checked', '')
        continue
      }
      if (tag === 'script' && name === 'type') {
        if (value.toLowerCase() !== 'application/json') {
          push('tag', node.at, '<script> 只能放数据：必须写 type="application/json"，可执行脚本一律不允许')
        } else attr('type', 'application/json')
        continue
      }
      if ((tag === 'th' || tag === 'td') && (name === 'colspan' || name === 'rowspan')) {
        if (!INT_1_12.test(value)) push('attr', node.at, `${name} 只能是 1~12 的整数`)
        else attr(name, value)
        continue
      }
      if (tag === 'th' && name === 'scope' && /^(?:row|col|rowgroup|colgroup)$/.test(value)) {
        attr('scope', value)
        continue
      }
      if (tag === 'ol' && name === 'start' && /^\d{1,3}$/.test(value)) {
        attr('start', value)
        continue
      }
      push('attr', node.at, `属性 ${name} 不允许出现在 <${tag}> 上`)
    }

    // 组件的必需件（缺了套件会画成报错框）
    if (tag === 'img') {
      if (attrOf(node, 'data-frame') === undefined) push('structure', node.at, '图片只能引关键帧：<img data-frame="#编号" alt="…">')
      if ((attrOf(node, 'alt') ?? '').trim() === '') push('structure', node.at, '<img> 必须写 alt（画面上有什么）')
    }
    if (tag === 'input' && (attrOf(node, 'type') ?? '').toLowerCase() !== 'checkbox') {
      push('structure', node.at, '<input> 只允许 type="checkbox"')
    }
    if (tag === 'script') {
      const cls = classes[0]
      if ((attrOf(node, 'type') ?? '').toLowerCase() !== 'application/json' || cls === undefined || !JSON_CLASSES.has(cls)) {
        push('tag', node.at, '<script> 只能放数据：type="application/json" 且 class 是 k-anno / k-stops / k-quiz-data / k-sketch-data 之一')
        return ''
      }
      const parent = JSON_PARENT[cls]
      if (parent !== undefined && !ctx.classes.includes(parent)) {
        push('structure', node.at, `${cls} 数据块要放在 class="${parent}" 的组件里`)
      }
      const text = node.raw ?? ''
      if (byteLength(text) > DECK_DATA_MAX_BYTES) {
        push('size', node.at, `${cls} 数据块超过 ${DECK_DATA_MAX_BYTES} 字节`)
        return ''
      }
      let data: unknown
      try {
        data = JSON.parse(text)
      } catch (err) {
        const why = /<\/script/i.test(text)
          ? '数据块的文字里不能出现 </script（要写就写成 <\/script）'
          : `不是合法 JSON：${err instanceof Error ? err.message : String(err)}`
        push('json', node.at, `${cls} ${why}`)
        return ''
      }
      checkDataBlock(cls, data, node.at, push)
      if (ctx.slide) ctx.slide.data.push({ cls, value: data })
      const json = JSON.stringify(data).replace(/</g, '\\u003c').replace(/>/g, '\\u003e')
      if (ctx.slide) {
        if (cls === 'k-quiz-data' && isRecord(data)) {
          const options = optionsOf(data.options, node.at, '测验', () => undefined)
          ctx.slide.quizzes.push({
            question: str(data.question),
            hint: str(data.hint),
            options,
          })
        } else if (cls === 'k-stops' && Array.isArray(data)) {
          for (const rawStop of data) {
            if (!isRecord(rawStop)) continue
            ctx.slide.replays.push({
              at: str(rawStop.at),
              question: str(rawStop.question),
              hint: str(rawStop.hint),
              options: optionsOf(rawStop.options, node.at, '判断点', () => undefined),
              reveal: str(rawStop.reveal),
            })
          }
        }
      }
      return `<script type="application/json" class="${cls}">${json}</script>`
    }
    if (tag === 'style') {
      if (ctx.slide !== null) {
        push('structure', node.at, '<style> 只能写在页与页之间（片段最外层），不能写进某一页里')
        return ''
      }
      const css = node.raw ?? ''
      info.styleBytes += byteLength(css)
      checkCss(css, node.at, push)
      return `<style>${css}</style>`
    }

    if (ctx.depth === 0 && tag !== 'section' && tag !== 'style') {
      push('structure', node.at, `<${tag}> 放在了页外面——每一块内容都要放进某个 <section class="k-slide"> 里`)
    }
    let slide = ctx.slide
    let nextClasses = ctx.classes
    if (tag === 'section') {
      if (ctx.slide !== null) {
        push('structure', node.at, '页不能嵌套：<section class="k-slide"> 里不要再放 <section>')
        return ''
      }
      if (ctx.depth !== 0 || !classes.includes('k-slide')) {
        push('structure', node.at, '页与页之间只能放 <section class="k-slide">（或 <style>），每一块内容都要放进某一页里')
        return ''
      }
      const elements = node.children.filter(isElement)
      const headings = elements.filter((child) => child.tag === 'h2')
      if (headings.length !== 1 || elements[0]?.tag !== 'h2') {
        push('structure', node.at, '每页恰好一个 <h2>，并且写在页的最前面（结论式标题）')
      }
      slide = {
        index: info.slides.length + 1,
        kind: kindOfSlide(node),
        title: headings[0] ? textOf([headings[0]]) : '',
        text: '',
        unitIds: [],
        stockCodes: [],
        frameRefs: [],
        visuals: [],
        quizzes: [],
        replays: [],
        params: [],
        data: [],
      }
      info.slides.push(slide)
      if (info.slides.length > DECK_SLIDES_MAX) push('size', node.at, `页数超过 ${DECK_SLIDES_MAX} 页`)
    }
    nextClasses = classes.length > 0 ? [...ctx.classes, ...classes] : ctx.classes

    const childCtx: WalkContext = { depth: ctx.depth + 1, slide, classes: nextClasses }
    const inner = node.children.map((child) => serialize(child, childCtx)).join('')
    const open = `<${tag}${outAttrs.length > 0 ? ` ${outAttrs.join(' ')}` : ''}>`
    if (VOID_TAGS.has(tag)) return open

    if (tag === 'div' && classes.includes('k-quiz')) {
      if (!node.children.some((child) => isElement(child) && child.tag === 'script' && hasClass(child, 'k-quiz-data'))) {
        push('structure', node.at, '<div class="k-quiz"> 里要有 class="k-quiz-data" 的数据块')
      }
    }
    if (tag === 'div' && classes.includes('k-replay')) {
      if (attrOf(node, 'data-stock') === undefined) push('structure', node.at, '<div class="k-replay"> 缺 data-stock')
      if (!node.children.some((child) => isElement(child) && child.tag === 'script' && hasClass(child, 'k-stops'))) {
        push('structure', node.at, '<div class="k-replay"> 里要有 class="k-stops" 的判断点数据块')
      }
    }
    if (tag === 'figure' && classes.includes('k-chart') && attrOf(node, 'data-stock') === undefined) {
      push('structure', node.at, '<figure class="k-chart"> 缺 data-stock')
    }
    if (tag === 'figure' && classes.includes('k-sketch')) {
      if (!node.children.some((child) => isElement(child) && child.tag === 'script' && hasClass(child, 'k-sketch-data'))) {
        push('structure', node.at, '<figure class="k-sketch"> 里要有 class="k-sketch-data" 的数据块')
      }
    }
    if (tag === 'dfn' && classes.includes('k-term') && (attrOf(node, 'data-def') ?? '') === '') {
      push('structure', node.at, '术语 <dfn class="k-term"> 必须写 data-def（点了要有解释）')
    }
    if (tag === 'data' && classes.includes('k-val') && attrOf(node, 'data-stock') === undefined) {
      push('structure', node.at, '<data class="k-val"> 缺 data-stock')
    }
    if (tag === 'figure' && slide) {
      const kind = classes.includes('k-chart') ? 'chart' : classes.includes('k-sketch') ? 'sketch' : 'frame'
      const elements = node.children.filter(isElement)
      const caption = elements.find((child) => child.tag === 'figcaption')
      const image = elements.find((child) => child.tag === 'img')
      slide.visuals.push({
        kind,
        caption: caption ? textOf([caption]) : '',
        stock: attrOf(node, 'data-stock') ?? null,
        frame: image ? (attrOf(image, 'data-frame') ?? null) : null,
      })
    }
    if (tag === 'section' && slide) slide.text = textOf(node.children)
    return `${open}${inner}</${tag}>`
  }

  const ctx: WalkContext = { depth: 0, slide: null, classes: [] }
  const html = parsed.nodes.map((node) => serialize(node, ctx)).join('')
  if (info.slides.length === 0) {
    push('structure', 0, '片段里没有 <section class="k-slide">——页版课件是一叠页')
  }
  return { ok: problems.length === 0, html, problems, info }
}

const SLIDE_KIND_LABEL: Record<DeckSlideKind, string> = {
  cover: '开场',
  lecture: '讲解',
  quiz: '练习',
  replay: '实战',
  summary: '小结',
}

/** 页版纯文本（问答检索与质量复核读，不渲染）：一页一段，页首标页序与类型。 */
export function deckTextOf(info: DeckInfo): string {
  return info.slides
    .map((slide) => `〔第 ${slide.index} 页 · ${SLIDE_KIND_LABEL[slide.kind]}〕\n${slide.text}`)
    .join('\n\n')
}

/**
 * 页版的结构画像（内容指纹的 structural 口径）：只留会改变事实与结构的成分——页型、
 * 证据锚、标的、组件参数、正文里的数字与行情占位符、数据块原值。措辞、样式、标题、
 * 术语释义与配图（关键帧只记数量，换图不改结构）不进画像。
 */
export type DeckProfile = {
  slides: {
    kind: DeckSlideKind
    units: string[]
    stocks: string[]
    frames: number
    params: string[]
    numbers: string[]
    placeholders: string[]
    data: { cls: string; value: unknown }[]
  }[]
}

const NUMBER_TOKEN = /[-+]?\d[\d,]*(?:\.\d+)?%?/g

export function deckProfileOf(info: DeckInfo): DeckProfile {
  return {
    slides: info.slides.map((slide) => ({
      kind: slide.kind,
      units: slide.unitIds,
      stocks: slide.stockCodes,
      frames: slide.frameRefs.length,
      params: slide.params,
      numbers: slide.text.match(NUMBER_TOKEN) ?? [],
      placeholders: slide.text.match(/\{\{[^}]*\}\}/g) ?? [],
      data: slide.data,
    })),
  }
}

/** 退回给作者的问题清单（每条：规则 · 行号 · 原文片段 → 怎么改）。 */
export function formatDeckProblems(problems: readonly DeckProblem[]): string {
  return problems
    .slice(0, 20)
    .map((problem) => `- [${problem.rule}] 第 ${problem.line} 行 …${problem.snippet}…\n  → ${problem.why}`)
    .join('\n')
}

function innerOf(html: string, openRe: RegExp, tag: string): string | null {
  const open = openRe.exec(html)
  if (!open) return null
  const depthRe = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'gi')
  depthRe.lastIndex = open.index
  let depth = 0
  let match: RegExpExecArray | null
  while ((match = depthRe.exec(html))) {
    depth += match[1] ? -1 : 1
    if (depth === 0) return html.slice(open.index + open[0].length, match.index)
  }
  return null
}

/**
 * 作者交上来的原文先剥掉与内容无关的包装：Markdown 围栏、整页外壳（html / head /
 * body / main / .k-lesson）、页头与 <h1>。只做这些，不改内容——改了什么都记在 notes 里。
 */
export function normalizeDeckFragment(raw: string): { html: string; notes: string[] } {
  let html = String(raw ?? '').trim()
  const notes: string[] = []
  const fence = /```[a-zA-Z]*\n([\s\S]*?)```/.exec(html)
  if (fence) html = fence[1]!.trim()
  const inner =
    innerOf(html, /<main\b[^>]*>/i, 'main') ??
    innerOf(html, /<body\b[^>]*>/i, 'body') ??
    innerOf(html, /<div\b[^>]*class\s*=\s*["'][^"']*k-lesson[^"']*["'][^>]*>/i, 'div')
  if (inner !== null) {
    html = inner.trim()
    notes.push('去掉了你写的页面外壳')
  }
  html = html
    .replace(/<title>[\s\S]*?<\/title>/i, '')
    .replace(/<!doctype[^>]*>/i, '')
    .replace(/<\/?(?:html|head|body|main)\b[^>]*>/gi, '')
  const head = /^\s*<(?:header|h1)\b[^>]*>[\s\S]*?<\/(?:header|h1)>/i.exec(html)
  if (head && /<h1/i.test(head[0])) {
    html = html.slice(head[0].length).trim()
    notes.push('页头系统已经写好，去掉了你写的页头 / h1')
  }
  return { html, notes }
}
