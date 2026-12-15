import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sectionPrompt } from './agent'
import type { SectionRow } from './repo'

/**
 * 节系统提示词与工艺的对齐（arch/05 §6 节级 Agent）：
 * 单提示词只承载全局规矩（节上下文、建议工作顺序、REJECTED/FATAL/CANCELED/SKIPPED
 * 处置、先查证再动笔）；产物各自的字段级工艺（DSL 容器块形状、图示模板参数、
 * 课件断言表）在 write_* 工具的 description 与 schema 里（figure-draft.test.ts /
 * widget-draft.test.ts 守着「模型看得见」），提示词不得复述——两处会漂移。
 */

const SECTION: SectionRow = {
  id: 'sec_test',
  course_id: 'crs_test',
  section_id: '1-1',
  title: '趋势的定义',
  sort_order: 0,
  status: 'pending',
  run_status: 'pending',
  run_attempts: 0,
  run_last_error: null,
  run_heartbeat_at: null,
  placeholder: {},
  body_status: 'none',
  design: null,
  quality: null,
  created_at: new Date(),
  updated_at: new Date(),
}

test('节提示词带节上下文与六个产物工具的建议顺序，评审收尾', () => {
  const prompt = sectionPrompt(SECTION)
  assert.ok(prompt.includes('course_id=crs_test'), '节上下文带 course_id')
  assert.ok(prompt.includes('section_id=1-1'), '节上下文带 section_id')
  for (const tool of [
    'write_case_stocks',
    'write_figure_spec',
    'write_replay_widget',
    'write_section_draft',
    'write_widgets',
    'submit_review',
  ]) {
    assert.ok(prompt.includes(tool), `建议顺序提到 ${tool}`)
  }
  assert.ok(prompt.includes('最后一个动作'), '评审必须收尾')
})

test('节提示词写明四类控制语义的处置（REJECTED/FATAL/CANCELED/SKIPPED）', () => {
  const prompt = sectionPrompt(SECTION)
  assert.ok(prompt.includes('REJECTED'), '拒绝 → 同对话自纠')
  assert.ok(prompt.includes('FATAL'), '三连拒 → 停止尝试')
  assert.ok(prompt.includes('CANCELED'), '停止 → 不再调工具')
  assert.ok(prompt.includes('SKIPPED'), '降级 → 不算失败')
})

test('节提示词不再要求节 Agent 调 todo_write（总执行计划由引擎维护）', () => {
  const prompt = sectionPrompt(SECTION)
  assert.ok(!prompt.includes('todo_write'), '节提示词不出现 todo_write')
  assert.ok(!prompt.includes('待办清单'), '节提示词不要求节内自拟待办清单')
})

test('节提示词不复述产物字段工艺（形状在工具 schema，避免两处漂移）', () => {
  const prompt = sectionPrompt(SECTION)
  assert.ok(!prompt.includes('leftCount'), '图示模板参数不抄进散文')
  assert.ok(!prompt.includes(':::think 与 :::warn 必带 title'), '容器块必填属性在工具 description')
  assert.ok(!prompt.includes('answerUnique'), '课件断言名在工具 description')
})

test('重试时提示词带上一轮失败原因（checkpointer 续跑前的针对性修正）', () => {
  const prompt = sectionPrompt(SECTION, 'write_section_draft 连续 3 次复检拒绝：正文引用了不存在的图示')
  assert.ok(prompt.includes('上一轮运行未完成'), '失败提示块存在')
  assert.ok(prompt.includes('write_section_draft 连续 3 次复检拒绝'), '失败原因喂回')
  assert.ok(prompt.includes('已落库的产物不丢'), '覆盖写语义')
})

test('首轮提示词没有失败块', () => {
  const prompt = sectionPrompt(SECTION)
  assert.ok(!prompt.includes('上一轮运行未完成'))
})
