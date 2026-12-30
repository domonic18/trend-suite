/**
 * 趋势伴学 Host 入口。
 *
 * Host 只做三件事：暴露受 DSH 鉴权保护的本机 BFF、把设备 grant 存进
 * DSH 凭据库并在过期前轮换、与云端共享的契约做边界校验。内容、检索、
 * 模型与额度全部在云端，插件不读取也不持有任何模型密钥。
 *
 * 问答只在课程页右栏面板内发起，经 BFF `/ask/stream` 透传云端 SSE。
 */
import { normalizeCloudBaseUrl, resolveCoachConfig } from './host/config.js'
import { CloudClient } from './host/cloud.js'
import { CoachError } from './host/errors.js'
import { createCoachRouteHandler } from './host/routes.js'
import { StudyStore } from './host/study.js'
import { COACH_API_PREFIX, COACH_PROTOCOL_VERSION } from './shared/model.js'
import type { CoachStatus } from './shared/model.js'

export const name = '@trend-suite/coach'

/** 只用宿主提供的静态服务；不引入 @deepseek-ai 运行时依赖。 */
export const inject = ['webServer', 'credentials']

interface CoachHostContext {
  credentials: import('./host/cloud.js').CoachCredentialStore
  webServer: { register: (route: unknown) => () => void }
  fiber?: { entry?: unknown }
  get: (key: string) => unknown
  effect: (fn: () => (() => void) | void) => void
}

export function apply(ctx: CoachHostContext, rawConfig: unknown = {}): void {
  const config = resolveCoachConfig(
    typeof rawConfig === 'object' && rawConfig !== null ? rawConfig : undefined,
  )
  const cloud = new CloudClient(ctx.credentials, config.cloudBaseUrl, {
    timeoutMs: config.requestTimeoutMs,
    deviceLabel: config.deviceLabel,
  })
  const study = new StudyStore()

  const getStatus = async (): Promise<CoachStatus> => {
    const status = await cloud.getStatus()
    const canConfigure = Boolean(
      ctx.get('configEditor') !== undefined && ctx.fiber?.entry !== undefined,
    )
    return {
      signedIn: status.signedIn,
      cloudBaseUrl: config.cloudBaseUrl,
      protocolVersion: COACH_PROTOCOL_VERSION,
      ...(status.grantExpiresAt === undefined ? {} : { grantExpiresAt: status.grantExpiresAt }),
      ...(config.configError === undefined ? {} : { configError: config.configError }),
      canConfigure,
    }
  }

  const saveCloudBaseUrl = async (input: unknown): Promise<string> => {
    const normalized = normalizeCloudBaseUrl(input)
    const editor = ctx.get('configEditor') as
      | { edit: (entry: unknown, change: (current: Record<string, unknown>) => Record<string, unknown>) => Promise<void> }
      | undefined
    const entry = ctx.fiber?.entry
    if (editor === undefined || entry === undefined) {
      throw new CoachError('settings_unavailable', 501, '当前环境不能修改插件配置')
    }
    await editor.edit(entry, (current: Record<string, unknown>) => ({
      ...current,
      cloudBaseUrl: normalized,
    }))
    return normalized
  }

  const handler = createCoachRouteHandler({
    cloud,
    study,
    getStatus,
    saveCloudBaseUrl,
  })
  ctx.effect(() =>
    ctx.webServer.register({
      kind: 'prefix',
      path: COACH_API_PREFIX,
      handler,
    }),
  )
}
