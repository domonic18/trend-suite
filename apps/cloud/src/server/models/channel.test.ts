import { before, after, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { resetTestDatabase, testDatabaseUrl } from '@/server/lib/test-db'
import { query, queryOne } from '@/server/lib/db'
import { newId } from '@/server/lib/ids'

/**
 * 通道单测（SP4 落产面）：主失败 → 冷却 → 备顶上（两条 ai_run）；
 * 预算触线 → 调用前硬停。AI_TOKEN_BUDGET_DAILY 在首个 getEnv() 调用前注入
 * （env 缓存一次），ledger 侧在 assertProducerBudget 调用时读取——动态 import 保持。
 */

const url = testDatabaseUrl()
if (url) process.env.DATABASE_URL = url
const skip = url ? false : '未配置 TEST_DATABASE_URL'

process.env.CREDENTIAL_ENCRYPTION_KEY = randomBytes(32).toString('base64url')
process.env.MEDIA_STORAGE = 'local'
process.env.AI_TOKEN_BUDGET_DAILY = '500'

const { TrendChatModel, resolveTaskCandidates } = await import('./channel')
const { LlmError } = await import('@/server/llm/errors')
const { assertProducerBudget } = await import('@/server/llm/ledger')
const { createModelEntry, updateTaskBinding } = await import('@/server/models/service')
const { AIMessage, HumanMessage, SystemMessage } = await import('@langchain/core/messages')
type ChatGenerationChunk = import('@langchain/core/outputs').ChatGenerationChunk
type CallbackManagerForLLMRun = import('@langchain/core/callbacks/manager').CallbackManagerForLLMRun
type AiChunk = import('@langchain/core/messages').AIMessageChunk<
  import('@langchain/core/messages').StandardMessageStructure
>

/** 分片里的消息一定是 AIMessageChunk（通道只产 AI 分片），取专有字段时先收窄。 */
function aiOf(chunk: ChatGenerationChunk): AiChunk {
  return chunk.message as unknown as AiChunk
}

const TASK = 'content.case_stocks'

type TestServer = {
  url: string
  hitCount: () => number
  close: () => Promise<void>
}

function startServer(handler: (body: Record<string, unknown>, res: ServerResponse) => void): Promise<TestServer> {
  let hits = 0
  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let raw = ''
    req.on('data', (chunk: Buffer) => {
      raw += chunk.toString('utf8')
    })
    req.on('end', () => {
      hits += 1
      handler(raw.length > 0 ? (JSON.parse(raw) as Record<string, unknown>) : {}, res)
    })
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      resolve({
        url: `http://127.0.0.1:${port}`,
        hitCount: () => hits,
        close: () =>
          new Promise((resolveClose, rejectClose) => {
            server.closeAllConnections()
            server.close((err) => (err ? rejectClose(err) : resolveClose()))
          }),
      })
    })
  })
}

async function okServer(text: string): Promise<TestServer> {
  return startServer((_body, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(
      JSON.stringify({
        choices: [{ message: { content: text } }],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      }),
    )
  })
}

async function deadServer(): Promise<TestServer> {
  return startServer((_body, res) => {
    res.writeHead(500, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: { message: 'boom' } }))
  })
}

/** 上游 SSE 事件流（openai 协议）：思考 → 正文 → 工具参数 → 用量。 */
async function sseServer(frames: string[]): Promise<TestServer> {
  return startServer((_body, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    for (const frame of frames) res.write(frame)
    res.end()
  })
}

before(async () => {
  if (url) await resetTestDatabase()
})

after(async () => {
  // 进程退出前释放（budget 用例之后无其他用例）
})

