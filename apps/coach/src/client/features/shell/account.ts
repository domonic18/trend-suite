import type { SessionUser } from '@trend-suite/contracts'

/** 芯片上显示的名字：显示名优先，空白回退账号名。 */
export function accountLabel(user: Pick<SessionUser, 'displayName' | 'username'>): string {
  return user.displayName?.trim() || user.username
}

/** 头像首字：按码点取第一个字符（中文 / 代理对不被截断），拉丁字母大写。 */
export function accountInitial(label: string): string {
  return Array.from(label.trim())[0]?.toUpperCase() ?? '?'
}
