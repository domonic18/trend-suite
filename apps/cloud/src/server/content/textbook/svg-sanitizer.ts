import {
  SVG_ASPECT_MAX,
  SVG_ASPECT_MIN,
  SVG_MAX_BYTES,
  SVG_MAX_DEPTH,
  SVG_MAX_ELEMENTS,
  SVG_THEME_VARS,
} from '@trend-suite/contracts'

/**
 * 自由教学矢量图清洗器（arch/06 §3.1）：模型自绘的 SVG 必经本关才落库。
 *
 * 两条硬红线：
 * 1. **安全**：只放行元素/属性白名单，输出由解析后的 AST 重新序列化——
 *    任何原文片段（`<script>`、`on*`、`style`、外链、`javascript:`/`data:`）
 *    都不可能绕过重建直接进浏览器；未白名单的元素与属性一律剥离并记 note。
 * 2. **双主题可读**：颜色只认 `none` / `currentColor` / 本图 `url(#id)` /
 *    主题变量 `var(--p-*)`/`var(--k-*)`——硬编码颜色在深色主题下必然不可读，
 *    直接拒（附可用变量清单，模型一次即可改对）。
 *
 * 纯函数、无 server-only、无第三方依赖：可脱离数据库单测。
 *
 * 另有一处确定性修补（不拒、只改）：贴边 `<text>` 按估宽越出 viewBox 就改锚点收进画布——
 * 模型惯把边缘标签写成 text-anchor=middle 挂在左右边上，渲染时各裁掉半个
 * （2026-12-28 试点实案：viewBox 720 宽、标签在 x=60 / x=660）。
 */

export type SvgSanitizeResult =
  | { ok: true; svg: string; notes: string[] }
  | { ok: false; reason: string }

const SVG_NS = 'http://www.w3.org/2000/svg'
const MAX_TEXT_NODE = 400
const MAX_TEXT_TOTAL = 4_000
/** 贴边文字收口：离画布左右边缘的留白、缺 font-size 时的估宽字号（SVG 规范缺省 16）。 */
const EDGE_PAD = 4
const DEFAULT_FONT_SIZE = 16

/** 元素白名单（arch/06 §3.1）：够画结构/流程/周期/仓位图，不给脚本与外链留门。 */
const ELEMENTS = new Set([
  'svg',
  'g',
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'text',
  'tspan',
  'defs',
  'marker',
  'linearGradient',
  'stop',
  'clipPath',
  'title',
  'desc',
])

/** 文字只能写在这些元素里（其余元素下的游离文本丢弃并记 note）。 */
const TEXT_ELEMENTS = new Set(['text', 'tspan', 'title', 'desc'])
/** 缺 fill 时补主题墨色，保证深色主题下文字可读。 */
const INK_ELEMENTS = new Set(['text', 'tspan'])
const COLOR_ATTRS = new Set(['fill', 'stroke', 'stop-color'])
const DEFAULT_FONT = "system-ui, -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif"

const ATTRS = new Set([
  'id',
  'viewBox',
  'preserveAspectRatio',
  'transform',
  'opacity',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'width',
  'height',
  'd',
  'points',
  'dx',
  'dy',
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-opacity',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-miterlimit',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'text-anchor',
  'dominant-baseline',
  'letter-spacing',
  'clip-path',
  'marker-start',
  'marker-mid',
  'marker-end',
  'offset',
  'stop-color',
  'stop-opacity',
  'gradientUnits',
  'gradientTransform',
  'spreadMethod',
  'markerWidth',
  'markerHeight',
  'markerUnits',
  'refX',
  'refY',
  'orient',
  'role',
  'aria-label',
  'xmlns',
])

const NUM = /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:px|%)?$/
const NUM_LIST = /^\s*-?(?:\d+(?:\.\d+)?|\.\d+)(?:\s*[,\s]\s*-?(?:\d+(?:\.\d+)?|\.\d+))*\s*$/
const PATH_D = /^[Mm][MmLlHhVvCcSsQqTtAaZz0-9eE+\-.,\s]*$/
const TRANSFORM =
  /^(?:\s*(?:translate|rotate|scale|matrix|skewX|skewY)\s*\(\s*[-+0-9.,eE\s]+\s*\)\s*)+$/
