import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  isSensitiveKey,
  prepareToolTrace,
  REDACTED,
  redactText,
  redactValue,
  TRACE_BUDGET_BYTES,
  TRUNCATE_MARKER,
} from './mask'

test('敏感键识别：屏蔽凭据键但不误伤 tokensIn / maxTokens 等统计字段', () => {
  for (const key of [
    'token',
    'access_token',
    'accessToken',
    'api_key',
    'apiKey',
    'X-API-Key',
    'password',
    'userPassword',
    'secret',
    'auth_secret',
    'clientSecret',
    'authorization',
    'Authorization',
    'cookie',
    'private_key',
  ]) {
    assert.equal(isSensitiveKey(key), true, `应识别为敏感键: ${key}`)
  }

  for (const safe of [
    'tokensIn',
    'tokensOut',
    'tokens_cached',
    'maxTokens',
    'totalTokens',
    'sectionTitle',
    'markdown',
    'query',
    'keyframe',
  ]) {
    assert.equal(isSensitiveKey(safe), false, `不应误伤非敏感键: ${safe}`)
  }
})

test('文本与嵌套 JSON 脱敏：Bearer / data base64 / tsk_ / 敏感字段递归掩码', () => {
  assert.equal(
    redactText('Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig'),
    `Authorization: Bearer ${REDACTED}`,
  )
  assert.equal(
    redactText('img=data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB'),
    `img=data:image/png;base64,${REDACTED}`,
  )
  assert.equal(
    redactText('key=tsk_0123456789abcdef0123456789abcdef'),
    `key=tsk_${REDACTED}`,
  )

  const nested = redactValue({
    query: '均线',
    headers: {
      Authorization: 'Bearer secret123456',
      'X-Custom': 'Bearer abcdef123456',
    },
    nested: [{ api_key: 'sk-1234567890', tokensIn: 120 }],
  }) as Record<string, unknown>

  assert.equal(nested.query, '均线')
  assert.deepEqual(nested.headers, {
    Authorization: REDACTED,
    'X-Custom': `Bearer ${REDACTED}`,
  })
  assert.deepEqual(nested.nested, [{ api_key: REDACTED, tokensIn: 120 }])
})

test('48KB 总预算：未超限不截断；超限时优先截断 result 保留完整 args', () => {
  const small = prepareToolTrace({ query: 'hello' }, 'ok')
  assert.equal(small.truncated, false)
  assert.deepEqual(small.args, { query: 'hello' })
  assert.equal(small.result, 'ok')

  const bigResult = '回执内容'.repeat(10000) // ~120KB UTF-8
  const trimmed = prepareToolTrace({ query: '保留完整入参', limit: 10 }, bigResult)
  assert.equal(trimmed.truncated, true)
  assert.deepEqual(trimmed.args, { query: '保留完整入参', limit: 10 })
  assert.ok(trimmed.result?.endsWith(TRUNCATE_MARKER))
  const totalBytes =
    Buffer.byteLength(JSON.stringify(trimmed.args), 'utf8') +
    Buffer.byteLength(trimmed.result ?? '', 'utf8')
  assert.ok(totalBytes <= TRACE_BUDGET_BYTES, `总字节 ${totalBytes} 超过预算 ${TRACE_BUDGET_BYTES}`)
})

test('args 自身超过预算时：先截断 result 再裁剪 args，总字节严格不超限', () => {
  const hugeArgs = {
    title: '第一章',
    product: { markdown: '正文'.repeat(15000) }, // ~90KB UTF-8
  }
  const res = prepareToolTrace(hugeArgs, '已落库')
  assert.equal(res.truncated, true)
  assert.equal(res.result, TRUNCATE_MARKER)
  const totalBytes =
    Buffer.byteLength(JSON.stringify(res.args), 'utf8') +
    Buffer.byteLength(res.result ?? '', 'utf8')
  assert.ok(totalBytes <= TRACE_BUDGET_BYTES, `总字节 ${totalBytes} 超过预算 ${TRACE_BUDGET_BYTES}`)
  assert.equal((res.args as { title?: string }).title, '第一章', '尽量保留字段结构供契约渲染')
})

test('ToolMessage 对象与 JSON 字符串回执均能递归脱敏', () => {
  const res = prepareToolTrace(
    { password: 'pw' },
    { content: JSON.stringify({ ok: true, apiKey: 'sk-xyz', data: 'ok' }) },
  )
  assert.deepEqual(res.args, { password: REDACTED })
  assert.equal(res.result, JSON.stringify({ ok: true, apiKey: REDACTED, data: 'ok' }))
})
