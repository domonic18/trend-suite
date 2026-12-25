import { routes } from '@/lib/routes'
import { accountAdminRoles, isWorkbenchRole, publishRoles, type SessionUser } from '@trend-suite/contracts'
import { isOpsRole } from './ops-role'

/**
 * 控制台分区：登录页不鉴权，运营控制台与教师工作台各按自己的角色口径。
 *
 * 纯函数——(console) layout 与页面都靠它决定「这块屏幕要不要登录、谁能进」。
 * 发布交接页对 producer 也不可见（教师端需求 T18：签批/发布只归 operator / admin）；
 * 账号管理同样只对 operator / admin 开放。
 */
export type ConsoleArea = 'public' | 'ops' | 'ops-publish' | 'ops-accounts' | 'workbench'

function under(pathname: string, base: string): boolean {
  return pathname === base || pathname.startsWith(`${base}/`)
}

export function accessFor(pathname: string): ConsoleArea {
  if (under(pathname, routes.login)) return 'public'
  if (under(pathname, routes.opsPublish)) return 'ops-publish'
  if (under(pathname, routes.opsAccounts)) return 'ops-accounts'
  if (under(pathname, routes.ops)) return 'ops'
  return 'workbench'
}

/** 这个角色能不能进这块屏幕。服务端接口另有自己的角色校验，这里只是别让不该看的人看到壳。 */
export function canEnterArea(area: ConsoleArea, role: SessionUser['role']): boolean {
  if (area === 'public') return true
  if (area === 'ops-publish') return (publishRoles as readonly string[]).includes(role)
  if (area === 'ops-accounts') return (accountAdminRoles as readonly string[]).includes(role)
  if (area === 'ops') return isOpsRole({ role })
  return isWorkbenchRole(role)
}
