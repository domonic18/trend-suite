import { approveDeviceCode } from '@/server/student/service'
import { badRequest, errorResponse } from '@/server/lib/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * POST /v1/auth/device/approve：授权页表单提交（application/x-www-form-urlencoded）。
 * 核对账号口令后批准设备码；返回 HTML 结果页（表单 POST 的直接响应）。
 * TODO(门户)：门户上线后改为已登录 Web 会话批准。
 */
export async function POST(req: Request) {
  try {
    const form = await req.formData().catch(() => null)
    if (form === null) throw badRequest('请求必须是表单')
    const input: Record<string, unknown> = {}
    for (const [key, value] of form.entries()) input[key] = typeof value === 'string' ? value : ''
    return await approveDeviceCode(req, input)
  } catch (err) {
    return errorResponse(err)
  }
}
