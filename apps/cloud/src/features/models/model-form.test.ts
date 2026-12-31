import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ModelEntryView } from '@trend-suite/contracts'
import {
  cooldownMinutesLeft,
  filterModelsByPurpose,
  modelStatusMeta,
  validateModelForm,
} from './model-form'
import type { EntryForm } from './providers'

function form(overrides: Partial<EntryForm> = {}): EntryForm {
  return {
    id: null,
    name: '生产主力',
    purposes: ['llm'],
    provider: 'MiniMax',
    custom: false,
    protocol: 'openai',
    model: 'MiniMax-M2.1',
    baseUrl: 'https://api.minimaxi.com/v1',
    apiKey: '',
    isDefault: false,
    ...overrides,
  }
}

function entry(overrides: Partial<ModelEntryView> = {}): ModelEntryView {
  return {
    id: 'mod_0123456789abcdef',
    name: '条目',
    purposes: ['llm'],
    provider: 'MiniMax',
    protocol: 'openai',
    model: 'MiniMax-M2.1',
    baseUrl: null,
    apiKeyMasked: null,
    status: 'active',
    isDefault: false,
    cooldownUntil: null,
    lastTestedAt: null,
    lastTestResult: null,
    lastTestLatencyMs: null,
    lastTestError: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  }
}

test('合法表单通过校验', () => {
  assert.equal(validateModelForm(form()), null)
  assert.equal(validateModelForm(form({ baseUrl: '' })), null)
})

test('必填项与长度校验给出人话提示', () => {
  assert.equal(validateModelForm(form({ name: '  ' })), '请填写名称')
  assert.equal(validateModelForm(form({ name: 'x'.repeat(65) })), '名称最长 64 个字符')
  assert.equal(validateModelForm(form({ purposes: [] })), '请至少选择一个用途')
  assert.equal(validateModelForm(form({ provider: '' })), '请选择或填写供应商')
  assert.equal(validateModelForm(form({ model: '' })), '请填写模型名')
  assert.equal(validateModelForm(form({ model: 'x'.repeat(129) })), '模型名最长 128 个字符')
})

test('Base URL 必须是 http(s) 地址', () => {
  assert.equal(validateModelForm(form({ baseUrl: 'api.example.com' })), 'Base URL 不合法（示例：https://api.example.com）')
  assert.equal(validateModelForm(form({ baseUrl: 'ftp://example.com' })), 'Base URL 须以 http:// 或 https:// 开头')
  assert.equal(validateModelForm(form({ baseUrl: `https://e.com/${'x'.repeat(250)}` })), 'Base URL 最长 255 个字符')
})

test('按用途筛选：全部返回副本，单用途只留命中的', () => {
  const models = [entry({ id: 'mod_0000000000000001' }), entry({ id: 'mod_0000000000000002', purposes: ['asr'] })]
  const all = filterModelsByPurpose(models, 'all')
  assert.equal(all.length, 2)
  assert.notEqual(all, models)
  assert.deepEqual(
    filterModelsByPurpose(models, 'asr').map((m) => m.id),
    ['mod_0000000000000002'],
  )
  assert.deepEqual(filterModelsByPurpose(models, 'vlm'), [])
})

test('冷却剩余分钟：向上取整、已过期与非法值为 null', () => {
  const now = Date.parse('2026-12-31T00:00:00.000Z')
  assert.equal(cooldownMinutesLeft('2026-12-31T00:23:01.000Z', now), 24)
  assert.equal(cooldownMinutesLeft('2026-12-31T00:00:30.000Z', now), 1)
  assert.equal(cooldownMinutesLeft('2026-12-30T23:59:00.000Z', now), null)
  assert.equal(cooldownMinutesLeft(null, now), null)
  assert.equal(cooldownMinutesLeft('not-a-date', now), null)
})

test('状态文案与语义：启用 success / 已停用 neutral / 冷却 warn', () => {
  const now = Date.parse('2026-12-31T00:00:00.000Z')
  assert.deepEqual(modelStatusMeta(entry({ status: 'active' }), now), { label: '启用', tone: 'success' })
  assert.deepEqual(modelStatusMeta(entry({ status: 'disabled' }), now), { label: '已停用', tone: 'neutral' })
  assert.deepEqual(
    modelStatusMeta(entry({ status: 'cooling', cooldownUntil: '2026-12-31T00:23:01.000Z' }), now),
    { label: '冷却中 · 约 24 分钟', tone: 'warn' },
  )
  assert.deepEqual(modelStatusMeta(entry({ status: 'cooling' }), now), { label: '冷却中', tone: 'warn' })
})
