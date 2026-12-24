import { CoachError } from './errors.js'

/**
 * 产品默认的托管平台地址。可用插件配置 cloudBaseUrl 或环境变量覆盖；
 * 这是学员端零配置的默认连接目标，不包含任何模型密钥。
 */
export const DEFAULT_CLOUD_BASE_URL = 'https://trend.17aitech.com'

function isLoopbackHostname(hostname: string): boolean {
  const host = hostname.toLowerCase()
  return host === 'localhost' || host === '::1' || host === '[::1]' || host.startsWith('127.')
}

/**
 * 归一化云端根地址：去掉末尾斜线，拒绝带用户名/口令、查询或片段的地址。
 * 生产必须 HTTPS；仅本机开发允许 HTTP。
 */
export function normalizeCloudBaseUrl(input: unknown): string {
  if (typeof input !== 'string' || input.trim() === '') {
    throw new CoachError('invalid_cloud_base_url', 400, '云端地址不能为空')
  }
  let url: URL
  try {
    url = new URL(input.trim())
  } catch {
    throw new CoachError('invalid_cloud_base_url', 400, '云端地址不是有效的 URL')
  }
  if (url.username !== '' || url.password !== '') {
    throw new CoachError('invalid_cloud_base_url', 400, '云端地址不能包含用户名或口令')
  }
  if (url.search !== '' || url.hash !== '') {
    throw new CoachError('invalid_cloud_base_url', 400, '云端地址不能包含查询参数或片段')
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLoopbackHostname(url.hostname))) {
    throw new CoachError('invalid_cloud_base_url', 400, '云端地址必须使用 HTTPS（本机开发可使用 HTTP）')
  }
  return url.href.replace(/\/+$/, '')
}

export interface CoachConfigInput {
  cloudBaseUrl?: unknown
  requestTimeoutMs?: unknown
  deviceLabel?: unknown
}

export interface ResolvedCoachConfig {
  cloudBaseUrl: string
  configError?: string
  requestTimeoutMs: number
  deviceLabel: string
}

/** 配置非法时不让整个插件失活：回到默认地址，并把原因显示在连接页。 */
export function resolveCoachConfig(raw: CoachConfigInput | undefined): ResolvedCoachConfig {
  const candidate = raw?.cloudBaseUrl ?? process.env.TREND_COACH_CLOUD_URL ?? DEFAULT_CLOUD_BASE_URL
  let cloudBaseUrl = DEFAULT_CLOUD_BASE_URL
  let configError: string | undefined
  try {
    cloudBaseUrl = normalizeCloudBaseUrl(candidate)
  } catch (error) {
    configError = error instanceof Error ? error.message : '云端地址配置无效'
  }
  const rawTimeout = raw?.requestTimeoutMs
  const timeout = typeof rawTimeout === 'number' && Number.isFinite(rawTimeout) ? rawTimeout : 15000
  const deviceLabel =
    typeof raw?.deviceLabel === 'string' && raw.deviceLabel.trim() !== ''
      ? raw.deviceLabel.trim().slice(0, 80)
      : '趋势伴学 DSH 插件'
  return {
    cloudBaseUrl,
    ...(configError === undefined ? {} : { configError }),
    requestTimeoutMs: Math.min(Math.max(Math.round(timeout), 1000), 120000),
    deviceLabel,
  }
}

