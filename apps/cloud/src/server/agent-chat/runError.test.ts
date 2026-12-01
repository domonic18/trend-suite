import { test } from 'node:test'
import assert from 'node:assert/strict'
import { friendlyRunError } from './runError'

/**
 * 模型不可用的教师口径归一：生产实案是 MiniMax 429（Token Plan 用量上限），
 * 原始报错带整段 JSON 响应体——归一后才进对话流与大纲生成页的失败横幅。
 */

test('额度类（429 / 配额 / 用量上限 / Token Plan）→ 联系运营', () => {
  const raw =
    '上游返回 429：{"type":"error","error":{"type":"rate_limit_error","message":"已达到 Token Plan 用量上限：请升级 Token Plan 套餐或购买积分补充用量。 (2056)"},"request_id":"075db169ef09"}'
  assert.equal(friendlyRunError(raw), '模型额度已用尽——请联系运营补充额度或更换模型')
  assert.match(friendlyRunError('quota exceeded'), /额度/)
  assert.match(friendlyRunError('rate limit reached'), /额度/)
})

test('密钥与配置类 → 联系运营检查配置', () => {
  assert.match(friendlyRunError('上游返回 401：invalid api key'), /密钥/)
  assert.match(friendlyRunError('上游返回 403：forbidden'), /密钥/)
  assert.match(friendlyRunError('没有可用模型：请先在运营控制台绑定'), /还没有可用的模型配置/)
})

test('瞬态类（超时 / 连接）→ 稍后重试', () => {
  assert.match(friendlyRunError('模型调用超时'), /超时/)
  assert.match(friendlyRunError('模型连接失败：fetch failed'), /连接失败/)
  assert.match(friendlyRunError('network ECONNREFUSED'), /连接失败/)
})

test('兜底：保留截断后的原始摘要供排查（不吞事实）', () => {
  const out = friendlyRunError('某种没见过的上游错误 ' + 'x'.repeat(300))
  assert.match(out, /^模型调用失败/)
  assert.ok(out.length < 150, '原始摘要要截断，不整段怼给教师')
})