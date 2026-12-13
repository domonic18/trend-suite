import 'server-only'
import type { ApiTokenScope, SessionUser } from '@trend-suite/contracts'
import { getEnv } from '@/env'
import { hit } from '@/server/lib/rate-limit'
import {
  JSONRPC_ERROR,
  jsonRpcErr,
  jsonRpcOk,
  negotiateProtocolVersion,
  parseJsonRpcMessage,
  type JsonRpcResponse,
} from './protocol'
import { authenticateApiToken } from './tokens'
import { callOutboundTool, listOutboundToolsForScope } from './server-tools'

const SERVER_INFO = { name: 'trend-suite', version: '1.0.0' }
const RATE_WINDOW_MS = 60_000

export type McpDispatchContext = {
  actor: SessionUser
  scope: ApiTokenScope
}

export type McpDispatchResult =
  | { status: 202 }
  | { status: 200 | 400; body: JsonRpcResponse }

/**
 * 纯 JSON-RPC 2.0 调度入口（可在无网络单测中直接覆盖全部 MCP 方法与权限矩阵）。
 */
export async function dispatchMcpRequest(
  rawBody: unknown,
  ctx: McpDispatchContext,
): Promise<McpDispatchResult> {
  const parsed = parseJsonRpcMessage(rawBody)
  if (!parsed.ok) {
    return {
      status: 400,
      body: jsonRpcErr(parsed.id, parsed.code, parsed.message),
    }
  }

  const { message, isNotification } = parsed

  if (message.method === 'notifications/initialized' || (isNotification && message.method.startsWith('notifications/'))) {
    return { status: 202 }
  }

  const id = message.id ?? null

  switch (message.method) {
    case 'initialize': {
      const params =
        message.params && typeof message.params === 'object'
          ? (message.params as Record<string, unknown>)
          : {}
      const protocolVersion = negotiateProtocolVersion(params['protocolVersion'])
      return {
        status: 200,
        body: jsonRpcOk(id, {
          protocolVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
        }),
      }
    }

    case 'ping':
      return { status: 200, body: jsonRpcOk(id, {}) }

    case 'tools/list':
      return {
        status: 200,
        body: jsonRpcOk(id, { tools: listOutboundToolsForScope(ctx.scope) }),
      }

    case 'tools/call': {
      const params =
        message.params && typeof message.params === 'object' && !Array.isArray(message.params)
          ? (message.params as Record<string, unknown>)
          : null
      if (!params || typeof params['name'] !== 'string' || params['name'].trim().length === 0) {
        return {
          status: 200,
          body: jsonRpcErr(id, JSONRPC_ERROR.INVALID_PARAMS, 'tools/call 缺少必填参数 name'),
        }
      }
      const rawArgs = params['arguments']
      if (rawArgs !== undefined && (typeof rawArgs !== 'object' || rawArgs === null || Array.isArray(rawArgs))) {
        return {
          status: 200,
          body: jsonRpcErr(id, JSONRPC_ERROR.INVALID_PARAMS, 'tools/call 的 arguments 必须为对象'),
        }
      }
      const outcome = await callOutboundTool(
        ctx.actor,
        ctx.scope,
        params['name'],
        (rawArgs as Record<string, unknown> | undefined) ?? {},
      )
      if (!outcome.found) {
        return {
          status: 200,
          body: jsonRpcErr(id, JSONRPC_ERROR.METHOD_NOT_FOUND, `未知的 MCP 工具：${params['name']}`),
        }
      }
      return { status: 200, body: jsonRpcOk(id, outcome.result) }
    }

    default:
      if (isNotification) return { status: 202 }
      return {
        status: 200,
        body: jsonRpcErr(id, JSONRPC_ERROR.METHOD_NOT_FOUND, `不支持的 MCP 方法：${message.method}`),
      }
  }
}

function bearerFrom(req: Request): string | null {
  const header = req.headers.get('authorization')
  if (!header) return null
  const match = header.match(/^Bearer\s+(.+)$/i)
  return match?.[1]?.trim() ?? null
}

/** HTTP 层入口（POST /v1/mcp）：Bearer 令牌鉴权 → 按令牌限流 → 无状态 Streamable HTTP JSON 调度。 */
export async function handleMcpHttpPost(req: Request): Promise<Response> {
  const rawToken = bearerFrom(req)
  if (!rawToken) {
    return Response.json(
      { error: { code: 'unauthenticated', message: '缺少 Authorization: Bearer 令牌' } },
      { status: 401, headers: { 'cache-control': 'no-store' } },
    )
  }

  const auth = await authenticateApiToken(rawToken)
  if (!auth) {
    return Response.json(
      { error: { code: 'unauthenticated', message: 'API 令牌无效、已过期或已吊销' } },
      { status: 401, headers: { 'cache-control': 'no-store' } },
    )
  }

  const limit = getEnv().RATE_LIMIT_MCP_PER_MINUTE
  const rl = hit(`mcp:${auth.tokenId}`, limit, RATE_WINDOW_MS)
  if (!rl.allowed) {
    return Response.json(
      { error: { code: 'too_many_requests', message: '请求过于频繁，请稍后再试' } },
      {
        status: 429,
        headers: {
          'cache-control': 'no-store',
          'retry-after': String(Math.max(1, rl.retryAfterS)),
        },
      },
    )
  }

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return Response.json(jsonRpcErr(null, JSONRPC_ERROR.PARSE_ERROR, '请求体不是合法的 JSON'), {
      status: 400,
      headers: { 'cache-control': 'no-store' },
    })
  }

  const result = await dispatchMcpRequest(body, { actor: auth.user, scope: auth.scope })
  if (result.status === 202) {
    return new Response(null, { status: 202, headers: { 'cache-control': 'no-store' } })
  }
  return Response.json(result.body, {
    status: result.status,
    headers: { 'cache-control': 'no-store' },
  })
}

export function handleMcpMethodNotAllowed(): Response {
  return Response.json(
    { error: { code: 'invalid_request', message: '本服务端采用无状态 Streamable HTTP JSON 模式，请使用 POST /v1/mcp' } },
    {
      status: 405,
      headers: {
        allow: 'POST',
        'cache-control': 'no-store',
      },
    },
  )
}
