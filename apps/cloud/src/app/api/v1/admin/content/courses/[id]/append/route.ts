import { applyMaterialAppendResponse, workbenchRoles } from '@trend-suite/contracts'
import { applyMaterialAppend } from '@/server/production/append/service'
import { requireUser } from '@/server/lib/auth'
import { badRequest, errorResponse, json } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * POST /v1/admin/content/courses/[id]/append：执行追加素材三选一
 * （只补这节 / 重做课程骨架 / 只入库暂不生产），返回决策与重复标记。
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireUser(req, workbenchRoles)
    const { id } = await params
    let body: unknown
    try {
      body = await req.json()
    } catch {
      throw badRequest('请求体不是合法 JSON')
    }
    const result = await applyMaterialAppend(user, id, body)
    return json(applyMaterialAppendResponse.parse(result))
  } catch (err) {
    return errorResponse(err)
  }
}
