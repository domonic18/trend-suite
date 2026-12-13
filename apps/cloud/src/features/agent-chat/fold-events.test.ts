import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { AgentEventView, AgentLiveTurnView } from '@trend-suite/contracts'
import { answersOf, foldEvents, hasDialogue, windowEvents, type PlanView, type RunBlock } from './fold-events'

/**
 * 渲染前折叠（arch/08 v9）：transcript 单源——runId 归块、plan ⊕ plan_item
 * 推导勾选、live 并进未收口块、note 审计不出项（只认小结卡/阶段分界两个
 * 特例）、收口语（run_ended.summary）保块，全在这里定形。
 */

let seq = 0
const threadId = 'thr_0000000000000001'
const runA = 'run_000000000000000a'
const runB = 'run_000000000000000b'

function ev(kind: AgentEventView['kind'], payload: Record<string, unknown>, runId: string | null = null): AgentEventView {
  seq += 1
  return {
    id: `evt_${String(seq).padStart(16, '0')}`,
    threadId,
    seq,
    runId,
    createdAt: `2026-12-06T10:${String(seq % 60).padStart(2, '0')}:00.000Z`,
    aiRunId: null,
    kind,
    ...payload,
  } as AgentEventView
}

function user(text: string): AgentEventView {
  return ev('user_message', { text })
}

function note(text: string, extra: Record<string, unknown> = {}): AgentEventView {
  return ev('note', { noteKind: 'plan_tweaked', text, level: 'info', sectionId: null, sectionTitle: null, retryable: false, ...extra })
}

function tool(callId: string, label: string, extra: Record<string, unknown> = {}): AgentEventView {
  return ev('tool_call', { callId, name: 'write_x', label, op: 'write', argsSummary: null, resultSummary: null, ok: true, durationMs: 1000, sectionTitle: null, ...extra }, runA)
}

function live(partial: Partial<AgentLiveTurnView> = {}): AgentLiveTurnView {
  return { runId: runA, text: '', thinking: '', tools: [], updatedAt: '2026-12-06T10:00:00.000Z', ...partial }
}

test('production 轮次归块：run_started → 待办清单 → 活动行 → 叙述 → run_ended；停止接续卡平铺', () => {
  const items = foldEvents([
    user('开始制作'),
    ev('run_started', { runKind: 'production', sectionId: 'sec_1', sectionTitle: '趋势的定义' }, runA),
    ev('plan', { title: null, items: [{ id: 'item-1', label: '选定案例股' }, { id: 'item-2', label: '撰写正文' }] }, runA),
    ev('plan_item', { itemId: 'item-1', state: 'done' }, runA),
    tool('c1', '选定案例股'),
    ev('assistant_message', { text: '本节完成。', sectionTitle: '趋势的定义' }, runA),
    ev('run_ended', { outcome: 'completed', summary: null }, runA),
    ev('ask', { question: '制作停在「趋势的定义」。接下来怎么处理？', options: [{ label: '继续制作', description: null }, { label: '先去调整内容', description: null }], source: 'server', sectionId: 'sec_1', sectionTitle: '趋势的定义' }),
  ])

  assert.deepEqual(items.map((item) => item.kind), ['user', 'run', 'ask'])
  const block = (items[1] as { block: RunBlock }).block
  assert.equal(block.sectionTitle, '趋势的定义')
  assert.equal(block.runKind, 'production')
  assert.equal(block.ended?.outcome ?? null, 'completed')
  // 块内时间序：清单（模型 todo_write 自拟，title=null）在前
  assert.deepEqual(block.entries.map((entry) => entry.kind), ['plan', 'activity', 'assistant'])
  const plan = block.entries[0]!
  assert.ok(plan.kind === 'plan')
  assert.equal(plan.plan.title, null, '清单无引擎模板标题')
  assert.deepEqual(plan.plan.items.map((item) => item.state), ['done', 'pending'])
})

