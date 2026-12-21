import { test } from 'node:test'
import assert from 'node:assert/strict'
import { classifyDraftFailure } from '../src/draft-failure'

/**
 * 起草失败归因（呈现层）：同一句「起草失败」下面可能是完全不同的事，
 * 教师该做什么也不同——配额用尽要去联系运营，改目录没用。生成阶段没有
 * 模型轮次：重试 = 再入队一次起草，retryable 决定横幅给不给按钮。
 */

test('归因：上游 429 配额用尽 → 提示联系运营，重试也没用', () => {
  const failure = classifyDraftFailure({
    errorCode: 'llm_upstream',
    errorMessage: '上游返回 429：已达到 Token Plan 用量上限',
  })
  assert.equal(failure.retryable, false)
  assert.ok(failure.text.includes('配额'))
  assert.ok(failure.text.includes('运营'))
})

test('归因：上游 429 的其它措辞同样判配额', () => {
  assert.equal(
    classifyDraftFailure({ errorCode: 'llm_upstream', errorMessage: 'HTTP 429 rate limit' }).retryable,
    false,
  )
})

test('归因：上游其它故障 → 可直接重试，不用改目标或目录', () => {
  const failure = classifyDraftFailure({
    errorCode: 'llm_upstream',
    errorMessage: 'socket hang up',
  })
  assert.equal(failure.retryable, true)
  assert.ok(failure.text.includes('稍后重试'))
})

test('归因：参数与内容类失败 → 可重试，文案指路改目标或目录', () => {
  for (const code of [
    'plan_input_missing',
    'outline_draft_empty',
    'llm_schema',
    'llm_bad_json',
    'plan_self_check_failed',
  ]) {
    const failure = classifyDraftFailure({ errorCode: code, errorMessage: null })
    assert.equal(failure.retryable, true, code)
    assert.ok(failure.text.includes('重新提交'), code)
  }
})

test('归因：素材没理解结果 → 不给重试按钮（那是素材页的事）', () => {
  const failure = classifyDraftFailure({ errorCode: 'material_not_understood', errorMessage: null })
  assert.equal(failure.retryable, false)
  assert.ok(failure.text.includes('素材页'))
})

test('归因：超时与截断是上游的问题 → 可直接重试，别让教师改目标或目录', () => {
  for (const code of ['llm_timeout', 'llm_network', 'llm_truncated']) {
    const failure = classifyDraftFailure({ errorCode: code, errorMessage: null })
    assert.equal(failure.retryable, true, code)
    assert.ok(failure.text.includes('直接重试'), code)
  }
})

test('归因：认不出的失败给出原文，不编原因', () => {
  const failure = classifyDraftFailure({ errorCode: 'weird_code', errorMessage: '炸了' })
  assert.equal(failure.retryable, true)
  assert.ok(failure.text.includes('炸了'))
})

test('归因：没有任务信息时也不报错，给一句兜底', () => {
  const failure = classifyDraftFailure(null)
  assert.equal(failure.retryable, true)
  assert.ok(failure.text.length > 0)
})
