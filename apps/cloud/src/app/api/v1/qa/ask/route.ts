import { studentAskRequest } from '@trend-suite/contracts'
import { askStudentQuestion } from '@/server/student/qa'
import { requireEntitledDeviceUser } from '@/server/student/service'
import { badRequest, errorResponse, firstIssueOf } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * POST /v1/qa/ask：学员智能问答。额度预检 → 检索 → 生成 → 成功扣费（幂等）。
 * 空召回返回 not_covered + 最近知识点（仅标题），不扣费、不编造。
 */
export async function POST(req: Request) {
  try {
    const identity = await requireEntitledDeviceUser(req)
    const raw = await req.json().catch(() => null)
    const parsed = studentAskRequest.safeParse(raw)
    if (!parsed.success) throw badRequest('参数不合法', firstIssueOf(parsed.error))
    return await askStudentQuestion(identity, parsed.data)
  } catch (err) {
    return errorResponse(err)
  }
}
