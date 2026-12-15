import { readinessBatchRequest, readinessBatchResponse, workbenchRoles } from '@trend-suite/contracts'
import { getReadinessBadges } from '@/server/content/textbook/readiness-service'
import { requireUser } from '@/server/lib/auth'
import { badRequest, errorResponse, firstIssueOf, json } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** POST /v1/admin/content/courses/readiness/batch：课程卡就绪度徽标批量取（≤50 门）。 */
export async function POST(req: Request) {
  try {
    const user = await requireUser(req, workbenchRoles)
    const raw = await req.json().catch(() => null)
    const parsed = readinessBatchRequest.safeParse(raw)
    if (!parsed.success) {
      throw badRequest('参数不合法', firstIssueOf(parsed.error))
    }
    const items = await getReadinessBadges(user, parsed.data.courseIds)
    return json(readinessBatchResponse.parse({ items }))
  } catch (err) {
    return errorResponse(err)
  }
}
