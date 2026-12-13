import assert from 'node:assert/strict'
import { test } from 'node:test'
import { promptCatalogResponse, toolCatalogResponse } from '../src/index'

test('promptCatalogResponse 接受合法的提示词分组目录并拒绝越界行号', () => {
  const valid = promptCatalogResponse.parse({
    totalTemplates: 1,
    groups: [
      {
        group: 'agent-chat',
        title: '教师对话系统提示词',
        layer: '对话编排',
        file: 'src/server/prompts/agent-chat.yaml',
        source: 'system.plan: |\n  可用工具：{{toolList}}\n',
        templates: [
          {
            id: 'agent-chat.system.plan',
            key: 'system.plan',
            body: '可用工具：{{toolList}}',
            params: ['toolList'],
            chars: 16,
            lineStart: 1,
            lineEnd: 2,
            callers: [{ file: 'src/server/agent-chat/prompts.ts', line: 28 }],
          },
        ],
      },
    ],
  })
  assert.equal(valid.groups[0]?.templates[0]?.params[0], 'toolList')

  assert.throws(() =>
    promptCatalogResponse.parse({
      totalTemplates: 1,
      groups: [
        {
          group: 'agent-chat',
          title: 'x',
          layer: 'x',
          file: 'x',
          source: '',
          templates: [
            {
              id: 'agent-chat.a',
              key: 'a',
              body: '',
              params: [],
              chars: 0,
              lineStart: 0,
              lineEnd: 1,
              callers: [],
            },
          ],
        },
      ],
    }),
  )
})

test('toolCatalogResponse 接受内置与 MCP 工具并填充外部字段默认值', () => {
  const parsed = toolCatalogResponse.parse({
    groups: ['对话·方案', 'MCP · 天气服务'],
    items: [
      {
        name: 'get_plan',
        label: '读取方案',
        sectionLabel: null,
        source: 'builtin',
        lane: 'chat_plan',
        group: '对话·方案',
        op: 'read',
        description: '读取课程当前方案',
        promptHint: '读方案',
        uiHint: null,
        inputSchema: { type: 'object', properties: {} },
      },
      {
        name: 'mcp_abc123_weather',
        label: '外部工具·weather',
        sectionLabel: null,
        source: 'mcp',
        lane: 'mcp',
        group: 'MCP · 天气服务',
        op: 'action',
        description: '[天气服务] 查询天气',
        promptHint: null,
        uiHint: null,
        inputSchema: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] },
        mcpServerId: 'mcs_abc123',
        mcpServerName: '天气服务',
        mcpLanes: ['chat', 'section'],
      },
    ],
  })
  assert.equal(parsed.items[0]?.mcpServerId, null)
  assert.deepEqual(parsed.items[0]?.mcpLanes, [])
  assert.equal(parsed.items[0]?.exposedByMcpServer, false)
  assert.equal(parsed.items[1]?.mcpServerName, '天气服务')
})
