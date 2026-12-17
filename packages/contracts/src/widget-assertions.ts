import { z } from 'zod/v4'
import { GENERATORS } from './widget-data'
import { type WidgetType } from './widget-types'

/**
 * 断言词表与参数形状（arch/06 §8）：**唯一真相源**。
 *
 * 与 `widget-draft.ts`（v4）的关系：这里的参数形状直接进草稿契约，
 * 模型在 write_widgets 的工具 schema 里**看得见**每个断言要什么形状
 * （`cardCount` 是 `{min,max}`、`answerUnique` 是 `true`）——端到端实测踩过：
 * 形状只写在提示词散文里，模型看不见就把 `cardCount` 写成字符串
 * `"3-5"`，服务端复检必然拒绝（与图示 params 同一个病根）。
 *
 * 与 v3 `widgets.ts` 的关系：v3 spec 契约只把断言表当**自由键值对**存
 * （`assertions: z.object({}).passthrough()`），形状由服务端物化时用这份
 * 契约校验——故断言参数形状不需要在 v3 再写一遍（两份定义必然漂移）。
 *
 * 组件白名单放在 `widget-types.ts`（版本中立纯数据），本模块与 v3 契约
 * 都从那里取名单，避免 v3/v4 互相 import 成环。
 */

/** 断言词表（arch/06 §8）：键 = 断言名，值 = 适用组件。 */
export const ASSERTION_TYPES = {
  trendlineTouches: ['kline-annotator'],
  slopeRange: ['kline-annotator'],
  noBreakBelow: ['kline-annotator'],
  answerUnique: ['pattern-quiz', 'mcq-quiz', 'bar-replay-decision'],
  distractorsDistinct: ['pattern-quiz'],
  patternMatchesAnswer: ['pattern-quiz'],
  markersInRange: ['step-reveal'],
  conclusionsNonEmpty: ['step-reveal'],
  examplesRecomputable: ['calc-trainer'],
  paramsInBounds: ['calc-trainer'],
  termsInConcepts: ['mcq-quiz', 'flashcards', 'checklist'],
  cardCount: ['flashcards'],
  itemsNonEmpty: ['checklist'],
  edgeRefsExist: ['timeline-explorer'],
  acyclicPrerequisite: ['timeline-explorer'],
  pairSidesValid: ['image-juxtaposition'],
  captionsGrounded: ['image-juxtaposition'],
  graphAcyclic: ['branching-scenario'],
  allPathsTerminate: ['branching-scenario'],
  optimalPathReachable: ['branching-scenario'],
  feedbackNonEmpty: ['branching-scenario'],
  decisionPointsGrounded: ['bar-replay-decision'],
  revealMonotonic: ['bar-replay-decision'],
  annotationTermsGrounded: ['bar-replay-decision'],
  artifactWithinSize: ['interactive-artifact'],
  artifactNoExternalRefs: ['interactive-artifact'],
  artifactScriptSyntax: ['interactive-artifact'],
} as const satisfies Record<string, readonly WidgetType[]>

export const ASSERTION_NAMES = Object.keys(ASSERTION_TYPES) as readonly (keyof typeof ASSERTION_TYPES)[]
export type AssertionName = (typeof ASSERTION_NAMES)[number]

/**
 * 断言规则的可读文本（单一真相源）：与服务端证明器（assertions.ts）的判定一一对应。
 * assertionsForType 把它挂在每条断言参数形状的 .describe() 上——模型在工具 schema
 * 里直接看得见「这条断言到底查什么」（生产实案 2026-12：markersInRange /
 * examplesRecomputable / optimalPathReachable 的规则只存在于服务端代码，模型
 * 写完才被复检拒绝）。改判定必须先改这里，两边不一致由测试钉住。
 */
