import { opsWriteRoles } from '@trend-suite/contracts'
import { requireUser } from '@/server/lib/auth'
import { errorResponse, json } from '@/server/lib/http'
import { revokeApiToken } from '@/server/mcp/tokens'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await requireUser(req, opsWriteRoles)
    const { id } = await ctx.params
    await revokeApiToken(id)
    return json({ ok: true })
  } catch (err) {
    return errorResponse(err)
  }
}
