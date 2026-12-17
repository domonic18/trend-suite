import 'server-only'
import { DynamicStructuredTool } from '@langchain/core/tools'
import { z } from 'zod/v4'

/**
 * 节级工具参数归一化、校验与中文诊断（arch/05 §7）：
 * 1) coerceToSchema 在 safeParse 之前按目标 JSON Schema 做无损传输归一化：
 *    - 目标为 array 且实收 {"item":[...]} → 解包为 [...]
 *    - 目标为 number/integer（且非 string）且实收纯数字串 → Number(val)
 *    - 目标为 boolean（且非 string）且实收 "true"/"false" → 布尔值
 *    - 目标允许 null 且实收 "null"/"" → null
 *    仅做无歧义转换，绝不改动字符串字段（如 6 位股票代码）。
 * 2) createDeferredTool 保留完整 zod/v4 schema 给模型与 /ops/tools 目录，但把校验
 *    延迟到 func 内，让格式失败照常发 on_tool_start/end 回调、计入三连拒熔断，
 *    且绝不把多 KB 的完整入参 JSON 回显进上下文。
 * 3) formatSchemaError 拆开 zod/v4 的 invalid_union 分支，按 kind/template/type
 *    定位到模型实际填写的那一条分支，产出紧凑中文字段级错误。
 */

const MAX_FORMATTED_ISSUES = 6
const DISCRIMINATORS = ['type', 'kind', 'template', 'formula'] as const
const NUMERIC_STRING = /^-?\d+(\.\d+)?$/

type JsonSchemaNode = {
  type?: string | string[]
  const?: unknown
  enum?: unknown[]
  properties?: Record<string, JsonSchemaNode>
  additionalProperties?: boolean | JsonSchemaNode
  items?: JsonSchemaNode | JsonSchemaNode[]
  anyOf?: JsonSchemaNode[]
  oneOf?: JsonSchemaNode[]
  $defs?: Record<string, JsonSchemaNode>
  $ref?: string
}

const jsonSchemaCache = new WeakMap<z.ZodType, JsonSchemaNode>()

function toJsonSchemaCached(schema: z.ZodType): JsonSchemaNode {
  const cached = jsonSchemaCache.get(schema)
  if (cached) return cached
  const converted = z.toJSONSchema(schema, { unrepresentable: 'any' }) as JsonSchemaNode
  jsonSchemaCache.set(schema, converted)
  return converted
}

function resolveRef(node: JsonSchemaNode, root: JsonSchemaNode): JsonSchemaNode {
  if (!node.$ref?.startsWith('#/$defs/')) return node
  const key = node.$ref.slice('#/$defs/'.length)
  return root.$defs?.[key] ?? node
}

function typesOf(node: JsonSchemaNode): string[] {
  if (Array.isArray(node.type)) return node.type
  if (typeof node.type === 'string') return [node.type]
  return []
}

function branchAllowsType(node: JsonSchemaNode, root: JsonSchemaNode, target: string): boolean {
  const resolved = resolveRef(node, root)
  if (typesOf(resolved).includes(target)) return true
  const branches = resolved.anyOf ?? resolved.oneOf
  if (branches) return branches.some((branch) => branchAllowsType(branch, root, target))
  return false
}

function pickBestObjectBranch(
  value: Record<string, unknown>,
  branches: JsonSchemaNode[],
  root: JsonSchemaNode,
): JsonSchemaNode | null {
  const objectBranches = branches
    .map((branch) => resolveRef(branch, root))
    .filter((branch) => typesOf(branch).includes('object') && branch.properties)
  if (objectBranches.length === 0) return null
  if (objectBranches.length === 1) return objectBranches[0]!

  const constMatched = objectBranches.filter((branch) => {
    const props = branch.properties ?? {}
    let hasConst = false
    for (const [key, propSchema] of Object.entries(props)) {
      const resolved = resolveRef(propSchema, root)
      if (resolved.const !== undefined) {
        hasConst = true
        if (value[key] !== resolved.const) return false
      }
    }
    return hasConst
  })
  if (constMatched.length === 1) return constMatched[0]!

  const pool = constMatched.length > 0 ? constMatched : objectBranches
  const valueKeys = Object.keys(value)
  let best: JsonSchemaNode | null = null
  let bestScore = Number.NEGATIVE_INFINITY
  for (const branch of pool) {
    const props = branch.properties ?? {}
    let matched = 0
    let extra = 0
    for (const key of valueKeys) {
      if (key in props) matched += 1
      else extra += 1
    }
    const score = matched * 10 - extra
    if (score > bestScore) {
      bestScore = score
      best = branch
    }
  }
  return best
}

