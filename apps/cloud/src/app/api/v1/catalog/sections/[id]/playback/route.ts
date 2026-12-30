import { studentPlaybackRequest } from '@trend-suite/contracts'
import { createSectionPlayback, requireEntitledDeviceUser } from '@/server/student/service'
import { badRequest, errorResponse, firstIssueOf } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** POST /v1/catalog/sections/{id}/playback：按节签发签名播放会话（窗校验越窗 409）。 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const identity = await requireEntitledDeviceUser(req)
    const { id } = await ctx.params
    const raw = await req.json().catch(() => null)
    const parsed = studentPlaybackRequest.safeParse(raw)
    if (!parsed.success) throw badRequest('参数不合法', firstIssueOf(parsed.error))
    return await createSectionPlayback(identity, id, parsed.data)
  } catch (err) {
    return errorResponse(err)
  }
}
