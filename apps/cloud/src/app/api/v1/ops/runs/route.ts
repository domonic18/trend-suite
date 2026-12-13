import { agentRunListResponse, agentRunsQueryParams, opsReadRoles } from '@trend-suite/contracts'
import { requireUser } from '@/server/lib/auth'
import { badRequest, errorResponse, firstIssueOf, json } from '@/server/lib/http'
import { listAgentRuns } from '@/server/observability/runs'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  try {
    const user = await requireUser(req, opsReadRoles)
    const sp = new URL(req.url).searchParams
    const rawLimit = sp.get('limit')
    const limit =
      rawLimit === null || rawLimit === ''
        ? undefined
        : Number.isInteger(Number(rawLimit))
          ? Number(rawLimit)
          : Number.NaN
    const parsed = agentRunsQueryParams.safeParse({
      courseId: sp.get('courseId') ?? undefined,
      lane: sp.get('lane') ?? undefined,
      status: sp.get('status') ?? undefined,
      cursor: sp.get('cursor') ?? undefined,
      limit,
    })
    if (!parsed.success) throw badRequest('参数不合法', firstIssueOf(parsed.error))
    return json(agentRunListResponse.parse(await listAgentRuns(user, parsed.data)))
  } catch (err) {
    return errorResponse(err)
  }
}
