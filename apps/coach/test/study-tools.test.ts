import assert from 'node:assert/strict'
import test from 'node:test'
import type {
  StudentAskRequest,
  StudentAskResponse,
  StudentCourseListResponse,
  StudentCourseOutlineResponse,
} from '@trend-suite/contracts'
import { CoachError } from '../src/host/errors.js'
import type { CloudClient } from '../src/host/cloud.js'
import { StudyStore } from '../src/host/study.js'
import { askIdempotencyKey, createCoachTools, formatToolAnswer } from '../src/host/tools.js'

const answered: StudentAskResponse = {
  requestId: 'req_test_1',
  outcome: 'answered',
  answer: '先看高低点是否同向抬高，再看级别与回撤节奏。',
  citations: [
    {
      number: 1,
      segmentId: 'seg_1',
      label: '原片 00:08',
      courseId: 'course-1',
      sectionId: '1-1',
      sectionTitle: '趋势的定义',
    },
  ],
  nearest: [],
  usage: { charged: 1, balance: 19, unit: '次' },
}

function harness() {
  const store = new StudyStore()
  const calls: StudentAskRequest[] = []
  let failWith: CoachError | null = null
  const cloud = {
    async ask(input: StudentAskRequest): Promise<StudentAskResponse> {
      calls.push(input)
      if (failWith !== null) throw failWith
      return answered
    },
    async listCourses(): Promise<StudentCourseListResponse> {
      return {
        courses: [
          {
            id: 'course-1',
            title: '趋势的阻尼运动',
            overview: '建立可验证的趋势判断。',
            sectionCount: 2,
            completedSectionCount: 1,
            progress: 50,
            updatedAt: new Date(0).toISOString(),
          },
        ],
      }
    },
    async getCourse(): Promise<StudentCourseOutlineResponse> {
      return {
        course: {
          id: 'course-1',
          title: '趋势的阻尼运动',
          overview: null,
          updatedAt: new Date(0).toISOString(),
          chapters: [
            {
              id: 'ch1',
              title: '第一章 · 看结构',
              order: 1,
              sections: [
                { id: '1-1', title: '趋势的定义', order: 1, completed: false, positionMs: 0 },
                { id: '1-2', title: '阻尼运动的节奏', order: 2, completed: false, positionMs: 0 },
              ],
            },
          ],
        },
      }
    },
  } as unknown as CloudClient
  const tools = createCoachTools(cloud, store)
  return { store, calls, tools, setFail(error: CoachError | null) { failWith = error } }
}

test('trend_coach_ask：带上当前 session 的节上下文、返回引用与额度，并记录最近引用', async () => {
  const { store, calls, tools } = harness()
  store.setContext('ses_1', {
    courseId: 'course-1',
    courseTitle: '趋势的阻尼运动',
    sectionId: '1-1',
    sectionTitle: '趋势的定义',
  })
  const tool = tools.find((candidate) => candidate.name === 'trend_coach_ask')
  assert.ok(tool)
  assert.match(tool.description, /趋势理论课程问题/)

  const text = await tool.execute(
    { question: '  趋势和震荡怎么区分？ ' },
    {
      agent: {
        session: {
          id: 'ses_1',
          deriveMessages: () => [{ role: 'user', id: 'msg_1', source: { kind: 'user' } }],
        },
      },
      callId: 'call_1',
      signal: new AbortController().signal,
    },
  )
  assert.equal(calls.length, 1)
  assert.equal(calls[0]?.question, '趋势和震荡怎么区分？')
  assert.equal(calls[0]?.context?.sectionId, '1-1')
  assert.equal(calls[0]?.idempotencyKey, 'coach-ask:ses_1:msg_1')
  assert.match(text, /先看高低点/)
  assert.match(text, /\[1\] 《趋势的定义》 · 原片 00:08/)
  assert.match(text, /本次消耗 1 次，余额 19 次/)

  const state = store.getState('ses_1')
  assert.equal(state.lastQa?.requestId, 'req_test_1')
  assert.equal(state.lastQa?.citations[0]?.segmentId, 'seg_1')
  assert.equal('answer' in state.lastQa!, false, 'Host 只保留引用摘要，不重复缓存回答正文')

  const isolatedState = store.getState('ses_other')
  assert.deepEqual(isolatedState, {})
})

