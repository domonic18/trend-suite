import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { resetTestDatabase, testDatabaseUrl } from '@/server/lib/test-db'

/**
 * 图片块的 wire 序列化（arch/05 §6.2 的「眼睛」）：页版车道的截图以 langchain 的
 * content 块（image_url）进通道，anthropic 侧落成 tool_result 的 content 块数组、
 * openai 侧落成 image_url part；没有图片时仍是纯字符串，老链路一个字节不变。
 */

const url = testDatabaseUrl()
if (url) process.env.DATABASE_URL = url
const skip = url ? false : '未配置 TEST_DATABASE_URL'
process.env.CREDENTIAL_ENCRYPTION_KEY = randomBytes(32).toString('base64url')

const { TrendChatModel } = await import('./channel')
const { createModelEntry, updateTaskBinding } = await import('./service')
const { HumanMessage, ToolMessage } = await import('@langchain/core/messages')

const TASK = 'content.section_agent'
const IMAGE_URL = 'data:image/jpeg;base64,QUJD'

type Captured = { body: Record<string, unknown> }

function fetchOf(sink: Captured, payload: unknown) {
  return async (_url: string | URL, init?: RequestInit): Promise<Response> => {
    sink.body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
    return new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } })
  }
}

before(async () => {
  if (url) await resetTestDatabase()
})

test('anthropic：带图工具回执 → tool_result 的 content 块数组；用户消息带图 → image 块', { skip }, async () => {
  const entry = await createModelEntry({
    name: '视觉通道',
    purposes: ['llm'],
    provider: 'Test',
    protocol: 'anthropic',
    model: 'vision-model',
    baseUrl: 'https://example.invalid',
    apiKey: 'sk-test',
  })
  await updateTaskBinding({ task: TASK, primaryModelId: entry.id, backupModelId: null })
  const sink: Captured = { body: {} }
  const model = new TrendChatModel({
    task: TASK,
    purpose: 'llm',
    refType: 'unit_test',
    refId: 'image-anthropic',
    fetchImpl: fetchOf(sink, { content: [{ type: 'text', text: '看到了' }], usage: { input_tokens: 3, output_tokens: 2 } }),
  })
  await model.invoke([
    new HumanMessage({ content: [{ type: 'text', text: '看图说话' }, { type: 'image_url', image_url: { url: IMAGE_URL } }] }),
    new ToolMessage({
      content: [
        { type: 'text', text: '截图在此〔图 img_1〕' },
        { type: 'image_url', image_url: { url: IMAGE_URL } },
      ],
      tool_call_id: 'call_1',
    }),
  ])
  const messages = sink.body.messages as { role: string; content: { type: string; source?: { data?: string }; content?: unknown; tool_use_id?: string }[] }[]
  const user = messages[0]!
  assert.equal(user.role, 'user')
  assert.equal(user.content[1]?.type, 'image')
  assert.equal(user.content[1]?.source?.data, 'QUJD')
  const toolResult = messages.flatMap((message) => message.content).find((block) => block.type === 'tool_result')
  assert.ok(toolResult, '有 tool_result 块')
  assert.equal(toolResult.tool_use_id, 'call_1')
  const parts = toolResult.content as { type: string; source?: { media_type?: string; data?: string } }[]
  assert.equal(parts[0]?.type, 'text')
  assert.equal(parts[1]?.type, 'image')
  assert.equal(parts[1]?.source?.media_type, 'image/jpeg')
  assert.equal(parts[1]?.source?.data, 'QUJD')
})

test('openai：带图工具回执 → image_url part；纯文本回执仍是字符串', { skip }, async () => {
  const entry = await createModelEntry({
    name: '视觉通道（openai）',
    purposes: ['llm'],
    provider: 'Test',
    protocol: 'openai',
    model: 'vision-model',
    baseUrl: 'https://example.invalid',
    apiKey: 'sk-test',
  })
  await updateTaskBinding({ task: TASK, primaryModelId: entry.id, backupModelId: null })
  const sink: Captured = { body: {} }
  const model = new TrendChatModel({
    task: TASK,
    purpose: 'llm',
    refType: 'unit_test',
    refId: 'image-openai',
    fetchImpl: fetchOf(sink, { choices: [{ message: { content: '看到了' } }], usage: { prompt_tokens: 3, completion_tokens: 2 } }),
  })
  await model.invoke([
    new HumanMessage('先存一版'),
    new ToolMessage({
      content: [
        { type: 'text', text: '截图在此〔图 img_2〕' },
        { type: 'image_url', image_url: { url: IMAGE_URL } },
      ],
      tool_call_id: 'call_2',
    }),
    new ToolMessage({ content: '纯文本回执', tool_call_id: 'call_3' }),
  ])
  const messages = sink.body.messages as { role: string; content: unknown; tool_call_id?: string }[]
  assert.equal(messages[0]?.content, '先存一版')
  const withImage = messages[1]!
  assert.equal(withImage.role, 'tool')
  const parts = withImage.content as { type: string; image_url?: { url?: string } }[]
  assert.equal(parts[0]?.type, 'text')
  assert.equal(parts[1]?.type, 'image_url')
  assert.equal(parts[1]?.image_url?.url, IMAGE_URL)
  assert.equal(messages[2]?.content, '纯文本回执')
})
