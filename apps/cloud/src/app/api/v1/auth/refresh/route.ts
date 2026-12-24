import { studentRefreshRequest } from '@trend-suite/contracts'
import { refreshDeviceGrant } from '@/server/student/service'
import { badRequest, errorResponse, firstIssueOf } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** POST /v1/auth/refresh：refreshToken 一次性轮换，旧 refresh 立即作废。 */
export async function POST(req: Request) {
  try {
    const raw = await req.json().catch(() => null)
    const parsed = studentRefreshRequest.safeParse(raw)
    if (!parsed.success) throw badRequest('参数不合法', firstIssueOf(parsed.error))
    return await refreshDeviceGrant(req, parsed.data.refreshToken)
  } catch (err) {
    return errorResponse(err)
  }
}
