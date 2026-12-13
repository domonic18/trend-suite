import { mcpServerView, opsWriteRoles } from '@trend-suite/contracts'
import { requireUser } from '@/server/lib/auth'
import { errorResponse, json } from '@/server/lib/http'
import { refreshMcpServerTools } from '@/server/mcp/servers'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await requireUser(req, opsWriteRoles)
    const { id } = await ctx.params
    const item = await refreshMcpServerTools(id)
    return json({ item: mcpServerView.parse(item) })
  } catch (err) {
    return errorResponse(err)
  }
}
