import { z } from 'zod/v4'
import { ARTIFACT_MAX_BYTES } from './artifact'
import {
  CALC_FORMULAS,
  GENERATORS,
  GENERATOR_BARS_MAX,
  GENERATOR_BARS_MIN,
  GENERATOR_SEED_MAX,
} from './widget-data'
import { assertionsForType } from './widget-assertions'
import type { WidgetType } from './widget-types'

/**
 * 课件**草稿**契约（arch/06 §9，zod/v4 子路径）：生产 agent 交给 write_widgets / write_replay_widget 的形状。
 *
 * 与 `widgets.ts` 的 v3 spec 的关系：**草稿 = spec 去掉 bars**——
 * 铁律「图表数值不由模型生成」，K 线一律由服务端按 generator+seed 合成，
 * 所以草稿里根本没有 bars 这个位置（模型写了也过不了这里的形状关）。
 * 草稿的字段名必须与 v3 spec 逐字一致，服务端物化时做**逐字段显式映射**
 * （编译期就能发现改名漂移），并有一份 fixture 同时过 v4 草稿与 v3 spec 的交叉测试。
 *
 * 用 zod/v4 而非 v3：agent 工具 schema 要喂给 langchain（SP1 结论，v3 实例不被接受）。
 *
 * **断言参数形状也在 schema 里**（`assertionsForType`，形状定义在
 * `widget-assertions.ts`）：模型看得见 `cardCount` 要 `{min,max}`、`answerUnique`
 * 是 `true`，不会把 cardCount 写成字符串 `"3-5"`（端到端实测踩过：形状只写在
 * 提示词散文里，模型看不见就乱填，服务端复检必然拒绝）。断言参数形状的
 * 唯一真相源是 `widget-assertions.ts`，本文件不重复定义。
 */

const text = z.string().min(1).max(2000)
const label = z.string().min(1).max(200)
/** 清单条目：上限 200 字（与 v3 spec 同口径）。 */
const itemText = z.string().min(1).max(200)
const generatorSeed = z.number().int().min(0).max(GENERATOR_SEED_MAX - 1)
const annotationKind = z.enum(['structure', 'invalidation', 'rhythm'])
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

/** 生成器声明：形态 + 种子 + 根数（**不含 K 线数值**，数值由生成器复算）。 */
const generatorData = z.strictObject({
  generator: z.enum(GENERATORS),
  seed: generatorSeed,
  bars: z.number().int().min(GENERATOR_BARS_MIN).max(GENERATOR_BARS_MAX),
})

/**
 * 断言表：草稿层可选（省略时由服务端物化层自动补齐全部必带断言及缺省参数）；
 * 显式传入仍按组件适用断言与参数形状校验（形状定义在 widget-assertions.ts）。
 */
function assertionsOf(type: WidgetType): z.ZodType {
  return assertionsForType(type).optional()
}

/** 包络：12 类共用（arch/06 §9）。 */
const draftEnvelope = {
  specVersion: z.number().int().min(1).optional(),
  citations: z.array(z.string().regex(/^su_[0-9a-f]{16}$/)).min(1),
}

/**
 * 分支情景草稿 + 引用完整性门卫（arch/06 §9）：next / entryId / optimalPath
 * 必须指向本课件 `nodes[].id` 之一（next 另可为 JSON null 表示终点）。
 * 生产实案（2026-12，两节挂起）：模型把终点写成字符串 "null"/"/"——旧形状
 * 只约束「1~40 字符」照常放行，图断言又把悬空引用误报成「决策图有环」，
 * 三次自纠全部脱靶。引用错误必须在形状关当场被拒（不烧复检拒绝预算），
 * 且拒绝文案直接给修法。
 */
