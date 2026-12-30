import { studentProgressRequest } from '@trend-suite/contracts'
import { reportStudentProgress, requireEntitledDeviceUser } from '@/server/student/service'
import { badRequest, errorResponse, firstIssueOf } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** POST /v1/catalog/progress：学习进度上报（幂等、时长取最大、完成不回退）。 */
export async function POST(req: Request) {
  try {
    const identity = await requireEntitledDeviceUser(req)
    const raw = await req.json().catch(() => null)
    const parsed = studentProgressRequest.safeParse(raw)
    if (!parsed.success) throw badRequest('参数不合法', firstIssueOf(parsed.error))
    return await reportStudentProgress(identity, parsed.data)
  } catch (err) {
    return errorResponse(err)
  }
}
