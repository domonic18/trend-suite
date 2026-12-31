import assert from 'node:assert/strict'
import { test } from 'node:test'
import { coursePlanItemsOf, planItemIdOf } from './plan-board'
import type { SectionRow } from './repo'

/**
 * 课程级总执行计划条目（arch/08 v9 §6）：按目录顺序排列并以章名分组——
 * 节标题是章内序号（各章重新起编），脱离章读不懂；播种序在微调后不可靠
 * （seedProduction ON CONFLICT DO NOTHING 不重排 sort_order）。
 */

function section(id: string, title: string, sortOrder: number): SectionRow {
  return {
    id: `sec_${id}`,
    course_id: 'crs_0000000000000001',
    section_id: id,
    title,
    sort_order: sortOrder,
    status: 'pending',
    run_status: 'pending',
    run_attempts: 0,
    run_last_error: null,
    run_heartbeat_at: null,
    placeholder: {},
    body_status: 'none',
    body_format: 'dsl',
    design: null,
    quality: null,
    created_at: new Date(0),
    updated_at: new Date(0),
  }
}

const OUTLINE = [
  { id: 'n1', title: '第一章 认识趋势', level: 1, parentId: null },
  { id: 'n2', title: '1. 趋势的定义', level: 2, parentId: 'n1' },
  { id: 'n3', title: '2. 趋势的级别', level: 2, parentId: 'n1' },
  { id: 'n4', title: '第二章 交易纪律', level: 1, parentId: null },
  { id: 'n5', title: '1. 止损的设置', level: 2, parentId: 'n4' },
]

test('coursePlanItemsOf：按目录顺序排列并以章名分组，目录外的节按播种序排后不分组', () => {
  // 播种序与目录序不一致
  const sections = [
    section('n5', '1. 止损的设置', 2),
    section('n3', '2. 趋势的级别', 1),
    section('demo', '演示节', 3),
    section('n2', '1. 趋势的定义', 0),
  ]
  assert.deepEqual(coursePlanItemsOf(sections, OUTLINE), [
    { id: 'section-n2', label: '1. 趋势的定义', group: '第一章 认识趋势' },
    { id: 'section-n3', label: '2. 趋势的级别', group: '第一章 认识趋势' },
    { id: 'section-n5', label: '1. 止损的设置', group: '第二章 交易纪律' },
    { id: 'section-demo', label: '演示节', group: null },
  ])
  assert.equal(planItemIdOf('n2'), 'section-n2')
})

test('coursePlanItemsOf：没有目录树时按播种序平铺、不分组', () => {
  const sections = [section('a', '1. 趋势的定义', 0), section('b', '2. 趋势的级别', 1)]
  assert.deepEqual(coursePlanItemsOf(sections, []), [
    { id: 'section-a', label: '1. 趋势的定义', group: null },
    { id: 'section-b', label: '2. 趋势的级别', group: null },
  ])
})
