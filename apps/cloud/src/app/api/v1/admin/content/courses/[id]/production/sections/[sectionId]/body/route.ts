import { bodyEditResponse, sectionBodyEditRequest, workbenchRoles } from '@trend-suite/contracts'
import { editSectionBody } from '@/server/content/textbook/edit-service'
import { requireUser } from '@/server/lib/auth'
import { badRequest, errorResponse, firstIssueOf, json } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * PUT /v1/admin/content/courses/[id]/production/sections/[sectionId]/body：
 * 教材正文整节保存（教师端需求 T17）——乐观锁 baseHash、结构守卫、完整性检查、
 * 修订留痕在服务端保存管线里一次收口；通过即 draft + 返回新 bodyHash。
 */
export async function PUT(
  req: Request,
  { params }: { params: Promise<{ id: string; sectionId: string }> },
) {
  try {
    const user = await requireUser(req, workbenchRoles)
    const { id, sectionId } = await params
    const raw = await req.json().catch(() => null)
    const parsed = sectionBodyEditRequest.safeParse(raw)
    if (!parsed.success) {
      throw badRequest('参数不合法', firstIssueOf(parsed.error))
    }
    const result = await editSectionBody(user, id, sectionId, parsed.data)
    return json(bodyEditResponse.parse(result))
  } catch (err) {
    return errorResponse(err)
  }
}
