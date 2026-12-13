import 'server-only'
import type { McpToolDescriptor, McpTransport } from '@trend-suite/contracts'
import { MCP_DEFAULT_PROTOCOL_VERSION, type JsonRpcResponse } from './protocol'
import { redactMcpError } from './url'

const INIT_TIMEOUT_MS = 10_000
const LIST_TIMEOUT_MS = 15_000
const CALL_TIMEOUT_MS = 60_000
const MAX_LIST_PAGES = 20

const CLIENT_INFO = { name: 'trend-suite', version: '1.0.0' }

export type McpClientConfig = {
  transport: McpTransport
  url: string
  authToken?: string | null
  cacheKey?: string
}

export type McpDiscoveryResult = {
  tools: McpToolDescriptor[]
  latencyMs: number
  serverName?: string
  serverVersion?: string
}

export type McpCallOutcome = {
  ok: boolean
  text: string
}

type CachedSession = {
  sessionId: string
  protocolVersion: string
}

const sessionCache = new Map<string, CachedSession>()

export function clearMcpSessionCache(cacheKey?: string): void {
  if (cacheKey) {
    sessionCache.delete(cacheKey)
  } else {
    sessionCache.clear()
  }
}

let rpcSeq = 1
function nextRpcId(): number {
  rpcSeq = rpcSeq >= Number.MAX_SAFE_INTEGER - 1 ? 1 : rpcSeq + 1
  return rpcSeq
}

function authHeaders(token: string | null | undefined): Record<string, string> {
  return token ? { authorization: `Bearer ${token}` } : {}
}

function normalizeSchema(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { type: 'object', properties: {} }
  }
  const obj = raw as Record<string, unknown>
  if (typeof obj['type'] === 'string') return obj
  return { type: 'object', ...obj }
}

function normalizeTools(raw: unknown): McpToolDescriptor[] {
  if (!Array.isArray(raw)) return []
  const out: McpToolDescriptor[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const obj = item as Record<string, unknown>
    const name = typeof obj['name'] === 'string' ? obj['name'].trim() : ''
    if (!name) continue
    const description = typeof obj['description'] === 'string' ? obj['description'] : ''
    const inputSchema = normalizeSchema(obj['inputSchema'])
    out.push({ name, description, inputSchema })
  }
  return out
}

function extractCallOutcome(result: unknown): McpCallOutcome {
  if (!result || typeof result !== 'object') {
    return { ok: true, text: result === undefined ? '' : String(result) }
  }
  const obj = result as Record<string, unknown>
  const isError = obj['isError'] === true
  const blocks = Array.isArray(obj['content']) ? obj['content'] : null
  if (blocks) {
    const parts: string[] = []
    for (const block of blocks) {
      if (!block || typeof block !== 'object') continue
      const b = block as Record<string, unknown>
      if (b['type'] === 'text' && typeof b['text'] === 'string') {
        parts.push(b['text'])
      } else if (b['type'] === 'resource' && b['resource'] && typeof b['resource'] === 'object') {
        const res = b['resource'] as Record<string, unknown>
        if (typeof res['text'] === 'string') parts.push(res['text'])
        else parts.push(JSON.stringify(res))
      } else {
        parts.push(JSON.stringify(b))
      }
    }
    return { ok: !isError, text: parts.join('\n') }
  }
  return { ok: !isError, text: JSON.stringify(result) }
}

// ---------------------------------------------------------------- SSE 帧增量解析器

type SseFrame = {
  event: string
  data: string
}

function createSseParser(onFrame: (frame: SseFrame) => void) {
  let buffer = ''
  let eventName = 'message'
  let dataLines: string[] = []

  function flushEvent() {
    if (dataLines.length > 0) {
      onFrame({ event: eventName || 'message', data: dataLines.join('\n') })
    }
    eventName = 'message'
    dataLines = []
  }

  function processLine(rawLine: string) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
    if (line === '') {
      flushEvent()
      return
    }
    if (line.startsWith(':')) return
    const colon = line.indexOf(':')
    const field = colon === -1 ? line : line.slice(0, colon)
    let value = colon === -1 ? '' : line.slice(colon + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    if (field === 'event') {
      eventName = value || 'message'
    } else if (field === 'data') {
      dataLines.push(value)
    }
  }

  return {
    push(chunk: string) {
      buffer += chunk
      let idx = buffer.indexOf('\n')
      while (idx !== -1) {
        const line = buffer.slice(0, idx)
        buffer = buffer.slice(idx + 1)
        processLine(line)
        idx = buffer.indexOf('\n')
      }
    },
    end() {
      if (buffer.length > 0) {
        processLine(buffer)
        buffer = ''
      }
      flushEvent()
    },
  }
}

