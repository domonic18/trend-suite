import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  AIMessage,
  HumanMessage,
  SystemMessage,
  ToolMessage,
  type BaseMessage,
} from '@langchain/core/messages'
import { estimate, estimateMessage } from '@/server/agent-runtime/tokens'
import { promptText } from '@/server/prompts/catalog'
import {
  MAX_HISTORY_TOKENS,
  MIN_HISTORY_TOKENS,
  RECEIPT_MAX_CHARS,
  createSectionContextMiddleware,
  historyBudget,
  planContext,
  shortenReceipt,
} from './context-window'

/**
 * 节级上下文预算与请求级投影（arch/05 §6）：超预算才压缩、保留钉住工作集、
 * 摘要确定性（不调模型）、滞回边界、超长回执摘录首尾、中间件不写回 checkpoint。
 */

function human(id: string, text: string): HumanMessage {
  return new HumanMessage({ id, content: text })
}

function aiText(id: string, text: string): AIMessage {
  return new AIMessage({ id, content: text })
}

function toolTurn(opts: {
  tool: string
  callId: string
  receipt: string
  toolId: string
  args?: Record<string, unknown>
}): BaseMessage[] {
  return [
    new AIMessage({
      content: '',
      tool_calls: [{ name: opts.tool, args: opts.args ?? {}, id: opts.callId, type: 'tool_call' }],
    }),
    new ToolMessage({
      id: opts.toolId,
      content: opts.receipt,
      tool_call_id: opts.callId,
      name: opts.tool,
    }),
  ]
}

function tokensOf(messages: readonly BaseMessage[]): number {
  return messages.reduce((sum, message) => sum + estimateMessage(message), 0)
}

function idsOf(messages: readonly BaseMessage[]): string[] {
  return messages
    .map((message) => message.id)
    .filter((id): id is string => typeof id === 'string' && id !== 'context_digest')
}

test('historyBudget：窗口余量夹在 6k~24k，输出预留与工具定义都扣', () => {
  assert.equal(MIN_HISTORY_TOKENS, 6_000)
  assert.equal(MAX_HISTORY_TOKENS, 24_000)
  assert.equal(historyBudget(128_000, 3_000, 5_000), 24_000, '大窗口封顶 24k')
  assert.equal(historyBudget(8_000, 0, 0), 6_000, '小窗口兜底 6k')
  assert.equal(historyBudget(20_000, 0, 0), 6_000, '窗口被系统预留吃光时兜底 6k')
  assert.equal(historyBudget(60_000, 0, 0), 8_000, '中窗口按可用余量')
  assert.equal(historyBudget(40_000, 0, 0, 4_000), Math.floor(40_000 - 40_000 / 3 - 4_000), '输出预留可调')
})

test('shortenReceipt：短回执原样；长回执保留首尾与关键 id', () => {
  const short = 'ok（已落库）'
  assert.equal(shortenReceipt('write_section_draft', short), short)

  const middleOnly = '这一句只在中段出现'
  const text = `前段开头 unit_ab12cd ${'甲'.repeat(200)}${middleOnly}${'乙'.repeat(400)}图 fig_xy98zz 尾段收束`
  const out = shortenReceipt('read_source_unit', text, 200)
  assert.equal(RECEIPT_MAX_CHARS, 2_000)
  assert.ok(out.includes('read_source_unit'), '写明工具名')
  assert.ok(out.includes(String(text.length)), '写明原长度')
  assert.ok(out.includes('unit_ab12cd') && out.includes('fig_xy98zz'), '关键 id 保留')
  assert.ok(out.includes(text.slice(0, 120)), '保留开头 60%')
  assert.ok(out.includes(text.slice(-50)), '保留结尾 25%')
  assert.ok(!out.includes(middleOnly), '中段被摘掉')
  assert.ok(out.includes('回执过长'), '摘录标记')

  const noIds = shortenReceipt('write_widgets', '无标识'.repeat(300), 100)
  assert.ok(noIds.includes('无'), '无关键 id 时写「无」')
})

test('planContext：未超预算原样返回传入数组（不压缩不重建）', () => {
  const source = [human('h0', '开始'), aiText('a1', '好的'), human('h2', '继续'), aiText('a3', '完成')]
  const rawTotal = tokensOf(source)
  const plan = planContext(source, 100_000)
  assert.equal(plan.messages, source, '未压缩时就是传入数组本身')
  assert.equal(plan.digest, null)
  assert.equal(plan.droppedMessages, 0)
  assert.equal(plan.droppedGroups, 0)
  assert.equal(plan.keptGroups, 4)
  assert.equal(plan.estimatedTokens, rawTotal)
  assert.equal(plan.boundaryId, 'h0', '全保留时边界为首组')
  assert.equal(tokensOf(plan.messages), rawTotal, '无摘要时估算不变')
})

