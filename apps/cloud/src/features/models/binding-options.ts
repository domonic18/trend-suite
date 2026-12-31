import type { ModelEntryView, ModelPurpose } from '@trend-suite/contracts'

/**
 * 槽位可选模型：用途匹配且启用；备用列表再排除当前主模型。
 * 返回空列表时下拉必须给出可读的空态，不能让浮层没有可定位的条目。
 */
export function usableModels(
  models: readonly ModelEntryView[],
  purpose: ModelPurpose,
  excludeModelId?: string,
): ModelEntryView[] {
  return models.filter(
    (model) =>
      model.purposes.includes(purpose) &&
      model.status === 'active' &&
      model.id !== excludeModelId,
  )
}