const ID_RE = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/
const LOCAL_URL = /^url\(\s*#([A-Za-z][A-Za-z0-9_-]{0,63})\s*\)$/
const THEME_VAR = /^var\(\s*(--[a-z0-9-]+)\s*\)$/
const UNSAFE = /javascript:|data:|https?:\/\/|@import|expression\(|url\(/i
const NAME_RE = /^[A-Za-z][A-Za-z0-9_.:-]*$/
const PAR_RE = /^(?:none|x(?:Min|Mid|Max)Y(?:Min|Mid|Max))(?:\s+(?:meet|slice))?$/
const BASELINES = new Set([
  'auto',
  'middle',
  'central',
  'hanging',
  'alphabetic',
  'ideographic',
  'text-before-edge',
  'text-after-edge',
])
const FONT_WEIGHTS = new Set(['normal', 'bold', 'bolder', 'lighter', '100', '200', '300', '400', '500', '600', '700', '800', '900'])

class SvgError extends Error {}

type XmlAttr = { name: string; value: string }
type XmlNode = { name: string; attrs: XmlAttr[]; children: Array<XmlNode | string> }
type ViewBox = { minX: number; minY: number; w: number; h: number }

type WalkContext = {
  elements: number
  ids: Set<string>
  refs: string[]
  strippedElements: string[]
  strippedAttrs: string[]
  droppedTexts: number
  textChars: number
  reflowedTexts: number
  /** 祖先链上是否有 transform（坐标系已变，贴边估宽没有意义）。 */
  inTransform: boolean
  box: ViewBox
  autoClosedRoot: boolean
}

export function sanitizeSvg(raw: string): SvgSanitizeResult {
  const bytes = Buffer.byteLength(raw, 'utf8')
  if (bytes > SVG_MAX_BYTES) {
    return { ok: false, reason: `SVG 体积 ${bytes} 字节超过上限 ${SVG_MAX_BYTES} 字节（拆成两张图或精简节点）` }
  }

  let root: XmlNode
  let autoClosedRoot: boolean
  try {
    ;({ root, autoClosedRoot } = parseXml(raw))
  } catch (err) {
    return { ok: false, reason: err instanceof SvgError ? err.message : `SVG 解析失败：${(err as Error).message}` }
  }
  if (root.name !== 'svg') {
    return { ok: false, reason: `根元素必须是 <svg>（得到 <${root.name}>）` }
  }
  const viewBox = root.attrs.find((attr) => attr.name === 'viewBox')
  const box = viewBox ? parseViewBox(viewBox.value) : null
  if (!box) {
    return { ok: false, reason: '根 <svg> 必须带 viewBox="minX minY 宽 高"（四个数字，宽高为正）——缺 viewBox 的图无法自适应正文宽度' }
  }
  const aspect = box.w / box.h
  if (aspect < SVG_ASPECT_MIN || aspect > SVG_ASPECT_MAX) {
    return {
      ok: false,
      reason: `viewBox 宽高比 ${aspect.toFixed(2)} 超出 ${SVG_ASPECT_MIN}~${SVG_ASPECT_MAX}（过扁或过窄的图在正文里不可读）`,
    }
  }

  const ctx: WalkContext = {
    elements: 0,
    ids: new Set<string>(),
    refs: [],
    strippedElements: [],
    strippedAttrs: [],
    droppedTexts: 0,
    textChars: 0,
    reflowedTexts: 0,
    inTransform: false,
    autoClosedRoot,
    box,
  }

  let svg: string
  try {
    svg = renderNode(root, 1, ctx, true)
  } catch (err) {
    return { ok: false, reason: err instanceof SvgError ? err.message : (err as Error).message }
  }

  for (const ref of ctx.refs) {
    if (!ctx.ids.has(ref)) {
      return { ok: false, reason: `url(#${ref}) 指向的 id 在本图内不存在（渐变/marker/clipPath 的 id 必须与引用一致）` }
    }
  }

  return { ok: true, svg, notes: buildNotes(ctx) }
}

// ---------------------------------------------------------------- 解析

function parseXml(raw: string): { root: XmlNode; autoClosedRoot: boolean } {
  const stack: XmlNode[] = []
  let root: XmlNode | null = null
  let i = 0

  const pushText = (text: string) => {
    if (text === '') return
    const top = stack[stack.length - 1]
    if (!top) return // 根元素之外的空白/文本：丢弃（不参与渲染）
    top.children.push(decodeEntities(text))
  }

  while (i < raw.length) {
    const lt = raw.indexOf('<', i)
    if (lt === -1) {
      pushText(raw.slice(i))
      break
    }
    if (lt > i) pushText(raw.slice(i, lt))

    if (raw.startsWith('<!--', lt)) {
      const end = raw.indexOf('-->', lt + 4)
      if (end === -1) throw new SvgError('注释未闭合')
      i = end + 3
      continue
    }
    if (raw.startsWith('<![CDATA[', lt)) {
      const end = raw.indexOf(']]>', lt + 9)
      if (end === -1) throw new SvgError('CDATA 未闭合')
      pushText(raw.slice(lt + 9, end))
      i = end + 3
      continue
    }
    if (raw.startsWith('<!', lt)) {
      throw new SvgError('不允许 DOCTYPE 等声明（<!…>）——SVG 片段不需要外部实体')
    }
    if (raw.startsWith('<?', lt)) {
      const end = raw.indexOf('?>', lt + 2)
      if (end === -1) throw new SvgError('处理指令未闭合')
      i = end + 2
      continue
    }
    if (raw.startsWith('</', lt)) {
      const end = raw.indexOf('>', lt + 2)
      if (end === -1) throw new SvgError('闭合标签缺 >')
      const name = raw.slice(lt + 2, end).trim()
      const top = stack.pop()
      if (!top) throw new SvgError(`多余的闭合标签 </${name}>`)
      if (top.name !== name) {
        throw new SvgError(`闭合标签不匹配：期望 </${top.name}>，得到 </${name}>`)
      }
      i = end + 1
      continue
    }

    const end = findTagEnd(raw, lt)
    if (end === -1) throw new SvgError('起始标签缺 >')
    const inner = raw.slice(lt + 1, end)
    const nameMatch = /^[A-Za-z][A-Za-z0-9_.:-]*/.exec(inner)
    if (!nameMatch) throw new SvgError(`标签名不合法：<${inner.slice(0, 24)}>`)
    const name = nameMatch[0]
    if (!NAME_RE.test(name)) throw new SvgError(`标签名不合法：<${name}>`)

    let rest = inner.slice(name.length)
    const attrs: XmlAttr[] = []
    let selfClosing = false
    while (rest.length > 0) {
      const trimmed = rest.replace(/^\s+/, '')
      if (trimmed === '') break
      if (trimmed.startsWith('/')) {
        selfClosing = true
        rest = ''
        break
      }
      const attrMatch = /^([^\s=/>]+)\s*(=)?\s*/.exec(trimmed)
      if (!attrMatch) throw new SvgError(`<${name}> 的属性写法不合法：${trimmed.slice(0, 24)}`)
      const attrName = attrMatch[1]!
      let cursor = attrMatch[0].length
      let value = ''
      if (attrMatch[2]) {
        const quote = trimmed[cursor]
        if (quote === '"' || quote === "'") {
          const close = trimmed.indexOf(quote, cursor + 1)
          if (close === -1) throw new SvgError(`<${name} ${attrName}=…> 的属性值引号未闭合`)
          value = trimmed.slice(cursor + 1, close)
          cursor = close + 1
        } else {
          const unquoted = /^[^\s>]*/.exec(trimmed.slice(cursor))
          value = unquoted ? unquoted[0] : ''
          cursor += value.length
        }
      }
      attrs.push({ name: attrName, value: decodeEntities(value) })
      rest = trimmed.slice(cursor)
    }

    const node: XmlNode = { name, attrs, children: [] }
    const parent = stack[stack.length - 1]
    if (parent) parent.children.push(node)
    else if (root) throw new SvgError('SVG 只能有一个根元素')
    else root = node
    if (!selfClosing) stack.push(node)
    i = end + 1
  }

  let autoClosedRoot = false
  // 上游 XML 参数解析器把内容里的 `</svg>` 当成同名参数闭标签吞掉时，文末仅剩根 `<svg>` 未闭合且全部子节点完整。
  if (
    stack.length === 1 &&
    stack[0] === root &&
    root.name === 'svg' &&
    root.children.some((child) => typeof child !== 'string') &&
    raw.trimEnd().endsWith('>')
  ) {
    autoClosedRoot = true
  } else if (stack.length > 0) {
    throw new SvgError(`容器未闭合：<${stack[stack.length - 1]!.name}>`)
  }
  if (!root) throw new SvgError('SVG 内容为空')
  return { root, autoClosedRoot }
}

/** 找标签的 `>`：引号内的 `>` 不算（属性值里可以写 >）。 */
function findTagEnd(raw: string, from: number): number {
  let quote: string | null = null
  for (let i = from + 1; i < raw.length; i += 1) {
    const ch = raw[i]!
    if (quote) {
      if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      continue
    }
    if (ch === '>') return i
  }
  return -1
}

function decodeEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (_match, body: string) => {
    if (body === 'amp') return '&'
    if (body === 'lt') return '<'
    if (body === 'gt') return '>'
    if (body === 'quot') return '"'
    if (body === 'apos') return "'"
    const isHex = body.startsWith('#x') || body.startsWith('#X')
    const codePoint = Number.parseInt(isHex ? body.slice(2) : body.slice(1), isHex ? 16 : 10)
    if (!Number.isInteger(codePoint) || codePoint <= 0 || codePoint > 0x10ffff || (codePoint >= 0xd800 && codePoint <= 0xdfff)) {
      throw new SvgError(`数字实体 &${body}; 不是合法字符`)
    }
    return String.fromCodePoint(codePoint)
  })
}

// ---------------------------------------------------------------- 白名单重建

function renderNode(node: XmlNode, depth: number, ctx: WalkContext, isRoot: boolean): string {
  ctx.elements += 1
  if (ctx.elements > SVG_MAX_ELEMENTS) {
    throw new SvgError(`元素数超过 ${SVG_MAX_ELEMENTS} 上限（精简节点或拆图）`)
  }
  if (depth > SVG_MAX_DEPTH) {
    throw new SvgError(`嵌套深度超过 ${SVG_MAX_DEPTH} 层`)
  }
  if (!ELEMENTS.has(node.name)) {
    ctx.strippedElements.push(node.name)
    return ''
  }

  const kept: Array<[string, string]> = []
  for (const attr of node.attrs) {
    const { name, value } = attr
    if (name === 'xmlns') {
      if (!isRoot || value !== SVG_NS) ctx.strippedAttrs.push(name)
      continue
    }
    if (!ATTRS.has(name)) {
      ctx.strippedAttrs.push(name)
      continue
    }
    const trimmed = value.trim()
    const isColor = COLOR_ATTRS.has(name)
    if (!isColor && UNSAFE.test(trimmed) && !LOCAL_URL.test(trimmed)) {
      ctx.strippedAttrs.push(name)
      continue
    }
    const error = validateAttr(name, trimmed, ctx)
    if (error) {
      throw new SvgError(`<${node.name} ${name}="${clip(trimmed)}"> ${error}`)
    }
    if (name === 'id') ctx.ids.add(trimmed)
    kept.push([name, trimmed])
  }

  if (INK_ELEMENTS.has(node.name) && !kept.some(([name]) => name === 'fill')) {
    kept.push(['fill', 'var(--p-ink)'])
  }

  let inner = ''
  let plainText = ''
  let hasElementChild = false
  const transformHere = kept.some(([name]) => name === 'transform')
  for (const child of node.children) {
    if (typeof child === 'string') {
      if (!TEXT_ELEMENTS.has(node.name)) {
        if (child.trim() !== '') ctx.droppedTexts += 1
        continue
      }
      if (child.length > MAX_TEXT_NODE) {
        throw new SvgError(`单个文字节点超过 ${MAX_TEXT_NODE} 字（拆成多个 <text>/<tspan>）`)
      }
      ctx.textChars += child.length
      if (ctx.textChars > MAX_TEXT_TOTAL) {
        throw new SvgError(`全图文字超过 ${MAX_TEXT_TOTAL} 字（示意图只标关键节点，不搬正文）`)
      }
      inner += escapeText(child)
      if (node.name === 'text') plainText += child
      continue
    }
    hasElementChild = true
    const hadTransform = ctx.inTransform
    if (transformHere) ctx.inTransform = true
    inner += renderNode(child, depth + 1, ctx, false)
    ctx.inTransform = hadTransform
  }
  if (node.name === 'text' && !hasElementChild && !ctx.inTransform && !transformHere && reflowEdgeText(kept, plainText, ctx.box)) {
    ctx.reflowedTexts += 1
  }

  const attrText = kept.map(([name, value]) => ` ${name}="${escapeAttr(value)}"`).join('')
  if (!isRoot) return `<${node.name}${attrText}>${inner}</${node.name}>`

  // 根元素：xmlns 归一 + viewBox 置前 + 缺省字体族（与模板图示同一套字形）。
  const viewBoxAttr = kept.find(([name]) => name === 'viewBox')
  const rest = kept.filter(([name]) => name !== 'viewBox')
  const hasFont = rest.some(([name]) => name === 'font-family')
  const font = hasFont ? '' : ` font-family="${escapeAttr(DEFAULT_FONT)}"`
  const restText = rest.map(([name, value]) => ` ${name}="${escapeAttr(value)}"`).join('')
  return `<svg xmlns="${SVG_NS}"${viewBoxAttr ? ` viewBox="${escapeAttr(viewBoxAttr[1])}"` : ''}${font}${restText}>${inner}</svg>`
}

/**
 * 贴边文字收口：估宽（CJK 1 em、其余 0.55 em）越出 viewBox 左右边缘就改锚点——middle 贴边改
 * start / end，start 越右界改 end，end 越左界改 start。坐标用了 transform 的（自身或祖先链）
 * 不碰：坐标系已变，估宽没有意义；x 带 % 或非数字也不碰。返回是否改动。
 */
function reflowEdgeText(kept: Array<[string, string]>, text: string, box: ViewBox): boolean {
  if (text.trim() === '') return false
  const xIndex = kept.findIndex(([name]) => name === 'x')
  if (xIndex >= 0 && kept[xIndex]![1].endsWith('%')) return false
  const x = xIndex >= 0 ? Number.parseFloat(kept[xIndex]![1]) : 0
  if (!Number.isFinite(x)) return false
  const anchorIndex = kept.findIndex(([name]) => name === 'text-anchor')
  const anchor = anchorIndex >= 0 ? kept[anchorIndex]![1] : 'start'
  const fontSizeAttr = kept.find(([name]) => name === 'font-size')
  const fontSize = fontSizeAttr ? Number.parseFloat(fontSizeAttr[1]) : DEFAULT_FONT_SIZE
  const width = estimateTextEm(text) * fontSize
  const left = box.minX + EDGE_PAD
  const right = box.minX + box.w - EDGE_PAD
  let nextAnchor = anchor
  let nextX = x
  if (anchor === 'middle') {
    if (x - width / 2 < left) {
      nextAnchor = 'start'
      nextX = left
    } else if (x + width / 2 > right) {
      nextAnchor = 'end'
      nextX = right
    }
  } else if (anchor === 'end') {
    if (x - width < left) {
      nextAnchor = 'start'
      nextX = left
    } else if (x > right) {
      nextX = right
    }
  } else if (x + width > right) {
    nextAnchor = 'end'
    nextX = right
  } else if (x < left) {
    nextX = left
  }
  if (nextAnchor === anchor && nextX === x) return false
  if (xIndex >= 0) kept[xIndex]![1] = String(nextX)
  else kept.push(['x', String(nextX)])
  if (anchorIndex >= 0) kept[anchorIndex]![1] = nextAnchor
  else if (nextAnchor !== 'start') kept.push(['text-anchor', nextAnchor])
  return true
}

/** 估宽（em）：CJK 与全角按 1 em，其余按 0.55 em——只判是否越界，不求精确。 */
function estimateTextEm(text: string): number {
  let ems = 0
  for (const ch of text) ems += (ch.codePointAt(0) ?? 0) > 0x2e7f ? 1 : 0.55
  return ems
}

function validateAttr(name: string, value: string, ctx: WalkContext): string | null {
  switch (name) {
    case 'id':
      return ID_RE.test(value) ? null : 'id 只能由字母开头、含字母数字下划线连字符（≤64 字符）'
    case 'viewBox':
      return parseViewBox(value) ? null : 'viewBox 必须是四个数字（minX minY 宽 高）'
    case 'preserveAspectRatio':
      return PAR_RE.test(value) ? null : 'preserveAspectRatio 只能形如 none / xMidYMid meet / xMinYMin slice'
    case 'transform':
    case 'gradientTransform':
      return TRANSFORM.test(value)
        ? null
        : 'transform 只允许 translate/rotate/scale/matrix/skewX/skewY 加数字参数'
    case 'opacity':
    case 'fill-opacity':
    case 'stroke-opacity':
    case 'stop-opacity': {
      if (!NUM.test(value)) return '必须是 0~1 的数字'
      const num = Number.parseFloat(value)
      return num >= 0 && num <= 1 ? null : '必须在 0~1 之间'
    }
    case 'x':
    case 'y':
    case 'x1':
    case 'y1':
    case 'x2':
    case 'y2':
    case 'cx':
    case 'cy':
    case 'r':
    case 'rx':
    case 'ry':
    case 'width':
    case 'height':
    case 'dx':
    case 'dy':
    case 'refX':
    case 'refY':
    case 'markerWidth':
    case 'markerHeight':
    case 'stroke-width':
    case 'stroke-dashoffset':
    case 'stroke-miterlimit':
    case 'offset':
      return NUM.test(value) ? null : '必须是数字（可带 px 或 %）'
    case 'd':
      return PATH_D.test(value) ? null : 'path 的 d 只能由路径命令与数字组成'
    case 'points':
      return NUM_LIST.test(value) ? null : 'points 只能由数字与逗号/空格组成'
    case 'fill':
    case 'stroke':
    case 'stop-color':
      return colorError(value, ctx)
    case 'fill-rule':
      return value === 'nonzero' || value === 'evenodd' ? null : 'fill-rule 只能是 nonzero / evenodd'
    case 'stroke-dasharray':
      return value === 'none' || NUM_LIST.test(value) ? null : 'stroke-dasharray 只能是 none 或数字列表'
    case 'stroke-linecap':
      return value === 'butt' || value === 'round' || value === 'square' ? null : 'stroke-linecap 只能是 butt/round/square'
    case 'stroke-linejoin':
      return value === 'miter' || value === 'round' || value === 'bevel' ? null : 'stroke-linejoin 只能是 miter/round/bevel'
    case 'font-family':
      return value.length <= 120 ? null : 'font-family 过长（≤120 字符）'
    case 'font-size': {
      if (!NUM.test(value)) return 'font-size 必须是数字'
      return Number.parseFloat(value) >= 10 ? null : '字号不小于 10（更小在正文里不可读）'
    }
    case 'font-weight':
      return FONT_WEIGHTS.has(value) ? null : 'font-weight 只能是 normal/bold/bolder/lighter 或 100~900'
    case 'font-style':
      return value === 'normal' || value === 'italic' || value === 'oblique' ? null : 'font-style 只能是 normal/italic/oblique'
    case 'text-anchor':
      return value === 'start' || value === 'middle' || value === 'end' ? null : 'text-anchor 只能是 start/middle/end'
    case 'dominant-baseline':
      return BASELINES.has(value) ? null : `dominant-baseline 只能是 ${[...BASELINES].join('/')}`
    case 'letter-spacing':
      return value === 'normal' || NUM.test(value) ? null : 'letter-spacing 只能是 normal 或数字'
    case 'clip-path':
    case 'marker-start':
    case 'marker-mid':
    case 'marker-end': {
      if (value === 'none') return null
      const local = LOCAL_URL.exec(value)
      if (!local) return '只能引用本图内的 id：url(#id) 或 none'
      ctx.refs.push(local[1]!)
      return null
    }
    case 'gradientUnits':
      return value === 'userSpaceOnUse' || value === 'objectBoundingBox'
        ? null
        : 'gradientUnits 只能是 userSpaceOnUse/objectBoundingBox'
    case 'spreadMethod':
      return value === 'pad' || value === 'reflect' || value === 'repeat' ? null : 'spreadMethod 只能是 pad/reflect/repeat'
    case 'markerUnits':
      return value === 'strokeWidth' || value === 'userSpaceOnUse' ? null : 'markerUnits 只能是 strokeWidth/userSpaceOnUse'
    case 'orient':
      return value === 'auto' || value === 'auto-start-reverse' || NUM.test(value)
        ? null
        : 'orient 只能是 auto / auto-start-reverse / 角度数字'
    case 'role':
      return /^[a-z-]{1,40}$/.test(value) ? null : 'role 只能是小写字母与连字符'
    case 'aria-label':
      return value.length <= 200 ? null : 'aria-label 过长（≤200 字符）'
    default:
      return null
  }
}

/** 颜色只认主题变量与本图引用——硬编码颜色在深色主题下不可读，直接拒。 */
function colorError(value: string, ctx: WalkContext): string | null {
  if (value === 'none' || value === 'transparent' || value === 'currentColor' || value === 'inherit') return null
  const local = LOCAL_URL.exec(value)
  if (local) {
    ctx.refs.push(local[1]!)
    return null
  }
  const theme = THEME_VAR.exec(value)
  if (theme) {
    return (SVG_THEME_VARS as readonly string[]).includes(theme[1]!)
      ? null
      : `主题变量 ${theme[1]} 不在白名单（可用：${SVG_THEME_VARS.join(' / ')}）`
  }
  return `颜色「${value}」是硬编码——只用 none / currentColor / url(#本图id) / 主题变量（如 var(--p-ink)、var(--p-pri)、var(--k-up)），否则深色主题下不可读`
}

function parseViewBox(value: string): ViewBox | null {
  const numbers = [...value.matchAll(/-?(?:\d+(?:\.\d+)?|\.\d+)/g)].map((match) => Number(match[0]))
  if (numbers.length !== 4) return null
  const [minX, minY, w, h] = numbers as [number, number, number, number]
  if (!Number.isFinite(minX) || !Number.isFinite(minY) || !(w > 0) || !(h > 0)) return null
  return { minX, minY, w, h }
}

function buildNotes(ctx: WalkContext): string[] {
  const notes: string[] = []
  const uniq = (names: string[]): string => {
    const unique = [...new Set(names)]
    return `${unique.slice(0, 5).join('、')}${unique.length > 5 ? ' 等' : ''}`
  }
  if (ctx.strippedElements.length > 0) {
    notes.push(`已剥离不在白名单的元素：${uniq(ctx.strippedElements)}`)
  }
  if (ctx.strippedAttrs.length > 0) {
    notes.push(`已剥离不在白名单或不安全的属性：${uniq(ctx.strippedAttrs)}`)
  }
  if (ctx.droppedTexts > 0) {
    notes.push(`已丢弃 ${ctx.droppedTexts} 段游离文本（文字只能写在 <text>/<tspan> 里）`)
  }
  if (ctx.autoClosedRoot) {
    notes.push('已自动补齐根元素闭合标签 </svg>')
  }
  if (ctx.reflowedTexts > 0) {
    notes.push(`已把 ${ctx.reflowedTexts} 处贴边文字收进画布（估宽越出 viewBox 会被裁）`)
  }
  return notes.slice(0, 3)
}

function clip(value: string): string {
  return value.length > 40 ? `${value.slice(0, 40)}…` : value
}

function escapeText(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

function escapeAttr(value: string): string {
  return escapeText(value).replaceAll('"', '&quot;')
}
