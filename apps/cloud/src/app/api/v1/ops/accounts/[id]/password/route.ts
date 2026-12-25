import { accountAdminRoles, accountPasswordResetRequest, accountPasswordResetResponse } from '@trend-suite/contracts'
import { resetAccountPassword } from '@/server/accounts/service'
import { requireUser } from '@/server/lib/auth'
import { badRequest, errorResponse, firstIssueOf, json } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** POST /v1/ops/accounts/:id/password：重置口令并吊销该账号全部会话。 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireUser(req, accountAdminRoles)
    const { id } = await ctx.params
    const raw = await req.json().catch(() => null)
    const parsed = accountPasswordResetRequest.safeParse(raw)
    if (!parsed.success) {
      throw badRequest('参数不合法', firstIssueOf(parsed.error))
    }
    await resetAccountPassword(actor, id, parsed.data.password)
    return json(accountPasswordResetResponse.parse({ ok: true }))
  } catch (err) {
    return errorResponse(err)
  }
}
