import { AGENT_TOOL_UI_HINTS, type AgentLiveTurnView } from '@trend-suite/contracts'

/**
 * 定向静默心跳（arch/08 §6，参考形态判据「默认安静」）：live 在途但内容
 * 签名（正文/思考长度 + 工具状态）静默 ≥2.5s 时，「正在处理」行升级为按
 * 当前工序的定向提示——告诉教师产物完成后会出现在哪；否则保持「正在
 * 处理」。提示语只对长工序给（读类工序几秒就完，不值得打扰）。
 */

/** 静默阈值：2.5s 无任何流式内容变化视为「卡在某道工序上」。 */
export const SILENT_HINT_MS = 2500

/**
 * 工具名 → 定向提示：查契约 registry 的 uiHint（agent-tools.ts 单一真相源）。
 * 按工具名查、不按工序名文案查——改标签文案不会悄悄弄丢定向提示。
 * 未登记或显式 null（读类短工序）返回 null，保持「正在处理」。
 */
export function hintOf(name: string): string | null {
  return AGENT_TOOL_UI_HINTS[name] ?? null
}

/**
 * live 覆盖层的静默签名：流式正文/思考的长度与工具行状态任一变化即视为
 * 「有动静」。只取长度不取内容——签名用于比对，内容本身无意义。
 */
export function liveSignature(live: AgentLiveTurnView | null): string {
  if (!live) return ''
  const tools = live.tools.map((tool) => `${tool.callId}:${tool.status}`).join(',')
  return `${live.text.length}|${live.thinking.length}|${tools}`
}
