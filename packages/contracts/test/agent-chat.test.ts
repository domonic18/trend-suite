import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  agentEventView,
  agentLimits,
  agentLiveToolView,
  agentLiveTurnView,
  agentStreamResponse,
  clampAgentPayload,
  productionSectionRow,
  sendMessageRequest,
} from '../src/index'

/**
 * 契约与写入同口径（arch/08 v9 §2）：事件日志是消息流唯一真相源——写入上限 =
 * 契约上限（写入侧裁剪，读取侧校验）。两边说岔时，一条超长事件会让整段对话
 * 读不出来。
 */

test('教师输入上限：契约与写入请求同一常量', () => {
  assert.equal(sendMessageRequest.parse({ text: 'x'.repeat(agentLimits.userText) }).text.length, agentLimits.userText)
  assert.equal(
    sendMessageRequest.safeParse({ text: 'x'.repeat(agentLimits.userText + 1) }).success,
    false,
  )
})

test('sendMessageRequest：wake 可省略（缺省视为要叫醒），显式 false 为只留痕', () => {
  assert.equal(sendMessageRequest.parse({ text: '开工' }).wake, undefined)
  assert.equal(sendMessageRequest.parse({ text: '开工', wake: false }).wake, false)
  assert.equal(sendMessageRequest.safeParse({ text: '开工', wake: 'no' }).success, false)
})

function eventBase(payload: Record<string, unknown>) {
  return {
    id: 'evt_' + '0'.repeat(16),
    threadId: 'thr_' + '0'.repeat(16),
    seq: 1,
    runId: null,
    createdAt: '2026-12-06T00:00:00.000Z',
    aiRunId: null,
    ...payload,
  }
}

test('超长教师输入写入后仍可读出（此前写入 20000、契约 2000，整段对话读不出来）', () => {
  const clamped = clampAgentPayload('user_message', { text: 'x'.repeat(agentLimits.userText + 500) })
  const view = agentEventView.parse(eventBase({ kind: 'user_message', ...clamped }))
  assert.equal(view.kind === 'user_message' ? view.text.length : 0, agentLimits.userText)
})

test('页面操作留痕的来源标签：存量行缺键读出 null，超长裁剪后仍可读出', () => {
  const legacy = agentEventView.parse(eventBase({ kind: 'user_message', text: '继续' }))
  assert.equal(legacy.kind === 'user_message' ? legacy.origin : 'x', null)
  const clamped = clampAgentPayload('user_message', { text: '继续', origin: 'x'.repeat(agentLimits.originLabel + 5) })
  const view = agentEventView.parse(eventBase({ kind: 'user_message', ...clamped }))
  assert.equal(
    view.kind === 'user_message' ? view.origin?.length : 0,
    agentLimits.originLabel,
  )
})

test('裁剪后长度不超过上限，且截断处有省略号', () => {
  const clamped = clampAgentPayload('note', {
    noteKind: 'plan_drafted',
    text: 'x'.repeat(600),
    level: 'info',
    sectionId: null,
    sectionTitle: null,
    retryable: false,
  })
  assert.equal((clamped as { text: string }).text, 'x'.repeat(499) + '…')
})

test('系统留痕文本按上限裁剪（写入不再各自 slice）', () => {
  const clamped = clampAgentPayload('note', {
    noteKind: 'section_failed',
    text: 'd'.repeat(900),
    level: 'err',
    sectionId: null,
    sectionTitle: null,
    retryable: false,
  })
  assert.equal((clamped as { text: string }).text.length, agentLimits.noteText)
})

test('确认卡：问题文案与选项个数、标签、说明都收敛到契约上限', () => {
  const clamped = clampAgentPayload('ask', {
    question: 'q'.repeat(3000),
    options: Array.from({ length: 9 }, () => ({ label: 'l'.repeat(100), description: 'd'.repeat(500) })),
    source: 'agent',
    sectionId: null,
    sectionTitle: null,
  })
  const ask = clamped as unknown as { question: string; options: { label: string; description: string }[] }
  assert.equal(ask.question.length, agentLimits.questionText)
  assert.equal(ask.options.length, agentLimits.optionCount)
  assert.equal(ask.options[0]!.label.length, agentLimits.optionLabel)
  assert.equal(ask.options[0]!.description.length, agentLimits.optionDescription)
})

