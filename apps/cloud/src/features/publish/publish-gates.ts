import type {
  CourseApprovalState,
  CourseReadiness,
  CourseStatus,
  PublishQueueItem,
  ReadinessGate,
} from '@trend-suite/contracts'
import type { StatusTone } from '@/components/kit/status-badge'

/**
 * 发布交接的纯逻辑（文案 / 语义色 / 门禁汇总 / 前置判定）：
 * 组件只负责渲染，规则集中在这里便于测试。
 */

export const APPROVAL_LABELS: Record<CourseApprovalState, { text: string; tone: StatusTone }> = {
  unsigned: { text: '未签批', tone: 'neutral' },
  signed: { text: '已签批', tone: 'success' },
  stale: { text: '待重签', tone: 'warn' },
}

export const STATUS_LABELS: Record<CourseStatus, { text: string; tone: StatusTone }> = {
  draft: { text: '草稿', tone: 'neutral' },
  published: { text: '已发布', tone: 'success' },
}

export const GATE_LABELS: Record<ReadinessGate, string> = {
  figure_unresolved: '图示解析',
  widget_unproven: '课件断言证明',
  clip_invalid: '片段窗',
  annotation_unresolved: '标注接地',
  replay_unproven: '回放定位',
  other: '其他校验',
}

export const GATE_ORDER: readonly ReadinessGate[] = [
  'figure_unresolved',
  'widget_unproven',
  'clip_invalid',
  'annotation_unresolved',
  'replay_unproven',
  'other',
]

/** 就绪度标签：可发布 / N 项待办 / 制作中（还没有已生产的节）。 */
export function readinessTag(input: Pick<PublishQueueItem, 'ready' | 'todoCount'>): { text: string; tone: StatusTone } {
  if (input.ready) return { text: '✓ 可发布', tone: 'success' }
  if (input.todoCount > 0) return { text: `${input.todoCount} 项待办`, tone: 'warn' }
  return { text: '制作中', tone: 'neutral' }
}

/** 某道门禁在各节上的通过情况：节上没有该门禁的记录视为通过。 */
export function gateStatus(
  readiness: Pick<CourseReadiness, 'sections'>,
  gate: ReadinessGate,
): { ok: boolean; passed: number; total: number } {
  let passed = 0
  for (const section of readiness.sections) {
    const state = section.gates.find((item) => item.gate === gate)
    if (state?.ok ?? true) passed += 1
  }
  const total = readiness.sections.length
  return { ok: passed === total, passed, total }
}

/** 指纹缩写：前两段各 4 位。 */
export function shortFingerprint(fingerprint: string): string {
  return `${fingerprint.slice(0, 4)} ${fingerprint.slice(4, 8)} …`
}

/** 发布前置未满足的原因（null = 可以发布）。 */
export function publishBlockOf(
  status: CourseStatus,
  readiness: Pick<CourseReadiness, 'ready' | 'todoCount' | 'approval'>,
): string | null {
  if (status !== 'draft') return '课程已发布（需要修改时先下线退回草稿）'
  if (!readiness.ready) {
    return readiness.todoCount > 0
      ? `就绪度未过：还有 ${readiness.todoCount} 项待办`
      : '还没有已生产的节，无法发布'
  }
  if (readiness.approval === 'unsigned') return '尚未签批：先完成签批终审'
  if (readiness.approval === 'stale') return '签批已过期：课程结构已变化，需要重新签批'
  return null
}

/** 签批前置未满足的原因（null = 可以签批）。 */
export function signoffBlockOf(readiness: Pick<CourseReadiness, 'ready' | 'todoCount'>): string | null {
  if (readiness.ready) return null
  return readiness.todoCount > 0
    ? `就绪度未过：还有 ${readiness.todoCount} 项待办`
    : '还没有已生产的节，无法签批'
}