test('plan 整单替换在原位，plan_item 打到最新一份清单', () => {
  const items = foldEvents([
    ev('run_started', { runKind: 'plan', sectionId: null, sectionTitle: null }, runA),
    ev('plan', { title: null, items: [{ id: 'i1', label: '读方案' }] }, runA),
    ev('plan_item', { itemId: 'i1', state: 'done' }, runA),
    ev('plan', { title: '第二版', items: [{ id: 'i2', label: '重新起草' }, { id: 'i3', label: '自检' }] }, runA),
    ev('plan_item', { itemId: 'i2', state: 'active' }, runA),
  ])
  const block = (items[0] as { block: RunBlock }).block
  const plans = block.entries.filter((entry) => entry.kind === 'plan')
  assert.equal(plans.length, 1, '同 run 的第二份清单原位替换，不另起一行')
  const plan = plans[0]!
  assert.ok(plan.kind === 'plan')
  assert.equal(plan.plan.title, '第二版')
  assert.deepEqual(plan.plan.items.map((item) => [item.label, item.state]), [
    ['重新起草', 'active'],
    ['自检', 'pending'],
  ])
})

test('live 并进未收口的同 runId 块：流式正文 + 在途行（callId 去重）', () => {
  const items = foldEvents(
    [
      ev('run_started', { runKind: 'production', sectionId: 's', sectionTitle: '甲' }, runA),
      tool('c1', '选定案例股'),
    ],
    live({
      text: '正在写正文…',
      thinking: '先想一下',
      tools: [
        { callId: 'c1', name: 'write_x', label: '选定案例股', op: 'write', argsSummary: null, status: 'ok', durationMs: 1000, sectionTitle: null },
        { callId: 'c2', name: 'write_y', label: '撰写正文', op: 'write', argsSummary: '2140 字', status: 'running', durationMs: null, sectionTitle: null },
      ],
    }),
  )
  const block = (items[0] as { block: RunBlock }).block
  assert.equal(block.liveActive, true)
  assert.equal(block.liveText, '正在写正文…')
  const rows = block.entries.filter((entry) => entry.kind === 'activity').map((entry) => (entry.kind === 'activity' ? entry.row : undefined))
  // 事件行 c1 在前；live 的 c1 已收口（去重丢弃）、c2 在途补进来；live 思考行垫后
  assert.deepEqual(rows.map((row) => [row?.callId, row?.live, row?.status]), [
    ['c1', false, 'ok'],
    [null, true, 'running'],
    ['c2', true, 'running'],
  ])
})

test('live 没有可并的块时在流尾补进行中块；收口块不吞 live', () => {
  const closed = foldEvents(
    [
      ev('run_started', { runKind: 'plan', sectionId: null, sectionTitle: null }, runA),
      tool('c1', '查看素材'),
      ev('run_ended', { outcome: 'completed', summary: null }, runA),
    ],
    live({ runId: runA, text: '新的一轮' }),
  )
  assert.deepEqual(closed.map((item) => item.kind), ['run', 'run'])
  assert.equal((closed[0] as { block: RunBlock }).block.liveActive, false)
  assert.equal((closed[1] as { block: RunBlock }).block.liveText, '新的一轮')
})

test('收口且零内容的轮次块不渲染（空回复轮不留空壳；审计 note 也不出项）', () => {
  const items = foldEvents([
    user('在吗'),
    ev('run_started', { runKind: 'plan', sectionId: null, sectionTitle: null }, runA),
    ev('run_ended', { outcome: 'completed', summary: null }, runA),
    note('本轮模型没有产出回复，可以重发消息再试。', { level: 'err', noteKind: 'empty_reply' }),
  ])
  assert.deepEqual(items.map((item) => item.kind), ['user'])
})