test('planContext：超预算丢最早组，折成确定性摘要（新到旧），原数组不被改', () => {
  const source: BaseMessage[] = []
  for (let index = 0; index < 6; index++) {
    source.push(human(`h${index}`, `第${index}条指示：${'教'.repeat(300)}`))
  }
  const snapshot = source.map((message) => String(message.content))
  const budget = 2_000
  assert.ok(tokensOf(source) > budget)
  const plan = planContext(source, budget)
  assert.ok(plan.droppedGroups > 0)
  assert.equal(plan.keptGroups + plan.droppedGroups, 6)
  assert.equal(plan.droppedMessages, plan.droppedGroups)
  assert.ok(plan.digest)
  assert.equal(plan.estimatedTokens, tokensOf(plan.messages), '估算与实际下发数组一致')
  assert.ok(plan.estimatedTokens <= budget, '总估算不超预算')

  const first = plan.messages[0]!
  assert.equal(first.getType(), 'human')
  assert.equal(first.id, 'context_digest')
  assert.equal(first.content, plan.digest, '首条即摘要')
  assert.ok(plan.digest.includes(`较早 ${plan.droppedMessages} 条消息的压缩摘要`))

  const keptFirst = 6 - plan.keptGroups
  const newestDropped = `第${keptFirst - 1}条`
  const oldestDropped = '第0条'
  assert.ok(plan.digest.includes(newestDropped), '摘要含最近被丢消息')
  assert.ok(plan.digest.includes(oldestDropped), '摘要含最早消息')
  assert.ok(plan.digest.indexOf(newestDropped) < plan.digest.indexOf(oldestDropped), '新到旧排序')
  assert.equal(plan.boundaryId, `h${keptFirst}`, '边界标识为首个保留组')
  assert.equal(plan.messages.at(-1), source.at(-1), '保留组消息原样引用')

  const again = planContext(source, budget)
  assert.equal(again.digest, plan.digest, '同输入摘要确定性复现')
  assert.equal(again.keptGroups, plan.keptGroups)

  assert.equal(source.length, 6, '原消息数组长度不变')
  assert.deepEqual(source.map((message) => String(message.content)), snapshot, '原消息内容不变')
})

test('planContext：钉住最近教师消息、REJECTED 评审、最近写工具与 read_skill 回执', () => {
  const source: BaseMessage[] = [
    human('h0', '早期指示'),
    ...toolTurn({ tool: 'write_figure_spec', callId: 'w1', receipt: 'ok（已落库）', toolId: 'tw1' }),
    human('h2', `填充二：${'教'.repeat(1_500)}`),
    ...toolTurn({ tool: 'read_skill', callId: 'r1', receipt: 'ok（技能正文）', toolId: 'tr1' }),
    human('h4', `填充四：${'教'.repeat(1_500)}`),
    ...toolTurn({ tool: 'submit_review', callId: 's1', receipt: 'REJECTED: 正文缺少检查清单', toolId: 'ts1' }),
    human('h6', `填充六：${'教'.repeat(1_500)}`),
    ...toolTurn({ tool: 'write_section_draft', callId: 'w2', receipt: 'ok（已落库）', toolId: 'tw2' }),
    human('h8', '最近教师消息'),
    aiText('a9', '继续'),
  ]
  // 分组：0 h0 / 1 w1 / 2 h2 / 3 r1 / 4 h4 / 5 s1 / 6 h6 / 7 w2 / 8 h8 / 9 a9
  const pinnedTokens =
    tokensOf(source.slice(4, 6)) +
    tokensOf(source.slice(7, 9)) +
    tokensOf(source.slice(10, 12)) +
    tokensOf(source.slice(12, 14))
  const budget = pinnedTokens + 600
  assert.ok(tokensOf(source) > budget * 3, '历史远超预算')
  const plan = planContext(source, budget)
  assert.ok(plan.estimatedTokens <= budget)

  const ids = idsOf(plan.messages)
  assert.deepEqual([...ids].sort(), ['a9', 'h8', 'tr1', 'ts1', 'tw2'].sort(), '只保留钉住组，其他组折进摘要')
  assert.ok(!ids.includes('tw1'), '旧写工具组不再钉住')
  assert.ok(!ids.includes('h2') && !ids.includes('h4') && !ids.includes('h6'), '大填充组被压缩')
  assert.ok(plan.digest?.includes('write_figure_spec'), '旧写工具组进摘要')
  assert.equal(plan.droppedGroups, 5)
  assert.equal(plan.keptGroups, 5)
})

