import { rewritePlaylist, verifyHlsSignature } from '@/server/pipeline/processing/hls-url'
import { assertSafeKey, getMediaStore, hlsPrefixOf } from '@/server/pipeline/store'
import { errorResponse, notFound } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * playlist + 分片统一入口（arch/05 §3.3）：地址带短时签名（覆盖 hls/<assetId>
 * 前缀），playlist 回体前把签名查询串补写进每个分片行（hls.js 解析相对地址会丢
 * base 的 query）。对象键结构性锁死在 hls/<assetId>/ 内——不存在任何 key 能借此
 * 触达 sources/。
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
    const bytes = await store.getBytes(key)
    if (!bytes) throw notFound('HLS 文件不存在')

    if (file.endsWith('.m3u8')) {
      const playlist = Buffer.from(bytes).toString('utf8')
      return new Response(rewritePlaylist(playlist, exp!, sig!), {
        headers: {
          'content-type': 'application/vnd.apple.mpegurl',
          'cache-control': 'private, no-store',
        },
      })
    }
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
