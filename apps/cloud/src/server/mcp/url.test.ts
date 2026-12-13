import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isLoopbackHost, redactMcpError, validateMcpUrl } from './url'

test('validateMcpUrl 接受合法 HTTP/HTTPS 并校验 Bearer 远端强制 HTTPS 规则', () => {
  assert.deepEqual(validateMcpUrl('https://mcp.example.com/v1/mcp', 'bearer'), {
    ok: true,
    normalized: 'https://mcp.example.com/v1/mcp',
  })
  assert.deepEqual(validateMcpUrl('http://mcp.example.com/mcp', 'none'), {
    ok: true,
    normalized: 'http://mcp.example.com/mcp',
  })

  // 远端带 Bearer 强制 HTTPS
  const remoteHttp = validateMcpUrl('http://mcp.example.com/mcp', 'bearer')
  assert.equal(remoteHttp.ok, false)

  // 本机回环放行 HTTP + Bearer
  for (const loopback of [
    'http://localhost:8999/mcp',
    'http://127.0.0.1:8999/mcp',
    'http://[::1]:8999/mcp',
  ]) {
    const res = validateMcpUrl(loopback, 'bearer')
    assert.equal(res.ok, true, `回环地址应放行：${loopback}`)
  }

  assert.equal(isLoopbackHost('localhost'), true)
  assert.equal(isLoopbackHost('127.0.0.1'), true)
  assert.equal(isLoopbackHost('::1'), true)
  assert.equal(isLoopbackHost('[::1]'), true)
  assert.equal(isLoopbackHost('example.com'), false)
})

test('validateMcpUrl 拒绝非法协议、userinfo、fragment 与超长地址', () => {
  assert.equal(validateMcpUrl('ftp://example.com/mcp', 'none').ok, false)
  assert.equal(validateMcpUrl('file:///etc/passwd', 'none').ok, false)
  assert.equal(validateMcpUrl('https://user:pass@example.com/mcp', 'none').ok, false)
  assert.equal(validateMcpUrl('https://example.com/mcp#frag', 'none').ok, false)
  assert.equal(validateMcpUrl(`https://example.com/${'a'.repeat(2050)}`, 'none').ok, false)
  assert.equal(validateMcpUrl('not-a-url', 'none').ok, false)
})

test('redactMcpError 脱敏 Bearer、tsk_ 令牌、URL 查询串与显式密钥', () => {
  const raw =
    'upstream 500 https://mcp.example.com/sse?token=abc_xyz_999&api_key=k_777 Authorization: Bearer sk-secret-1234567890 tsk_live_secret_token rawSecretVal'
  const masked = redactMcpError(raw, ['rawSecretVal'])
  assert.ok(!masked.includes('sk-secret-1234567890'))
  assert.ok(!masked.includes('abc_xyz_999'))
  assert.ok(!masked.includes('k_777'))
  assert.ok(!masked.includes('tsk_live_secret_token'))
  assert.ok(!masked.includes('rawSecretVal'))
  assert.ok(masked.includes('Bearer [REDACTED]'))
  assert.ok(masked.includes('tsk_[REDACTED]'))
})
