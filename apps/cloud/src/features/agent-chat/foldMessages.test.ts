import { test } from 'node:test'
import assert from 'node:assert/strict'
import { agentMessageView, type AgentMessageView } from '@trend-suite/contracts'
import {
  foldChatItems,
  latestTodo,
  sectionLedger,
  splitAttempts,
  type ChatItem,
} from './foldMessages'

/**
 * 对话流折叠（arch/08 §6）：流水条目按**到达顺序**落位（严格时间序，不按
 * 节/步重排——分组的职责由流尾进度 ledger 承担）；同 (节,步) 回灌重跑原地
 * 更新同一条目，失败尝试收进展开区（splitAttempts）；对话消息与
 * plan_approved 是硬切。sectionLedger 从全量消息推导每节九步的最新状态。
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

const A = { sectionId: 'sec_a', sectionTitle: '1-1 认识趋势', step: 1 }
const B = { sectionId: 'sec_b', sectionTitle: '1-2 识别级别', step: 1 }

function stepEntriesOf(items: ChatItem[]) {
  return items.filter((item): item is Extract<ChatItem, { kind: 'stepEntry' }> => item.kind === 'stepEntry')
}

function eventKindsOf(events: AgentMessageView[]): string[] {
  return events.map((event) => (event.role === 'event' ? event.kind : `#${event.role}`))
}

test('交错到达的节间并行事件保持严格时间序（不按节/步重排）', () => {
  const items = foldChatItems([
    ev('step_running', A, 'sec_a · 第 1 步「案例股」开始'),
    ev('step_running', B, 'sec_b · 第 1 步「案例股」开始'),
    ev('model_call', A, 'sec_a · 第 1 步「案例股」 · 3 次模型调用（m） · 总耗时 5.0s · tokens 共 1 / 2'),
    ev('step_done', A, 'sec_a · 第 1 步「案例股」完成：案例股 2 只', 'ok'),
    ev('step_done', B, 'sec_b · 第 1 步「案例股」完成：案例股 3 只', 'ok'),
  ])
  const entries = stepEntriesOf(items)
  assert.equal(entries.length, 2, '每 (节,步) 一条目（原地更新，不重复成卡）')
  assert.deepEqual(entries.map((entry) => [entry.sectionId, entry.step]), [
    ['sec_a', 1],
    ['sec_b', 1],
  ], '条目按首次到达顺序落位')
  assert.equal(items.indexOf(entries[0]!), 0, '夹在中间的 model_call 并进同条目，普通事件不挡位')
  assert.equal(entries[0]!.state, 'done')
  assert.equal(entries[0]!.events.length, 3, 'model_call 并进同条目')
  assert.equal(entries[1]!.state, 'done')
})

test('跨节的步交错：条目位置 = 该 (节,步) 首个事件的位置（后面的事件原地并入）', () => {
  const items = foldChatItems([
    ev('step_running', A),
    ev('step_running', B),
    ev('step_done', A, '完成', 'ok'),
    ev('step_done', B, '完成', 'ok'),
  ])
  const entries = stepEntriesOf(items)
  assert.deepEqual(entries.map((entry) => entry.sectionId), ['sec_a', 'sec_b'], 'A 先到先落位，B 的 done 原地并入 B 条目')
})

test('回灌重跑同 (节,步)：单条目原地更新，尝试史由 splitAttempts 分组', () => {
  const events = [
    ev('step_running', A),
    ev('step_failed', A, '复检拒绝：断言不成立', 'err'),
    ev('step_running', A),
    ev('step_done', A, '完成：课件 2 份', 'ok'),
  ]
  const items = foldChatItems(events)
  const entries = stepEntriesOf(items)
  assert.equal(entries.length, 1, '同 (节,步) 一条目')
  assert.equal(entries[0]!.state, 'done', '单行摘要 = 最后一条状态事件')
  assert.equal(entries[0]!.hasErr, true)
  const attempts = splitAttempts(entries[0]!.events)
  assert.equal(attempts.length, 2, '两次尝试两组')
  assert.deepEqual(eventKindsOf(attempts[0]!), ['step_failed'], 'running 行不进展开区')
  assert.deepEqual(eventKindsOf(attempts[1]!), ['step_done'])
})

test('回灌未成功（挂起待人工）：单行摘要即挂起，两组尝试', () => {
  const items = foldChatItems([
    ev('step_running', A),
    ev('step_failed', A, '拒绝', 'err'),
    ev('step_running', A),
    ev('step_pending_manual', A, '三次拒绝，转人工', 'err'),
  ])
  const entries = stepEntriesOf(items)
  assert.equal(entries.length, 1)
  assert.equal(entries[0]!.state, 'pending_manual')
  assert.equal(splitAttempts(entries[0]!.events).length, 2)
})

test('对话消息硬切：切前的条目落位，切后同 (节,步) 是新条目', () => {
  const items = foldChatItems([
    ev('step_running', A),
    ev('step_done', A, '完成', 'ok'),
    user(),
    ev('step_running', A),
  ])
  assert.equal(items[0]!.kind, 'stepEntry', '切前条目先落位')
  assert.equal(items[1]!.kind, 'message', '对话消息')
  const entries = stepEntriesOf(items)
  assert.equal(entries.length, 2, '切后同 (节,步) 是新条目（单条目只承载段内尝试）')
  assert.notEqual(entries[0]!.key, entries[1]!.key, 'key 带段序号，React key 不冲突')
})

test('plan_approved 仍是阶段分隔：divider + 原事件', () => {
  const items = foldChatItems([ev('plan_approved', {}, '方案已批准', 'ok'), ev('production_started', {}, '本轮制作开始')])
  assert.equal(items[0]!.kind, 'divider')
  assert.equal(items[1]!.kind, 'message')
  assert.equal(items[2]!.kind, 'events', '无 sectionId 的事件保持相邻折叠')
})

test('旧事件（无 sectionId/step）不炸：保持普通事件组', () => {
  const items = foldChatItems([
    ev('step_done', {}, '旧格式的步事件', 'ok'),
    ev('model_call', {}, '旧格式的调用事件'),
    ev('quotes_resynced', {}, '行情已重同步'),
  ])
  assert.equal(items.length, 1)
  assert.equal(items[0]!.kind, 'events')
})

test('窗口边缘（running 被截掉）：直接见终态也成条目', () => {
  const items = foldChatItems([ev('step_done', A, '完成：正文 1200 字', 'ok')])
  const entries = stepEntriesOf(items)
  assert.equal(entries.length, 1)
  assert.equal(entries[0]!.state, 'done')
  assert.equal(splitAttempts(entries[0]!.events).length, 1, '无 running 开头也成一组')
})

test('production_completed 带计数 → 小结卡；挂起节标题从线程事件推导', () => {
  const items = foldChatItems([
    ev('step_pending_manual', B, '挂起', 'err'),
    ev('production_completed', { completed: 1, total: 2, suspendedSectionIds: ['sec_b'] }, '收尾', 'info'),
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

test('无 sectionId 的普通事件在条目存活期到达：落位在条目开始之后', () => {
  const items = foldChatItems([
    ev('step_running', A),
    ev('section_retried', { sectionId: 'sec_a' }, '节已重试'),
    ev('step_running', A),
    ev('step_done', A, '完成', 'ok'),
  ])
  const kinds = items.map((item) => item.kind)
  assert.deepEqual(kinds, ['stepEntry', 'events'], '条目在首事件处；普通事件按到达落位（条目开始之后）')
  const entry = items[0] as Extract<ChatItem, { kind: 'stepEntry' }>
  assert.equal(entry.events.length, 3, '后续事件原地并入同条目')
})

test('普通事件落位后，新条目仍在自己的到达位置（不被攒到段尾挤乱）', () => {
  const items = foldChatItems([
    ev('step_running', A),
    ev('section_retried', { sectionId: 'sec_a' }, '节已重试'),
    ev('step_running', A),
    ev('step_running', B),
  ])
  const kinds = items.map((item) => item.kind)
  assert.deepEqual(kinds, ['stepEntry', 'events', 'stepEntry'], 'A 条目 → 普通事件组 → B 条目')
})

// ---------------------------------------------------------------- sectionLedger

test('sectionLedger：每节九步取最后状态，节按首次出现序', () => {
  const ledger = sectionLedger([
    ev('step_running', A),
    ev('step_running', B),
    ev('step_done', A, '完成', 'ok'),
    ev('step_running', { sectionId: 'sec_a', sectionTitle: '1-1 认识趋势', step: 2 }),
  ])
  assert.ok(ledger)
  assert.deepEqual(
    ledger.sections.map((section) => section.sectionId),
    ['sec_a', 'sec_b'],
    '节首次出现序',
  )
  assert.equal(ledger.sections[0]!.title, '1-1 认识趋势')
  assert.equal(ledger.sections[0]!.steps.get(1)?.state, 'done', '终态翻牌')
  assert.equal(ledger.sections[0]!.steps.get(2)?.state, 'running')
  assert.equal(ledger.sections[1]!.steps.get(1)?.state, 'running')
  assert.equal(ledger.sections[1]!.steps.get(3), undefined, '未开始的步不在表里')
  assert.equal(ledger.runningCount, 2)
})

test('sectionLedger：全部终态即 runningCount 0；无步级事件返回 null', () => {
  const settled = sectionLedger([
    ev('step_running', A),
    ev('step_pending_manual', A, '挂起', 'err'),
  ])
  assert.equal(settled?.runningCount, 0)
  assert.equal(sectionLedger([ev('production_started', {}, '开始')]), null, '方案期无 ledger')
  assert.equal(sectionLedger([]), null)
})

test('latestTodo 行为不变', () => {
  seq += 1
  const todo = agentMessageView.parse({
    id: `msg_${String(seq).padStart(16, '0')}`,
    threadId: 'thr_' + '0'.repeat(16),
    seq,
    createdAt: '2026-12-05T00:00:00.000Z',
    aiRunId: null,
    role: 'todo',
    title: '1-1 认识趋势',
    items: [{ content: '第 1 步「案例股」', status: 'done' }],
  })
  assert.equal(latestTodo([ev('step_running', A), todo]), todo)
})
