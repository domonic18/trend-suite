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
  level: 1 | 2,
  parentId: string | null,
  title = id,
): PlanSectionNodeView {
  return { id, level, parentId, title, matchScore: 1, matchStatus: 'ok', sourceUnitIds: [] }
}

/** 一棵三章五节的树：n1/n4/n7 章 + 其余节。 */
const NODES: PlanSectionNodeView[] = [
  node('n1', 1, null, '第一章 什么是趋势'),
  node('n2', 2, 'n1', '趋势的定义'),
  node('n3', 2, 'n1', '级别的概念'),
  node('n4', 1, null, '第二章 趋势的度量'),
  node('n5', 2, 'n4', '均线'),
  node('n6', 2, 'n4', '量能'),
  node('n7', 1, null, '第三章 看盘演练'),
  node('n8', 2, 'n7', '分时图'),
]

test('descendantLessonCounts：章显示底下的节数', () => {
  const counts = descendantLessonCounts(NODES)
  assert.equal(counts.get('n1'), 2)
  assert.equal(counts.get('n4'), 2)
  assert.equal(counts.get('n7'), 1)
  assert.equal(counts.get('n2'), 1)
})

test('dragMoveRequest：同层重排给落点在原同级的序', () => {
  // n2 → n3（向下拖）：落点序 = n3 在章 n1 节序列表里的序（1）。
  assert.deepEqual(dragMoveRequest('n2', 'n3', NODES), {
    nodeId: 'n2',
    newParentId: 'n1',
    position: 1,
  })
  // n3 → n2（向上拖）：位置 = n2 的原序（0）——服务端摘出 n3 后插到 0，n3 落在 n2 前。
  assert.deepEqual(dragMoveRequest('n3', 'n2', NODES), {
    nodeId: 'n3',
    newParentId: 'n1',
    position: 0,
  })
  // 章级重排：n7 → n1，目标父 = null（顶级）。
  assert.deepEqual(dragMoveRequest('n7', 'n1', NODES), {
    nodeId: 'n7',
    newParentId: null,
    position: 0,
  })
})

test('dragMoveRequest：跨章移动换挂靠', () => {
  // n2（第一章的节）拖到 n5（第二章的节）上：挂到 n4 下、位置 = n5 在其同级里的序。
  assert.deepEqual(dragMoveRequest('n2', 'n5', NODES), {
    nodeId: 'n2',
    newParentId: 'n4',
    position: 0,
  })
})

test('dragMoveRequest：非法落点回弹 null（跨层 / 顶级孤儿节 / 自拖 / 不存在）', () => {
  // 节拖到章上（跨层）。
  assert.equal(dragMoveRequest('n2', 'n1', NODES), null)
  // 章拖到节上。
  assert.equal(dragMoveRequest('n1', 'n2', NODES), null)
  // 落点是顶级孤儿节（骨架异常，无父）——节没有合法挂靠。
  const orphan = [...NODES, node('n9', 2, null, '孤儿节')]
  assert.equal(dragMoveRequest('n2', 'n9', orphan), null)
  // 自拖与不存在的节点。
  assert.equal(dragMoveRequest('n2', 'n2', NODES), null)
  assert.equal(dragMoveRequest('nope', 'n3', NODES), null)
  assert.equal(dragMoveRequest('n2', 'nope', NODES), null)
})