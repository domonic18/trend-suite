import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DIAGRAM_TEMPLATE_NAMES,
  SVG_MAX_BYTES,
  diagramParamsByTemplate,
  figureDraftProduct,
} from '../src/index'

/**
 * 图示草稿与模板参数形状（arch/05 §8）：
 * - **模型看得见**：草稿里 diagram 的 params 就是模板参数形状本身，形状错了第一层就拒；
 * - **单一真相源**：参数形状只有一份定义（figure-params.ts），服务端复检与 agent 草稿共用。
 */

const FIXTURES: Record<string, Record<string, unknown>> = {
  'chip-contrast': {
    title: '筹码密集 vs 发散',
    leftLabel: '密集筹码',
    rightLabel: '发散筹码',
    leftCount: 12,
    rightCount: 8,
  },
  'chip-horizontal': {
    title: '三种趋势的操作力度',
    priceLabel: '价位',
    rows: [
      { y: 20, width: 80, label: '顺势持有' },
      { y: 60, width: 50, label: '震荡降频' },
    ],
  },
  timeline: {
    title: '趋势确认三步',
    events: [
      { label: '破位', desc: '高点抬高' },
      { label: '回踩', desc: '不破前高' },
    ],
  },
  'stat-inline': {
    items: [
      { label: '最大回撤', value: '12%' },
      { label: '盈亏比', value: '3.0' },
    ],
  },
}

test('每个模板都有一份参数形状与 fixture（扩模板必须同时给形状）', () => {
  assert.deepEqual([...DIAGRAM_TEMPLATE_NAMES].sort(), Object.keys(diagramParamsByTemplate).sort())
  for (const template of DIAGRAM_TEMPLATE_NAMES) {
    const parsed = diagramParamsByTemplate[template].safeParse(FIXTURES[template])
    assert.equal(parsed.success, true, `${template} 的 fixture 应过参数形状`)
  }
})

test('草稿接受形状正确的 diagram（模型按工具 schema 填即可）', () => {
  const result = figureDraftProduct.safeParse({
    figures: [
      {
        kind: 'diagram',
        caption: '密集与发散筹码对比',
        template: 'chip-contrast',
        params: FIXTURES['chip-contrast'],
      },
    ],
  })
  assert.equal(result.success, true)
})

test('草稿拒掉形状错的 diagram：数组写成对象、数字写成字符串', () => {
  const itemsAsObject = figureDraftProduct.safeParse({
    figures: [
      {
        kind: 'diagram',
        caption: '三种趋势下的操作力度',
        template: 'stat-inline',
        params: { items: { label: '最大回撤', value: '12%' } },
      },
    ],
  })
  assert.equal(itemsAsObject.success, false, 'items 是对象不是数组 → 拒')

  const countAsString = figureDraftProduct.safeParse({
    figures: [
      {
        kind: 'diagram',
        caption: '顺势与逆势对照',
        template: 'chip-contrast',
        params: { ...FIXTURES['chip-contrast'], leftCount: '12' },
      },
    ],
  })
  assert.equal(countAsString.success, false, 'leftCount 是字符串不是数字 → 拒')
})

test('草稿拒掉未知模板与多余字段', () => {
  const unknownTemplate = figureDraftProduct.safeParse({
    figures: [
      {
        kind: 'diagram',
        caption: '随便什么',
        template: 'mermaid',
        params: { code: 'graph TD;' },
      },
    ],
  })
  assert.equal(unknownTemplate.success, false)

  const extraKey = figureDraftProduct.safeParse({
    figures: [
      {
        kind: 'diagram',
        caption: '密集与发散筹码对比',
        template: 'chip-contrast',
        params: { ...FIXTURES['chip-contrast'], color: 'red' },
      },
    ],
  })
  assert.equal(extraKey.success, false, 'params 里多一个键 → 拒')
})

test('svg 自由矢量图草稿：体积上限内放行、超限与空串拒掉', () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 320"><text x="10" y="20" fill="var(--p-ink)">通道</text></svg>'
  assert.equal(figureDraftProduct.safeParse({ figures: [{ kind: 'svg', caption: '上升通道结构', svg }] }).success, true)
  assert.equal(
    figureDraftProduct.safeParse({ figures: [{ kind: 'svg', caption: '带证据锚', unitId: 'su_0123456789abcdef', svg }] }).success,
    true,
  )
  assert.equal(figureDraftProduct.safeParse({ figures: [{ kind: 'svg', caption: '空图', svg: '' }] }).success, false)
  assert.equal(
    figureDraftProduct.safeParse({ figures: [{ kind: 'svg', caption: '超大图', svg: 'x'.repeat(SVG_MAX_BYTES + 1) }] }).success,
    false,
  )
})

test('keyframe 草稿支持 atMs（毫秒）与兼容 secHint（秒），图示数组上限放宽至 12、stat-inline 上限 6', () => {
  assert.equal(
    figureDraftProduct.safeParse({
      figures: [{ kind: 'keyframe', caption: '起涨点', unitId: 'su_0123456789abcdef', atMs: 32500 }],
    }).success,
    true,
  )
  assert.equal(
    figureDraftProduct.safeParse({
      figures: [{ kind: 'keyframe', caption: '负毫秒', unitId: 'su_0123456789abcdef', atMs: -1 }],
    }).success,
    false,
  )
  const sixStats = Array.from({ length: 6 }, (_, i) => ({ label: `指标${i}`, value: `${i + 1}%` }))
  assert.equal(diagramParamsByTemplate['stat-inline'].safeParse({ items: sixStats }).success, true)
  assert.equal(
    diagramParamsByTemplate['stat-inline'].safeParse({ items: [...sixStats, { label: '多一条', value: '7%' }] }).success,
    false,
  )
  const twelve = Array.from({ length: 12 }, (_, i) => ({
    kind: 'generated' as const,
    caption: `装饰${i}`,
    prompt: '几何装饰',
  }))
  assert.equal(figureDraftProduct.safeParse({ figures: twelve }).success, true)
  assert.equal(
    figureDraftProduct.safeParse({ figures: [...twelve, { kind: 'generated', caption: '第13张', prompt: 'p' }] }).success,
    false,
  )
})
