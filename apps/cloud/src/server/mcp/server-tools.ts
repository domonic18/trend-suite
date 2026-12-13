import 'server-only'
import {
  tweakPlanRequest,
  type ApiTokenScope,
  type OutboundMcpToolView,
  type SessionUser,
} from '@trend-suite/contracts'
import { HttpError } from '@/server/lib/http'
import { getCourseForUser, listCourseSummariesFor, requireOwnedCourse } from '@/server/content/service'
import { getPlanFor, listConceptsFor, tweakPlan } from '@/server/content/plans/service'
import { listAssetsByCourse } from '@/server/pipeline/repo'
import { listSourceUnitsByCourse, listUnitCountsByAssets } from '@/server/pipeline/processing/repo'
import {
  getProductionWorkspace,
  resumeProductionInternal,
  retryProductionSectionInternal,
  stopProductionInternal,
} from '@/server/production/service'
import { getSectionContent } from '@/server/content/textbook/section-content'
import { draftPlanFromPage } from '@/server/agent-chat/service'
import type { McpCallToolResult } from './protocol'

type OutboundToolDef = {
  name: string
  title: string
  scope: ApiTokenScope
  description: string
  inputSchema: Record<string, unknown>
  /** 映射到内部 Agent 工具名（用于在 /ops/tools 标出「对外 MCP」）。 */
  builtinToolName?: string
  execute: (actor: SessionUser, args: Record<string, unknown>) => Promise<unknown>
}

function reqString(args: Record<string, unknown>, key: string, label: string): string {
  const value = args[key]
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new HttpError(400, 'invalid_request', `缺少必填字符串参数 ${key}（${label}）`)
  }
  return value.trim()
}

