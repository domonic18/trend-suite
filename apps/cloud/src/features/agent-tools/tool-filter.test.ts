import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ToolCatalogItemView } from '@trend-suite/contracts'
import { filterTools, toolKey } from './tool-filter'

const item = (over: Partial<ToolCatalogItemView> = {}): ToolCatalogItemView => ({
  name: 'read_lesson',
  label: '读取教材',
  sectionLabel: null,
  source: 'builtin',
  lane: 'section_read',
  group: '课件',
  op: 'read',
  description: '读取一节教材正文',
  promptHint: null,
  uiHint: null,
  inputSchema: { type: 'object', properties: { sectionId: { type: 'string' } } },
  mcpServerId: null,
  mcpServerName: null,
  mcpLanes: [],
  exposedByMcpServer: false,
  ...over,
})

const items = [
  item(),
  item({ name: 'search_web', label: '检索网页', op: 'search', group: '检索', description: '联网检索资料' }),
  item({
    name: 'read_lesson',
    label: '外部读取教材',
    source: 'mcp',
    mcpServerId: 'mcp_1',
    mcpServerName: '研报服务',
    mcpLanes: ['chat'],
  }),
]

test('条目键：同名内置与外部工具不撞', () => {
  assert.equal(toolKey(items[0]!), 'builtin:builtin:read_lesson')
  assert.equal(toolKey(items[2]!), 'mcp:mcp_1:read_lesson')
  assert.notEqual(toolKey(items[0]!), toolKey(items[2]!))
})

test('无筛选：返回全部；按分组筛选', () => {
  assert.equal(filterTools(items, { group: 'all', query: '' }).length, 3)
  assert.deepEqual(
    filterTools(items, { group: '检索', query: '' }).map((entry) => entry.name),
    ['search_web'],
  )
})

test('关键词：工具名精确相等时只给精确命中（含同名外部工具）', () => {
  const result = filterTools(items, { group: 'all', query: 'READ_LESSON' })
  assert.equal(result.length, 2)
  assert.ok(result.every((entry) => entry.name === 'read_lesson'))
})

test('关键词：包含匹配名称 / 工序名 / 说明 / Schema 字段 / 外部服务名', () => {
  assert.deepEqual(
    filterTools(items, { group: 'all', query: '网页' }).map((entry) => entry.name),
    ['search_web'],
  )
  assert.equal(filterTools(items, { group: 'all', query: 'sectionId' }).length, 3)
  assert.equal(filterTools(items, { group: 'all', query: '研报服务' }).length, 1)
  assert.equal(filterTools(items, { group: 'all', query: '对外 mcp' }).length, 0)
})

test('关键词与分组同时生效；无命中给空', () => {
  assert.equal(filterTools(items, { group: '课件', query: '网页' }).length, 0)
  assert.deepEqual(filterTools(items, { group: 'all', query: '不存在的词' }), [])
})
