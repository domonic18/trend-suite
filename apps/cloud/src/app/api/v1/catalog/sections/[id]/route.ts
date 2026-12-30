import { getStudentSection, requireEntitledDeviceUser } from '@/server/student/service'
import { errorResponse } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** GET /v1/catalog/sections/{id}：已发布节正文（DSL 原文 + 片段 + 图示签名地址）。 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const identity = await requireEntitledDeviceUser(req)
    const { id } = await ctx.params
    const courseId = new URL(req.url).searchParams.get('courseId')?.trim() || undefined
    return await getStudentSection(identity, id, courseId)
  } catch (err) {
    return errorResponse(err)
  }
}
