import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { ToolMessage } from '@langchain/core/messages'
import { resetTestDatabase, testDatabaseUrl } from '@/server/lib/test-db'
import { query } from '@/server/lib/db'
import { createAccount } from '@/server/accounts/service'
import { createCourse } from '@/server/content/service'
import { traceWriterFor } from '@/server/observability/trace'
import { ensureCourseThread, listEventsFrom } from './repo'
import {
  consumeAgentStream,
  createIterationFlusher,
  freshBuffer,
  type AnyAgent,
  type IterationBuffer,
  type RuntimeLiveSink,
} from './runtime'

/**
 * 双车道公共运行时单测：迭代缓冲/落库序/produced/catch-flush 的机械语义
 * 在这里钉死——chat 与节级车道的行为回归另由 service/production 测试覆盖。
 */

const url = testDatabaseUrl()
if (url) process.env.DATABASE_URL = url
const skip = url ? false : '未配置 TEST_DATABASE_URL'
process.env.CREDENTIAL_ENCRYPTION_KEY = randomBytes(32).toString('base64url')

// ---------------------------------------------------------------- 假件

type FakeEvent = Record<string, unknown>

/** 脚本化假 agent：依序吐事件；explodeAfter = 已吐 N 条后抛错（模拟流中途崩）。 */
function fakeAgent(events: FakeEvent[], explodeAfter?: number): AnyAgent {
  return {
    async *streamEvents() {
      let count = 0
      for (const ev of events) {
        yield ev
        count += 1
        if (explodeAfter !== undefined && count >= explodeAfter) throw new Error('stream_boom')
      }
    },
    async getState() {
      return {}
    },
    async invoke() {
      return {}
    },
  } as unknown as AnyAgent
}

const chunkOf = (content: string, reasoning?: string): FakeEvent => ({
  event: 'on_chat_model_stream',
  data: { chunk: { content, additional_kwargs: reasoning ? { reasoning_content: reasoning } : {} } },
})
const toolStart = (callId: string, name: string): FakeEvent => ({
  event: 'on_tool_start',
  run_id: callId,
  name,
  data: { input: { product: { markdown: 'x'.repeat(10) } } },
})
const toolEnd = (callId: string, output: unknown): FakeEvent => ({
  event: 'on_tool_end',
  run_id: callId,
  data: { output },
})

function fakeLive() {
  const calls: string[] = []
  const live: RuntimeLiveSink = {
    addText: (t) => void calls.push(`text:${t}`),
    addThinking: (t) => void calls.push(`think:${t}`),
    startTool: (id) => void calls.push(`start:${id}`),
    endTool: (id, status) => void calls.push(`end:${id}:${status}`),
    tick: async () => undefined,
  }
  return { live, calls }
}

const labelOf = (name: string) => `标签:${name}`
const opOf = () => 'write' as const
const argsSummaryOf = () => '{…}'
const toolResultOf = (output: unknown) => ({ ok: true, summary: String(output) })

function collector() {
  const buffers: IterationBuffer[] = []
  return { buffers, flush: async (b: IterationBuffer) => void buffers.push(b) }
}

// ---------------------------------------------------------------- consumeAgentStream（纯内存）

