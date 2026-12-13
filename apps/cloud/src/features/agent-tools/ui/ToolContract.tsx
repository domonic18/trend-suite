'use client'

import { Badge } from '@/components/ui/badge'

type JsonRecord = Record<string, unknown>

function asRecord(value: unknown): JsonRecord | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as JsonRecord
  return null
}

function parseObjectValue(value: unknown): JsonRecord | null {
  if (typeof value !== 'string') return asRecord(value)
  try {
    return asRecord(JSON.parse(value))
  } catch {
    return null
  }
}

function formatSchemaType(spec: JsonRecord): string {
  if (Array.isArray(spec.enum) && spec.enum.length > 0) {
    const preview = spec.enum.slice(0, 5).map((v) => String(v)).join(' | ')
    return spec.enum.length > 5 ? `enum(${preview} …)` : `enum(${preview})`
  }
  if (spec.type === 'array') {
    const items = asRecord(spec.items)
    if (items) return `array<${formatSchemaType(items)}>`
    return 'array'
  }
  if (Array.isArray(spec.type)) return spec.type.map(String).join(' | ')
  if (typeof spec.type === 'string') return spec.type
  if (Array.isArray(spec.anyOf) || Array.isArray(spec.oneOf)) return 'union'
  return 'any'
}

/**
 * 可复用工具参数契约渲染器：
 * - 目录模式（actual === undefined）：按 JSON Schema 列出声明字段、类型、必填标与说明，附完整 Schema 折叠块。
 * - 运行态模式（actual !== undefined，供 M3 RunTraceViewer 复用）：将实参与 Schema 字段说明并排展示。
 */
export function ToolContract({
  schema,
  actual,
  emptyLabel = '该工具无需传入参数。',
}: {
  schema?: JsonRecord | null
  actual?: unknown
  emptyLabel?: string
}) {
  const properties = asRecord(schema?.properties) ?? {}
  const required = new Set(Array.isArray(schema?.required) ? schema.required.map(String) : [])
  const actualObj = actual !== undefined ? parseObjectValue(actual) : null
  const fieldNames = Object.keys(actual !== undefined ? (actualObj ?? {}) : properties)

  const hasComposite = Boolean(schema && (schema.$ref || schema.oneOf || schema.anyOf || schema.allOf))

  return (
    <div className="tool-contract">
      {fieldNames.length > 0 ? (
        <dl className="tool-params">
          {fieldNames.map((name) => {
            const spec = asRecord(properties[name]) ?? {}
            const typeText = formatSchemaType(spec)
            const desc = typeof spec.description === 'string' ? spec.description : null
            const value = actualObj?.[name]
            return (
              <div key={name} className="tool-param-row">
                <dt className="tool-param-term">
                  <code className="tool-param-name">{name}</code>
                  <span className="tool-param-type">{typeText}</span>
                  {required.has(name) ? (
                    <Badge variant="destructive" className="h-4 px-1.5 text-[10px]">
                      必填
                    </Badge>
                  ) : null}
                </dt>
                {desc ? <dd className="tool-param-desc">{desc}</dd> : null}
                {actualObj ? (
                  <dd className="tool-param-actual">
                    {value !== null && typeof value === 'object' ? (
                      <details className="tool-actual-nested">
                        <summary>展开实际值</summary>
                        <pre className="catalog-code">{JSON.stringify(value, null, 2)}</pre>
                      </details>
                    ) : (
                      <code>{JSON.stringify(value)}</code>
                    )}
                  </dd>
                ) : null}
              </div>
            )
          })}
        </dl>
      ) : (
        <p className="tool-param-empty">
          {actual !== undefined
            ? '未携带具名参数。'
            : hasComposite
              ? '参数为组合结构，请展开下方完整 JSON Schema 查看。'
              : emptyLabel}
        </p>
      )}

      {actual !== undefined ? (
        <details className="catalog-source" open={!actualObj || fieldNames.length === 0}>
          <summary>原始参数 JSON</summary>
          <pre className="catalog-code">
            {typeof actual === 'string' ? actual : JSON.stringify(actual, null, 2)}
          </pre>
        </details>
      ) : schema ? (
        <details className="catalog-source">
          <summary>查看完整 JSON Schema</summary>
          <pre className="catalog-code">{JSON.stringify(schema, null, 2)}</pre>
        </details>
      ) : null}
    </div>
  )
}
