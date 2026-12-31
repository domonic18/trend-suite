'use client'

import { getToken } from '@/features/accounts/session'
import { saveBlob } from './download'

/** 浏览器侧统一错误：服务端错误体的 code + 静态文案（contracts 的 errorBody）。 */
export class ApiError extends Error {
  readonly status: number
  readonly code: string | undefined

  constructor(message: string, status: number, code?: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

/**
 * 这次失败是不是「令牌无效」：**只有 401 算**。
 *
 * 网络抖动、服务端 500、请求被页面跳转中断——都不是「你被登出了」的证据。
 * 把它们当成登出处理会误伤：登录后立刻刷新页面，在途的 /auth/me 被导航
 * 中断，catch 一律清令牌 → 人被踢回登录页（浏览器实测：必现）。
 */
export function isUnauthorized(err: unknown): boolean {
  return err instanceof ApiError && err.status === 401
}

/** JSON 请求：自动带会话令牌，失败时抛 ApiError。 */
export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getToken()
  const res = await fetch(path, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...init.headers,
    },
  })
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as {
      error?: { code?: string; message?: string; firstIssue?: { path?: string; message?: string } }
    } | null
    // 参数校验失败时把具体字段错误透传给用户（只给首个问题，arch/01 §2.4），
    // 不再只显示笼统的「参数不合法」。
    const detail = body?.error?.firstIssue?.message
    throw new ApiError(
      detail ? `${body?.error?.message}：${detail}` : (body?.error?.message ?? `请求失败（${res.status}）`),
      res.status,
      body?.error?.code,
    )
  }
  // 成功响应的 body 可能为空（204 No Content——删除等操作）：无 body 时返回
  // undefined 而不是无脑 res.json()（空 body 解析会抛 SyntaxError，
  // 把删除成功当失败——「删除失败：Unexpected end of JSON input」的根因）。
  const text = await res.text()
  return (text ? JSON.parse(text) : undefined) as T
}

/** 文件下载（CSV / JSONL 导出）：带会话令牌取 Blob，成功后触发浏览器保存。 */
export async function apiDownload(path: string, filename: string): Promise<void> {
  const token = getToken()
  const res = await fetch(path, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  })
  if (!res.ok) throw new ApiError(`导出失败（${res.status}）`, res.status)
  saveBlob(await res.blob(), filename)
}
