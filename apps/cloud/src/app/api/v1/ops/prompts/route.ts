import { opsReadRoles, promptCatalogResponse } from '@trend-suite/contracts'
import { requireUser } from '@/server/lib/auth'
import { errorResponse, json } from '@/server/lib/http'
import { listPromptCatalog } from '@/server/prompts/reader'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  try {
    await requireUser(req, opsReadRoles)
    return json(promptCatalogResponse.parse(listPromptCatalog()))
  } catch (err) {
    return errorResponse(err)
  }
}
