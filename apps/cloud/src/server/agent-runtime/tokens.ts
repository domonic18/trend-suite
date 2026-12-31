import 'server-only'
import { z } from 'zod/v4'

/**
 * 上下文 token 估算（arch/05 §6）：不引 tokenizer 依赖，按字符分类估——中文等
 * 多字节字符 4 units、ASCII 字母数字 1 unit、其余标点空白 2 units，3 units 记 1 token。
 * 口径故意偏高（中文成本高估），给窗口留余量；同一输入逐字符确定，便于日志对照。
 */

export function estimate(text: string): number {
  if (!text) return 0
  let units = 0
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0
    if (code > 127) units += 4
    else if ((code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122)) units += 1
    else units += 2
  }
  return Math.ceil(units / 3)
}

/** 消息正文文本（字符串或 content blocks 拼起来）。 */
export function contentText(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : ((part as { text?: unknown })?.text as string) ?? ''))
      .join('')
  }
  return ''
}

/** 一条消息里的图片块数（页版车道的截图：langchain image_url / anthropic image 块）。 */
export function imageCountOf(content: unknown): number {
  if (!Array.isArray(content)) return 0
  let count = 0
  for (const part of content) {
    if (!part || typeof part !== 'object') continue
    const type = (part as { type?: unknown }).type
    if (type === 'image_url' || type === 'image') count += 1
  }
  return count
}

/** 一张截图的估算 token（1100×800 的 JPEG 在主流视觉口径下约 1~1.6k，取偏高一档）。 */
export const IMAGE_TOKEN_ESTIMATE = 1_600

/** 一条消息的估算 token（正文 + 工具调用参数 + 图片 + 少量结构开销）。 */
export function estimateMessage(message: unknown): number {
  const raw = message as { content?: unknown; tool_calls?: unknown } | null
  if (!raw) return 0
  const text = contentText(raw.content)
  const calls = Array.isArray(raw.tool_calls) && raw.tool_calls.length > 0 ? JSON.stringify(raw.tool_calls) : ''
  return estimate(calls ? `${text}\n${calls}` : text) + imageCountOf(raw.content) * IMAGE_TOKEN_ESTIMATE + 4
}

export function estimateMessages(messages: readonly unknown[]): number {
  let total = 0
  for (const message of messages) total += estimateMessage(message)
  return total
}

function toolTextOf(tool: unknown): string {
  if (!tool || typeof tool !== 'object') return ''
  const raw = tool as { name?: unknown; description?: unknown; schema?: unknown; parameters?: unknown }
  const parts = [typeof raw.name === 'string' ? raw.name : '', typeof raw.description === 'string' ? raw.description : '']
  if (raw.schema && typeof raw.schema === 'object') {
    try {
      parts.push(JSON.stringify(z.toJSONSchema(raw.schema as z.ZodType, { unrepresentable: 'any' })))
    } catch {
      // schema 不可转 JSON Schema 时按描述估（偏低估但只用于预算余量）。
    }
  } else if (raw.parameters) {
    try {
      parts.push(JSON.stringify(raw.parameters))
    } catch {
      // 非 JSON 参数忽略。
    }
  }
  return parts.join('\n')
}

/** 本轮下发给模型的全部工具定义估算 token（schema + description）。 */
export function estimateTools(tools: readonly unknown[]): number {
  let total = 0
  for (const tool of tools) total += estimate(toolTextOf(tool))
  return total
}

/** 系统提示词估算 token。 */
export function estimateSystem(content: unknown): number {
  return estimate(contentText(content))
}
