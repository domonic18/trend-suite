import { revertRequest, revertResponse, workbenchRoles } from '@trend-suite/contracts'
import { revertRevision } from '@/server/content/textbook/edit-service'
import { requireUser } from '@/server/lib/auth'
import { badRequest, errorResponse, firstIssueOf, json } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * POST …/body/revisions/[revisionId]/revert：按该笔修订的 before 快照回退，
 * 走同一条保存管线（K 线修订还原清单 / 课件 / 正文三元）。
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string; sectionId: string; revisionId: string }> },
) {
  try {
    const user = await requireUser(req, workbenchRoles)
    const { id, sectionId, revisionId } = await params
    const raw = await req.json().catch(() => ({}))
    const parsed = revertRequest.safeParse(raw)
    if (!parsed.success) {
      throw badRequest('参数不合法', firstIssueOf(parsed.error))
    }
    const result = await revertRevision(user, id, sectionId, revisionId, parsed.data)
    return json(revertResponse.parse(result))
  } catch (err) {
    return errorResponse(err)
  }
}