test('迭代边界 flush 与产出同序：思考→正文→工具行，live 同步发布', async () => {
  const { buffers, flush } = collector()
  const { live, calls } = fakeLive()
  const { produced } = await consumeAgentStream({
    agent: fakeAgent([
      { event: 'on_chat_model_start' },
      chunkOf('', '先想想'),
      chunkOf('你好', ''),
      toolStart('c1', 'write_section_draft'),
      toolEnd('c1', '正文 10 字已落库'),
      { event: 'on_chat_model_start' },
      chunkOf('收尾', ''),
    ]),
    input: {},
    config: {},
    flush,
    live,
    argsSummaryOf,
    toolResultOf,
    labelOf,
    opOf,
  })
  assert.equal(produced, true)
  // flush 在每个迭代边界被调一次（首个边界冲的是空缓冲）+ 循环后终 flush。
  assert.equal(buffers.length, 3)
  assert.equal(buffers[0]!.text + buffers[0]!.thinking, '', '首边界 flush 的是空缓冲')
  assert.equal(buffers[0]!.tools.length, 0)
  assert.equal(buffers[1]!.thinking, '先想想')
  assert.equal(buffers[1]!.text, '你好')
  assert.equal(buffers[1]!.tools.length, 1)
  assert.equal(buffers[1]!.tools[0]!.status, 'ok')
  assert.equal(buffers[1]!.tools[0]!.resultSummary, '正文 10 字已落库')
  assert.deepEqual(buffers[1]!.tools[0]!.rawArgs, { product: { markdown: 'x'.repeat(10) } })
  assert.equal(buffers[1]!.tools[0]!.rawResult, '正文 10 字已落库')
  assert.equal(buffers[2]!.text, '收尾')
  assert.ok(calls.includes('think:先想想') && calls.includes('text:你好'))
  assert.ok(calls.includes('start:c1') && calls.includes('end:c1:ok'))
})

test('produced 三来源：正文/思考/工具调用各自算产出，空流不算', async () => {
  const run = async (events: FakeEvent[]) =>
    consumeAgentStream({
      agent: fakeAgent(events),
      input: {},
      config: {},
      flush: async () => undefined,
      live: null,
      argsSummaryOf,
      toolResultOf,
      labelOf,
      opOf,
    })
  assert.equal((await run([{ event: 'on_chat_model_start' }])).produced, false)
  assert.equal((await run([chunkOf('字', '')])).produced, true)
  assert.equal((await run([chunkOf('', '思')])).produced, true)
  assert.equal((await run([toolStart('c9', 'todo_write')])).produced, true)
})

test('流中途崩：已产出部分 best-effort flush，原错误原样上抛', async () => {
  const { buffers, flush } = collector()
  await assert.rejects(
    consumeAgentStream({
      agent: fakeAgent([{ event: 'on_chat_model_start' }, chunkOf('写了一半', '')], 2),
      input: {},
      config: {},
      flush,
      live: null,
      argsSummaryOf,
      toolResultOf,
      labelOf,
      opOf,
    }),
    /stream_boom/,
  )
  assert.equal(buffers.length, 2, '边界 flush 一次 + catch 兜底 flush 一次')
  assert.equal(buffers[1]!.text, '写了一半', '崩溃前已产出的正文不丢')
})

test('未登记 callId 的 tool_end 跳过，不炸不落行', async () => {
  const { buffers, flush } = collector()
  await consumeAgentStream({
    agent: fakeAgent([toolEnd('ghost', '无主结果'), chunkOf('正文', '')]),
    input: {},
    config: {},
    flush,
    live: null,
    argsSummaryOf,
    toolResultOf,
    labelOf,
    opOf,
  })
  assert.equal(buffers[0]!.tools.length, 0)
  assert.equal(buffers[0]!.text, '正文')
})

/** 生产口径的工具结果判定：REJECTED/FATAL 是失败，其余串算成功（ToolMessage 已拆）。 */
const laneToolResultOf = (output: unknown) =>
  typeof output === 'string' && /^(REJECTED|FATAL):/.test(output.trim())
    ? { ok: false, summary: '人话原因' }
    : { ok: true, summary: typeof output === 'string' ? output : null }