const OUTBOUND_TOOLS: readonly OutboundToolDef[] = [
  // ---- 只读工具（7 个，read / read_write 令牌均可用）
  {
    name: 'list_courses',
    title: '列出课程',
    scope: 'read',
    description: '列出当前令牌所属账号有权限查看的全部课程及其素材、方案与生产进度摘要。',
    inputSchema: {
      type: 'object',
      properties: {},
    },
    execute: (actor) => listCourseSummariesFor(actor),
  },
  {
    name: 'get_course_plan',
    title: '读取课程方案',
    scope: 'read',
    builtinToolName: 'get_plan',
    description: '读取指定课程的当前大纲方案（骨架、概念图谱、术语表、分节计划、覆盖率与起草任务状态）。',
    inputSchema: {
      type: 'object',
      properties: {
        courseId: { type: 'string', description: '课程 ID（crs_ 开头）' },
      },
      required: ['courseId'],
    },
    execute: (actor, args) => getPlanFor(actor, reqString(args, 'courseId', '课程 ID')),
  },
  {
    name: 'list_materials',
    title: '列出课程素材',
    scope: 'read',
    builtinToolName: 'get_materials',
    description: '列出指定课程下的全部素材文件、加工状态与理解要点计数。',
    inputSchema: {
      type: 'object',
      properties: {
        courseId: { type: 'string', description: '课程 ID（crs_ 开头）' },
      },
      required: ['courseId'],
    },
    execute: async (actor, args) => {
      const courseId = reqString(args, 'courseId', '课程 ID')
      await getCourseForUser(actor, courseId)
      const assets = await listAssetsByCourse(courseId)
      const summaries = await listUnitCountsByAssets(assets.map((a) => a.id))
      const summaryByAsset = new Map(summaries.map((item) => [item.asset_id, item]))
      return assets.map((asset) => {
        const counts = summaryByAsset.get(asset.id)
        return {
          id: asset.id,
          originalName: asset.original_name,
          status: asset.status,
          durationSeconds: asset.duration_s,
          unitCount: counts?.unit_count ?? 0,
          pointCount: counts?.point_count ?? 0,
          createdAt: asset.created_at.toISOString(),
        }
      })
    },
  },
  {
    name: 'search_source_units',
    title: '检索素材要点',
    scope: 'read',
    builtinToolName: 'search_source_units',
    description: '按关键词检索指定课程素材的讲师转写原话与画面描述，返回可溯源证据单元。',
    inputSchema: {
      type: 'object',
      properties: {
        courseId: { type: 'string', description: '课程 ID（crs_ 开头）' },
        query: { type: 'string', description: '检索关键词' },
        limit: { type: 'integer', minimum: 1, maximum: 30, description: '返回条数上限，默认 10' },
      },
      required: ['courseId', 'query'],
    },
    execute: async (actor, args) => {
      const courseId = reqString(args, 'courseId', '课程 ID')
      const keyword = reqString(args, 'query', '检索关键词').toLowerCase()
      const rawLimit = typeof args['limit'] === 'number' ? Math.trunc(args['limit']) : 10
      const limit = Math.max(1, Math.min(30, Number.isFinite(rawLimit) ? rawLimit : 10))
      await getCourseForUser(actor, courseId)
      const rows = await listSourceUnitsByCourse(courseId)
      return rows
        .filter(
          (row) =>
            row.text.toLowerCase().includes(keyword) ||
            (row.visual_desc ?? '').toLowerCase().includes(keyword),
        )
        .slice(0, limit)
        .map((row) => ({
          id: row.id,
          assetId: row.asset_id,
          startMs: row.start_ms,
          endMs: row.end_ms,
          text: row.text.slice(0, 600),
          visualDesc: row.visual_desc,
        }))
    },
  },
  {
    name: 'list_concepts',
    title: '列出概念图谱',
    scope: 'read',
    builtinToolName: 'list_concepts',
    description: '列出指定课程的概念术语表（别名与定义）与前置/关联关系边。',
    inputSchema: {
      type: 'object',
      properties: {
        courseId: { type: 'string', description: '课程 ID（crs_ 开头）' },
      },
      required: ['courseId'],
    },
    execute: (actor, args) => listConceptsFor(actor, reqString(args, 'courseId', '课程 ID')),
  },
  {
    name: 'get_production_status',
    title: '查看生产进度',
    scope: 'read',
    builtinToolName: 'get_production_status',
    description: '获取指定课程的逐节制作看板（各节状态、产物计数、挂起原因与总体进度）。',
    inputSchema: {
      type: 'object',
      properties: {
        courseId: { type: 'string', description: '课程 ID（crs_ 开头）' },
      },
      required: ['courseId'],
    },
    execute: (actor, args) => getProductionWorkspace(actor, reqString(args, 'courseId', '课程 ID')),
  },
  {
    name: 'get_section_content',
    title: '读取节教材正文',
    scope: 'read',
    description: '读取指定课程某一节的教材 DSL 正文、图示、案例股、互动课件与溯源证据。',
    inputSchema: {
      type: 'object',
      properties: {
        courseId: { type: 'string', description: '课程 ID（crs_ 开头）' },
        sectionId: { type: 'string', description: '节标识（如 n2 / s1）' },
      },
      required: ['courseId', 'sectionId'],
    },
    execute: (actor, args) =>
      getSectionContent(
        actor,
        reqString(args, 'courseId', '课程 ID'),
        reqString(args, 'sectionId', '节标识'),
      ),
  },

  // ---- 受控写入工具（5 个，仅 read_write 令牌可用）
  {
    name: 'apply_outline_tweak',
    title: '微调课程大纲',
    scope: 'read_write',
    builtinToolName: 'apply_tweak',
    description:
      '对指定课程的草案方案执行结构化微调（rename/move/add/remove/merge/split 等，与前端大纲微调同口径）。',
    inputSchema: {
      type: 'object',
      properties: {
        courseId: { type: 'string', description: '课程 ID（crs_ 开头）' },
        tweak: {
          type: 'object',
          description: '结构化微调动作对象（包含 op 及对应操作字段）',
        },
      },
      required: ['courseId', 'tweak'],
    },
    execute: (actor, args) => {
      const courseId = reqString(args, 'courseId', '课程 ID')
      const parsed = tweakPlanRequest.safeParse(args['tweak'])
      if (!parsed.success) {
        const issue = parsed.error.issues[0]
        throw new HttpError(400, 'invalid_request', `tweak 参数不合法：${issue?.message ?? '格式错误'}`)
      }
      return tweakPlan(actor, courseId, parsed.data)
    },
  },
  {
    name: 'trigger_plan_draft',
    title: '触发起草大纲',
    scope: 'read_write',
    builtinToolName: 'draft_plan',
    description: '为指定课程触发一轮大纲方案起草任务（可选指定参与素材 ID 列表与规划模式）。',
    inputSchema: {
      type: 'object',
      properties: {
        courseId: { type: 'string', description: '课程 ID（crs_ 开头）' },
        assetIds: {
          type: 'array',
          items: { type: 'string' },
          description: '可选：限定参与起草的素材 ID 列表',
        },
        planMode: {
          type: 'string',
          enum: ['smart', 'follow_manual', 'strict_materials'],
          description: '可选：规划模式',
        },
      },
      required: ['courseId'],
    },
    execute: (actor, args) => {
      const courseId = reqString(args, 'courseId', '课程 ID')
      const payload: Record<string, unknown> = {}
      if (Array.isArray(args['assetIds'])) payload['assetIds'] = args['assetIds']
      if (typeof args['planMode'] === 'string') payload['planMode'] = args['planMode']
      return draftPlanFromPage(actor, courseId, payload)
    },
  },
  {
    name: 'start_or_resume_production',
    title: '启动或继续制作',
    scope: 'read_write',
    builtinToolName: 'resume_production',
    description: '启动或继续指定课程的逐节 Agent 制作任务（从停处继续）。',
    inputSchema: {
      type: 'object',
      properties: {
        courseId: { type: 'string', description: '课程 ID（crs_ 开头）' },
      },
      required: ['courseId'],
    },
    execute: async (actor, args) => {
      const courseId = reqString(args, 'courseId', '课程 ID')
      await requireOwnedCourse(actor, courseId)
      await resumeProductionInternal(courseId)
      return { ok: true, courseId, message: '已触发逐节制作任务' }
    },
  },
  {
    name: 'stop_production',
    title: '停止课程制作',
    scope: 'read_write',
    builtinToolName: 'stop_production',
    description: '在安全工具边界停止指定课程正在进行的制作任务。',
    inputSchema: {
      type: 'object',
      properties: {
        courseId: { type: 'string', description: '课程 ID（crs_ 开头）' },
      },
      required: ['courseId'],
    },
    execute: async (actor, args) => {
      const courseId = reqString(args, 'courseId', '课程 ID')
      await requireOwnedCourse(actor, courseId)
      return stopProductionInternal(courseId)
    },
  },
  {
    name: 'retry_section',
    title: '重试挂起节',
    scope: 'read_write',
    builtinToolName: 'retry_section',
    description: '将指定课程中处于挂起态的一节重置并重新入队制作。',
    inputSchema: {
      type: 'object',
      properties: {
        courseId: { type: 'string', description: '课程 ID（crs_ 开头）' },
        sectionId: { type: 'string', description: '节标识（如 n2 / s1）' },
      },
      required: ['courseId', 'sectionId'],
    },
    execute: async (actor, args) => {
      const courseId = reqString(args, 'courseId', '课程 ID')
      const sectionId = reqString(args, 'sectionId', '节标识')
      await requireOwnedCourse(actor, courseId)
      await retryProductionSectionInternal(courseId, sectionId)
      return { ok: true, courseId, sectionId, message: '已重置并重新入队该节制作' }
    },
  },
]

