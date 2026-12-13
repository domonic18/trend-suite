import { opsReadRoles, toolCatalogResponse } from '@trend-suite/contracts'
import { listToolCatalog } from '@/server/agent-tools/catalog'
import { requireUser } from '@/server/lib/auth'
import { errorResponse, json } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  try {
    await requireUser(req, opsReadRoles)
    return json(toolCatalogResponse.parse(listToolCatalog()))
  } catch (err) {
    return errorResponse(err)
  }
}
