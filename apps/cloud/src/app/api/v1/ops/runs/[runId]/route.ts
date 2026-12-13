import { agentRunTraceResponse, opsReadRoles } from '@trend-suite/contracts'
import { requireUser } from '@/server/lib/auth'
import { badRequest, errorResponse, json } from '@/server/lib/http'
import { formatRunTraceJsonl, getAgentRunTrace } from '@/server/observability/runs'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(
  req: Request,
  context: { params: Promise<{ runId: string }> },
) {
  try {
    const user = await requireUser(req, opsReadRoles)
    const { runId } = await context.params
    if (!runId || runId.length > 128) throw badRequest('运行 ID 不合法')
    const trace = agentRunTraceResponse.parse(await getAgentRunTrace(user, runId))
    const sp = new URL(req.url).searchParams
    if (sp.get('download') === '1') {
      const safeName = runId.replace(/[^a-zA-Z0-9_-]/g, '_')
      return new Response(formatRunTraceJsonl(trace), {
        headers: {
          'content-type': 'application/x-ndjson; charset=utf-8',
          'content-disposition': `attachment; filename="run-${safeName}.jsonl"`,
          'cache-control': 'no-store',
        },
      })
    }
    return json(trace)
  } catch (err) {
    return errorResponse(err)
  }
}
