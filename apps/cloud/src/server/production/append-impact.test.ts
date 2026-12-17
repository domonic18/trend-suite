import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { SectionDesign } from '@trend-suite/contracts'
import {
  computeAppendImpact,
  type ImpactSection,
  type ImpactUnit,
} from './append-impact'

/**
 * 追加素材影响面（纯函数，零 LLM）：强信号（概念 / 别名 / 术语两侧命中）优先，
 * 无强信号时字符 4-gram 重合兜底；原因去重、封顶 5 条；计数随单元口径。
 */

function unit(
  id: string,
  text: string,
  teachingPoints: string[] = [],
  extra: Partial<ImpactUnit> = {},
): ImpactUnit {
  return {
    id,
    teachingPoints,
    text,
    visualDesc: null,
    conceptRefs: [],
    ...extra,
  }
}

function section(
  sectionId: string,
  title: string,
  extra: Partial<ImpactSection> = {},
): ImpactSection {
  return {
    sectionId,
    title,
    order: 0,
    status: 'complete',
    runStatus: 'complete',
    bodyStatus: 'draft',
    design: null,
    boundUnitTexts: [],
    body: null,
    ...extra,
  }
}

const DESIGN: SectionDesign = {
  objectives: ['说清趋势的定义', '会判断方向'],
  takeaways: ['先定级别再看方向'],
  flow: ['定义', '高低点', '实例'],
  figures: [],
  interactives: [],
}

test('强信号：概念名 / 别名与术语两侧命中才受影响，单侧与无关节不受影响', () => {
  const result = computeAppendImpact({
    units: [unit('u1', '先看方向再谈多头排列', ['多头排列确认方向'])],
    concepts: [{ name: '趋势', aliases: ['方向'] }],
    glossary: [{ name: '多头排列', aliases: ['多头'] }],
    sections: [
      section('s1', '判断方向', { order: 0 }),
      section('s2', '趋势的定义', { order: 1 }),
      section('s3', '多头的形态', { order: 2 }),
      section('s4', '无关章节', { order: 3 }),
    ],
  })

  assert.equal(result.affectedCount, 2)
  assert.equal(result.unitCount, 1)
  assert.equal(result.pointCount, 1)

  const byId = new Map(result.sections.map((row) => [row.sectionId, row]))
  // s1：素材只有别名「方向」，节标题也有「方向」→ 命中概念主名「趋势」
  assert.equal(byId.get('s1')?.affected, true)
  assert.deepEqual(byId.get('s1')?.reasons, ['命中概念「趋势」'])
  // s2：节标题有概念名「趋势」，但素材没有该词 → 单侧不算
  assert.equal(byId.get('s2')?.affected, false)
  assert.deepEqual(byId.get('s2')?.reasons, [])
  // s3：素材有术语全名与别名「多头」，节标题有别名 → 命中术语主名
  assert.equal(byId.get('s3')?.affected, true)
  assert.deepEqual(byId.get('s3')?.reasons, ['命中术语「多头排列」'])
  assert.equal(byId.get('s4')?.affected, false)
  assert.deepEqual(byId.get('s4')?.reasons, [])
})

test('单侧命中不算强信号：素材有词节没有 / 节有词素材没有都不受影响', () => {
  const assetOnly = computeAppendImpact({
    units: [unit('u1', '趋势向上', ['趋势向上'])],
    concepts: [{ name: '趋势', aliases: [] }],
    glossary: [],
    sections: [section('s1', '级别的概念')],
  })
  assert.equal(assetOnly.affectedCount, 0)
  assert.deepEqual(assetOnly.sections[0]?.reasons, [])

  const sectionOnly = computeAppendImpact({
    units: [unit('u1', '完全无关的讲解内容')],
    concepts: [{ name: '趋势', aliases: [] }],
    glossary: [],
    sections: [section('s1', '趋势的定义')],
  })
  assert.equal(sectionOnly.affectedCount, 0)
  assert.deepEqual(sectionOnly.sections[0]?.reasons, [])
})

