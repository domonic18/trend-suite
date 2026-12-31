'use client'

import { Badge } from '@/components/ui/badge'
import { CodeBlock, Disclosure, InlineCode } from '@/components/kit/code-block'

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
 * - 运行态模式（actual !== undefined，供运行轨迹检查器复用）：将实参与 Schema 字段说明并排展示。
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
    <div className="grid gap-3">
      {fieldNames.length > 0 ? (
        <dl className="m-0 grid gap-2">
          {fieldNames.map((name) => {
            const spec = asRecord(properties[name]) ?? {}
            const typeText = formatSchemaType(spec)
            const desc = typeof spec.description === 'string' ? spec.description : null
            const value = actualObj?.[name]
            return (
              <div key={name} className="grid gap-1 rounded-lg border border-line bg-soft px-3 py-2.5">
                <dt className="flex flex-wrap items-center gap-2">
                  <code className="font-mono text-[12.5px] font-semibold text-ink">{name}</code>
                  <span className="rounded-[5px] border border-line bg-bg px-1.5 font-mono text-[11px] text-mut">
                    {typeText}
                  </span>
                  {required.has(name) ? (
                    <Badge variant="destructive" className="h-4 px-1.5 text-[10px]">
                      必填
                    </Badge>
                  ) : null}
                </dt>
                {desc ? <dd className="m-0 text-[12.5px] leading-relaxed text-mut">{desc}</dd> : null}
                {actualObj ? (
                  <dd className="m-0 mt-1 text-xs">
                    {value !== null && typeof value === 'object' ? (
                      <Disclosure
                        trigger={<span className="text-xs font-normal text-pri">展开实际值</span>}
                      >
                        <CodeBlock>{JSON.stringify(value, null, 2)}</CodeBlock>
                      </Disclosure>
                    ) : (
                      <InlineCode className="break-all">{JSON.stringify(value)}</InlineCode>
                    )}
                  </dd>
                ) : null}
              </div>
            )
          })}
        </dl>
      ) : (
        <p className="m-0 text-[12.5px] text-mut">
          {actual !== undefined
            ? '未携带具名参数。'
            : hasComposite
              ? '参数为组合结构，请展开下方完整 JSON Schema 查看。'
              : emptyLabel}
        </p>
      )}

      {actual !== undefined ? (
        <Disclosure
          defaultOpen={!actualObj || fieldNames.length === 0}
          trigger={<span className="text-[13px]">原始参数 JSON</span>}
        >
          <CodeBlock>{typeof actual === 'string' ? actual : JSON.stringify(actual, null, 2)}</CodeBlock>
        </Disclosure>
      ) : schema ? (
        <Disclosure trigger={<span className="text-[13px]">查看完整 JSON Schema</span>}>
          <CodeBlock>{JSON.stringify(schema, null, 2)}</CodeBlock>
        </Disclosure>
      ) : null}
    </div>
  )
}