test('planContext：submit_review ok 不钉住（只钉 REJECTED/REVIEW）', () => {
  const source: BaseMessage[] = [
    human('h0', '开始'),
    ...toolTurn({ tool: 'submit_review', callId: 's0', receipt: 'ok（本节已通过）', toolId: 'ts0' }),
    human('h2', `填充：${'教'.repeat(600)}`),
    human('h3', '最近教师消息'),
    aiText('a4', '收尾'),
  ]
  // 分组：0 h0 / 1 s0 / 2 h2 / 3 h3 / 4 a4（索引：h3=4，a4=5）
  const budget = tokensOf(source.slice(4, 5)) + tokensOf(source.slice(5, 6)) + 250
  const plan = planContext(source, budget)
  const ids = idsOf(plan.messages)
  assert.ok(ids.includes('h3') && ids.includes('a4'), '最近教师消息保留')
  assert.ok(!ids.includes('ts0'), 'ok 的评审组不被钉住')
  assert.ok(plan.droppedGroups >= 2)
})

test('planContext：滞回——上轮边界仍放得下就沿用，不因贪心多留而移动', () => {
  const source: BaseMessage[] = []
  for (let index = 0; index < 8; index++) {
    source.push(human(`h${index}`, `第${index}条指示：${'教'.repeat(300)}`))
  }
  const rawTotal = tokensOf(source)
  let budget = -1
  for (let candidate = 1_000; candidate < rawTotal; candidate += 10) {
    const normal = planContext(source, candidate)
    if (normal.keptGroups === 3 && normal.boundaryId === 'h5') {
      budget = candidate
      break
    }
  }
  assert.ok(budget > 0, '找到贪心保留 3 组（边界 h5）的预算')
  const withBoundary = planContext(source, budget, { previousBoundary: 'h6' })
  assert.equal(withBoundary.boundaryId, 'h6', '沿用上轮边界 h6')
  assert.equal(withBoundary.keptGroups, 2, '不因贪心滑回 h5')
  assert.ok(withBoundary.estimatedTokens <= budget)

  const missing = planContext(source, budget, { previousBoundary: 'nonexistent' })
  assert.equal(missing.boundaryId, 'h5', '边界键已不在历史里则按正常贪心')
  const tooOld = planContext(source, budget, { previousBoundary: 'h0' })
  assert.equal(tooOld.boundaryId, 'h5', '上轮边界放不下则退回正常贪心')
})

test('planContext：超长工具回执按首尾摘录投影，完整回执仍在原消息里', () => {
  const longReceipt = `开头 unit_abc123 ${'甲'.repeat(2_000)}结尾 fig_zyx987`
  const source: BaseMessage[] = [
    human('h0', '读素材'),
    ...toolTurn({ tool: 'read_source_unit', callId: 'r1', receipt: longReceipt, toolId: 'tr1' }),
  ]
  const rawTotal = tokensOf(source)
  const budget = 2_500
  assert.ok(rawTotal > budget)
  const plan = planContext(source, budget)
  assert.equal(plan.droppedGroups, 0, '不丢消息组')
  assert.equal(plan.digest, null)
  assert.ok(plan.estimatedTokens <= budget)
  assert.equal(plan.messages.length, source.length)
  const projectedTool = plan.messages[2] as ToolMessage
  assert.notEqual(projectedTool, source[2], '投影为副本')
  assert.ok(String(projectedTool.content).includes('回执过长'))
  assert.ok(String(projectedTool.content).includes('unit_abc123'))
  assert.ok(String(projectedTool.content).includes('fig_zyx987'))
  assert.equal(projectedTool.tool_call_id, 'r1')
  assert.equal((source[2] as ToolMessage).content, longReceipt, '原消息保持完整')
})

