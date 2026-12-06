import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  agentLimits,
  agentLiveTurnView,
  agentMessageView,
  agentStreamResponse,
  agentToolEventView,
  clampAgentPayload,
  productionSectionRow,
  sendMessageRequest,
} from '../src/index'

/** 契约与写入同口径：写入上限 = 契约上限（写入侧裁剪，读取侧校验）。 */
test('教师输入上限：契约与写入请求同一常量', () => {
  assert.equal(sendMessageRequest.parse({ text: 'x'.repeat(agentLimits.userText) }).text.length, agentLimits.userText)
  assert.equal(
    sendMessageRequest.safeParse({ text: 'x'.repeat(agentLimits.userText + 1) }).success,
    false,
  )
})

test('超长教师输入写入后仍可读出（此前写入 20000、契约 2000，整段对话读不出来）', () => {
  const clamped = clampAgentPayload('user', { text: 'x'.repeat(agentLimits.userText + 500) })
  const view = agentMessageView.parse({
    id: 'msg_' + '0'.repeat(16),
    threadId: 'thr_' + '0'.repeat(16),
    seq: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    aiRunId: null,
    role: 'user',
    ...clamped,
  })
  assert.equal((view as { text: string }).text.length, agentLimits.userText)
})

test('裁剪后长度不超过上限，且截断处有省略号', () => {
  const clamped = clampAgentPayload('event', { kind: 'x', detail: 'x'.repeat(600), level: 'info' })
  assert.equal((clamped as { detail: string }).detail, 'x'.repeat(499) + '…')
})

test('event 详情按上限裁剪（写入不再各自 slice）', () => {
  const clamped = clampAgentPayload('event', { kind: 'x', detail: 'd'.repeat(900), level: 'info' })
  assert.equal((clamped as { detail: string }).detail.length, agentLimits.eventDetail)
})

test('确认卡选项：个数与文案长度都收敛到契约上限', () => {
  const clamped = clampAgentPayload('question', {
    source: 'agent',
    question: {
      text: 'q'.repeat(3000),
      options: Array.from({ length: 9 }, () => ({ label: 'l'.repeat(100), description: 'd'.repeat(500) })),
      answeredIndex: null,
    },
  })
  const question = (clamped as { question: { text: string; options: { label: string; description: string }[] } }).question
  assert.equal(question.text.length, agentLimits.questionText)
  assert.equal(question.options.length, agentLimits.optionCount)
  assert.equal(question.options[0]!.label.length, agentLimits.optionLabel)
  assert.equal(question.options[0]!.description.length, agentLimits.optionDescription)
})

test('工具事件：条数与参数摘要收敛到契约上限', () => {
  const clamped = clampAgentPayload('assistant', {
    text: 'ok',
    tools: Array.from({ length: 30 }, () => ({ name: 'get_plan', argsSummary: 'a'.repeat(400), latencyMs: 1, status: 'ok' })),
  })
  const tools = (clamped as { tools: { argsSummary: string }[] }).tools
  assert.equal(tools.length, agentLimits.toolCount)
  assert.equal(tools[0]!.argsSummary.length, agentLimits.toolArgs)
})

test('TODO 卡：标题与单项内容收敛到契约上限', () => {
  const clamped = clampAgentPayload('todo', {
    title: 't'.repeat(500),
    items: Array.from({ length: 20 }, () => ({ content: 'c'.repeat(400), status: 'pending' })),
  })
  const todo = clamped as { title: string; items: { content: string }[] }
  assert.equal(todo.title.length, agentLimits.todoTitle)
  assert.equal(todo.items.length, agentLimits.todoItemCount)
  assert.equal(todo.items[0]!.content.length, agentLimits.todoItem)
})

test('回答附言收敛到契约上限；非字符串说明归一为 null', () => {
  const clamped = clampAgentPayload('answer', {
    questionMessageId: 'msg_1',
    optionIndex: 0,
    label: 'l'.repeat(100),
    note: 'n'.repeat(2000),
  })
  const answer = clamped as { label: string; note: string }
  assert.equal(answer.label.length, agentLimits.optionLabel)
  assert.equal(answer.note.length, agentLimits.answerNote)
})

/**
 * 「进行中」状态（arch/08 §3 流式口径）：契约里必须先有 live 与 running，
 * 否则 zod strip 掉未知键——服务端发了前端也收不到。
 */
test('工具事件状态含 running（进行中的调用）', () => {
  const running = agentToolEventView.parse({
    name: 'get_plan',
    argsSummary: '',
    latencyMs: null,
    status: 'running',
  })
  assert.equal(running.status, 'running')
  assert.equal(agentToolEventView.safeParse({ ...running, status: 'done' }).success, false)
})

test('live 形状：正文/思考/工具三件套，缺一不可', () => {
  const live = agentLiveTurnView.parse({
    text: '好的，我来查方案',
    thinking: '先看课程资料',
    tools: [{ name: 'get_plan', argsSummary: '', latencyMs: null, status: 'running' }],
    updatedAt: '2026-11-30T00:00:00.000Z',
  })
  assert.equal(live.text, '好的，我来查方案')
  assert.equal(live.thinking, '先看课程资料')
  assert.equal(live.tools[0]?.status, 'running')
  // 正文/思考是累积值，超长即坏数据（写入侧已裁剪）
  assert.equal(agentLiveTurnView.safeParse({ ...live, text: 'x'.repeat(agentLimits.assistantText + 1) }).success, false)
})

