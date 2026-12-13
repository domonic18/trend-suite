import { test } from 'node:test'
import assert from 'node:assert/strict'
import { friendlyModelError } from '../src/index'

/**
 * 模型不可用的教师口径归一（前后端同源）：生产实案是 MiniMax 429
 * （Token Plan 用量上限），原始报错带整段 JSON 响应体——引擎落 run_failed
 * 与大纲生成页渲染存量旧事件都必须先归一。
 */

test('额度类（429 / 配额 / 用量上限 / Token Plan）→ 联系运营', () => {
  const raw =
    '上游返回 429：{"type":"error","error":{"type":"rate_limit_error","message":"已达到 Token Plan 用量上限：请升级 Token Plan 套餐或购买积分补充用量。 (2056)"},"request_id":"075db169ef09"}'
  assert.equal(friendlyModelError(raw), '模型额度已用尽——请联系运营补充额度或更换模型')
  assert.match(friendlyModelError('quota exceeded'), /额度/)
  assert.match(friendlyModelError('rate limit reached'), /额度/)
  // 预算触线（生产节级 worker 的 daily budget）同一口径：教师看「额度」不看内部码。
  assert.match(friendlyModelError('budget_exhausted: 今日预算已用完'), /额度/)
})

test('密钥与配置类 → 联系运营检查配置', () => {
  assert.match(friendlyModelError('上游返回 401：invalid api key'), /密钥/)
  assert.match(friendlyModelError('上游返回 403：forbidden'), /密钥/)
  assert.match(friendlyModelError('没有可用模型：请先在运营控制台绑定'), /还没有可用的模型配置/)
})

test('瞬态类（超时 / 连接）→ 稍后重试', () => {
  assert.match(friendlyModelError('模型调用超时'), /超时/)
  assert.match(friendlyModelError('模型连接失败：fetch failed'), /连接失败/)
  assert.match(friendlyModelError('network ECONNREFUSED'), /连接失败/)
})

test('墙钟取消（llm_canceled）→ 时间上限口径，不漏内部码', () => {
  // 节运行墙钟 abort 在途模型调用：引擎按可重试失败重跑，教师看「时间上限」不看 llm_canceled。
  const out = friendlyModelError('llm_canceled: 模型调用已取消（节运行墙钟到期或收到停止请求）')
  assert.equal(out, '本节运行超过时间上限被取消——稍后自动重试')
})

test('兜底：保留截断后的原始摘要供排查（不吞事实）', () => {
  const out = friendlyModelError('某种没见过的上游错误 ' + 'x'.repeat(300))
  assert.match(out, /^模型调用失败/)
  assert.ok(out.length < 150, '原始摘要要截断，不整段怼给教师')
})

test('兜底：空 message 不产空括号（生产实案：上游抛空 message 的 Error）', () => {
  assert.equal(friendlyModelError(''), '模型调用失败——稍后重试或联系运营（原因不明，请稍后重试）')
  assert.equal(friendlyModelError('   '), '模型调用失败——稍后重试或联系运营（原因不明，请稍后重试）')
})
