import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { AgentMessageView, AgentStreamResponse } from '@trend-suite/contracts'
import { createAgentStreamCore, type AgentStreamApi } from './stream-core'

/**
 * 对话流控制器（arch/08 §3）：并发逻辑的重连、游标、降级、卸载都在这里——
 * 这几处错了的表现是「对话不动了」，且不报错，最难靠肉眼发现。
 */

const encoder = new TextEncoder()

/** 喂完 chunks 就收口的流（服务端主动收口 → 控制器会重连）。 */
function streamOf(chunks: string[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
      controller.close()
    },
  })
}

/** 喂完 chunks 但保持连接不收口（正常在线的样子）。 */
function liveStreamOf(chunks: string[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
    },
  })
}

function frame(payload: AgentStreamResponse, id?: number): string {
  const head = id === undefined ? '' : `id: ${id}\n`
  return `${head}event: agent\ndata: ${JSON.stringify(payload)}\n\n`
}

function message(seq: number, text: string): AgentMessageView {
  return {
    id: `msg_${String(seq).padStart(16, '0')}`,
    threadId: 'thread_0000000000000001',
    seq,
    createdAt: '2026-11-29T00:00:00.000Z',
    aiRunId: null,
    role: 'user',
    text,
  }
}

function snapshot(partial: Partial<AgentStreamResponse> = {}): AgentStreamResponse {
  return {
    messages: [],
    cursor: 0,
    agentBusy: false,
    pendingQuestionId: null,
    ...partial,
    // live 在契约里是必填（可为 null）：展开 Partial 会把它变成可选，
    // 这里显式补回来，否则返回类型对不上。
    live: partial.live ?? null,
  }
}

async function waitFor(predicate: () => boolean, label: string, timeoutMs = 2_000): Promise<void> {
  const start = Date.now()
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error(`等待超时：${label}`)
    await new Promise((resolve) => setTimeout(resolve, 2))
  }
}

test('首帧到达即合并消息并推进游标', async () => {
  const core = createAgentStreamCore({
    courseId: 'course_1',
    phase: 'plan',
    api: {
      // 首连送一帧后保持连接（不主动收口）：否则控制器会立刻重连成死循环。
      openEvents: async () => liveStreamOf([frame(snapshot({ messages: [message(1, '你好')], cursor: 1 }), 1)]),
      poll: async () => snapshot(),
      send: async () => ({ message: message(1, 'x') }),
      answer: async () => ({ message: message(1, 'x') }),
      stop: async () => undefined,
    },
  })
  core.start()
  await waitFor(() => core.getSnapshot().messages.length === 1, '首帧到达')
  const first = core.getSnapshot().messages[0]!
  assert.equal(first.role === 'user' ? first.text : null, '你好')
  assert.equal(core.getSnapshot().lastSeq, 1)
  core.dispose()
})

test('断流后立刻重连，并带上 Last-Event-ID（游标口径：seq）', async () => {
  const opened: (number | null)[] = []
  const core = createAgentStreamCore({
    courseId: 'course_1',
    phase: 'plan',
    api: {
      openEvents: async (_courseId, _phase, lastEventId) => {
        opened.push(lastEventId)
        if (opened.length === 1) return streamOf([frame(snapshot({ messages: [message(3, 'x')], cursor: 3 }), 3)])
        return new Promise<ReadableStream<Uint8Array>>(() => {}) // 第二次连接挂住
      },
      poll: async () => snapshot(),
      send: async () => ({ message: message(1, 'x') }),
      answer: async () => ({ message: message(1, 'x') }),
      stop: async () => undefined,
    },
  })
  core.start()
  await waitFor(() => opened.length >= 2, '重连发生')
  assert.equal(opened[0], null, '首连没有续传位置')
  assert.equal(opened[1], 3, '重连按最后一帧的 id 续传')
  core.dispose()
})

test('连续失败三次后降级为轮询', async () => {
  let polls = 0
  const core = createAgentStreamCore({
    courseId: 'course_1',
    phase: 'plan',
    timing: { retryMs: 1, pollMs: 5 },
    api: {
      openEvents: async () => {
        throw new Error('连接失败')
      },
      poll: async () => {
        polls += 1
        return snapshot()
      },
      send: async () => ({ message: message(1, 'x') }),
      answer: async () => ({ message: message(1, 'x') }),
      stop: async () => undefined,
    },
  })
  core.start()
  await waitFor(() => core.getSnapshot().degraded, '降级发生')
  const afterDegrade = polls
  await waitFor(() => polls > afterDegrade, '降级后继续轮询')
  core.dispose()
})

test('卸载后不再拉取（定时器与连接都收掉）', async () => {
  let opens = 0
  let polls = 0
  const core = createAgentStreamCore({
    courseId: 'course_1',
    phase: 'plan',
    timing: { retryMs: 1, pollMs: 5 },
    api: {
      openEvents: async () => {
        opens += 1
        throw new Error('连接失败')
      },
      poll: async () => {
        polls += 1
        return snapshot()
      },
      send: async () => ({ message: message(1, 'x') }),
      answer: async () => ({ message: message(1, 'x') }),
      stop: async () => undefined,
    },
  })
  core.start()
  await waitFor(() => core.getSnapshot().degraded, '降级发生')
  core.dispose()
  const opensAtDispose = opens
  const pollsAtDispose = polls
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.equal(opens, opensAtDispose, '卸载后不再重连')
  assert.equal(polls, pollsAtDispose, '卸载后不再轮询')
})

