import type { ModelEntryView, ModelPurpose } from '@trend-suite/contracts'
import type { StatusTone } from '@/components/ops/status-badge'
import type { EntryForm } from './providers'

/**
 * 模型条目表单的纯逻辑（校验 / 筛选 / 状态文案）：组件只负责渲染，
 * 规则集中在这里便于测试与复用。
 */

export function validateModelForm(form: EntryForm): string | null {
  if (form.name.trim() === '') return '请填写名称'
  if (form.name.trim().length > 64) return '名称最长 64 个字符'
  if (form.purposes.length === 0) return '请至少选择一个用途'
  if (form.provider.trim() === '') return '请选择或填写供应商'
  if (form.model.trim() === '') return '请填写模型名'
  if (form.model.trim().length > 128) return '模型名最长 128 个字符'
  const baseUrl = form.baseUrl.trim()
  if (baseUrl !== '') {
    if (baseUrl.length > 255) return 'Base URL 最长 255 个字符'
    let url: URL
    try {
      url = new URL(baseUrl)
    } catch {
      return 'Base URL 不合法（示例：https://api.example.com）'
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return 'Base URL 须以 http:// 或 https:// 开头'
    }
  }
  return null
}

export type PurposeFilter = 'all' | ModelPurpose

export function filterModelsByPurpose(
  models: readonly ModelEntryView[],
  purpose: PurposeFilter,
): ModelEntryView[] {
  if (purpose === 'all') return [...models]
  return models.filter((model) => model.purposes.includes(purpose))
}

/** 冷却剩余分钟（向上取整，最少 1）；未在冷却或时间已过返回 null。 */
export function cooldownMinutesLeft(cooldownUntil: string | null, now: number): number | null {
  if (!cooldownUntil) return null
  const until = new Date(cooldownUntil).getTime()
  if (Number.isNaN(until) || until <= now) return null
  return Math.max(1, Math.ceil((until - now) / 60_000))
}

export function modelStatusMeta(
  entry: Pick<ModelEntryView, 'status' | 'cooldownUntil'>,
  now: number,
): { label: string; tone: StatusTone } {
  if (entry.status === 'active') return { label: '启用', tone: 'success' }
  if (entry.status === 'disabled') return { label: '已停用', tone: 'neutral' }
  const minutes = cooldownMinutesLeft(entry.cooldownUntil, now)
  return { label: minutes === null ? '冷却中' : `冷却中 · 约 ${minutes} 分钟`, tone: 'warn' }
}