test('教学设计参与节作用域：标题不含概念但设计目标命中，照样受影响', () => {
  const result = computeAppendImpact({
    units: [unit('u1', '趋势的计算与判断', ['趋势由高低点刻画'])],
    concepts: [{ name: '趋势', aliases: [] }],
    glossary: [],
    sections: [section('s1', '第一讲', { design: DESIGN })],
  })
  assert.equal(result.affectedCount, 1)
  assert.equal(result.sections[0]?.affected, true)
  assert.ok(result.sections[0]?.reasons.includes('命中概念「趋势」'))
})

test('4-gram 兜底：无概念 / 术语命中时按要点重合判受影响，过短单元不触发', () => {
  const result = computeAppendImpact({
    units: [
      unit('u-long', '高低点依次抬升说明趋势延续并且不断创出新高', ['高低点依次抬升']),
      unit('u-short', '共振', ['共振']),
    ],
    concepts: [],
    glossary: [],
    sections: [
      section('s1', '高低点判断', { boundUnitTexts: ['高低点依次抬升说明趋势延续'] }),
      section('s2', 'macd指标', { body: '异同移动平均线' }),
      section('s3', '共振'),
    ],
  })
  const byId = new Map(result.sections.map((row) => [row.sectionId, row]))
  assert.equal(result.affectedCount, 1)
  const s1 = byId.get('s1')
  assert.equal(s1?.affected, true)
  assert.equal(s1?.reasons.length, 1)
  assert.match(s1?.reasons[0] ?? '', /^教学要点重合 \d+ 处$/)
  assert.ok(Number((s1?.reasons[0] ?? '').match(/\d+/)?.[0]) >= 6)
  assert.equal(byId.get('s2')?.affected, false)
  assert.equal(byId.get('s3')?.affected, false, '短单元不足 6 个 4-gram 不参与兜底')
})

test('原因去重且封顶 5 条；标题 / 正文 / 绑定单元拼接后的顺序稳定', () => {
  const names = ['甲概念', '乙概念', '丙概念', '丁概念', '戊概念', '己概念', '庚概念']
  const result = computeAppendImpact({
    units: [unit('u1', names.join(''), ['全部命中'])],
    concepts: [
      { name: '甲概念', aliases: [] },
      { name: '甲概念', aliases: [] },
      ...names.slice(1).map((name) => ({ name, aliases: [] })),
    ],
    glossary: [],
    sections: [section('s1', '综合节', { body: names.join('与') })],
  })
  const reasons = result.sections[0]?.reasons ?? []
  assert.equal(result.sections[0]?.affected, true)
  assert.equal(reasons.length, 5)
  assert.equal(new Set(reasons).size, 5, '重复原因去重')
  assert.deepEqual(reasons, [
    '命中概念「甲概念」',
    '命中概念「乙概念」',
    '命中概念「丙概念」',
    '命中概念「丁概念」',
    '命中概念「戊概念」',
  ])
})

test('结果保留每节的展示字段与顺序，空输入给空节表', () => {
  const sections = [
    section('s1', '第一节', { order: 0, status: 'pending', runStatus: null, bodyStatus: 'none' }),
    section('s2', '第二节', { order: 1, runStatus: 'suspended' }),
  ]
  const result = computeAppendImpact({ units: [], concepts: [], glossary: [], sections })
  assert.deepEqual(
    result.sections.map((row) => ({
      sectionId: row.sectionId,
      title: row.title,
      order: row.order,
      status: row.status,
      runStatus: row.runStatus,
      bodyStatus: row.bodyStatus,
      affected: row.affected,
    })),
    [
      { sectionId: 's1', title: '第一节', order: 0, status: 'pending', runStatus: null, bodyStatus: 'none', affected: false },
      { sectionId: 's2', title: '第二节', order: 1, status: 'complete', runStatus: 'suspended', bodyStatus: 'draft', affected: false },
    ],
  )
  assert.equal(result.affectedCount, 0)
  assert.equal(result.unitCount, 0)
  assert.equal(result.pointCount, 0)
})