function coerceNode(
  value: unknown,
  rawNode: JsonSchemaNode | undefined,
  root: JsonSchemaNode,
  state: { coerced: boolean },
): unknown {
  if (!rawNode || value === undefined) return value
  const node = resolveRef(rawNode, root)

  const branches = node.anyOf ?? node.oneOf
  if (branches && branches.length > 0) {
    const allowsNull = branches.some((branch) => branchAllowsType(branch, root, 'null'))
    if (allowsNull && typeof value === 'string' && (value === 'null' || value === '')) {
      state.coerced = true
      return null
    }
    const nonNull = branches.filter((branch) => {
      const resolved = resolveRef(branch, root)
      const ts = typesOf(resolved)
      return !(ts.length === 1 && ts[0] === 'null')
    })
    if (nonNull.length === 1) {
      return coerceNode(value, nonNull[0], root, state)
    }
    if (isPlainObject(value)) {
      const picked = pickBestObjectBranch(value, nonNull, root)
      if (picked) return coerceNode(value, picked, root, state)
      if (
        nonNull.some((branch) => branchAllowsType(branch, root, 'array')) &&
        !nonNull.some((branch) => branchAllowsType(branch, root, 'object'))
      ) {
        const arrBranch = nonNull.find((branch) => branchAllowsType(branch, root, 'array'))
        if (arrBranch) return coerceNode(value, arrBranch, root, state)
      }
      return value
    }
    if (Array.isArray(value)) {
      const arrBranch = nonNull.find((branch) => branchAllowsType(branch, root, 'array'))
      return arrBranch ? coerceNode(value, arrBranch, root, state) : value
    }
    if (typeof value === 'string' && !nonNull.some((branch) => branchAllowsType(branch, root, 'string'))) {
      const numBranch = nonNull.find(
        (branch) => branchAllowsType(branch, root, 'number') || branchAllowsType(branch, root, 'integer'),
      )
      if (numBranch && NUMERIC_STRING.test(value.trim())) {
        return coerceNode(value, numBranch, root, state)
      }
      const boolBranch = nonNull.find((branch) => branchAllowsType(branch, root, 'boolean'))
      if (boolBranch && (value.trim() === 'true' || value.trim() === 'false')) {
        return coerceNode(value, boolBranch, root, state)
      }
    }
    return value
  }

  const types = typesOf(node)

  if (types.includes('null') && typeof value === 'string' && (value === 'null' || value === '')) {
    state.coerced = true
    return null
  }

  if (types.includes('array') && !types.includes('object')) {
    let arr: unknown[] | null = null
    if (Array.isArray(value)) {
      arr = value
    } else if (isPlainObject(value)) {
      const keys = Object.keys(value)
      if (keys.length === 1 && keys[0] === 'item' && Array.isArray(value.item)) {
        arr = value.item
        state.coerced = true
      }
    }
    if (!arr) return value
    const itemSchema = node.items && !Array.isArray(node.items) ? node.items : undefined
    if (!itemSchema) return arr
    let changed = arr !== value
    const out = arr.map((el) => {
      const next = coerceNode(el, itemSchema, root, state)
      if (next !== el) changed = true
      return next
    })
    return changed ? out : value
  }

  if (types.includes('object')) {
    if (!isPlainObject(value)) return value
    const props = node.properties ?? {}
    const extraSchema =
      typeof node.additionalProperties === 'object' && node.additionalProperties !== null
        ? node.additionalProperties
        : undefined
    let changed = false
    const out: Record<string, unknown> = {}
    // 上游网关按 XML 拆工具参数时，会把 `<svg viewBox=...>` 误拆成键名（实测 MiniMax M4）。
    const needsSvg =
      !('svg' in value) &&
      props.svg !== undefined &&
      branchAllowsType(props.svg, root, 'string')
    let recoveredSvg = false
    for (const [key, propVal] of Object.entries(value)) {
      if (needsSvg && !recoveredSvg && typeof propVal === 'string' && /^svg\s+\S/.test(key)) {
        out.svg = `<${key}>${propVal}`
        recoveredSvg = true
        changed = true
        state.coerced = true
        continue
      }
      const childSchema = props[key] ?? extraSchema
      const next = childSchema ? coerceNode(propVal, childSchema, root, state) : propVal
      if (next !== propVal) changed = true
      out[key] = next
    }
    return changed ? out : value
  }

  if ((types.includes('number') || types.includes('integer')) && !types.includes('string')) {
    if (typeof value === 'string') {
      const trimmed = value.trim()
      if (NUMERIC_STRING.test(trimmed)) {
        const num = Number(trimmed)
        if (Number.isFinite(num)) {
          state.coerced = true
          return num
        }
      }
    }
    return value
  }

  if (types.includes('boolean') && !types.includes('string')) {
    if (typeof value === 'string') {
      const trimmed = value.trim()
      if (trimmed === 'true') {
        state.coerced = true
        return true
      }
      if (trimmed === 'false') {
        state.coerced = true
        return false
      }
    }
    return value
  }

  return value
}

