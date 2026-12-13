import { mcpTestResultView, opsWriteRoles } from '@trend-suite/contracts'
import { requireUser } from '@/server/lib/auth'
import { badRequest, errorResponse, json } from '@/server/lib/http'
import { testMcpServerConnection } from '@/server/mcp/servers'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  try {
    await requireUser(req, opsWriteRoles)
    const raw = await req.json().catch(() => null)
    if (!raw || typeof raw !== 'object') throw badRequest('请求体必须为 JSON 对象')
    const result = await testMcpServerConnection(raw)
    return json({ result: mcpTestResultView.parse(result) })
  } catch (err) {
    return errorResponse(err)
  }
}
