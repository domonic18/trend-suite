/**
 * 行情源表单的纯逻辑（校验 / 状态文案）：组件只负责渲染。
 */

export type SourceForm = {
  id: string | null
  name: string
  baseUrl: string
  note: string
  enabled: boolean
  isDefault: boolean
}

export const EMPTY_SOURCE_FORM: SourceForm = {
  id: null,
  name: '',
  baseUrl: '',
  note: '',
  enabled: true,
  isDefault: false,
}

export function validateSourceForm(form: SourceForm): string | null {
  if (form.name.trim() === '') return '请填写名称'
  if (form.name.trim().length > 64) return '名称最长 64 个字符'
  const baseUrl = form.baseUrl.trim()
  if (baseUrl === '') return '请填写 Base URL'
  let url: URL
  try {
    url = new URL(baseUrl)
  } catch {
    return 'Base URL 不合法（示例：https://web.ifzq.gtimg.cn）'
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return 'Base URL 须以 http:// 或 https:// 开头'
  }
  return null
}
