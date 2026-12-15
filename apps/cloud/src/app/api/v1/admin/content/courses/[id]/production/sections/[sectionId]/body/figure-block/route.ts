import { bodyEditResponse, figureBlockPatchRequest, workbenchRoles } from '@trend-suite/contracts'
import { patchFigureBlock } from '@/server/content/textbook/edit-service'
import { requireUser } from '@/server/lib/auth'
import { badRequest, errorResponse, firstIssueOf, json } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * PATCH …/body/figure-block：`:::figure` 块换图 / 删图（教师不能手改容器块）——
 * 服务端只动该块的 figureId 属性或整块删除，新 figureId 必须可解析。
 */
export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string; sectionId: string }> },
) {
  try {
    const user = await requireUser(req, workbenchRoles)
    const { id, sectionId } = await params
    const raw = await req.json().catch(() => null)
    const parsed = figureBlockPatchRequest.safeParse(raw)
    if (!parsed.success) {
      throw badRequest('参数不合法', firstIssueOf(parsed.error))
    }
    const result = await patchFigureBlock(user, id, sectionId, parsed.data)
    return json(bodyEditResponse.parse(result))
  } catch (err) {
    return errorResponse(err)
  }
}
