import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AIMessage, HumanMessage, ToolMessage, type BaseMessage } from '@langchain/core/messages'
import { AGENT_TOOLS, type AgentToolMeta } from '@trend-suite/contracts'
import { promptText } from '@/server/prompts/catalog'
import {
  CORE_TOOLS,
  DEFERRED_TOOLS,
  LOAD_TOOLS_NAME,
  TOOL_DIRECTORY,
  UNLOADED_SOFT_INTERCEPTS,
  createToolDirectoryMiddleware,
  directoryEntries,
  loadToolsArgsValid,
  loadToolsResult,
  loadedToolsFromMessages,
  searchTools,
  toolMenuText,
  verifyLoadResult,
  type ToolDirectoryEntry,
  type ToolDirectoryTool,
} from './tool-directory'

/**
 * 节级工具渐进披露（arch/05 §6）：目录与 AGENT_TOOLS 双向完备、检索确定性、
 * load_tools 回执规范化校验（防伪造展开）、中间件请求级投影与未加载拦截。
 */

const SECTION_TOOLS: ToolDirectoryTool[] = Object.entries(AGENT_TOOLS as Record<string, AgentToolMeta>)
  .filter(([, meta]) => meta.lane === 'section')
  .map(([name]) => ({ name, description: `测试说明 ${name}` }))

const ENTRIES: readonly ToolDirectoryEntry[] = directoryEntries([
  ...SECTION_TOOLS,
  { name: 'mcp_srv_lookup', description: '外部查证工具' },
])

function request(messages: BaseMessage[], tools: { name: string }[]) {
  return {
    model: {} as never,
    messages,
    tools,
    systemPrompt: '',
    state: { messages },
  }
}

test('目录与 AGENT_TOOLS 双向完备：每个节级工具都有目录条目，核心 + 折叠恰好分区', () => {
  const registry = AGENT_TOOLS as Record<string, AgentToolMeta>
  for (const name of Object.keys(TOOL_DIRECTORY)) {
    const meta = registry[name]
    assert.ok(meta, `目录工具 ${name} 未进 AGENT_TOOLS`)
    assert.equal(meta.lane, 'section', `目录工具 ${name} 应为节级车道`)
  }
  for (const [name, meta] of Object.entries(registry)) {
    if (meta.lane !== 'section') continue
    assert.ok(name in TOOL_DIRECTORY, `节级工具 ${name} 漏登记 TOOL_DIRECTORY`)
  }
  const core = [...CORE_TOOLS].sort()
  const deferred = [...DEFERRED_TOOLS].sort()
  assert.deepEqual([...core, ...deferred].sort(), Object.keys(TOOL_DIRECTORY).sort(), '核心与折叠恰好覆盖')
  assert.equal(new Set([...core, ...deferred]).size, core.length + deferred.length, '核心与折叠不重叠')
  for (const name of ['search_source_units', 'read_source_unit', 'read_skill', 'submit_review', LOAD_TOOLS_NAME]) {
    assert.ok(CORE_TOOLS.has(name), `${name} 应常驻核心`)
  }
  for (const name of [
    'write_section_design',
    'write_case_stocks',
    'write_figure_spec',
    'write_replay_widget',
    'drop_figures',
    'write_section_draft',
    'write_widgets',
    'write_interactive_artifact',
  ]) {
    assert.ok(DEFERRED_TOOLS.has(name), `${name} 应默认折叠`)
  }
})

test('directoryEntries：内置工具带 AGENT_TOOLS 工序名，MCP 折叠，未知非节级工具保持可见', () => {
  const entries = ENTRIES
  const byName = new Map(entries.map((entry) => [entry.name, entry]))
  assert.equal(byName.get('write_section_design')?.label, AGENT_TOOLS.write_section_design.label)
  assert.equal(byName.get('write_section_design')?.group, 'write')
  assert.equal(byName.get('search_source_units')?.group, 'core')
  const mcp = byName.get('mcp_srv_lookup')
  assert.ok(mcp, 'MCP 工具进目录')
  assert.equal(mcp?.group, 'mcp')
  assert.match(mcp?.when ?? '', /外部 MCP 工具/)

  const withUnknown: ToolDirectoryTool[] = [...SECTION_TOOLS, { name: 'custom_runtime_tool', description: 'x' }]
  assert.ok(
    !directoryEntries(withUnknown).some((entry) => entry.name === 'custom_runtime_tool'),
    '未知非节级工具不进目录（中间件保持其原样可见）',
  )
  assert.throws(() => directoryEntries(withUnknown, { allowUnknown: false }), /未知工具 custom_runtime_tool/)
})

