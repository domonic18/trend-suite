import { updateCoursewareFormatRequest, updateCoursewareFormatResponse, workbenchRoles } from '@trend-suite/contracts'
import { updateCoursewareFormat } from '@/server/content/service'
import { requireUser } from '@/server/lib/auth'
import { badRequest, errorResponse, firstIssueOf, json } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * PATCH /v1/admin/content/courses/[id]/courseware-format：切换课件格式（文章版 / 页版）
 * ——写权限同改名，返回最新课程视图。
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser(req, workbenchRoles)
    const { id } = await params
    const raw = await req.json().catch(() => null)
    const parsed = updateCoursewareFormatRequest.safeParse(raw)
    if (!parsed.success) {
      throw badRequest('参数不合法', firstIssueOf(parsed.error))
    }
    const course = await updateCoursewareFormat(user, id, parsed.data.format)
    return json(updateCoursewareFormatResponse.parse({ course }))
  } catch (err) {
    return errorResponse(err)
  }
}
