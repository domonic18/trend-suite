import { courseReadinessResponse, workbenchRoles } from '@trend-suite/contracts'
import { getCourseReadiness } from '@/server/content/textbook/readiness-service'
import { requireUser } from '@/server/lib/auth'
import { errorResponse, json } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** GET /v1/admin/content/courses/[id]/readiness：发布就绪度（五道门禁按节聚合 + 待办数 + 内容指纹）。 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser(req, workbenchRoles)
    const { id } = await params
    const readiness = await getCourseReadiness(user, id)
    return json(courseReadinessResponse.parse({ readiness }))
  } catch (err) {
    return errorResponse(err)
  }
}
