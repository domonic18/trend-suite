import {
  DSL_VERSION,
  parseJsonLenient,
  type DslAst,
  type DslBlock,
  type DslInlineAnchor,
  type DslSegment,
} from '@trend-suite/contracts'

/**
 * 教材 DSL 解析器（arch/06 §2 语法权威）：Markdown 子集散文 + `:::` 容器块
 * + `[[unit:id|label]]` / `[[stock:code|label]]` 内联锚 → DslAst。
 * 纯函数、无 server-only——客户端渲染器直接复用（渲染同源，arch/06 §1）。
 * 语法错抛 DslSyntaxError（带行号），语义错由 validator 产 DslIssue；
 * 括号数误写的锚（`[unit:…|标签]`）先规范成 `[[…]]` 再解析（normalizeAnchors）。
 */

export class DslSyntaxError extends Error {
  readonly line: number
  constructor(message: string, line: number) {
    super(`${message}（第 ${line} 行）`)
    this.name = 'DslSyntaxError'
    this.line = line
  }
}

const ANCHOR_RE = /\[\[(unit|stock):([^\|\]\s]+)\|([^\]]+)\]\]/g
/** 括号数误写的锚（`[unit:…|标签]` 单括号，或只缺一侧）：id / label 与 ANCHOR_RE 同口径，只差括号数。 */
const LOOSE_ANCHOR_RE = /\[{1,2}(unit|stock):([^\|\]\s]+)\|([^\]\n]+)\]{1,2}/g
const OPEN_RE = /^:::\s*([A-Za-z][\w-]*)(.*)$/
const ATTR_RE = /([\w-]+)=("([^"]*)"|[^\s]+)/g

/**
 * 把括号数误写的证据锚规范成 `[[…]]`，返回规范后正文与改写处数（已是 `[[…]]` 的原样不动）。
 * 生产实案（2026-12-17 对照课重跑）：模型整节写成单括号 `[unit:su_…|标签]`，语法不认、
 * 校验器也不拦——内部 id 原样露给学员，复核快照也漏收这些引用单元。parseDsl 入口与落库前共用。
 */
export function normalizeAnchors(source: string): { markdown: string; fixed: number } {
  let fixed = 0
  const markdown = source.replace(LOOSE_ANCHOR_RE, (match, kind: string, ref: string, label: string) => {
    if (match.startsWith('[[') && match.endsWith(']]')) return match
    fixed += 1
    return `[[${kind}:${ref}|${label}]]`
  })
  return { markdown, fixed }
}

export function parseDsl(source: string, version: number = DSL_VERSION): DslAst {
  const lines = normalizeAnchors(source).markdown.split('\n')
  const segments: DslSegment[] = []
  const anchors: DslInlineAnchor[] = []

  let i = 0
  while (i < lines.length) {
    const raw = lines[i]!
    const trimmed = raw.trim()

    const open = OPEN_RE.exec(trimmed)
    if (open) {
      const startLine = i + 1
      const directive = open[1]!
      const { attrs, openTail } = parseOpenLine(open[2] ?? '')
      const bodyLines: string[] = []
      i += 1
      let closed = false
      while (i < lines.length) {
        if (lines[i]!.trim() === ':::') {
          closed = true
          i += 1
          break
        }
        bodyLines.push(lines[i]!)
        i += 1
      }
      if (!closed) throw new DslSyntaxError(`容器块 :::${directive} 未闭合`, startLine)
      const body = bodyLines.join('\n').trim()
      const block: DslBlock = { directive, attrs, body, line: startLine, openTail }
      segments.push({ type: 'block', block })
      anchors.push(...extractAnchors(body, startLine + 1))
      continue
    }

    if (trimmed === '') {
      i += 1
      continue
    }

    // 散文段：连续非空行合为一段（渲染层按 Markdown 子集展开标题/列表/粗体）。
    const proseLines: string[] = []
    const startLine = i + 1
    while (i < lines.length) {
      const t = lines[i]!.trim()
      if (t === '' || OPEN_RE.test(t)) break
      proseLines.push(lines[i]!)
      anchors.push(...extractAnchors(lines[i]!, i + 1))
      i += 1
    }
    segments.push({ type: 'prose', text: proseLines.join('\n'), line: startLine })
  }

  return { version, segments, anchors }
}

function extractAnchors(text: string, line: number): DslInlineAnchor[] {
  const out: DslInlineAnchor[] = []
  for (const match of text.matchAll(ANCHOR_RE)) {
    out.push({ kind: match[1] as 'unit' | 'stock', ref: match[2]!, label: match[3]!.trim(), line })
  }
  return out
}

/** 开块行：解析属性，并保留「除指令与属性之外」的原文（误写到指令行的 JSON / 正文）。 */
function parseOpenLine(raw: string): { attrs: Record<string, string>; openTail: string } {
  const jsonStart = findJsonStart(raw)
  if (jsonStart >= 0) {
    return { attrs: parseAttrs(raw.slice(0, jsonStart)), openTail: raw.slice(jsonStart).trim() }
  }
  let rest = ''
  let last = 0
  for (const match of raw.matchAll(ATTR_RE)) {
    const index = match.index ?? 0
    rest += raw.slice(last, index) + ' '
    last = index + match[0].length
  }
  rest += raw.slice(last)
  return { attrs: parseAttrs(raw), openTail: rest.replace(/\s+/g, ' ').trim() }
}

/** 在开块行里找能整段解析为 JSON 的位置（属性之后或行首的 { / [）。 */
function findJsonStart(raw: string): number {
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]
    if (ch !== '{' && ch !== '[') continue
    if (i > 0 && !/\s/.test(raw[i - 1]!)) continue
    try {
      parseJsonLenient(raw.slice(i))
      return i
    } catch {
      // 继续往后找（如带引号属性值里恰好出现 {）。
    }
  }
  return -1
}

function parseAttrs(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  for (const match of raw.matchAll(ATTR_RE)) {
    const value = match[2]!.startsWith('"') ? (match[3] ?? '') : match[2]!
    attrs[match[1]!] = value
  }
  return attrs
}

/** 从 AST 收集全部 unit 引用（锚点 + 块属性 unitId），去重保序——content 视图与校验共用。 */
export function collectUnitRefs(ast: DslAst): string[] {
  const seen = new Set<string>()
  const ordered: string[] = []
  const push = (ref: string) => {
    if (ref === '' || seen.has(ref)) return
    seen.add(ref)
    ordered.push(ref)
  }
  for (const anchor of ast.anchors) {
    if (anchor.kind === 'unit') push(anchor.ref)
  }
  for (const segment of ast.segments) {
    if (segment.type !== 'block') continue
    const unitId = segment.block.attrs.unitId
    if (unitId) push(unitId)
  }
  return ordered
}

/** 从 AST 收集全部 stock 引用（仅内联锚）。 */
export function collectStockRefs(ast: DslAst): string[] {
  return ast.anchors.filter((a) => a.kind === 'stock').map((a) => a.ref)
}