test('带收口语的零内容块仍渲染（run_ended.summary 是教师可见的停止/失败原因）', () => {
  const items = foldEvents([
    user('开始'),
    ev('run_started', { runKind: 'plan', sectionId: null, sectionTitle: null }, runA),
    ev('run_ended', { outcome: 'stopped', summary: '你停止了本轮回复；已发送的消息不会丢，可以重新发起。' }, runA),
  ])
  assert.deepEqual(items.map((item) => item.kind), ['user', 'run'])
  const block = (items[1] as { block: RunBlock }).block
  assert.equal(block.entries.length, 0)
  assert.equal(block.ended?.summary, '你停止了本轮回复；已发送的消息不会丢，可以重新发起。')
})

test('note 不进对话流：只认小结卡与阶段分界两个特例', () => {
  const items = foldEvents([
    note('已微调分节粒度'),
    note('方案已重新起草', { level: 'ok' }),
    note('「甲」连续 3 次未通过。已完成的部分已保留', { noteKind: 'section_suspended', level: 'err', retryable: true, sectionId: 's1', sectionTitle: '甲' }),
    note('本轮制作收尾：2/3 节完成，1 节挂起待人工。', { noteKind: 'production_completed', level: 'ok' }),
    note('方案已批准并锁定为基准版。', { noteKind: 'plan_approved', level: 'ok' }),
  ])
  assert.deepEqual(items.map((item) => item.kind), ['summary', 'divider'])
  const summary = items[0]!
  assert.ok(summary.kind === 'summary')
  assert.equal(summary.event.noteKind, 'production_completed')
  const divider = items[1]!
  assert.ok(divider.kind === 'divider')
})

test('轮内 note 不进块内容；收口语由 run_ended.summary 承载', () => {
  const items = foldEvents([
    ev('run_started', { runKind: 'plan', sectionId: null, sectionTitle: null }, runA),
    ev('assistant_message', { text: '好的。', sectionTitle: null }, runA),
    ev('note', { noteKind: 'chat_stopped', text: '教师停止了本轮', level: 'info', sectionId: null, sectionTitle: null, retryable: false }, runA),
    ev('run_ended', { outcome: 'stopped', summary: '你停止了本轮回复；已发送的消息不会丢，可以重新发起。' }, runA),
  ])
  assert.deepEqual(items.map((item) => item.kind), ['run'])
  const block = (items[0] as { block: RunBlock }).block
  assert.deepEqual(block.entries.map((entry) => entry.kind), ['assistant'])
  assert.equal(block.ended?.summary, '你停止了本轮回复；已发送的消息不会丢，可以重新发起。')
})

test('plan_approved 前插阶段分界；user/assistant 散消息平铺', () => {
  const items = foldEvents([
    user('批准吧'),
    ev('assistant_message', { text: '好的。', sectionTitle: null }),
    note('方案已批准并锁定为基准版。', { noteKind: 'plan_approved', level: 'ok' }),
  ])
  assert.deepEqual(items.map((item) => item.kind), ['user', 'assistant', 'divider'])
})

test('todo_write 不出活动行：清单卡（plan 条目）就是它的呈现，收口与 live 同口径', () => {
  const items = foldEvents(
    [
      ev('run_started', { runKind: 'production', sectionId: 's', sectionTitle: '甲' }, runA),
      ev('plan', { title: null, items: [{ id: 'i1', label: '选定案例股' }] }, runA),
      tool('c1', '更新待办清单', { name: 'todo_write', argsSummary: '6 项' }),
      tool('c2', '撰写正文', { name: 'write_section_draft', argsSummary: '2140 字' }),
    ],
    live({
      tools: [
        { callId: 'c3', name: 'todo_write', label: '更新待办清单', op: 'write', argsSummary: '6 项', status: 'running', durationMs: null, sectionTitle: null },
        { callId: 'c4', name: 'write_x', label: '生成课件', op: 'write', argsSummary: null, status: 'running', durationMs: null, sectionTitle: null },
      ],
    }),
  )
  const block = (items[0] as { block: RunBlock }).block
  assert.deepEqual(block.entries.map((entry) => entry.kind), ['plan', 'activity', 'activity'])
  const rows = block.entries.filter((entry) => entry.kind === 'activity').map((entry) => (entry.kind === 'activity' ? entry.row : undefined))
  assert.deepEqual(rows.map((row) => row?.callId), ['c2', 'c4'])
})

