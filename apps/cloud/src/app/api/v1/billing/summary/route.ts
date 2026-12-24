import { getBillingSummary, requireDeviceUser } from '@/server/student/service'
import { errorResponse } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** GET /v1/billing/summary：余额与额度流水（不含问题原文）。 */
export async function GET(req: Request) {
  try {
    const identity = await requireDeviceUser(req)
    return await getBillingSummary(identity)
  } catch (err) {
    return errorResponse(err)
  }
}
