import { revisionListResponse, workbenchRoles } from '@trend-suite/contracts'
import { listSectionRevisions } from '@/server/content/textbook/edit-service'
import { requireUser } from '@/server/lib/auth'
import { errorResponse, json } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** GET …/body/revisions：本节修订留痕（新的在前），预览页「历史」弹层用。 */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string; sectionId: string }> },
) {
  try {
    const user = await requireUser(req, workbenchRoles)
    const { id, sectionId } = await params
    const result = await listSectionRevisions(user, id, sectionId)
    return json(revisionListResponse.parse(result))
  } catch (err) {
    return errorResponse(err)
  }
}
