import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { PlanSectionNodeView } from '@trend-suite/contracts'
import { descendantLessonCounts, siblingInfoOf } from './outlineGroup'

/**
 * 目录分组与计数（呈现层）：分组算法在 @trend-suite/contracts（方案页与
 * 制作台共用，用例见 contracts/test/outline.test.ts）；此处只测呈现层
 * 自己的两个推导——同级位置（上移/下移）与后代课时计数。
 */

function node(
  id: string,
  level: 1 | 2 | 3,
  parentId: string | null,
  title = id,
): PlanSectionNodeView {
  return { id, level, parentId, title, matchScore: 1, matchStatus: 'ok', sourceUnitIds: [] }
}

const NODES: PlanSectionNodeView[] = [
  node('n1', 1, null, '第一篇 总论'),
  node('n2', 2, 'n1', '第一章 什么是趋势'),
  node('n3', 3, 'n2', '1. 趋势的定义'),
  node('n4', 2, 'n1', '第二章 趋势的度量'),
  node('n5', 3, 'n4', '1. 均线'),
  node('n6', 1, null, '第二篇 实操'),
  node('n7', 2, 'n6', '第三章 看盘演练'),
  node('n8', 3, 'n7', '1. 分时图'),
]

test('siblingInfoOf：给出同级位置与总数，上移下移据此算', () => {
  assert.deepEqual(siblingInfoOf(NODES, 'n3'), { parentId: 'n2', index: 0, count: 1 })
  assert.deepEqual(siblingInfoOf(NODES, 'n5'), { parentId: 'n4', index: 0, count: 1 })
  assert.deepEqual(siblingInfoOf(NODES, 'n2'), { parentId: 'n1', index: 0, count: 2 })
  assert.deepEqual(siblingInfoOf(NODES, 'n4'), { parentId: 'n1', index: 1, count: 2 })
  // 顶级节点（篇）互为同级
  assert.deepEqual(siblingInfoOf(NODES, 'n6'), { parentId: null, index: 1, count: 2 })
  // 节点不存在返回 null
  assert.equal(siblingInfoOf(NODES, 'nope'), null)
})

test('descendantLessonCounts：篇与章显示底下的课时数', () => {
  const counts = descendantLessonCounts(NODES)
  assert.equal(counts.get('n1'), 2)
  assert.equal(counts.get('n2'), 1)
  assert.equal(counts.get('n4'), 1)
  assert.equal(counts.get('n6'), 1)
  assert.equal(counts.get('n3'), 1)
})
