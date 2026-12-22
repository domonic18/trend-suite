import { studentDeviceStartRequest } from '@trend-suite/contracts'
import { startDeviceAuthorization } from '@/server/student/service'
import { badRequest, errorResponse, firstIssueOf } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** POST /v1/auth/device/code：发起设备码授权（学员端插件首启登录）。 */
export async function POST(req: Request) {
  try {
    const raw = await req.json().catch(() => null)
    const parsed = studentDeviceStartRequest.safeParse(raw ?? {})
    if (!parsed.success) throw badRequest('参数不合法', firstIssueOf(parsed.error))
    return await startDeviceAuthorization(req, parsed.data.deviceLabel)
  } catch (err) {
    return errorResponse(err)
  }
}