export const ASSERTION_RULES = {
  trendlineTouches: '趋势线至少触及 min 根 K 线（容差 0.5×ATR，收盘价落在线 ± 容差内计）；锚点须 0 ≤ startIdx < endIdx ≤ bars−1',
  slopeRange: '趋势线斜率角 atan(|Δclose| ÷ (Δidx × ATR)) 的度数须落在 [min, max] 内；锚点须 0 ≤ startIdx < endIdx ≤ bars−1',
  noBreakBelow: '锚点区间 [startIdx, endIdx] 内每根收盘价都不得低于趋势线 − 0.5×ATR（锚点选明显不跌破的区间）；0 ≤ startIdx < endIdx ≤ bars−1',
  answerUnique: 'answerId（或 correct）必须且只能命中一个选项：选项 id/文案互不重复，答案在选项内',
  distractorsDistinct: '各选项 K 线形态归类互不相同，且正确项形态须与题目声明（data.generator/seed/bars）归类一致',
  patternMatchesAnswer: '正确项的实际形态归类必须等于本断言声明的 generator 名',
  markersInRange: '每步 0 ≤ fromIdx ≤ toIdx ≤ bars−1；后一步的 fromIdx 必须大于前一步的 toIdx（窗口单调不重叠）；markers[].idx 必须落在本步 fromIdx~toIdx 内',
  conclusionsNonEmpty: '每步 conclusion 与 finalConclusion 均非空',
  examplesRecomputable: 'examples[].inputs 必须满足公式参数域与跨字段约束，且 answer 必须等于公式复算结果（容差 tolerance 或 max(1e-6×|answer|, 1e-9)）',
  paramsInBounds: '顶层 inputs 与每个 examples[].inputs 的键只能取公式参数名，值须落在参数域且满足跨字段约束（如 entryPrice > stopPrice）',
  termsInConcepts: 'conceptRefs / conceptRef 必须与课程概念表（name 或别名）全词匹配',
  cardCount: '卡片数须落在 [min, max] 内（默认 3~20）',
  itemsNonEmpty: '清单至少 3 条，每条非空且 ≤200 字',
  edgeRefsExist: '节点与边的概念引用都必须在课程概念表内，且边的两端都在本组件 nodes 列表内',
  acyclicPrerequisite: 'kind="prerequisite" 的边构成的有向图不得有环（related 边不参与）',
  pairSidesValid: 'figureId 必须在本节已落库图示集内；生成器参数 bars 20~120、0 ≤ seed < 2³¹',
  captionsGrounded: '两侧 caption 均非空',
  graphAcyclic: 'nodes[].options[].next 只能指向本课件已定义节点 id 或 JSON null，且决策图无环',
  allPathsTerminate: 'entryId 在节点列表内，从入口可达的每个节点都能走到含 next 为 JSON null 选项的终点',
  optimalPathReachable: 'optimalPath[0] 必须等于 entryId；相邻节点 from→to 之间 from 必须有 next 等于 to 的选项；最后节点必须有 next 为 JSON null 的终点选项',
  feedbackNonEmpty: '每个节点的每个选项 feedback 均非空',
  decisionPointsGrounded: 'annotations / decisions 的 unitId 必须存在、atMs 落在该单元 startMs~endMs 内、日期落在案例窗内且是案例股真实交易日',
  revealMonotonic: '各判断点 atDate 必须严格递增；每个判断点之后都要有日期不早于它的标注可揭晓',
  annotationTermsGrounded: '标注 label 与判断点 revealText 均非空',
  artifactWithinSize: 'HTML 体积（UTF-8 字节）不超过上限',
  artifactNoExternalRefs: 'HTML 不得外联、动态执行、访问存储/宿主或自导航',
  artifactScriptSyntax: '全部 <script> 正文必须可编译',
} satisfies Record<AssertionName, string>

