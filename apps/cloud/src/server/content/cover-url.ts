import 'server-only'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { coverMediaPath } from '@trend-suite/contracts'
import { getEnv } from '@/env'
import { HttpError } from '@/server/lib/http'

/**
 * 课程封面签名地址：学员目录页整段挂着，TTL 12 小时（远在 COS 预签 7 天内）。
 * 签名域 scope='cover'——与图示（'figure'）、帧、HLS 互不通用。
 */

const COVER_URL_TTL_MS = 12 * 60 * 60 * 1000

/** 未配置签名密钥时返回 null：封面是可选装饰，不拖垮课程目录与课程视图。 */
export function signCoverUrl(courseId: string): string | null {
  const secret = getEnv().MEDIA_UPLOAD_SECRET
  if (!secret) return null
  const expiresAt = Date.now() + COVER_URL_TTL_MS
  return `${coverMediaPath(courseId)}?exp=${expiresAt}&sig=${sign(secret, courseId, expiresAt)}`
}

export function verifyCoverSignature(input: {
  courseId: string
  exp: string | null
  sig: string | null
}): void {
  if (!input.exp || !input.sig) {
    throw new HttpError(403, 'forbidden', '封面地址缺少签名')
  }
  const expiresAt = Number(input.exp)
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
    throw new HttpError(403, 'forbidden', '封面地址已过期')
  }
  const secret = getEnv().MEDIA_UPLOAD_SECRET
  if (!secret) {
    throw new HttpError(503, 'internal_error', '封面服务未启用：服务端未配置签名密钥')
  }
  const expected = Buffer.from(sign(secret, input.courseId, expiresAt), 'utf8')
  const actual = Buffer.from(input.sig, 'utf8')
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    throw new HttpError(403, 'forbidden', '封面地址签名不匹配')
  }
}

function sign(secret: string, courseId: string, expiresAt: number): string {
  return createHmac('sha256', secret)
    .update(['cover', courseId, String(expiresAt)].join('\n'))
    .digest('hex')
}
