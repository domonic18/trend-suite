import type { AgentTraceStepView } from '@trend-suite/contracts'
import type { StatusTone } from '@/components/kit/status-badge'

/**
 * 运行轨迹的纯逻辑（分组筛选 / 搜索 / 计数 / 时钟 / 语义色）：
 * 时间轴与检查器共用同一份口径。
 */

export type StepFilter = 'all' | 'thinking' | 'model' | 'tool' | 'question' | 'error'

export const STEP_FILTERS: readonly { key: StepFilter; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'thinking', label: '思考' },
  { key: 'model', label: '模型与正文' },
  { key: 'tool', label: '工具调用' },
  { key: 'question', label: '提问与待办' },
  { key: 'error', label: '异常' },
]

export const STEP_STATUS_LABELS: Record<AgentTraceStepView['status'], string> = {
  ok: '正常',
  err: '异常',
  running: '运行中',
  info: '信息',
}

export function stepStatusTone(status: AgentTraceStepView['status']): StatusTone {
  switch (status) {
    case 'ok':
      return 'success'
    case 'err':
      return 'danger'
    case 'running':
      return 'info'
    case 'info':
      return 'neutral'
  }
}

/** 步骤时刻 → HH:mm:ss.SSS（Asia/Shanghai）；非法输入原样返回。 */
export function formatStepClock(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const hms = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(date)
  const ms = String(date.getMilliseconds()).padStart(3, '0')
  return `${hms}.${ms}`
}

export function matchesFilter(step: AgentTraceStepView, filter: StepFilter): boolean {
  if (filter === 'all') return true
  if (filter === 'error') return step.status === 'err'
  if (filter === 'model') return step.group === 'model' || step.group === 'message'
  return step.group === filter
}

/** 关键词在标签 / 工具名 / 调用 id / 摘要 / 正文 / 回执 / 参数里做包含匹配（大小写不敏感）。 */
export function matchesSearch(step: AgentTraceStepView, keyword: string): boolean {
  const needle = keyword.toLowerCase()
  if (!needle) return true
  const hay = [
    step.label,
    step.toolName ?? '',
    step.callId ?? '',
    step.aiRunId ?? '',
    step.snippet,
    step.text ?? '',
    step.result ?? '',
    step.args !== undefined ? JSON.stringify(step.args) : '',
  ]
    .join('\n')
    .toLowerCase()
  return hay.includes(needle)
}

export function filterSteps(
  steps: readonly AgentTraceStepView[],
  filter: StepFilter,
  keyword: string,
): AgentTraceStepView[] {
  return steps.filter((step) => matchesFilter(step, filter) && matchesSearch(step, keyword))
}

/** 各分组 tab 的步骤数（「模型与正文」= 模型调用 + 正文消息；「异常」按状态计）。 */
export function countSteps(steps: readonly AgentTraceStepView[]): Record<StepFilter, number> {
  const out: Record<StepFilter, number> = {
    all: steps.length,
    thinking: 0,
    model: 0,
    tool: 0,
    question: 0,
    error: 0,
  }
  for (const step of steps) {
    if (step.group === 'thinking') out.thinking += 1
    if (step.group === 'model' || step.group === 'message') out.model += 1
    if (step.group === 'tool') out.tool += 1
    if (step.group === 'question') out.question += 1
    if (step.status === 'err') out.error += 1
  }
  return out
}

/** 步骤关联模型调用的 Token 合计（没有关联调用或两侧都为空时给 null）。 */
export function stepTokens(step: AgentTraceStepView): number | null {
  const meta = step.modelMeta
  if (!meta || (meta.tokensIn === null && meta.tokensOut === null)) return null
  return (meta.tokensIn ?? 0) + (meta.tokensOut ?? 0)
}