async function readSseJsonRpcResponse(res: Response, expectedId: number): Promise<JsonRpcResponse> {
  if (!res.body) throw new Error('远端 SSE 响应体为空')
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let matched: JsonRpcResponse | null = null

  const parser = createSseParser((frame) => {
    if (matched) return
    const trimmed = frame.data.trim()
    if (!trimmed) return
    try {
      const msg = JSON.parse(trimmed) as Record<string, unknown>
      if (msg && typeof msg === 'object' && msg['id'] === expectedId) {
        matched = msg as unknown as JsonRpcResponse
      }
    } catch {
      // 忽略非 JSON 帧或服务端日志帧
    }
  })

  try {
    while (!matched) {
      const { value, done } = await reader.read()
      if (done) break
      if (value) {
        parser.push(decoder.decode(value, { stream: true }))
      }
    }
    if (!matched) {
      parser.push(decoder.decode())
      parser.end()
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }

  if (!matched) {
    throw new Error('未在 SSE 响应流中收到匹配的 JSON-RPC 响应')
  }
  return matched
}

function unwrapJsonRpc(msg: JsonRpcResponse): unknown {
  if ('error' in msg && msg.error) {
    throw new Error(msg.error.message || `远端返回错误码 ${msg.error.code}`)
  }
  return (msg as { result?: unknown }).result
}

// ---------------------------------------------------------------- Streamable HTTP 客户端

class HttpStatusError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error(`请求超时（>${Math.round(timeoutMs / 1000)}s）`)), timeoutMs)
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

async function streamableRpc(
  cfg: McpClientConfig,
  method: string,
  params: unknown,
  timeoutMs: number,
  session: CachedSession | null,
): Promise<{ result: unknown; sessionId: string | null }> {
  const id = nextRpcId()
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    'mcp-protocol-version': session?.protocolVersion ?? MCP_DEFAULT_PROTOCOL_VERSION,
    ...authHeaders(cfg.authToken),
  }
  if (session?.sessionId) {
    headers['mcp-session-id'] = session.sessionId
  }

  const res = await fetchWithTimeout(
    cfg.url,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ jsonrpc: '2.0', id, method, ...(params !== undefined ? { params } : {}) }),
    },
    timeoutMs,
  )

  const newSessionId = res.headers.get('mcp-session-id') ?? session?.sessionId ?? null

  if (!res.ok) {
    const bodyText = await res.text().catch(() => '')
    throw new HttpStatusError(res.status, `HTTP ${res.status}${bodyText ? `：${bodyText.slice(0, 200)}` : ''}`)
  }

  const contentType = (res.headers.get('content-type') ?? '').toLowerCase()
  const rpcMsg: JsonRpcResponse = contentType.includes('text/event-stream')
    ? await readSseJsonRpcResponse(res, id)
    : ((await res.json()) as JsonRpcResponse)

  return { result: unwrapJsonRpc(rpcMsg), sessionId: newSessionId }
}

async function streamableNotifyInitialized(
  cfg: McpClientConfig,
  session: CachedSession | null,
): Promise<void> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    'mcp-protocol-version': session?.protocolVersion ?? MCP_DEFAULT_PROTOCOL_VERSION,
    ...authHeaders(cfg.authToken),
  }
  if (session?.sessionId) {
    headers['mcp-session-id'] = session.sessionId
  }
  await fetchWithTimeout(
    cfg.url,
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    },
    INIT_TIMEOUT_MS,
  ).catch(() => undefined)
}

