import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AGENT_TOOL_LABELS, SECTION_TOOL_LABELS, type AgentLiveTurnView } from '@trend-suite/contracts'
import { HINTS, hintOf, liveSignature, SILENT_HINT_MS } from './tool-hints'

/** 定向静默心跳：长工序给「完成后去哪」的提示；读类短工序不打扰。 */

test('hintOf：登记的长工序给定向提示，未登记/显式 null 返回 null（保持「正在处理」）', () => {
  assert.equal(hintOf('撰写正文'), '正在撰写本节正文，完成后自动出现在右栏课件页签')
  assert.equal(hintOf('起草方案'), '正在起草大纲，完成后可在右侧大纲页签逐篇预览、调整')
  assert.equal(hintOf('查看素材'), null, '读类短工序不值得打扰')
  assert.equal(hintOf('读取方案'), null)
  assert.equal(hintOf('不存在的工序'), null)
})

test('HINTS 与 contracts 工序名两表联动：无死 key、无漏登记', () => {
  const labels = new Set([...Object.values(AGENT_TOOL_LABELS), ...Object.values(SECTION_TOOL_LABELS)])
  // 死 key：contracts 表改名/删条目后 HINTS 残留的 key 永远匹配不上，提示静默失效
  for (const key of Object.keys(HINTS)) {
    assert.ok(labels.has(key), `HINTS 的 key「${key}」不在 contracts 工序名两表里`)
  }
  // 漏登记：新工具/新工序进了 contracts 但没在这里做决定——失败逼人回填（提示或显式 null）
  for (const label of labels) {
    assert.ok(label in HINTS, `工序「${label}」未在 HINTS 登记（提示或显式 null）`)
  }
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
