import { z } from 'zod'
import { ARTIFACT_MAX_BYTES } from './artifact'
import { idShape } from './ids'
import { klineBar } from './market'
import { CALC_FORMULAS, GENERATORS, GENERATOR_BARS_MAX, GENERATOR_BARS_MIN, GENERATOR_SEED_MAX } from './widget-data'
import { REQUIRED_ASSERTIONS } from './widget-assertions'
import { WIDGET_TYPES, type WidgetType } from './widget-types'

/**
 * 交互课件契约（arch/06 §7–§9）：12 类组件白名单 + 断言词表 +
 * spec 包络。冻结契约——改破坏性字段必须升 specVersion 并同步渲染器；
 * **纯增量**的新类型（如 interactive-artifact）不升：旧端遇未知 type 走既有兜底。
 *
 * 铁律三条在此落成结构：课件是 spec（数据）不是代码；图表数值不由模型生成
 * （bars 由服务端按 generator+seed 合成，见 widget-data.ts）；断言必带且必被
 * 程序证明（证明器在 apps/cloud/src/server/content/widgets/assertions.ts）。
 * interactive-artifact（轨道 B）是唯一的受控例外：spec 里存的是模型写的
 * 单文件 HTML，但只在零信任沙箱里运行、落库前过静态安检与语法校验（artifact.ts）。
 *
 * 断言**词表与参数形状**在 `widget-assertions.ts`（v4）——那是模型看得见的
 * 形状，也是服务端复检用的形状；本文件只把断言表当自由键值对存。
 */

export const WIDGET_SPEC_VERSION = 1

/** 组件白名单的 v3 包装（名单本身在 widget-types.ts，版本中立）。 */
export const widgetType = z.enum(WIDGET_TYPES)

// ---------------------------------------------------------------- 通用片段

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const text = z.string().min(1).max(2000)
const label = z.string().min(1).max(200)
/** 清单条目：上限 200 字（断言 itemsNonEmpty 的判据，契约与断言同口径）。 */
const itemText = z.string().min(1).max(200)
const generatorSeed = z.number().int().min(0).max(GENERATOR_SEED_MAX - 1)
/** K 线根数（生成器参数域 20–120）。 */
const generatorBars = z.number().int().min(GENERATOR_BARS_MIN).max(GENERATOR_BARS_MAX)

/**
 * 生成器数据块：generator + seed + bars（**根数**，不是 K 线数组）。
 * 铁律「图表数值不由模型生成」：spec 只存生成参数，数值由服务端与渲染器
 * 各自按 (generator, seed, bars) 用**同一份**实现复算（契约包 widget-data.ts），
 * 故 spec 不落数值、可重放、跨端逐字节一致。
 */
const generatorData = z
  .object({
    generator: z.enum(GENERATORS),
    seed: generatorSeed,
    bars: generatorBars,
  })
  .strict()

/** spec 包络（arch/06 §9）：版本 + 引用 + 断言，12 类共用。 */
const specEnvelope = {
  specVersion: z.number().int().min(1),
  /** 证据引用：必须指向存在的 source unit（arch/06 §8「citations ≥1」）。 */
  citations: z.array(z.string().regex(idShape.sourceUnit)).min(1),
  assertions: z.object({}).passthrough(),
}

// ---------------------------------------------------------------- 12 类 spec

const klineAnnotatorSpec = z
  .object({
    type: z.literal('kline-annotator'),
    ...specEnvelope,
    data: generatorData,
    task: text,
    /** 作答后讲解（增量字段，旧 spec 可缺省）：锚点为什么取这里、收盘不破线的含义。 */
    explain: z.string().min(1).max(2000).optional(),
    solution: z
      .object({
        trendline: z
          .object({ startIdx: z.number().int().min(0), endIdx: z.number().int().min(0) })
          .strict(),
      })
      .strict(),
    annotations: z
      .array(
        z
          .object({
            idx: z.number().int().min(0),
            label,
            kind: z.enum(['structure', 'invalidation', 'rhythm']).optional(),
          })
          .strict(),
      )
      .optional(),
  })
  .strict()

const patternQuizSpec = z
  .object({
    type: z.literal('pattern-quiz'),
    ...specEnvelope,
    /** 正确项的图表生成参数（数值由生成器复算，spec 不落 K 线）。 */
    data: generatorData,
    question: text,
    options: z
      .array(
        z
          .object({
            id: z.string().min(1).max(40),
            label,
            /** 未声明时由服务端按「形态互不相同」补齐；声明了就是作者的选择（判不过即回灌）。 */
            generator: z.enum(GENERATORS).optional(),
            seed: generatorSeed.optional(),
            bars: generatorBars.optional(),
            /** 选项解释（增量字段，旧 spec 可缺省）：作答后逐项展示对错依据。 */
            explain: z.string().min(1).max(120).optional(),
          })
          .strict(),
      )
      .min(2)
      .max(4),
    answerId: z.string().min(1).max(40),
  })
  .strict()