/** 按目标 zod/v4 schema 做无损传输归一化（仅处理协议桥接导致的字符串化与数组包装）。 */
export function coerceToSchema(raw: unknown, schema: z.ZodType): { value: unknown; coerced: boolean } {
  const root = toJsonSchemaCached(schema)
  const state = { coerced: false }
  const value = coerceNode(raw, root, root, state)
  return { value, coerced: state.coerced }
}

type ZodIssueLike = {
  code?: string
  path?: readonly PropertyKey[]
  message?: string
  expected?: string
  origin?: string
  minimum?: number | bigint
  maximum?: number | bigint
  keys?: string[]
  values?: unknown[]
  pattern?: string
  errors?: ZodIssueLike[][]
}

const TYPE_ZH: Record<string, string> = {
  array: 'JSON 数组 [...]',
  object: 'JSON 对象 {...}',
  string: '字符串',
  number: '数字',
  int: '整数',
  boolean: '布尔值 true/false',
  null: 'null',
  undefined: '空值',
}

function typeLabel(expected: string | undefined): string {
  if (!expected) return '合法类型'
  const label = TYPE_ZH[expected] ?? expected
  return /^[A-Za-z]/.test(label) ? ` ${label}` : label
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function valueAt(root: unknown, path: readonly PropertyKey[]): unknown {
  let cur: unknown = root
  for (const key of path) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined
    if (Array.isArray(cur)) {
      if (typeof key !== 'number') return undefined
      cur = cur[key]
    } else {
      cur = (cur as Record<PropertyKey, unknown>)[key]
    }
  }
  return cur
}

function briefValue(value: unknown): string {
  if (value === undefined) return '未提供'
  if (value === null) return 'null'
  if (typeof value === 'boolean' || typeof value === 'number') return String(value)
  if (typeof value === 'string') {
    const trimmed = value.length > 24 ? `${value.slice(0, 23)}…` : value
    return JSON.stringify(trimmed)
  }
  if (Array.isArray(value)) return `数组（${value.length} 项）`
  if (isPlainObject(value)) {
    const keys = Object.keys(value)
    if (keys.length === 1 && keys[0] === 'item' && Array.isArray(value.item)) {
      return '{"item":[...]}'
    }
    return `对象{${keys.slice(0, 3).join(',')}${keys.length > 3 ? ',…' : ''}}`
  }
  return typeof value
}

function formatPath(path: readonly PropertyKey[]): string {
  const effective = path.length > 1 && path[0] === 'product' ? path.slice(1) : path
  if (effective.length === 0) return '参数'
  let out = ''
  for (const seg of effective) {
    if (typeof seg === 'number') {
      out += `[${seg}]`
    } else {
      const text = String(seg)
      out += out.length === 0 ? text : `.${text}`
    }
  }
  return out
}

