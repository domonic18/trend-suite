import { studentCitation, studentNearestTopic, studentQaUsage } from '@trend-suite/contracts'
import type {
  StudentCitation,
  StudentNearestTopic,
  StudentQaUsage,
} from '@trend-suite/contracts'
import {
  COACH_CITATIONS_FENCE,
  COACH_NEAREST_FENCE,
  COACH_USAGE_FENCE,
} from '../shared/model.js'

export type CoachFence =
  | { kind: 'citations'; citations: StudentCitation[] }
  | { kind: 'nearest'; topics: StudentNearestTopic[] }
  | { kind: 'usage'; usage: StudentQaUsage }

/** 解析回答末尾的围栏块；未知语言、坏 JSON 或形状不符一律 null（由渲染层回退）。 */
export function parseCoachFence(lang: string, code: string): CoachFence | null {
  let raw: unknown
  try {
    raw = JSON.parse(code) as unknown
  } catch {
    return null
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const payload = raw as Record<string, unknown>
  if (lang === COACH_CITATIONS_FENCE) {
    const parsed = studentCitation.array().safeParse(payload.citations)
    return parsed.success && parsed.data.length > 0
      ? { kind: 'citations', citations: parsed.data }
      : null
  }
  if (lang === COACH_NEAREST_FENCE) {
    const parsed = studentNearestTopic.array().safeParse(payload.topics)
    return parsed.success && parsed.data.length > 0
      ? { kind: 'nearest', topics: parsed.data }
      : null
  }
  if (lang === COACH_USAGE_FENCE) {
    const parsed = studentQaUsage.safeParse(raw)
    return parsed.success ? { kind: 'usage', usage: parsed.data } : null
  }
  return null
}
