import { studentAskRequest } from '@trend-suite/contracts'
import { askStudentQuestionStream } from '@/server/student/qa'
import { requireEntitledDeviceUser } from '@/server/student/service'
import { badRequest, errorResponse, firstIssueOf } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * POST /v1/qa/ask/stream：SSE 流式问答（事件契约 studentAskStreamEvent）。
 * 鉴权/参数校验/额度预检在建流前完成（失败仍回 HTTP JSON 错误）；建流后以
 * `data: <json>\n\n` 帧推送 citations → delta* → done（失败为 error）。
 */
export async function POST(req: Request) {
  try {
    const identity = await requireEntitledDeviceUser(req)
    const raw = await req.json().catch(() => null)
    const parsed = studentAskRequest.safeParse(raw)
    if (!parsed.success) throw badRequest('参数不合法', firstIssueOf(parsed.error))
    return await askStudentQuestionStream(identity, parsed.data, req.signal)
  } catch (err) {
    return errorResponse(err)
  }
}