function hasFieldMismatch(branch: ZodIssueLike[], key: string): boolean {
  return branch.some(
    (issue) =>
      issue.path?.length === 1 &&
      issue.path[0] === key &&
      (issue.code === 'invalid_value' || issue.code === 'invalid_type'),
  )
}

function allowedValuesFor(branches: ZodIssueLike[][], key: string): string[] {
  const out = new Set<string>()
  for (const branch of branches) {
    for (const issue of branch) {
      if (issue.path?.length === 1 && issue.path[0] === key && issue.code === 'invalid_value') {
        for (const v of issue.values ?? []) out.add(JSON.stringify(v))
      }
    }
  }
  return [...out]
}

function pickUnionIssues(
  issue: ZodIssueLike,
  prefix: readonly PropertyKey[],
  rawInput: unknown,
): { path: PropertyKey[]; issue: ZodIssueLike }[] | { customMessage: string; path: PropertyKey[] } {
  const branches = issue.errors ?? []
  const actual = valueAt(rawInput, prefix)
  if (branches.length === 0) {
    // zod/v4 判别联合「无匹配判别值」：errors 为空，合法值只能回看工具 schema。
    const key = String(prefix[prefix.length - 1] ?? '')
    return {
      path: [...prefix],
      customMessage: `取值不合法（${key} 只能是工具 schema 里列出的值之一），实际收到 ${briefValue(actual)}`,
    }
  }
  if (!isPlainObject(actual)) {
    return {
      path: [...prefix],
      customMessage: `应为 JSON 对象 {...}，实际收到 ${briefValue(actual)}`,
    }
  }

  // 优先匹配 type / kind / template 均未报错的分支（精准定位模型实际填写的那一种）。
  const matched = branches.filter((branch) =>
    DISCRIMINATORS.every((key) => !hasFieldMismatch(branch, key)),
  )
  if (matched.length > 0) {
    const actualKeys = new Set(Object.keys(actual))
    const scored = matched.map((branch) => {
      const unrecognizedOverlap = branch.reduce((count, sub) => {
        if (sub.code !== 'unrecognized_keys' || (sub.path?.length ?? 0) > 0) return count
        return count + (sub.keys ?? []).filter((k) => actualKeys.has(k)).length
      }, 0)
      return { branch, unrecognizedOverlap }
    })
    scored.sort((a, b) => a.unrecognizedOverlap - b.unrecognizedOverlap || a.branch.length - b.branch.length)
    const best = scored[0]!.branch
    return best.map((sub) => ({ path: [...prefix, ...(sub.path ?? [])], issue: sub }))
  }

  // 如果 kind 匹配但 template 错（如 diagram 写了未知模板），直接列举合法 template。
  const kindMatched = branches.filter((branch) => !hasFieldMismatch(branch, 'kind'))
  if (kindMatched.length > 0 && kindMatched.every((branch) => hasFieldMismatch(branch, 'template'))) {
    const allowed = allowedValuesFor(kindMatched, 'template')
    if (allowed.length > 0) {
      return {
        path: [...prefix, 'template'],
        customMessage: `取值只能是 ${allowed.join(' / ')}，实际收到 ${briefValue(actual.template)}`,
      }
    }
  }

  for (const key of DISCRIMINATORS) {
    const allowed = allowedValuesFor(branches, key)
    if (allowed.length > 0) {
      return {
        path: [...prefix, key],
        customMessage: `取值只能是 ${allowed.join(' / ')}，实际收到 ${briefValue(actual[key])}`,
      }
    }
  }

  const shortest = [...branches].sort((a, b) => a.length - b.length)[0] ?? []
  return shortest.map((sub) => ({ path: [...prefix, ...(sub.path ?? [])], issue: sub }))
}

