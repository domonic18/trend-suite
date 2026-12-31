import { apiRequest } from '../../lib/api.js'
import { authRequestBody } from './auth-form.js'
import type { AuthForm, AuthMode } from './auth-form.js'

/** 账号域的 Host BFF 端点：登录 / 注册、插件设置。 */

export const submitAuth = (mode: AuthMode, form: AuthForm): Promise<unknown> =>
  apiRequest(`/auth/${mode}`, { method: 'POST', body: authRequestBody(form) })

export const saveCloudBaseUrl = (cloudBaseUrl: string): Promise<{ ok: true; cloudBaseUrl: string }> =>
  apiRequest<{ ok: true; cloudBaseUrl: string }>('/settings', {
    method: 'POST',
    body: { cloudBaseUrl },
  })