async function streamableInitialize(
  cfg: McpClientConfig,
): Promise<{ session: CachedSession | null; serverName?: string; serverVersion?: string }> {
  const { result, sessionId } = await streamableRpc(
    cfg,
    'initialize',
    {
      protocolVersion: MCP_DEFAULT_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: CLIENT_INFO,
    },
    INIT_TIMEOUT_MS,
    null,
  )
  const obj = result && typeof result === 'object' ? (result as Record<string, unknown>) : {}
  const protocolVersion =
    typeof obj['protocolVersion'] === 'string' && obj['protocolVersion'].length > 0
      ? obj['protocolVersion']
      : MCP_DEFAULT_PROTOCOL_VERSION
  const serverInfo =
    obj['serverInfo'] && typeof obj['serverInfo'] === 'object'
      ? (obj['serverInfo'] as Record<string, unknown>)
      : {}
  const serverName = typeof serverInfo['name'] === 'string' ? serverInfo['name'] : undefined
  const serverVersion = typeof serverInfo['version'] === 'string' ? serverInfo['version'] : undefined

  const session = sessionId ? { sessionId, protocolVersion } : null
  if (session && cfg.cacheKey) {
    sessionCache.set(cfg.cacheKey, session)
  }
  await streamableNotifyInitialized(cfg, session)
  return {
    session,
    ...(serverName !== undefined ? { serverName } : {}),
    ...(serverVersion !== undefined ? { serverVersion } : {}),
  }
}

async function streamableDiscoverTools(cfg: McpClientConfig): Promise<McpDiscoveryResult> {
  const started = Date.now()
  const init = await streamableInitialize(cfg)
  const all: McpToolDescriptor[] = []
  const seenCursors = new Set<string>()
  let cursor: string | undefined

  for (let page = 0; page < MAX_LIST_PAGES; page++) {
    const params = cursor ? { cursor } : {}
    const { result } = await streamableRpc(cfg, 'tools/list', params, LIST_TIMEOUT_MS, init.session)
    const obj = result && typeof result === 'object' ? (result as Record<string, unknown>) : {}
    all.push(...normalizeTools(obj['tools']))
    const nextCursor = typeof obj['nextCursor'] === 'string' && obj['nextCursor'].length > 0
      ? obj['nextCursor']
      : undefined
    if (!nextCursor || seenCursors.has(nextCursor)) break
    seenCursors.add(nextCursor)
    cursor = nextCursor
  }

  return {
    tools: all,
    latencyMs: Date.now() - started,
    ...(init.serverName !== undefined ? { serverName: init.serverName } : {}),
    ...(init.serverVersion !== undefined ? { serverVersion: init.serverVersion } : {}),
  }
}

async function streamableCallTool(
  cfg: McpClientConfig,
  name: string,
  args: Record<string, unknown>,
): Promise<McpCallOutcome> {
  const cacheKey = cfg.cacheKey ?? cfg.url
  let session = sessionCache.get(cacheKey) ?? null
  if (!session) {
    const init = await streamableInitialize({ ...cfg, cacheKey })
    session = init.session
  }
  try {
    const { result } = await streamableRpc(
      cfg,
      'tools/call',
      { name, arguments: args },
      CALL_TIMEOUT_MS,
      session,
    )
    return extractCallOutcome(result)
  } catch (err) {
    // 若服务端会话已失活（常见 404/400），清缓存重连一次。
    if (err instanceof HttpStatusError && (err.status === 404 || err.status === 400) && session) {
      sessionCache.delete(cacheKey)
      const init = await streamableInitialize({ ...cfg, cacheKey })
      const { result } = await streamableRpc(
        cfg,
        'tools/call',
        { name, arguments: args },
        CALL_TIMEOUT_MS,
        init.session,
      )
      return extractCallOutcome(result)
    }
    throw err
  }
}

// ---------------------------------------------------------------- 旧版 SSE 客户端（GET endpoint + POST）