test('planContext：read_skill 回执不摘录——钉住的技能正文整段保留，其余超长回执照常摘录', () => {
  const skillReceipt = `〔技能 section-interactives〕\n${'课件规矩。'.repeat(700)}\n〔引用文件：references/quiz.md〕`
  assert.ok(skillReceipt.length > RECEIPT_MAX_CHARS, '技能正文超过普通回执摘录线')
  const source: BaseMessage[] = [
    human('h0', '写课件'),
    ...toolTurn({ tool: 'read_skill', callId: 'r1', receipt: skillReceipt, toolId: 'tr1' }),
    ...toolTurn({ tool: 'search_source_units', callId: 'q1', receipt: `命中 su_abc ${'乙'.repeat(2_000)} su_def`, toolId: 'tq1' }),
  ]
  const plan = planContext(source, tokensOf(source) - 100)
  assert.equal(plan.droppedGroups, 0, '只投影不丢组')
  assert.equal(plan.messages[2], source[2], 'read_skill 回执原样（不建副本）')
  assert.equal((plan.messages[2] as ToolMessage).content, skillReceipt, '技能正文完整')
  const other = plan.messages[4] as ToolMessage
  assert.notEqual(other, source[4], '其余超长回执照常摘录')
  assert.ok(String(other.content).includes('su_abc'))

  // 回执自身 name 缺失时按组内 tool_call 名识别 read_skill。
  const unnamed = new ToolMessage({ id: 'tr2', content: skillReceipt, tool_call_id: 'r1' })
  const source2: BaseMessage[] = [source[0]!, source[1]!, unnamed, source[3]!, source[4]!]
  const plan2 = planContext(source2, tokensOf(source2) - 100)
  assert.equal(plan2.messages[2], unnamed, '无 name 的 read_skill 回执也整段保留')
})

test('createSectionContextMiddleware：只改本次请求 messages，不写 state，打 [context] 日志', async () => {
  const middleware = createSectionContextMiddleware({ window: 6_000 })
  const messages: BaseMessage[] = []
  for (let index = 0; index < 20; index++) {
    messages.push(human(`h${index}`, `第${index}条：${'教'.repeat(400)}`))
  }
  const snapshot = messages.map((message) => String(message.content))
  const state = { messages }
  const systemMessage = new SystemMessage('你是课程生产的节级制作 Agent。section_id=sec_demo')
  const received: { messages: BaseMessage[]; state: { messages: BaseMessage[] } }[] = []
  const logged: string[] = []
  const originalLog = console.log
  console.log = (...args: unknown[]) => {
    logged.push(args.map((arg) => String(arg)).join(' '))
  }
  try {
    const request = {
      model: {} as never,
      messages,
      tools: [],
      systemMessage,
      systemPrompt: '',
      state,
    }
    const result = await middleware.wrapModelCall!(request as never, (async (req: unknown) => {
      received.push(req as (typeof received)[number])
      return 'done' as never
    }) as never)
    assert.equal(result, 'done', '透传 handler 返回值')
  } finally {
    console.log = originalLog
  }
  const projected = received.at(0)
  assert.ok(projected)
  assert.ok(projected.messages.length < messages.length, '下发消息被压缩')
  assert.ok(projected.messages.length <= 12)
  assert.equal(projected.messages[0]!.id, 'context_digest', '首条为确定性摘要')
  assert.notEqual(projected.messages, messages, '投影副本是新数组')
  assert.equal(projected.state.messages, messages, 'state 引用未被替换')
  assert.equal(messages.length, 20, '原消息数组长度不变')
  assert.deepEqual(messages.map((message) => String(message.content)), snapshot, '原消息内容不变')

  const contextLine = logged.find((line) => line.startsWith('[context]'))
  assert.ok(contextLine, '每请求打一条 [context] 日志')
  assert.ok(contextLine!.includes('lane=section id=sec_demo'), '日志带车道与 section_id（与对话车道同格式）')
  assert.ok(contextLine!.includes(`msgs=20→${projected.messages.length}`), '日志带压缩前后消息数')
  assert.ok(contextLine!.includes('budget=6000'), '日志带历史预算')
  assert.ok(/\best=\d+/.test(contextLine!), '日志带总估算')
  assert.ok(/\bdropped=\d+/.test(contextLine!), '日志带丢弃消息数')
})

test('digest 模板与 section.excerpt 模板存在且占位符齐全', () => {
  assert.ok(promptText('production.section.digestHeader', { count: '3' }).includes('3'))
  assert.ok(promptText('production.section.digestOmitted', { count: '2' }).includes('2'))
  assert.ok(estimate(promptText('production.section.digestHeader', { count: '1' })) > 0)
})
