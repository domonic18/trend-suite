import 'server-only'
import { AGENT_TOOL_LABELS, AGENT_TOOL_OPS, SECTION_TOOL_LABELS, agentLimits, type AgentToolOp } from '@trend-suite/contracts'
import { clip } from './runtime'

/**
 * 工具的教师口径映射（两车道单源）：工序名查契约 registry 的派生表——对话
 * 车道与节级车道各查各的 label 表（todo_write 等共用工具两车道工序名不同），
 * 操作类别两车道同表。未登记（不应发生）退工具名 / action。
 */

const MCP_TOOL_NAME_RE = /^mcp_[A-Za-z0-9]{1,8}_(.+)$/

function fallbackLabelOf(name: string): string {
  const mcpMatch = MCP_TOOL_NAME_RE.exec(name)
  if (mcpMatch?.[1]) {
    return clip(`外部工具·${mcpMatch[1]}`, agentLimits.toolLabel)
  }
  return clip(name, agentLimits.toolLabel)
}

/** 对话车道活动行的教师口径工序名。 */
export function chatLabelOf(name: string): string {
  return AGENT_TOOL_LABELS[name] ?? fallbackLabelOf(name)
}

/** 节级车道活动行的教师口径工序名（共用工具换节级名，如 todo_write → 更新待办清单）。 */
export function sectionLabelOf(name: string): string {
  return SECTION_TOOL_LABELS[name] ?? fallbackLabelOf(name)
}

/** 活动行的操作类别：读 / 写 / 检索 / 动作——前端按类别挑图标。 */
export function opOf(name: string): AgentToolOp {
  return AGENT_TOOL_OPS[name] ?? 'action'
}
