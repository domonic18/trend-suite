/**
 * 共享 JSON-RPC 2.0 与 MCP 协议常量及帧构造（零第三方运行时依赖）。
 */

export const MCP_SUPPORTED_VERSIONS = ['2025-06-18', '2025-03-26'] as const
export const MCP_DEFAULT_PROTOCOL_VERSION = '2025-06-18'

export const JSONRPC_ERROR = {
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
} as const

export type JsonRpcId = string | number | null

export type JsonRpcRequest = {
  jsonrpc: '2.0'
  id?: JsonRpcId
  method: string
  params?: unknown
}

export type JsonRpcErrorObject = {
  code: number
  message: string
  data?: unknown
}

export type JsonRpcSuccessResponse = {
  jsonrpc: '2.0'
  id: JsonRpcId
  result: unknown
}

export type JsonRpcErrorResponse = {
  jsonrpc: '2.0'
  id: JsonRpcId
  error: JsonRpcErrorObject
}

export type JsonRpcResponse = JsonRpcSuccessResponse | JsonRpcErrorResponse

export type McpTextContent = {
  type: 'text'
  text: string
}

export type McpCallToolResult = {
  content: McpTextContent[]
  isError?: boolean
}

export function jsonRpcOk(id: JsonRpcId, result: unknown): JsonRpcSuccessResponse {
  return { jsonrpc: '2.0', id, result }
}

export function jsonRpcErr(
  id: JsonRpcId,
  code: number,
  message: string,
  data?: unknown,
): JsonRpcErrorResponse {
  return {
    jsonrpc: '2.0',
    id,
    error: {
      code,
      message,
      ...(data !== undefined ? { data } : {}),
    },
  }
}

export type ParsedJsonRpc =
  | { ok: true; message: JsonRpcRequest; isNotification: boolean }
  | { ok: false; id: JsonRpcId; code: number; message: string }

function isValidId(value: unknown): value is JsonRpcId {
  return value === null || typeof value === 'string' || typeof value === 'number'
}

/** 校验单条 JSON-RPC 2.0 请求帧；批量数组直接按 -32600 拒绝。 */
export function parseJsonRpcMessage(raw: unknown): ParsedJsonRpc {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ok: false,
      id: null,
      code: JSONRPC_ERROR.INVALID_REQUEST,
      message: Array.isArray(raw) ? '不支持 JSON-RPC 批量数组请求' : '无效的 JSON-RPC 请求体',
    }
  }
  const obj = raw as Record<string, unknown>
  const hasId = 'id' in obj && obj['id'] !== undefined
  const id: JsonRpcId = hasId && isValidId(obj['id']) ? obj['id'] : null

  if (obj['jsonrpc'] !== '2.0') {
    return {
      ok: false,
      id,
      code: JSONRPC_ERROR.INVALID_REQUEST,
      message: 'jsonrpc 字段必须为 "2.0"',
    }
  }
  if (typeof obj['method'] !== 'string' || obj['method'].trim().length === 0) {
    return {
      ok: false,
      id,
      code: JSONRPC_ERROR.INVALID_REQUEST,
      message: 'method 字段必须为非空字符串',
    }
  }
  if (hasId && !isValidId(obj['id'])) {
    return {
      ok: false,
      id: null,
      code: JSONRPC_ERROR.INVALID_REQUEST,
      message: 'id 字段类型不合法',
    }
  }
  const message: JsonRpcRequest = {
    jsonrpc: '2.0',
    method: obj['method'],
    ...(hasId ? { id } : {}),
    ...('params' in obj ? { params: obj['params'] } : {}),
  }
  return {
    ok: true,
    message,
    isNotification: !hasId,
  }
}

export function negotiateProtocolVersion(requested: unknown): string {
  if (
    typeof requested === 'string' &&
    (MCP_SUPPORTED_VERSIONS as readonly string[]).includes(requested)
  ) {
    return requested
  }
  return MCP_DEFAULT_PROTOCOL_VERSION
}