test('ToolNode 把结果包成 ToolMessage：车道判定只认 content，REJECTED 落成 err 行', async () => {
  // 生产实案：StructuredTool 的返回串被包成 status:'success' 的 ToolMessage，
  // 按对象判定会把 REJECTED 记成「工具成功」——教师看到的与熔断计数对不上。
  const { buffers, flush } = collector()
  const rejected = new ToolMessage({
    status: 'success',
    content: 'REJECTED: 参数格式错误：figures：应为 JSON 数组',
    tool_call_id: 'c2',
  })
  await consumeAgentStream({
    agent: fakeAgent([toolStart('c2', 'write_figure_spec'), toolEnd('c2', rejected)]),
    input: {},
    config: {},
    flush,
    live: null,
    argsSummaryOf,
    toolResultOf: laneToolResultOf,
    labelOf,
    opOf,
  })
  const tool = buffers[0]!.tools[0]!
  assert.equal(tool.status, 'err')
  assert.equal(tool.resultSummary, '人话原因')
  assert.equal(tool.rawResult, rejected, 'trace 留原始回执（ToolMessage 本体）')
})

test('on_tool_error 收口抛错的工具行：落成 err 并实时发布 end，不留「进行中」', async () => {
  const { buffers, flush } = collector()
  const { live, calls } = fakeLive()
  const boom = new Error('工具内部炸了')
  await consumeAgentStream({
    agent: fakeAgent([
      toolStart('c3', 'write_widgets'),
      { event: 'on_tool_error', run_id: 'c3', name: 'write_widgets', data: { error: boom } },
    ]),
    input: {},
    config: {},
    flush,
    live,
    argsSummaryOf,
    toolResultOf: (output) => ({ ok: !(output instanceof Error), summary: output instanceof Error ? output.message : null }),
    labelOf,
    opOf,
  })
  const tool = buffers[0]!.tools[0]!
  assert.equal(tool.status, 'err')
  assert.equal(tool.resultSummary, '工具内部炸了')
  assert.equal(tool.rawResult, boom)
  assert.ok(typeof tool.latencyMs === 'number')
  assert.ok(calls.includes('end:c3:err'))
})

test('onIterationStart 只在迭代边界触发（chat 车道停止检查的挂点）', async () => {
  let hits = 0
  await consumeAgentStream({
    agent: fakeAgent([{ event: 'on_chat_model_start' }, chunkOf('字', ''), { event: 'on_chat_model_start' }]),
    input: {},
    config: {},
    flush: async () => undefined,
    live: null,
    argsSummaryOf,
    toolResultOf,
    onIterationStart: async () => void (hits += 1),
    labelOf,
    opOf,
  })
  assert.equal(hits, 2)
})

// ---------------------------------------------------------------- createIterationFlusher（DB：真落库）

let threadId = ''
let courseId = ''
before(async () => {
  if (!url) return
  await resetTestDatabase()
  const teacher = await createAccount({
    username: `laoshi-rt-${randomBytes(4).toString('hex')}`,
    password: 'correct-horse',
    role: 'producer',
  })
  const course = await createCourse(teacher.id, '运行时单测课')
  courseId = course.id
  const thread = await ensureCourseThread(course.id, 'plan')
  threadId = thread!.id
})

test('flusher 落库序：思考→正文→工具行，字段按车道映射', { skip }, async () => {
  const flush = createIterationFlusher({
    threadId,
    runId: 'agentRun_rt1',
    sectionTitle: null,
    takeAiRunId: async () => null,
    labelOf,
    opOf,
  })
  const buffer = freshBuffer()
  buffer.thinking = '想一想'
  buffer.thinkingStart = 100
  buffer.thinkingEnd = 350
  buffer.text = '答复'
  buffer.tools.push({ callId: 'c1', name: 'write_section_draft', argsSummary: '{…}', status: 'ok', latencyMs: 42, resultSummary: '已落库' })
  await flush(buffer)
  const events = await listEventsFrom(threadId, 0)
  assert.deepEqual(
    events.map((e) => e.kind),
    ['thinking', 'assistant_message', 'tool_call'],
  )
  const tool = events[2]!.payload as Record<string, unknown>
  assert.equal(tool.label, '标签:write_section_draft')
  assert.equal(tool.op, 'write')
  assert.equal(tool.ok, true)
  assert.equal(tool.durationMs, 42)
  assert.equal((events[0]!.payload as { durationMs?: number }).durationMs, 250)
})

