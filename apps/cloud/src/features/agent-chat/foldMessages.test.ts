import { test } from 'node:test'
import assert from 'node:assert/strict'
import { agentMessageView, type AgentMessageView } from '@trend-suite/contracts'
import { foldChatItems, latestTodo, runningSteps } from './foldMessages'

/**
 * 步活动卡折叠（arch/08 §6）：生产阶段步级事件按「节首次出现序 → 步升序 →
 * 尝试次序」聚卡；对话消息与 plan_approved 是硬切；交错到达的节间并行事件
 * 摊平后按节成块。用例的事件序列即生产实案的形状（多节并行交错 + 回灌重试）。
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

test('节间并行交错的事件聚卡后按节成块（节内步升序）', () => {
  const items = foldChatItems([
    ev('step_running', A, 'sec_a · 第 1 步「案例股」开始'),
    ev('step_running', B, 'sec_b · 第 1 步「案例股」开始'),
    ev('model_call', A, 'sec_a · 第 1 步「案例股」 · 3 次模型调用（m） · 总耗时 5.0s · tokens 共 1 / 2'),
    ev('step_done', A, 'sec_a · 第 1 步「案例股」完成：案例股 2 只', 'ok'),
    ev('step_done', B, 'sec_b · 第 1 步「案例股」完成：案例股 3 只', 'ok'),
  ])
  const cards = items.filter((item) => item.kind === 'stepCard')
  assert.equal(cards.length, 2, '每节一张卡')
  const [a, b] = cards as Extract<typeof items[number], { kind: 'stepCard' }>[]
  assert.equal(a!.sectionId, 'sec_a', '按节首次出现序')
  assert.equal(b!.sectionId, 'sec_b')
  assert.equal(a!.state, 'done')
  assert.equal(a!.events.length, 3, 'model_call 聚进同卡')
  assert.equal(a!.attempt, 0)
  assert.equal(b!.events.length, 2)
})

test('回灌重跑同 (节,步)：一次尝试一张卡，失败尝试在成功后折叠弱化', () => {
  const items = foldChatItems([
    ev('step_running', A),
    ev('step_failed', A, '复检拒绝：断言不成立', 'err'),
    ev('step_running', A),
    ev('step_done', A, '完成：课件 2 份', 'ok'),
  ])
  const cards = items.filter((item) => item.kind === 'stepCard') as Extract<
    (typeof items)[number],
    { kind: 'stepCard' }
  >[]
  assert.equal(cards.length, 2, '两次尝试两张卡')
  assert.equal(cards[0]!.state, 'failed')
  assert.equal(cards[0]!.superseded, true, '后续成功 → 失败尝试弱化')
  assert.equal(cards[1]!.attempt, 1)
  assert.equal(cards[1]!.state, 'done')
  assert.equal(cards[1]!.superseded, false)
})

test('回灌未成功（挂起待人工）不弱化：终态就是失败', () => {
  const items = foldChatItems([
    ev('step_running', A),
    ev('step_failed', A, '拒绝', 'err'),
    ev('step_running', A),
    ev('step_pending_manual', A, '三次拒绝，转人工', 'err'),
  ])
  const cards = items.filter((item) => item.kind === 'stepCard') as Extract<
    (typeof items)[number],
    { kind: 'stepCard' }
  >[]
  assert.equal(cards.length, 2)
  assert.equal(cards[0]!.superseded, false, '最后一次尝试没成功 → 不弱化')
  assert.equal(cards[1]!.state, 'pending_manual')
  assert.equal(cards[1]!.hasErr, true)
})

test('对话消息硬切：切前的卡落位，切后新段', () => {
  const items = foldChatItems([
    ev('step_running', A),
    ev('step_done', A, '完成', 'ok'),
    user(),
    ev('step_running', A),
  ])
  assert.equal(items[0]!.kind, 'stepCard', '切前卡先落位')
  assert.equal(items[1]!.kind, 'message', '对话消息')
  const cards = items.filter((item) => item.kind === 'stepCard')
  assert.equal(cards.length, 2, '切后同 (节,步) 是新卡（attempt 随硬切重计）')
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

test('窗口边缘（running 被截掉）：直接见终态也成卡，attempt 按 0 容错', () => {
  const items = foldChatItems([ev('step_done', A, '完成：正文 1200 字', 'ok')])
  const cards = items.filter((item) => item.kind === 'stepCard') as Extract<
    (typeof items)[number],
    { kind: 'stepCard' }
  >[]
  assert.equal(cards.length, 1)
  assert.equal(cards[0]!.attempt, 0)
  assert.equal(cards[0]!.state, 'done')
})

test('production_completed 带计数 → 小结卡；挂起节标题从线程事件推导', () => {
  const items = foldChatItems([
    ev('step_pending_manual', B, '挂起', 'err'),
    ev('production_completed', { completed: 1, total: 2, suspendedSectionIds: ['sec_b'] }, '收尾', 'info'),
  ])
  const summary = items.find((item) => item.kind === 'summaryCard') as Extract<
    (typeof items)[number],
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

test('无 sectionId 的普通事件与步卡交错时保持线性顺序', () => {
  const items = foldChatItems([
    ev('step_running', A),
    ev('section_retried', { sectionId: 'sec_a' }, '节已重试'),
    ev('step_running', A, '', 'info'), // running 且卡仍开 → 并入当前卡
    ev('step_done', A, '完成', 'ok'),
  ])
  const kinds = items.map((item) => item.kind)
  assert.deepEqual(kinds, ['events', 'stepCard'], '普通事件先落位，卡其后')
  const card = items[1] as Extract<(typeof items)[number], { kind: 'stepCard' }>
  assert.equal(card.events.length, 3, '未终态的 running 不开新卡')
})

test('runningSteps：每 (节,步) 取最后状态，终态即消失', () => {
  const messages = [
    ev('step_running', A),
    ev('step_running', B),
    ev('step_done', A, '完成', 'ok'),
    ev('step_running', { sectionId: 'sec_a', sectionTitle: '1-1 认识趋势', step: 2 }),
  ]
  const live = runningSteps(messages)
  assert.equal(live.length, 2, 'sec_a 第 2 步 + sec_b 第 1 步')
  assert.equal(live[0]!.step, 1, 'Map 保序：sec_b 第 1 步在前')
  assert.equal(live[1]!.step, 2)
  assert.equal(runningSteps([]).length, 0)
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