function schemaAllowsNullAt(
  root: JsonSchemaNode | undefined,
  path: readonly PropertyKey[],
  rawInput: unknown,
): boolean {
  if (!root) return false
  let cur: JsonSchemaNode | undefined = resolveRef(root, root)
  let curVal: unknown = rawInput
  for (const seg of path) {
    if (!cur) return false
    cur = resolveRef(cur, root)
    const branches = cur.anyOf ?? cur.oneOf
    if (branches && branches.length > 0) {
      const nonNull = branches.filter((branch) => {
        const resolved = resolveRef(branch, root)
        const ts = typesOf(resolved)
        return !(ts.length === 1 && ts[0] === 'null')
      })
      if (nonNull.length === 1) {
        cur = resolveRef(nonNull[0]!, root)
      } else if (typeof seg === 'string' && isPlainObject(curVal)) {
        cur = pickBestObjectBranch(curVal, nonNull, root) ?? undefined
      } else if (typeof seg === 'number') {
        cur = nonNull.find((branch) => branchAllowsType(branch, root, 'array'))
      } else {
        return false
      }
      if (!cur) return false
      cur = resolveRef(cur, root)
    }
    if (typeof seg === 'number') {
      cur = cur.items && !Array.isArray(cur.items) ? cur.items : undefined
      curVal = Array.isArray(curVal) ? curVal[seg] : undefined
    } else if (typeof seg === 'string') {
      const extra =
        typeof cur.additionalProperties === 'object' && cur.additionalProperties !== null
          ? cur.additionalProperties
          : undefined
      cur = cur.properties?.[seg] ?? extra
      curVal = isPlainObject(curVal) ? curVal[seg] : undefined
    } else {
      return false
    }
  }
  return cur ? branchAllowsType(cur, root, 'null') : false
}

function describeLeaf(
  issue: ZodIssueLike,
  fullPath: readonly PropertyKey[],
  rawInput: unknown,
  rootSchema?: JsonSchemaNode,
): string {
  const actual = valueAt(rawInput, fullPath)
  const lastKey = fullPath[fullPath.length - 1]
  const secHintNote = lastKey === 'secHint' ? '（secHint 单位为秒，非毫秒，且须为非负整数）' : ''

  if (issue.code === 'custom' && issue.message) {
    return issue.message
  }

  if (issue.code === 'invalid_type') {
    const allowsNull = issue.expected !== 'null' && schemaAllowsNullAt(rootSchema, fullPath, rawInput)
    const expectedText = allowsNull ? `${typeLabel(issue.expected)}或 null` : typeLabel(issue.expected)
    if (actual === undefined) {
      return `缺少必填字段（应为${expectedText}）${secHintNote}`
    }
    if (issue.expected === 'array' && isPlainObject(actual) && Array.isArray(actual.item)) {
      return '应为 JSON 数组 [...]，收到 {"item":[...]}——请直接写数组 [...]，不要包一层 {"item":...}'
    }
    if (issue.expected === 'boolean' && typeof actual === 'string') {
      return `应为 JSON 布尔值 true/false，收到字符串 ${briefValue(actual)}——请去掉引号`
    }
    if ((issue.expected === 'number' || issue.expected === 'int') && typeof actual === 'string') {
      return `应为数字，收到字符串 ${briefValue(actual)}——请去掉引号${secHintNote}`
    }
    return `应为${expectedText}，实际收到 ${briefValue(actual)}${secHintNote}`
  }

  if (issue.code === 'invalid_value') {
    const values = issue.values ?? []
    if (values.length > 0 && values.every((v) => typeof v === 'boolean') && typeof actual === 'string') {
      return `应为 JSON 布尔值 ${values.join('/')}，收到字符串 ${briefValue(actual)}——请去掉引号`
    }
    if (values.length === 1) {
      return `应为 ${JSON.stringify(values[0])}，实际收到 ${briefValue(actual)}`
    }
    if (values.length > 1) {
      return `取值只能是 ${values.map((v) => JSON.stringify(v)).join(' / ')}，实际收到 ${briefValue(actual)}`
    }
  }

  if (issue.code === 'unrecognized_keys') {
    const keys = issue.keys ?? []
    return `包含未定义字段 ${keys.join('、')}（请删去）`
  }

  if (issue.code === 'too_small') {
    if (issue.origin === 'array') return `数组至少需要 ${issue.minimum} 项`
    if (issue.origin === 'string') return `文本长度至少 ${issue.minimum} 字`
    return `数值不得小于 ${issue.minimum}${secHintNote}`
  }

  if (issue.code === 'too_big') {
    if (issue.origin === 'array') return `数组最多允许 ${issue.maximum} 项`
    if (issue.origin === 'string') return `文本长度最多 ${issue.maximum} 字`
    return `数值不得大于 ${issue.maximum}${secHintNote}`
  }

  if (issue.code === 'invalid_format') {
    const pattern = issue.pattern ?? ''
    if (pattern.includes('^su_')) {
      return `应为真实素材单元 id（格式 su_ 加 16 位十六进制，原样复制 search_source_units 返回的 id，不要增删字符），实际收到 ${briefValue(actual)}`
    }
    if (pattern.includes('^fig_')) {
      return `应为本节已落库图示 id（格式 fig_ 加 16 位十六进制，先调 list_figures 获取），实际收到 ${briefValue(actual)}`
    }
    if (pattern.includes('\\d{4}-\\d{2}-\\d{2}')) {
      return `日期格式应为 YYYY-MM-DD，实际收到 ${briefValue(actual)}`
    }
    if (pattern.includes('\\d{6}')) {
      return `股票代码应为 6 位数字，实际收到 ${briefValue(actual)}`
    }
    return `格式不符合要求，实际收到 ${briefValue(actual)}`
  }

  return `${issue.message ?? '格式不符合要求'}${secHintNote}`
}

