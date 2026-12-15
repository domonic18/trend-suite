import { test } from 'node:test'
import assert from 'node:assert/strict'
import { alignable, alignOf, applyMark, selectionState, toggleAlign } from './marks'

/**
 * 工具条标记的纯函数口径（T17）：整体切换、锚不进样式、未触及的源码原字节回写。
 */

const ANCHOR = '[[unit:su_0123456789abcdef|原片 00:30]]'

test('加粗 / 取消：选区恰为同属性标记时整体切换回原文；新选区落在可见文本上', () => {
  const on = applyMark('趋势看重心。', { from: 0, to: 5 }, { type: 'bold' })
  assert.deepEqual(on, { ok: true, text: '**趋势看重心**。', from: 2, to: 7 })
  const off = applyMark(on.ok ? on.text : '', { from: on.ok ? on.from : 0, to: on.ok ? on.to : 0 }, { type: 'bold' })
  assert.deepEqual(off, { ok: true, text: '趋势看重心。', from: 0, to: 5 })
})

test('颜色 + 下划线叠加：属性顺序固定 c s u；单独取消一项保留另一项', () => {
  const blue = applyMark('重点', { from: 0, to: 2 }, { type: 'color', color: 'blue' })
  assert.equal(blue.ok && blue.text, '[重点]{c=blue}')
  const both = applyMark('[重点]{c=blue}', { from: 1, to: 3 }, { type: 'underline' })
  assert.equal(both.ok && both.text, '[重点]{c=blue u}')
  const noUnderline = applyMark('[重点]{c=blue u}', { from: 1, to: 3 }, { type: 'underline' })
  assert.equal(noUnderline.ok && noUnderline.text, '[重点]{c=blue}')
  const size = applyMark('[重点]{c=blue}', { from: 1, to: 3 }, { type: 'size', size: 'lg' })
  assert.equal(size.ok && size.text, '[重点]{c=blue s=lg}')
})

test('粗与斜互斥（渲染器不支持叠加）：斜体上加粗 → 粗体', () => {
  const result = applyMark('*强调*文字', { from: 1, to: 3 }, { type: 'bold' })
  assert.equal(result.ok && result.text, '**强调**文字')
})

test('标记内再加粗：源码写成 [**x**]{…}，渲染器同源可解析', () => {
  const result = applyMark('[a]{c=blue}', { from: 1, to: 2 }, { type: 'bold' })
  assert.equal(result.ok && result.text, '[**a**]{c=blue}')
  assert.deepEqual(result.ok ? { from: result.from, to: result.to } : null, { from: 3, to: 4 })
})

test('清除：全部样式与粗斜一起去掉', () => {
  const result = applyMark('[**x**]{c=blue u}', { from: 1, to: 7 }, { type: 'clear' })
  assert.equal(result.ok && result.text, 'x')
})

test('混合选区：按选区首个运行段定方向；同属性相邻运行段合并', () => {
  const text = '[a]{c=blue}b'
  const all = { from: 1, to: text.length }
  const off = applyMark(text, all, { type: 'color', color: 'blue' })
  assert.equal(off.ok && off.text, 'ab')
  const swap = applyMark(text, all, { type: 'color', color: 'orange' })
  assert.equal(swap.ok && swap.text, '[ab]{c=orange}')
})

test('选区含整段锚：锚不加样式，前后文本各自加粗', () => {
  const result = applyMark(`见 ${ANCHOR}。`, { from: 0, to: 2 + ANCHOR.length + 1 }, { type: 'bold' })
  assert.equal(result.ok && result.text, `**见 **${ANCHOR}**。**`)
})

test('选区与锚部分重叠：吸附到锚边界，绝不切开 [[…]]', () => {
  const text = `见 ${ANCHOR}。`
  const leftOverlap = applyMark(text, { from: 5, to: text.length }, { type: 'bold' })
  assert.equal(leftOverlap.ok && leftOverlap.text, `见 ${ANCHOR}**。**`)
  const rightOverlap = applyMark(text, { from: 0, to: 10 }, { type: 'bold' })
  assert.equal(rightOverlap.ok && rightOverlap.text, `**见 **${ANCHOR}。`)
  const inside = applyMark(text, { from: 4, to: 8 }, { type: 'bold' })
  assert.deepEqual(inside, { ok: false, reason: '证据锚不能加样式' })
})

test('跨行选区与空选区拒绝', () => {
  assert.deepEqual(applyMark('a\nb', { from: 0, to: 3 }, { type: 'bold' }), { ok: false, reason: '跨行选区不能加样式，请在一行内选择' })
  assert.deepEqual(applyMark('ab', { from: 1, to: 1 }, { type: 'bold' }), { ok: false, reason: '请先选中要加样式的文字' })
})

test('未触及的运行段原字节回写（手写源码不被改写）', () => {
  const text = '`code` 与 *斜* 与 **粗**'
  const at = text.indexOf('粗')
  const result = applyMark(text, { from: at, to: at + 1 }, { type: 'color', color: 'green' })
  assert.equal(result.ok && result.text, '`code` 与 *斜* 与 [**粗**]{c=green}')
})

test('selectionState：选区全为同一值才亮；部分选中不亮', () => {
  assert.deepEqual(selectionState('[重点]{c=blue}', { from: 1, to: 3 }), {
    bold: false,
    italic: false,
    underline: false,
    color: 'blue',
    size: null,
  })
  assert.deepEqual(selectionState('**a**b', { from: 0, to: 6 }), {
    bold: false,
    italic: false,
    underline: false,
    color: null,
    size: null,
  })
  assert.equal(selectionState('ab', { from: 0, to: 2 }).bold, false)
})

test('段落对齐：属性行置顶，同值再点取消，切换替换', () => {
  assert.equal(toggleAlign('段落', 'center'), '{align=center}\n段落')
  assert.equal(toggleAlign('{align=center}\n段落', 'center'), '段落')
  assert.equal(toggleAlign('{align=center}\n段落', 'left'), '{align=left}\n段落')
  assert.equal(alignOf('{align=right}\n多行\n段落'), 'right')
  assert.equal(alignable('{align=right}\n多行\n段落'), true)
  assert.equal(alignable('# 标题'), true)
  assert.equal(alignable('- 列表'), false)
  assert.equal(alignable('> 引用'), false)
  assert.equal(alignable('1. 有序'), false)
  assert.equal(alignable('a | b\n---|---'), false)
  assert.equal(alignable('{align=center}\n- 列表'), false)
})
