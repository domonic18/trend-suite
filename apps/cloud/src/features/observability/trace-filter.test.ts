import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentTraceStepView } from '@trend-suite/contracts'
import {
  countSteps,
  filterSteps,
  formatStepClock,
  matchesFilter,
  matchesSearch,
  stepStatusTone,
  stepTokens,
} from './trace-filter'

const step = (over: Partial<AgentTraceStepView> = {}): AgentTraceStepView => ({
  seq: 1,
  time: '2026-01-02T03:04:05.678Z',
  group: 'tool',
  kind: 'tool_call',
  label: '读取教材',
  toolName: 'read_lesson',
  callId: 'call_1',
  aiRunId: null,
  status: 'ok',
  durationMs: 1200,
  snippet: '读取第 3 节',
  modelMeta: null,
  ...over,
})

const steps = [
  step({ seq: 1 }),
  step({ seq: 2, group: 'thinking', label: '思考', toolName: null, callId: null, snippet: '先查目录' }),
  step({ seq: 3, group: 'model', label: '模型调用', toolName: null, callId: null }),
  step({ seq: 4, group: 'message', label: '回复正文', toolName: null, callId: null }),
  step({ seq: 5, group: 'question', label: '向教师提问', toolName: null, callId: null, status: 'err' }),
]

test('分组筛选：模型与正文合并、异常按状态', () => {
  assert.equal(matchesFilter(step(), 'all'), true)
  assert.equal(matchesFilter(step({ group: 'message' }), 'model'), true)
  assert.equal(matchesFilter(step({ group: 'model' }), 'model'), true)
  assert.equal(matchesFilter(step({ group: 'thinking' }), 'model'), false)
  assert.equal(matchesFilter(step({ status: 'err' }), 'error'), true)
  assert.equal(matchesFilter(step({ status: 'ok' }), 'error'), false)
  assert.deepEqual(
    filterSteps(steps, 'model', '').map((item) => item.seq),
    [3, 4],
  )
  assert.deepEqual(
    filterSteps(steps, 'error', '').map((item) => item.seq),
    [5],
  )
})

test('搜索：标签 / 工具名 / 调用 id / 摘要 / 正文 / 回执 / 参数；大小写不敏感', () => {
  assert.equal(matchesSearch(step(), ''), true)
  assert.equal(matchesSearch(step(), 'read_lesson'), true)
  assert.equal(matchesSearch(step(), 'READ_LESSON'), true)
  assert.equal(matchesSearch(step(), '第 3 节'), true)
  assert.equal(matchesSearch(step({ text: '正文内容' }), '正文'), true)
  assert.equal(matchesSearch(step({ result: '{"ok":true}' }), '"ok"'), true)
  assert.equal(matchesSearch(step({ args: { sectionId: 'sec_9' } }), 'sec_9'), true)
  assert.equal(matchesSearch(step(), '不存在'), false)
  assert.deepEqual(
    filterSteps(steps, 'all', '提问').map((item) => item.seq),
    [5],
  )
})

test('计数：与各 tab 的筛选口径一致', () => {
  assert.deepEqual(countSteps(steps), { all: 5, thinking: 1, model: 2, tool: 1, question: 1, error: 1 })
  assert.deepEqual(countSteps([]), { all: 0, thinking: 0, model: 0, tool: 0, question: 0, error: 0 })
})

test('步骤时刻：Asia/Shanghai 时分秒 + 毫秒；非法输入原样返回', () => {
  assert.equal(formatStepClock('2026-01-02T03:04:05.678Z'), '11:04:05.678')
  assert.equal(formatStepClock('2026-01-02T03:04:05Z'), '11:04:05.000')
  assert.equal(formatStepClock('not-a-date'), 'not-a-date')
})

test('状态语义色与 Token 合计', () => {
  assert.deepEqual(
    (['ok', 'err', 'running', 'info'] as const).map(stepStatusTone),
    ['success', 'danger', 'info', 'neutral'],
  )
  assert.equal(stepTokens(step()), null)
  assert.equal(stepTokens(step({ modelMeta: { tokensIn: null, tokensOut: null } as never })), null)
  assert.equal(stepTokens(step({ modelMeta: { tokensIn: 100, tokensOut: 20 } as never })), 120)
  assert.equal(stepTokens(step({ modelMeta: { tokensIn: null, tokensOut: 7 } as never })), 7)
})
