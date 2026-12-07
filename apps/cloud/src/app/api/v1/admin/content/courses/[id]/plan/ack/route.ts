import { planAckResponse, workbenchRoles } from '@trend-suite/contracts'
import { ackPlan } from '@/server/agent-chat/service'
import { requireUser } from '@/server/lib/auth'
import { errorResponse, json } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * POST /v1/admin/content/courses/[id]/plan/ack：确认大纲（教师在大纲生成页点
 * 「确认大纲，开始制作」）——批准方案并进入制作，课程页随即切到制作工作区。
 * 门禁不过（409 plan_unresolved）或没有草案时原样报错、不置位。
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser(req, workbenchRoles)
    const { id } = await params
    const result = await ackPlan(user, id)
    return json(planAckResponse.parse(result))
  } catch (err) {
    return errorResponse(err)
  }
}