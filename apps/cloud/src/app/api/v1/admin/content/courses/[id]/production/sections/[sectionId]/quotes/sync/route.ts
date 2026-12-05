import { syncQuotesResponse, workbenchRoles } from '@trend-suite/contracts'
import { syncSectionQuotes } from '@/server/production/service'
import { requireUser } from '@/server/lib/auth'
import { errorResponse, json } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * POST /v1/admin/content/courses/[id]/production/sections/[sectionId]/quotes/sync：
 * 直连同步该节案例股行情——右栏 K 线页签的「同步行情」不经 Agent 工作流，
 * 直接拉行情源写缓存并回显（执行点与节级生产引擎的行情同步同源，留痕进对话流）。
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string; sectionId: string }> },
) {
  try {
    const user = await requireUser(req, workbenchRoles)
    const { id, sectionId } = await params
    const result = await syncSectionQuotes(user, id, sectionId)
    return json(syncQuotesResponse.parse(result))
  } catch (err) {
    return errorResponse(err)
  }
}
