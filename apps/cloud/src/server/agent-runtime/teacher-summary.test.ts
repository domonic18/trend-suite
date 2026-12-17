import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  SECTION_TOOL_FATAL_SUMMARY,
  SECTION_TOOL_REJECTED_SUMMARY,
  SECTION_TOOL_SKIPPED_SUMMARY,
} from '@trend-suite/contracts'
import { toEventView, type AgentEventRow } from './repo'

/**
 * 存量工具行的读侧归一（arch/05 §7 教师面与模型反馈分层）：2026-12-15 之前落库的
 * 节级工具行摘录带着内部校验原文（:::board、断言名、merge="append"），读取时按
 * 写侧同一规则收敛；chat 车道的工具行与本来就干净的摘要原样返回。
 */

const INTERNAL_MARKER = /^(REJECTED|FATAL|SKIPPED|REVIEW):|:::|merge="|（[a-z][a-zA-Z0-9]*）|@L\d+|\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b/

function toolRow(payload: Record<string, unknown>, index = 1): AgentEventRow {
  return {
    id: `evt_${String(index).padStart(16, '0')}`,
    thread_id: `thr_${'0'.repeat(16)}`,
    seq: String(index),
    run_id: null,
    kind: 'tool_call',
    payload: {
      callId: `call_${index}`,
      name: 'write_section_draft',
      label: '撰写正文',
      op: 'write',
      argsSummary: '1200 字',
      ok: false,
      durationMs: 12,
      sectionTitle: '趋势的级别',
      ...payload,
    },
    ai_run_id: null,
    created_at: new Date('2026-12-15T10:00:00Z'),
  }
}

function summaryOf(payload: Record<string, unknown>): { ok: boolean; summary: string | null } {
  const view = toEventView(toolRow(payload))
  assert.equal(view.kind, 'tool_call')
  if (view.kind !== 'tool_call') throw new Error('unreachable')
  return { ok: view.ok, summary: view.resultSummary }
}

test('读侧归一：节级存量的拒绝 / 挂起行归短语，内部校验原文不再进对话流', () => {
  // 2026-12-15 生产写侧落库的原文（humanizeSectionFailure 旧版 + clip 120）。
  const rejected = summaryOf({
    ok: false,
    resultSummary:
      '正文未通过检查：（:::board 正文须 1~500 字（得到 0）——正文须写在指令行下一行、单独一行的 ::: 之前）\n请按上述提示修正后重新调用 撰写正文。',
  })
  assert.equal(rejected.ok, false)
  assert.equal(rejected.summary, SECTION_TOOL_REJECTED_SUMMARY)

  const assertion = summaryOf({
    ok: false,
    resultSummary:
      '课件未通过检查：共 2 条不通过；1) assertion_unproven（markersInRange） 第 2 步窗口与前一步重叠或不单调（前一止于 40，本步起于 40）\n请按上述提示修正后重新调用 撰写课件。',
  })
  assert.equal(assertion.ok, false)
  assert.equal(assertion.summary, SECTION_TOOL_REJECTED_SUMMARY)

  const fatal = summaryOf({
    ok: false,
    resultSummary: '撰写图示 连续 3 次未通过检查：图示未通过检查：unitId 不是本课程素材',
  })
  assert.equal(fatal.ok, false)
  assert.equal(fatal.summary, SECTION_TOOL_FATAL_SUMMARY)
})

test('读侧归一：节级存量的跳过 / 软评审行归人话，仍是 ok 行', () => {
  const skipped = summaryOf({ ok: true, resultSummary: 'SKIPPED: 互动实验未生成——静态安检不过，继续其余产物' })
  assert.equal(skipped.ok, true)
  assert.equal(skipped.summary, '已跳过：互动实验未生成')

  const bareSkipped = summaryOf({ ok: true, resultSummary: 'SKIPPED:' })
  assert.equal(bareSkipped.summary, SECTION_TOOL_SKIPPED_SUMMARY)

  const review = summaryOf({ ok: true, resultSummary: 'REVIEW: 评审放行拒绝：产物不齐——缺正文' })
  assert.equal(review.ok, true)
  assert.doesNotMatch(review.summary ?? '', INTERNAL_MARKER)
  assert.match(review.summary ?? '', /产物不齐/)
})

test('读侧归一：本来就干净的摘要幂等，其余字段原样', () => {
  const clean = summaryOf({ ok: false, resultSummary: SECTION_TOOL_REJECTED_SUMMARY })
  assert.equal(clean.summary, SECTION_TOOL_REJECTED_SUMMARY)

  const success = summaryOf({ ok: true, resultSummary: '已写入 3 张图示' })
  assert.equal(success.summary, '已写入 3 张图示')

  const view = toEventView(toolRow({ ok: true, resultSummary: null }))
  if (view.kind !== 'tool_call') throw new Error('unreachable')
  assert.equal(view.name, 'write_section_draft')
  assert.equal(view.label, '撰写正文')
  assert.equal(view.argsSummary, '1200 字')
  assert.equal(view.sectionTitle, '趋势的级别')
  assert.equal(view.resultSummary, null)
})

test('读侧归一：chat 车道（sectionTitle 为空）与非工具行不动', () => {
  const chat = summaryOf({ sectionTitle: null, resultSummary: 'REJECTED: :::board 参数不合法' })
  assert.equal(chat.summary, 'REJECTED: :::board 参数不合法')

  const user = toEventView({
    ...toolRow({}),
    kind: 'user_message',
    payload: { text: 'REJECTED: :::board 是教师自己打的字' },
  })
  if (user.kind !== 'user_message') throw new Error('unreachable')
  assert.equal(user.text, 'REJECTED: :::board 是教师自己打的字')
})
