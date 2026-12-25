import { publishCourseDetailResponse, publishRoles } from '@trend-suite/contracts'
import { getPublishCourseDetail } from '@/server/content/publish/service'
import { requireUser } from '@/server/lib/auth'
import { errorResponse, json } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireUser(req, publishRoles)
    const { id } = await ctx.params
    const detail = await getPublishCourseDetail(actor, id)
    return json(publishCourseDetailResponse.parse(detail))
  } catch (err) {
    return errorResponse(err)
  }
}