const mcqQuizSpec = z
  .object({
    type: z.literal('mcq-quiz'),
    ...specEnvelope,
    question: text,
    options: z
      .array(z.object({ id: z.string().min(1).max(40), label, explain: z.string().min(1).max(120).optional() }).strict())
      .min(2)
      .max(4),
    answerId: z.string().min(1).max(40),
    conceptRefs: z.array(text).min(1),
  })
  .strict()

const stepRevealSpec = z
  .object({
    type: z.literal('step-reveal'),
    ...specEnvelope,
    data: generatorData,
    steps: z
      .array(
        z
          .object({
            title: label,
            fromIdx: z.number().int().min(0),
            toIdx: z.number().int().min(0),
            markers: z
              .array(
                z
                  .object({ idx: z.number().int().min(0), price: z.number().optional(), label: label.optional() })
                  .strict(),
              )
              .optional(),
            conclusion: text,
          })
          .strict(),
      )
      .min(2)
      .max(6),
    finalConclusion: text,
  })
  .strict()

const calcTrainerSpec = z
  .object({
    type: z.literal('calc-trainer'),
    ...specEnvelope,
    formula: z.enum(CALC_FORMULAS),
    inputs: z.record(z.string(), z.number()),
    examples: z
      .array(
        z.object({ inputs: z.record(z.string(), z.number()), answer: z.number() }).strict(),
      )
      .min(1)
      .max(10),
    /** 相对容差（默认 1e-6）。 */
    tolerance: z.number().positive().optional(),
  })
  .strict()

const flashcardsSpec = z
  .object({
    type: z.literal('flashcards'),
    ...specEnvelope,
    cards: z
      .array(z.object({ front: text, back: text, conceptRef: text }).strict())
      .min(3)
      .max(20),
  })
  .strict()

const checklistSpec = z
  .object({
    type: z.literal('checklist'),
    ...specEnvelope,
    title: text,
    items: z.array(z.object({ text: itemText, conceptRef: text.optional() }).strict()).min(3).max(10),
  })
  .strict()

const timelineExplorerSpec = z
  .object({
    type: z.literal('timeline-explorer'),
    ...specEnvelope,
    nodes: z.array(z.object({ conceptRef: text }).strict()).min(1),
    edges: z
      .array(
        z.object({ from: text, to: text, kind: z.enum(['prerequisite', 'related']) }).strict(),
      )
      .min(1),
  })
  .strict()

const juxtaposeSide = z.union([
  z.object({ figureId: z.string().regex(idShape.figure) }).strict(),
  generatorData,
])

const imageJuxtapositionSpec = z
  .object({
    type: z.literal('image-juxtaposition'),
    ...specEnvelope,
    left: juxtaposeSide,
    right: juxtaposeSide,
    labels: z.object({ left: label, right: label }).strict(),
    captions: z.object({ left: text, right: text }).strict(),
  })
  .strict()

const branchingScenarioSpec = z
  .object({
    type: z.literal('branching-scenario'),
    ...specEnvelope,
    scenario: text,
    nodes: z
      .array(
        z
          .object({
            id: z.string().min(1).max(40),
            prompt: text,
            options: z
              .array(
                z
                  .object({ label: text, next: z.string().min(1).max(40).nullable(), feedback: text })
                  .strict(),
              )
              .min(1)
              .max(4),
          })
          .strict(),
      )
      .min(2),
    entryId: z.string().min(1).max(40),
    optimalPath: z.array(z.string().min(1).max(40)).min(1),
  })
  .strict()

const barReplayDecisionSpec = z
  .object({
    type: z.literal('bar-replay-decision'),
    ...specEnvelope,
    /** 案例股代码——正文 :::replay 按此定位课件（arch/06 §2.2）。 */
    code: z.string().regex(/^\d{6}$/),
    window: z.object({ from: isoDate, to: isoDate }).strict(),
    period: z.enum(['1d', '1w']).optional(),
    /** 回放图叠加均线 MA5/10/60（增量字段，旧 spec 可缺省）。 */
    ma: z.boolean().optional(),
    overlays: z.array(z.object({ atDate: isoDate, label }).strict()).optional(),
    annotations: z
      .array(
        z
          .object({
            unitId: z.string().regex(idShape.sourceUnit),
            atMs: z.number().int().min(0),
            kind: z.enum(['structure', 'invalidation', 'rhythm']),
            d: isoDate,
            label,
          })
          .strict(),
      )
      .min(1),
    decisions: z
      .array(
        z
          .object({
            atDate: isoDate,
            question: text,
            options: z
              .array(z.object({ label: text, explain: z.string().min(1).max(120).optional() }).strict())
              .min(2)
              .max(4),
            /** 正确选项的文案（options 只有 label，没有 id）。 */
            correct: text,
            revealText: text,
            unitId: z.string().regex(idShape.sourceUnit),
            atMs: z.number().int().min(0),
          })
          .strict(),
      )
      .min(1),
  })
  .strict()

