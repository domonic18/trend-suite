import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { PlanSectionNodeView } from '@trend-suite/contracts'
import { descendantLessonCounts, dragMoveRequest } from './outlineGroup'

/**
 * 大纲树的呈现层推导：分组算法在 @trend-suite/contracts（方案页与制作台共用，
 * 用例见 contracts/test/outline.test.ts）；此处测后代课时计数与**拖拽落点映射**
 * ——拖拽是 move_node 微调的前端形态，落点参数必须与服务端插入位一致。
 */

function node(
  id: string,
  level: 1 | 2 | 3,
  parentId: string | null,
  title = id,
): PlanSectionNodeView {
  return { id, level, parentId, title, matchScore: 1, matchStatus: 'ok', sourceUnitIds: [] }
}

/** 一棵两篇四课的树：n2/n3 章 + n4~n7 课。 */
const NODES: PlanSectionNodeView[] = [
  node('n1', 1, null, '第一篇 总论'),
  node('n2', 2, 'n1', '第一章 什么是趋势'),
  node('n4', 3, 'n2', '趋势的定义'),
  node('n5', 3, 'n2', '级别的概念'),
  node('n3', 2, 'n1', '第二章 趋势的度量'),
  node('n6', 3, 'n3', '均线'),
  node('n7', 3, 'n3', '量能'),
  node('n8', 1, null, '第二篇 实操'),
  node('n9', 2, 'n8', '第三章 看盘演练'),
  node('n10', 3, 'n9', '分时图'),
]

test('descendantLessonCounts：篇与章显示底下的课时数', () => {
  const counts = descendantLessonCounts(NODES)
  assert.equal(counts.get('n1'), 4)
  assert.equal(counts.get('n2'), 2)
  assert.equal(counts.get('n3'), 2)
  assert.equal(counts.get('n8'), 1)
  assert.equal(counts.get('n4'), 1)
})

test('dragMoveRequest：同层重排给落点在原同级的序', () => {
  // n4 → n5（向下拖）：落点序 = n5 在章 n2 课序列表里的序（1）。
  assert.deepEqual(dragMoveRequest('n4', 'n5', NODES), {
    nodeId: 'n4',
    newParentId: 'n2',
    position: 1,
  })
  // n5 → n4（向上拖）：位置 = n4 的原序（0）——服务端摘出 n5 后插到 0，n5 落在 n4 前。
  assert.deepEqual(dragMoveRequest('n5', 'n4', NODES), {
    nodeId: 'n5',
    newParentId: 'n2',
    position: 0,
  })
  // 篇级重排：n8 → n1，目标父 = null（顶级）。
  assert.deepEqual(dragMoveRequest('n8', 'n1', NODES), {
    nodeId: 'n8',
    newParentId: null,
    position: 0,
  })
})

test('dragMoveRequest：跨父移动换挂靠（课换章、章换篇）', () => {
  // n4（第一章的课）拖到 n6（第三章的课）上：挂到 n3 下、位置 = n6 在其同级里的序。
  assert.deepEqual(dragMoveRequest('n4', 'n6', NODES), {
    nodeId: 'n4',
    newParentId: 'n3',
    position: 0,
  })
  // 章换篇：n2 拖到 n9 上（n9 的父是 n8）。
  assert.deepEqual(dragMoveRequest('n2', 'n9', NODES), {
    nodeId: 'n2',
    newParentId: 'n8',
    position: 0,
  })
})

test('dragMoveRequest：非法落点回弹 null（跨层 / 顶级孤儿章 / 自拖 / 不存在）', () => {
  // 课拖到章上（跨层）。
  assert.equal(dragMoveRequest('n4', 'n2', NODES), null)
  // 章拖到课上。
  assert.equal(dragMoveRequest('n2', 'n4', NODES), null)
  // 篇拖到章上。
  assert.equal(dragMoveRequest('n1', 'n2', NODES), null)
  // 落点是顶级孤儿章（骨架异常，无父）——章/课没有合法挂靠。
  const orphan = [...NODES, node('n10', 2, null, '第四章 孤儿章')]
  assert.equal(dragMoveRequest('n2', 'n10', orphan), null)
  // 自拖与不存在的节点。
  assert.equal(dragMoveRequest('n4', 'n4', NODES), null)
  assert.equal(dragMoveRequest('nope', 'n5', NODES), null)
  assert.equal(dragMoveRequest('n4', 'nope', NODES), null)
})