/** 每类组件的必带断言（arch/06 §9 表）；缺失即判不过。 */
export const REQUIRED_ASSERTIONS = {
  'kline-annotator': ['trendlineTouches', 'slopeRange', 'noBreakBelow'],
  'pattern-quiz': ['answerUnique', 'distractorsDistinct'],
  'mcq-quiz': ['answerUnique', 'termsInConcepts'],
  'step-reveal': ['markersInRange', 'conclusionsNonEmpty'],
  'calc-trainer': ['examplesRecomputable', 'paramsInBounds'],
  flashcards: ['termsInConcepts', 'cardCount'],
  checklist: ['itemsNonEmpty'],
  'timeline-explorer': ['edgeRefsExist', 'acyclicPrerequisite'],
  'image-juxtaposition': ['pairSidesValid', 'captionsGrounded'],
  'branching-scenario': ['graphAcyclic', 'allPathsTerminate', 'optimalPathReachable', 'feedbackNonEmpty'],
  'bar-replay-decision': ['answerUnique', 'decisionPointsGrounded', 'revealMonotonic', 'annotationTermsGrounded'],
  'interactive-artifact': ['artifactWithinSize', 'artifactNoExternalRefs', 'artifactScriptSyntax'],
} as const satisfies Record<WidgetType, readonly AssertionName[]>

/**
 * 断言参数表：键 = 断言名，值 = 参数形状（arch/06 §8 参数列）。
 * 布尔型断言写 true；带参断言写对象。未知断言名在此被拒（strict）。
 */
export const assertionParams = z.strictObject({
  trendlineTouches: z.strictObject({ min: z.number().int().min(0) }).optional(),
  slopeRange: z.strictObject({ min: z.number(), max: z.number() }).optional(),
  noBreakBelow: z.literal(true).optional(),
  answerUnique: z.literal(true).optional(),
  distractorsDistinct: z.literal(true).optional(),
  patternMatchesAnswer: z.enum(GENERATORS).optional(),
  markersInRange: z.literal(true).optional(),
  conclusionsNonEmpty: z.literal(true).optional(),
  examplesRecomputable: z.literal(true).optional(),
  paramsInBounds: z.literal(true).optional(),
  termsInConcepts: z.literal(true).optional(),
  cardCount: z.strictObject({ min: z.number().int().min(0), max: z.number().int().min(0) }).optional(),
  itemsNonEmpty: z.literal(true).optional(),
  edgeRefsExist: z.literal(true).optional(),
  acyclicPrerequisite: z.literal(true).optional(),
  pairSidesValid: z.literal(true).optional(),
  captionsGrounded: z.literal(true).optional(),
  graphAcyclic: z.literal(true).optional(),
  allPathsTerminate: z.literal(true).optional(),
  optimalPathReachable: z.literal(true).optional(),
  feedbackNonEmpty: z.literal(true).optional(),
  decisionPointsGrounded: z.literal(true).optional(),
  revealMonotonic: z.literal(true).optional(),
  annotationTermsGrounded: z.literal(true).optional(),
  artifactWithinSize: z.literal(true).optional(),
  artifactNoExternalRefs: z.literal(true).optional(),
  artifactScriptSyntax: z.literal(true).optional(),
})
export type AssertionParams = z.infer<typeof assertionParams>

/** 断言名 → 参数形状（取单条时用）。 */
export function assertionParamShape(name: string): z.ZodType | null {
  const shapes = assertionParams.shape as Record<string, z.ZodType | undefined>
  return shapes[name] ?? null
}

/** 某组件适用的断言名（由「断言 → 适用组件」表反推）。 */
export function applicableAssertions(type: WidgetType): AssertionName[] {
  return (Object.entries(ASSERTION_TYPES) as [AssertionName, readonly WidgetType[]][])
    .filter(([, types]) => types.includes(type))
    .map(([name]) => name)
}

/**
 * 某组件的断言表形状：只含该组件适用的断言，键的参数形状照上表。
 * 草稿契约用它——模型看得见「这一类课件能声明哪些断言、各要什么形状」。
 */
export function assertionsForType(type: WidgetType): z.ZodType {
  const shape: Record<string, z.ZodType> = {}
  for (const name of applicableAssertions(type)) {
    const param = assertionParamShape(name)
    if (param) shape[name] = param.optional().describe(ASSERTION_RULES[name])
  }
  return z.strictObject(shape)
}
