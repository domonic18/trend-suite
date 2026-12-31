import type { Translate } from '../../lib/errors.js'

export type AuthMode = 'login' | 'register'

export interface AuthForm {
  mode: AuthMode
  username: string
  password: string
  /** 仅注册页签使用：确认口令。 */
  confirm: string
}

/** 自助注册用户名：3–32 位、小写字母开头（与云端 registerUsername 契约同口径）。 */
const REGISTER_USERNAME = /^[a-z][a-z0-9_.-]{2,31}$/
export const PASSWORD_MIN_LENGTH = 8

/**
 * 登录 / 注册表单的本地校验：返回第一条提示文案，通过返回 null。
 * 只拦明显不合规范的输入；账号是否存在、口令是否正确由云端判定。
 */
export function validateAuthForm(form: AuthForm, t: Translate): string | null {
  const username = form.username.trim()
  if (username === '' || form.password === '') return t('login.errRequired')
  if (form.mode === 'login') return null
  if (!REGISTER_USERNAME.test(username)) return t('login.errUsername')
  if (form.password.length < PASSWORD_MIN_LENGTH) return t('login.errPassword')
  if (form.password !== form.confirm) return t('login.errConfirm')
  return null
}

/** 发往云端的请求体：用户名去首尾空白，口令原样。 */
export function authRequestBody(form: AuthForm): { username: string; password: string } {
  return { username: form.username.trim(), password: form.password }
}
