import { AGENT_TOOL, type AgentToolEventView, type AgentToolName } from '@trend-suite/contracts'

/**
 * 工具行的人类可读摘要（arch/08 §6，对齐 SasanImmersive tool-activity）：
 * 工具名翻译成中文动作、连续读操作聚合、一行摘要 + 可展开明细——
 * 对话流不再出现裸工具名。
 *
 * 标签表按 AgentToolName 穷举：契约新增工具而这里漏改，编译期就报错，
 * 不至于让界面上冒出一行裸工具名。
 */

/** 读类工具：连续出现时聚合为一行「查阅课程与制作资料 · N 次」。 */
const READ_TOOLS: ReadonlySet<AgentToolName> = new Set([
  AGENT_TOOL.getPlan,
  AGENT_TOOL.getMaterials,
  AGENT_TOOL.getProductionStatus,
])

const ACTIONS: Record<AgentToolName, string> = {
  [AGENT_TOOL.getPlan]: '读取当前方案',
  [AGENT_TOOL.getMaterials]: '查看素材清单',
  [AGENT_TOOL.getProductionStatus]: '读取制作进度',
  [AGENT_TOOL.draftPlan]: '提交方案起草',
  [AGENT_TOOL.revisePlan]: '打回重新起草',
  [AGENT_TOOL.applyTweak]: '结构化微调方案',
  [AGENT_TOOL.askQuestion]: '收集教师意见',
  [AGENT_TOOL.todoWrite]: '更新任务清单',
  [AGENT_TOOL.stopProduction]: '停止制作',
  [AGENT_TOOL.resumeProduction]: '继续制作',
  [AGENT_TOOL.retrySection]: '重试挂起的节',
  [AGENT_TOOL.resyncQuotes]: '同步案例股行情',
}

export function toolLabel(tool: string): string {
  return ACTIONS[tool as AgentToolName] ?? '执行工具操作'
}

export function isReadTool(tool: string): boolean {
  return READ_TOOLS.has(tool as AgentToolName)
}

/** 分组：连续的读类工具合并为一组，其余按同名连续合并。 */
export type ToolGroup = { kind: 'reads' | 'same'; tool: string; calls: AgentToolEventView[] }

export function groupTools(tools: AgentToolEventView[]): ToolGroup[] {
  const groups: ToolGroup[] = []
  for (const call of tools) {
    const last = groups[groups.length - 1]
    if (isReadTool(call.name) && last?.kind === 'reads') {
      last.calls.push(call)
      continue
    }
    if (last && last.kind === 'same' && last.tool === call.name) {
      last.calls.push(call)
      continue
    }
    groups.push({
      kind: isReadTool(call.name) ? 'reads' : 'same',
      tool: call.name,
      calls: [call],
    })
  }
  return groups
}

/**
 * 一组调用的一行摘要：label（已/正在 + 中文动作）+ detail（次数/失败数/耗时）。
 *
 * 「进行中」是流式态：工具已发起、结果未回——此时不能说「已读取…/完成」，
 * 那会让教师以为事情已经办完了。
 */
export function describeGroup(group: ToolGroup): { label: string; detail: string } {
  const { calls } = group
  const failed = calls.filter((call) => call.status === 'err').length
  const running = calls.filter((call) => call.status === 'running').length
  const totalMs = calls.reduce((sum, call) => sum + (call.latencyMs ?? 0), 0)
  const latency = totalMs > 0 ? `${(totalMs / 1000).toFixed(1)}s` : ''
  const parts: string[] = []
  let label: string
  if (group.kind === 'reads') {
    label = running > 0 ? '正在查阅课程与制作资料' : '查阅课程与制作资料'
    if (calls.length > 1) parts.push(`${calls.length} 次`)
  } else {
    label = running > 0 ? `正在${toolLabel(group.tool)}` : `已${toolLabel(group.tool)}`
    if (calls.length > 1) parts.push(`${calls.length} 次`)
    const args = calls[0]?.argsSummary
    if (calls.length === 1 && args) parts.push(args)
  }
  if (running > 0) parts.push('进行中')
  if (failed > 0) {
    label = label.replace(/^已/, '')
    parts.push(`${failed} 次未通过`)
  }
  if (latency) parts.push(latency)
  return { label, detail: parts.join(' · ') }
}
