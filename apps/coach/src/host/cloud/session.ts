import { loginResponse, studentGrant, studentGrantResponse } from '@trend-suite/contracts'
import type { SessionUser, StudentGrant } from '@trend-suite/contracts'
import { COACH_GRANT_KEY } from '../../shared/model.js'
import { CoachError } from '../errors.js'
import type { CoachCredentialStore, CredentialRecordLike, ResponseSchema } from './types.js'
import { CloudTransport, errorFromRaw } from './transport.js'

const REFRESH_LEEWAY_MS = 30_000

/** 登录会话与凭据生命周期：登录、登出、临近过期续期、401 单次重试与 403 分岔。 */
export class CloudSession {
  private refreshInFlight: Promise<StudentGrant> | undefined

  constructor(
    private readonly credentials: CoachCredentialStore,
    private readonly transport: CloudTransport,
    private readonly now: () => number = () => Date.now(),
  ) {}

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

  async clearGrant(): Promise<void> {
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

  async signIn(
    path: '/v1/auth/login' | '/v1/auth/register',
    username: string,
    password: string,
  ): Promise<SessionUser> {
    const response = await this.transport.requestRaw(path, {
      method: 'POST',
      body: { username, password, deviceLabel: this.transport.deviceLabel },
    })
    const parsed = this.transport.parseSuccess(response, loginResponse)
    if (parsed.grant === undefined) {
      throw new CoachError('invalid_response', 502, '云端未签发设备凭据，请升级云端服务后重试')
    }
    await this.saveGrant(parsed.grant)
    return parsed.user
  }

  async logout(): Promise<void> {
    if (this.refreshInFlight !== undefined) {
      await this.refreshInFlight.catch(() => undefined)
    }
    const grant = await this.readGrant()
    if (grant !== undefined) {
      try {
        await this.transport.requestRaw('/v1/auth/revoke', {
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

  /** 403 分岔：未开通课程权限保留 grant（开通后可直接重试）；账号停用与设备失配清凭据，停用保留原错误码。 */
  async forbiddenFromRaw(text: string): Promise<CoachError> {
    const error = errorFromRaw({ status: 403, ok: false, text })
    if (error.code === 'account_not_authorized') return error
    await this.clearGrant()
    return error.code === 'account_disabled'
      ? error
      : new CoachError('device_mismatch', 403, '设备与登录凭据不匹配，请重新登录')
  }

  private async performRefresh(previous: StudentGrant): Promise<StudentGrant> {
    const current = await this.readGrant()
    // Another tab/process already rotated the grant; use its result instead of replaying the old refresh token.
    if (current !== undefined && current.accessToken !== previous.accessToken) return current
    const base = current ?? previous
    const response = await this.transport.requestRaw('/v1/auth/refresh', {
      method: 'POST',
      token: base.accessToken,
      deviceId: base.deviceId,
      body: { refreshToken: base.refreshToken },
    })
    if (response.status === 401 || response.status === 403) {
      await this.clearGrant()
      throw response.status === 401
        ? new CoachError('auth_expired', 401, '登录已过期，请重新登录')
        : new CoachError('device_mismatch', 403, '设备与登录凭据不匹配，请重新登录')
    }
    const next = this.transport.parseSuccess(response, studentGrantResponse).grant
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

  refresh(previous: StudentGrant): Promise<StudentGrant> {
    if (this.refreshInFlight === undefined) {
      this.refreshInFlight = this.performRefresh(previous).finally(() => {
        this.refreshInFlight = undefined
      })
    }
    return this.refreshInFlight
  }

  async freshGrant(): Promise<StudentGrant> {
    let grant = await this.readGrant()
    if (grant === undefined) throw new CoachError('not_signed_in', 401, '请先登录')
    if (Date.parse(grant.expiresAt) - this.now() <= REFRESH_LEEWAY_MS) {
      grant = await this.refresh(grant)
    }
    return grant
  }

  async authorized<T>(
    path: string,
    method: 'GET' | 'POST',
    body: unknown,
    schema: ResponseSchema<T>,
  ): Promise<T> {
    let grant = await this.freshGrant()
    const request = async (accessGrant: StudentGrant): ReturnType<CloudTransport['requestRaw']> =>
      this.transport.requestRaw(path, {
        method,
        ...(body === undefined ? {} : { body }),
        token: accessGrant.accessToken,
        deviceId: accessGrant.deviceId,
      })
    let response = await request(grant)
    if (response.status === 401) {
      // One refresh-and-retry only; a second 401 ends this authorization attempt.
      grant = await this.refresh(grant)
      response = await request(grant)
      if (response.status === 401) {
        await this.clearGrant()
        throw new CoachError('auth_expired', 401, '登录已过期，请重新登录')
      }
    }
    if (response.status === 403) {
      throw await this.forbiddenFromRaw(response.text)
    }
    return this.transport.parseSuccess(response, schema)
  }
}

function grantFromRecord(record: CredentialRecordLike | undefined): StudentGrant | undefined {
  if (record?.kind !== 'grant') return undefined
  const parsed = studentGrant.safeParse(record.payload)
  return parsed.success ? parsed.data : undefined
}