function collectFormatted(
  issues: readonly ZodIssueLike[],
  prefix: readonly PropertyKey[],
  rawInput: unknown,
  out: string[],
  rootSchema?: JsonSchemaNode,
  depth = 0,
): void {
  if (depth > 4) return
  for (const issue of issues) {
    const fullPath = [...prefix, ...(issue.path ?? [])]
    if (issue.code === 'invalid_union' && Array.isArray(issue.errors)) {
      const picked = pickUnionIssues(issue, fullPath, rawInput)
      if ('customMessage' in picked) {
        out.push(`${formatPath(picked.path)}：${picked.customMessage}`)
      } else {
        for (const sub of picked) {
          collectFormatted(
            [sub.issue],
            sub.path.slice(0, sub.path.length - (sub.issue.path?.length ?? 0)),
            rawInput,
            out,
            rootSchema,
            depth + 1,
          )
        }
      }
      continue
    }
    out.push(`${formatPath(fullPath)}：${describeLeaf(issue, fullPath, rawInput, rootSchema)}`)
  }
}

/** 将 zod/v4 校验错误整理为模型可直接照改的紧凑中文说明（绝不回显完整入参 JSON）。 */
export function formatSchemaError(error: z.ZodError, rawInput: unknown, schema?: z.ZodType): string {
  const lines: string[] = []
  const rootSchema = schema ? toJsonSchemaCached(schema) : undefined
  collectFormatted(error.issues as ZodIssueLike[], [], rawInput, lines, rootSchema)
  const unique = [...new Set(lines)]
  const head = unique.slice(0, MAX_FORMATTED_ISSUES)
  const suffix = unique.length > MAX_FORMATTED_ISSUES ? `（共 ${unique.length} 处格式错误）` : ''
  return `参数格式错误：${head.join('；')}${suffix}`
}

/**
 * 构造延迟校验工具：对外暴露完整 zod/v4 schema（模型 bindTools / /ops/tools /
 * 单测直检 schema.safeParse 均照常读取），实际调用委派给 schema=z.any() 的内部
 * runner，让参数校验落在 func 内——确保触发 on_tool_start/end、走统一拒绝计数、
 * 且不触发 LangChain 回调前的 ToolInputParsingException 与 kwargs 全量回显。
 */
export function createDeferredTool(fields: {
  name: string
  description: string
  schema: z.ZodType
  func: (rawInput: unknown) => Promise<string>
}): DynamicStructuredTool {
  const runner = new DynamicStructuredTool({
    name: fields.name,
    description: fields.description,
    schema: z.any() as never,
    func: async (input: unknown) => fields.func(input),
  })
  const exposed = new DynamicStructuredTool({
    name: fields.name,
    description: fields.description,
    schema: fields.schema as never,
    func: async (input: unknown) => fields.func(input),
  })
  exposed.call = runner.call.bind(runner) as typeof exposed.call
  return exposed
}