test('确认卡推荐位：透传单项，多标时只保留第一项', () => {
  const clamped = clampAgentPayload('ask', {
    question: '审阅通过吗？',
    options: [
      { label: '通过', description: null, recommended: true },
      { label: '重做', description: null, recommended: true },
      { label: '稍后', description: null },
    ],
    source: 'server',
    sectionId: null,
    sectionTitle: null,
  })
  const ask = clamped as unknown as { options: { recommended?: boolean }[] }
  assert.equal(ask.options[0]!.recommended, true)
  assert.equal('recommended' in ask.options[1]!, false)
  assert.equal('recommended' in ask.options[2]!, false)
})

test('工具行：工序名 / 摘要 / 节标题收敛到契约上限', () => {
  const clamped = clampAgentPayload('tool_call', {
    callId: 'run_1',
    name: 'n'.repeat(200),
    label: 'l'.repeat(200),
    op: 'write',
    argsSummary: 'a'.repeat(500),
    resultSummary: 'r'.repeat(500),
    ok: true,
    durationMs: 1,
    sectionTitle: 't'.repeat(agentLimits.sectionTitle + 100),
  })
  const tool = clamped as { name: string; label: string; argsSummary: string; resultSummary: string; sectionTitle: string }
  assert.equal(tool.name.length, agentLimits.toolName)
  assert.equal(tool.label.length, agentLimits.toolLabel)
  assert.equal(tool.argsSummary.length, agentLimits.toolArgs)
  assert.equal(tool.resultSummary.length, agentLimits.toolArgs)
  assert.equal(tool.sectionTitle.length, agentLimits.sectionTitle)
})

test('执行计划：标题与清单条数、单项标签与章名分组收敛到契约上限', () => {
  const clamped = clampAgentPayload('plan', {
    title: 't'.repeat(500),
    items: Array.from({ length: 60 }, () => ({ id: 'i', label: 'c'.repeat(400), group: 'g'.repeat(400) })),
  })
  const plan = clamped as { title: string; items: { label: string; group: string | null }[] }
  assert.equal(plan.title.length, agentLimits.planTitle)
  assert.equal(plan.items.length, agentLimits.planItemCount)
  assert.equal(plan.items[0]!.label.length, agentLimits.planItemLabel)
  assert.equal(plan.items[0]!.group?.length, agentLimits.planItemLabel)
  // 分组键可省略（对话车道清单不填）可为 null；裁剪后的超长章名仍可读出。
  const legacy = agentEventView.parse(
    eventBase({ kind: 'plan', title: null, items: [{ id: 'i', label: 'c' }] }),
  )
  assert.ok(legacy.kind === 'plan')
  assert.equal(legacy.items[0]?.group, undefined)
  const clampedView = agentEventView.parse(eventBase({ kind: 'plan', ...clamped }))
  assert.ok(clampedView.kind === 'plan')
  assert.equal(clampedView.items[0]?.group?.length, agentLimits.planItemLabel)
  assert.equal(
    agentEventView.safeParse(
      eventBase({ kind: 'plan', title: null, items: [{ id: 'i', label: 'c', group: 5 }] }),
    ).success,
    false,
  )
})

test('plan_item 状态支持 pending 与 suspended（课程级总计划回退与挂起态）', () => {
  for (const state of ['pending', 'active', 'done', 'skipped', 'suspended'] as const) {
    const parsed = agentEventView.parse(
      eventBase({ kind: 'plan_item', itemId: 'section-sec_1', state }),
    )
    assert.ok(parsed.kind === 'plan_item')
    assert.equal(parsed.state, state)
  }
  assert.equal(
    agentEventView.safeParse(eventBase({ kind: 'plan_item', itemId: 'section-sec_1', state: 'blocked' })).success,
    false,
  )
})

