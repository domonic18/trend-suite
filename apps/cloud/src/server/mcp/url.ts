import type { McpAuthKind } from '@trend-suite/contracts'

export const MAX_MCP_URL_LENGTH = 2048

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

export function isLoopbackHost(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname.trim().toLowerCase())
}

export type UrlValidationResult =
  | { ok: true; normalized: string }
  | { ok: false; message: string }

/**
 * 第三方 MCP 服务地址校验（arch/02 §16）：
 * - 仅允许 http: / https:
 * - 禁止 userinfo（user:pass@host）与片段 #hash，总长 ≤ 2048
 * - 当认证方式为 bearer 时，除本机回环（localhost/127.0.0.1/::1）外强制 https://
 */
export function validateMcpUrl(rawUrl: string, authKind: McpAuthKind): UrlValidationResult {
  const trimmed = rawUrl.trim()
  if (trimmed.length === 0) {
    return { ok: false, message: '服务地址不能为空' }
  }
  if (trimmed.length > MAX_MCP_URL_LENGTH) {
    return { ok: false, message: `服务地址长度不能超过 ${MAX_MCP_URL_LENGTH} 个字符` }
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return { ok: false, message: '服务地址不是合法的 URL' }
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, message: '服务地址仅支持 http:// 或 https:// 协议' }
  }
  if (parsed.username || parsed.password) {
    return { ok: false, message: '服务地址不允许包含用户名或密码（请改用 Bearer 认证）' }
  }
  if (parsed.hash) {
    return { ok: false, message: '服务地址不允许包含 # 片段标识' }
  }
  if (!parsed.hostname) {
    return { ok: false, message: '服务地址缺少主机名' }
  }
  if (authKind === 'bearer' && parsed.protocol === 'http:' && !isLoopbackHost(parsed.hostname)) {
    return {
      ok: false,
      message: '带 Bearer 令牌的远端地址必须使用 https://（仅本机回环允许 http://）',
    }
  }
  return { ok: true, normalized: parsed.toString() }
}

const MAX_ERROR_LEN = 400

/** 脱敏外部 MCP 错误消息，避免远端错误体或 URL 回显任何凭据。 */
export function redactMcpError(raw: string, secrets: readonly (string | null | undefined)[] = []): string {
  let out = raw.replace(/\s+/g, ' ').trim()
  for (const secret of secrets) {
    if (secret && secret.length >= 4) {
      out = out.split(secret).join('[REDACTED]')
    }
  }
  out = out.replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]')
  out = out.replace(/tsk_[A-Za-z0-9_-]{8,}/g, 'tsk_[REDACTED]')
  out = out.replace(/([?&](?:api_?key|token|secret|password|authorization)=)[^&\s]+/gi, '$1[REDACTED]')
  if (out.length > MAX_ERROR_LEN) {
    return `${out.slice(0, MAX_ERROR_LEN - 1)}…`
  }
  return out || '连接 MCP 服务失败'
}
