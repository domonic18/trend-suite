import { rewritePlaylistUris, verifyHlsSignature } from '@/server/pipeline/processing/hls-url'
import { assertSafeKey, getMediaStore, hlsPrefixOf } from '@/server/pipeline/store'
import { errorResponse, notFound } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * playlist + 分片统一入口（arch/05 §3.2）：地址带短时签名（覆盖 hls/<assetId>
 * 前缀）。playlist 回体前逐行重写分片 URI——COS 模式换成各分片预签名 GET 地址，
 * 播放器直连对象存储拉流；local 模式补签名查询串走本路由代理。对象键结构性锁死
 * 在 hls/<assetId>/ 内——不存在任何 key 能借此触达 sources/。
 */
export async function GET(
  req: Request,
  ctx: { params: Promise<{ path: string[] }> },
) {
  try {
    const { path } = await ctx.params
    const assetId = path[0]
    const file = path.slice(1).join('/')
    if (!assetId || file === '') throw notFound('HLS 路径不完整')

    const url = new URL(req.url)
    const exp = url.searchParams.get('exp')
    const sig = url.searchParams.get('sig')
    verifyHlsSignature({ assetId, exp, sig })

    const key = assertSafeKey(`${hlsPrefixOf(assetId)}/${file}`)
    const store = getMediaStore()
    const expiresAt = new Date(Number(exp))

    if (file.endsWith('.m3u8')) {
      const bytes = await store.getBytes(key)
      if (!bytes) throw notFound('HLS 文件不存在')
      const playlist = Buffer.from(bytes).toString('utf8')
      const rewritten = rewritePlaylistUris(playlist, (uri) => {
        const segmentKey = assertSafeKey(`${hlsPrefixOf(assetId)}/${uri}`)
        return store.signedReadUrl(segmentKey, expiresAt) ?? `${uri}?exp=${exp}&sig=${sig}`
      })
      return new Response(rewritten, {
        headers: {
          'content-type': 'application/vnd.apple.mpegurl',
          'cache-control': 'private, no-store',
        },
      })
    }

    // COS 模式分片 302 直连对象存储，字节不经应用；local 模式 signedReadUrl 为 null 走代理。
    const direct = store.signedReadUrl(key, expiresAt)
    if (direct) {
      return new Response(null, {
        status: 302,
        headers: { location: direct, 'cache-control': 'private, no-store' },
      })
    }
    const bytes = await store.getBytes(key)
    if (!bytes) throw notFound('HLS 文件不存在')
    return new Response(new Uint8Array(bytes), {
      headers: {
        'content-type': file.endsWith('.ts') ? 'video/mp2t' : 'application/octet-stream',
        'cache-control': 'private, max-age=600',
      },
    })
  } catch (err) {
    return errorResponse(err)
  }
}
