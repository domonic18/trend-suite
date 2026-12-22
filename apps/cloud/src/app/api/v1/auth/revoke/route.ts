import { revokeDevice } from '@/server/student/service'
import { errorResponse } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** POST /v1/auth/revoke：登出——吊销本设备全部令牌并解绑设备。 */
export async function POST(req: Request) {
  try {
    return await revokeDevice(req)
  } catch (err) {
    return errorResponse(err)
  }
}
