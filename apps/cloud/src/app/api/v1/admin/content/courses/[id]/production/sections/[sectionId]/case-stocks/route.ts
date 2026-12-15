import { klineEditRequest, klineEditResponse, workbenchRoles } from '@trend-suite/contracts'
import { editCaseStock } from '@/server/content/quotes/edit-service'
import { requireUser } from '@/server/lib/auth'
import { badRequest, errorResponse, firstIssueOf, json } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * PATCH …/case-stocks：案例股属性编辑（代码 / 周期 / 起始时间）——改代码同步改写
 * 正文引用与回放课件并重证断言；fetch=false 只用缓存行情。结构性修订，留痕可回退。
 */
export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string; sectionId: string }> },
) {
  try {
    const user = await requireUser(req, workbenchRoles)
    const { id, sectionId } = await params
    const raw = await req.json().catch(() => null)
    const parsed = klineEditRequest.safeParse(raw)
    if (!parsed.success) {
      throw badRequest('参数不合法', firstIssueOf(parsed.error))
    }
    const result = await editCaseStock(user, id, sectionId, parsed.data)
    return json(klineEditResponse.parse(result))
  } catch (err) {
    return errorResponse(err)
  }
}
