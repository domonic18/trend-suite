import { extname } from 'node:path'
import { getMediaStore } from '@/server/pipeline/store'
import { verifyCoverSignature } from '@/server/content/cover-url'
import { findCourseById } from '@/server/content/repo'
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
 * 课程封面文件：地址带签名（scope='cover'），不走会话头。仅已设 cover_path 的
 * 课程可取；类型按落盘扩展名（上传时按魔数命名）。
 */
export async function GET(
  req: Request,
  ctx: { params: Promise<{ courseId: string }> },
) {
  try {
    const { courseId } = await ctx.params
    const url = new URL(req.url)
    verifyCoverSignature({
      courseId,
      exp: url.searchParams.get('exp'),
      sig: url.searchParams.get('sig'),
    })
    const course = await findCourseById(courseId)
    const coverPath = course?.cover_path ?? null
    const contentType = coverPath ? CONTENT_TYPES[extname(coverPath).toLowerCase()] : undefined
    if (!coverPath || !contentType) {
      return json({ error: { code: 'not_found', message: '封面不存在' } }, 404)
    }
    const store = getMediaStore()
    const direct = store.signedReadUrl(coverPath, new Date(Number(url.searchParams.get('exp'))))
    if (direct) {
      return new Response(null, {
        status: 302,
        headers: { location: direct, 'cache-control': 'private, no-store' },
      })
    }
    const bytes = await store.getBytes(coverPath)
    if (!bytes) {
      return json({ error: { code: 'not_found', message: '封面不存在' } }, 404)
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
