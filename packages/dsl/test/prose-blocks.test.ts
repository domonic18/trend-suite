import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseInline, parseProse } from '../src/prose-blocks'

/**
 * 散文段 Markdown 子集（arch/06 §2.1 / §10）：解析是纯函数，渲染器只做映射——
 * 表格/引用/有序/任务列表/行内代码与斜体必须在这里钉住，浏览器走查才不会靠肉眼。
 */

test('标题与段落：段落合并连续行，空行分段', () => {
  assert.deepEqual(parseProse('# 大标题\n### 小标题\n\n第一行\n第二行'), [
    { type: 'heading', level: 1, text: '大标题' },
    { type: 'heading', level: 3, text: '小标题' },
    { type: 'paragraph', text: '第一行\n第二行' },
  ])
})

test('列表：无序/有序/任务列表分别成块，勾选态被解析', () => {
  assert.deepEqual(parseProse('- 甲\n- 乙\n\n1. 第一步\n2) 第二步\n\n- [ ] 待办\n- [x] 已办'), [
    { type: 'list', ordered: false, items: [{ text: '甲', checked: null }, { text: '乙', checked: null }] },
    { type: 'list', ordered: true, items: [{ text: '第一步', checked: null }, { text: '第二步', checked: null }] },
    {
      type: 'list',
      ordered: false,
      items: [{ text: '待办', checked: false }, { text: '已办', checked: true }],
    },
  ])
})

test('引用：连续 > 行合成一段', () => {
  assert.deepEqual(parseProse('> 讲师原话第一句\n> 第二句\n\n正文'), [
    { type: 'quote', text: '讲师原话第一句\n第二句' },
    { type: 'paragraph', text: '正文' },
  ])
})

test('表格：表头 + 对齐行 + 单元格对齐，缺格补空、转义竖线不切分', () => {
  assert.deepEqual(parseProse('| 位置 | 信号 | 力度 |\n| :-- | :-: | --: |\n| 突破 | 放量 | 强 |\n| 回踩 | 缩量 |'), [
    {
      type: 'table',
      header: ['位置', '信号', '力度'],
      align: ['left', 'center', 'right'],
      rows: [
        ['突破', '放量', '强'],
        ['回踩', '缩量', ''],
      ],
    },
  ])
  assert.deepEqual(parseProse('| 写法 | 含义 |\n| --- | --- |\n| A \\| B | 或 |'), [
    { type: 'table', header: ['写法', '含义'], align: [null, null], rows: [['A | B', '或']] },
  ])
})

test('表格与段落边界：没有对齐行的竖线行仍是段落（不误判成表）', () => {
  assert.deepEqual(parseProse('量能 | 价格\n这是一句带竖线的话'), [
    { type: 'paragraph', text: '量能 | 价格\n这是一句带竖线的话' },
  ])
})

test('行内：粗体/斜体/代码与内联锚共存，互不吞字', () => {
  assert.deepEqual(parseInline('**加粗** 与 *斜体* 与 `code()` 与 [[unit:su_0123456789abcdef|原片 02:14]]'), [
    { type: 'bold', text: '加粗' },
    { type: 'text', text: ' 与 ' },
    { type: 'italic', text: '斜体' },
    { type: 'text', text: ' 与 ' },
    { type: 'code', text: 'code()' },
    { type: 'text', text: ' 与 ' },
    { type: 'anchor', kind: 'unit', ref: 'su_0123456789abcdef', label: '原片 02:14' },
  ])
  assert.deepEqual(parseInline('[[stock:600519|贵州茅台]] 涨停'), [
    { type: 'anchor', kind: 'stock', ref: '600519', label: '贵州茅台' },
    { type: 'text', text: ' 涨停' },
  ])
})

test('行内：星号不成对时按普通文本（不吞字）', () => {
  assert.deepEqual(parseInline('2*3 = 6，不成对'), [{ type: 'text', text: '2*3 = 6，不成对' }])
  assert.deepEqual(parseInline('**未闭合的粗体'), [{ type: 'text', text: '**未闭合的粗体' }])
})

test('兼容既有正文：标题/无序列表/粗体的解析结果与旧渲染口径一致', () => {
  assert.deepEqual(parseProse('## 操作要点\n- **先看位置**再谈力度'), [
    { type: 'heading', level: 2, text: '操作要点' },
    { type: 'list', ordered: false, items: [{ text: '**先看位置**再谈力度', checked: null }] },
  ])
})

test('行内样式（arch/06 §2.0）：span 先切、内容递归解析，锚可整体在 span 里', () => {
  assert.deepEqual(parseInline('前 [重点 **粗**]{c=blue s=lg u} 后'), [
    { type: 'text', text: '前 ' },
    {
      type: 'span',
      attrs: { c: 'blue', s: 'lg', u: true },
      children: [
        { type: 'text', text: '重点 ' },
        { type: 'bold', text: '粗' },
      ],
    },
    { type: 'text', text: ' 后' },
  ])
  assert.deepEqual(parseInline('[见 [[unit:su_0123456789abcdef|原片 02:14]]]{u}'), [
    {
      type: 'span',
      attrs: { u: true },
      children: [
        { type: 'text', text: '见 ' },
        { type: 'anchor', kind: 'unit', ref: 'su_0123456789abcdef', label: '原片 02:14' },
      ],
    },
  ])
})

test('行内样式：白名单外的键值整段按字面，不吞字也不误切', () => {
  assert.deepEqual(parseInline('[a]{c=pink} [b]{x=1} [c]{c=blue s=bad}'), [
    { type: 'text', text: '[a]{c=pink} [b]{x=1} [c]{c=blue s=bad}' },
  ])
  assert.deepEqual(parseInline('[[stock:600519|贵州茅台]]{c=orange}'), [
    { type: 'anchor', kind: 'stock', ref: '600519', label: '贵州茅台' },
    { type: 'text', text: '{c=orange}' },
  ])
})

test('段落属性行 {align=…}：只对紧贴的段落 / 标题生效，列表 / 表格 / 引用前的被吞掉', () => {
  assert.deepEqual(parseProse('{align=center}\n# 标题\n\n{align=right}\n正文一行\n正文两行'), [
    { type: 'heading', level: 1, text: '标题', align: 'center' },
    { type: 'paragraph', text: '正文一行\n正文两行', align: 'right' },
  ])
  assert.deepEqual(parseProse('{align=center}\n\n隔了空行的段落'), [{ type: 'paragraph', text: '隔了空行的段落' }])
  assert.deepEqual(parseProse('{align=center}\n- 甲\n- 乙'), [
    { type: 'list', ordered: false, items: [{ text: '甲', checked: null }, { text: '乙', checked: null }] },
  ])
  // 段落中间的属性行是普通文字（不是「上一行」）
  assert.deepEqual(parseProse('第一行\n{align=center}\n第二行'), [
    { type: 'paragraph', text: '第一行\n{align=center}\n第二行' },
  ])
})
