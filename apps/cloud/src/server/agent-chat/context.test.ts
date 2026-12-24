import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createDeepAgent } from 'deepagents'
import { MemorySaver } from '@langchain/langgraph'
import { FakeToolCallingModel } from 'langchain'
import { AIMessage, HumanMessage, RemoveMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages'
import { REMOVE_ALL_MESSAGES } from '@langchain/langgraph'
import {
  CONTEXT_KEEP_MESSAGES,
  CONTEXT_RECEIPT_MAX_CHARS,
  CONTEXT_TRIGGER_MESSAGES,
  DEFAULT_CONTEXT_BUDGET,
  compactionUpdate,
  createContextCompactionMiddleware,
  digestOf,
  planCompaction,
} from './context'
import { estimateMessages } from '@/server/agent-runtime/tokens'

/**
 * 上下文压缩口径（arch/08 §4）：条数或估算 token 超阈值才压；丢掉的部分换成确定性
 * 摘要（教师的指示不能整段丢）；保留段按 AI+Tool 组对齐、超长回执摘录写回；
 * 压完估算 token 落回预算内；不超阈值不动状态。
 */

function teacherMessage(text: string, index: number) {
  return new HumanMessage({
    id: `m_${index}`,
    content: `教师：${text}\n\n（以上是自你上一条回复以来的新消息，请继续对话。）`,
  })
}

test('不超阈值不压：方案为 null', () => {
  const messages = Array.from({ length: CONTEXT_TRIGGER_MESSAGES }, (_, index) =>
    teacherMessage('讲讲趋势', index),
  )
  assert.equal(planCompaction(messages), null)
})

test('超阈值：丢掉最旧的部分、留最近若干条', () => {
  const messages = Array.from({ length: CONTEXT_TRIGGER_MESSAGES + 10 }, (_, index) =>
    teacherMessage(`第 ${index} 轮`, index),
  )
  const plan = planCompaction(messages)
  assert.ok(plan)
  assert.equal(plan.keep.length, CONTEXT_KEEP_MESSAGES)
  assert.equal(plan.drop.length, messages.length - CONTEXT_KEEP_MESSAGES)
  assert.equal(plan.keep[0], messages[messages.length - CONTEXT_KEEP_MESSAGES])
})

test('摘要保留教师此前的指示（去掉引擎的固定尾巴）', () => {
  const digest = digestOf([
    teacherMessage('目标是学会看趋势', 1),
    teacherMessage('目录：第一章 总论', 2),
    new AIMessage({ id: 'a1', content: '收到，我先读方案。' }),
  ])
  assert.ok(digest.includes('目标是学会看趋势'))
  assert.ok(digest.includes('目录：第一章 总论'))
  assert.ok(!digest.includes('自你上一条回复以来的新消息'), '摘要不该带引擎的固定尾巴')
})

test('摘要带工具轨迹与此前结论', () => {
  const digest = digestOf([
    new AIMessage({
      id: 'a1',
      content: '',
      tool_calls: [{ name: 'get_plan', args: {}, id: 'c1', type: 'tool_call' }],
    }),
    new ToolMessage({ id: 't1', content: '{}', tool_call_id: 'c1' }),
    new AIMessage({
      id: 'a2',
      content: '',
      tool_calls: [{ name: 'get_plan', args: {}, id: 'c2', type: 'tool_call' }],
    }),
    new AIMessage({ id: 'a3', content: '方案 v1 已生成，可以批准了。' }),
  ])
  assert.ok(digest.includes('get_plan×2'), '工具轨迹应计数')
  assert.ok(digest.includes('方案 v1 已生成'), '此前结论应保留')
})

test('教师的指示再多也只留前若干条，并说明省略了多少', () => {
  const many = Array.from({ length: 20 }, (_, index) => teacherMessage(`指示 ${index}`, index))
  const digest = digestOf(many)
  assert.ok(digest.includes('指示 0'))
  assert.ok(!digest.includes('指示 19'), '只留前若干条')
  assert.ok(/另有 \d+ 条更早的指示已省略/.test(digest), '要说明省略了多少')
})

test('压缩更新：整段换掉——REMOVE_ALL + 摘要 + 保留段', () => {
  const messages = Array.from({ length: CONTEXT_TRIGGER_MESSAGES + 10 }, (_, index) =>
    teacherMessage(`第 ${index} 轮`, index),
  )
  const plan = planCompaction(messages)
  assert.ok(plan)
  const update = compactionUpdate(plan)
  assert.ok(update[0] instanceof RemoveMessage)
  assert.equal((update[0] as RemoveMessage).id, REMOVE_ALL_MESSAGES)
  assert.ok(update[1] instanceof HumanMessage)
  assert.ok(String(update[1].content).includes('已压缩'))
  assert.equal(update.length, plan.keep.length + 2, '摘要与保留段跟在 REMOVE_ALL 之后')
  assert.equal(update[2], plan.keep[0], '保留段原样跟在摘要后')
})

test('保留段不拆开 AI 的工具调用与它的结果', () => {
  const messages: BaseMessage[] = Array.from(
    { length: CONTEXT_TRIGGER_MESSAGES },
    (_, index) => teacherMessage(`第 ${index} 轮`, index),
  )
  // 让工具结果正好落在切分点上：它的 AI 工具调用必须一并留在保留段里。
  const ai = new AIMessage({
    id: 'ai_tool',
    content: '',
    tool_calls: [{ name: 'get_plan', args: {}, id: 'call_1', type: 'tool_call' }],
  })
  const tool = new ToolMessage({ id: 'tool_1', content: '{}', tool_call_id: 'call_1' })
  const total = messages.length + 2
  messages.splice(total - CONTEXT_KEEP_MESSAGES - 1, 0, ai, tool)
  const plan = planCompaction(messages)
  assert.ok(plan)
  assert.ok(plan.keep.includes(ai), 'AI 工具调用与结果同在保留段')
  assert.ok(plan.keep.includes(tool))
  assert.ok(!plan.drop.includes(ai) && !plan.drop.includes(tool), '不能只丢一个')
})

test('中间件：未超阈值不改状态，超阈值给出压缩更新', async () => {
  const middleware = createContextCompactionMiddleware({ window: 128_000 })
  const hook = typeof middleware.beforeModel === 'function' ? middleware.beforeModel : middleware.beforeModel?.hook
  assert.ok(hook)

  const short = Array.from({ length: CONTEXT_TRIGGER_MESSAGES }, (_, index) => teacherMessage(`第 ${index} 轮`, index))
  assert.equal(await hook({ messages: short } as never, {} as never), undefined, '未超阈值不动状态')

  const long = Array.from({ length: CONTEXT_TRIGGER_MESSAGES + 10 }, (_, index) =>
    teacherMessage(`第 ${index} 轮`, index),
  )
  const update = (await hook({ messages: long } as never, {} as never)) as { messages?: BaseMessage[] } | undefined
  assert.ok(update?.messages)
  assert.ok(update.messages[0] instanceof RemoveMessage)
  assert.equal((update.messages[0] as RemoveMessage).id, REMOVE_ALL_MESSAGES)
})

test('压缩落到 checkpointer：旧消息被摘要换掉，状态与模型视图都不再无上限增长', async () => {
  const agent = createDeepAgent({
    model: new FakeToolCallingModel({ toolCalls: [[]] }),
    tools: [],
    checkpointer: new MemorySaver(),
    systemPrompt: '压缩测试',
    middleware: [createContextCompactionMiddleware({ window: 128_000 })],
  }) as unknown as {
    invoke(input: unknown, cfg: unknown): Promise<unknown>
    getState(cfg: unknown): Promise<{ values?: { messages?: BaseMessage[] } }>
  }
  const config = { configurable: { thread_id: 'chat/ctx-1' } }
  const seed = Array.from({ length: CONTEXT_TRIGGER_MESSAGES + 10 }, (_, index) =>
    new HumanMessage({ id: `seed_${index}`, content: `第 ${index} 轮` }),
  )
  await agent.invoke({ messages: seed }, config)
  const after = await agent.getState(config)
  const messages = after.values?.messages ?? []
  assert.ok(
    messages.length <= CONTEXT_KEEP_MESSAGES + 3,
    `压缩后消息条数应回落，实际 ${messages.length}`,
  )
  const digest = messages.find(
    (message) =>
      message.getType() === 'human' &&
      (message.additional_kwargs as { lc_source?: string } | undefined)?.lc_source === 'summarization',
  )
  assert.ok(digest, '状态里应留下摘要')
  assert.ok(String(digest.content).includes('第 0 轮'), '摘要应含早期教师指示')
  assert.ok(!String(digest.content).includes('第 30 轮'), '摘要只留前若干条指示')
  const reply = messages.find((message) => message.getType() === 'ai')
  assert.ok(reply, '本轮应有模型回复')
  assert.ok(!String(reply.content).includes('第 30 轮'), '模型视图里不该再有被丢掉的旧轮次')
  assert.ok(
    !('_summarizationEvent' in ((after.values ?? {}) as Record<string, unknown>)),
    '内置那套摘要中间件不应再跑（它会把历史转存进 checkpoint）',
  )
})

/** 一轮「教师问 → AI 调工具 → 回执」（回执按中文字数撑体积：每字 4 units ≈ 1.33 token）。 */
function toolRound(index: number, receiptChars: number): BaseMessage[] {
  return [
    new HumanMessage({ id: `h_${index}`, content: `第 ${index} 问` }),
    new AIMessage({
      id: `ai_${index}`,
      content: '',
      tool_calls: [{ name: 'get_plan', args: {}, id: `c_${index}`, type: 'tool_call' }],
    }),
    new ToolMessage({ id: `t_${index}`, content: '甲'.repeat(receiptChars), tool_call_id: `c_${index}`, name: 'get_plan' }),
  ]
}

test('单条巨型回执触发压缩（条数不超也压）：压完估算 token 落回预算内，最新一组的超长回执摘录写回', () => {
  const budget = DEFAULT_CONTEXT_BUDGET
  const messages: BaseMessage[] = [...toolRound(0, 50), ...toolRound(1, 30_000)]
  assert.ok(messages.length < CONTEXT_TRIGGER_MESSAGES, '前置：条数不超')
  assert.ok(estimateMessages(messages) > budget, '前置：估算超预算')
  const plan = planCompaction(messages, { budget })
  assert.ok(plan, '条数不超但 token 超预算也压')
  assert.ok(plan.estimatedTokens <= budget, `压完应落回预算内（${plan.estimatedTokens} > ${budget}）`)
  assert.ok(estimateMessages(compactionUpdate(plan).slice(1)) <= budget, '写回状态的消息总量在预算内')
  const excerpt = plan.keep.find((message) => message.getType() === 'tool' && String(message.content).includes('回执过长'))
  assert.ok(excerpt, '最新一组里的超长回执被摘录写回（不丢整组）')
  assert.ok(String(excerpt.content).length < CONTEXT_RECEIPT_MAX_CHARS, '摘录体积受上限约束')
  assert.ok(
    plan.keep.some(
      (message) => message.getType() === 'ai' && ((message as { tool_calls?: unknown[] }).tool_calls?.length ?? 0) > 0,
    ),
    '最新一组的 AI 调用仍在（不产生孤立回执）',
    )
})

test('只有一组且自身超预算：不丢只摘录，更新里没有摘要消息', () => {
  const messages: BaseMessage[] = [
    new AIMessage({
      id: 'ai_solo',
      content: '',
      tool_calls: [{ name: 'get_plan', args: {}, id: 'c_solo', type: 'tool_call' }],
    }),
    new ToolMessage({ id: 't_solo', content: '乙'.repeat(30_000), tool_call_id: 'c_solo', name: 'get_plan' }),
  ]
  const plan = planCompaction(messages, { budget: DEFAULT_CONTEXT_BUDGET })
  assert.ok(plan)
  assert.equal(plan.drop.length, 0)
  assert.equal(plan.digest, null)
  const update = compactionUpdate(plan)
  assert.equal(update.length, 3, 'REMOVE_ALL + AI + 摘录后的回执，没有摘要消息')
})

test('条数不超但总量超预算：从保留段头部整组丢，不拆 AI 调用与其回执', () => {
  const budget = DEFAULT_CONTEXT_BUDGET
  const messages = Array.from({ length: 15 }, (_, index) => toolRound(index, 2_400)).flat()
  assert.ok(messages.length < CONTEXT_TRIGGER_MESSAGES, '前置：条数不超')
  const plan = planCompaction(messages, { budget })
  assert.ok(plan)
  assert.ok(plan.drop.length > 0, '有可丢的部分')
  assert.match(plan.digest ?? '', /已压缩/)
  assert.ok(plan.estimatedTokens <= budget)
  assert.notEqual(plan.keep[0]?.getType(), 'tool', '保留段开头不是孤立回执')
  const callIds = new Set(
    plan.keep.flatMap((message) =>
      ((message as { tool_calls?: { id?: string }[] }).tool_calls ?? []).map((call) => call.id),
    ),
  )
  for (const message of plan.keep) {
    if (message.getType() === 'tool') {
      assert.ok(callIds.has((message as unknown as { tool_call_id: string }).tool_call_id), '回执的 AI 调用同在保留段')
    }
  }
  assert.ok(
    !plan.keep.some((message) => message.getType() === 'tool' && String(message.content).includes('回执过长')),
    '未超字符上限的回执不摘录',
  )
})
