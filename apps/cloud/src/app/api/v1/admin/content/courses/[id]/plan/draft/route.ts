import { draftPlanRequest, planResponse, workbenchRoles } from '@trend-suite/contracts'
import { draftPlanFromPage } from '@/server/agent-chat/service'
import { requireUser } from '@/server/lib/auth'
import { errorResponse, json } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * POST /v1/admin/content/courses/[id]/plan/draft：大纲生成页直接触发起草
 * （挑素材 / 重新生成）——留痕进方案线程但不叫醒模型，起草任务直接入队，
 * 返回最新方案快照（省一次轮询首拉）。大纲确认前没有模型轮次（arch/08 §4.3）。
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser(req, workbenchRoles)
    const { id } = await params
    const body = draftPlanRequest.parse(await req.json())
    const result = await draftPlanFromPage(user, id, body)
    return json(planResponse.parse(result))
  } catch (err) {
    return errorResponse(err)
  }
}
