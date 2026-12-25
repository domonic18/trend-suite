import { publishQueueResponse, publishRoles } from '@trend-suite/contracts'
import { listPublishQueue } from '@/server/content/publish/service'
import { requireUser } from '@/server/lib/auth'
import { errorResponse, json } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** 发布交接队列（教师端需求 T18）：运营 / 管理员可见全部课程的签批与就绪状态。 */
export async function GET(req: Request) {
  try {
    const actor = await requireUser(req, publishRoles)
    const items = await listPublishQueue(actor)
    return json(publishQueueResponse.parse({ items }))
  } catch (err) {
    return errorResponse(err)
  }
}
