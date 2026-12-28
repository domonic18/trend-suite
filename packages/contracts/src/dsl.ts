import { z } from 'zod'

/**
 * 教材正文 DSL（arch/06 §2 口径）：Markdown 子集 + `:::` 容器块 + `[[…]]` 内联锚。
 * dslVersion 只增不减；解析器/校验器/渲染器三端共用本文件的形状与常量。
 */

export const DSL_VERSION = 3

/** v1 基础块（arch/06 §2.1）。 */
export const V1_DIRECTIVES = [
  'cards',
  'think',
  'sidenote',
  'warn',
  'board',
  'bignum',
  'cmp',
  'timeline',
  'figure',
  'clip',
] as const

/** v2 溯源块（依赖回放课件，迭代 7 启用）：v1 版本正文见到即拒。 */
export const V2_DIRECTIVES = ['annotation', 'replay'] as const

/** v3 富内容块（内联互动实验 / 富 HTML 课件，arch/06 §2.5）：v2 及以下正文见到即拒。 */
export const V3_DIRECTIVES = ['lab'] as const

export type V1Directive = (typeof V1_DIRECTIVES)[number]
export type V2Directive = (typeof V2_DIRECTIVES)[number]
export type V3Directive = (typeof V3_DIRECTIVES)[number]

/** 指令的最低 DSL 版本（版本只增不减，v1 指令全版本可用）。 */
export const DIRECTIVE_MIN_VERSION: Record<string, number> = {
  ...Object.fromEntries(V1_DIRECTIVES.map((name) => [name, 1])),
  ...Object.fromEntries(V2_DIRECTIVES.map((name) => [name, 2])),
  ...Object.fromEntries(V3_DIRECTIVES.map((name) => [name, 3])),
}

/** 某指令在某版本是否可用（渲染器与校验器共用同一份版本门禁）。 */
export function directiveAllowedInVersion(directive: string, version: number): boolean {
  const min = DIRECTIVE_MIN_VERSION[directive]
  return min !== undefined && version >= min
}

export type ClipWindow = {
  fromMs: number
  toMs: number
  /** 为 true 时表示 from/to 原值按毫秒容错换算而来（供观测提示）。 */
  normalizedFromMs: boolean
}

function parseNonNegInt(raw: string | undefined): number | null {
  if (raw === undefined || raw.trim() === '') return null
  const num = Number(raw)
  return Number.isInteger(num) && num >= 0 ? num : null
}

/**
 * 解析 :::clip 的时间窗（arch/06 §2.1）：服务端校验器与浏览器渲染器共用，
 * 优先认 fromMs/toMs（毫秒），兼容 from/to（秒），并在 from/to 写进毫秒值
 * （秒×1000 落出单元窗且原值 to>=1000 完整落入单元毫秒窗）时自动归位。
 */
export function resolveClipWindow(
  attrs: Record<string, string>,
  unit?: { startMs: number; endMs: number } | null,
): ClipWindow | null {
  if (attrs.fromMs !== undefined || attrs.toMs !== undefined) {
    const fromMs = parseNonNegInt(attrs.fromMs)
    const toMs = parseNonNegInt(attrs.toMs)
    if (fromMs === null || toMs === null || fromMs >= toMs) return null
    return { fromMs, toMs, normalizedFromMs: false }
  }
  const from = parseNonNegInt(attrs.from)
  const to = parseNonNegInt(attrs.to)
  if (from === null || to === null || from >= to) return null
  const asSecFromMs = from * 1000
  const asSecToMs = to * 1000
  if (
    unit &&
    (asSecFromMs < unit.startMs || asSecToMs > unit.endMs) &&
    to >= 1000 &&
    from >= unit.startMs &&
    to <= unit.endMs
  ) {
    return { fromMs: from, toMs: to, normalizedFromMs: true }
  }
  return { fromMs: asSecFromMs, toMs: asSecToMs, normalizedFromMs: false }
}

/** DSL 层每节配额（arch/06 §2.1），超出 `409 *_quota_exceeded`。 */
export const dslQuotas = { think: 3, sidenote: 16, cards: 4, figure: 8, clip: 3, lab: 4 } as const

/** 图示层配额（arch/05 §8）。 */
export const figureQuotas = { keyframe: 6, diagram: 4, svg: 4 } as const
export const generatedChapterMax = 3
export const generatedCourseMax = 24

/**
 * 编辑器样式扩展（教师轻量编辑专用，arch/06 §2.0；不进生产 Agent 提示词、不升 dslVersion）：
 * 行内 `[文字]{c=blue s=lg u}` 的键表与段落属性行 `{align=…}` 的取值表。
 * 正则与解析在 packages/dsl（dsl-styles.ts），散文段展开同包（prose-blocks.ts）。
 */
export const DSL_SPAN_COLORS = ['ink', 'blue', 'green', 'orange'] as const
export const DSL_SPAN_SIZES = ['sm', 'md', 'lg', 'xl'] as const
export const DSL_ALIGNS = ['left', 'center', 'right'] as const
export type DslSpanColor = (typeof DSL_SPAN_COLORS)[number]
export type DslSpanSize = (typeof DSL_SPAN_SIZES)[number]
export type DslAlign = (typeof DSL_ALIGNS)[number]

/**
 * JSON 容器块 body 的宽松解析（arch/06 §2.1）：标准 JSON.parse 优先，失败时
 * 只剔除「字符串之外的尾逗号」再试一次——多行 JSON 本就支持，尾逗号是模型手写
 * JSON 最常见的无害笔误。校验器与渲染器共用本函数，两边判过/渲得出的口径一致。
 */
export function parseJsonLenient(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch (err) {
    const relaxed = stripTrailingCommas(text)
    if (relaxed === text) throw err
    return JSON.parse(relaxed)
  }
}

