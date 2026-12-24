import { studentDevicePollRequest } from '@trend-suite/contracts'
import { pollDeviceGrant } from '@/server/student/service'
import { badRequest, errorResponse, firstIssueOf } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** POST /v1/auth/device/token：轮询授权结果；approved 一次性换发 grant。 */
export async function POST(req: Request) {
  try {
    const raw = await req.json().catch(() => null)
    const parsed = studentDevicePollRequest.safeParse(raw)
    if (!parsed.success) throw badRequest('参数不合法', firstIssueOf(parsed.error))
    return await pollDeviceGrant(parsed.data.deviceCode)
  } catch (err) {
    return errorResponse(err)
  }
}
