import {
  accountAdminRoles,
  accountQuotaDetailResponse,
  quotaGrantRequest,
  quotaGrantResponse,
} from '@trend-suite/contracts'
import { getAccountQuota, grantQuota } from '@/server/student/quota-admin'
import { requireUser } from '@/server/lib/auth'
import { badRequest, errorResponse, firstIssueOf, json } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** GET /v1/ops/accounts/:id/quota：余额、累计消耗与最近流水。 */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await requireUser(req, accountAdminRoles)
    const { id } = await ctx.params
    const detail = await getAccountQuota(id)
    return json(accountQuotaDetailResponse.parse(detail))
  } catch (err) {
    return errorResponse(err)
  }
}

/** POST /v1/ops/accounts/:id/quota：发放额度（幂等键防重复加额）。 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireUser(req, accountAdminRoles)
    const { id } = await ctx.params
    const raw = await req.json().catch(() => null)
    const parsed = quotaGrantRequest.safeParse(raw)
    if (!parsed.success) {
      throw badRequest('参数不合法', firstIssueOf(parsed.error))
    }
    const result = await grantQuota(actor, id, parsed.data)
    return json(quotaGrantResponse.parse(result))
  } catch (err) {
    return errorResponse(err)
  }
}
