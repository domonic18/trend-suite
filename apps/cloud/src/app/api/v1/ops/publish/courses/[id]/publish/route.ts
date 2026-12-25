import { coursePublishRequest, coursePublishResponse, publishRoles } from '@trend-suite/contracts'
import { publishCourse } from '@/server/content/publish/service'
import { requireUser } from '@/server/lib/auth'
import { badRequest, errorResponse, firstIssueOf, json } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireUser(req, publishRoles)
    const { id } = await ctx.params
    const raw = await req.json().catch(() => null)
    const parsed = coursePublishRequest.safeParse(raw)
    if (!parsed.success) throw badRequest('参数不合法', firstIssueOf(parsed.error))
    const result = await publishCourse(actor, id, parsed.data)
    return json(coursePublishResponse.parse(result))
  } catch (err) {
    return errorResponse(err)
  }
}
