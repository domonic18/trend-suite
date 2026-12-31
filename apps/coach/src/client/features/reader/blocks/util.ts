/** JSON 结构块的宽松取值：不合规范的数据一律按缺失处理，不抛到渲染层。 */

export function objectOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

export function str(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

export function arrayOf(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

