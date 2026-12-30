import { courseCoverUploadResponse, workbenchRoles } from '@trend-suite/contracts'
import { COURSE_COVER_MAX_BYTES, removeCourseCover, uploadCourseCover } from '@/server/content/service'
import { requireUser } from '@/server/lib/auth'
import { errorResponse, json, payloadTooLarge } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ id: string }> }

/**
 * PUT /v1/admin/content/courses/[id]/cover：课程封面一步直传（raw body ≤5MB）——
 * 类型按字节魔数识别，不信任扩展名；每课一张，写入即替换旧图。
 */
export async function PUT(req: Request, ctx: Ctx) {
  try {
    const user = await requireUser(req, workbenchRoles)
    const { id } = await ctx.params
    const declared = Number(req.headers.get('content-length') ?? '0')
    if (Number.isFinite(declared) && declared > COURSE_COVER_MAX_BYTES) {
      throw payloadTooLarge('封面图片不能超过 5MB')
    }
    const bytes = new Uint8Array(await req.arrayBuffer())
    const course = await uploadCourseCover(user, id, bytes)
    return json(courseCoverUploadResponse.parse({ course }))
  } catch (err) {
    return errorResponse(err)
  }
}

/** DELETE /v1/admin/content/courses/[id]/cover：移除封面（对象字节一并清理）。 */
export async function DELETE(req: Request, ctx: Ctx) {
  try {
    const user = await requireUser(req, workbenchRoles)
    const { id } = await ctx.params
    await removeCourseCover(user, id)
    return new Response(null, { status: 204 })
  } catch (err) {
    return errorResponse(err)
  }
}
