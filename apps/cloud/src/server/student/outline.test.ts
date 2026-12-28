import assert from 'node:assert/strict'
import { test } from 'node:test'
import { outlineChapters, sectionOrderOf } from './outline'

function node(id: string, title: string, level: 1 | 2, parentId: string | null) {
  return { id, title, level, parentId, matchScore: 1, matchStatus: 'ok', sourceUnitIds: [] }
}

const twoChapters = {
  nodes: [
    node('ch1', '第一章 · 看结构', 1, null),
    node('n1', '趋势的定义', 2, 'ch1'),
    node('n2', '方向与能量', 2, 'ch1'),
    node('n3', '阻尼运动', 2, 'ch1'),
    node('ch2', '第二章 · 看节奏', 1, null),
    node('n4', '仓位管理', 2, 'ch2'),
  ],
}

test('outlineChapters：多章骨架按文档顺序编章内序号（章与节都 1 起）', () => {
  assert.deepEqual(outlineChapters(twoChapters), [
    {
      id: 'ch1',
      title: '第一章 · 看结构',
      order: 1,
      sections: [
        { id: 'n1', title: '趋势的定义', order: 1 },
        { id: 'n2', title: '方向与能量', order: 2 },
        { id: 'n3', title: '阻尼运动', order: 3 },
      ],
    },
    {
      id: 'ch2',
      title: '第二章 · 看节奏',
      order: 2,
      sections: [{ id: 'n4', title: '仓位管理', order: 1 }],
    },
  ])
})

test('outlineChapters：只认 level=2 且 parentId 指向本章的节；整卷无分节时章下为空', () => {
  const chapters = outlineChapters({
    nodes: [
      node('ch1', '第一章', 1, null),
      node('orphan', '父节点不是章', 2, 'nope'),
      node('loose', '二级节却无父', 2, null),
      node('ch2', '整卷', 1, null),
    ],
  })
  assert.deepEqual(
    chapters?.map((chapter) => [chapter.id, chapter.sections.length]),
    [
      ['ch1', 0],
      ['ch2', 0],
    ],
  )
})

test('outlineChapters：骨架缺失或不符契约 → null', () => {
  assert.equal(outlineChapters(null), null)
  assert.equal(outlineChapters(undefined), null)
  assert.equal(outlineChapters({}), null)
  assert.equal(outlineChapters({ nodes: [{ id: 'x', title: '缺 level' }] }), null)
  assert.equal(outlineChapters('garbage'), null)
})

test('sectionOrderOf：章内序号与课程全局 sort_order 无关（生产口径 sort_order 0 起）', () => {
  const chapters = outlineChapters(twoChapters)
  // 批准播种按骨架叶子顺序写 sort_order：n1=0、n2=1、n3=2、n4=3（课程全局）。
  assert.equal(sectionOrderOf(chapters, 'n1', 0), 1)
  assert.equal(sectionOrderOf(chapters, 'n2', 1), 2)
  assert.equal(sectionOrderOf(chapters, 'n3', 2), 3)
  assert.equal(sectionOrderOf(chapters, 'n4', 3), 1, '第二章首节全局 sort_order 是 3，章内序号仍是 1')
})

test('sectionOrderOf：骨架缺失或节不在骨架里 → 回退 sort_order + 1（恒 ≥ 1）', () => {
  assert.equal(sectionOrderOf(null, 'n1', 0), 1)
  assert.equal(sectionOrderOf([], 'n1', 0), 1)
  assert.equal(sectionOrderOf(outlineChapters(twoChapters), 'not-in-skeleton', 6), 7)
})