async function withLegacySseSession<T>(
  cfg: McpClientConfig,
  overallTimeoutMs: number,
  run: (ctx: {
    rpc: (method: string, params: unknown, timeoutMs: number) => Promise<unknown>
    notify: (method: string, params?: unknown) => Promise<void>
  }) => Promise<T>,
): Promise<T> {
  const controller = new AbortController()
  const overallTimer = setTimeout(
    () => controller.abort(new Error(`SSE 会话超时（>${Math.round(overallTimeoutMs / 1000)}s）`)),
    overallTimeoutMs,
  )

  const pending = new Map<
    number,
    { resolve: (msg: JsonRpcResponse) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> }
  >()

  let resolveEndpoint!: (url: string) => void
  let rejectEndpoint!: (err: Error) => void
  const endpointPromise = new Promise<string>((resolve, reject) => {
    resolveEndpoint = resolve
    rejectEndpoint = reject
  })
  let endpointResolved = false

  const baseOrigin = new URL(cfg.url).origin

  const res = await fetch(cfg.url, {
    method: 'GET',
    headers: {
      accept: 'text/event-stream',
      ...authHeaders(cfg.authToken),
    },
    signal: controller.signal,
  }).catch((err) => {
    clearTimeout(overallTimer)
    throw err
  })

  if (!res.ok || !res.body) {
    clearTimeout(overallTimer)
    const bodyText = await res.text().catch(() => '')
    throw new HttpStatusError(res.status, `SSE 握手失败 HTTP ${res.status}${bodyText ? `：${bodyText.slice(0, 200)}` : ''}`)
  }

  const reader = res.body.getReader()
  const decoder = new TextDecoder()

  const parser = createSseParser((frame) => {
    if (frame.event === 'endpoint' && !endpointResolved) {
      const target = frame.data.trim()
      if (!target) return
      try {
        const resolved = new URL(target, cfg.url)
        if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
          endpointResolved = true
          rejectEndpoint(new Error('SSE 服务端返回的 endpoint 协议不合法'))
          return
        }
        if (cfg.authToken && resolved.origin !== baseOrigin) {
          endpointResolved = true
          rejectEndpoint(new Error('携带 Bearer 令牌时拒绝跨域 SSE endpoint 重定向'))
          return
        }
        endpointResolved = true
        resolveEndpoint(resolved.toString())
      } catch {
        endpointResolved = true
        rejectEndpoint(new Error('SSE 服务端返回的 endpoint 地址不合法'))
      }
      return
    }
    const trimmed = frame.data.trim()
    if (!trimmed) return
    try {
      const msg = JSON.parse(trimmed) as Record<string, unknown>
      if (msg && typeof msg === 'object' && typeof msg['id'] === 'number') {
        const waiter = pending.get(msg['id'])
        if (waiter) {
          pending.delete(msg['id'])
          clearTimeout(waiter.timer)
          waiter.resolve(msg as unknown as JsonRpcResponse)
        }
      }
    } catch {
      // 忽略非 JSON 消息
    }
  })

  const pump = (async () => {
    try {
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        if (value) parser.push(decoder.decode(value, { stream: true }))
      }
      parser.push(decoder.decode())
      parser.end()
    } catch (err) {
      if (!controller.signal.aborted) {
        const error = err instanceof Error ? err : new Error(String(err))
        if (!endpointResolved) {
          endpointResolved = true
          rejectEndpoint(error)
        }
        for (const [id, waiter] of pending) {
          pending.delete(id)
          clearTimeout(waiter.timer)
          waiter.reject(error)
        }
      }
    } finally {
      if (!endpointResolved) {
        endpointResolved = true
        rejectEndpoint(new Error('SSE 流已关闭但未收到 endpoint 事件'))
      }
      for (const [id, waiter] of pending) {
        pending.delete(id)
        clearTimeout(waiter.timer)
        waiter.reject(new Error('SSE 流提前关闭'))
      }
    }
  })()

  try {
    const endpointTimer = setTimeout(() => {
      if (!endpointResolved) {
        endpointResolved = true
        rejectEndpoint(new Error('等待 SSE endpoint 事件超时'))
      }
    }, INIT_TIMEOUT_MS)
    const postUrl = await endpointPromise.finally(() => clearTimeout(endpointTimer))

    const rpc = async (method: string, params: unknown, timeoutMs: number): Promise<unknown> => {
      const id = nextRpcId()
      const waitPromise = new Promise<JsonRpcResponse>((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id)
          reject(new Error(`SSE RPC ${method} 超时（>${Math.round(timeoutMs / 1000)}s）`))
        }, timeoutMs)
        pending.set(id, { resolve, reject, timer })
      })

      const postRes = await fetchWithTimeout(
        postUrl,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...authHeaders(cfg.authToken),
          },
          body: JSON.stringify({ jsonrpc: '2.0', id, method, ...(params !== undefined ? { params } : {}) }),
        },
        timeoutMs,
      ).catch((err) => {
        const waiter = pending.get(id)
        if (waiter) {
          pending.delete(id)
          clearTimeout(waiter.timer)
        }
        throw err
      })

      if (!postRes.ok) {
        const waiter = pending.get(id)
        if (waiter) {
          pending.delete(id)
          clearTimeout(waiter.timer)
        }
        const txt = await postRes.text().catch(() => '')
        throw new HttpStatusError(postRes.status, `SSE POST 失败 HTTP ${postRes.status}${txt ? `：${txt.slice(0, 200)}` : ''}`)
      }

      // 兼容直接返回 200 JSON 的实现；标准 SSE 返回 202 由 SSE 流推送 message 事件。
      const ct = (postRes.headers.get('content-type') ?? '').toLowerCase()
      if (postRes.status === 200 && ct.includes('application/json')) {
        const direct = (await postRes.json()) as JsonRpcResponse
        const waiter = pending.get(id)
        if (waiter) {
          pending.delete(id)
          clearTimeout(waiter.timer)
        }
        return unwrapJsonRpc(direct)
      }

      const msg = await waitPromise
      return unwrapJsonRpc(msg)
    }

    const notify = async (method: string, params?: unknown): Promise<void> => {
      await fetchWithTimeout(
        postUrl,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...authHeaders(cfg.authToken),
          },
          body: JSON.stringify({ jsonrpc: '2.0', method, ...(params !== undefined ? { params } : {}) }),
        },
        INIT_TIMEOUT_MS,
      ).catch(() => undefined)
    }

    return await run({ rpc, notify })
  } finally {
    clearTimeout(overallTimer)
    controller.abort()
    await reader.cancel().catch(() => undefined)
    await pump.catch(() => undefined)
  }
}

