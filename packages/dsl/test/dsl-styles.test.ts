import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ALIGN_RE,
  parseAlignLine,
  parseSpanAttrs,
  spanMark,
  SPAN_RE,
  stripInlineMarks,
} from '../src/dsl-styles'

/**
 * 编辑器样式扩展（arch/06 §2.0）：行内 `[文字]{c s u}` 与段落属性行 `{align=…}`。
 * 白名单外的键 / 值整段按字面——不吞字是硬要求。
 */

test('行内样式标记：内容与属性两段捕获，锚可整体在内容里', () => {
  const text = '前缀 [重点]{c=blue s=lg u} 中间 [见 [[unit:su_a1|原片 02:14]]]{c=orange} 后缀'
  const matches = [...text.matchAll(SPAN_RE)]
  assert.equal(matches.length, 2)
  assert.equal(matches[0]![1], '重点')
  assert.equal(matches[0]![2], 'c=blue s=lg u')
  assert.equal(matches[1]![1], '见 [[unit:su_a1|原片 02:14]]')
  assert.equal(matches[1]![2], 'c=orange')
})

test('嵌套 [ 不成标记：外层按字面、内层照常命中', () => {
  const text = '[a [b]{c=blue}'
  const matches = [...text.matchAll(SPAN_RE)]
  assert.equal(matches.length, 1)
  assert.equal(matches[0]![0], '[b]{c=blue}')
})

test('属性不跨行、不吃花括号', () => {
  assert.equal([...'[a]{c={x}}'.matchAll(SPAN_RE)].length, 0)
  assert.equal([...'[a]{c=blue'.matchAll(SPAN_RE)].length, 0)
  assert.equal([['[a]{c', '=blue}'].join('\n')].flatMap((t) => [...t.matchAll(SPAN_RE)]).length, 0)
})

test('parseSpanAttrs：白名单键值', () => {
  assert.deepEqual(parseSpanAttrs('c=blue s=lg u'), { c: 'blue', s: 'lg', u: true })
  assert.deepEqual(parseSpanAttrs('u'), { u: true })
  assert.deepEqual(parseSpanAttrs('  c=ink   s=sm  '), { c: 'ink', s: 'sm' })
})

test('parseSpanAttrs：未知键 / 未知值 / 缺值 / 空属性 → null（整段按字面）', () => {
  assert.equal(parseSpanAttrs('c=pink'), null)
  assert.equal(parseSpanAttrs('x=1'), null)
  assert.equal(parseSpanAttrs('c'), null)
  assert.equal(parseSpanAttrs('u=1'), null)
  assert.equal(parseSpanAttrs('c=blue s=xx'), null)
  assert.equal(parseSpanAttrs(''), null)
  assert.equal(parseSpanAttrs('c=blue c=red extra'), null)
})

test('spanMark：属性顺序固定 c s u', () => {
  assert.equal(spanMark('文字', { u: true, s: 'lg', c: 'blue' }), '[文字]{c=blue s=lg u}')
  assert.equal(spanMark('文字', { c: 'ink' }), '[文字]{c=ink}')
})

test('ALIGN_RE：只认整行 left|center|right', () => {
  assert.equal(parseAlignLine('{align=center}'), 'center')
  assert.equal(parseAlignLine('  {align=left}  '), 'left')
  assert.equal(parseAlignLine('{align=justify}'), null)
  assert.equal(parseAlignLine('{align=center} 后缀'), null)
  assert.equal(parseAlignLine('前缀 {align=center}'), null)
  assert.ok(ALIGN_RE.test('{align=right}'))
})

test('stripInlineMarks：样式 → 内容、锚 → 标签、粗斜代码 → 内容', () => {
  const text = '**加粗** *斜体* `代码` [样式 **内**]{c=blue} [[stock:600519|贵州茅台]] [见 [[unit:su_a1|原片 02:14]]]{u}'
  assert.equal(stripInlineMarks(text), '加粗 斜体 代码 样式 内 贵州茅台 见 原片 02:14')
})

test('锚后紧跟花括号不成标记（锚整体在内容里才算）', () => {
  assert.equal([...'[[stock:600519|贵州茅台]]{c=orange}'.matchAll(SPAN_RE)].length, 0)
  assert.equal(stripInlineMarks('[[stock:600519|贵州茅台]]{c=orange}'), '贵州茅台{c=orange}')
})

test('stripInlineMarks：不合法的标记原样保留', () => {
  assert.equal(stripInlineMarks('[a]{c=pink}'), '[a]{c=pink}')
  assert.equal(stripInlineMarks('[a]{c=blue} [b]{x=1}'), 'a [b]{x=1}')
})

test('stripInlineMarks：锚 ref 里的数字不入纯文本（标签才是措辞）', () => {
  assert.equal(stripInlineMarks('[[unit:su_0123abcd|原片演示]] 涨了 5%'), '原片演示 涨了 5%')
})
