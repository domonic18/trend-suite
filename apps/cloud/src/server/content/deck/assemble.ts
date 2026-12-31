import { createHash } from 'node:crypto'
import { DECK_PAGE_MAX_BYTES } from '@trend-suite/contracts'

/**
 * 页版整页装配（arch/06 §14）：清洗后的片段 + 套件 + 真实行情 + 关键帧 → 一份
 * 自包含的 HTML（宿主 iframe 的 srcdoc）。纯函数：行情与关键帧由调用方取好传入，
 * 这里只做注入与外壳重建——页面里唯一能执行的脚本是套件（CSP 哈希放行它）。
 */

export type DeckStock = {
  name: string
  periodLabel: string
  /** [日期, 开, 高, 低, 收, 量] */
  rows: [string, number, number, number, number, number][]
}

export type DeckFrame = { mime: string; base64: string }

export type AssembleDeckInput = {
  /** 清洗器重建后的片段。 */
  fragment: string
  title: string
  /** 章名（可空）。 */
  eyebrow: string
  course: string
  /** 行情口径声明（页脚）。 */
  declaration: string
  kitCss: string
  kitJs: string
  /** 片段引用到的标的（清洗器给出）。 */
  stockCodes: readonly string[]
  stocks: Record<string, DeckStock>
  frames: Record<string, DeckFrame>
  /** 帧编号（`#1` 起）到帧 id 的映射。 */
  frameOrder: readonly string[]
}

export type AssembleDeckResult = {
  doc: string
  bytes: number
  /** 片段要用的行情 / 关键帧没给齐的地方（装配照常出页，缺的那块由套件显示说明）。 */
  warnings: string[]
  tooBig: boolean
}

const escapeText = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** 套件脚本的 CSP 哈希（内联脚本只放行它）。 */
export function deckScriptHash(kitJs: string): string {
  return `sha256-${createHash('sha256').update(kitJs).digest('base64')}`
}

export function deckCsp(kitJs: string): string {
  return [
    "default-src 'none'",
    'img-src data:',
    "style-src 'unsafe-inline'",
    `script-src '${deckScriptHash(kitJs)}'`,
    'font-src data:',
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    "object-src 'none'",
  ].join('; ')
}

export function assembleDeckDoc(input: AssembleDeckInput): AssembleDeckResult {
  // 内联脚本原文里出现这个序列，HTML 解析会在那里提前截断，CSP 哈希随之对不上。
  if (/<\/script/i.test(input.kitJs)) throw new Error('套件脚本里不能出现 </script 字样')
  const warnings: string[] = []
  const data: { stocks: Record<string, DeckStock> } = { stocks: {} }
  for (const code of input.stockCodes) {
    const stock = input.stocks[code]
    if (stock) data.stocks[code] = stock
    else warnings.push(`行情里没有 ${code}：用到它的图表 / 数值会显示说明`)
  }
  const frameIdOf = (ref: string): string => {
    const numbered = /^#?(\d+)$/.exec(ref)
    return numbered ? (input.frameOrder[Number(numbered[1]) - 1] ?? ref) : ref
  }
  const body = input.fragment.replace(/<img\b[^>]*>/gi, (tag) => {
    const ref = /data-frame="([^"]*)"/.exec(tag)?.[1]
    if (ref === undefined) return tag
    const id = frameIdOf(ref)
    const frame = input.frames[id]
    if (!frame) {
      warnings.push(`关键帧 ${ref} 不存在`)
      return tag
    }
    return tag.replace(/>$/, ` src="data:${frame.mime};base64,${frame.base64}">`)
  })
  const title = escapeText(input.title)
  const eyebrow = escapeText(input.eyebrow)
  const course = escapeText(input.course)
  const header = `<header class="k-head"><div class="k-eyebrow">${eyebrow}${course ? `<span> · ${course}</span>` : ''}</div><h1>${title}</h1></header>`
  const declaration = escapeText(input.declaration)
  const json = JSON.stringify(data).replace(/</g, '\\u003c')
  const doc = `<!doctype html>
<html lang="zh-CN" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${deckCsp(input.kitJs)}">
<title>${title}</title>
<style>
html, body { margin: 0; background: transparent; }
${input.kitCss}
</style>
</head>
<body>
<main class="k-lesson">
${header}
<div class="k-body">
${body}
</div>
${declaration ? `<footer class="k-foot">${declaration}</footer>` : ''}
</main>
<script type="application/json" id="k-data">${json}</script>
<script>${input.kitJs}</script>
</body>
</html>
`
  const bytes = new TextEncoder().encode(doc).length
  return { doc, bytes, warnings, tooBig: bytes > DECK_PAGE_MAX_BYTES }
}
