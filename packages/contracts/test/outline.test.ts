import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildOutlineFromSections,
  buildOutlineTree,
  countOutlineLevels,
  matchOutlineLevel,
  normalizeOutlineNodes,
  normalizeOutlineText,
  parseOutlineText,
  renderOutlineText,
  stripOutlineNumbering,
  type PlanSectionNodeView,
} from '../src/index'

/** 目录先验格式规则：前后端共用（教师端本地提示与一键规整、服务端把关同源）。 */

test('matchOutlineLevel：识别两级编号（章 / 节），不认篇', () => {
  assert.equal(matchOutlineLevel('第一章 什么是趋势'), 1)
  assert.equal(matchOutlineLevel('一、趋势'), 1)
  assert.equal(matchOutlineLevel('1. 趋势的定义'), 2)
  assert.equal(matchOutlineLevel('1.1 趋势的定义'), 2)
  assert.equal(matchOutlineLevel('第一篇 总论'), null)
  assert.equal(matchOutlineLevel('这不是目录'), null)
})

test('parseOutlineText：解析成章/节两级目录树并给出行号', () => {
  const { nodes, issues } = parseOutlineText(
    ['第一章 什么是趋势', '1. 趋势的定义', '2. 级别的概念', '第二章 看盘实战', '1. 分时观察'].join('\n'),
  )

  assert.equal(issues.length, 0)
  assert.equal(nodes.length, 5)
  assert.equal(nodes[0]?.level, 1)
  assert.equal(nodes[0]?.parentId, null)
  assert.equal(nodes[1]?.level, 2)
  assert.equal(nodes[1]?.parentId, nodes[0]?.id)
  assert.equal(nodes[3]?.level, 1)
  assert.equal(nodes[3]?.parentId, null)
  assert.equal(nodes[4]?.parentId, nodes[3]?.id)
})

test('parseOutlineText：认不出的行给原文行号与两级编号提示', () => {
  const { nodes, issues } = parseOutlineText('第一章 总论\n这不是目录\n')

  assert.equal(nodes.length, 1)
  assert.equal(issues.length, 1)
  assert.equal(issues[0]?.line, 2)
  assert.equal(issues[0]?.index, 2)
  assert.match(issues[0]!.message, /第X章 \/ 1\./)
})

test('normalizeOutlineText：常见写法与历史篇/部分写法改写成两级编号', () => {
  const normalized = normalizeOutlineText(
    ['第一部分 总论', '一. 什么是趋势', '1 趋势的定义', '（2）级别的概念', '第一篇 补充', '第三讲 复盘'].join('\n'),
  )

  assert.equal(
    normalized,
    ['第一章 总论', '一、什么是趋势', '1. 趋势的定义', '2. 级别的概念', '第一章 补充', '第三章 复盘'].join('\n'),
  )
  assert.equal(parseOutlineText(normalized).issues.length, 0)
})

test('normalizeOutlineText：已合规的行原样保留', () => {
  const text = ['第一章 什么是趋势', '1. 趋势的定义', '2. 级别的概念'].join('\n')
  assert.equal(normalizeOutlineText(text), text)
})

test('normalizeOutlineText：无编号的行首行作章、后续顺推作节', () => {
  const normalized = normalizeOutlineText(['什么是趋势', '趋势的定义', '级别的概念'].join('\n'))

  assert.equal(normalized, ['第一章 什么是趋势', '1. 趋势的定义', '2. 级别的概念'].join('\n'))
  assert.equal(parseOutlineText(normalized).issues.length, 0)
})

test('normalizeOutlineText：补号时沿用原文已有的章号，节号在章内重排', () => {
  const normalized = normalizeOutlineText(
    ['第三章 什么是趋势', '趋势的定义', '第四章 看盘实战', '分时观察'].join('\n'),
  )

  assert.equal(
    normalized,
    ['第三章 什么是趋势', '1. 趋势的定义', '第四章 看盘实战', '1. 分时观察'].join('\n'),
  )
  assert.equal(parseOutlineText(normalized).issues.length, 0)
})

test('stripOutlineNumbering：剥掉标题自带的编号前缀（含历史篇前缀）', () => {
  assert.equal(stripOutlineNumbering('第一篇 总论'), '总论')
  assert.equal(stripOutlineNumbering('第一章 什么是趋势'), '什么是趋势')
  assert.equal(stripOutlineNumbering('一、趋势'), '趋势')
  assert.equal(stripOutlineNumbering('1. 趋势的定义'), '趋势的定义')
  assert.equal(stripOutlineNumbering('（2）级别的概念'), '级别的概念')
  assert.equal(stripOutlineNumbering('趋势的定义'), '趋势的定义')
})

test('renderOutlineText：章/节两级编号，章号全课连续、节号章内重排', () => {
  const text = renderOutlineText([
    { level: 1, title: '什么是趋势' },
    { level: 2, title: '趋势的定义' },
    { level: 2, title: '级别的概念' },
    { level: 1, title: '趋势的度量' },
    { level: 2, title: '均线' },
  ])

  assert.equal(
    text,
    ['第一章 什么是趋势', '1. 趋势的定义', '2. 级别的概念', '第二章 趋势的度量', '1. 均线'].join('\n'),
  )
  assert.equal(parseOutlineText(text).issues.length, 0)
})