test('toolMenuText：默认折叠的写工具一行一个，核心工具不列，MCP 追加在后', () => {
  const menu = toolMenuText(ENTRIES)
  const lines = menu.split('\n')
  for (const name of DEFERRED_TOOLS) {
    const line = lines.find((item) => item.startsWith(`- ${name} — `))
    assert.ok(line, `菜单应列出 ${name}`)
    assert.ok(line?.includes(TOOL_DIRECTORY[name]!.when), `菜单带 ${name} 的 when`)
  }
  for (const name of CORE_TOOLS) {
    assert.ok(!menu.includes(`- ${name} — `), `核心工具 ${name} 不列菜单`)
  }
  assert.ok(menu.includes('- mcp_srv_lookup — mcp_srv_lookup — '), 'MCP 工具追加在菜单后')
  const builtinOnly = toolMenuText().split('\n')
  assert.equal(builtinOnly.length, DEFERRED_TOOLS.size, '无外部工具时只有内置折叠写工具')
})

test('searchTools：中文用途查询命中对应工具', () => {
  const cases: [string, string][] = [
    ['写正文', 'write_section_draft'],
    ['教学图示', 'write_figure_spec'],
    ['教学设计', 'write_section_design'],
    ['案例股', 'write_case_stocks'],
    ['互动课件选择题', 'write_widgets'],
    ['K 线逐根回放', 'write_replay_widget'],
    ['互动实验', 'write_interactive_artifact'],
    ['清理图示', 'drop_figures'],
  ]
  for (const [query, expected] of cases) {
    assert.equal(searchTools(ENTRIES, query)[0], expected, `「${query}」应命中 ${expected}`)
  }
  assert.deepEqual(searchTools(ENTRIES, ''), [], '空查询返回空')
  assert.deepEqual(searchTools(ENTRIES, 'x'.repeat(161)), [], '超长查询返回空')
  assert.ok(!searchTools(ENTRIES, '加载制作工具').includes(LOAD_TOOLS_NAME), '加载器自身不出现在检索结果')
  assert.ok(searchTools(ENTRIES, '外部 MCP 查证').includes('mcp_srv_lookup'), 'MCP 工具可被检索')
})

test('loadToolsArgsValid：query / tool 二选一且非空、长度受限', () => {
  assert.equal(loadToolsArgsValid({ query: '写正文' }), true)
  assert.equal(loadToolsArgsValid({ tool: 'write_section_draft' }), true)
  assert.equal(loadToolsArgsValid({}), false)
  assert.equal(loadToolsArgsValid({ query: '写正文', tool: 'write_section_draft' }), false)
  assert.equal(loadToolsArgsValid({ query: '   ' }), false)
  assert.equal(loadToolsArgsValid({ tool: 1 }), false)
  assert.equal(loadToolsArgsValid({ query: 'x'.repeat(161) }), false)
  assert.equal(loadToolsArgsValid({ tool: 'x'.repeat(129) }), false)
})

test('loadToolsResult：按名加载存在工具；未知工具返回空；query 走检索', () => {
  assert.deepEqual(loadToolsResult(ENTRIES, { tool: 'write_widgets' }), { ok: true, loaded: ['write_widgets'] })
  assert.deepEqual(loadToolsResult(ENTRIES, { tool: 'no_such_tool' }), { ok: true, loaded: [] })
  assert.deepEqual(loadToolsResult(ENTRIES, { tool: LOAD_TOOLS_NAME }), { ok: true, loaded: [] }, '加载器自身不可加载')
  const query = loadToolsResult(ENTRIES, { query: '写正文' })
  assert.ok(query?.loaded.includes('write_section_draft'))
  assert.equal(loadToolsResult(ENTRIES, {}), null)
  assert.equal(loadToolsResult(ENTRIES, { query: 'x', tool: 'y' }), null)
})

test('verifyLoadResult：规范 JSON 相等才展开；伪造 / 键序不同 / 非法回执拒绝', () => {
  const args = { tool: 'write_widgets' }
  assert.deepEqual(verifyLoadResult(ENTRIES, args, JSON.stringify({ ok: true, loaded: ['write_widgets'] })), ['write_widgets'])
  assert.deepEqual(
    verifyLoadResult(ENTRIES, args, JSON.stringify({ loaded: ['write_widgets'], ok: true })),
    ['write_widgets'],
    '键序无关',
  )
  assert.equal(verifyLoadResult(ENTRIES, args, JSON.stringify({ ok: true, loaded: ['write_section_design'] })), null)
  assert.equal(verifyLoadResult(ENTRIES, args, JSON.stringify({ ok: true, loaded: ['write_widgets', 'write_section_draft'] })), null)
  assert.equal(verifyLoadResult(ENTRIES, args, 'not json'), null)
  assert.equal(verifyLoadResult(ENTRIES, { query: 'x', tool: 'y' }, JSON.stringify({ ok: true, loaded: [] })), null)
})

