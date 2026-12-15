import { test } from 'node:test'
import assert from 'node:assert/strict'
import { designDraftProduct, sectionDesign } from '../src/index'

/**
 * 教学设计两份 schema 同步守卫：designDraftProduct（zod/v4，模型看得见的工具形状）与
 * sectionDesign（zod v3，节行视图与落库形状）字段一致——漂移在这里挡。
 */

const sample = {
  objectives: ['说清趋势的定义', '会按高低点序列判断方向'],
  takeaways: ['先定级别再看方向'],
  flow: ['趋势的定义', '高低点序列', '实例：招商银行周线', '检查清单', '常见误用'],
  figures: [{ intent: '高低点依次抬升的样子', kind: 'keyframe', subject: 'su_abc@30' }],
  interactives: [{ skill: '判断级别混看', controls: '切换日线/周线', insight: '同一段行情在不同级别方向不同' }],
}

test('设计草稿：同一份样本两份 schema 都通过，顶层键一致', () => {
  const v3 = sectionDesign.parse(sample)
  const v4 = designDraftProduct.parse(sample)
  assert.deepEqual(Object.keys(v3).sort(), Object.keys(v4).sort())
  assert.deepEqual(v3.figures[0], v4.figures[0])
  assert.deepEqual(v3.interactives[0], v4.interactives[0])
})

test('设计草稿：目标少于 2 条 / 讲授顺序少于 3 步 / kind 越界 两份 schema 都拒绝', () => {
  assert.equal(sectionDesign.safeParse({ ...sample, objectives: ['只有一条'] }).success, false)
  assert.equal(designDraftProduct.safeParse({ ...sample, objectives: ['只有一条'] }).success, false)
  assert.equal(sectionDesign.safeParse({ ...sample, flow: ['一', '二'] }).success, false)
  assert.equal(designDraftProduct.safeParse({ ...sample, flow: ['一', '二'] }).success, false)
  const badKind = { ...sample, figures: [{ intent: 'x', kind: 'photo', subject: 'y' }] }
  assert.equal(sectionDesign.safeParse(badKind).success, false)
  assert.equal(designDraftProduct.safeParse(badKind).success, false)
})

test('设计草稿：图示 / 课件计划允许为空（宁缺毋滥）', () => {
  const none = { ...sample, figures: [], interactives: [] }
  assert.equal(sectionDesign.safeParse(none).success, true)
  assert.equal(designDraftProduct.safeParse(none).success, true)
})
