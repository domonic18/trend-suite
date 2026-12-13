/**
 * 工具调用诊断追踪的递归脱敏与 48KB 预算裁剪（运营台需求 §7 R4）。
 * 纯函数模块，零外部依赖。
 */

export const TRACE_BUDGET_BYTES = 48 * 1024
export const REDACTED = '[REDACTED]'
export const TRUNCATE_MARKER = '…[截断]'

const MAX_DEPTH = 12
const SENSITIVE_WORDS = new Set([
  'token',
  'password',
  'passwd',
  'secret',
  'authorization',
  'cookie',
  'credential',
  'credentials',
])

function splitKeyWords(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
}

/**
 * 判断字段名是否承载敏感凭据：按词切分避免误伤 tokensIn / maxTokens 等统计字段。
 */
export function isSensitiveKey(key: string): boolean {
  const words = splitKeyWords(key)
  for (const w of words) {
    if (SENSITIVE_WORDS.has(w)) return true
    if (w === 'apikey' || w === 'privatekey' || w === 'accesskey') return true
  }
  for (let i = 0; i < words.length - 1; i++) {
    const a = words[i]
    const b = words[i + 1]
    if ((a === 'api' || a === 'private' || a === 'access' || a === 'secret') && b === 'key') {
      return true
    }
  }
  return false
}

/** 文本级脱敏：Bearer / Basic 凭据、data:*;base64、平台会话/令牌前缀。 */
export function redactText(text: string): string {
  return text
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{6,}/gi, `$1${REDACTED}`)
    .replace(/\b(Basic\s+)[A-Za-z0-9+/=]{8,}/gi, `$1${REDACTED}`)
    .replace(/data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,[A-Za-z0-9+/=\s]{16,}/gi, `data:$1;base64,${REDACTED}`)
    .replace(/\b(tsk|ses)_[0-9a-f]{16,}/gi, `$1_${REDACTED}`)
}

function redactRecursive(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (value === null || value === undefined) return null
  if (typeof value === 'string') return redactText(value)
  if (typeof value === 'number' || typeof value === 'boolean') return value
  if (typeof value === 'bigint') return String(value)
  if (value instanceof Error) {
    return { name: value.name, message: redactText(value.message) }
  }
  if (value instanceof Date) return value.toISOString()
  if (typeof value !== 'object') return String(value)

  if (depth >= MAX_DEPTH) return '[MAX_DEPTH]'
  if (seen.has(value)) return '[CIRCULAR]'
  seen.add(value)

  try {
    if (Array.isArray(value)) {
      return value.map((item) => redactRecursive(item, depth + 1, seen))
    }
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined || typeof v === 'function' || typeof v === 'symbol') continue
      out[k] = isSensitiveKey(k) ? REDACTED : redactRecursive(v, depth + 1, seen)
    }
    return out
  } finally {
    seen.delete(value)
  }
}

export function redactValue(value: unknown): unknown {
  return redactRecursive(value, 0, new WeakSet<object>())
}

/** 按 UTF-8 字节预算截断字符串并附加省略标记（不拆半个代理对）。 */
export function truncateUtf8(text: string, maxBytes: number): { value: string; truncated: boolean } {
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) {
    return { value: text, truncated: false }
  }
  const markerBytes = Buffer.byteLength(TRUNCATE_MARKER, 'utf8')
  if (maxBytes <= markerBytes) {
    return { value: maxBytes <= 0 ? '' : TRUNCATE_MARKER.slice(0, 1), truncated: true }
  }
  const target = maxBytes - markerBytes
  let lo = 0
  let hi = text.length
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (Buffer.byteLength(text.slice(0, mid), 'utf8') <= target) lo = mid
    else hi = mid - 1
  }
  // 避免把高代理项孤立在末尾
  if (lo > 0) {
    const code = text.charCodeAt(lo - 1)
    if (code >= 0xd800 && code <= 0xdbff) lo -= 1
  }
  return { value: `${text.slice(0, lo)}${TRUNCATE_MARKER}`, truncated: true }
}

function normalizeArgsObject(rawArgs: unknown): Record<string, unknown> {
  if (rawArgs === undefined || rawArgs === null) return {}
  const redacted = redactValue(rawArgs)
  if (redacted && typeof redacted === 'object' && !Array.isArray(redacted)) {
    return redacted as Record<string, unknown>
  }
  return { value: redacted }
}

