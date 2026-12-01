import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildOutlineFromSections,
  buildOutlineTree,
  matchOutlineLevel,
  normalizeOutlineText,
  parseOutlineText,
  renderOutlineText,
  stripOutlineNumbering,
  type PlanSectionNodeView,
} from '../src/index'

/** 目录先验格式规则：前后端共用（教师端本地提示与一键规整、服务端把关同源）。 */

test('matchOutlineLevel：识别三级编号', () => {
  assert.equal(matchOutlineLevel('第一篇 总论'), 1)
  assert.equal(matchOutlineLevel('第一章 什么是趋势'), 2)
  assert.equal(matchOutlineLevel('一、趋势'), 2)
  assert.equal(matchOutlineLevel('1. 趋势的定义'), 3)
  assert.equal(matchOutlineLevel('1.1 趋势的定义'), 3)
  assert.equal(matchOutlineLevel('这不是目录'), null)
})

test('parseOutlineText：解析成目录树并给出行号', () => {
  const { nodes, issues } = parseOutlineText(
    ['第一篇 总论', '第一章 什么是趋势', '1. 趋势的定义', '2. 级别的概念'].join('\n'),
  )

  assert.equal(issues.length, 0)
  assert.equal(nodes.length, 4)
  assert.equal(nodes[0]?.level, 1)
  assert.equal(nodes[1]?.parentId, nodes[0]?.id)
  assert.equal(nodes[2]?.level, 3)
})

test('parseOutlineText：认不出的行给原文行号与非空序号', () => {
  const { nodes, issues } = parseOutlineText('第一篇 总论\n这不是目录\n')

  assert.equal(nodes.length, 1)
  assert.equal(issues.length, 1)
  assert.equal(issues[0]?.line, 2)
  assert.equal(issues[0]?.index, 2)
})

test('normalizeOutlineText：常见写法改写成认得的编号', () => {
  const normalized = normalizeOutlineText(
    ['第一部分 总论', '一. 什么是趋势', '1 趋势的定义', '（2）级别的概念'].join('\n'),
  )

  assert.equal(normalized, ['第一篇 总论', '一、什么是趋势', '1. 趋势的定义', '2. 级别的概念'].join('\n'))
  assert.equal(parseOutlineText(normalized).issues.length, 0)
})

test('normalizeOutlineText：已合规的行原样保留', () => {
  const text = ['第一篇 总论', '第一章 什么是趋势', '1. 趋势的定义'].join('\n')
  assert.equal(normalizeOutlineText(text), text)
})

test('normalizeOutlineText：无编号的行按上文顺推补编号', () => {
  const normalized = normalizeOutlineText(['第一篇 总论', '什么是趋势', '趋势的定义'].join('\n'))

  assert.equal(normalized, ['第一篇 总论', '第一章 什么是趋势', '1. 趋势的定义'].join('\n'))
  assert.equal(parseOutlineText(normalized).issues.length, 0)
})

test('normalizeOutlineText：补号时章号全书连续、课时号按章内重排', () => {
  const normalized = normalizeOutlineText(
    ['第一篇 总论', '什么是趋势', '第二篇 实操', '什么是看盘'].join('\n'),
  )

  assert.equal(
    normalized,
    ['第一篇 总论', '第一章 什么是趋势', '第二篇 实操', '第二章 什么是看盘'].join('\n'),
  )
  assert.equal(parseOutlineText(normalized).issues.length, 0)
})

test('normalizeOutlineText：沿用教师原文已有的号，不换成另一套', () => {
  const normalized = normalizeOutlineText(
    ['第一篇 总论', '第三章 什么是趋势', '趋势的定义'].join('\n'),
  )

  assert.equal(normalized, ['第一篇 总论', '第三章 什么是趋势', '1. 趋势的定义'].join('\n'))
})

