import { accountAdminRoles, updateAccountRequest, updateAccountResponse } from '@trend-suite/contracts'
import { updateAccount } from '@/server/accounts/service'
import { requireUser } from '@/server/lib/auth'
import { badRequest, errorResponse, firstIssueOf, json } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** PATCH /v1/ops/accounts/:id：编辑显示名 / 角色 / 启用状态。 */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireUser(req, accountAdminRoles)
    const { id } = await ctx.params
    const raw = await req.json().catch(() => null)
    const parsed = updateAccountRequest.safeParse(raw)
    if (!parsed.success) {
      throw badRequest('参数不合法', firstIssueOf(parsed.error))
    }
    const account = await updateAccount(actor, id, parsed.data)
    return json(updateAccountResponse.parse({ account }))
  } catch (err) {
    return errorResponse(err)
  }
}