test('主备切换：主失败冷却、备顶上，两条 ai_run 一败一成', { skip }, async () => {
  const bad = await deadServer()
  const good = await okServer('备模型答复')
  const primary = await createModelEntry({
    name: '主模型',
    purposes: ['llm'],
    provider: 'Test',
    protocol: 'openai',
    model: 'primary-model',
    baseUrl: bad.url,
    apiKey: 'sk-primary',
  })
  const backup = await createModelEntry({
    name: '备模型',
    purposes: ['llm'],
    provider: 'Test',
    protocol: 'openai',
    model: 'backup-model',
    baseUrl: good.url,
    apiKey: 'sk-backup',
  })
  await updateTaskBinding({ task: TASK, primaryModelId: primary.id, backupModelId: backup.id })

  // 候选顺序 = 主 → 备
  const candidates = await resolveTaskCandidates(TASK, 'llm')
  assert.deepEqual(candidates.map((c) => c.modelId), [primary.id, backup.id])

  const model = new TrendChatModel({ task: TASK, purpose: 'llm', refType: 'unit_test', refId: 'failover' })
  const message = await model.invoke([new SystemMessage('系统'), new HumanMessage('你好')])
  assert.ok(message instanceof AIMessage)
  assert.equal(message.content, '备模型答复')
  assert.equal(good.hitCount(), 1)
  assert.equal(bad.hitCount(), 1)

  const runs = await query<{ status: string; model_id: string }>(
    `SELECT status, model_id FROM ai_runs WHERE ref_id = 'failover' ORDER BY created_at`,
  )
  assert.deepEqual(runs, [
    { status: 'failed', model_id: primary.id },
    { status: 'succeeded', model_id: backup.id },
  ])
  const usage = await query<{ run_id: string }>(
    `SELECT e.run_id FROM ai_usage_events e JOIN ai_runs r ON r.id = e.run_id WHERE r.ref_id = 'failover'`,
  )
  assert.equal(usage.length, 1, '只有成功的调用记用量')

  // 主模型进入冷却：再次解析只剩备
  const cooledRow = await queryOne<{ cooldown_until: Date | null }>(
    `SELECT cooldown_until FROM ai_models WHERE id = $1`,
    [primary.id],
  )
  assert.ok(cooledRow?.cooldown_until, '主模型被置冷却')
  const cooled = await resolveTaskCandidates(TASK, 'llm')
  assert.deepEqual(cooled.map((c) => c.modelId), [backup.id])

  await bad.close()
  await good.close()
})

/** 记录 token 事件的假 runManager：模型侧每吐一片都要调它（事件由此发出）。 */
function fakeRunManager(tokens: string[]): CallbackManagerForLLMRun {
  return {
    handleLLMNewToken: async (token: string) => {
      tokens.push(token)
    },
  } as unknown as CallbackManagerForLLMRun
}

/**
 * 流式通道（arch/08 §3）：界面能逐字出内容，靠的是这条链——
 * 上游 SSE → 分片 → **每片都发 token 事件** → 引擎收 on_chat_model_stream。
 *
 * 少发 token 事件是最隐蔽的一种坏：不报错，界面却仍然整段蹦出。
 */
test('流式通道：逐片吐出正文/工具参数，每片都发 token 事件，末片带用量', { skip }, async () => {
  const upstream = await sseServer([
    'data: {"choices":[{"delta":{"reasoning_content":"先想想"}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"好的"}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"，我来查方案"}}]}\n\n',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"get_plan","arguments":""}}]}}]}\n\n',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{\\"courseId\\":\\"c1\\"}"}}]}}]}\n\n',
    'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":7,"completion_tokens":11}}\n\n',
    'data: [DONE]\n\n',
  ])
  try {
    const entry = await createModelEntry({
      name: '流式模型',
      purposes: ['llm'],
      provider: 'Test',
      protocol: 'openai',
      model: 'stream-model',
      baseUrl: upstream.url,
      apiKey: 'sk-stream',
    })
    await updateTaskBinding({ task: TASK, primaryModelId: entry.id, backupModelId: null })

    const model = new TrendChatModel({
      task: TASK,
      purpose: 'llm',
      refType: 'unit_test',
      refId: 'stream_case',
      streaming: true,
    })
    const tokens: string[] = []

    const chunks: ChatGenerationChunk[] = []
    for await (const chunk of model._streamResponseChunks(
      [new HumanMessage('你好')],
      {},
      fakeRunManager(tokens),
    )) {
      chunks.push(chunk)
    }

    // 正文逐片到达（不是一次性整段）
    assert.deepEqual(
      chunks.map((chunk) => chunk.text).filter((text) => text.length > 0),
      ['好的', '，我来查方案'],
    )
    // 工具调用被还原成 langchain 的 tool_call_chunks
    const toolChunks = chunks.flatMap((chunk) => aiOf(chunk).tool_call_chunks ?? [])
    assert.equal(toolChunks[0]?.name, 'get_plan')
    assert.equal(toolChunks[0]?.id, 'call_1')
    assert.equal(toolChunks.map((part) => part.args).join(''), '{"courseId":"c1"}')
    // 思考分片走 additional_kwargs.reasoning_content
    const thinking = chunks
      .map((chunk) => aiOf(chunk).additional_kwargs?.reasoning_content)
      .filter((value): value is string => typeof value === 'string')
      .join('')
    assert.equal(thinking, '先想想')
    // 每片都发 token 事件——不发这一下，引擎收不到 on_chat_model_stream
    // （思考片/工具片的正文为空，但事件照样要发：思考与工具就走这条事件流）
    // 末片只带用量、不带正文，不算内容片。
    const contentChunks = chunks.filter((chunk) => aiOf(chunk).usage_metadata === undefined)
    assert.equal(tokens.length, contentChunks.length, '每片内容都发一次 token 事件')
    assert.deepEqual(
      tokens.filter((token) => token.length > 0),
      ['好的', '，我来查方案'],
    )
    // 用量挂在末片上（langchain 从这里取 token 数记账）
    const usage = aiOf(chunks.at(-1)!).usage_metadata
    assert.equal(usage?.input_tokens, 7)
    assert.equal(usage?.output_tokens, 11)

    const runs = await query<{ status: string; tokens_in: number; tokens_out: number }>(
      `SELECT status, tokens_in, tokens_out FROM ai_runs WHERE ref_id = 'stream_case'`,
    )
    assert.equal(runs.length, 1)
    assert.equal(runs[0]?.status, 'succeeded')
    assert.equal(runs[0]?.tokens_in, 7)
    assert.equal(runs[0]?.tokens_out, 11)
  } finally {
    await upstream.close()
  }
})

