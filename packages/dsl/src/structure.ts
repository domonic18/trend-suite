import type { DslAst, DslBlock, DslSegment } from '@trend-suite/contracts'
import { parseDsl } from './dsl-parser'
import { stripInlineMarks } from './dsl-styles'

/**
 * 结构守卫（教师端需求 T17 校验边界；arch/05 §12）：轻量编辑只许改表现层与措辞。
 * 把正文压成三组「结构性」指纹——锚多元集、带锚段落的数字、容器块签名——
 * 浏览器预提示与服务端 422 拦截用同一份；措辞、样式、空白差异不惊动它。
 */

export type StructuralProfile = {
  /** 全文（散文 + 块 body）的 `${kind}:${ref}` 排序多元集；label 是措辞不计。 */
  anchors: string[]
  /** 非散文段按序：`directive|attrs（去 caption）|去行内标记后的 body`。 */
  blocks: string[]
  /** 每个含锚散文段按序一项：该段纯文本的数字 token 排序后拼接。 */
  factNumbers: string[]
}

const NUMBER_TOKEN = /\d+(?:\.\d+)?%?/g

export function structuralProfileOfAst(ast: DslAst): StructuralProfile {
  const blocks: string[] = []
  const factNumbers: string[] = []
  for (const segment of ast.segments) {
    if (segment.type === 'block') {
      blocks.push(blockSignature(segment.block))
      continue
    }
    if (!segmentHasAnchor(ast, segment)) continue
    const numbers = stripInlineMarks(segment.text).match(NUMBER_TOKEN) ?? []
    factNumbers.push(numbers.sort().join(' '))
  }
  return {
    anchors: ast.anchors.map((anchor) => `${anchor.kind}:${anchor.ref}`).sort(),
    blocks,
    factNumbers,
  }
}

/** 正文 → 结构指纹；语法错抛 DslSyntaxError（调用方决定 400 还是预提示）。 */
export function structuralProfile(body: string, version: number): StructuralProfile {
  return structuralProfileOfAst(parseDsl(body, version))
}

/** 两份指纹的结构性差异（中文原因，空数组 = 仅表现层与措辞变化）；供 422 文案与客户端预提示。 */
export function diffStructure(a: StructuralProfile, b: StructuralProfile): string[] {
  const reasons: string[] = []
  const removed = multisetDiff(a.anchors, b.anchors)
  const added = multisetDiff(b.anchors, a.anchors)
  if (removed.length > 0) reasons.push(`移除了锚（${removed.join('、')}）`)
  if (added.length > 0) reasons.push(`新增了锚（${added.join('、')}）`)
  if (!sameList(a.factNumbers, b.factNumbers)) reasons.push('带锚段落的数字发生了变化')
  if (!sameList(a.blocks, b.blocks)) reasons.push('容器块发生了变化')
  return reasons
}

function segmentHasAnchor(ast: DslAst, segment: Extract<DslSegment, { type: 'prose' }>): boolean {
  const start = segment.line
  const end = segment.line + segment.text.split('\n').length - 1
  return ast.anchors.some((anchor) => anchor.line >= start && anchor.line <= end)
}

function blockSignature(block: DslBlock): string {
  const { caption: _caption, ...rest } = block.attrs
  const attrs = JSON.stringify(Object.keys(rest).sort().map((key) => [key, rest[key]]))
  return `${block.directive}|${attrs}|${stripInlineMarks(block.body)}`
}

function multisetDiff(from: string[], minus: string[]): string[] {
  const pool = [...minus]
  const out: string[] = []
  for (const item of from) {
    const index = pool.indexOf(item)
    if (index === -1) out.push(item)
    else pool.splice(index, 1)
  }
  return out
}

function sameList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((item, index) => item === b[index])
}
