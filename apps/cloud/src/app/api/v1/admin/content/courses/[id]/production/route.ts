import { productionWorkspaceResponse, workbenchRoles } from '@trend-suite/contracts'
import { getProductionWorkspace } from '@/server/production/service'
import { requireUser } from '@/server/lib/auth'
import { errorResponse, json } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** GET /v1/admin/content/courses/[id]/production：制作工作区（节行：状态 + 产物计数 + 总体进度）。 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser(req, workbenchRoles)
    const { id } = await params
    const workspace = await getProductionWorkspace(user, id)
    return json(productionWorkspaceResponse.parse({ workspace }))
  } catch (err) {
    return errorResponse(err)
  }
}
