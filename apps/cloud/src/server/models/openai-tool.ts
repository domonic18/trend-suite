import { convertToOpenAITool } from '@langchain/core/utils/function_calling'
import { z } from 'zod/v4'

export type WireToolDef = { name: string; description: string; parameters: unknown }
export type OpenAiTool = { type: 'function'; function: WireToolDef }

/**
 * 工具 → openai function 线形。不直接用 langchain 的 convertToOpenAITool：
 * 它把 zod schema 交给 @langchain/core 自带的另一份 zod 实例转换，读不到本仓
 * zod/v4 注册表里的 .describe() 文本——工具字段级规则指引会全部丢掉。这里用
 * 本仓 zod 直转 JSON Schema 并 JSON 往返成纯对象，仅非 zod schema 才回落。
 */
export function toOpenAiTool(tool: unknown): OpenAiTool {
  const record = tool as {
    name?: string
    description?: string
    schema?: unknown
    function?: { name?: string; description?: string; parameters?: unknown }
  }
  // 已是 wire 形态（convertToOpenAITool 归一过或测试直塞）：原样收下。
  if (record.function?.name) {
    return {
      type: 'function',
      function: {
        name: record.function.name,
        description: record.function.description ?? '',
        parameters: record.function.parameters ?? {},
      },
    }
  }
  const schema = record.schema as { safeParse?: unknown; _zod?: unknown } | undefined
  if (
    typeof record.name === 'string' &&
    schema &&
    typeof schema === 'object' &&
    typeof schema.safeParse === 'function' &&
    '_zod' in schema
  ) {
    try {
      const parameters = JSON.parse(
        JSON.stringify(z.toJSONSchema(schema as never, { unrepresentable: 'any' })),
      ) as unknown
      return {
        type: 'function',
        function: { name: record.name, description: record.description ?? '', parameters },
      }
    } catch {
      // schema 含有本仓 zod 转不动的构造：回落 langchain 归一。
    }
  }
  const converted = convertToOpenAITool(tool as never)
  return {
    type: 'function',
    function: {
      name: converted.function.name,
      description: converted.function.description ?? '',
      parameters: converted.function.parameters,
    },
  }
}
