import assert from 'node:assert/strict'
import test from 'node:test'
import type { StudentAskRequest, StudentAskResponse } from '@trend-suite/contracts'
import type { CloudClient } from '../src/host/cloud.js'
import { CoachError } from '../src/host/errors.js'
import {
  CoachAdapterError,
  buildCoachTrailer,
  coachAskIdempotencyKey,
  createCoachAdapter,
  dshFailureCode,
  extractLastUserText,
  fenceBlock,
  lastUserInput,
} from '../src/host/llm-adapter.js'
import { StudyStore } from '../src/host/study.js'
import {
  COACH_CITATIONS_FENCE,
  COACH_MODEL_ID,
  COACH_NEAREST_FENCE,
  COACH_PROVIDER_ID,
  COACH_USAGE_FENCE,
} from '../src/shared/model.js'

const ANSWERED: StudentAskResponse = {
  requestId: 'req_1',
  outcome: 'answered',
  answer: '趋势是方向。',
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

const NOT_COVERED: StudentAskResponse = {
  requestId: 'req_2',
  outcome: 'not_covered',
  answer: '',
  citations: [],
  nearest: [{ courseId: 'course-1', sectionId: '1-1', title: '趋势的定义' }],
  usage: { charged: 0, balance: 20, unit: '次' },
}

type FakeStreamStep =
  | { type: 'event'; event: Record<string, unknown> }
  | { type: 'throw'; error: Error }

function fakeCloud(steps: FakeStreamStep[], options: { hangAfter?: number } = {}) {
  const calls: StudentAskRequest[] = []
  const cloud = {
    streamAsk(
      input: StudentAskRequest,
      signal?: AbortSignal,
    ): AsyncGenerator<Record<string, unknown>> {
      calls.push(input)
      return (async function* () {
        let emitted = 0
        for (const step of steps) {
          if (step.type === 'throw') throw step.error
          emitted += 1
          yield step.event
          if (options.hangAfter !== undefined && emitted >= options.hangAfter) {
            if (signal?.aborted) throw new CoachError('aborted', 499, '请求已取消')
            await new Promise<void>((_resolve, reject) => {
              signal?.addEventListener(
                'abort',
                () => reject(new CoachError('aborted', 499, '请求已取消')),
                { once: true },
              )
            })
          }
        }
      })()
    },
  } as unknown as CloudClient
  return { cloud, calls }
}

function makeAdapter(steps: FakeStreamStep[], options?: { hangAfter?: number }) {
  const { cloud, calls } = fakeCloud(steps, options)
  const study = new StudyStore()
  return { adapter: createCoachAdapter({ cloud, study }), study, calls }
}

function userMessage(text: string, id = 'msg_1') {
  return {
    role: 'user',
    id,
    source: { kind: 'user' },
    content: [{ type: 'text', text }],
  }
}

function options(messages: unknown[], overrides: Record<string, unknown> = {}) {
  return {
    provider: COACH_PROVIDER_ID,
    model: COACH_MODEL_ID,
    messages,
    sessionId: 'ses_1',
    ...overrides,
  }
}

async function collect(stream: AsyncIterable<Record<string, unknown>>): Promise<Record<string, unknown>[]> {
  const chunks: Record<string, unknown>[] = []
  for await (const chunk of stream) chunks.push(chunk)
  return chunks
}

function streamOf(
  adapter: ReturnType<typeof createCoachAdapter>,
  input: { provider: string; model: string } & Record<string, unknown>,
) {
  return adapter.prepareCall(input.provider, input.model).then((prepared) =>
    prepared.stream(input),
  )
}

test('适配器静态面：providerInfo / listModels / resolveModel / prepareCall', async () => {
  const { adapter } = makeAdapter([])
  assert.deepEqual(adapter.providerInfo(COACH_PROVIDER_ID), { id: COACH_PROVIDER_ID, name: '趋势伴学' })
  assert.equal(adapter.providerRetryPolicy(), undefined)
  assert.equal(adapter.imageRequestPricing(), undefined)
  assert.deepEqual(
    adapter.imageRequestTarget(COACH_PROVIDER_ID, COACH_MODEL_ID, { width: 10, height: 20, bytes: 30 }),
    { width: 10, height: 20, maxImageBytes: 30, imageTargetBytes: 30 },
  )
  const models = await adapter.listModels(COACH_PROVIDER_ID)
  assert.equal(models.length, 1)
  assert.equal(models[0]?.provider, COACH_PROVIDER_ID)
  assert.equal(models[0]?.id, COACH_MODEL_ID)
  assert.equal(models[0]?.name, '趋势伴学答疑')
  assert.equal((await adapter.resolveModel(COACH_PROVIDER_ID, COACH_MODEL_ID)).id, COACH_MODEL_ID)
  const prepared = await adapter.prepareCall(COACH_PROVIDER_ID, COACH_MODEL_ID)
  assert.equal(prepared.model.id, COACH_MODEL_ID)
  assert.equal(typeof prepared.stream, 'function')
})

test('answered：流式文本增量 + 引用/额度围栏 + 记录最近引用', async () => {
  const { adapter, study, calls } = makeAdapter([
    { type: 'event', event: { type: 'citations', requestId: 'req_1', citations: ANSWERED.citations } },
    { type: 'event', event: { type: 'delta', text: '趋势' } },
    { type: 'event', event: { type: 'delta', text: '是方向。' } },
    { type: 'event', event: { type: 'done', response: ANSWERED } },
  ])
  const chunks = await collect(
    await streamOf(adapter, options([userMessage('  什么是趋势？ ')], { sessionId: 'ses_1' })),
  )
  assert.equal(calls.length, 1)
  assert.equal(calls[0]?.question, '什么是趋势？')
  assert.equal(calls[0]?.idempotencyKey, 'coach-ask:ses_1:msg_1')
  assert.equal(calls[0]?.context, undefined)

  assert.deepEqual(chunks[0], { type: 'block-start', index: 0, blockType: 'text' })
  assert.deepEqual(chunks[1], { type: 'text-delta', index: 0, text: '趋势' })
  assert.deepEqual(chunks[2], { type: 'text-delta', index: 0, text: '是方向。' })
  const trailer = chunks[3] as { type: string; text: string }
  assert.equal(trailer.type, 'text-delta')
  assert.match(trailer.text, /^\n\n/)
  assert.match(trailer.text, new RegExp('```' + COACH_CITATIONS_FENCE + '\n'))
  assert.match(trailer.text, new RegExp('```' + COACH_USAGE_FENCE + '\n'))
  const citationPayload = /\`\`\`trend-citations\n([^\n]+)\n\`\`\`/.exec(trailer.text)![1]!
  assert.deepEqual(JSON.parse(citationPayload), { citations: ANSWERED.citations })
  const usagePayload = /\`\`\`trend-usage\n([^\n]+)\n\`\`\`/.exec(trailer.text)![1]!
  assert.deepEqual(JSON.parse(usagePayload), { charged: 1, balance: 19, unit: '次' })

  const end = chunks[4] as { type: string; block: { type: string; text: string } }
  assert.equal(end.type, 'block-end')
  assert.equal(end.block.type, 'text')
  assert.equal(end.block.text, '趋势是方向。' + trailer.text)
  assert.deepEqual(chunks[5], { type: 'finish', reason: { kind: 'stop' } })
  assert.equal(chunks.length, 6)

  const lastQa = study.getState('ses_1').lastQa
  assert.equal(lastQa?.requestId, 'req_1')
  assert.equal(lastQa?.outcome, 'answered')
  assert.equal(lastQa?.citations[0]?.segmentId, 'seg_1')
  assert.equal(lastQa?.usage?.balance, 19)
  assert.equal('answer' in lastQa!, false)
})

test('上下文从前端同步的 StudyStore 带入云端请求', async () => {
  const { adapter, study, calls } = makeAdapter([
    { type: 'event', event: { type: 'done', response: NOT_COVERED } },
  ])
  study.setContext('ses_1', {
    courseId: 'course-1',
    courseTitle: '趋势的阻尼运动',
    sectionId: '1-1',
    sectionTitle: '趋势的定义',
  })
  await collect(await streamOf(adapter, options([userMessage('什么是趋势？')])))
  assert.equal(calls[0]?.context?.sectionId, '1-1')
  assert.equal(calls[0]?.context?.courseTitle, '趋势的阻尼运动')
})

test('not_covered：无正文增量时也生成文本块，附未覆盖说明、最近知识点与额度围栏', async () => {
  const { adapter } = makeAdapter([
    { type: 'event', event: { type: 'done', response: NOT_COVERED } },
  ])
  const chunks = await collect(await streamOf(adapter, options([userMessage('二叉树？')])))
  assert.deepEqual(chunks[0], { type: 'block-start', index: 0, blockType: 'text' })
  const trailer = chunks[1] as { type: string; text: string }
  assert.match(trailer.text, /课程未覆盖这个问题。/)
  assert.doesNotMatch(trailer.text, /trend-citations/)
  const nearestPayload = /\`\`\`trend-nearest\n([^\n]+)\n\`\`\`/.exec(trailer.text)![1]!
  assert.deepEqual(JSON.parse(nearestPayload), { topics: NOT_COVERED.nearest })
  assert.doesNotMatch(trailer.text, new RegExp(COACH_CITATIONS_FENCE))
  const end = chunks[2] as { type: string; block: { text: string } }
  assert.equal(end.type, 'block-end')
  assert.equal(end.block.text, trailer.text)
  assert.deepEqual(chunks[3], { type: 'finish', reason: { kind: 'stop' } })
})

test('error 事件：映射 DSH 失败码、携带 own failure 属性，并记录失败态', async () => {
  const { adapter, study } = makeAdapter([
    { type: 'event', event: { type: 'error', code: 'quota_exhausted', message: '额度不足，请充值后继续' } },
  ])
  let caught: unknown
  try {
    await collect(await streamOf(adapter, options([userMessage('什么是趋势？')])))
  } catch (error) {
    caught = error
  }
  assert.ok(caught instanceof CoachAdapterError)
  assert.equal(caught.code, 'QUOTA')
  assert.equal(caught.message, '额度不足，请充值后继续')
  const codeDescriptor = Object.getOwnPropertyDescriptor(caught, 'code')
  assert.equal(codeDescriptor !== undefined && 'value' in codeDescriptor, true)
  const failureDescriptor = Object.getOwnPropertyDescriptor(caught, 'failure')
  assert.equal(failureDescriptor !== undefined && 'value' in failureDescriptor, true)
  assert.deepEqual(caught.failure, { message: '额度不足，请充值后继续', code: 'QUOTA' })
  assert.equal(Object.isFrozen(caught.failure), true)
  const lastQa = study.getState('ses_1').lastQa
  assert.equal(lastQa?.outcome, 'error')
  assert.equal(lastQa?.errorCode, 'quota_exhausted')
})

test('云端 CoachError：映射为 DSH 失败码并记录原云端错误码', async () => {
  const { adapter, study } = makeAdapter([
    { type: 'throw', error: new CoachError('network_error', 503, '无法连接云端服务，请检查网络后重试') },
  ])
  await assert.rejects(
    streamOf(adapter, options([userMessage('什么是趋势？')])).then(collect),
    (error: unknown) => {
      assert.ok(error instanceof CoachAdapterError)
      assert.equal(error.code, 'TRANSPORT')
      assert.equal(error.failure.code, 'TRANSPORT')
      return true
    },
  )
  assert.equal(study.getState('ses_1').lastQa?.errorCode, 'network_error')
})

test('流在 done 之前结束：TRANSPORT 且记录 unknown', async () => {
  const { adapter, study } = makeAdapter([{ type: 'event', event: { type: 'delta', text: '半截' } }])
  await assert.rejects(
    streamOf(adapter, options([userMessage('什么是趋势？')])).then(collect),
    (error: unknown) => {
      assert.ok(error instanceof CoachAdapterError)
      assert.equal(error.code, 'TRANSPORT')
      return true
    },
  )
  assert.equal(study.getState('ses_1').lastQa?.errorCode, 'unknown')
})

test('调用前已中止：ABORTED，不请求云端', async () => {
  const { adapter, study, calls } = makeAdapter([])
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(
    streamOf(
      adapter,
      options([userMessage('什么是趋势？')], { signal: controller.signal }),
    ).then(collect),
    (error: unknown) => {
      assert.ok(error instanceof CoachAdapterError)
      assert.equal(error.code, 'ABORTED')
      return true
    },
  )
  assert.equal(calls.length, 0)
  assert.equal(study.getState('ses_1').lastQa?.errorCode, 'aborted')
})

test('流中中止：ABORTED 且记录 aborted', async () => {
  const { adapter, study } = makeAdapter(
    [{ type: 'event', event: { type: 'delta', text: '部分' } }],
    { hangAfter: 1 },
  )
  const controller = new AbortController()
  const stream = await streamOf(
    adapter,
    options([userMessage('什么是趋势？')], { signal: controller.signal }),
  )
  await assert.rejects(
    (async () => {
      for await (const chunk of stream) {
        if (chunk.type === 'text-delta') controller.abort()
      }
    })(),
    (error: unknown) => {
      assert.ok(error instanceof CoachAdapterError)
      assert.equal(error.code, 'ABORTED')
      return true
    },
  )
  assert.equal(study.getState('ses_1').lastQa?.errorCode, 'aborted')
})

test('非法输入：空问题、过长问题、模型标识不匹配均 INVALID_REQUEST 且不请求云端', async () => {
  const { adapter, calls } = makeAdapter([])
  await assert.rejects(
    streamOf(adapter, options([userMessage('   ')])).then(collect),
    (error: unknown) => {
      assert.ok(error instanceof CoachAdapterError)
      assert.equal(error.code, 'INVALID_REQUEST')
      return true
    },
  )
  await assert.rejects(
    streamOf(adapter, options([userMessage('问'.repeat(2001))])).then(collect),
    (error: unknown) => {
      assert.ok(error instanceof CoachAdapterError)
      assert.equal(error.code, 'INVALID_REQUEST')
      return true
    },
  )
  await assert.rejects(
    streamOf(adapter, options([userMessage('什么是趋势？')], { model: 'other-model' })).then(collect),
    (error: unknown) => {
      assert.ok(error instanceof CoachAdapterError)
      assert.equal(error.code, 'INVALID_REQUEST')
      return true
    },
  )
  await assert.rejects(
    streamOf(adapter, options([userMessage('什么是趋势？')], { provider: 'other' })).then(collect),
    (error: unknown) => {
      assert.ok(error instanceof CoachAdapterError)
      assert.equal(error.code, 'INVALID_REQUEST')
      return true
    },
  )
  assert.equal(calls.length, 0)
})

test('extractLastUserText：跳过非 user 角色与 source.kind 非 user 的控制消息，拼接文本块', () => {
  const messages = [
    { role: 'system', content: [{ type: 'text', text: '系统提示' }] },
    userMessage('旧问题', 'msg_0'),
    { role: 'assistant', content: [{ type: 'text', text: '旧回答' }] },
    {
      role: 'user',
      id: 'msg_1',
      source: { kind: 'user' },
      content: [
        { type: 'text', text: '第一段' },
        { type: 'image', attachment: {} },
        { type: 'text', text: '第二段' },
      ],
    },
    { role: 'user', id: 'ctx', source: { kind: 'todo-reminder' }, content: [{ type: 'text', text: '提醒' }] },
    { role: 'user', id: 'retry', source: { kind: 'retry' }, content: [] },
  ]
  assert.equal(extractLastUserText(messages), '第一段\n第二段')
  assert.equal(extractLastUserText([{ role: 'user', content: '  纯字符串  ' }]), '纯字符串')
  assert.equal(extractLastUserText([]), undefined)
  assert.equal(extractLastUserText([{ role: 'user', content: [{ type: 'text', text: ' ' }] }]), undefined)
  assert.equal(lastUserInput(messages)?.messageId, 'msg_1')
  assert.equal(lastUserInput([{ role: 'user', content: [{ type: 'text', text: 'x' }] }])?.messageId, undefined)
})

test('coachAskIdempotencyKey：有会话与消息 id 时稳定，否则一次性随机', () => {
  const messages = [userMessage('什么是趋势？', 'msg_1')]
  assert.equal(coachAskIdempotencyKey('ses_1', messages), 'coach-ask:ses_1:msg_1')
  assert.equal(coachAskIdempotencyKey('ses_1', messages), 'coach-ask:ses_1:msg_1')
  const noSession = coachAskIdempotencyKey(undefined, messages)
  assert.match(noSession, /^coach-ask-once:/)
  assert.notEqual(noSession, coachAskIdempotencyKey(undefined, messages))
  const noId = coachAskIdempotencyKey('ses_1', [{ role: 'user', content: [{ type: 'text', text: 'x' }] }])
  assert.match(noId, /^coach-ask-once:/)
})

test('buildCoachTrailer：三种围栏按 outcome 组合', () => {
  const noCitations: StudentAskResponse = {
    ...ANSWERED,
    citations: [],
  }
  assert.equal(
    buildCoachTrailer(noCitations),
    `\n\n\`\`\`${COACH_USAGE_FENCE}\n${JSON.stringify(noCitations.usage)}\n\`\`\``,
  )
  const bareNotFound: StudentAskResponse = { ...NOT_COVERED, nearest: [] }
  assert.equal(
    buildCoachTrailer(bareNotFound),
    `\n\n课程未覆盖这个问题。\n\n\`\`\`${COACH_USAGE_FENCE}\n${JSON.stringify(NOT_COVERED.usage)}\n\`\`\``,
  )
  const nearestTrailer = buildCoachTrailer(NOT_COVERED)
  assert.match(nearestTrailer, new RegExp('```' + COACH_NEAREST_FENCE))
  assert.match(nearestTrailer, /^课程未覆盖这个问题。/m)
  assert.equal(fenceBlock('demo', { a: 1 }), '```demo\n{"a":1}\n```')
})

test('dshFailureCode：云端错误码映射到 DSH 失败码表', () => {
  const expected: Record<string, string> = {
    aborted: 'ABORTED',
    llm_canceled: 'ABORTED',
    not_signed_in: 'ACCOUNT_SIGN_IN_REQUIRED',
    auth_expired: 'AUTH',
    device_mismatch: 'AUTH',
    invalid_cloud_base_url: 'AUTH',
    quota_exhausted: 'QUOTA',
    budget_exhausted: 'QUOTA',
    request_timeout: 'TIMEOUT',
    network_error: 'TRANSPORT',
    timeout: 'TRANSPORT',
    model_not_configured: 'INVALID_CONFIG',
    invalid_request: 'INVALID_REQUEST',
    payload_too_large: 'INVALID_REQUEST',
    invalid_response: 'INVALID_RESPONSE',
    llm_truncated: 'INVALID_RESPONSE',
    upstream_error: 'SERVER',
    upstream_500: 'SERVER',
    mystery_code: 'UNKNOWN',
  }
  for (const [cloudCode, dshCode] of Object.entries(expected)) {
    assert.equal(dshFailureCode(cloudCode), dshCode, cloudCode)
  }
})
