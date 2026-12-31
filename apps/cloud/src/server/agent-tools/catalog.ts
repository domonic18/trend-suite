import 'server-only'
import { convertToOpenAITool } from '@langchain/core/utils/function_calling'
import { z } from 'zod/v4'
import {
  AGENT_TOOLS,
  type AgentToolMeta,
  type ToolCatalogItemView,
  type ToolCatalogLane,
  type ToolCatalogResponse,
} from '@trend-suite/contracts'
import type { AgentThreadRow } from '@/server/agent-runtime/repo'
import { planTools } from '@/server/agent-chat/tools-plan'
import { productionTools } from '@/server/agent-chat/tools-production'
import type { TurnScope } from '@/server/agent-chat/tools-shared'
import { evidenceTools } from '@/server/production/evidence'
import { buildDeckTools } from '@/server/production/deck/tools'
import { DeckRunState } from '@/server/production/deck/state'
import type { SectionRow } from '@/server/production/repo'
import { buildSectionTools, SectionRunContext } from '@/server/production/tools'
import { LOAD_TOOLS_NAME } from '@/server/production/tool-directory'
import { EXPOSED_BUILTIN_TOOL_NAMES } from '@/server/mcp/server-tools'

const LANE_GROUPS: Record<Exclude<ToolCatalogLane, 'mcp'>, string> = {
  chat_plan: '对话·方案',
  chat_production: '对话·制作',
  shared: '双车道共用',
  section_write: '逐节生产·产物写入',
  section_read: '逐节生产·证据查阅',
  deck: '页版生产·作者工具',
}

const LANE_ORDER: ToolCatalogLane[] = [
  'chat_plan',
  'chat_production',
  'shared',
  'section_write',
  'section_read',
  'deck',
  'mcp',
]

const DUMMY_THREAD: AgentThreadRow = {
  id: 'thr_catalog',
  course_id: 'crs_catalog',
  phase: 'plan',
  status: 'open',
  created_by: 'usr_catalog',
  created_at: new Date(0),
  updated_at: new Date(0),
}

const DUMMY_SCOPE: TurnScope = { runId: null }

const DUMMY_SECTION: SectionRow = {
  id: 'sec_catalog',
  course_id: 'crs_catalog',
  section_id: 's1',
  title: 'catalog',
  sort_order: 0,
  status: 'pending',
  run_status: 'pending',
  run_attempts: 0,
  run_last_error: null,
  run_heartbeat_at: null,
  placeholder: {},
  body_status: 'none',
  body_format: 'dsl',
  design: null,
  quality: null,
  created_at: new Date(0),
  updated_at: new Date(0),
}