test('stripOutlineNumbering：剥掉标题自带的编号前缀', () => {
  assert.equal(stripOutlineNumbering('第一章 什么是趋势'), '什么是趋势')
  assert.equal(stripOutlineNumbering('一、趋势'), '趋势')
  assert.equal(stripOutlineNumbering('1. 趋势的定义'), '趋势的定义')
  assert.equal(stripOutlineNumbering('（2）级别的概念'), '级别的概念')
  assert.equal(stripOutlineNumbering('趋势的定义'), '趋势的定义')
})

test('renderOutlineText：篇/章/课时按层级重新编号，章号全书连续', () => {
  const text = renderOutlineText([
    { level: 1, title: '总论' },
    { level: 2, title: '什么是趋势' },
    { level: 3, title: '趋势的定义' },
    { level: 3, title: '级别的概念' },
    { level: 2, title: '趋势的度量' },
    { level: 1, title: '实操' },
    { level: 2, title: '看盘演练' },
  ])

  assert.equal(
    text,
    [
      '第一篇 总论',
      '第一章 什么是趋势',
      '1. 趋势的定义',
      '2. 级别的概念',
      '第二章 趋势的度量',
      '第二篇 实操',
      '第三章 看盘演练',
    ].join('\n'),
  )
  assert.equal(parseOutlineText(text).issues.length, 0)
})

test('buildOutlineFromSections：文本与目录树同源', () => {
  const { text, nodes } = buildOutlineFromSections([
    { level: 1, title: '第一章 总论' },
    { level: 2, title: '什么是趋势' },
    { level: 3, title: '1. 趋势的定义' },
  ])

  assert.equal(text, ['第一篇 总论', '第一章 什么是趋势', '1. 趋势的定义'].join('\n'))
  assert.equal(nodes.length, 3)
  assert.equal(nodes[0]?.level, 1)
  assert.equal(nodes[1]?.parentId, nodes[0]?.id)
  assert.equal(nodes[2]?.parentId, nodes[1]?.id)
})

function treeNode(
  id: string,
  level: 1 | 2 | 3,
  parentId: string | null,
  title = id,
): PlanSectionNodeView {
  return { id, level, parentId, title, matchScore: 1, matchStatus: 'ok', sourceUnitIds: [] }
}

test('buildOutlineTree：扁平节点（含 zod 视图的宽 level）按篇归拢章与课时', () => {
  const nodes: PlanSectionNodeView[] = [
    treeNode('n1', 1, null, '第一篇 总论'),
    treeNode('n2', 2, 'n1', '第一章 什么是趋势'),
    treeNode('n3', 3, 'n2', '1. 趋势的定义'),
    treeNode('n4', 2, 'n1', '第二章 趋势的度量'),
    treeNode('n5', 3, 'n4', '1. 均线'),
    treeNode('n6', 1, null, '第二篇 实操'),
    treeNode('n7', 2, 'n6', '第三章 看盘演练'),
    treeNode('n8', 3, 'n7', '1. 分时图'),
  ]
  const groups = buildOutlineTree(nodes)

  assert.equal(groups.length, 2)
  assert.equal(groups[0]?.part?.id, 'n1')
  assert.equal(groups[0]?.chapters.length, 2)
  assert.equal(groups[0]?.chapters[0]?.lessons[0]?.id, 'n3')
  assert.equal(groups[1]?.part?.id, 'n6')
  assert.equal(groups[1]?.chapters[0]?.lessons[0]?.id, 'n8')
})

test('buildOutlineTree：没有篇的章与没有章的课时都有归属', () => {
  const groups = buildOutlineTree([
    treeNode('n1', 2, null, '第一章 孤儿章'),
    treeNode('n2', 3, 'n1', '1. 孤儿课时'),
    treeNode('n3', 3, null, '1. 无章课时'),
  ])

  assert.equal(groups.length, 1)
  assert.equal(groups[0]?.part, null)
  assert.equal(groups[0]?.chapters.length, 1)
  assert.equal(groups[0]?.chapters[0]?.lessons[0]?.id, 'n2')
  assert.deepEqual(
    groups[0]?.loose.map((item) => item.id),
    ['n3'],
  )
})
