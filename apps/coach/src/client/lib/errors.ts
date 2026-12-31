import { ApiError } from './api.js'

export type Translate = (key: string, params?: Record<string, unknown>) => string

export function errorText(error: unknown, t: Translate): string {
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'auth_expired':
        return t('error.auth_expired')
      case 'device_mismatch':
        return t('error.device_mismatch')
      case 'account_not_authorized':
        return t('error.account_not_authorized')
      case 'account_disabled':
        return t('error.account_disabled')
      case 'invalid_credentials':
        return t('error.invalid_credentials')
      case 'not_signed_in':
        return t('error.not_signed_in')
      case 'network_error':
        return error.message || t('error.network_error')
      case 'request_timeout':
        return t('error.request_timeout')
      case 'invalid_response':
        return t('error.invalid_response')
      case 'upstream_error':
        return error.message || t('error.upstream_error', { status: error.status })
      case 'http_error':
        return t('error.http_error', { status: error.status })
      default:
        return error.message || t('error.unknownCode', { code: error.code })
    }
  }
  if (error instanceof Error && error.message !== '') return error.message
  return t('error.unknown')
}

/** 登录态已失效的错误（过期 / 设备失配 / 账号停用）：面板退出登录态并回登录页带提示。 */
export function isAuthError(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false
  return (
    error.code === 'auth_expired' ||
    error.code === 'device_mismatch' ||
    error.code === 'account_disabled'
  )
}

export function isUnavailable(error: unknown): error is ApiError {
  return error instanceof ApiError && error.status === 404 && error.code === 'upstream_error'
}