test('流响应带 live：缺 live 即不合格（防止前端又收不到进行中状态）', () => {
  const live = {
    text: '好的',
    thinking: '',
    tools: [],
    updatedAt: '2026-11-30T00:00:00.000Z',
  }
  const parsed = agentStreamResponse.parse({
    messages: [],
    cursor: 0,
    agentBusy: true,
    pendingQuestionId: null,
    live,
  })
  assert.equal(parsed.live?.text, '好的')
  assert.equal(
    agentStreamResponse.safeParse({ messages: [], cursor: 0, agentBusy: true, pendingQuestionId: null }).success,
    false,
    'live 是必填字段：漏发要当场报错，而不是静默没流式效果',
  )
})

/**
 * 节级事件的语义字段：契约必须声明，否则读侧 parse 剥离未知键——服务端写了
 * 前端也看不见。旧九步事件（kind=step_* 带 step 1..9）只读兼容，照常 parse。
 */
function eventMessage(payload: Record<string, unknown>) {
  return {
    id: 'msg_' + '1'.repeat(16),
    threadId: 'thr_' + '1'.repeat(16),
    seq: 1,
    createdAt: '2026-12-05T00:00:00.000Z',
    aiRunId: null,
    role: 'event',
    ...payload,
  }
}

test('节级事件暴露 sectionId/sectionTitle；旧事件无这些键照常通过', () => {
  const parsed = agentMessageView.parse(
    eventMessage({ kind: 'section_suspended', detail: '复检拒绝', level: 'err', sectionId: 'sec_1', sectionTitle: '1-1 认识趋势' }),
  )
  assert.equal((parsed as { sectionId?: string }).sectionId, 'sec_1')
  assert.equal((parsed as { sectionTitle?: string }).sectionTitle, '1-1 认识趋势')

  const legacy = agentMessageView.parse(eventMessage({ kind: 'plan_drafted', detail: '方案已生成', level: 'ok' }))
  assert.equal((legacy as { sectionId?: string }).sectionId, undefined)
})

test('旧九步事件（kind=step_* 带 step）只读兼容：parse 通过', () => {
  const old = agentMessageView.parse(
    eventMessage({ kind: 'step_done', detail: '第 6 步「正文」完成', level: 'ok', sectionId: 'sec_1', sectionTitle: '1-1', step: 6 }),
  )
  assert.equal((old as { step?: number }).step, 6)
})

test('sectionTitle 超长写入裁剪后仍可读出（契约与写入同口径）', () => {
  const clamped = clampAgentPayload('event', {
    kind: 'section_suspended',
    detail: 'd',
    level: 'err',
    sectionTitle: 't'.repeat(agentLimits.sectionTitle + 500),
  })
  const view = agentMessageView.parse(eventMessage(clamped))
  assert.equal((view as { sectionTitle?: string }).sectionTitle?.length, agentLimits.sectionTitle)
})

/**
 * assistant 消息的节标识（arch/08 §6）：生产期逐迭代落库的气泡带 sectionTitle，
 * 前端渲染节徽标。契约必须声明（读侧 parse 否则剥离）且写入裁剪同口径。
 */
function assistantMessage(payload: Record<string, unknown>) {
  return {
    id: 'msg_' + '2'.repeat(16),
    threadId: 'thr_' + '2'.repeat(16),
    seq: 1,
    createdAt: '2026-12-06T00:00:00.000Z',
    aiRunId: 'air_' + '2'.repeat(16),
    role: 'assistant',
    text: '开始选定案例股。',
    tools: [],
    ...payload,
  }
}

test('assistant 消息暴露 sectionTitle（节徽标）；方案期消息无此键照常通过', () => {
  const parsed = agentMessageView.parse(assistantMessage({ sectionTitle: '1-1 认识趋势' }))
  assert.equal((parsed as { sectionTitle?: string }).sectionTitle, '1-1 认识趋势')

  const planMessage = agentMessageView.parse(assistantMessage({}))
  assert.equal((planMessage as { sectionTitle?: string }).sectionTitle, undefined)
})

test('assistant 的 sectionTitle 超长写入裁剪后仍可读出', () => {
  const clamped = clampAgentPayload('assistant', {
    text: 'ok',
    tools: [],
    sectionTitle: '节'.repeat(agentLimits.sectionTitle + 100),
  })
  const view = agentMessageView.parse(assistantMessage(clamped))
  assert.equal((view as { sectionTitle?: string }).sectionTitle?.length, agentLimits.sectionTitle)
})

test('看板节行：runStatus/counts/reviewVerdict 形状与枚举', () => {
  const row = productionSectionRow.parse({
    sectionId: 'sec_1',
    title: '1-1 认识趋势',
    order: 0,
    status: 'pending',
    runStatus: 'suspended',
    runAttempts: 2,
    runLastError: '三次复检拒绝',
    bodyStatus: 'draft',
    counts: { caseStocks: 2, figures: 3, widgets: 4, replayWidgets: 1, bodyChars: 1850 },
    reviewVerdict: 'needs_work',
  })
  assert.equal(row.runStatus, 'suspended')
  assert.equal(row.counts.caseStocks, 2)
  // runStatus 空值：还没进过本轮制作
  const fresh = productionSectionRow.parse({
    sectionId: 'sec_2', title: '1-2', order: 1, status: 'pending', runStatus: null,
    runAttempts: 0, runLastError: null, bodyStatus: 'none',
    counts: { caseStocks: 0, figures: 0, widgets: 0, replayWidgets: 0, bodyChars: 0 },
    reviewVerdict: null,
  })
  assert.equal(fresh.runStatus, null)
  assert.equal(productionSectionRow.safeParse({ ...row, runStatus: 'archived' }).success, false)
})
