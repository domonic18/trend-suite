import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CourseReadiness, ReadinessGate } from '@trend-suite/contracts'
import {
  GATE_ORDER,
  gateStatus,
  publishBlockOf,
  readinessTag,
  shortFingerprint,
  signoffBlockOf,
} from './publish-gates'

const FP = 'abcdef0123456789'.repeat(4)

const readiness = (over: Partial<CourseReadiness> = {}): CourseReadiness => ({
  courseId: 'crs_1',
  fingerprint: FP,
  approval: 'unsigned',
  ready: true,
  todoCount: 0,
  sections: [],
  ...over,
})

const section = (gates: { gate: ReadinessGate; ok: boolean }[]) => ({
  sectionId: 'sec_1',
  title: '节',
  ok: true,
  gates: gates.map((gate) => ({ ...gate, issues: [] })),
})

test('就绪度标签：可发布 / 待办数 / 制作中', () => {
  assert.deepEqual(readinessTag({ ready: true, todoCount: 0 }), { text: '✓ 可发布', tone: 'success' })
  assert.deepEqual(readinessTag({ ready: false, todoCount: 3 }), { text: '3 项待办', tone: 'warn' })
  assert.deepEqual(readinessTag({ ready: false, todoCount: 0 }), { text: '制作中', tone: 'neutral' })
})

test('门禁汇总：缺记录视为通过；全节通过才算过', () => {
  const r = readiness({
    sections: [
      section([{ gate: 'clip_invalid', ok: true }]),
      section([{ gate: 'clip_invalid', ok: false }]),
      section([]),
    ],
  })
  assert.deepEqual(gateStatus(r, 'clip_invalid'), { ok: false, passed: 2, total: 3 })
  assert.deepEqual(gateStatus(r, 'replay_unproven'), { ok: true, passed: 3, total: 3 })
  assert.deepEqual(gateStatus(readiness(), 'other'), { ok: true, passed: 0, total: 0 })
})

test('门禁顺序：六道门禁齐全且不重复', () => {
  assert.equal(GATE_ORDER.length, 6)
  assert.equal(new Set(GATE_ORDER).size, 6)
})

test('指纹缩写', () => {
  assert.equal(shortFingerprint(FP), 'abcd ef01 …')
})

test('签批前置：就绪即可签批；待办与未生产给出原因', () => {
  assert.equal(signoffBlockOf(readiness()), null)
  assert.equal(signoffBlockOf(readiness({ ready: false, todoCount: 2 })), '就绪度未过：还有 2 项待办')
  assert.equal(signoffBlockOf(readiness({ ready: false, todoCount: 0 })), '还没有已生产的节，无法签批')
})

test('发布前置：草稿 + 就绪 + 已签批才可发布', () => {
  assert.equal(publishBlockOf('draft', readiness({ approval: 'signed' })), null)
  assert.equal(publishBlockOf('published', readiness({ approval: 'signed' })), '课程已发布（需要修改时先下线退回草稿）')
  assert.equal(publishBlockOf('draft', readiness({ ready: false, todoCount: 5 })), '就绪度未过：还有 5 项待办')
  assert.equal(publishBlockOf('draft', readiness({ ready: false })), '还没有已生产的节，无法发布')
  assert.equal(publishBlockOf('draft', readiness({ approval: 'unsigned' })), '尚未签批：先完成签批终审')
  assert.equal(
    publishBlockOf('draft', readiness({ approval: 'stale' })),
    '签批已过期：课程结构已变化，需要重新签批',
  )
})
