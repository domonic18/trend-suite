import 'server-only'
import { DynamicStructuredTool } from '@langchain/core/tools'
import { nearestId } from '@trend-suite/contracts'
import { z } from 'zod/v4'

export { nearestId }

/**
 * 节级工具参数归一化、校验与中文诊断（arch/05 §7）：
 * 1) coerceToSchema 在 safeParse 之前按目标 JSON Schema 做无损传输归一化：
 *    - 目标为 array 且实收 {"item":[...]} → 解包为 [...]
 *    - 目标为 number/integer（且非 string）且实收纯数字串 → Number(val)
 *    - 目标为 boolean（且非 string）且实收 "true"/"false" → 布尔值
 *    - 目标允许 null 且实收 "null"/"" → null
 *    - 目标为对象、字段必填且允许 null、实收缺键 → 补 null（生产实案：模型改完别的字段
 *      后把原本正确的 next:null 整个删掉，三连拒挂节）
 *    判别联合嵌套判别联合（calc-trainer 按 type 再按 formula）时逐层按判别值下钻，
 *    否则嵌套分支整个不可见、里面的数字串永远不会被归一化。仅做无歧义转换，绝不改动
 *    字符串字段（如 6 位股票代码）。
 * 2) createDeferredTool 保留完整 zod/v4 schema 给模型与 /ops/tools 目录，但把校验
 *    延迟到 func 内，让格式失败照常发 on_tool_start/end 回调、计入三连拒熔断，
 *    且绝不把多 KB 的完整入参 JSON 回显进上下文。
 * 3) formatSchemaError 拆开 zod/v4 的 invalid_union 分支，按 kind/template/type
 *    定位到模型实际填写的那一条分支，产出紧凑中文字段级错误。
 */

export type SchemaErrorCode =
  | 'missing_required'
  | 'wrong_type'
  | 'invalid_enum'
  | 'unrecognized_keys'
  | 'too_small'
  | 'too_big'
  | 'invalid_format'
  | 'array_wrapped'
  | 'stringified_scalar'
  | 'rule_violation'

/**
 * 单条形状诊断的结构化形态（path / allowed / hint 供测试与埋点按类计；
 * 模型看到的是 formatSchemaIssues 渲染后的紧凑中文，修法写在 message 里）。
 */
export type SchemaIssue = {
  code: SchemaErrorCode
  path: string
  message: string
  allowed?: (string | number | boolean)[]
  hint?: string
  actual?: unknown
  /** 写错的 su_ 素材单元 id 最近似候选（由 withNearestUnitIds 补齐）。 */
  suggestion?: string
}

type LeafDiagnosis = {
  text: string
  code: SchemaErrorCode
  allowed?: (string | number | boolean)[]
  hint?: string
}

const DSL_BLOCK_NAMES = new Set([
  'cards',
  'bignum',
  'cmp',
  'timeline',
  'board',
  'think',
  'warn',
  'sidenote',
  'annotation',
  'replay',
  'figure',
  'clip',
])

const MAX_FORMATTED_ISSUES = 6
const DISCRIMINATORS = ['type', 'kind', 'template', 'formula'] as const
const NUMERIC_STRING = /^-?\d+(\.\d+)?$/