function stripTrailingCommas(text: string): string {
  let out = ''
  let inString = false
  let escaped = false
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!
    if (inString) {
      out += ch
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') {
      inString = true
      out += ch
      continue
    }
    if (ch === ',') {
      let next = i + 1
      while (next < text.length && /\s/.test(text[next]!)) next += 1
      if (text[next] === '}' || text[next] === ']') continue
    }
    out += ch
  }
  return out
}

/** 内联锚：`[[unit:su_xxx|原片 02:14]]` / `[[stock:600519|贵州茅台]]`。 */
export const dslInlineAnchor = z.object({
  kind: z.enum(['unit', 'stock']),
  ref: z.string().min(1),
  label: z.string().min(1),
  line: z.number().int().min(1),
})
export type DslInlineAnchor = z.infer<typeof dslInlineAnchor>

/** 容器块：指令 + 属性 + body 原文 + 起始行（issue 定位与预览下划线用）。 */
export const dslBlock = z.object({
  directive: z.string().min(1),
  attrs: z.record(z.string(), z.string()),
  body: z.string(),
  line: z.number().int().min(1),
  /** 开块行除指令与属性定义之外的原文：JSON/正文误写在指令行时非空（校验器据此给出可操作诊断）。 */
  openTail: z.string().optional(),
})
export type DslBlock = z.infer<typeof dslBlock>

/** 解析产物：正文 = 散文段与容器块的平铺序列。 */
export const dslSegment = z.union([
  z.object({ type: z.literal('prose'), text: z.string(), line: z.number().int().min(1) }),
  z.object({ type: z.literal('block'), block: dslBlock }),
])
export type DslSegment = z.infer<typeof dslSegment>

/**
 * JSON 容器块的 body 形状（arch/06 §2.1）：校验器与渲染器共用同一份——
 * 两边各写一套字段名，必然出现「服务端判过、客户端渲染不出」的漂移。
 */
export const dslCardsBody = z.object({
  items: z
    .array(z.object({ num: z.string().optional(), title: z.string(), desc: z.string().optional() }))
    .min(1)
    .max(6),
})
export type DslCardsBody = z.infer<typeof dslCardsBody>

export const dslBignumBody = z.object({
  items: z
    .array(z.object({ label: z.string(), value: z.string(), note: z.string().optional() }))
    .min(1)
    .max(3),
})
export type DslBignumBody = z.infer<typeof dslBignumBody>

export const dslCmpSide = z.object({ head: z.string(), items: z.array(z.string()) })

export const dslCmpBody = z.object({
  title: z.string().optional(),
  left: dslCmpSide,
  right: dslCmpSide,
})
export type DslCmpBody = z.infer<typeof dslCmpBody>

export const dslTimelineBody = z.object({
  events: z
    .array(
      z.object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        title: z.string(),
        desc: z.string().optional(),
      }),
    )
    .min(3)
    .max(8),
})
export type DslTimelineBody = z.infer<typeof dslTimelineBody>

/**
 * v2 溯源块 :::annotation 的 body（arch/06 §2.2）：
 * d = 标注所在的**交易日期**（不是 bar 索引——索引会随回填/裁剪漂移，日期是稳定锚点）、
 * label = 标注说明、quote = 老师原话、glossary = 本条涉及的术语（须 ∈ 概念表）。
 */
export const dslAnnotationBody = z.object({
  d: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  label: z.string().min(1).max(200),
  quote: z.string().min(1).max(2000),
  glossary: z.array(z.string().min(1).max(200)).min(1).max(10),
})
export type DslAnnotationBody = z.infer<typeof dslAnnotationBody>

/** v3 富内容块 :::lab 的属性（arch/06 §2.5）：key 指向本节 interactive-artifact 的 code。 */
export const dslLabAttrs = z.object({
  key: z.string().min(1).max(40),
  caption: z.string().min(1).max(200).optional(),
})
export type DslLabAttrs = z.infer<typeof dslLabAttrs>

export const dslAst = z.object({
  version: z.number().int().min(1),
  segments: z.array(dslSegment),
  anchors: z.array(dslInlineAnchor),
})
export type DslAst = z.infer<typeof dslAst>

/**
 * DSL 校验问题（第 2 层语义校验，arch/06 §2.4）：issue 必须带位置，
 * 术语违例带词与最近似建议——「被拦并说明原因」的载体。
 */
export const dslErrorCode = z.enum([
  'figure_ref_unknown',
  'unit_ref_unknown',
  'unit_anchor_unknown',
  'clip_not_grounded',
  'stock_not_in_list',
  'term_not_in_concepts',
  'annotation_not_grounded',
  'annotation_date_out_of_window',
  'annotation_date_not_trading_day',
  'annotation_term_unknown',
  'replay_widget_unknown',
  'replay_widget_ambiguous',
  'lab_widget_unknown',
  'lab_widget_ambiguous',
  'lab_quota_exceeded',
  'sec_not_grounded',
  'figure_not_grounded',
  'template_not_allowed',
  'params_schema_failed',
  'directive_not_in_version',
  'body_schema_failed',
  'figure_quota_exceeded',
  'keyframe_quota_exceeded',
  'diagram_quota_exceeded',
  'svg_quota_exceeded',
  'svg_not_safe',
  'generated_quota_exceeded',
  'think_quota_exceeded',
  'sidenote_quota_exceeded',
  'cards_quota_exceeded',
  'clip_quota_exceeded',
])

export const dslIssue = z.object({
  code: dslErrorCode,
  message: z.string().min(1),
  line: z.number().int().min(1).nullable(),
  term: z.string().optional(),
  suggestion: z.string().optional(),
})
export type DslIssue = z.infer<typeof dslIssue>