type ToolSnapshot = {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

function extractInputSchema(tool: { name: string; description?: string; schema?: unknown }): Record<string, unknown> {
  if (tool.schema && typeof tool.schema === 'object' && '_zod' in tool.schema) {
    try {
      const schema = z.toJSONSchema(tool.schema as z.ZodType, { unrepresentable: 'any' })
      if (schema && typeof schema === 'object' && !Array.isArray(schema)) {
        return JSON.parse(JSON.stringify(schema)) as Record<string, unknown>
      }
    } catch {
      // 回落到 LangChain 归一器
    }
  }
  const converted = convertToOpenAITool(tool as never)
  const rawParams = converted.function.parameters
  return rawParams && typeof rawParams === 'object' && !Array.isArray(rawParams)
    ? (JSON.parse(JSON.stringify(rawParams)) as Record<string, unknown>)
    : { type: 'object', properties: {} }
}

function snapshotOf(tool: { name: string; description?: string; schema?: unknown }): ToolSnapshot {
  return {
    name: tool.name,
    description: tool.description ?? '',
    inputSchema: extractInputSchema(tool),
  }
}

let cachedBuiltins: ToolCatalogItemView[] | null = null

function buildBuiltinItems(): ToolCatalogItemView[] {
  const planSnapshots = planTools(DUMMY_THREAD, DUMMY_SCOPE).map((tool) => snapshotOf(tool))
  const prodSnapshots = productionTools({ ...DUMMY_THREAD, phase: 'production' }, DUMMY_SCOPE).map((tool) =>
    snapshotOf(tool),
  )
  const sectionCtx = new SectionRunContext({ section: DUMMY_SECTION, jobId: 'job_catalog' })
  const sectionSnapshots = buildSectionTools(sectionCtx).map((tool) => snapshotOf(tool))
  // 页版车道（arch/05 §6.2）：同一套目录，作者工具单列一组；与文章版同名的
  // （write_case_stocks / 证据工具）沿用已登记条目，不重复登记、不改它的车道归属。
  const deckSnapshots = buildDeckTools(sectionCtx, DUMMY_SECTION, new DeckRunState()).map((tool) => snapshotOf(tool))
  const evidenceNames = new Set<string>([
    ...evidenceTools(DUMMY_SECTION.course_id, DUMMY_SECTION.section_id, sectionCtx).map((t) => t.name),
    LOAD_TOOLS_NAME,
  ])

  const planNames = new Set(planSnapshots.map((t) => t.name))
  const prodNames = new Set(prodSnapshots.map((t) => t.name))
  const sectionNames = new Set(sectionSnapshots.map((t) => t.name))

  const registry = AGENT_TOOLS as Record<string, AgentToolMeta>
  const byName = new Map<string, ToolCatalogItemView>()

  const register = (snap: ToolSnapshot, origin: 'plan' | 'prod' | 'section' | 'deck') => {
    const appearsCount =
      (planNames.has(snap.name) ? 1 : 0) + (prodNames.has(snap.name) ? 1 : 0) + (sectionNames.has(snap.name) ? 1 : 0)

    const lane: Exclude<ToolCatalogLane, 'mcp'> =
      origin === 'deck'
        ? 'deck'
        : appearsCount > 1
          ? 'shared'
          : origin === 'plan'
            ? 'chat_plan'
            : origin === 'prod'
              ? 'chat_production'
              : evidenceNames.has(snap.name)
                ? 'section_read'
                : 'section_write'

    const existing = byName.get(snap.name)
    if (existing) {
      if (snap.description && snap.description !== existing.description && !existing.description.includes(snap.description)) {
        const tag = origin === 'deck' ? '页版生产说明' : origin === 'section' ? '逐节生产说明' : origin === 'prod' ? '制作对话说明' : '方案对话说明'
        existing.description = `${existing.description}\n\n[${tag}]\n${snap.description}`
      }
      return
    }

    const meta = registry[snap.name]
    byName.set(snap.name, {
      name: snap.name,
      label: meta?.label ?? snap.name,
      sectionLabel: meta?.sectionLabel ?? null,
      source: 'builtin',
      lane,
      group: LANE_GROUPS[lane],
      op: meta?.op ?? 'action',
      description: snap.description,
      promptHint: meta?.promptHint ?? null,
      uiHint: meta?.uiHint ?? null,
      inputSchema: snap.inputSchema,
      mcpServerId: null,
      mcpServerName: null,
      mcpLanes: [],
      exposedByMcpServer: EXPOSED_BUILTIN_TOOL_NAMES.has(snap.name),
    })
  }

  for (const snap of planSnapshots) register(snap, 'plan')
  for (const snap of prodSnapshots) register(snap, 'prod')
  for (const snap of sectionSnapshots) register(snap, 'section')
  for (const snap of deckSnapshots) register(snap, 'deck')

  const laneRank = (lane: ToolCatalogLane) => LANE_ORDER.indexOf(lane)
  return [...byName.values()].sort((a, b) => laneRank(a.lane) - laneRank(b.lane))
}

export function listBuiltinToolCatalog(): ToolCatalogItemView[] {
  if (!cachedBuiltins) cachedBuiltins = buildBuiltinItems()
  return cachedBuiltins
}

export function listToolCatalog(extraItems: ToolCatalogItemView[] = []): ToolCatalogResponse {
  const items = [...listBuiltinToolCatalog(), ...extraItems]
  const groups: string[] = []
  for (const item of items) {
    if (!groups.includes(item.group)) groups.push(item.group)
  }
  return { items, groups }
}