/**
 * 生成式互动实验（轨道 B，arch/06 §7.1 / §11.1）：单文件 HTML/CSS/SVG/JS，
 * 只在 `sandbox="allow-scripts"` + 严格 CSP 的 iframe 里运行。html 不是模型
 * 工具入参——由创意槽位按实验脚本（brief）生成，服务端安检 + 语法校验后
 * 才进这里。字符数上限只是粗界，字节数由断言 artifactWithinSize 精确把关。
 */
const interactiveArtifactSpec = z
  .object({
    type: z.literal('interactive-artifact'),
    ...specEnvelope,
    /** 覆盖键：同节同 key 覆盖写（落 widget_specs.code 列，arch/06 §12）。 */
    key: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
    title: z.string().min(1).max(40),
    html: z.string().min(1).max(ARTIFACT_MAX_BYTES),
    /** 实验引用的真实案例股（行情经 __COURSEWARE__ 只读桥注入沙箱；模型绝不手编股价）。 */
    stockCodes: z.array(z.string().regex(/^\d{6}$/)).max(3).optional(),
  })
  .strict()

/** 12 类 spec 的判别联合（按 type 判别）。 */
export const widgetSpec = z.discriminatedUnion('type', [
  klineAnnotatorSpec,
  patternQuizSpec,
  mcqQuizSpec,
  stepRevealSpec,
  calcTrainerSpec,
  flashcardsSpec,
  checklistSpec,
  timelineExplorerSpec,
  imageJuxtapositionSpec,
  branchingScenarioSpec,
  barReplayDecisionSpec,
  interactiveArtifactSpec,
])
export type WidgetSpec = z.infer<typeof widgetSpec>

/** 必带断言缺哪些（空数组 = 齐了）。 */
export function missingRequiredAssertions(spec: { type: WidgetType; assertions: Record<string, unknown> }): string[] {
  return REQUIRED_ASSERTIONS[spec.type].filter((name) => !(name in spec.assertions))
}

// ---------------------------------------------------------------- 校验问题与视图

export const widgetErrorCode = z.enum([
  'widget_spec_invalid',
  'assertion_missing',
  'assertion_not_applicable',
  'assertion_unproven',
  'citation_unknown',
  'generator_invalid',
  'artifact_stock_unknown',
  'artifact_quota_exceeded',
])
export type WidgetErrorCode = z.infer<typeof widgetErrorCode>

export const widgetIssue = z.object({
  code: widgetErrorCode,
  message: z.string().min(1),
  /** 失败断言名（断言类问题必带）。 */
  assertion: z.string().optional(),
  /** 可据以改写的具体数字/依据。 */
  detail: z.string().optional(),
})
export type WidgetIssue = z.infer<typeof widgetIssue>

export const widgetAssertionView = z.object({
  name: z.string().min(1),
  status: z.enum(['pass', 'fail']),
  detail: z.string(),
})
export type WidgetAssertionView = z.infer<typeof widgetAssertionView>

/** 课件视图（管理台预览 / 学员端共用）。 */
export const widgetView = z.object({
  id: z.string().regex(idShape.widget),
  /** 课程内大纲展示号（如 '1-1'）。 */
  sectionId: z.string().min(1),
  type: widgetType,
  /** bar-replay-decision 存 6 位股票代码（正文 :::replay 按此定位）；interactive-artifact 存覆盖键 key；其余为 null。 */
  code: z.string().nullable(),
  specVersion: z.number().int().min(1),
  /** 内容版本：覆盖写时递增（widgetId 不变，arch/06 §12）。 */
  version: z.number().int().min(1),
  spec: widgetSpec,
  /** 断言证明记录（arch/06 §11：只记程序证明，不记学员作答）。 */
  assertions: z.array(widgetAssertionView),
  citations: z.array(z.string()),
  /**
   * 回放课件的真实行情（arch/06 §9：bars 不入 spec，由宿主按 §5 取——
   * 随行情回填漂移的是行情，不是课件）。仅 bar-replay-decision 有。
   */
  bars: z.array(klineBar).optional(),
  /**
   * 互动实验引用的真实案例股行情（按 spec.stockCodes 取，经 __COURSEWARE__
   * 只读桥注入沙箱）。仅 interactive-artifact 有。
   */
  stockBars: z
    .array(z.object({ code: z.string().regex(/^\d{6}$/), name: z.string().min(1).optional(), bars: z.array(klineBar) }).strict())
    .optional(),
})
export type WidgetView = z.infer<typeof widgetView>

export const widgetListResponse = z.object({ widgets: z.array(widgetView) })
export type WidgetListResponse = z.infer<typeof widgetListResponse>
