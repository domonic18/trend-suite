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