test('卸载后可重启（严格模式 effect 挂载→卸载→再挂载）', async () => {
  let opens = 0
  const core = createAgentStreamCore({
    courseId: 'course_1',
    phase: 'plan',
    api: {
      openEvents: async () => {
        opens += 1
        return new Promise<ReadableStream<Uint8Array>>(() => {})
      },
      poll: async () => snapshot(),
      send: async () => ({ message: message(1, 'x') }),
      answer: async () => ({ message: message(1, 'x') }),
      stop: async () => undefined,
    },
  })
  core.start()
  await waitFor(() => opens >= 1, '首次连接')
  core.dispose()
  core.start()
  await waitFor(() => opens >= 2, '重启后重新连接')
  core.dispose()
})

test('发送后本地补上消息并补拉一次', async () => {
  let pulls = 0
  const core = createAgentStreamCore({
    courseId: 'course_1',
    phase: 'plan',
    api: {
      openEvents: async () => new Promise<ReadableStream<Uint8Array>>(() => {}),
      poll: async () => {
        pulls += 1
        return snapshot()
      },
      send: async () => ({ message: message(9, '在吗') }),
      answer: async () => ({ message: message(1, 'x') }),
      stop: async () => undefined,
    },
  })
  core.start()
  await core.send('在吗')
  assert.equal(core.getSnapshot().messages.length, 1)
  const sent = core.getSnapshot().messages[0]!
  assert.equal(sent.role === 'user' ? sent.text : null, '在吗')
  assert.ok(pulls >= 2, '发送后补拉一次')
  core.dispose()
})

test('回答后本地回写 answeredIndex 并清空待答卡', async () => {
  const question: AgentMessageView = {
    id: 'msg_0000000000000002',
    threadId: 'thread_0000000000000001',
    seq: 2,
    createdAt: '2026-11-29T00:00:00.000Z',
    aiRunId: null,
    role: 'question',
    question: { text: '要批准吗', options: [{ label: '批准', description: null }], answeredIndex: null },
    source: 'server',
  }
  let answered = false
  const core = createAgentStreamCore({
    courseId: 'course_1',
    phase: 'plan',
    api: {
      openEvents: async () => new Promise<ReadableStream<Uint8Array>>(() => {}),
      // 答完卡服务端就不再报待答——pendingQuestionId 归零。
      poll: async () =>
        snapshot({
          messages: answered ? [] : [question],
          cursor: 2,
          pendingQuestionId: answered ? null : question.id,
        }),
      send: async () => ({ message: message(1, 'x') }),
      answer: async () => {
        answered = true
        return {
          message: {
            id: 'msg_0000000000000003',
            threadId: 'thread_0000000000000001',
            seq: 3,
            createdAt: '2026-11-29T00:00:00.000Z',
            aiRunId: null,
            role: 'answer',
            questionMessageId: question.id,
            optionIndex: 0,
            label: '批准',
            note: null,
          },
        }
      },
      stop: async () => undefined,
    },
  })
  core.start()
  await waitFor(() => core.getSnapshot().pendingQuestionId === question.id, '待答卡到位')
  await core.answer(question.id, 0)
  const asked = core.getSnapshot().messages.find((m) => m.id === question.id)
  assert.equal(asked?.role === 'question' ? asked.question.answeredIndex : null, 0)
  assert.equal(core.getSnapshot().pendingQuestionId, null)
  core.dispose()
})

test('live 单独变化也要 emit（流式正文只改 live、不改消息）', async () => {
  // 事件流由测试自己推帧：SSE 是主通道，live 的更新就走它
  let push: ((chunk: string) => void) | null = null
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      push = (chunk) => controller.enqueue(encoder.encode(chunk))
    },
  })
  const liveFrame = (text: string): string =>
    frame(
      snapshot({
        live: {
          text,
          thinking: '想一下',
          tools: [{ name: 'get_plan', argsSummary: '', latencyMs: null, status: 'running' }],
          updatedAt: '2026-11-29T00:00:00.000Z',
        },
      }),
    )

  const core = createAgentStreamCore({
    courseId: 'course_1',
    phase: 'plan',
    api: {
      openEvents: async () => stream,
      poll: async () => snapshot(),
      send: async () => ({ message: message(1, 'x') }),
      answer: async () => ({ message: message(1, 'x') }),
      stop: async () => undefined,
    },
  })
  core.start()
  await waitFor(() => push !== null, '事件流建立')
  push!(liveFrame('好的，我'))
  await waitFor(() => core.getSnapshot().live !== null, 'live 到达')
  assert.equal(core.getSnapshot().live?.text, '好的，我')
  assert.equal(core.getSnapshot().live?.tools[0]?.status, 'running')

  // 只有 live 变了（消息一条没多）：状态也要跟着变
  push!(liveFrame('好的，我来查方案'))
  await waitFor(() => core.getSnapshot().live?.text === '好的，我来查方案', 'live 变化被 emit')
  core.dispose()
})
