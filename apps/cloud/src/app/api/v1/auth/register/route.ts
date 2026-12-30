import { loginResponse, registerRequest } from '@trend-suite/contracts'
import { registerStudent } from '@/server/accounts/service'
import { badRequest, errorResponse, firstIssueOf, json, tooManyRequests } from '@/server/lib/http'
import { check, hit } from '@/server/lib/rate-limit'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/** 同一来源：10 分钟内 5 次注册即拒，防批量建号。每次尝试都计数（成功也占额）。 */
const RATE_LIMIT_MAX = 5
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000

function rateLimitKey(req: Request): string {
  const forwarded = req.headers.get('x-forwarded-for')
  const ip = forwarded?.split(',').pop()?.trim() || 'unknown'
  return `register|${ip}`
}

/**
 * POST /v1/auth/register：学员自助注册（用户名 3–32 位小写字母开头 + 口令 ≥8 位）。
 * 新建 student 账号并即登录（默认未开通课程权限）；带 deviceLabel 时同时签发设备 grant。
 */
export async function POST(req: Request) {
  try {
    const raw = await req.json().catch(() => null)
    const parsed = registerRequest.safeParse(raw)
    if (!parsed.success) {
      throw badRequest('参数不合法', firstIssueOf(parsed.error))
    }

    const key = rateLimitKey(req)
    const verdict = check(key, RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS)
    if (!verdict.allowed) {
      throw tooManyRequests(`注册过于频繁，请 ${verdict.retryAfterS} 秒后再试`)
    }
    hit(key, RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS)

    const session = await registerStudent(parsed.data)
    return json(loginResponse.parse(session), 201)
  } catch (err) {
    return errorResponse(err)
  }
}
