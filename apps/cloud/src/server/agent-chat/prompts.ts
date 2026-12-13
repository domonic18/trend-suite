import 'server-only'
import { AGENT_TOOL_WHITELIST, AGENT_TOOLS, type AgentPhase } from '@trend-suite/contracts'
import { promptText } from '../prompts/catalog'

/**
 * 系统提示词与任务键（arch/08 §5 红线 2）：服务端按 phase 拼装，课程内容
 * 一律不进提示词。提示词文本在 server/prompts/agent-chat.yaml（单一来源），
 * 这里只做工具清单插值。
 */

const TASK_KEY: Record<AgentPhase, string> = {
  plan: 'agent_chat.plan',
  production: 'agent_chat.production',
}

/**
 * 工具清单（写进系统提示词）：名字取自契约白名单（顺序手写保序——影响
 * 提示词文本），括号里是契约 registry 登记的一句话说明（agent-tools.ts
 * 的 promptHint）。加了工具忘了登记，模型就不知道它存在。
 */
function toolList(phase: AgentPhase): string {
  return AGENT_TOOL_WHITELIST[phase].map((tool) => `${tool}（${AGENT_TOOLS[tool].promptHint}）`).join(' / ')
}

export { TASK_KEY }

const SYSTEM_PROMPT: Record<AgentPhase, string> = {
  plan: promptText('agent-chat.system.plan', { toolList: toolList('plan') }),
  production: promptText('agent-chat.system.production', { toolList: toolList('production') }),
}

export function systemPromptFor(phase: AgentPhase, mcpToolList?: string): string {
  const base = SYSTEM_PROMPT[phase]
  const extra = mcpToolList?.trim()
  if (!extra) return base
  return `${base}\n\n${promptText('agent-chat.system.mcpGuidance', { mcpToolList: extra })}`
}

export { SYSTEM_PROMPT }
