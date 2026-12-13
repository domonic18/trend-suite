import { opsReadRoles, usageQueryParams, usageReportResponse } from '@trend-suite/contracts'
import { requireUser } from '@/server/lib/auth'
import { badRequest, errorResponse, firstIssueOf, json } from '@/server/lib/http'
import { getUsageCsv, getUsageReport } from '@/server/observability/usage'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  try {
    const user = await requireUser(req, opsReadRoles)
    const sp = new URL(req.url).searchParams
    const num = (key: string): number | undefined => {
      const raw = sp.get(key)
      if (raw === null || raw === '') return undefined
      const value = Number(raw)
      return Number.isInteger(value) ? value : Number.NaN
    }
    const parsed = usageQueryParams.safeParse({
      from: sp.get('from') ?? undefined,
      to: sp.get('to') ?? undefined,
      courseId: sp.get('courseId') ?? undefined,
      taskKey: sp.get('taskKey') ?? undefined,
      model: sp.get('model') ?? undefined,
      source: sp.get('source') ?? undefined,
      status: sp.get('status') ?? undefined,
      page: num('page'),
      pageSize: num('pageSize'),
    })
    if (!parsed.success) throw badRequest('参数不合法', firstIssueOf(parsed.error))

    if (sp.get('format') === 'csv') {
      const csv = await getUsageCsv(user, parsed.data)
      const range = `${parsed.data.from ?? '30d'}-${parsed.data.to ?? 'today'}`
      return new Response(csv, {
        headers: {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': `attachment; filename="usage-${range}.csv"`,
          'cache-control': 'no-store',
        },
      })
    }
    return json(usageReportResponse.parse(await getUsageReport(user, parsed.data)))
  } catch (err) {
    return errorResponse(err)
  }
}
