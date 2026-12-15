import { DSL_VERSION } from '@trend-suite/contracts'
import { diffStructure, structuralProfile } from '@trend-suite/dsl'

/**
 * 段落源码 ↔ 整节正文的拼接与结构预提示（教师端需求 T17；arch/05 §12）：
 * - `spliceSegment`：按 parseDsl 给的 1-based `line` 与原行数把一段换掉（保存前以当前
 *   草稿的 AST 重算，不缓存行号）；
 * - `segmentEditsOf`：单段改动跑同一份结构守卫（锚增删 / 带锚段数字变化 / 容器块变化 /
 *   语法错），编辑框下方即时提示；服务端保存时对整节再跑一次，这里只是预提示。
 */

export function spliceSegment(body: string, segment: { line: number; text: string }, nextText: string): string {
  const lines = body.split('\n')
  const start = segment.line - 1
  const count = segment.text.split('\n').length
  if (start < 0 || start + count > lines.length || lines.slice(start, start + count).join('\n') !== segment.text) {
    throw new Error('段落位置已变化，请刷新后重试')
  }
  return [...lines.slice(0, start), ...nextText.split('\n'), ...lines.slice(start + count)].join('\n')
}

export function segmentEditsOf(oldText: string, nextText: string, version: number = DSL_VERSION): string[] {
  if (oldText === nextText) return []
  let before
  let after
  try {
    before = structuralProfile(oldText, version)
    after = structuralProfile(nextText, version)
  } catch (err) {
    return [`语法有误：${(err as Error).message}`]
  }
  return diffStructure(before, after)
}