test('answersOf 回指锁卡；hasDialogue 识别对话', () => {
  const ask = ev('ask', { question: 'q', options: [{ label: 'A', description: null }, { label: 'B', description: null }], source: 'server', sectionId: null, sectionTitle: null }, runA)
  const answer = ev('answer', { askId: ask.id, optionIndex: 1, label: 'B', note: '再想想' }, runA)
  const index = answersOf([ask, answer])
  assert.deepEqual(index.get(ask.id), { optionIndex: 1, label: 'B', note: '再想想' })
  assert.equal(hasDialogue([ask]), true)
  assert.equal(hasDialogue([note('x')]), false)
})

test('两轮各自归块，位置随首个事件', () => {
  const items = foldEvents([
    ev('run_started', { runKind: 'plan', sectionId: null, sectionTitle: null }, runA),
    ev('assistant_message', { text: '第一轮', sectionTitle: null }, runA),
    ev('run_ended', { outcome: 'completed', summary: null }, runA),
    user('再来'),
    ev('run_started', { runKind: 'plan', sectionId: null, sectionTitle: null }, runB),
    ev('assistant_message', { text: '第二轮', sectionTitle: null }, runB),
  ])
  assert.deepEqual(items.map((item) => item.kind), ['run', 'user', 'run'])
  assert.equal((items[2] as { block: RunBlock }).block.liveActive, false)
})

test('runId=null 课程级总计划：独立成 plan-board，支持并行多 active / suspended / done', () => {
  const base = [
    note('方案已批准', { noteKind: 'plan_approved', level: 'ok' }),
    ev('plan', {
      title: null,
      items: [
        { id: 'section-s1', label: '趋势的定义' },
        { id: 'section-s2', label: '趋势的级别' },
        { id: 'section-s3', label: '回撤与止损' },
      ],
    }),
    ev('run_started', { runKind: 'production', sectionId: 's1', sectionTitle: '趋势的定义' }, runA),
    ev('plan_item', { itemId: 'section-s1', state: 'active' }),
    ev('run_started', { runKind: 'production', sectionId: 's2', sectionTitle: '趋势的级别' }, runB),
    ev('plan_item', { itemId: 'section-s2', state: 'active' }),
  ]

  const mid = foldEvents(base)
  const midBoard = mid.find((item) => item.kind === 'plan-board') as { kind: 'plan-board'; plan: PlanView }
  assert.deepEqual(
    midBoard.plan.items.map((item) => item.state),
    ['active', 'active', 'pending'],
    '并行制作中支持多节同时处于 active',
  )

  const items = foldEvents([
    ...base,
    ev('run_ended', { outcome: 'completed', summary: null }, runA),
    ev('plan_item', { itemId: 'section-s1', state: 'done' }),
    ev('run_ended', { outcome: 'suspended', summary: '连续 3 次未通过' }, runB),
    ev('plan_item', { itemId: 'section-s2', state: 'suspended' }),
  ])

  assert.deepEqual(items.map((item) => item.kind), ['divider', 'plan-board', 'run'])
  const board = items[1] as { kind: 'plan-board'; plan: PlanView; eventId: string }
  assert.equal(board.plan.title, null)
  assert.deepEqual(
    board.plan.items.map((item) => [item.id, item.label, item.state]),
    [
      ['section-s1', '趋势的定义', 'done'],
      ['section-s2', '趋势的级别', 'suspended'],
      ['section-s3', '回撤与止损', 'pending'],
    ],
  )
})

