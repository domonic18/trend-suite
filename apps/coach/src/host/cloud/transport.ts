import { CoachError } from '../errors.js'
import type { CloudClientOptions, RawResponse, ResponseSchema } from './types.js'

/** 云端 HTTP 传输：只负责请求、超时与契约解析，不知道登录会话。 */
export class CloudTransport {
  readonly deviceLabel: string
  private readonly fetcher: typeof fetch
  private readonly timeoutMs: number

  constructor(
    readonly baseUrl: string,
    options: Omit<CloudClientOptions, 'credentials' | 'baseUrl'> = {},
  ) {
    this.fetcher = options.fetchImpl ?? fetch
    this.timeoutMs = options.timeoutMs ?? 15_000
    this.deviceLabel = options.deviceLabel ?? '趋势伴学 DSH 插件'
  }

  get fetchImpl(): typeof fetch {
    return this.fetcher
  }

  get requestTimeoutMs(): number {
    return this.timeoutMs
  }

  async requestRaw(
    path: string,
    options: {
      method?: 'GET' | 'POST'
      body?: unknown
      token?: string
      deviceId?: string
    } = {},
  ): Promise<RawResponse> {
    const headers: Record<string, string> = { accept: 'application/json' }
    if (options.body !== undefined) headers['content-type'] = 'application/json'
    if (options.token !== undefined) headers.authorization = `Bearer ${options.token}`
    if (options.deviceId !== undefined) headers['x-device-id'] = options.deviceId
    try {
      const response = await this.fetcher(`${this.baseUrl}${path}`, {
        method: options.method ?? 'GET',
        headers,
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
        signal: AbortSignal.timeout(this.timeoutMs),
      })
      return { status: response.status, ok: response.ok, text: await response.text() }
    } catch (error) {
      if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
        throw new CoachError('request_timeout', 504, '云端响应超时，请重试')
      }
      throw new CoachError('network_error', 503, '无法连接云端服务，请检查网络后重试')
    }
  }

  parseSuccess<T>(response: RawResponse, schema: ResponseSchema<T>): T {
    if (!response.ok) throw errorFromRaw(response)
    const parsed = schema.safeParse(jsonFromText(response.text))
    if (!parsed.success) {
      throw new CoachError('invalid_response', 502, '云端响应格式与学员端契约不一致')
    }
    return parsed.data
  }
}

function jsonFromText(text: string): unknown {
  try {
    return JSON.parse(text) as unknown
  } catch {
    throw new CoachError('invalid_response', 502, '云端响应不是有效的 JSON')
  }
}

export function errorFromRaw(response: RawResponse): CoachError {
  let code: string | undefined
  let message: string | undefined
  try {
    const body = JSON.parse(response.text) as { error?: { code?: unknown; message?: unknown } }
    if (typeof body?.error?.code === 'string' && body.error.code.trim() !== '') code = body.error.code
    if (typeof body?.error?.message === 'string' && body.error.message.trim() !== '') {
      message = body.error.message
    }
  } catch {
    // 非 JSON 错误体没有可识别错误码：按无码处理，不把 HTML 原文暴露给用户。
  }
  const fallback =
    response.status === 404
      ? '云端尚未提供该接口（HTTP 404）'
      : `云端请求失败（HTTP ${response.status}）`
  const status =
    response.status === 400 ||
    response.status === 409 ||
    response.status === 422 ||
    response.status === 429 ||
    response.status === 404
      ? response.status
      : response.status === 401
        ? 401
        : response.status === 403
          ? 403
          : 502
  return new CoachError(code ?? 'upstream_error', status, message ?? fallback)
}

export async function discardBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel()
  } catch {
    // 响应体已关闭或不可取消。
  }
}