test('非流式通道（生产九步）：走一次性 _generate，不发 token 事件', { skip }, async () => {
  const upstream = await okServer('一次性答复')
  try {
    const entry = await createModelEntry({
      name: '非流式模型',
      purposes: ['llm'],
      provider: 'Test',
      protocol: 'openai',
      model: 'plain-model',
      baseUrl: upstream.url,
      apiKey: 'sk-plain',
    })
    await updateTaskBinding({ task: TASK, primaryModelId: entry.id, backupModelId: null })

    const model = new TrendChatModel({
      task: TASK,
      purpose: 'llm',
      refType: 'unit_test',
      refId: 'plain_case',
      streaming: false,
    })
    const tokens: string[] = []

    const chunks: ChatGenerationChunk[] = []
    for await (const chunk of model._streamResponseChunks(
      [new HumanMessage('你好')],
      {},
      fakeRunManager(tokens),
    )) {
      chunks.push(chunk)
    }
    assert.equal(chunks.length, 1, '非流式通道只出一片')
    assert.equal(chunks[0]?.text, '一次性答复')
    assert.deepEqual(tokens, [], '非流式通道不发 token 事件')
  } finally {
    await upstream.close()
  }
})

/** 只收不回的上游：请求进来就挂着——验证调用方取消能掐断在途请求。 */
async function hangServer(firstFrame?: string): Promise<TestServer> {
  return startServer((_body, res) => {
    if (firstFrame) {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write(firstFrame)
    }
    // 不 end：之后的流一直挂着
  })
}

/** failRun 的 summary 固定带码前缀（`code: message`）。 */
const CANCELED_SUMMARY = 'llm_canceled: 模型调用已取消（节运行墙钟到期或收到停止请求）'

/**
 * 调用方取消（节运行 45min 墙钟 / 教师停止）：在途请求要立刻断、账要照记。
 * 取消不是模型的错——不冷却主模型、不换备候选（备的请求同样会被立刻取消）。
 * 生产实案：墙钟到期后只靠 worker 停滞检测收场，ai_runs 留 running 孤儿行。
 */
test('调用方取消：掐断在途请求记 llm_canceled，不冷却主模型、不换备', { skip }, async () => {
  const hung = await hangServer()
  const good = await okServer('备模型不应被调用')
  try {
    const primary = await createModelEntry({
      name: '挂起主模型',
      purposes: ['llm'],
      provider: 'Test',
      protocol: 'openai',
      model: 'hang-model',
      baseUrl: hung.url,
      apiKey: 'sk-hang',
    })
    const backup = await createModelEntry({
      name: '取消备模型',
      purposes: ['llm'],
      provider: 'Test',
      protocol: 'openai',
      model: 'cancel-backup',
      baseUrl: good.url,
      apiKey: 'sk-cancel-backup',
    })
    await updateTaskBinding({ task: TASK, primaryModelId: primary.id, backupModelId: backup.id })

    const caller = new AbortController()
    setTimeout(() => caller.abort(), 100)
    const model = new TrendChatModel({
      task: TASK,
      purpose: 'llm',
      refType: 'unit_test',
      refId: 'canceled_case',
      timeoutMs: 30_000,
    })
    await assert.rejects(
      () => model.invoke([new HumanMessage('你好')], { signal: caller.signal }),
      (err: unknown) => err instanceof LlmError && err.code === 'llm_canceled' && !err.retryable,
    )

    assert.equal(good.hitCount(), 0, '取消不是模型的错：不换备候选')
    const cooled = await queryOne<{ cooldown_until: Date | null }>(
      `SELECT cooldown_until FROM ai_models WHERE id = $1`,
      [primary.id],
    )
    assert.equal(cooled?.cooldown_until ?? null, null, '主模型不进冷却')
    const runs = await query<{ status: string; summary: string | null }>(
      `SELECT status, summary FROM ai_runs WHERE ref_id = 'canceled_case'`,
    )
    assert.deepEqual(runs, [{ status: 'failed', summary: CANCELED_SUMMARY }])
  } finally {
    await hung.close()
    await good.close()
  }
})

