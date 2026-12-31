import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ModelEntryView } from '@trend-suite/contracts'
import { usableModels } from './binding-options'

function model(overrides: Partial<ModelEntryView> = {}): ModelEntryView {
  return {
    id: 'mod_0000000000000001',
    name: '内容生成',
    purposes: ['llm'],
    provider: 'minimax',
    protocol: 'openai',
    model: 'MiniMax-M3.1-Flash',
    baseUrl: null,
    apiKeyMasked: '****',
    status: 'active',
    isDefault: false,
    cooldownUntil: null,
    lastTestedAt: null,
    lastTestResult: null,
    lastTestLatencyMs: null,
    lastTestError: null,
    createdAt: '2026-12-31T00:00:00.000Z',
    updatedAt: '2026-12-31T00:00:00.000Z',
    ...overrides,
  }
}

test('槽位可选模型：只留用途匹配且启用的条目，备用再排除当前主模型', () => {
  const active = model()
  const cooling = model({ id: 'mod_0000000000000002', status: 'cooling' })
  const otherPurpose = model({ id: 'mod_0000000000000003', purposes: ['vlm'] })
  const models = [active, cooling, otherPurpose]

  assert.deepEqual(usableModels(models, 'llm').map((item) => item.id), [active.id])
  assert.deepEqual(usableModels(models, 'vlm').map((item) => item.id), [otherPurpose.id])
  assert.deepEqual(usableModels(models, 'llm', active.id), [], '只剩主模型时备用列表为空')
  assert.deepEqual(usableModels(models, 'image'), [], '没有匹配用途时为空')
  assert.notEqual(usableModels(models, 'llm'), models, '返回新数组，不改入参')
})
