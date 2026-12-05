import { test } from 'node:test'
import assert from 'node:assert/strict'
import { agentMessageView, type AgentMessageView } from '@trend-suite/contracts'
import { foldChatItems, latestTodo, type ChatItem } from './foldMessages'

/**
 * 对话流折叠（arch/08 §6，节级 Agent 形态）：对话流回归纯对话——流里只有
 * 对话消息、一般事件（相邻折叠成一组，错误级别聚成 hasErr）与本轮制作的
 * 小结卡；plan_approved 是硬切；production_completed 带计数 → 小结卡
 * （挂起节标题从线程事件推导）。旧九步 step_* 事件按普通事件落组（只读历史）。
 */

let seq = 0
function ev(
  kind: string,
  extra: Record<string, unknown> = {},
  detail = 'd',
  level: 'info' | 'ok' | 'err' = 'info',
): AgentMessageView {
  seq += 1
  return agentMessageView.parse({
    id: `msg_${String(seq).padStart(16, '0')}`,
    threadId: 'thr_' + '0'.repeat(16),
    seq,
    createdAt: new Date(Date.UTC(2026, 11, 5, 0, 0, seq)).toISOString(),
    aiRunId: null,
    role: 'event',
    kind,
    detail,
    level,
    ...extra,
  })
}

function user(text = '继续'): AgentMessageView {
  seq += 1
  return agentMessageView.parse({
    id: `msg_${String(seq).padStart(16, '0')}`,
    threadId: 'thr_' + '0'.repeat(16),
    seq,
    createdAt: new Date(Date.UTC(2026, 11, 5, 0, 0, seq)).toISOString(),
    aiRunId: null,
    role: 'user',
    text,
  })
}

function todoItem(): AgentMessageView {
  seq += 1
  return agentMessageView.parse({
    id: `msg_${String(seq).padStart(16, '0')}`,
    threadId: 'thr_' + '0'.repeat(16),
    seq,
    createdAt: new Date(Date.UTC(2026, 11, 5, 0, 0, seq)).toISOString(),
    aiRunId: null,
    role: 'todo',
    title: '1-1 认识趋势',
    items: [{ content: '制作本节产物', status: 'doing' }],
  })
}

test('一般事件相邻折叠成一组，错误级别聚成 hasErr', () => {
  const items = foldChatItems([
    ev('model_call', { sectionId: 'sec_a', sectionTitle: '1-1 认识趋势' }, '本节模型调用 · 12 次'),
    ev('section_suspended', { sectionId: 'sec_a', sectionTitle: '1-1 认识趋势' }, '三连拒挂起', 'err'),
    ev('quotes_resynced', {}, '行情已同步'),
  ])
  assert.equal(items.length, 1, '相邻事件一组')
  const group = items[0] as Extract<ChatItem, { kind: 'events' }>
  assert.equal(group.kind, 'events')
  assert.equal(group.hasErr, true, '组内任一 err → hasErr')
  assert.equal(group.events.length, 3)
})

test('对话消息硬切事件组', () => {
  const items = foldChatItems([
    ev('model_call', {}, '调用'),
    user(),
    ev('quotes_resynced', {}, '同步'),
  ])
  assert.deepEqual(items.map((item) => item.kind), ['events', 'message', 'events'])
})

test('旧 step_* 事件不炸：按普通事件落组（只读历史）', () => {
  const items = foldChatItems([
    ev('step_running', { sectionId: 'sec_a', step: 1 }, '旧格式的步事件'),
    ev('step_done', { sectionId: 'sec_a', step: 1 }, '完成', 'ok'),
    ev('model_call', {}, '旧格式的调用事件'),
  ])
  assert.equal(items.length, 1)
  assert.equal(items[0]!.kind, 'events')
})

test('plan_approved 是阶段分隔：divider + 原事件', () => {
  const items = foldChatItems([ev('plan_approved', {}, '方案已批准', 'ok'), ev('production_started', {}, '本轮制作开始')])
  assert.equal(items[0]!.kind, 'divider')
  assert.equal(items[1]!.kind, 'message')
  assert.equal(items[2]!.kind, 'events', '后续事件保持相邻折叠')
})

test('production_completed 带计数 → 小结卡；挂起节标题从线程事件推导', () => {
  const items = foldChatItems([
    ev('section_suspended', { sectionId: 'sec_b', sectionTitle: '1-2 识别级别' }, '挂起', 'err'),
    ev('production_completed', { completed: 1, total: 2, suspendedSectionIds: ['sec_b'] }, '收尾'),
  ])
  const summary = items.find((item) => item.kind === 'summaryCard') as Extract<
    ChatItem,
    { kind: 'summaryCard' }
  >
  assert.ok(summary, '带计数的小结卡')
  assert.equal(summary.completed, 1)
  assert.equal(summary.total, 2)
  assert.deepEqual(summary.suspended, [{ sectionId: 'sec_b', title: '1-2 识别级别' }])
  // 无计数的旧事件仍是普通事件
  const legacy = foldChatItems([ev('production_completed', {}, '收尾', 'ok')])
  assert.equal(legacy[0]!.kind, 'events')
})

test('todo 不进流也不打断事件组；latestTodo 取最新一份', () => {
  const first = todoItem()
  const second = todoItem()
  const items = foldChatItems([ev('model_call', {}, '调用'), first, ev('quotes_resynced', {}, '同步'), second])
  assert.equal(items.length, 1, 'todo 与 event 交错不打断事件组')
  const group = items[0] as Extract<ChatItem, { kind: 'events' }>
  assert.equal(group.events.length, 2)
  assert.equal(latestTodo([ev('model_call', {}, '调用'), first, second]), second)
  assert.equal(latestTodo([ev('model_call', {}, '调用')]), null)
})