type JsonSchemaNode = {
  type?: string | string[]
  const?: unknown
  enum?: unknown[]
  properties?: Record<string, JsonSchemaNode>
  required?: string[]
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

/** 联合的分支本身还可能是联合（calc-trainer：外层按 type、内层按 formula）——摊平到叶子分支。 */
function flattenBranches(branches: JsonSchemaNode[], root: JsonSchemaNode, depth = 0): JsonSchemaNode[] {
  if (depth > 4) return branches
  return branches.flatMap((branch) => {
    const resolved = resolveRef(branch, root)
    const nested = resolved.anyOf ?? resolved.oneOf
    if (nested && nested.length > 0 && !resolved.properties) return flattenBranches(nested, root, depth + 1)
    return [branch]
  })
}

function pickBestObjectBranch(
  value: Record<string, unknown>,
  branches: JsonSchemaNode[],
  root: JsonSchemaNode,
): JsonSchemaNode | null {
  const objectBranches = flattenBranches(branches, root)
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
    // 必填且允许 null 的字段缺键 → 补 null：schema 自己说了 null 合法，补上零信息损失；
    // 拒绝只会让模型重写整份入参（生产实案：重写时又把别的字段改坏，三连拒挂节）。
    for (const [key, propSchema] of Object.entries(props)) {
      if (key in value || !node.required?.includes(key)) continue
      if (!branchAllowsType(propSchema, root, 'null')) continue
      out[key] = null
      changed = true
      state.coerced = true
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

function allowedValuesFor(branches: ZodIssueLike[][], key: string): unknown[] {
  const out: unknown[] = []
  const seen = new Set<string>()
  for (const branch of branches) {
    for (const issue of branch) {
      if (issue.path?.length === 1 && issue.path[0] === key && issue.code === 'invalid_value') {
        for (const v of issue.values ?? []) {
          const token = JSON.stringify(v)
          if (seen.has(token)) continue
          seen.add(token)
          out.push(v)
        }
      }
    }
  }
  return out
}

function allowedTextOf(values: unknown[]): string {
  return values.map((v) => JSON.stringify(v)).join(' / ')
}

function allowedScalarsOf(values: unknown[]): (string | number | boolean)[] {
  return values.filter(
    (v): v is string | number | boolean =>
      typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean',
  )
}

type PickedUnion =
  | {
      custom: {
        path: PropertyKey[]
        message: string
        code: SchemaErrorCode
        allowed?: (string | number | boolean)[]
        hint?: string
      }
    }
  | { issues: { path: PropertyKey[]; issue: ZodIssueLike }[] }

function pickUnionIssues(
  issue: ZodIssueLike,
  prefix: readonly PropertyKey[],
  rawInput: unknown,
): PickedUnion {
  const branches = issue.errors ?? []
  const actual = valueAt(rawInput, prefix)
  if (branches.length === 0) {
    // zod/v4 判别联合「无匹配判别值」：errors 为空，合法值只能回看工具 schema。
    const key = String(prefix[prefix.length - 1] ?? '')
    return {
      custom: {
        path: [...prefix],
        code: 'invalid_enum',
        message: `取值不合法（${key} 只能是工具 schema 里列出的值之一），实际收到 ${briefValue(actual)}`,
        hint: '从工具 schema 列出的取值里选一个，不要自造',
      },
    }
  }
  if (!isPlainObject(actual)) {
    return {
      custom: {
        path: [...prefix],
        code: 'wrong_type',
        message: `应为 JSON 对象 {...}，实际收到 ${briefValue(actual)}`,
      },
    }
  }

  // 优先匹配 type / kind / template / formula 均未报错的分支（精准定位模型实际填写的那一种）。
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
    return { issues: best.map((sub) => ({ path: [...prefix, ...(sub.path ?? [])], issue: sub })) }
  }

  // 如果 kind 匹配但 template 错（如 diagram 写了未知模板），直接列举合法 template。
  const kindMatched = branches.filter((branch) => !hasFieldMismatch(branch, 'kind'))
  if (kindMatched.length > 0 && kindMatched.every((branch) => hasFieldMismatch(branch, 'template'))) {
    const allowed = allowedValuesFor(kindMatched, 'template')
    if (allowed.length > 0) {
      const actualTemplate = actual.template
      const dslBlockNote =
        typeof actualTemplate === 'string' && DSL_BLOCK_NAMES.has(actualTemplate)
          ? `——${JSON.stringify(actualTemplate)} 是正文 DSL 容器块名，不是图示 template`
          : ''
      return {
        custom: {
          path: [...prefix, 'template'],
          code: 'invalid_enum',
          allowed: allowedScalarsOf(allowed),
          hint: 'template 只能取这组值之一；正文 DSL 块名（如 cmp）不是 template',
          message: `取值只能是 ${allowedTextOf(allowed)}，实际收到 ${briefValue(actualTemplate)}${dslBlockNote}`,
        },
      }
    }
  }

  for (const key of DISCRIMINATORS) {
    const allowed = allowedValuesFor(branches, key)
    if (allowed.length > 0) {
      return {
        custom: {
          path: [...prefix, key],
          code: 'invalid_enum',
          allowed: allowedScalarsOf(allowed),
          hint: '从允许值中选一个，不要自造',
          message: `取值只能是 ${allowedTextOf(allowed)}，实际收到 ${briefValue(actual[key])}`,
        },
      }
    }
  }

  const shortest = [...branches].sort((a, b) => a.length - b.length)[0] ?? []
  return { issues: shortest.map((sub) => ({ path: [...prefix, ...(sub.path ?? [])], issue: sub })) }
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
): LeafDiagnosis {
  const actual = valueAt(rawInput, fullPath)
  const lastKey = fullPath[fullPath.length - 1]
  const secHintNote = lastKey === 'secHint' ? '（secHint 单位为秒，非毫秒，且须为非负整数）' : ''

  if (issue.code === 'custom' && issue.message) {
    return { text: issue.message, code: 'rule_violation' }
  }

  if (issue.code === 'invalid_type') {
    const allowsNull = issue.expected !== 'null' && schemaAllowsNullAt(rootSchema, fullPath, rawInput)
    const expectedText = allowsNull ? `${typeLabel(issue.expected)}或 null` : typeLabel(issue.expected)
    if (actual === undefined) {
      return { text: `缺少必填字段（应为${expectedText}）${secHintNote}`, code: 'missing_required' }
    }
    if (issue.expected === 'array' && isPlainObject(actual) && Array.isArray(actual.item)) {
      return {
        text: '应为 JSON 数组 [...]，收到 {"item":[...]}——请直接写数组 [...]，不要包一层 {"item":...}',
        code: 'array_wrapped',
        hint: '直接写数组 [...]，不要包一层 {"item":...}',
      }
    }
    if (issue.expected === 'boolean' && typeof actual === 'string') {
      return {
        text: `应为 JSON 布尔值 true/false，收到字符串 ${briefValue(actual)}——请去掉引号`,
        code: 'stringified_scalar',
        hint: '布尔值直接写 true/false，不加引号',
      }
    }
    if ((issue.expected === 'number' || issue.expected === 'int') && typeof actual === 'string') {
      return {
        text: `应为数字，收到字符串 ${briefValue(actual)}——请去掉引号${secHintNote}`,
        code: 'stringified_scalar',
        hint: '数字直接写数字，不加引号',
      }
    }
    return {
      text: `应为${expectedText}，实际收到 ${briefValue(actual)}${secHintNote}`,
      code: 'wrong_type',
    }
  }

  if (issue.code === 'invalid_value') {
    const values = issue.values ?? []
    if (values.length > 0 && values.every((v) => typeof v === 'boolean') && typeof actual === 'string') {
      return {
        text: `应为 JSON 布尔值 ${values.join('/')}，收到字符串 ${briefValue(actual)}——请去掉引号`,
        code: 'stringified_scalar',
        allowed: values as boolean[],
        hint: '布尔值直接写 true/false，不加引号',
      }
    }
    if (values.length === 1) {
      return {
        text: `应为 ${JSON.stringify(values[0])}，实际收到 ${briefValue(actual)}`,
        code: 'invalid_enum',
        allowed: allowedScalarsOf(values),
      }
    }
    if (values.length > 1) {
      return {
        text: `取值只能是 ${allowedTextOf(values)}，实际收到 ${briefValue(actual)}`,
        code: 'invalid_enum',
        allowed: allowedScalarsOf(values),
        hint: '从允许值中选一个，不要自造',
      }
    }
  }

  if (issue.code === 'unrecognized_keys') {
    const keys = issue.keys ?? []
    return {
      text: `包含未定义字段 ${keys.join('、')}（请删去）`,
      code: 'unrecognized_keys',
      hint: '删去未定义字段，字段名以工具 schema 为准',
    }
  }

  if (issue.code === 'too_small') {
    if (issue.origin === 'array') {
      return { text: `数组至少需要 ${issue.minimum} 项`, code: 'too_small', hint: `补足到至少 ${issue.minimum} 项` }
    }
    if (issue.origin === 'string') {
      return { text: `文本长度至少 ${issue.minimum} 字`, code: 'too_small', hint: `补足到至少 ${issue.minimum} 字` }
    }
    return { text: `数值不得小于 ${issue.minimum}${secHintNote}`, code: 'too_small' }
  }

  if (issue.code === 'too_big') {
    if (issue.origin === 'array') {
      return { text: `数组最多允许 ${issue.maximum} 项`, code: 'too_big', hint: `精简到最多 ${issue.maximum} 项` }
    }
    if (issue.origin === 'string') {
      return { text: `文本长度最多 ${issue.maximum} 字`, code: 'too_big', hint: `压缩到最多 ${issue.maximum} 字` }
    }
    return { text: `数值不得大于 ${issue.maximum}${secHintNote}`, code: 'too_big' }
  }

  if (issue.code === 'invalid_format') {
    const pattern = issue.pattern ?? ''
    if (pattern.includes('^su_')) {
      return {
        text: `应为真实素材单元 id（格式 su_ 加 16 位十六进制，原样复制 search_source_units 返回的 id，不要增删字符），实际收到 ${briefValue(actual)}`,
        code: 'invalid_format',
        hint: '原样复制 search_source_units 返回的 id，不增删字符',
      }
    }
    if (pattern.includes('^fig_')) {
      return {
        text: `应为本节已落库图示 id（格式 fig_ 加 16 位十六进制，先调 list_figures 获取），实际收到 ${briefValue(actual)}`,
        code: 'invalid_format',
        hint: '先调 list_figures 获取已落库图示 id',
      }
    }
    if (pattern.includes('\\d{4}-\\d{2}-\\d{2}')) {
      return {
        text: `日期格式应为 YYYY-MM-DD，实际收到 ${briefValue(actual)}`,
        code: 'invalid_format',
        hint: '日期写成 YYYY-MM-DD（如 2024-03-01）',
      }
    }
    if (pattern.includes('\\d{6}')) {
      return {
        text: `股票代码应为 6 位数字，实际收到 ${briefValue(actual)}`,
        code: 'invalid_format',
        hint: '股票代码写成 6 位数字字符串（如 "600519"）',
      }
    }
    return { text: `格式不符合要求，实际收到 ${briefValue(actual)}`, code: 'invalid_format' }
  }

  return { text: `${issue.message ?? '格式不符合要求'}${secHintNote}`, code: 'rule_violation' }
}

function makeIssue(
  diagnosis: {
    path: readonly PropertyKey[]
    code: SchemaErrorCode
    message?: string
    text?: string
    allowed?: (string | number | boolean)[]
    hint?: string
  },
  actual: unknown,
): SchemaIssue {
  const issue: SchemaIssue = {
    code: diagnosis.code,
    path: formatPath(diagnosis.path),
    message: diagnosis.message ?? diagnosis.text ?? '',
    actual,
  }
  if (diagnosis.allowed !== undefined) issue.allowed = diagnosis.allowed
  if (diagnosis.hint !== undefined) issue.hint = diagnosis.hint
  return issue
}

function collectIssues(
  issues: readonly ZodIssueLike[],
  prefix: readonly PropertyKey[],
  rawInput: unknown,
  out: SchemaIssue[],
  rootSchema?: JsonSchemaNode,
  depth = 0,
): void {
  if (depth > 4) return
  for (const issue of issues) {
    const fullPath = [...prefix, ...(issue.path ?? [])]
    if (issue.code === 'invalid_union' && Array.isArray(issue.errors)) {
      const picked = pickUnionIssues(issue, fullPath, rawInput)
      if ('custom' in picked) {
        const custom = picked.custom
        out.push(makeIssue(custom, valueAt(rawInput, custom.path)))
      } else {
        for (const sub of picked.issues) {
          collectIssues(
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
    out.push(makeIssue({ path: fullPath, ...describeLeaf(issue, fullPath, rawInput, rootSchema) }, valueAt(rawInput, fullPath)))
  }
}

/** 收集结构化形状诊断（code / path / allowed / hint 可编程消费：埋点、最近似 id 提示、测试）。 */
export function collectSchemaIssues(
  error: z.ZodError,
  rawInput: unknown,
  schema?: z.ZodType,
): SchemaIssue[] {
  const out: SchemaIssue[] = []
  const rootSchema = schema ? toJsonSchemaCached(schema) : undefined
  collectIssues(error.issues as ZodIssueLike[], [], rawInput, out, rootSchema)
  return out
}

/** 把结构化诊断渲染成模型可直接照改的紧凑中文（去重、上限 6 条、带总数；绝不回显完整入参 JSON）。 */
export function formatSchemaIssues(issues: readonly SchemaIssue[]): string {
  const seen = new Set<string>()
  const unique: SchemaIssue[] = []
  for (const issue of issues) {
    const key = `${issue.code}|${issue.path}|${issue.message}`
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(issue)
  }
  const head = unique.slice(0, MAX_FORMATTED_ISSUES)
  const suffix = unique.length > MAX_FORMATTED_ISSUES ? `（共 ${unique.length} 处格式错误）` : ''
  return `参数格式错误：${head
    .map((issue) => `${issue.path}：${issue.message}${issue.suggestion ? `——是否想写 ${issue.suggestion}？` : ''}`)
    .join('；')}${suffix}`
}

/** 诊断里是否有写错的 su_ 单元 id（调用方据此决定是否取库拿真实 id 候选）。 */
export function needsUnitCandidates(issues: readonly SchemaIssue[]): boolean {
  return issues.some((issue) => isUnitIdFormatIssue(issue))
}

function isUnitIdFormatIssue(issue: SchemaIssue): boolean {
  if (issue.code !== 'invalid_format') return false
  return (
    issue.message.includes('素材单元 id') ||
    (typeof issue.actual === 'string' && /^su_/i.test(issue.actual))
  )
}

/** 给写错的 su_ 单元 id 补最近似候选（纯函数；候选由调用方从库取或测试注入）。 */
export function withNearestUnitIds(
  issues: readonly SchemaIssue[],
  unitIds: readonly string[],
): SchemaIssue[] {
  if (unitIds.length === 0) return [...issues]
  return issues.map((issue) => {
    if (issue.suggestion !== undefined || !isUnitIdFormatIssue(issue)) return issue
    if (typeof issue.actual !== 'string') return issue
    const nearest = nearestId(unitIds, issue.actual)
    return nearest && nearest !== issue.actual ? { ...issue, suggestion: nearest } : issue
  })
}

/** 将 zod/v4 校验错误整理为模型可直接照改的紧凑中文说明（formatSchemaIssues 的便捷入口）。 */
export function formatSchemaError(error: z.ZodError, rawInput: unknown, schema?: z.ZodType): string {
  return formatSchemaIssues(collectSchemaIssues(error, rawInput, schema))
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
