import { updateCourseThemeRequest, updateCourseThemeResponse, workbenchRoles } from '@trend-suite/contracts'
import { updateCourseTheme } from '@/server/content/service'
import { requireUser } from '@/server/lib/auth'
import { badRequest, errorResponse, firstIssueOf, json } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * PATCH /v1/admin/content/courses/[id]/theme：切换课程主题色（预览页与制作台的
 * 色板入口）——写权限同改名，返回最新课程视图。
 */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser(req, workbenchRoles)
    const { id } = await params
    const raw = await req.json().catch(() => null)
    const parsed = updateCourseThemeRequest.safeParse(raw)
    if (!parsed.success) {
      throw badRequest('参数不合法', firstIssueOf(parsed.error))
    }
    const course = await updateCourseTheme(user, id, parsed.data.theme)
    return json(updateCourseThemeResponse.parse({ course }))
  } catch (err) {
    return errorResponse(err)
  }
}
