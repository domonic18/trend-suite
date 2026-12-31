import {
  agentRunLanes,
  agentRunStatuses,
  type AgentRunLane,
  type AgentRunStatus,
} from '@trend-suite/contracts'
import type { StatusTone } from '@/components/kit/status-badge'

/**
 * Agent 运行记录的纯逻辑（文案 / 语义色 / 耗时 / URL 参数解析）：
 * 列表与轨迹详情共用同一份口径。
 */

export const RUN_LANE_LABELS: Record<AgentRunLane, string> = {
  plan_chat: '方案对话',
  prod_chat: '制作对话',
  section: '逐节生产',
}

export const RUN_STATUS_LABELS: Record<AgentRunStatus, string> = {
  running: '进行中',
  done: '已完成',
  failed: '失败',
  waiting: '等待处理',
  stopped: '已停止',
}

export function runStatusTone(status: AgentRunStatus): StatusTone {
  switch (status) {
    case 'done':
      return 'success'
    case 'failed':
      return 'danger'
    case 'running':
      return 'info'
    case 'waiting':
      return 'warn'
    case 'stopped':
      return 'neutral'
  }
}

export function runLaneTone(lane: AgentRunLane): StatusTone {
  switch (lane) {
    case 'section':
      return 'info'
    case 'plan_chat':
      return 'success'
    case 'prod_chat':
      return 'neutral'
  }
}

/** 运行是否仍在进行（轮询条件）：进行中或等待处理。 */
export function isRunLive(status: AgentRunStatus): boolean {
  return status === 'running' || status === 'waiting'
}

/** 耗时人读：未结束给「进行中」；毫秒 / 秒 / 分秒三档。 */
export function formatRunDuration(ms: number | null): string {
  if (ms === null) return '进行中'
  if (ms < 1000) return `${ms} ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`
  const min = Math.floor(ms / 60_000)
  const sec = Math.round((ms % 60_000) / 1000)
  return `${min}m ${sec}s`
}

function parseEnum<T extends string>(raw: string | null, allowed: readonly T[]): T | undefined {
  return raw && (allowed as readonly string[]).includes(raw) ? (raw as T) : undefined
}

export function parseLane(raw: string | null): AgentRunLane | undefined {
  return parseEnum(raw, agentRunLanes)
}

export function parseStatus(raw: string | null): AgentRunStatus | undefined {
  return parseEnum(raw, agentRunStatuses)
}
