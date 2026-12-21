import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AGENT_TOOLS, toolCatalogResponse } from '@trend-suite/contracts'
import { listToolCatalog } from './catalog'

test('listToolCatalog 覆盖 AGENT_TOOLS 全部内置工具并产出合法 JSON Schema', () => {
  const catalog = toolCatalogResponse.parse(listToolCatalog())
  const byName = new Map(catalog.items.map((item) => [item.name, item]))

  for (const name of Object.keys(AGENT_TOOLS)) {
    const item = byName.get(name)
    assert.ok(item, `缺少已登记工具：${name}`)
    assert.equal(item.source, 'builtin')
    assert.ok(item.description.trim().length > 0, `${name} 缺少 description`)
    assert.equal(item.inputSchema.type, 'object', `${name} inputSchema 应为 object`)
  }

  // 反向守卫：catalog 的 builtin 全部必须在 contracts AGENT_TOOLS 登记——漏登记时
  // label/uiHint 静默回落到内部工具名，会漏进教师可见面（AGENTS 纪律 7）。
  for (const item of catalog.items) {
    if (item.source !== 'builtin') continue
    assert.ok(
      (Object.keys(AGENT_TOOLS) as string[]).includes(item.name),
      `内置工具未登记进 AGENT_TOOLS：${item.name}（教师可见面会漏内部名）`,
    )
  }

  assert.equal(byName.get('ask_question')?.lane, 'shared')
  // 节级 Agent 不再自拟待办清单（课程级总计划由引擎维护）：todo_write 只在方案对话车道
  assert.equal(byName.get('todo_write')?.lane, 'chat_plan')
  assert.equal(byName.get('todo_write')?.sectionLabel, null)
  assert.equal(byName.get('write_case_stocks')?.lane, 'section_write')
  assert.equal(byName.get('search_source_units')?.lane, 'section_read')
  assert.equal(byName.get('search_source_units')?.exposedByMcpServer, true)
  assert.equal(byName.get('ask_question')?.exposedByMcpServer, false)

  const draftProps = (byName.get('draft_plan')?.inputSchema.properties ?? {}) as Record<
    string,
    { description?: string }
  >
  assert.ok('goal' in draftProps && 'mode' in draftProps, 'draft_plan schema 应展开真实入参字段')
  assert.ok(
    typeof draftProps.goal?.description === 'string' && draftProps.goal.description.length > 0,
    'zod/v4 字段 description 应完整保留',
  )
})

test('listToolCatalog 支持拼接外部工具并按序汇总分组', () => {
  const catalog = toolCatalogResponse.parse(
    listToolCatalog([
      {
        name: 'mcp_123456_ping',
        label: '外部工具·ping',
        sectionLabel: null,
        source: 'mcp',
        lane: 'mcp',
        group: 'MCP · 探针服务',
        op: 'action',
        description: '测试工具',
        promptHint: null,
        uiHint: null,
        inputSchema: { type: 'object', properties: {} },
        mcpServerId: 'mcs_123456',
        mcpServerName: '探针服务',
        mcpLanes: ['chat', 'section'],
        exposedByMcpServer: false,
      },
    ]),
  )
  assert.ok(catalog.groups.includes('MCP · 探针服务'))
  assert.ok(catalog.items.some((item) => item.name === 'mcp_123456_ping' && item.source === 'mcp'))
})
