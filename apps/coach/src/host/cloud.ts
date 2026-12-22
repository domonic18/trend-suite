import {
  studentAskResponse,
  studentBillingSummaryResponse,
  studentCourseListResponse,
  studentCourseOutlineResponse,
  studentDevicePollResponse,
  studentDeviceStartResponse,
  studentGrant,
  studentGrantResponse,
  studentMeResponse,
  studentPlaybackResponse,
  studentProgressResponse,
  studentSectionResponse,
} from '@trend-suite/contracts'
import type {
  StudentAskRequest,
  StudentAskResponse,
  StudentBillingSummaryResponse,
  StudentCourseListResponse,
  StudentCourseOutlineResponse,
  StudentDeviceStartRequest,
  StudentDeviceStartResponse,
  StudentGrant,
  StudentMeResponse,
  StudentPlaybackRequest,
  StudentPlaybackResponse,
  StudentProgressRequest,
  StudentProgressResponse,
  StudentSectionResponse,
  StudentUser,
} from '@trend-suite/contracts'
import { COACH_GRANT_KEY } from '../shared/model.js'
import type { CoachDevicePoll } from '../shared/model.js'
import { CoachError } from './errors.js'

export interface CredentialRecordLike {
  kind?: string
  payload?: unknown
}

export interface CoachCredentialStore {
  readRecord(key: never): Promise<CredentialRecordLike | undefined>
  modifyRecord(
    key: never,
    mutate: (current: CredentialRecordLike | undefined) => Promise<CredentialRecordLike>,
  ): Promise<CredentialRecordLike | undefined>
  deleteRecord(key: never): Promise<void>
}

export interface CloudClientOptions {
  credentials: CoachCredentialStore
  baseUrl: string
  timeoutMs?: number
  deviceLabel?: string
  fetchImpl?: typeof fetch
  now?: () => number
}

interface RawResponse {
  status: number
  ok: boolean
  text: string
}

const REFRESH_LEEWAY_MS = 30_000

function grantFromRecord(record: CredentialRecordLike | undefined): StudentGrant | undefined {
  if (record?.kind !== 'grant') return undefined
  const parsed = studentGrant.safeParse(record.payload)
  return parsed.success ? parsed.data : undefined
}

function jsonFromText(text: string): unknown {
  try {
    return JSON.parse(text) as unknown
  } catch {
    throw new CoachError('invalid_response', 502, '云端响应不是有效的 JSON')
  }
}

function errorFromRaw(response: RawResponse): CoachError {
  let code: string | undefined
  let message: string | undefined
  try {
    const body = JSON.parse(response.text) as { error?: { code?: unknown; message?: unknown } }
    if (typeof body?.error?.code === 'string' && body.error.code.trim() !== '') code = body.error.code
    if (typeof body?.error?.message === 'string' && body.error.message.trim() !== '') {
      message = body.error.message
    }
  } catch {
    // 非 JSON 错误体没有可识别错误码：按无码处理，不把 HTML 原文暴露给用户。
  }
  const fallback =
    response.status === 404
      ? '云端尚未提供该接口（HTTP 404）'
      : `云端请求失败（HTTP ${response.status}）`
  const status =
    response.status === 400 ||
    response.status === 409 ||
    response.status === 422 ||
    response.status === 429 ||
    response.status === 404
      ? response.status
      : response.status === 401
        ? 401
        : response.status === 403
          ? 403
          : 502
  return new CoachError(code ?? 'upstream_error', status, message ?? fallback)
}

export class CloudClient {
  private readonly fetcher: typeof fetch
  private readonly now: () => number
  private readonly timeoutMs: number
  private readonly deviceLabel: string
  private refreshInFlight: Promise<StudentGrant> | undefined

  constructor(
    private readonly credentials: CoachCredentialStore,
    private readonly baseUrl: string,
    options: Omit<CloudClientOptions, 'credentials' | 'baseUrl'> = {},
  ) {
    this.fetcher = options.fetchImpl ?? fetch
    this.now = options.now ?? (() => Date.now())
    this.timeoutMs = options.timeoutMs ?? 15_000
    this.deviceLabel = options.deviceLabel ?? '趋势伴学 DSH 插件'
  }

  private key(): never {
    return COACH_GRANT_KEY as never
  }