test('running 工具不落库：只落已收口的工具行', { skip }, async () => {
  const flush = createIterationFlusher({
    threadId,
    runId: 'agentRun_rt2',
    sectionTitle: null,
    takeAiRunId: async () => null,
    labelOf,
    opOf,
  })
  const buffer = freshBuffer()
  buffer.tools.push(
    { callId: 'c-running', name: 'todo_write', argsSummary: '', status: 'running', latencyMs: null, resultSummary: null },
    { callId: 'c-ok', name: 'todo_write', argsSummary: '', status: 'ok', latencyMs: 5, resultSummary: '好' },
  )
  await flush(buffer)
  const events = await listEventsFrom(threadId, 0)
  const toolCalls = events.filter((e) => e.kind === 'tool_call' && e.run_id === 'agentRun_rt2')
  assert.equal(toolCalls.length, 1)
  assert.equal((toolCalls[0]!.payload as { callId?: string }).callId, 'c-ok')
})

test('锚可空：无线程/轮次时跳过落库，不炸', { skip }, async () => {
  const flush = createIterationFlusher({
    threadId: null,
    runId: null,
    sectionTitle: null,
    takeAiRunId: async () => null,
    labelOf,
    opOf,
  })
  const buffer = freshBuffer()
  buffer.text = '无处可落'
  await flush(buffer)
})

test('recordTrace 写脱敏追踪行，且追踪异常静默降级不破坏事件落库', { skip }, async () => {
  const flushOk = createIterationFlusher({
    threadId,
    runId: 'run_trace_ok',
    sectionTitle: '第一节',
    takeAiRunId: async () => null,
    recordTrace: traceWriterFor({ threadId, runId: 'run_trace_ok', courseId, lane: 'section' }),
    labelOf,
    opOf,
  })
  const buf1 = freshBuffer()
  buf1.tools.push({
    callId: 'call_tr_1',
    name: 'write_section_draft',
    argsSummary: '10 字',
    status: 'ok',
    latencyMs: 88,
    resultSummary: '已落库',
    rawArgs: { api_key: 'sk-top-secret', markdown: '测试内容' },
    rawResult: 'Authorization: Bearer token123456',
  })
  await flushOk(buf1)

  const traces = await query<{ call_id: string; args: Record<string, unknown>; result: string | null }>(
    `SELECT call_id, args, result FROM agent_tool_traces WHERE run_id = $1`,
    ['run_trace_ok'],
  )
  assert.equal(traces.length, 1)
  assert.equal(traces[0]?.call_id, 'call_tr_1')
  assert.deepEqual(traces[0]?.args, { api_key: '[REDACTED]', markdown: '测试内容' })
  assert.equal(traces[0]?.result, 'Authorization: Bearer [REDACTED]')

  // 即使 recordTrace 抛错，后续工具事件仍正常落库且不抛异常
  const flushBroken = createIterationFlusher({
    threadId,
    runId: 'run_trace_err',
    sectionTitle: null,
    takeAiRunId: async () => null,
    recordTrace: async () => {
      throw new Error('trace_sink_down')
    },
    labelOf,
    opOf,
  })
  const buf2 = freshBuffer()
  buf2.tools.push(
    { callId: 'call_e1', name: 'get_plan', argsSummary: '', status: 'ok', latencyMs: 10, resultSummary: null },
    { callId: 'call_e2', name: 'get_materials', argsSummary: '', status: 'ok', latencyMs: 12, resultSummary: null },
  )
  await flushBroken(buf2)
  const events = await listEventsFrom(threadId, 0)
  const calls = events.filter((e) => e.run_id === 'run_trace_err' && e.kind === 'tool_call')
  assert.equal(calls.length, 2)
})
