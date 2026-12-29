import { getMediaStore } from '@/server/pipeline/store'
import { verifyFrameSignature } from '@/server/pipeline/processing/frame-url'
import { findFrameFile } from '@/server/pipeline/processing/service'
import { errorResponse, json } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * 关键帧图片：地址带短时签名，不走会话头（浏览器 <img src> 带不上）。
 * 管理台（素材帧轨 / 缩略图）与学员端节图示共用同一读路由。
 */
export async function GET(
  req: Request,
  ctx: { params: Promise<{ assetId: string; frameId: string }> },
) {
  try {
    const { assetId, frameId } = await ctx.params
    const url = new URL(req.url)
    verifyFrameSignature({
      assetId,
      frameId,
      exp: url.searchParams.get('exp'),
      sig: url.searchParams.get('sig'),
    })
    const file = await findFrameFile({ assetId, frameId })
    if (!file) return json({ error: { code: 'not_found', message: '关键帧不存在' } }, 404)
    const store = getMediaStore()
    const direct = store.signedReadUrl(file.key, new Date(Number(url.searchParams.get('exp'))))
    if (direct) {
      return new Response(null, {
        status: 302,
        headers: { location: direct, 'cache-control': 'private, no-store' },
      })
    }
    // 记录在但存储对象已丢（清理/迁移残留）：按不存在处理，别当未预期错误 500。
    const bytes = await store.getBytes(file.key)
    if (!bytes) return json({ error: { code: 'not_found', message: '关键帧不存在' } }, 404)
    return new Response(new Uint8Array(bytes), {
      headers: {
        'content-type': 'image/jpeg',
        'cache-control': 'private, max-age=600',
      },
    })
  } catch (err) {
    return errorResponse(err)
  }
}
