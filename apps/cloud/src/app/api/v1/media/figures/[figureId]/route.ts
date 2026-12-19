import { extname } from 'node:path'
import { getMediaStore } from '@/server/pipeline/store'
import { verifyFigureSignature } from '@/server/content/textbook/figure-url'
import { findFigureById } from '@/server/content/textbook/repo'
import { errorResponse, json } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const CONTENT_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
}

/**
 * 图示成图文件：generated（文生图）与 uploaded（教师上传）共用——地址带短时签名
 * （scope='figure'），不走会话头。仅图示库登记过、带 path 的行可取；diagram 走内联
 * SVG、keyframe 走帧通道。类型按落盘扩展名（上传时按魔数命名）。
 */
export async function GET(
  req: Request,
  ctx: { params: Promise<{ figureId: string }> },
) {
  try {
    const { figureId } = await ctx.params
    const url = new URL(req.url)
    verifyFigureSignature({
      figureId,
      exp: url.searchParams.get('exp'),
      sig: url.searchParams.get('sig'),
    })
    const figure = await findFigureById(figureId)
    const contentType = figure?.path ? CONTENT_TYPES[extname(figure.path).toLowerCase()] : undefined
    if (!figure || !figure.path || !contentType) {
      return json({ error: { code: 'not_found', message: '图示不存在' } }, 404)
    }
    const store = getMediaStore()
    const direct = store.signedReadUrl(figure.path, new Date(Number(url.searchParams.get('exp'))))
    if (direct) {
      return new Response(null, {
        status: 302,
        headers: { location: direct, 'cache-control': 'private, no-store' },
      })
    }
    const bytes = await store.getBytes(figure.path)
    if (!bytes) {
      return json({ error: { code: 'not_found', message: '图示不存在' } }, 404)
    }
    return new Response(new Uint8Array(bytes), {
      headers: {
        'content-type': contentType,
        'cache-control': 'private, max-age=600',
      },
    })
  } catch (err) {
    return errorResponse(err)
  }
}