async function sseDiscoverTools(cfg: McpClientConfig): Promise<McpDiscoveryResult> {
  const started = Date.now()
  return withLegacySseSession(cfg, INIT_TIMEOUT_MS + LIST_TIMEOUT_MS, async ({ rpc, notify }) => {
    const initRes = await rpc(
      'initialize',
      {
        protocolVersion: MCP_DEFAULT_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: CLIENT_INFO,
      },
      INIT_TIMEOUT_MS,
    )
    const initObj = initRes && typeof initRes === 'object' ? (initRes as Record<string, unknown>) : {}
    const serverInfo =
      initObj['serverInfo'] && typeof initObj['serverInfo'] === 'object'
        ? (initObj['serverInfo'] as Record<string, unknown>)
        : {}
    const serverName = typeof serverInfo['name'] === 'string' ? serverInfo['name'] : undefined
    const serverVersion = typeof serverInfo['version'] === 'string' ? serverInfo['version'] : undefined

    await notify('notifications/initialized')

    const all: McpToolDescriptor[] = []
    const seenCursors = new Set<string>()
    let cursor: string | undefined

    for (let page = 0; page < MAX_LIST_PAGES; page++) {
      const listRes = await rpc('tools/list', cursor ? { cursor } : {}, LIST_TIMEOUT_MS)
      const obj = listRes && typeof listRes === 'object' ? (listRes as Record<string, unknown>) : {}
      all.push(...normalizeTools(obj['tools']))
      const nextCursor = typeof obj['nextCursor'] === 'string' && obj['nextCursor'].length > 0
        ? obj['nextCursor']
        : undefined
      if (!nextCursor || seenCursors.has(nextCursor)) break
      seenCursors.add(nextCursor)
      cursor = nextCursor
    }

    return {
      tools: all,
      latencyMs: Date.now() - started,
      ...(serverName !== undefined ? { serverName } : {}),
      ...(serverVersion !== undefined ? { serverVersion } : {}),
    }
  })
}

async function sseCallTool(
  cfg: McpClientConfig,
  name: string,
  args: Record<string, unknown>,
): Promise<McpCallOutcome> {
  return withLegacySseSession(cfg, INIT_TIMEOUT_MS + CALL_TIMEOUT_MS, async ({ rpc, notify }) => {
    await rpc(
      'initialize',
      {
        protocolVersion: MCP_DEFAULT_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: CLIENT_INFO,
      },
      INIT_TIMEOUT_MS,
    )
    await notify('notifications/initialized')
    const result = await rpc('tools/call', { name, arguments: args }, CALL_TIMEOUT_MS)
    return extractCallOutcome(result)
  })
}

// ---------------------------------------------------------------- 对外统一入口（带凭据脱敏）

export async function discoverMcpTools(cfg: McpClientConfig): Promise<McpDiscoveryResult> {
  try {
    return cfg.transport === 'sse'
      ? await sseDiscoverTools(cfg)
      : await streamableDiscoverTools(cfg)
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err)
    throw new Error(redactMcpError(raw, [cfg.authToken]))
  }
}

export async function callMcpTool(
  cfg: McpClientConfig,
  name: string,
  args: Record<string, unknown>,
): Promise<McpCallOutcome> {
  try {
    return cfg.transport === 'sse'
      ? await sseCallTool(cfg, name, args)
      : await streamableCallTool(cfg, name, args)
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err)
    throw new Error(redactMcpError(raw, [cfg.authToken]))
  }
}
