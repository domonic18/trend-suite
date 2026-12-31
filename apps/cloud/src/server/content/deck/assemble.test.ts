import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { assembleDeckDoc, deckCsp, deckScriptHash, type AssembleDeckInput } from './assemble'
import { deckKit } from './kit'
import { sanitizeDeckFragment } from './sanitizer'

/**
 * 页版整页装配（arch/06 §14.3）：外壳 + 片段 + 套件 + 真实行情 + 关键帧。
 * 钉三件事：页面里唯一能执行的脚本是套件（且 CSP 只放行它）、行情与关键帧确实注入、缺件只警告不炸页。
 */

const FRAGMENT =
  '<section class="k-slide"><h2>趋势</h2><p>收盘 {{600900|2024-06-14|close}} 元。</p><img data-frame="#1" alt="板书"></section>'

function input(over: Partial<AssembleDeckInput> = {}): AssembleDeckInput {
  return {
    fragment: FRAGMENT,
    title: '趋势的定义',
    eyebrow: '第一章',
    course: '总论卷',
    declaration: '行情为录制时点前复权数据，仅供教学演示，不构成投资建议。',
    kitCss: '.k-lesson { color: #222; }',
    kitJs: 'window.__kit = 1;',
    stockCodes: ['600900'],
    stocks: {
      '600900': {
        name: '长江电力',
        periodLabel: '日线（前复权）',
        rows: [['2024-06-14', 10, 11, 9, 10.5, 1000]],
      },
    },
    frames: { frm_1: { mime: 'image/png', base64: 'AAAA' } },
    frameOrder: ['frm_1'],
    ...over,
  }
}

test('CSP：默认全禁，只放行套件脚本的 sha256 与 data: 图片', () => {
  const csp = deckCsp('window.__kit = 1;')
  assert.equal(deckScriptHash('window.__kit = 1;'), `sha256-${createHash('sha256').update('window.__kit = 1;').digest('base64')}`)
  assert.match(csp, /default-src 'none'/)
  assert.match(csp, /script-src 'sha256-[A-Za-z0-9+/=]+'/)
  assert.match(csp, /connect-src 'none'/)
  assert.match(csp, /img-src data:/)
  assert.doesNotMatch(csp, /unsafe-eval/)
  // 脚本只认哈希：内联样式可以放开，脚本不行。
  assert.doesNotMatch(csp.split('; ').find((directive) => directive.startsWith('script-src')) ?? '', /unsafe-inline/)
})

test('装配：页头、片段、行情与关键帧都进整页；页头文字按 HTML 转义', () => {
  const result = assembleDeckDoc(input({ title: '趋势 <script>alert(1)</script>' }))
  assert.deepEqual(result.warnings, [])
  assert.equal(result.tooBig, false)
  assert.match(result.doc, /^<!doctype html>/)
  assert.match(result.doc, /<meta http-equiv="Content-Security-Policy" content="default-src 'none'/)
  assert.match(result.doc, /<div class="k-eyebrow">第一章<span> · 总论卷<\/span><\/div><h1>趋势 &lt;script&gt;alert\(1\)&lt;\/script&gt;<\/h1>/)
  assert.match(result.doc, /<p>收盘 \{\{600900\|2024-06-14\|close\}\} 元。<\/p>/)
  assert.match(result.doc, /<script type="application\/json" id="k-data">\{"stocks":\{"600900":\{"name":"长江电力"/)
  assert.match(result.doc, /<img data-frame="#1" alt="板书" src="data:image\/png;base64,AAAA">/)
  assert.match(result.doc, /行情为录制时点前复权数据/)
})

test('页面里只有套件一个可执行脚本', () => {
  const doc = assembleDeckDoc(input()).doc
  const scripts = doc.match(/<script\b[^>]*>/g) ?? []
  assert.equal(scripts.filter((tag) => !tag.includes('application/json')).length, 1)
  assert.match(doc, /<script>window\.__kit = 1;<\/script>/)
})

test('缺行情 / 缺关键帧：照常出页并逐条警告', () => {
  const result = assembleDeckDoc(input({ stocks: {}, frames: {} }))
  assert.equal(result.warnings.length, 2)
  assert.match(result.warnings.join('\n'), /行情里没有 600900/)
  assert.match(result.warnings.join('\n'), /关键帧 #1 不存在/)
  assert.match(result.doc, /<img data-frame="#1" alt="板书">/)
})

test('帧引用按编号与帧 id 都能解析', () => {
  const withRef = (ref: string): string =>
    assembleDeckDoc(input({ fragment: FRAGMENT.replace('data-frame="#1"', `data-frame="${ref}"`) })).doc
  assert.match(withRef('frm_1'), /src="data:image\/png;base64,AAAA"/)
  assert.match(withRef('1'), /src="data:image\/png;base64,AAAA"/)
  assert.match(withRef('#1'), /src="data:image\/png;base64,AAAA"/)
  const missing = assembleDeckDoc(input({ fragment: FRAGMENT.replace('data-frame="#1"', 'data-frame="#2"') }))
  assert.equal(missing.warnings.length, 1)
  assert.match(missing.doc, /<img data-frame="#2" alt="板书">/)
})

test('套件脚本里出现 </script 字样直接拒绝装配', () => {
  assert.throws(() => assembleDeckDoc(input({ kitJs: 'var s = "</script>";' })), /<\/script/)
})

test('真实套件：随服务端可加载、能装配、桥接消息与透明底色都在', () => {
  const kit = deckKit()
  assert.equal(kit.version, 1)
  assert.doesNotMatch(kit.js, /<\/script/i)
  assert.match(kit.js, /deck:resize/)
  assert.match(kit.js, /deck:theme/)
  assert.doesNotMatch(kit.css, /body\s*\{[^}]*background/)
  const fragment = sanitizeDeckFragment(FRAGMENT)
  assert.equal(fragment.ok, true)
  const result = assembleDeckDoc(input({ fragment: fragment.html, kitCss: kit.css, kitJs: kit.js }))
  assert.equal(result.tooBig, false)
  assert.ok(result.doc.includes(`script-src '${deckScriptHash(kit.js)}'`))
})