test('loadedToolsFromMessages：只认已配对且校验通过的 load_tools 回执，跨多条累计', () => {
  const validTool: BaseMessage[] = [
    new AIMessage({
      content: '',
      tool_calls: [{ name: LOAD_TOOLS_NAME, args: { tool: 'write_widgets' }, id: 'c1', type: 'tool_call' }],
    }),
    new ToolMessage({
      content: JSON.stringify(loadToolsResult(ENTRIES, { tool: 'write_widgets' })),
      tool_call_id: 'c1',
      name: LOAD_TOOLS_NAME,
    }),
  ]
  const validQuery: BaseMessage[] = [
    new AIMessage({
      content: '',
      tool_calls: [{ name: LOAD_TOOLS_NAME, args: { query: '写正文' }, id: 'c2', type: 'tool_call' }],
    }),
    new ToolMessage({
      content: JSON.stringify(loadToolsResult(ENTRIES, { query: '写正文' })),
      tool_call_id: 'c2',
      name: LOAD_TOOLS_NAME,
    }),
  ]
  const forged: BaseMessage[] = [
    new AIMessage({
      content: '',
      tool_calls: [{ name: LOAD_TOOLS_NAME, args: { tool: 'write_widgets' }, id: 'c3', type: 'tool_call' }],
    }),
    new ToolMessage({
      content: JSON.stringify({ ok: true, loaded: ['write_section_design'] }),
      tool_call_id: 'c3',
      name: LOAD_TOOLS_NAME,
    }),
  ]
  const unpaired: BaseMessage[] = [
    new ToolMessage({
      content: JSON.stringify({ ok: true, loaded: ['write_section_design'] }),
      tool_call_id: 'c9',
      name: LOAD_TOOLS_NAME,
    }),
  ]
  const otherTool: BaseMessage[] = [
    new AIMessage({
      content: '',
      tool_calls: [{ name: 'list_figures', args: {}, id: 'c4', type: 'tool_call' }],
    }),
    new ToolMessage({
      content: JSON.stringify({ ok: true, loaded: ['write_section_design'] }),
      tool_call_id: 'c4',
      name: 'list_figures',
    }),
  ]
  assert.deepEqual([...loadedToolsFromMessages(validTool, ENTRIES)], ['write_widgets'])
  assert.ok(loadedToolsFromMessages(validQuery, ENTRIES).has('write_section_draft'))
  assert.equal(loadedToolsFromMessages(forged, ENTRIES).size, 0, '伪造回执不展开')
  assert.equal(loadedToolsFromMessages(unpaired, ENTRIES).size, 0, '未配对回执不展开')
  assert.equal(loadedToolsFromMessages(otherTool, ENTRIES).size, 0, '非 load_tools 调用不展开')
  const accumulated = loadedToolsFromMessages(
    [new HumanMessage('开始'), ...validTool, ...validQuery, ...forged],
    ENTRIES,
  )
  assert.deepEqual([...accumulated].sort(), ['write_section_draft', 'write_widgets'])
})

test('wrapModelCall：无 load_tools 只下发核心与未登记工具；校验通过后展开已加载工具', async () => {
  const middleware = createToolDirectoryMiddleware(ENTRIES)
  const tools = [
    { name: 'search_source_units' },
    { name: LOAD_TOOLS_NAME },
    { name: 'write_widgets' },
    { name: 'write_section_design' },
    { name: 'mcp_srv_lookup' },
    { name: 'custom_runtime_tool' },
  ]
  const namesOf = async (messages: BaseMessage[]): Promise<string[]> => {
    let seen: string[] = []
    await middleware.wrapModelCall!(request(messages, tools) as never, (async (req: { tools: { name: string }[] }) => {
      seen = req.tools.map((tool) => tool.name)
      return 'ok' as never
    }) as never)
    return seen
  }

  assert.deepEqual((await namesOf([new HumanMessage('开始')])).sort(), [
    'custom_runtime_tool',
    LOAD_TOOLS_NAME,
    'search_source_units',
  ])

  const loaded: BaseMessage[] = [
    new AIMessage({
      content: '',
      tool_calls: [{ name: LOAD_TOOLS_NAME, args: { tool: 'write_widgets' }, id: 'c1', type: 'tool_call' }],
    }),
    new ToolMessage({
      content: JSON.stringify(loadToolsResult(ENTRIES, { tool: 'write_widgets' })),
      tool_call_id: 'c1',
      name: LOAD_TOOLS_NAME,
    }),
  ]
  assert.deepEqual((await namesOf(loaded)).sort(), [
    'custom_runtime_tool',
    LOAD_TOOLS_NAME,
    'search_source_units',
    'write_widgets',
  ])

  const forged: BaseMessage[] = [
    new AIMessage({
      content: '',
      tool_calls: [{ name: LOAD_TOOLS_NAME, args: { tool: 'write_widgets' }, id: 'c1', type: 'tool_call' }],
    }),
    new ToolMessage({
      content: JSON.stringify({ ok: true, loaded: ['write_section_design'] }),
      tool_call_id: 'c1',
      name: LOAD_TOOLS_NAME,
    }),
  ]
  assert.deepEqual((await namesOf(forged)).sort(), ['custom_runtime_tool', LOAD_TOOLS_NAME, 'search_source_units'])
})

