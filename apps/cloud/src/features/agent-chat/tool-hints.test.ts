import { test } from 'node:test'
import assert from 'node:assert/strict'
import { type AgentLiveTurnView } from '@trend-suite/contracts'
import { hintOf, liveSignature, SILENT_HINT_MS } from './tool-hints'

/** 定向静默心跳：长工序给「完成后去哪」的提示；读类短工序不打扰。 */

test('hintOf：按工具名查契约 registry——长工序给定向提示，读类短工序与未登记返回 null', () => {
  assert.equal(hintOf('write_section_draft'), '正在撰写本节正文，完成后自动出现在右栏课件页签')
  assert.equal(hintOf('draft_plan'), '正在起草大纲，完成后可在右侧大纲页签逐篇预览、调整')
  assert.equal(hintOf('get_materials'), null, '读类短工序不值得打扰')
  assert.equal(hintOf('todo_write'), null)
  assert.equal(hintOf('unknown_tool'), null)
})

test('SILENT_HINT_MS 是 2.5 秒', () => {
  assert.equal(SILENT_HINT_MS, 2500)
})

const live = (partial: Partial<AgentLiveTurnView> = {}): AgentLiveTurnView => ({
  runId: 'run_1',
  text: '',
  thinking: '',
  tools: [],
  updatedAt: '2026-12-07T10:00:00.000Z',
  ...partial,
})

const tool = (callId: string, status: 'running' | 'ok' | 'err') => ({
  callId,
  name: 'write_section_draft',
  label: '撰写正文',
  op: 'write' as const,
  argsSummary: null,
  status,
  durationMs: null,
  sectionTitle: null,
})

test('liveSignature：null 与空 live 同签名；正文/思考/工具任一变化都改签名', () => {
  assert.equal(liveSignature(null), '')
  const base = live()
  assert.equal(liveSignature(live()), liveSignature(base), '两次空 live 签名相同')
  assert.notEqual(liveSignature(live({ text: '写了一点' })), liveSignature(base))
  assert.notEqual(liveSignature(live({ thinking: '想了想' })), liveSignature(base))
  assert.notEqual(liveSignature(live({ tools: [tool('c1', 'running')] })), liveSignature(base))
  // 同一工具状态不变（内容也不变）→ 签名稳定，即「静默」
  const busy = live({ tools: [tool('c1', 'running')] })
  assert.equal(liveSignature(live({ tools: [tool('c1', 'running')] })), liveSignature(busy))
  // 工具收口（running → ok）→ 有动静
  assert.notEqual(liveSignature(live({ tools: [tool('c1', 'ok')] })), liveSignature(busy))
})