const TOOLS_BY_NAME = new Map<string, OutboundToolDef>(OUTBOUND_TOOLS.map((t) => [t.name, t]))

export const OUTBOUND_MCP_TOOL_SUMMARIES: OutboundMcpToolView[] = OUTBOUND_TOOLS.map((t) => ({
  name: t.name,
  title: t.title,
  scope: t.scope,
  description: t.description,
}))

/** 已由对外 /v1/mcp 暴露对应能力的内置 Agent 工具名集合（供 /ops/tools 标注）。 */
export const EXPOSED_BUILTIN_TOOL_NAMES = new Set<string>(
  OUTBOUND_TOOLS.flatMap((t) => (t.builtinToolName ? [t.builtinToolName] : [])),
)

export function isScopeAllowed(tokenScope: ApiTokenScope, toolScope: ApiTokenScope): boolean {
  return toolScope === 'read' || tokenScope === 'read_write'
}

export function listOutboundToolsForScope(scope: ApiTokenScope): {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}[] {
  return OUTBOUND_TOOLS.filter((t) => isScopeAllowed(scope, t.scope)).map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: t.inputSchema,
  }))
}

export type OutboundCallOutcome =
  | { found: false }
  | { found: true; result: McpCallToolResult }

export async function callOutboundTool(
  actor: SessionUser,
  scope: ApiTokenScope,
  name: string,
  args: Record<string, unknown>,
): Promise<OutboundCallOutcome> {
  const def = TOOLS_BY_NAME.get(name)
  if (!def) return { found: false }
  if (!isScopeAllowed(scope, def.scope)) {
    return {
      found: true,
      result: {
        isError: true,
        content: [
          {
            type: 'text',
            text: `当前 API 令牌为只读权限（read），无权调用写入工具「${name}」，请使用具备读写权限（read_write）的令牌。`,
          },
        ],
      },
    }
  }
  try {
    const data = await def.execute(actor, args)
    return {
      found: true,
      result: {
        content: [{ type: 'text', text: JSON.stringify(data) }],
      },
    }
  } catch (err) {
    if (err instanceof HttpError) {
      return {
        found: true,
        result: {
          isError: true,
          content: [{ type: 'text', text: err.message }],
        },
      }
    }
    console.error('[mcp] outbound tool execution failed', name, err)
    return {
      found: true,
      result: {
        isError: true,
        content: [{ type: 'text', text: '工具执行失败，请稍后重试' }],
      },
    }
  }
}
