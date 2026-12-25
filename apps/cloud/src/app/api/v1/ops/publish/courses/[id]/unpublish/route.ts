import { courseUnpublishResponse, publishRoles } from '@trend-suite/contracts'
import { unpublishCourse } from '@/server/content/publish/service'
import { requireUser } from '@/server/lib/auth'
import { errorResponse, json } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireUser(req, publishRoles)
    const { id } = await ctx.params
    const result = await unpublishCourse(actor, id)
    return json(courseUnpublishResponse.parse(result))
  } catch (err) {
    return errorResponse(err)
  }
}