test('trend_coach_ask：session 没有打开任何节时不带上下文，仍可回答', async () => {
  const { calls, tools } = harness()
  const tool = tools.find((candidate) => candidate.name === 'trend_coach_ask')!
  await tool.execute(
    { question: '什么是趋势？' },
    { agent: { session: { id: 'ses_empty' } }, signal: new AbortController().signal },
  )
  assert.equal(calls[0]?.context, undefined)
})

test('模型把节标题当节号传回：按目录解析成真实节，不把检索范围收窄到不存在的节', async () => {
  const { store, calls, tools } = harness()
  store.setContext('ses_1', {
    courseId: 'course-1',
    courseTitle: '趋势的阻尼运动',
    sectionId: '1-1',
    sectionTitle: '趋势的定义',
  })
  const tool = tools.find((candidate) => candidate.name === 'trend_coach_ask')!
  await tool.execute(
    { question: '什么是趋势？', sectionId: '趋势的定义' },
    { agent: { session: { id: 'ses_1' } }, signal: new AbortController().signal },
  )
  assert.equal(calls[0]?.context?.sectionId, '1-1')
  assert.equal(calls[0]?.context?.sectionTitle, '趋势的定义')
})

test('模型要求查另一节：按目录解析成该节，标题跟着换', async () => {
  const { store, calls, tools } = harness()
  store.setContext('ses_1', {
    courseId: 'course-1',
    courseTitle: '趋势的阻尼运动',
    sectionId: '1-1',
    sectionTitle: '趋势的定义',
  })
  const tool = tools.find((candidate) => candidate.name === 'trend_coach_ask')!
  await tool.execute(
    { question: '阻尼运动的节奏是什么？', sectionId: '1-2' },
    { agent: { session: { id: 'ses_1' } }, signal: new AbortController().signal },
  )
  assert.equal(calls[0]?.context?.sectionId, '1-2')
  assert.equal(calls[0]?.context?.sectionTitle, '阻尼运动的节奏')
})

test('模型传的节在目录里查不到：退回整课范围，不猜节', async () => {
  const { store, calls, tools } = harness()
  store.setContext('ses_1', {
    courseId: 'course-1',
    courseTitle: '趋势的阻尼运动',
    sectionId: '1-1',
    sectionTitle: '趋势的定义',
  })
  const tool = tools.find((candidate) => candidate.name === 'trend_coach_ask')!
  await tool.execute(
    { question: '什么是趋势？', sectionId: '不存在的节' },
    { agent: { session: { id: 'ses_1' } }, signal: new AbortController().signal },
  )
  assert.equal(calls[0]?.context?.courseId, 'course-1')
  assert.equal(calls[0]?.context?.sectionId, undefined)
})

test('trend_coach_list_courses：课程导航结果含进度；不调用问答', async () => {
  const { calls, tools } = harness()
  const tool = tools.find((candidate) => candidate.name === 'trend_coach_list_courses')!
  const text = await tool.execute({}, { signal: new AbortController().signal })
  assert.match(text, /《趋势的阻尼运动》/)
  assert.match(text, /已完成 1 \/ 2 节（50%）/)
  assert.equal(calls.length, 0)
})

