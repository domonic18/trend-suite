import type { AgentLiveTurnView } from '@trend-suite/contracts'

/**
 * 定向静默心跳（arch/08 §6，参考形态判据「默认安静」）：live 在途但内容
 * 签名（正文/思考长度 + 工具状态）静默 ≥2.5s 时，「正在处理」行升级为按
 * 当前工序的定向提示——告诉教师产物完成后会出现在哪；否则保持「正在
 * 处理」。提示语只对长工序给（读类工序几秒就完，不值得打扰）。
 */

/** 静默阈值：2.5s 无任何流式内容变化视为「卡在某道工序上」。 */
export const SILENT_HINT_MS = 2500

/**
 * 工序名 → 定向提示。key 域 = contracts 两张工序名表的 value 全集
 * （AGENT_TOOL_LABELS ∪ SECTION_TOOL_LABELS，live 工具行的 label 只可能来自
 * 这两表）——每个 label 都必须在此做过决定：长工序给提示，短工序显式 null
 * （保持「正在处理」）。tool-hints.test.ts 与 contracts 两表双向联动，表改名
 * 或新增工具时测试失败，不靠人肉同步。
 */
export const HINTS: Record<string, string | null> = {
  // ---- 方案期（AGENT_TOOL_LABELS）
  起草方案: '正在起草大纲，完成后可在右侧大纲页签逐篇预览、调整',
  微调方案: '正在按你的意见调整大纲，改完会在右侧同步',
  打回重起草: '正在按你的意见重新起草大纲，完成后右侧同步更新',
  读取方案: null,
  查看素材: null,
  向你确认: null,
  制定执行计划: null,
  // ---- 生产期控制工具（AGENT_TOOL_LABELS）
  查看制作进度: null,
  停止制作: null,
  继续制作: null,
  重试挂起节: null,
  // ---- 生产期节级六产物（SECTION_TOOL_LABELS）
  更新待办清单: null,
  撰写正文: '正在撰写本节正文，完成后自动出现在右栏课件页签',
  绘制图示: '正在准备行情图示，画好后出现在右栏图示页签',
  选定案例股: '正在为本节挑选案例股，行情图会引用它们',
  生成课件: '正在生成交互课件，完成后出现在右栏课件页签',
  生成回放课件: '正在生成 K 线回放课件，完成后出现在右栏课件页签',
  收尾自检: '正在自检本节产物，全部通过后这一节才算完成',
  // ---- 生产期只读证据工具（SECTION_TOOL_LABELS）：读类短工序，不打扰
  检索素材证据: null,
  查看术语表: null,
  查看案例股: null,
  查看已落库图示: null,
  查看已落库课件: null,
  查交易日: null,
}

export function hintOf(label: string): string | null {
  return HINTS[label] ?? null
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