const branchingScenarioDraft = z
  .strictObject({
    type: z.literal('branching-scenario'),
    ...draftEnvelope,
    assertions: assertionsOf('branching-scenario'),
    scenario: text,
    nodes: z
      .array(
        z.strictObject({
          id: z.string().min(1).max(40),
          prompt: text,
          options: z
            .array(
              z.strictObject({
                label: text,
                next: z.string().min(1).max(40).nullable(),
                feedback: text,
              }),
            )
            .min(1)
            .max(4),
        }),
      )
      .min(2),
    entryId: z.string().min(1).max(40),
    optimalPath: z.array(z.string().min(1).max(40)).min(1),
  })
  .superRefine((widget, ctx) => {
    const ids = new Set(widget.nodes.map((node) => node.id))
    if (!ids.has(widget.entryId)) {
      ctx.addIssue({
        code: 'custom',
        path: ['entryId'],
        message: `"${widget.entryId}" 不是本课件已定义的节点 id（必须取 nodes 里的 id）`,
      })
    }
    widget.optimalPath.forEach((id, index) => {
      if (!ids.has(id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['optimalPath', index],
          message: `"${id}" 不是本课件已定义的节点 id（必须取 nodes 里的 id）`,
        })
      }
    })
    widget.nodes.forEach((node, ni) => {
      node.options.forEach((option, oi) => {
        if (option.next !== null && !ids.has(option.next)) {
          ctx.addIssue({
            code: 'custom',
            path: ['nodes', ni, 'options', oi, 'next'],
            message: `"${option.next}" 不是本课件已定义的节点 id：next 只能填 nodes 里的 id；走到尽头请写 JSON null（不带引号），不要写 "null"、"/" 等占位字符串`,
          })
        }
      })
    })
  })

export const widgetDraft = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('kline-annotator'),
    ...draftEnvelope,
    assertions: assertionsOf('kline-annotator'),
    data: generatorData,
    task: text,
    solution: z.strictObject({
      trendline: z.strictObject({
        startIdx: z.number().int().min(0),
        endIdx: z.number().int().min(0),
      }),
    }),
    annotations: z
      .array(z.strictObject({ idx: z.number().int().min(0), label, kind: annotationKind.optional() }))
      .optional(),
  }),
  z.strictObject({
    type: z.literal('pattern-quiz'),
    ...draftEnvelope,
    assertions: assertionsOf('pattern-quiz'),
    data: generatorData,
    question: text,
    options: z
      .array(
        z.strictObject({
          id: z.string().min(1).max(40),
          label,
          generator: z.enum(GENERATORS).optional(),
          seed: generatorSeed.optional(),
          bars: z.number().int().min(GENERATOR_BARS_MIN).max(GENERATOR_BARS_MAX).optional(),
        }),
      )
      .min(2)
      .max(4),
    answerId: z.string().min(1).max(40),
  }),
  z.strictObject({
    type: z.literal('mcq-quiz'),
    ...draftEnvelope,
    assertions: assertionsOf('mcq-quiz'),
    question: text,
    options: z.array(z.strictObject({ id: z.string().min(1).max(40), label })).min(2).max(4),
    answerId: z.string().min(1).max(40),
    conceptRefs: z.array(text).min(1),
  }),
  z.strictObject({
    type: z.literal('step-reveal'),
    ...draftEnvelope,
    assertions: assertionsOf('step-reveal'),
    data: generatorData,
    steps: z
      .array(
        z.strictObject({
          title: label,
          fromIdx: z.number().int().min(0),
          toIdx: z.number().int().min(0),
          markers: z
            .array(
              z.strictObject({
                idx: z.number().int().min(0),
                price: z.number().optional(),
                label: label.optional(),
              }),
            )
            .optional(),
          conclusion: text,
        }),
      )
      .min(2)
      .max(6),
    finalConclusion: text,
  }),
  z.strictObject({
    type: z.literal('calc-trainer'),
    ...draftEnvelope,
    assertions: assertionsOf('calc-trainer'),
    formula: z.enum(CALC_FORMULAS),
    inputs: z.record(z.string(), z.number()),
    examples: z
      .array(z.strictObject({ inputs: z.record(z.string(), z.number()), answer: z.number() }))
      .min(1)
      .max(10),
    tolerance: z.number().positive().optional(),
  }),
  z.strictObject({
    type: z.literal('flashcards'),
    ...draftEnvelope,
    assertions: assertionsOf('flashcards'),
    cards: z.array(z.strictObject({ front: text, back: text, conceptRef: text })).min(3).max(20),
  }),
  z.strictObject({
    type: z.literal('checklist'),
    ...draftEnvelope,
    assertions: assertionsOf('checklist'),
    title: text,
    items: z.array(z.strictObject({ text: itemText, conceptRef: text.optional() })).min(3).max(10),
  }),
  z.strictObject({
    type: z.literal('timeline-explorer'),
    ...draftEnvelope,
    assertions: assertionsOf('timeline-explorer'),
    nodes: z.array(z.strictObject({ conceptRef: text })).min(1),
    edges: z
      .array(
        z.strictObject({
          from: text,
          to: text,
          kind: z.enum(['prerequisite', 'related']),
        }),
      )
      .min(1),
  }),
  z.strictObject({
    type: z.literal('image-juxtaposition'),
    ...draftEnvelope,
    assertions: assertionsOf('image-juxtaposition'),
    left: z.union([z.strictObject({ figureId: z.string().regex(/^fig_[0-9a-f]{16}$/) }), generatorData]),
    right: z.union([z.strictObject({ figureId: z.string().regex(/^fig_[0-9a-f]{16}$/) }), generatorData]),
    labels: z.strictObject({ left: label, right: label }),
    captions: z.strictObject({ left: text, right: text }),
  }),
  branchingScenarioDraft,
  z.strictObject({
    type: z.literal('bar-replay-decision'),
    ...draftEnvelope,
    assertions: assertionsOf('bar-replay-decision'),
    code: z.string().regex(/^\d{6}$/),
    window: z.strictObject({ from: isoDate, to: isoDate }),
    period: z.enum(['1d', '1w']).optional(),
    overlays: z.array(z.strictObject({ atDate: isoDate, label })).optional(),
    annotations: z
      .array(
        z.strictObject({
          unitId: z.string().regex(/^su_[0-9a-f]{16}$/),
          atMs: z.number().int().min(0),
          kind: annotationKind,
          d: isoDate,
          label,
        }),
      )
      .min(1),
    decisions: z
      .array(
        z.strictObject({
          atDate: isoDate,
          question: text,
          options: z.array(z.strictObject({ label: text })).min(2).max(4),
          correct: text,
          revealText: text,
          unitId: z.string().regex(/^su_[0-9a-f]{16}$/),
          atMs: z.number().int().min(0),
        }),
      )
      .min(1),
  }),
  /**
   * 互动实验草稿**不是模型工具入参**：节 Agent 只交实验脚本（artifact.ts 的 brief），
   * HTML 由创意槽位生成、服务端安检后由 artifact-service 组装成这份草稿走物化——
   * 与其余 11 类共用「草稿 = spec 去掉 bars」的物化口径，不另开落库旁路。
   */
  z.strictObject({
    type: z.literal('interactive-artifact'),
    ...draftEnvelope,
    assertions: assertionsOf('interactive-artifact'),
    key: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
    title: z.string().min(1).max(40),
    html: z.string().min(1).max(ARTIFACT_MAX_BYTES),
    stockCodes: z.array(z.string().regex(/^\d{6}$/)).max(3).optional(),
  }),
])
export type WidgetDraft = z.infer<typeof widgetDraft>