function normalizeResultText(rawResult: unknown): string | null {
  if (rawResult === undefined || rawResult === null) return null
  if (rawResult instanceof Error) return redactText(rawResult.message)
  if (typeof rawResult === 'object' && 'content' in rawResult) {
    const content = (rawResult as { content?: unknown }).content
    if (typeof content === 'string') return normalizeResultText(content)
    if (Array.isArray(content)) {
      const joined = content
        .map((part) => (typeof part === 'string' ? part : typeof (part as { text?: unknown })?.text === 'string' ? (part as { text: string }).text : ''))
        .join('')
      if (joined.length > 0) return normalizeResultText(joined)
    }
  }
  if (typeof rawResult === 'string') {
    const trimmed = rawResult.trim()
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        const parsed: unknown = JSON.parse(trimmed)
        return JSON.stringify(redactValue(parsed))
      } catch {
        // 非法 JSON 按纯文本脱敏
      }
    }
    return redactText(rawResult)
  }
  return JSON.stringify(redactValue(rawResult))
}

function shrinkStringsInJson(value: unknown, maxStringBytes: number): unknown {
  if (typeof value === 'string') {
    return truncateUtf8(value, maxStringBytes).value
  }
  if (Array.isArray(value)) {
    return value.map((item) => shrinkStringsInJson(item, maxStringBytes))
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = shrinkStringsInJson(v, maxStringBytes)
    }
    return out
  }
  return value
}

function fitArgsToBudget(args: Record<string, unknown>, maxBytes: number): Record<string, unknown> {
  let serialized = JSON.stringify(args)
  if (Buffer.byteLength(serialized, 'utf8') <= maxBytes) return args

  // 逐级收紧对象内长字符串叶子，尽量保留字段结构供 ToolContract 展示
  for (const cap of [8192, 2048, 512, 128]) {
    const shrunk = shrinkStringsInJson(args, cap) as Record<string, unknown>
    serialized = JSON.stringify(shrunk)
    if (Buffer.byteLength(serialized, 'utf8') <= maxBytes) return shrunk
  }

  const overhead = Buffer.byteLength(JSON.stringify({ _truncated: true, preview: '' }), 'utf8')
  const previewBudget = Math.max(0, maxBytes - overhead - 8)
  const fallback = {
    _truncated: true,
    preview: truncateUtf8(JSON.stringify(args), previewBudget).value,
  }
  if (Buffer.byteLength(JSON.stringify(fallback), 'utf8') <= maxBytes) return fallback
  return { _truncated: true }
}

/**
 * 对工具入参与回执做脱敏与总预算控制（默认 48KB）：
 * 超限时优先截断 result，仍超限再裁剪 args，并标记 truncated = true。
 */
export function prepareToolTrace(
  rawArgs: unknown,
  rawResult: unknown,
  budgetBytes = TRACE_BUDGET_BYTES,
): { args: Record<string, unknown>; result: string | null; truncated: boolean } {
  let args = normalizeArgsObject(rawArgs)
  let result = normalizeResultText(rawResult)

  const argsBytes = Buffer.byteLength(JSON.stringify(args), 'utf8')
  const resultBytes = result === null ? 0 : Buffer.byteLength(result, 'utf8')
  if (argsBytes + resultBytes <= budgetBytes) {
    return { args, result, truncated: false }
  }

  // 1. 优先截断 result
  if (argsBytes <= budgetBytes) {
    const resultBudget = budgetBytes - argsBytes
    if (result !== null) {
      result = truncateUtf8(result, resultBudget).value
    }
    return { args, result, truncated: true }
  }

  // 2. args 自身已超预算：先收口 result 为截断标记（若有），再裁剪 args
  const markerBytes = Buffer.byteLength(TRUNCATE_MARKER, 'utf8')
  if (result !== null && budgetBytes > markerBytes + 64) {
    result = TRUNCATE_MARKER
    args = fitArgsToBudget(args, budgetBytes - markerBytes)
  } else {
    result = result === null ? null : ''
    args = fitArgsToBudget(args, budgetBytes)
  }

  return { args, result, truncated: true }
}
