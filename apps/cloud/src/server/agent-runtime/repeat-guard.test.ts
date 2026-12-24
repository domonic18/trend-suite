import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AIMessage, HumanMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages'
import {
  REPEAT_GUARD_THRESHOLD,
  consecutiveRepeatCount,
  createRepeatGuardMiddleware,
} from './repeat-guard'

/**
 * 重复调用护栏（arch/05 §7 第 4 关）：读 / 检索工具同参连续调用达阈值后不再执行，
 * 回软错误（不带 REJECTED / FATAL 前缀——不计熔断）；参数变化、别的工具、教师消息
 * 都断链；写 / 动作类与未登记工具不拦。
 */

function callPair(name: string, args: Record<string, unknown>, id: string): BaseMessage[] {
  return [
    new AIMessage({ id: `ai_${id}`, content: '', tool_calls: [{ name, args, id, type: 'tool_call' }] }),
    new ToolMessage({ id: `tool_${id}`, content: 'ok', tool_call_id: id }),
  ]
}

test('尾部连续相同调用计数：同工具同参数（键序无关）累加，别的工具 / 教师消息断链', () => {
  const messages: BaseMessage[] = [
    ...callPair('read_skill', { id: 'section-style' }, 'c1'),
    new HumanMessage({ id: 'h1', content: '教师：继续' }),
    ...callPair('read_skill', { id: 'section-style' }, 'c2'),
    ...callPair('read_skill', { id: 'section-style' }, 'c3'),
    // 同一份参数、键序不同 → 仍算相同
    ...callPair('search_source_units', { query: '趋势', unit: 'su_1' }, 'c4'),
    ...callPair('search_source_units', { unit: 'su_1', query: '趋势' }, 'c5'),
  ]
  assert.equal(consecutiveRepeatCount(messages, 'search_source_units', { query: '趋势', unit: 'su_1' }), 2)
  assert.equal(consecutiveRepeatCount(messages, 'read_skill', { id: 'section-style' }), 0, '尾部是别的工具')
  assert.equal(
    consecutiveRepeatCount(messages.slice(0, 2), 'read_skill', { id: 'section-style' }),
    1,
    '尾部只有这一对调用时计 1',
  )
  assert.equal(
    consecutiveRepeatCount(messages.slice(0, 3), 'read_skill', { id: 'section-style' }),
    0,
    '教师消息之后的调用不再连续',
  )
  assert.equal(consecutiveRepeatCount(messages, 'read_skill', { id: 'section-figures' }), 0, '参数不同不算相同')
})

test('一条 AI 消息里并行发多个同参调用也逐个计数', () => {
  const messages: BaseMessage[] = [
    new AIMessage({
      id: 'ai_multi',
      content: '',
      tool_calls: [
        { name: 'get_plan', args: {}, id: 'm1', type: 'tool_call' },
        { name: 'get_plan', args: {}, id: 'm2', type: 'tool_call' },
      ],
    }),
    new ToolMessage({ id: 't1', content: '{}', tool_call_id: 'm1' }),
    new ToolMessage({ id: 't2', content: '{}', tool_call_id: 'm2' }),
  ]
  assert.equal(consecutiveRepeatCount(messages, 'get_plan', {}), 2)
})

function wrapToolCallOf(middleware: ReturnType<typeof createRepeatGuardMiddleware>) {
  const hook = middleware.wrapToolCall
  assert.ok(hook)
  return hook as unknown as (request: unknown, handler: () => Promise<ToolMessage>) => Promise<ToolMessage>
}

test('中间件：连续第阈值次同参调用被拦截——不执行工具、回软错误且不带熔断前缀', async () => {
  const middleware = createRepeatGuardMiddleware({
    threshold: 3,
    message: (tool, count) => `${tool} 已连续 ${count} 次`,
  })
  const hook = wrapToolCallOf(middleware)
  let executed = 0
  const handler = async () => {
    executed += 1
    return new ToolMessage({ content: 'ok', tool_call_id: 'x' })
  }
  const history: BaseMessage[] = [...callPair('get_plan', {}, 'c1'), ...callPair('get_plan', {}, 'c2')]
  const request = { toolCall: { name: 'get_plan', args: {}, id: 'c3' }, state: { messages: history } }

  const result = await hook(request, handler)
  assert.equal(executed, 0, '达阈值不再真实执行')
  assert.equal(result.content, 'get_plan 已连续 3 次')
  assert.ok(!/^(REJECTED|FATAL|REVIEW|CANCELED):/.test(String(result.content)), '软错误不带熔断前缀')
  assert.equal(result.tool_call_id, 'c3')

  // 未达阈值（阈值 - 1 次历史）照常执行
  const short: BaseMessage[] = [...callPair('get_plan', {}, 'c1')]
  await hook({ toolCall: { name: 'get_plan', args: {}, id: 'c2' }, state: { messages: short } }, handler)
  assert.equal(executed, 1)

  // 参数变了就断链，照常执行
  await hook(
    { toolCall: { name: 'get_plan', args: { verbose: true }, id: 'c3' }, state: { messages: history } },
    handler,
  )
  assert.equal(executed, 2)
})

test('中间件：写 / 动作类与未登记工具不拦，默认阈值 8', async () => {
  const middleware = createRepeatGuardMiddleware({ message: (tool, count) => `${tool}×${count}` })
  assert.equal(REPEAT_GUARD_THRESHOLD, 8)
  const hook = wrapToolCallOf(middleware)
  let executed = 0
  const handler = async () => {
    executed += 1
    return new ToolMessage({ content: 'ok', tool_call_id: 'x' })
  }
  const repeats = (name: string): BaseMessage[] =>
    Array.from({ length: 10 }, (_, index) => callPair(name, { product: { a: 1 } }, `r${index}`)).flat()
  for (const name of ['write_section_draft', 'submit_review', 'stop_production', 'mcp_abc123_external']) {
    await hook(
      {
        toolCall: { name, args: { product: { a: 1 } }, id: 'next' },
        state: { messages: repeats(name) },
      },
      handler,
    )
  }
  assert.equal(executed, 4, '写 / 动作 / 未登记工具全部照常执行')
})

test('中间件：检索类（search）同样受护栏', async () => {
  const middleware = createRepeatGuardMiddleware({ threshold: 2, message: (tool, count) => `${tool}×${count}` })
  const hook = wrapToolCallOf(middleware)
  let executed = 0
  const handler = async () => {
    executed += 1
    return new ToolMessage({ content: 'ok', tool_call_id: 'x' })
  }
  const history: BaseMessage[] = [...callPair('search_source_units', { query: '趋势' }, 'c1')]
  const result = await hook(
    { toolCall: { name: 'search_source_units', args: { query: '趋势' }, id: 'c2' }, state: { messages: history } },
    handler,
  )
  assert.equal(executed, 0)
  assert.equal(result.content, 'search_source_units×2')
})