/**
 * 步骤 5/7 的产物清单**分开给 schema**（生产实案：回放步曾共用通用清单，模型
 * 写了 kline-annotator 第一层照常放行，复检连拒三次转人工——类型约束必须
 * 让模型在工具 schema 里看得见，写错类型在工具调用当场被拒并自纠）。
 */
type WidgetDraftOption = (typeof widgetDraft.options)[number]

const replayOption = widgetDraft.options.find(
  (option) => option.shape.type.value === 'bar-replay-decision',
)!
const artifactOption = widgetDraft.options.find(
  (option) => option.shape.type.value === 'interactive-artifact',
)!
const batchOptions = widgetDraft.options.filter((option) => option !== replayOption && option !== artifactOption)

/** 步骤 5（回放）：只收 bar-replay-decision。 */
export const replayWidgetDraftList = z.object({
  widgets: z.array(replayOption).min(1).max(6),
})
/**
 * 步骤 7（其余课件）：收除回放与互动实验外的 10 类——互动实验的 HTML 由创意
 * 槽位生成，绝不作为模型工具入参（write_interactive_artifact 只收实验脚本）；
 * merge=append 用于局部失败后仅补交修正项。
 */
export const batchWidgetDraftList = z.object({
  widgets: z
    .array(
      z.discriminatedUnion('type', batchOptions as [WidgetDraftOption, ...WidgetDraftOption[]]),
    )
    .min(1)
    .max(8),
  merge: z.enum(['replace', 'append']).optional(),
})
