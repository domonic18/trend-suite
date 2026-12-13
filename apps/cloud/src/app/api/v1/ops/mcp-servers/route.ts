import {
  mcpServerListResponse,
  mcpServerView,
  opsReadRoles,
  opsWriteRoles,
} from '@trend-suite/contracts'
import { requireUser } from '@/server/lib/auth'
import { badRequest, errorResponse, json } from '@/server/lib/http'
import { createMcpServer, listMcpServers } from '@/server/mcp/servers'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  try {
    await requireUser(req, opsReadRoles)
    const items = await listMcpServers()
    return json(mcpServerListResponse.parse({ items }))
  } catch (err) {
    return errorResponse(err)
  }
}

export async function POST(req: Request) {
  try {
    const actor = await requireUser(req, opsWriteRoles)
    const raw = await req.json().catch(() => null)
    if (!raw || typeof raw !== 'object') throw badRequest('请求体必须为 JSON 对象')
    const item = await createMcpServer(actor.id, raw)
    return json({ item: mcpServerView.parse(item) }, 201)
  } catch (err) {
    return errorResponse(err)
  }
}
