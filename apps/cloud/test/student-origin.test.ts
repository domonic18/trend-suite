import assert from 'node:assert/strict'
import { test } from 'node:test'
import { originOf } from '@/server/student/service'

function request(headers: Record<string, string> = {}): Request {
  return new Request('https://localhost:3940/v1/auth/device/code', { headers })
}

test('反代后面优先取 x-forwarded-host 与 x-forwarded-proto（多值取首个）', () => {
  const req = request({
    'x-forwarded-host': 'trend.example.com, internal.example.com',
    'x-forwarded-proto': 'https, http',
  })
  assert.equal(originOf(req), 'https://trend.example.com')
})

test('没有转发头时退回 Host 头，协议沿用请求自身', () => {
  assert.equal(originOf(request({ host: 'trend.example.com' })), 'https://trend.example.com')
})

test('都没有时退回请求 URL 的 origin', () => {
  assert.equal(originOf(request()), 'https://localhost:3940')
})
