import { z } from 'zod'
import { userRole } from './enums'
import { idShape } from './ids'

/** 用户名：登录与建号共用一套形状，避免两端口径漂移。 */
export const username = z
  .string()
  .min(3, '用户名至少 3 个字符')
  .max(64, '用户名最长 64 个字符')
  .regex(
    /^[a-z0-9][a-z0-9_.-]*$/,
    '用户名只允许小写字母、数字、点、下划线与连字符，且以字母或数字开头',
  )

/** 自助注册用户名：3–32 位、小写字母开头（与运营建号口径分开收窄）。 */
export const registerUsername = z
  .string()
  .min(3, '用户名至少 3 个字符')
  .max(32, '用户名最长 32 个字符')
  .regex(
    /^[a-z][a-z0-9_.-]*$/,
    '用户名须以小写字母开头，只允许小写字母、数字、点、下划线与连字符',
  )

/** 建号口令下限（scrypt 哈希存储，库里不留明文）。 */
export const accountPassword = z.string().min(8, '口令至少 8 个字符').max(256)

/** 设备标签：学员端登录 / 注册时携带，云端据此同时签发设备 grant。 */
export const deviceLabel = z.string().trim().min(1).max(80)

/** 设备 grant：登录 / 注册（带 deviceLabel）与令牌轮换共用，只存本机凭据库。 */
export const studentGrant = z.object({
  deviceId: z.string().min(1),
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
  expiresAt: z.string().min(1),
})

export const loginRequest = z.object({
  username,
  password: z.string().min(1, '请输入口令').max(256),
  /** 携带时同时签发设备 grant（学员端客户端用）；门户 / 后台不传，只签 Web 会话。 */
  deviceLabel: deviceLabel.optional(),
})

export const registerRequest = z.object({
  username: registerUsername,
  password: accountPassword,
  deviceLabel: deviceLabel.optional(),
})

export const sessionUser = z.object({
  id: z.string().regex(idShape.user),
  username: z.string(),
  role: userRole,
  displayName: z.string().nullable(),
  /**
   * 是否可学习课程：学员看课程权限开通态；非学员角色恒为 true。
   * 云端恒返回；学员端插件按可缺省兼容——升级窗口内插件可能对着尚未升级的云端校验响应。
   */
  courseAccess: z.boolean().optional(),
})

export const loginResponse = z.object({
  token: z.string().min(1),
  expiresAt: z.string(),
  user: sessionUser,
  /** 请求带 deviceLabel 时签发（学员端客户端用：设备绑定 + access / refresh 令牌）。 */
  grant: studentGrant.optional(),
})

export const meResponse = z.object({ user: sessionUser })

export const logoutResponse = z.object({ ok: z.literal(true) })

export type SessionUser = z.infer<typeof sessionUser>
export type StudentGrant = z.infer<typeof studentGrant>
export type LoginRequest = z.infer<typeof loginRequest>
export type LoginResponse = z.infer<typeof loginResponse>
export type RegisterRequest = z.infer<typeof registerRequest>
export type RegisterResponse = LoginResponse
export type MeResponse = z.infer<typeof meResponse>