test('回答附言收敛到契约上限；非字符串说明归一为 null', () => {
  const clamped = clampAgentPayload('answer', {
    askId: 'evt_' + '1'.repeat(16),
    optionIndex: 0,
    label: 'l'.repeat(100),
    note: 'n'.repeat(2000),
  })
  const answer = clamped as { label: string; note: string }
  assert.equal(answer.label.length, agentLimits.optionLabel)
  assert.equal(answer.note.length, agentLimits.answerNote)
})

test('在途工具行状态含 running；结束后只认 ok / err', () => {
  const running = agentLiveToolView.parse({
    callId: 'run_1',
    name: 'get_plan',
    label: '读取方案',
    op: 'read',
    argsSummary: null,
    status: 'running',
    durationMs: null,
    sectionTitle: null,
  })
  assert.equal(running.status, 'running')
  assert.equal(agentLiveToolView.safeParse({ ...running, status: 'done' }).success, false)
})

test('live 形状：正文/思考/工具三件套，缺一不可', () => {
  const live = agentLiveTurnView.parse({
    runId: null,
    text: '好的，我来查方案',
    thinking: '先看课程资料',
    tools: [
      { callId: 'run_1', name: 'get_plan', label: '读取方案', op: 'read', argsSummary: null, status: 'running', durationMs: null, sectionTitle: null },
    ],
    updatedAt: '2026-12-06T00:00:00.000Z',
  })
  assert.equal(live.text, '好的，我来查方案')
  assert.equal(live.thinking, '先看课程资料')
  assert.equal(live.tools[0]?.status, 'running')
  // 正文/思考是累积值，超长即坏数据（写入侧已裁剪）
  assert.equal(agentLiveTurnView.safeParse({ ...live, text: 'x'.repeat(agentLimits.assistantText + 1) }).success, false)
})

test('流响应带 alive / pendingAskId / live：缺字段即不合格', () => {
  const parsed = agentStreamResponse.parse({
    events: [],
    cursor: 0,
    alive: true,
    pendingAskId: null,
    live: { runId: null, text: '好的', thinking: '', tools: [], updatedAt: '2026-12-06T00:00:00.000Z' },
  })
  assert.equal(parsed.live?.text, '好的')
  assert.equal(parsed.alive, true)
  assert.equal(
    agentStreamResponse.safeParse({ events: [], cursor: 0, alive: true, pendingAskId: null }).success,
    false,
    'live 是必填字段：漏发要当场报错，而不是静默没流式效果',
  )
})

test('留痕行暴露 sectionId/sectionTitle/retryable（就地重试入口的依据）', () => {
  const parsed = agentEventView.parse(
    eventBase({
      kind: 'note',
      noteKind: 'section_suspended',
      text: '挂起待人工：收尾自检未通过。已完成的部分已保留',
      level: 'err',
      sectionId: 'sec_1',
      sectionTitle: '1-1 认识趋势',
      retryable: true,
    }),
  )
  assert.ok(parsed.kind === 'note')
  assert.equal(parsed.sectionId, 'sec_1')
  assert.equal(parsed.sectionTitle, '1-1 认识趋势')
  assert.equal(parsed.retryable, true)

  const plain = agentEventView.parse(
    eventBase({ kind: 'note', noteKind: 'plan_drafted', text: '方案已生成', level: 'ok', sectionId: null, sectionTitle: null, retryable: false }),
  )
  assert.ok(plain.kind === 'note')
  assert.equal(plain.sectionId, null)
})

test('sectionTitle 超长写入裁剪后仍可读出（契约与写入同口径）', () => {
  const clamped = clampAgentPayload('note', {
    noteKind: 'section_suspended',
    text: 'd',
    level: 'err',
    sectionTitle: 't'.repeat(agentLimits.sectionTitle + 500),
    sectionId: null,
    retryable: false,
  })
  const view = agentEventView.parse(eventBase({ kind: 'note', ...clamped }))
  assert.ok(view.kind === 'note')
  assert.equal(view.sectionTitle?.length, agentLimits.sectionTitle)
})

