import 'server-only'
import { createHash, randomBytes } from 'node:crypto'
import type { StudentGrant } from '@trend-suite/contracts'
import { newId } from '@/server/lib/ids'
import * as repo from '@/server/student/repo'

const ACCESS_TTL_MS = 60 * 60 * 1000
const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000

/**
 * 签发设备 grant（arch/04 §3.2）：建设备 + access/refresh 两个令牌行。
 * 登录 / 注册（带 deviceLabel）与令牌轮换（refresh）共用同一份签发逻辑。
 */
export async function createGrant(userId: string, deviceLabel: string | null): Promise<StudentGrant> {
  const deviceId = `dev_${randomBytes(8).toString('hex')}`
  const accessToken = randomBytes(24).toString('base64url')
  const refreshToken = randomBytes(24).toString('base64url')
  const expiresAt = new Date(Date.now() + ACCESS_TTL_MS)
  const hashOf = (raw: string) => createHash('sha256').update(raw).digest('hex')

  await repo.insertDevice({ id: deviceId, userId, label: deviceLabel })
  await repo.insertSession({
    id: newId('session'),
    userId,
    tokenHash: hashOf(accessToken),
    kind: 'access',
    deviceId,
    expiresAt,
  })
  await repo.insertSession({
    id: newId('session'),
    userId,
    tokenHash: hashOf(refreshToken),
    kind: 'refresh',
    deviceId,
    expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
  })
  return {
    deviceId,
    accessToken,
    refreshToken,
    expiresAt: expiresAt.toISOString(),
  }
}
