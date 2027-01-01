import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalizeDeckFragment } from './normalize'

test('页版归一：去掉 Markdown 围栏、页面外壳与重复页头', () => {
  const result = normalizeDeckFragment(`\`\`\`html
<main><h1>重复页头</h1><section class="k-slide"><h2>趋势</h2><p>正文</p></section></main>
\`\`\``)
  assert.equal(result.html, '<section class="k-slide"><h2>趋势</h2><p>正文</p></section>')
  assert.deepEqual(result.notes, ['去掉了你写的页面外壳', '页头系统已经写好，去掉了你写的页头 / h1'])
})

test('页版归一：没有包装的片段原样保留', () => {
  const html = '<section class="k-slide"><h2>趋势</h2><p>正文</p></section>'
  assert.deepEqual(normalizeDeckFragment(html), { html, notes: [] })
})