test('askIdempotencyKey：同一用户消息的重复调用同键，新用户消息换键', () => {
  const signal = new AbortController().signal
  const base = [
    { role: 'user', id: 'msg_1', source: { kind: 'user' } },
    { role: 'assistant', id: 'msg_a1', source: { kind: 'model', provider: 'p', model: 'm' } },
    { role: 'user', id: 'ctx_1', source: { kind: 'todo-reminder' } },
  ]
  const first = askIdempotencyKey({
    agent: { session: { id: 'ses_1', deriveMessages: () => base } },
    callId: 'call_1',
    signal,
  })
  assert.equal(first, 'coach-ask:ses_1:msg_1')

  const retried = askIdempotencyKey({
    agent: { session: { id: 'ses_1', deriveMessages: () => base } },
    callId: 'call_2',
    signal,
  })
  assert.equal(retried, first, '模型重试或新工具调用仍落在同一用户消息')

  const withRetryMarker = [
    ...base,
    { role: 'user', id: 'msg_retry', source: { kind: 'retry' } },
  ]
  assert.equal(
    askIdempotencyKey({
      agent: { session: { id: 'ses_1', deriveMessages: () => withRetryMarker } },
      callId: 'call_3',
      signal,
    }),
    first,
    '重试控制消息不更换用户消息身份',
  )

  const nextQuestion = [
    ...base,
    { role: 'user', id: 'msg_2', source: { kind: 'user' } },
  ]
  const second = askIdempotencyKey({
    agent: { session: { id: 'ses_1', deriveMessages: () => nextQuestion } },
    callId: 'call_4',
    signal,
  })
  assert.notEqual(second, first)
  assert.equal(second, 'coach-ask:ses_1:msg_2')
})

test('askIdempotencyKey：缺少会话消息历史时退回 callId，二者皆无才随机', () => {
  const signal = new AbortController().signal
  const noHistory = askIdempotencyKey({
    agent: { session: { id: 'ses_1' } },
    callId: 'call_9',
    signal,
  })
  assert.equal(noHistory, 'coach-ask-call:ses_1:call_9')
  assert.equal(
    askIdempotencyKey({ agent: { session: { id: 'ses_1' } }, callId: 'call_9', signal }),
    noHistory,
    '同一 callId 重复执行键稳定',
  )
  assert.notEqual(
    askIdempotencyKey({ agent: { session: { id: 'ses_1' } }, callId: 'call_10', signal }),
    noHistory,
  )

  const brokenHistory = askIdempotencyKey({
    agent: {
      session: {
        id: 'ses_1',
        deriveMessages: () => {
          throw new Error('not ready')
        },
      },
    },
    callId: 'call_11',
    signal,
  })
  assert.equal(brokenHistory, 'coach-ask-call:ses_1:call_11')

  const a = askIdempotencyKey({ signal })
  const b = askIdempotencyKey({ signal })
  assert.match(a, /^coach-ask-once:/)
  assert.notEqual(a, b)
})

test('空召回回复保留 not_covered 与最近知识点，不编造引用', () => {
  const text = formatToolAnswer({
    requestId: 'req_empty',
    outcome: 'not_covered',
    answer: '',
    citations: [],
    nearest: [{ courseId: 'course-1', sectionId: '1-1', title: '趋势的定义' }],
    usage: { charged: 0, balance: 20, unit: '次' },
  })
  assert.match(text, /课程未覆盖这个问题/)
  assert.match(text, /《趋势的定义》/)
  assert.match(text, /本次消耗 0 次，余额 20 次/)
  assert.doesNotMatch(text, /\[1\]/)
})

test('非法问题被工具边界拒绝，不发起云端扣费调用', async () => {
  const { calls, tools } = harness()
  const tool = tools.find((candidate) => candidate.name === 'trend_coach_ask')!
  await assert.rejects(
    tool.execute({ question: ' ' }, { signal: new AbortController().signal }),
    /question/,
  )
  assert.equal(calls.length, 0)
})

test('云端问答失败：覆盖上一次成功卡片为失败态，避免误读旧答案', async () => {
  const { store, tools, setFail } = harness()
  const tool = tools.find((candidate) => candidate.name === 'trend_coach_ask')!
  await tool.execute(
    { question: '什么是趋势？' },
    { agent: { session: { id: 'ses_fail' } }, signal: new AbortController().signal },
  )
  assert.equal(store.getState('ses_fail').lastQa?.outcome, 'answered')

  setFail(new CoachError('quota_exhausted', 409, '额度不足，请充值后继续'))
  await assert.rejects(
    tool.execute(
      { question: '再问一次' },
      { agent: { session: { id: 'ses_fail' } }, signal: new AbortController().signal },
    ),
    /额度不足/,
  )
  const failed = store.getState('ses_fail').lastQa
  assert.equal(failed?.outcome, 'error')
  assert.equal(failed?.errorCode, 'quota_exhausted')
  assert.deepEqual(failed?.citations, [])
  assert.equal(failed?.usage, undefined)
})
