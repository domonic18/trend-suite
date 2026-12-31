/** Client 只访问 Host 的本地 BFF；任何令牌都不进入浏览器脚本状态。 */

export class ApiError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

export const API_BASE = '/trend-coach/api'

export async function apiRequest<T>(
  path: string,
  options: { method?: 'GET' | 'POST'; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  let response: Response
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method: options.method ?? 'GET',
      credentials: 'same-origin',
      headers: options.body === undefined ? { accept: 'application/json' } : {
        accept: 'application/json',
        'content-type': 'application/json',
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    })
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw error
    throw new ApiError('network_error', 0, '')
  }

  const text = await response.text()
  let data: unknown
  try {
    data = text === '' ? null : (JSON.parse(text) as unknown)
  } catch {
    data = null
  }

  if (!response.ok) {
    const error = isObject(data) && isObject(data.error) ? data.error : undefined
    const code = typeof error?.code === 'string' && error.code.trim() !== '' ? error.code : 'http_error'
    const message = typeof error?.message === 'string' ? error.message : ''
    throw new ApiError(code, response.status, message)
  }
  if (data === null) throw new ApiError('invalid_response', response.status, '')
  return data as T
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