  private async readGrant(): Promise<StudentGrant | undefined> {
    const record = await this.credentials.readRecord(this.key())
    return grantFromRecord(record)
  }

  private async saveGrant(grant: StudentGrant): Promise<void> {
    await this.credentials.modifyRecord(this.key(), async () => ({ kind: 'grant', payload: grant }))
  }

  private async clearGrant(): Promise<void> {
    await this.credentials.deleteRecord(this.key())
  }

  async getStatus(): Promise<{ signedIn: boolean; grantExpiresAt?: string }> {
    try {
      const grant = await this.readGrant()
      if (grant === undefined) return { signedIn: false }
      return { signedIn: true, grantExpiresAt: grant.expiresAt }
    } catch {
      return { signedIn: false }
    }
  }

  private async requestRaw(
    path: string,
    options: {
      method?: 'GET' | 'POST'
      body?: unknown
      token?: string
      deviceId?: string
    } = {},
  ): Promise<RawResponse> {
    const headers: Record<string, string> = { accept: 'application/json' }
    if (options.body !== undefined) headers['content-type'] = 'application/json'
    if (options.token !== undefined) headers.authorization = `Bearer ${options.token}`
    if (options.deviceId !== undefined) headers['x-device-id'] = options.deviceId
    try {
      const response = await this.fetcher(`${this.baseUrl}${path}`, {
        method: options.method ?? 'GET',
        headers,
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
        signal: AbortSignal.timeout(this.timeoutMs),
      })
      return { status: response.status, ok: response.ok, text: await response.text() }
    } catch (error) {
      if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
        throw new CoachError('request_timeout', 504, '云端响应超时，请重试')
      }
      throw new CoachError('network_error', 503, '无法连接云端服务，请检查网络后重试')
    }
  }

  private parseSuccess<T>(
    response: RawResponse,
    schema: {
      safeParse(value: unknown): { success: true; data: T } | { success: false }
    },
  ): T {
    if (!response.ok) throw errorFromRaw(response)
    const parsed = schema.safeParse(jsonFromText(response.text))
    if (!parsed.success) {
      throw new CoachError('invalid_response', 502, '云端响应格式与学员端契约不一致')
    }
    return parsed.data
  }

  async startDevice(input: StudentDeviceStartRequest): Promise<StudentDeviceStartResponse> {
    const body = input.deviceLabel === undefined
      ? { deviceLabel: this.deviceLabel }
      : { ...input }
    const response = await this.requestRaw('/v1/auth/device/code', { method: 'POST', body })
    return this.parseSuccess(response, studentDeviceStartResponse)
  }

  async pollDevice(deviceCode: string): Promise<CoachDevicePoll> {
    const response = await this.requestRaw('/v1/auth/device/token', {
      method: 'POST',
      body: { deviceCode },
    })
    const parsed = this.parseSuccess(response, studentDevicePollResponse)
    if (parsed.status === 'approved' && parsed.grant !== undefined) {
      await this.saveGrant(parsed.grant)
      return { status: 'approved', ...(parsed.interval === undefined ? {} : { interval: parsed.interval }) }
    }
    return {
      status: parsed.status,
      ...(parsed.interval === undefined ? {} : { interval: parsed.interval }),
    }
  }

  private async performRefresh(previous: StudentGrant): Promise<StudentGrant> {
    const current = await this.readGrant()
    // Another tab/process already rotated the grant; use its result instead of replaying the old refresh token.
    if (current !== undefined && current.accessToken !== previous.accessToken) return current
    const base = current ?? previous
    const response = await this.requestRaw('/v1/auth/refresh', {
      method: 'POST',
      token: base.accessToken,
      deviceId: base.deviceId,
      body: { refreshToken: base.refreshToken },
    })
    if (response.status === 401 || response.status === 403) {
      await this.clearGrant()
      throw response.status === 401
        ? new CoachError('auth_expired', 401, '登录已过期，请重新设备授权')
        : new CoachError('device_mismatch', 403, '设备与登录凭据不匹配，请重新登录')
    }
    const next = this.parseSuccess(response, studentGrantResponse).grant
    let chosen = next
    await this.credentials.modifyRecord(this.key(), async (record) => {
      if (record === undefined) {
        throw new CoachError('not_signed_in', 401, '已退出登录')
      }
      const existing = grantFromRecord(record)
      if (existing !== undefined && existing.accessToken !== base.accessToken) {
        chosen = existing
        return record
      }
      return { kind: 'grant', payload: next }
    })
    return chosen
  }

  private refresh(previous: StudentGrant): Promise<StudentGrant> {
    if (this.refreshInFlight === undefined) {
      this.refreshInFlight = this.performRefresh(previous).finally(() => {
        this.refreshInFlight = undefined
      })
    }
    return this.refreshInFlight
  }

  private async requireGrant(): Promise<StudentGrant> {
    const grant = await this.readGrant()
    if (grant === undefined) throw new CoachError('not_signed_in', 401, '请先登录')
    return grant
  }

  private async authorized<T>(
    path: string,
    method: 'GET' | 'POST',
    body: unknown,
    schema: {
      safeParse(value: unknown): { success: true; data: T } | { success: false }
    },
  ): Promise<T> {
    let grant = await this.requireGrant()
    if (Date.parse(grant.expiresAt) - this.now() <= REFRESH_LEEWAY_MS) {
      grant = await this.refresh(grant)
    }
    let response = await this.requestRaw(path, {
      method,
      ...(body === undefined ? {} : { body }),
      token: grant.accessToken,
      deviceId: grant.deviceId,
    })
    if (response.status === 401) {
      // One refresh-and-retry only; a second 401 ends this authorization attempt.
      grant = await this.refresh(grant)
      response = await this.requestRaw(path, {
        method,
        ...(body === undefined ? {} : { body }),
        token: grant.accessToken,
        deviceId: grant.deviceId,
      })
      if (response.status === 401) {
        await this.clearGrant()
        throw new CoachError('auth_expired', 401, '登录已过期，请重新设备授权')
      }
    }
    if (response.status === 403) {
      await this.clearGrant()
      throw new CoachError('device_mismatch', 403, '设备与登录凭据不匹配，请重新登录')
    }
    return this.parseSuccess(response, schema)
  }

  async logout(): Promise<void> {
    if (this.refreshInFlight !== undefined) {
      await this.refreshInFlight.catch(() => undefined)
    }
    const grant = await this.readGrant()
    if (grant !== undefined) {
      try {
        await this.requestRaw('/v1/auth/revoke', {
          method: 'POST',
          token: grant.accessToken,
          deviceId: grant.deviceId,
        })
      } catch {
        // 本地登出不因网络/云端失败中断。
      }
    }
    await this.clearGrant()
  }

  async me(): Promise<StudentUser> {
    return (
      await this.authorized<StudentMeResponse>('/v1/auth/me', 'GET', undefined, studentMeResponse)
    ).user
  }

  async listCourses(): Promise<StudentCourseListResponse> {
    return this.authorized('/v1/catalog/courses', 'GET', undefined, studentCourseListResponse)
  }

  async getCourse(courseId: string): Promise<StudentCourseOutlineResponse> {
    return this.authorized(
      `/v1/catalog/courses/${encodeURIComponent(courseId)}`,
      'GET',
      undefined,
      studentCourseOutlineResponse,
    )
  }

  async getSection(sectionId: string, courseId?: string): Promise<StudentSectionResponse> {
    const query = courseId === undefined ? '' : `?courseId=${encodeURIComponent(courseId)}`
    return this.authorized(
      `/v1/catalog/sections/${encodeURIComponent(sectionId)}${query}`,
      'GET',
      undefined,
      studentSectionResponse,
    )
  }

  async playback(sectionId: string, input: StudentPlaybackRequest): Promise<StudentPlaybackResponse> {
    return this.authorized(
      `/v1/catalog/sections/${encodeURIComponent(sectionId)}/playback`,
      'POST',
      input,
      studentPlaybackResponse,
    )
  }

  async reportProgress(input: StudentProgressRequest): Promise<StudentProgressResponse> {
    return this.authorized('/v1/catalog/progress', 'POST', input, studentProgressResponse)
  }

  async ask(input: StudentAskRequest): Promise<StudentAskResponse> {
    return this.authorized('/v1/qa/ask', 'POST', input, studentAskResponse)
  }

  async billingSummary(): Promise<StudentBillingSummaryResponse> {
    return this.authorized('/v1/billing/summary', 'GET', undefined, studentBillingSummaryResponse)
  }
}