test('wrapToolCall：未加载折叠工具返回软错误引导 load_tools；已加载与核心工具放行', async () => {
  const middleware = createToolDirectoryMiddleware(ENTRIES)
  const call = (name: string, messages: BaseMessage[] = []) => ({
    toolCall: { name, args: {}, id: 'call_1' },
    state: { messages },
  })
  let handlerCalls = 0
  const handler = (async () => {
    handlerCalls += 1
    return 'executed' as never
  }) as never

  const blocked = await middleware.wrapToolCall!(
    call('write_section_design') as never,
    handler,
  )
  const blockedMessage = blocked as ToolMessage
  assert.ok(blockedMessage instanceof ToolMessage, '未加载折叠工具返回 ToolMessage')
  assert.equal(blockedMessage.content, promptText('production.tool.notLoaded', { tool: 'write_section_design' }))
  assert.equal(blockedMessage.tool_call_id, 'call_1')
  assert.equal(handlerCalls, 0, '未加载不执行')

  assert.equal(await middleware.wrapToolCall!(call('search_source_units') as never, handler), 'executed')
  assert.equal(await middleware.wrapToolCall!(call(LOAD_TOOLS_NAME) as never, handler), 'executed')

  const loaded: BaseMessage[] = [
    new AIMessage({
      content: '',
      tool_calls: [{ name: LOAD_TOOLS_NAME, args: { tool: 'write_widgets' }, id: 'c1', type: 'tool_call' }],
    }),
    new ToolMessage({
      content: JSON.stringify(loadToolsResult(ENTRIES, { tool: 'write_widgets' })),
      tool_call_id: 'c1',
      name: LOAD_TOOLS_NAME,
    }),
  ]
  assert.equal(await middleware.wrapToolCall!(call('write_widgets', loaded) as never, handler), 'executed')
  assert.equal(handlerCalls, 3, '核心工具与已加载工具照常执行')
})

test('wrapToolCall：连续硬调超过软上限后走拒绝计数（跨工具累计），放行一次即归零', async () => {
  const rejected: { tool: string; reason: string }[] = []
  const middleware = createToolDirectoryMiddleware(ENTRIES, {
    reject: (tool, reason) => {
      rejected.push({ tool, reason })
      return `REJECTED: ${reason}`
    },
  })
  const call = (name: string) => ({ toolCall: { name, args: {}, id: 'call_1' }, state: { messages: [] } })
  const handler = (async () => 'executed' as never) as never
  const soft = (tool: string) => promptText('production.tool.notLoaded', { tool })

  for (let i = 0; i < UNLOADED_SOFT_INTERCEPTS; i++) {
    const blocked = (await middleware.wrapToolCall!(call('write_section_design') as never, handler)) as ToolMessage
    assert.equal(blocked.content, soft('write_section_design'), `连续第 ${i + 1} 次仍是软错误`)
  }
  assert.deepEqual(rejected, [], '软上限内不计熔断')

  const counted = (await middleware.wrapToolCall!(call('write_widgets') as never, handler)) as ToolMessage
  assert.equal(counted.content, `REJECTED: ${soft('write_widgets')}`)
  assert.deepEqual(rejected, [{ tool: 'write_widgets', reason: soft('write_widgets') }], '跨工具连续累计，超限走拒绝出口')

  assert.equal(await middleware.wrapToolCall!(call(LOAD_TOOLS_NAME) as never, handler), 'executed')
  const afterReset = (await middleware.wrapToolCall!(call('write_section_design') as never, handler)) as ToolMessage
  assert.equal(afterReset.content, soft('write_section_design'), '放行一次后连续计数归零')
  assert.equal(rejected.length, 1)
})

test('wrapToolCall：未接拒绝钩子时拦截始终是软错误，不抛错', async () => {
  const middleware = createToolDirectoryMiddleware(ENTRIES)
  const call = { toolCall: { name: 'write_section_design', args: {}, id: 'call_1' }, state: { messages: [] } }
  const handler = (async () => 'executed' as never) as never
  for (let i = 0; i < UNLOADED_SOFT_INTERCEPTS + 3; i++) {
    const blocked = (await middleware.wrapToolCall!(call as never, handler)) as ToolMessage
    assert.equal(blocked.content, promptText('production.tool.notLoaded', { tool: 'write_section_design' }))
  }
})
