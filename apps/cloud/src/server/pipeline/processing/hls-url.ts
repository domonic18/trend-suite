import 'server-only'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { hlsMediaPath } from '@trend-suite/contracts'
import { getEnv } from '@/env'
import { HttpError } from '@/server/lib/http'

/**
 * HLS 短时签名地址（arch/05 §3.3）：播放器直接取 playlist 与分片，带不上
 * Authorization 头——签发一次覆盖 `hls/<assetId>` 整个前缀（playlist + 全部分片），
 * 分片请求复用 playlist 的 exp/sig（本模块 rewritePlaylistUris 负责重写每个分片行：
 * local 模式补查询串，COS 模式换成各自的预签名 GET 地址）。
 *
 * 签名域用字面量 'hls' 作 scope：与帧签名（assetId+frameId）域不同，且不存在
 * 任何对 `sources/` 前缀签名的通道——源文件只走服务端管线内部读取。
 */

const HLS_URL_TTL_MS = 6 * 60 * 60 * 1000

export function signHlsPlaybackUrl(input: { assetId: string }): { url: string; expiresAt: string } {
  const expiresAt = Date.now() + HLS_URL_TTL_MS
  const sig = sign(input.assetId, expiresAt)
  return {
    url: `${hlsMediaPath(input.assetId)}?exp=${expiresAt}&sig=${sig}`,
    expiresAt: new Date(expiresAt).toISOString(),
  }
}

export function verifyHlsSignature(input: {
  assetId: string
  exp: string | null
  sig: string | null
}): void {
  if (!input.exp || !input.sig) {
    throw new HttpError(403, 'forbidden', 'HLS 地址缺少签名')
  }
  const expiresAt = Number(input.exp)
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
    throw new HttpError(403, 'forbidden', 'HLS 地址已过期')
  }
  const expected = Buffer.from(sign(input.assetId, expiresAt), 'utf8')
  const actual = Buffer.from(input.sig, 'utf8')
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
    throw new HttpError(403, 'forbidden', 'HLS 地址签名不匹配')
  }
}

/**
 * 把 playlist 里的分片行按映射函数重写 URI：local 模式补签名查询串（hls.js 按
 * 相对地址解析时会丢 base 的 query）；COS 模式映射为该分片各自的预签名 GET 地址，
 * 播放器直连对象存储拉分片、字节不经应用。
 * 只改非注释、非空行；带查询串的行与 EXT-X-MAP 式带引号 URI 由调用方保证不产生
 * （本管线单码流无 init 段）。
 */
export function rewritePlaylistUris(playlist: string, mapUri: (uri: string) => string): string {
  return playlist
    .split('\n')
    .map((line) => {
      const trimmed = line.trim()
      if (trimmed === '' || trimmed.startsWith('#')) return line
      if (trimmed.includes('?')) return line
      return mapUri(trimmed)
    })
    .join('\n')
}

function sign(assetId: string, expiresAt: number): string {
  const secret = getEnv().MEDIA_UPLOAD_SECRET
  if (!secret) {
    throw new HttpError(503, 'internal_error', 'HLS 服务未启用：服务端未配置签名密钥')
  }
  return createHmac('sha256', secret)
    .update(['hls', assetId, String(expiresAt)].join('\n'))
    .digest('hex')
}
