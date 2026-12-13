import {
  apiTokenCreatedView,
  apiTokenListResponse,
  opsReadRoles,
  opsWriteRoles,
} from '@trend-suite/contracts'
import { requireUser } from '@/server/lib/auth'
import { badRequest, errorResponse, json } from '@/server/lib/http'
import { createApiToken, listApiTokens, OUTBOUND_MCP_ENDPOINT_PATH } from '@/server/mcp/tokens'
import { OUTBOUND_MCP_TOOL_SUMMARIES } from '@/server/mcp/server-tools'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  try {
    await requireUser(req, opsReadRoles)
    const items = await listApiTokens()
    return json(
      apiTokenListResponse.parse({
        items,
        endpointPath: OUTBOUND_MCP_ENDPOINT_PATH,
        tools: OUTBOUND_MCP_TOOL_SUMMARIES,
      }),
    )
  } catch (err) {
    return errorResponse(err)
  }
}

export async function POST(req: Request) {
  try {
    const actor = await requireUser(req, opsWriteRoles)
    const raw = await req.json().catch(() => null)
    if (!raw || typeof raw !== 'object') throw badRequest('请求体必须为 JSON 对象')
    const created = await createApiToken(actor, raw)
    return json(apiTokenCreatedView.parse(created), 201)
  } catch (err) {
    return errorResponse(err)
  }
}
