import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseDsl } from '@trend-suite/dsl'
import { segmentEditsOf, spliceSegment } from './segments'

/**
 * 段落拼接与单段结构预提示（T17）：按 AST 行号换段；锚 / 带锚数字 / 容器块 / 语法错即时提示。
 */

const ANCHOR = '[[unit:su_0123456789abcdef|原片 02:14]]'

function segmentOf(body: string, index: number) {
  const segment = parseDsl(body, 2).segments[index]
  assert.ok(segment && segment.type === 'prose')
  return segment
}

test('spliceSegment：按 line 与原行数替换，后续段落行号随之变化', () => {
  const body = ['# 标题', '', '第一段', '', '第二段'].join('\n')
  const next = spliceSegment(body, segmentOf(body, 1), '第一段\n{align=center}\n改写')
  assert.equal(next, ['# 标题', '', '第一段', '{align=center}', '改写', '', '第二段'].join('\n'))
  assert.equal(spliceSegment(body, segmentOf(body, 1), ''), ['# 标题', '', '', '', '第二段'].join('\n'))
})

test('spliceSegment：段落位置已变化（行号或原文对不上）→ 抛错', () => {
  const body = '# 标题\n\n第一段'
  assert.throws(() => spliceSegment(body, { line: 3, text: '别的' }, 'x'), /段落位置已变化/)
  assert.throws(() => spliceSegment(body, { line: 99, text: 'x' }, 'y'), /段落位置已变化/)
})

test('segmentEditsOf：措辞 / 样式 / 空白变化放行', () => {
  assert.deepEqual(segmentEditsOf(`趋势看重心，见 ${ANCHOR}。`, `趋势看**重心**，参见 ${ANCHOR}。`), [])
  assert.deepEqual(segmentEditsOf('普通段落 3 天', '普通段落 5 天'), [])
  assert.deepEqual(segmentEditsOf('a', 'a'), [])
})

test('segmentEditsOf：删锚 / 带锚段数字变化 / 新增容器块 / 语法错各有明确原因', () => {
  assert.match(segmentEditsOf(`见 ${ANCHOR}。`, '见 原片。').join(), /移除了锚/)
  assert.match(segmentEditsOf(`回调 3 天，见 ${ANCHOR}。`, `回调 5 天，见 ${ANCHOR}。`).join(), /带锚段落的数字发生了变化/)
  assert.match(segmentEditsOf('正文', '正文\n:::figure figureId=fig_0123456789abcdef caption="x"\n:::').join(), /容器块发生了变化/)
  assert.match(segmentEditsOf('正文', '正文\n:::think title=没闭合\n').join(), /语法有误/)
})
