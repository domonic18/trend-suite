import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ApiError, isUnauthorized } from './http'

/**
 * 会话判定的唯一判据：只有 401 算「令牌无效」。
 *
 * 其余失败（网络抖动、请求被页面跳转中断）若也清令牌，会把正在用的人
 * 踢回登录页——浏览器实测：登录后立刻刷新页面必现。
 */

test('判据：401 → 令牌无效，该清', () => {
  assert.equal(isUnauthorized(new ApiError('未登录', 401, 'unauthorized')), true)
})

test('判据：其它状态码 → 不是令牌问题，不该清', () => {
  for (const status of [400, 403, 404, 500, 502, 503]) {
    assert.equal(isUnauthorized(new ApiError('x', status)), false, String(status))
  }
})

test('判据：非 ApiError（网络错误 / 请求中断）→ 不是令牌问题', () => {
  assert.equal(isUnauthorized(new TypeError('Failed to fetch')), false)
  assert.equal(isUnauthorized(new DOMException('Aborted', 'AbortError')), false)
  assert.equal(isUnauthorized(null), false)
  assert.equal(isUnauthorized(undefined), false)
  assert.equal(isUnauthorized('boom'), false)
})