test('buildOutlineFromSections：文本与目录树同源', () => {
  const { text, nodes } = buildOutlineFromSections([
    { level: 1, title: '第一章 什么是趋势' },
    { level: 2, title: '1. 趋势的定义' },
  ])

  assert.equal(text, ['第一章 什么是趋势', '1. 趋势的定义'].join('\n'))
  assert.equal(nodes.length, 2)
  assert.equal(nodes[0]?.level, 1)
  assert.equal(nodes[1]?.level, 2)
  assert.equal(nodes[1]?.parentId, nodes[0]?.id)
})

function treeNode(
  id: string,
  level: number,
  parentId: string | null,
  title = id,
  extra: Partial<PlanSectionNodeView> = {},
): PlanSectionNodeView {
  return { id, level, parentId, title, matchScore: 1, matchStatus: 'ok', sourceUnitIds: [], ...extra }
}

test('normalizeOutlineNodes：存量三级读时归一为两级，保留原 id 与扩展字段，且幂等', () => {
  const legacy = [
    treeNode('n1', 1, null, '第一篇 总论', { matchScore: 0.9 }),
    treeNode('n2', 2, 'n1', '第一章 什么是趋势', { matchScore: 0.8 }),
    treeNode('n3', 3, 'n2', '1. 趋势的定义', { matchScore: 1, sourceUnitIds: ['u1'] }),
    treeNode('n4', 1, null, '第二篇 实操'),
    treeNode('n5', 2, 'n4', '第二章 看盘演练'),
    treeNode('n6', 3, 'n5', '1. 分时图', { matchScore: null, matchStatus: 'low_match' }),
  ]

  const normalized = normalizeOutlineNodes(legacy)
  assert.deepEqual(
    normalized.map((n) => ({ id: n.id, level: n.level, parentId: n.parentId })),
    [
      { id: 'n2', level: 1, parentId: null },
      { id: 'n3', level: 2, parentId: 'n2' },
      { id: 'n5', level: 1, parentId: null },
      { id: 'n6', level: 2, parentId: 'n5' },
    ],
  )
  assert.deepEqual(normalized[1]?.sourceUnitIds, ['u1'])
  assert.equal(normalized[3]?.matchStatus, 'low_match')
  // 幂等
  assert.deepEqual(normalizeOutlineNodes(normalized), normalized)
})

test('countOutlineLevels：新两级与存量三级均产出一致的章/节计数', () => {
  assert.deepEqual(
    countOutlineLevels([{ level: 1 }, { level: 2 }, { level: 2 }, { level: 1 }, { level: 2 }]),
    { chapters: 2, sections: 3 },
  )
  assert.deepEqual(
    countOutlineLevels([
      { level: 1 },
      { level: 2 },
      { level: 3 },
      { level: 3 },
      { level: 2 },
      { level: 3 },
    ]),
    { chapters: 2, sections: 3 },
  )
})

test('buildOutlineTree：扁平节点按章归拢节，同时兼容存量三级数据', () => {
  const nodes: PlanSectionNodeView[] = [
    treeNode('n1', 1, null, '第一章 什么是趋势'),
    treeNode('n2', 2, 'n1', '1. 趋势的定义'),
    treeNode('n3', 1, null, '第二章 趋势的度量'),
    treeNode('n4', 2, 'n3', '1. 均线'),
  ]
  const tree = buildOutlineTree(nodes)

  assert.equal(tree.chapters.length, 2)
  assert.equal(tree.loose.length, 0)
  assert.equal(tree.chapters[0]?.chapter.id, 'n1')
  assert.equal(tree.chapters[0]?.lessons[0]?.id, 'n2')
  assert.equal(tree.chapters[1]?.chapter.id, 'n3')
  assert.equal(tree.chapters[1]?.lessons[0]?.id, 'n4')

  const fromLegacy = buildOutlineTree([
    treeNode('p1', 1, null, '第一篇 总论'),
    treeNode('c1', 2, 'p1', '第一章 什么是趋势'),
    treeNode('s1', 3, 'c1', '1. 趋势的定义'),
  ])
  assert.equal(fromLegacy.chapters.length, 1)
  assert.equal(fromLegacy.chapters[0]?.chapter.id, 'c1')
  assert.equal(fromLegacy.chapters[0]?.chapter.level, 1)
  assert.equal(fromLegacy.chapters[0]?.lessons[0]?.id, 's1')
  assert.equal(fromLegacy.chapters[0]?.lessons[0]?.level, 2)
})

test('buildOutlineTree：没有归属章的节落到 loose', () => {
  const tree = buildOutlineTree([
    treeNode('n1', 1, null, '第一章 趋势'),
    treeNode('n2', 2, 'n1', '1. 趋势的定义'),
    treeNode('n3', 2, null, '1. 无章之节'),
  ])

  assert.equal(tree.chapters.length, 1)
  assert.equal(tree.chapters[0]?.lessons[0]?.id, 'n2')
  assert.deepEqual(
    tree.loose.map((item) => item.id),
    ['n3'],
  )
})
