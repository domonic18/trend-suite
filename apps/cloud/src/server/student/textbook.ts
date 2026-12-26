/**
 * 教材正文 DSL → 纯文本：供问答 grounding 使用（模型读、不渲染）。
 * 去围栏指令行与组件 JSON 行、去 Markdown 记法，保留 `[[unit:…|标签]]` 的标签文本。
 */
const UNIT_REF = /\[\[unit:[^|\]]+\|([^\]]+)\]\]/g
const STOCK_REF = /\[\[stock:[^|\]]+\|([^\]]+)\]\]/g
const BARE_REF = /\[\[[^\]]+\]\]/g

export function plainTextOfBody(body: string): string {
  const lines: string[] = []
  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line.startsWith(':::')) continue
    if (line.startsWith('{') && isJsonObjectLine(line)) continue
    const text = line
      .replace(/^#{1,6}\s+/, '')
      .replace(/^>\s?/, '')
      .replace(UNIT_REF, '$1')
      .replace(STOCK_REF, '$1')
      .replace(BARE_REF, '')
      .replace(/\*\*|__|`/g, '')
      .trim()
    if (text.length > 0) lines.push(text)
  }
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

function isJsonObjectLine(line: string): boolean {
  try {
    const parsed: unknown = JSON.parse(line)
    return typeof parsed === 'object' && parsed !== null
  } catch {
    return false
  }
}