test('课程级总计划条目带章名分组：折叠透传，存量缺键归一为 null', () => {
  const items = foldEvents([
    ev('plan', {
      title: null,
      items: [
        { id: 'section-n2', label: '1. 趋势的定义', group: '第一章 认识趋势' },
        { id: 'section-n3', label: '2. 趋势的级别', group: '第一章 认识趋势' },
        { id: 'section-demo', label: '演示节' },
      ],
    }),
  ])
  const board = items[0] as { kind: 'plan-board'; plan: PlanView }
  assert.equal(board.kind, 'plan-board')
  assert.deepEqual(
    board.plan.items.map((item) => [item.label, item.group]),
    [
      ['1. 趋势的定义', '第一章 认识趋势'],
      ['2. 趋势的级别', '第一章 认识趋势'],
      ['演示节', null],
    ],
  )
})

test('新一轮制作写入新 plan(runId=null) 时原位替换总计划卡，不增第二张卡', () => {
  const firstPlan = ev('plan', {
    title: null,
    items: [
      { id: 'section-s1', label: '趋势的定义' },
      { id: 'section-s2', label: '趋势的级别' },
    ],
  })
  const items = foldEvents([
    firstPlan,
    ev('plan_item', { itemId: 'section-s1', state: 'done' }),
    ev('plan_item', { itemId: 'section-s2', state: 'suspended' }),
    ev('run_started', { runKind: 'production', sectionId: 's1', sectionTitle: '趋势的定义' }, runA),
    tool('c1', '撰写正文'),
    ev('run_ended', { outcome: 'completed', summary: null }, runA),
    // 重试轮：新 plan 覆盖旧总计划并同步补回已完成节 done
    ev('plan', {
      title: null,
      items: [
        { id: 'section-s1', label: '趋势的定义' },
        { id: 'section-s2', label: '趋势的级别' },
      ],
    }),
    ev('plan_item', { itemId: 'section-s1', state: 'done' }),
    ev('plan_item', { itemId: 'section-s2', state: 'active' }),
  ])

  const boards = items.filter((item) => item.kind === 'plan-board')
  assert.equal(boards.length, 1, '全流仅一张总计划卡')
  assert.equal(items[0]?.kind, 'plan-board', '原位保持在首次制作开始处')
  const board = boards[0] as { kind: 'plan-board'; plan: PlanView; eventId: string }
  assert.equal(board.eventId, firstPlan.id, '原位替换复用首卡 key')
  assert.deepEqual(
    board.plan.items.map((item) => [item.id, item.state]),
    [
      ['section-s1', 'done'],
      ['section-s2', 'active'],
    ],
  )
})

test('windowEvents 截断长对话时钉住窗口外的课程级总计划与全部进度事件', () => {
  const events: AgentEventView[] = [
    user('开始'),
    ev('plan', {
      title: null,
      items: [
        { id: 'section-s1', label: '第一节' },
        { id: 'section-s2', label: '第二节' },
        { id: 'section-s3', label: '第三节' },
      ],
    }),
    ev('plan_item', { itemId: 'section-s1', state: 'done' }),
    ev('plan_item', { itemId: 'section-s2', state: 'done' }),
  ]
  // 插入 200 条普通工具事件，把早期总计划挤出 120 窗口
  for (let i = 0; i < 200; i += 1) {
    events.push(tool(`c_${i}`, '撰写正文'))
  }
  events.push(ev('plan_item', { itemId: 'section-s3', state: 'active' }))

  const { events: windowed, hiddenCount } = windowEvents(events, 120)
  // 总计 205 条；前 85 条中有 3 条课程级计划事件被钉住，剩余 82 条真正隐藏
  assert.equal(hiddenCount, 82)
  assert.equal(windowed.length, 123)

  const folded = foldEvents(windowed)
  const board = folded.find((item) => item.kind === 'plan-board') as
    | { kind: 'plan-board'; plan: PlanView }
    | undefined
  assert.ok(board, '超窗后总计划卡仍存在')
  assert.deepEqual(
    board.plan.items.map((item) => [item.id, item.state]),
    [
      ['section-s1', 'done'],
      ['section-s2', 'done'],
      ['section-s3', 'active'],
    ],
  )
})
