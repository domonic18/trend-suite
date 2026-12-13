import { mcpServerView, opsWriteRoles } from '@trend-suite/contracts'
import { requireUser } from '@/server/lib/auth'
import { badRequest, errorResponse, json } from '@/server/lib/http'
import { deleteMcpServer, updateMcpServer } from '@/server/mcp/servers'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await requireUser(req, opsWriteRoles)
    const { id } = await ctx.params
    const raw = await req.json().catch(() => null)
    if (!raw || typeof raw !== 'object') throw badRequest('请求体必须为 JSON 对象')
    const item = await updateMcpServer(id, raw)
    return json({ item: mcpServerView.parse(item) })
  } catch (err) {
    return errorResponse(err)
  }
}

export async function DELETE(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await requireUser(req, opsWriteRoles)
    const { id } = await ctx.params
    await deleteMcpServer(id)
    return json({ ok: true })
  } catch (err) {
    return errorResponse(err)
  }
}