test('assistant 叙述暴露 sectionTitle（并行节分辨）；方案期消息无此键照常通过', () => {
  const parsed = agentEventView.parse(
    eventBase({ kind: 'assistant_message', text: '开始选定案例股。', sectionTitle: '1-1 认识趋势' }),
  )
  assert.ok(parsed.kind === 'assistant_message')
  assert.equal(parsed.sectionTitle, '1-1 认识趋势')

  const planMessage = agentEventView.parse(
    eventBase({ kind: 'assistant_message', text: '好的，我来起草方案。', sectionTitle: null }),
  )
  assert.ok(planMessage.kind === 'assistant_message')
  assert.equal(planMessage.sectionTitle, null)
})

test('轮次边界事件：run_started 带 runKind / sectionId，run_ended 带 outcome', () => {
  const started = agentEventView.parse(
    eventBase({
      kind: 'run_started',
      runKind: 'production',
      sectionId: 'sec_1',
      sectionTitle: '1-1 认识趋势',
      runId: 'run_' + '1'.repeat(16),
    }),
  )
  assert.ok(started.kind === 'run_started')
  assert.equal(started.runKind, 'production')
  const ended = agentEventView.parse(
    eventBase({ kind: 'run_ended', outcome: 'suspended', summary: '收尾自检未通过', runId: 'run_' + '1'.repeat(16) }),
  )
  assert.ok(ended.kind === 'run_ended')
  assert.equal(ended.outcome, 'suspended')
  assert.equal(agentEventView.safeParse(eventBase({ kind: 'run_ended', outcome: 'paused' })).success, false)
})

test('事件判别键封闭：未登记 kind 读不过（词表是唯一真相源）', () => {
  assert.equal(agentEventView.safeParse(eventBase({ kind: 'step_done', detail: '第 6 步' })).success, false)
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
    format: 'dsl',
    counts: { caseStocks: 2, figures: 3, widgets: 4, replayWidgets: 1, bodyChars: 1850, deckPages: 0 },
    reviewVerdict: 'needs_work',
    quality: null,
    design: null,
  })
  assert.equal(row.runStatus, 'suspended')
  assert.equal(row.counts.caseStocks, 2)
  // 质量芯片：有分数才给；复核员出错 / 未复核 → null
  assert.equal(
    productionSectionRow.safeParse({
      ...row,
      quality: {
        rubricVersion: 1, model: 'Test/m', scores: { prose: 4, teaching: 3, figures: 4, interactives: 3, grounding: 4, presentation: 4 },
        mean: 3.7, passed: true, flagged: false, reviseRounds: 0, issues: [], judgedAt: new Date().toISOString(),
      },
    }).success,
    true,
  )
  assert.equal(productionSectionRow.safeParse({ ...row, quality: { mean: 3.6 } }).success, false)
  // 存量记录（量表 ≤ v7 五维）照常过流：整条判坏会让整段看板流读不出来
  assert.equal(
    productionSectionRow.safeParse({
      ...row,
      quality: {
        rubricVersion: 7, model: 'Test/m', scores: { prose: 4, teaching: 3, figures: 4, interactives: 3, grounding: 4 },
        mean: 3.6, passed: true, flagged: false, reviseRounds: 0, issues: [], judgedAt: '2026-12-24T00:00:00.000Z',
      },
    }).success,
    true,
  )
  // runStatus 空值：还没进过本轮制作
  const fresh = productionSectionRow.parse({
    sectionId: 'sec_2', title: '1-2', order: 1, status: 'pending', runStatus: null,
    runAttempts: 0, runLastError: null, bodyStatus: 'none', format: 'dsl',
    counts: { caseStocks: 0, figures: 0, widgets: 0, replayWidgets: 0, bodyChars: 0, deckPages: 0 },
    reviewVerdict: null,
    quality: null,
    design: null,
  })
  assert.equal(fresh.runStatus, null)
  assert.equal(productionSectionRow.safeParse({ ...row, runStatus: 'archived' }).success, false)
})
