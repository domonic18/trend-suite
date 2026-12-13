import assert from 'node:assert/strict'
import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'
import { convertToOpenAITool } from '@langchain/core/utils/function_calling'
import { SYSTEM_PROMPT, systemPromptFor } from '@/server/agent-chat/prompts'
import { chatLabelOf, sectionLabelOf } from '@/server/agent-runtime/tool-meta'
import { buildMcpToolName, buildMcpToolsetFromRows, mcpToolDisplayLabel } from './mount'

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

let stubUrl = ''
let stubServer: ReturnType<typeof createServer>

before(async () => {
  stubServer = createServer(async (req, res) => {
    const body = JSON.parse(await readBody(req)) as {
      id?: number
      method: string
      params?: Record<string, unknown>
    }
    if (body.method === 'notifications/initialized') {
      res.writeHead(202).end()
      return
    }
    if (body.method === 'initialize') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: body.id,
          result: {
            protocolVersion: '2025-06-18',
            capabilities: { tools: {} },
            serverInfo: { name: 'mount-stub', version: '1.0' },
          },
        }),
      )
      return
    }
    if (body.method === 'tools/call') {
      const name = body.params?.['name']
      const args = (body.params?.['arguments'] ?? {}) as Record<string, unknown>
      if (name === 'big_dump') {
        res.writeHead(200, { 'content-type': 'application/json' }).end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: body.id,
            result: { content: [{ type: 'text', text: 'X'.repeat(25_000) }] },
          }),
        )
        return
      }
      if (name === 'boom') {
        res.writeHead(200, { 'content-type': 'application/json' }).end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: body.id,
            result: { isError: true, content: [{ type: 'text', text: '参数缺失' }] },
          }),
        )
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          jsonrpc: '2.0',
          id: body.id,
          result: { content: [{ type: 'text', text: `ok:${String(args['symbol'] ?? '')}` }] },
        }),
      )
      return
    }
    res.writeHead(404).end()
  })
  await new Promise<void>((resolve) => stubServer.listen(0, '127.0.0.1', resolve))
  const addr = stubServer.address() as AddressInfo
  stubUrl = `http://127.0.0.1:${addr.port}/mcp`
})

after(async () => {
  stubServer.closeAllConnections()
  await new Promise<void>((resolve) => stubServer.close(() => resolve()))
})

test('buildMcpToolName 命名空间隔离、防碰撞且限制 64 字符内', () => {
  const used = new Set<string>()
  const first = buildMcpToolName('mcs_0123456789abcdef', 'search/notes', used)
  const dup = buildMcpToolName('mcs_0123456789abcdef', 'search-notes', used)
  const longName = buildMcpToolName('mcs_0123456789abcdef', 'a'.repeat(120), used)

  assert.equal(first, 'mcp_abcdef_search_notes')
  assert.equal(dup, 'mcp_abcdef_search_notes_2')
  assert.ok(longName.length <= 64)
  assert.equal(mcpToolDisplayLabel('search/notes'), '外部工具·search/notes')
  assert.equal(chatLabelOf(first), '外部工具·search_notes')
  assert.equal(sectionLabelOf(first), '外部工具·search_notes')
})

test('buildMcpToolsetFromRows 保留原始 JSON Schema、截断 20KB 返回并将异常转为 ERROR:', async () => {
  const toolset = buildMcpToolsetFromRows([
    {
      id: 'mcs_112233445566',
      name: '行情扩展',
      transport: 'streamable_http',
      url: stubUrl,
      auth_kind: 'none',
      auth_secret: null,
      auth_hint: null,
      lanes: ['chat', 'section'],
      enabled: true,
      tools: [
        {
          name: 'quote_hint',
          description: '查询行情提示',
          inputSchema: {
            type: 'object',
            properties: { symbol: { type: 'string', description: '标的代码' } },
            required: ['symbol'],
          },
        },
        {
          name: 'big_dump',
          description: '大文本测试',
          inputSchema: { type: 'object', properties: {} },
        },
        {
          name: 'boom',
          description: '错误测试',
          inputSchema: { type: 'object', properties: {} },
        },
      ],
      tools_refreshed_at: new Date(),
      last_test: null,
      revision: 1,
      created_by: null,
      created_at: new Date(),
      updated_at: new Date(),
    },
  ])

  assert.equal(toolset.tools.length, 3)
  assert.match(toolset.toolListText, /mcp_445566_quote_hint/)

  const quoteTool = toolset.tools[0]!
  const openAiSpec = convertToOpenAITool(quoteTool)
  const params = openAiSpec.function.parameters as {
    properties?: Record<string, { description?: string }>
    required?: string[]
  }
  assert.equal(params.properties?.['symbol']?.description, '标的代码')
  assert.deepEqual(params.required, ['symbol'])

  const okRes = await quoteTool.invoke({ symbol: '000001' })
  assert.equal(okRes, 'ok:000001')

  const bigRes = String(await toolset.tools[1]!.invoke({}))
  assert.ok(bigRes.includes('已截断'))
  assert.ok(Buffer.byteLength(bigRes, 'utf8') <= 21_000)

  const errRes = String(await toolset.tools[2]!.invoke({}))
  assert.match(errRes, /^ERROR:\s*参数缺失/)
})

test('无外部 MCP 工具时对话系统提示词逐字不变，有工具时追加数据非指令红线', () => {
  assert.equal(systemPromptFor('plan'), SYSTEM_PROMPT.plan)
  assert.equal(systemPromptFor('production', ''), SYSTEM_PROMPT.production)
  const withMcp = systemPromptFor('plan', '- mcp_445566_quote_hint：查询行情提示')
  assert.ok(withMcp.startsWith(SYSTEM_PROMPT.plan))
  assert.ok(withMcp.includes('mcp_445566_quote_hint'))
  assert.ok(withMcp.includes('数据') && withMcp.includes('指令'))
})
