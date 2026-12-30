import { getStudentCourseOutline, requireEntitledDeviceUser } from '@/server/student/service'
import { errorResponse } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** GET /v1/catalog/courses/{id}：课程目录（章/节树，懒加载，不含正文）。 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const identity = await requireEntitledDeviceUser(req)
    const { id } = await ctx.params
    return await getStudentCourseOutline(identity, id)
  } catch (err) {
    return errorResponse(err)
  }
}
