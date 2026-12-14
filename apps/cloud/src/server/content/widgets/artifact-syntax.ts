import 'server-only'
import vm from 'node:vm'

/**
 * 互动实验脚本的语法校验（arch/06 §11.1，断言 artifactScriptSyntax 的判据）：
 * node:vm 的 Script **只编译不执行**——零依赖、微秒级。逐个 <script> 正文编译，
 * 行号经 lineOffset 映射回原文，回灌给创意模型「第 N 行：…」。
 * 分段口径与 screenArtifactHtml 一致；外链/模块脚本由静态安检拦（这里跳过，避免
 * 同一段落报两条）；on* 属性里的表达式不编译（浏览器静默容错，安检已按 JS 扫过）。
 */

const SCRIPT_BLOCK = /<\s*script\b([^>]*)>([\s\S]*?)(?:<\s*\/\s*script\s*>|$)/gi

function lineOf(text: string, index: number): number {
  let line = 1
  for (let i = 0; i < index && i < text.length; i += 1) if (text.charCodeAt(i) === 10) line += 1
  return line
}

/** 返回带「第 N 行：」定位的语法问题清单，空数组 = 全部可编译。 */
export function checkArtifactScriptSyntax(html: string): string[] {
  const issues: string[] = []
  for (const match of html.matchAll(SCRIPT_BLOCK)) {
    const [full, attrs, body] = match as unknown as [string, string, string]
    if (body.trim().length === 0) continue
    if (/\b(src|href)\s*=/i.test(attrs) || /\btype\s*=\s*["']?module/i.test(attrs)) continue
    const lineOffset = lineOf(html, match.index + full.indexOf('>') + 1) - 1
    try {
      new vm.Script(body, { filename: 'artifact.html', lineOffset })
    } catch (err) {
      const at = /^artifact\.html:(\d+)/m.exec((err as Error).stack ?? '')
      const line = at ? Number(at[1]) : lineOffset + 1
      issues.push(`第 ${line} 行：脚本语法错误——${(err as Error).message}`)
    }
  }
  return issues
}