test('流式取消：读流中被掐断按 llm_canceled 收口；消费方在分片间停止也不留孤儿行', { skip }, async () => {
  // 第一片正文立刻到，之后流挂着：覆盖「分片之间」与「读流阻塞中」两种取消时机。
  const upstream = await hangServer('data: {"choices":[{"delta":{"content":"先到一片"}}]}\n\n')
  try {
    const entry = await createModelEntry({
      name: '流式挂起模型',
      purposes: ['llm'],
      provider: 'Test',
      protocol: 'openai',
      model: 'stream-hang',
      baseUrl: upstream.url,
      apiKey: 'sk-stream-hang',
    })
    await updateTaskBinding({ task: TASK, primaryModelId: entry.id, backupModelId: null })
    const model = new TrendChatModel({
      task: TASK,
      purpose: 'llm',
      refType: 'unit_test',
      refId: 'stream_canceled',
      streaming: true,
      timeoutMs: 30_000,
    })

    // 读流阻塞中被取消：第一片到手后取消，下一轮 reader.read() 抛裸 AbortError，
    // 本层按取消收口后上抛。
    const caller = new AbortController()
    const first: string[] = []
    await assert.rejects(
      async () => {
        for await (const chunk of model._streamResponseChunks(
          [new HumanMessage('你好')],
          { signal: caller.signal },
          fakeRunManager([]),
        )) {
          first.push(chunk.text)
          caller.abort()
        }
      },
      (err: unknown) => err instanceof LlmError && err.code === 'llm_canceled',
    )
    assert.deepEqual(first.filter((text) => text.length > 0), ['先到一片'])

    // 消费方在分片之间停止（langchain 查到 signal 已取消会直接抛，不经本层 catch）：
    // finally 兜底收口记账。
    const caller2 = new AbortController()
    await assert.rejects(
      async () => {
        for await (const _chunk of model._streamResponseChunks(
          [new HumanMessage('你好')],
          { signal: caller2.signal },
          fakeRunManager([]),
        )) {
          caller2.abort()
          throw new Error('aborted between chunks')
        }
      },
      /aborted between chunks/,
    )

    const runs = await query<{ status: string; summary: string | null }>(
      `SELECT status, summary FROM ai_runs WHERE ref_id = 'stream_canceled' ORDER BY created_at`,
    )
    assert.deepEqual(runs, [
      { status: 'failed', summary: CANCELED_SUMMARY },
      { status: 'failed', summary: CANCELED_SUMMARY },
    ])
  } finally {
    await upstream.close()
  }
})

/**
 * 放在本文件最后：这笔探针会把当日预算打满（600 > 500），
 * 之后任何一次模型调用都会被预算硬停拦住——排在前面的用例就全废了。
 */
test('预算硬停：触线后调用前拦截，不出无账本请求', { skip }, async () => {
  // 造一笔超额用量（预算 500）：真实 model 行（ai_runs 外键）+ ai_runs + ai_usage_events
  const probeModel = await createModelEntry({
    name: '预算探针模型',
    purposes: ['llm'],
    provider: 'Test',
    protocol: 'openai',
    model: 'budget-probe',
    baseUrl: 'http://127.0.0.1:9',
    apiKey: 'sk-probe',
  })
  const runId = newId('aiRun')
  await query(
    `INSERT INTO ai_runs (id, source, task_key, ref_type, ref_id, model_id, model, provider, status)
     VALUES ($1, 'producer', 'content.case_stocks', 'budget_probe', 'probe', $2, 'budget-probe', 'Test', 'succeeded')`,
    [runId, probeModel.id],
  )
  await query(`UPDATE ai_runs SET tokens_in = 400, tokens_out = 200 WHERE id = $1`, [runId])
  await query(`INSERT INTO ai_usage_events (id, run_id, kind, tokens_in, tokens_out) VALUES ($1, $2, 'tokens', 400, 200)`, [
    newId('aiUsage'),
    runId,
  ])

  await assert.rejects(
    () => assertProducerBudget(),
    (err: unknown) => err instanceof Error && err.message.includes('预算'),
  )

  // 走完整 _generate：同样在候选链之前被预算拦截
  const model = new TrendChatModel({ task: TASK, purpose: 'llm', refType: 'unit_test', refId: 'budget_block' })
  await assert.rejects(
    () => model.invoke([new HumanMessage('你好')]),
    (err: unknown) => err instanceof Error && err.message.includes('预算'),
  )
  const runs = await query<{ id: string }>(`SELECT id FROM ai_runs WHERE ref_id = 'budget_block'`)
  assert.equal(runs.length, 0, '预算拦截发生在记账之前——没有 ai_run 落库')
})
