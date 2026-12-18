import { z } from 'zod/v4'
import { ARTIFACT_MAX_BYTES } from './artifact'
import {
  CALC_FORMULA_META,
  CALC_PARAM_DOMAINS,
  CALC_PARAM_KEYS,
  GENERATORS,
  GENERATOR_BARS_MAX,
  GENERATOR_BARS_MIN,
  GENERATOR_SEED_MAX,
  calcFormula,
  calcFormulaRuleText,
  calcParamBoundText,
  calcParamsInBounds,
  relativeTolerance,
  type CalcFormula,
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
 * **契约即文档**（生产实案 2026-12：13 次复检拒绝里 4 次 step-reveal 窗口规则、
 * 4 次 calc-trainer 自造参数名、1 次 branching optimalPath 断边——规则只存在于
 * 服务端证明器，模型写完才被拒）：所有判定规则都写进模型看得见的地方：
 * - `.describe()` 进工具 JSON schema（字段语义 + 两条硬规则）；
 * - calc-trainer 按 formula 判别联合，inputs 的键与取值域直接展开成具体字段；
 * - 可在形状关判定的规则（窗口单调、optimalPath 连通、公式复算、锚点顺序）
 *   用 superRefine 前移——当场给字段级修法，不烧服务端复检；
 *   服务端断言证明仍是入库门槛（双跑是有意冗余）。
 *
 * **断言参数形状也在 schema 里**（`assertionsForType`，形状与规则定义在
 * `widget-assertions.ts`）：模型看得见 `cardCount` 要 `{min,max}`、`answerUnique`
 * 是 `true`、每条断言查什么，不会把 cardCount 写成字符串 `"3-5"`（端到端实测踩过：
 * 形状只写在提示词散文里，模型看不见就乱填，服务端复检必然拒绝）。
 */

const text = z.string().min(1).max(2000)
const label = z.string().min(1).max(200)
/** 清单条目：上限 200 字（与 v3 spec 同口径）。 */
const itemText = z.string().min(1).max(200)
const generatorSeed = z
  .number()
  .int()
  .min(0)
  .max(GENERATOR_SEED_MAX - 1)
  .describe(`随机种子（整数 0~${GENERATOR_SEED_MAX - 1}）`)
const annotationKind = z.enum(['structure', 'invalidation', 'rhythm'])
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

/** 生成器声明：形态 + 种子 + 根数（**不含 K 线数值**，数值由生成器复算）。 */
const generatorData = z.strictObject({
  generator: z
    .enum(GENERATORS)
    .describe('K 线形态（数值由生成器按 seed 复算，绝不手写 K 线数值）'),
  seed: generatorSeed,
  bars: z
    .number()
    .int()
    .min(GENERATOR_BARS_MIN)
    .max(GENERATOR_BARS_MAX)
    .describe(`K 线根数（${GENERATOR_BARS_MIN}~${GENERATOR_BARS_MAX}）`),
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
  citations: z
    .array(z.string().regex(/^su_[0-9a-f]{16}$/))
    .min(1)
    .describe('证据锚：至少 1 个真实素材单元 id（su_ 加 16 位十六进制，原样复制 search_source_units 返回的 id，不要增删字符）'),
}

const klineAnnotatorDraft = z
  .strictObject({
    type: z.literal('kline-annotator'),
    ...draftEnvelope,
    assertions: assertionsOf('kline-annotator'),
    data: generatorData,
    task: text.describe('学员任务（如：画出这段上升趋势线）'),
    explain: text.describe(
      '作答后讲解（1~3 句）：为什么标准线取这两个锚点、区间内收盘不能跌破线的含义、画错会错在哪',
    ),
    solution: z
      .strictObject({
        trendline: z
          .strictObject({
            startIdx: z
              .number()
              .int()
              .min(0)
              .describe('趋势线起点 K 线下标（0 起；须 startIdx < endIdx ≤ bars−1）'),
            endIdx: z
              .number()
              .int()
              .min(0)
              .describe('趋势线终点 K 线下标（须 startIdx < endIdx ≤ bars−1）'),
          })
          .describe('标准答案的趋势线两锚点（close[startIdx] 与 close[endIdx] 的连线）'),
      })
      .describe('标准答案'),
    annotations: z
      .array(z.strictObject({ idx: z.number().int().min(0), label, kind: annotationKind.optional() }))
      .optional(),
  })
  .superRefine((widget, ctx) => {
    const { startIdx, endIdx } = widget.solution.trendline
    if (startIdx === endIdx) {
      ctx.addIssue({
        code: 'custom',
        path: ['solution', 'trendline', 'endIdx'],
        message: '趋势线两个锚点 startIdx 与 endIdx 相同，无法确定直线（须 0 ≤ startIdx < endIdx ≤ bars−1）',
      })
      return
    }
    if (startIdx > endIdx) {
      ctx.addIssue({
        code: 'custom',
        path: ['solution', 'trendline', 'startIdx'],
        message: `趋势线锚点须 startIdx < endIdx（得到 startIdx=${startIdx}、endIdx=${endIdx}）`,
      })
      return
    }
    if (endIdx >= widget.data.bars) {
      ctx.addIssue({
        code: 'custom',
        path: ['solution', 'trendline', 'endIdx'],
        message: `趋势线锚点越界：bars 共 ${widget.data.bars} 根（有效下标 0~${widget.data.bars - 1}），endIdx=${endIdx} 超出`,
      })
    }
  })

/** 选项解释：作答后逐项展示——对讲依据、错讲错在哪个判断；没有它练习就只剩答案键。 */
const optionExplain = z.string().min(1).max(120).describe('为什么对 / 错（一句）：对——依据是什么；错——错在哪个判断')
/** 图形题的选项名：学员要点图辨认，标签不能替图说话。 */
const neutralLabel = z.string().min(1).max(200).describe('中性名（如「图 A」「图 B」），不写形态特征——特征判断留给 explain')

const patternQuizDraft = z.strictObject({
  type: z.literal('pattern-quiz'),
  ...draftEnvelope,
  assertions: assertionsOf('pattern-quiz'),
  data: generatorData,
  question: text.describe('题干只写情境与问题，不写归因结论或判据，不替学员排除干扰项'),
  options: z
    .array(
      z.strictObject({
        id: z.string().min(1).max(40),
        label: neutralLabel,
        generator: z.enum(GENERATORS).optional(),
        seed: generatorSeed.optional(),
        bars: z.number().int().min(GENERATOR_BARS_MIN).max(GENERATOR_BARS_MAX).optional(),
        explain: optionExplain,
      }),
    )
    .min(2)
    .max(4)
    .describe('2~4 个选项；各选项形态归类必须互不相同，正确项形态须与题目 data 的形态一致'),
  answerId: z.string().min(1).max(40).describe('正确选项的 id（必须等于某个 option.id）'),
})

const mcqQuizDraft = z.strictObject({
  type: z.literal('mcq-quiz'),
  ...draftEnvelope,
  assertions: assertionsOf('mcq-quiz'),
  question: text.describe('题干只写情境与问题，不写归因结论或判据，不替学员排除干扰项'),
  options: z.array(z.strictObject({ id: z.string().min(1).max(40), label, explain: optionExplain })).min(2).max(4),
  answerId: z.string().min(1).max(40),
  conceptRefs: z.array(text).min(1).describe('术语引用：必须与课程概念表（list_concepts）的 name 或别名全词匹配'),
})

const stepRevealDraft = z
  .strictObject({
    type: z.literal('step-reveal'),
    ...draftEnvelope,
    assertions: assertionsOf('step-reveal'),
    data: generatorData,
    steps: z
      .array(
        z.strictObject({
          title: label,
          fromIdx: z
            .number()
            .int()
            .min(0)
            .describe('本步起始 K 线下标（含，0 起）；第 2 步起必须大于前一步的 toIdx'),
          toIdx: z
            .number()
            .int()
            .min(0)
            .describe('本步结束 K 线下标（含；须 ≥ fromIdx 且 ≤ bars−1）'),
          markers: z
            .array(
              z.strictObject({
                idx: z.number().int().min(0).describe('标记所在 K 线下标：必须落在本步 fromIdx~toIdx 内'),
                price: z.number().optional().describe('可选标记价格（不必填）'),
                label: label.optional(),
              }),
            )
            .optional()
            .describe('本步内的标记（只标 idx 与 label 即可）'),
          conclusion: text.describe('本步结论（非空）'),
        }),
      )
      .min(2)
      .max(6)
      .describe('2~6 步：每步 0 ≤ fromIdx ≤ toIdx ≤ bars−1；后一步 fromIdx 必须大于前一步 toIdx（窗口单调不重叠）'),
    finalConclusion: text.describe('最终结论（非空）'),
  })
  .superRefine((widget, ctx) => {
    let previousTo = -1
    widget.steps.forEach((step, index) => {
      if (step.fromIdx > step.toIdx) {
        ctx.addIssue({
          code: 'custom',
          path: ['steps', index, 'fromIdx'],
          message: `第 ${index + 1} 步窗口倒置：fromIdx=${step.fromIdx} 大于 toIdx=${step.toIdx}（须 0 ≤ fromIdx ≤ toIdx）`,
        })
        return
      }
      if (step.toIdx >= widget.data.bars) {
        ctx.addIssue({
          code: 'custom',
          path: ['steps', index, 'toIdx'],
          message: `第 ${index + 1} 步窗口越界：bars 共 ${widget.data.bars} 根（有效下标 0~${widget.data.bars - 1}），toIdx=${step.toIdx} 超出`,
        })
      }
      if (step.fromIdx <= previousTo) {
        ctx.addIssue({
          code: 'custom',
          path: ['steps', index, 'fromIdx'],
          message: `第 ${index + 1} 步窗口与前一步重叠或不单调（前一步止于 toIdx=${previousTo}，本步 fromIdx=${step.fromIdx}）——后一步的 fromIdx 必须大于前一步的 toIdx`,
        })
      }
      previousTo = step.toIdx
      for (const [markerIndex, marker] of (step.markers ?? []).entries()) {
        if (marker.idx < step.fromIdx || marker.idx > step.toIdx) {
          ctx.addIssue({
            code: 'custom',
            path: ['steps', index, 'markers', markerIndex, 'idx'],
            message: `第 ${index + 1} 步标记 idx=${marker.idx} 不在本步窗口 ${step.fromIdx}→${step.toIdx} 内`,
          })
        }
      }
    })
  })

/** calc-trainer 的 inputs：键集合与取值域由公式元数据生成（模型看得见参数名）。 */
function calcInputsDraft(formula: CalcFormula): z.ZodType<Record<string, number>> {
  const shape: Record<string, z.ZodType> = {}
  for (const key of CALC_PARAM_KEYS[formula]) {
    shape[key] = z.number().describe(calcParamBoundText(CALC_PARAM_DOMAINS[formula][key]!))
  }
  return z.strictObject(shape) as unknown as z.ZodType<Record<string, number>>
}

function calcTrainerBranch<F extends CalcFormula>(formula: F) {
  const meta = CALC_FORMULA_META[formula]
  return z
    .strictObject({
      type: z.literal('calc-trainer'),
      ...draftEnvelope,
      assertions: assertionsOf('calc-trainer'),
      formula: z.literal(formula).describe(`${meta.label}：${meta.formulaText}（须满足 ${meta.crossRule}）`),
      inputs: calcInputsDraft(formula).describe('顶层默认输入：键只能取本公式的参数名（见字段），值须落在参数域'),
      examples: z
        .array(
          z.strictObject({
            inputs: calcInputsDraft(formula).describe('示例输入：参数名与参数域同上'),
            answer: z.number().describe('按公式复算的结果'),
          }),
        )
        .min(1)
        .max(10)
        .describe('1~10 个示例：每个 answer 必须等于按公式复算的结果'),
      tolerance: z
        .number()
        .positive()
        .optional()
        .describe('可选答案容差；缺省按相对容差 max(1e-6×|answer|, 1e-9)'),
    })
    .superRefine((widget, ctx) => {
      const rule = calcFormulaRuleText(formula)
      if (!calcParamsInBounds(formula, widget.inputs)) {
        ctx.addIssue({
          code: 'custom',
          path: ['inputs'],
          message: `顶层 inputs 不满足公式 ${formula} 的要求——${rule}`,
        })
      }
      widget.examples.forEach((example, index) => {
        const computed = calcFormula(formula, example.inputs)
        if (computed === null) {
          ctx.addIssue({
            code: 'custom',
            path: ['examples', index, 'inputs'],
            message: `第 ${index + 1} 个示例的 inputs 不满足公式 ${formula} 的要求——${rule}`,
          })
          return
        }
        const tolerance = widget.tolerance ?? relativeTolerance(example.answer)
        if (Math.abs(computed - example.answer) > tolerance) {
          ctx.addIssue({
            code: 'custom',
            path: ['examples', index, 'answer'],
            message: `第 ${index + 1} 个示例按 ${formula} 复算得 ${computed}，与声明的 answer ${example.answer} 不一致（${meta.formulaText}）`,
          })
        }
      })
    })
}

const calcTrainerDraft = z.discriminatedUnion('formula', [
  calcTrainerBranch('position-size'),
  calcTrainerBranch('risk-reward'),
  calcTrainerBranch('drawdown-recovery'),
])

const flashcardsDraft = z.strictObject({
  type: z.literal('flashcards'),
  ...draftEnvelope,
  assertions: assertionsOf('flashcards'),
  cards: z
    .array(z.strictObject({ front: text, back: text, conceptRef: text.describe('术语引用：须与课程概念表全词匹配') }))
    .min(3)
    .max(20),
})

const checklistDraft = z.strictObject({
  type: z.literal('checklist'),
  ...draftEnvelope,
  assertions: assertionsOf('checklist'),
  title: text,
  items: z.array(z.strictObject({ text: itemText, conceptRef: text.optional() })).min(3).max(10),
})

const timelineExplorerDraft = z.strictObject({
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
    .min(1)
    .describe('边的两端必须在 nodes 的概念里；kind=prerequisite 的子图不得有环'),
})

const imageJuxtapositionDraft = z.strictObject({
  type: z.literal('image-juxtaposition'),
  ...draftEnvelope,
  assertions: assertionsOf('image-juxtaposition'),
  left: z.union([z.strictObject({ figureId: z.string().regex(/^fig_[0-9a-f]{16}$/) }), generatorData]),
  right: z.union([z.strictObject({ figureId: z.string().regex(/^fig_[0-9a-f]{16}$/) }), generatorData]),
  labels: z.strictObject({ left: label, right: label }),
  captions: z.strictObject({ left: text, right: text }),
})

/**
 * 分支情景草稿 + 引用完整性门卫（arch/06 §9）：next / entryId / optimalPath
 * 必须指向本课件 `nodes[].id` 之一（next 另可为 JSON null 表示终点）。
 * 生产实案（2026-12，两节挂起）：模型把终点写成字符串 "null"/"/"——旧形状
 * 只约束「1~40 字符」照常放行，图断言又把悬空引用误报成「决策图有环」，
 * 三次自纠全部脱靶。引用错误必须在形状关当场被拒（不烧复检拒绝预算），
 * 且拒绝文案直接给修法。
 * 生产实案（2026-12 趋势总论）：optimalPath 写了 nodes 里存在但没边相连的
 * 节点序列——最优路径连通规则同样前移到形状关：相邻节点必须由选项边相连、
 * 终点必须有 next:null 的选项、起点必须等于 entryId。
 */
const branchingScenarioDraft = z
  .strictObject({
    type: z.literal('branching-scenario'),
    ...draftEnvelope,
    assertions: assertionsOf('branching-scenario'),
    scenario: text.describe('情境说明'),
    nodes: z
      .array(
        z.strictObject({
          id: z.string().min(1).max(40).describe('节点 id（本课件内唯一）'),
          prompt: text,
          options: z
            .array(
              z.strictObject({
                label: text.describe(
                  '中性行动描述（如「立即离场」「观察等待」「追加买入」）；不带褒贬与对错暗示——为什么对/错写在 feedback',
                ),
                next: z
                  .string()
                  .min(1)
                  .max(40)
                  .nullable()
                  .describe('下一步节点 id（必须取 nodes 里的 id）；走到尽头写 JSON null（不带引号，不要写 "null"、"/"）'),
                feedback: text.describe('选项反馈（非空，讲清为什么）'),
              }),
            )
            .min(1)
            .max(4),
        }),
      )
      .min(2)
      .describe('≥2 个节点；决策图不得有环，且每个可达节点都能走到含 next:null 选项的终点'),
    entryId: z.string().min(1).max(40).describe('入口节点 id（必须取 nodes 里的 id）'),
    optimalPath: z
      .array(z.string().min(1).max(40))
      .min(1)
      .describe('最优路径：起点必须等于 entryId；相邻 from→to 必须由 from 的一个选项 next=to 相连；终点必须有 next:null 的选项'),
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

    // 最优路径连通（与 optimalPathReachable 证明同规则）：路径上的节点都存在时才判连通。
    const nodesById = new Map(widget.nodes.map((node) => [node.id, node]))
    const pathStart = widget.optimalPath[0]
    if (pathStart !== undefined && ids.has(pathStart) && ids.has(widget.entryId) && pathStart !== widget.entryId) {
      ctx.addIssue({
        code: 'custom',
        path: ['optimalPath', 0],
        message: `最优路径起点 "${pathStart}" 必须等于 entryId "${widget.entryId}"`,
      })
    }
    for (let i = 0; i < widget.optimalPath.length - 1; i += 1) {
      const from = widget.optimalPath[i]!
      const to = widget.optimalPath[i + 1]!
      if (!ids.has(from) || !ids.has(to)) continue
      const fromNode = nodesById.get(from)
      if (fromNode && !fromNode.options.some((option) => option.next === to)) {
        ctx.addIssue({
          code: 'custom',
          path: ['optimalPath', i + 1],
          message: `最优路径在 ${from}→${to} 处断开：节点 ${from} 的 options 里没有 next="${to}" 的选项——相邻两节点必须由一条选项边相连`,
        })
      }
    }
    const last = widget.optimalPath[widget.optimalPath.length - 1]
    if (last !== undefined && ids.has(last)) {
      const lastNode = nodesById.get(last)
      if (lastNode && !lastNode.options.some((option) => option.next === null)) {
        ctx.addIssue({
          code: 'custom',
          path: ['optimalPath', widget.optimalPath.length - 1],
          message: `最优路径终点 ${last} 缺少终点选项：节点 ${last} 的 options 里需要一个 next 为 JSON null（不带引号）的选项`,
        })
      }
    }
  })

const replayDecisionDraft = z.strictObject({
  type: z.literal('bar-replay-decision'),
  ...draftEnvelope,
  assertions: assertionsOf('bar-replay-decision'),
  code: z.string().regex(/^\d{6}$/).describe('案例股代码（6 位）：只能取自 list_case_stocks'),
  window: z
    .strictObject({ from: isoDate, to: isoDate })
    .describe('案例窗口（YYYY-MM-DD）：只能取自 list_case_stocks'),
  period: z.enum(['1d', '1w']).optional(),
  ma: z
    .boolean()
    .optional()
    .describe(
      '回放图叠加均线 MA5/10/60：题干或正文判据涉及 M60 / 均线斜率时设 true。已揭示满 60 根 M60 才画得出来——判断点要落在第 60 根之后，且整窗总根数要 >60（1w 一年才 ~50 根，考 M60 得用足够长的窗口或改 1d）',
    ),
  overlays: z
    .array(
      z.strictObject({
        atDate: isoDate,
        label: label.describe('作答前可见：只写情境（价位、事件），不写方向结论'),
      }),
    )
    .optional(),
  annotations: z
    .array(
      z.strictObject({
        unitId: z
          .string()
          .regex(/^su_[0-9a-f]{16}$/)
          .describe('真实素材单元 id（原样复制 search_source_units 返回的 id）'),
        atMs: z.number().int().min(0).describe('标注毫秒：必须落在该单元 startMs~endMs 内'),
        kind: annotationKind,
        d: isoDate.describe('标注日期：案例窗内的真实交易日（list_trading_days）'),
        label: label.describe('作答前可见：只写情境（价位、事件），不写方向结论'),
      }),
    )
    .min(1),
  decisions: z
    .array(
      z.strictObject({
        atDate: isoDate.describe('判断点日期：案例窗内的真实交易日；各判断点日期须严格递增'),
        question: text.describe('判断点题干：作答前可见——只写情境与问题，方向判断留到 revealText'),
        options: z
          .array(
            z.strictObject({
              label: text.describe('作答前可见：只写行动，不带方向判断与褒贬'),
              explain: optionExplain,
            }),
          )
          .min(2)
          .max(4),
        correct: text.describe('正确选项文案：必须与某个 option.label 完全一致'),
        revealText: text.describe('揭晓文案（非空）'),
        unitId: z
          .string()
          .regex(/^su_[0-9a-f]{16}$/)
          .describe('真实素材单元 id（原样复制 search_source_units 返回的 id）'),
        atMs: z.number().int().min(0).describe('判断点毫秒：必须落在该单元 startMs~endMs 内'),
      }),
    )
    .min(1)
    .describe('≥1 个判断点；每个判断点之后都要有日期不早于它的标注可揭晓'),
})

/**
 * 互动实验草稿**不是模型工具入参**：节 Agent 只交实验脚本（artifact.ts 的 brief），
 * HTML 由创意槽位生成、服务端安检后由 artifact-service 组装成这份草稿走物化——
 * 与其余 11 类共用「草稿 = spec 去掉 bars」的物化口径，不另开落库旁路。
 */
const interactiveArtifactDraft = z.strictObject({
  type: z.literal('interactive-artifact'),
  ...draftEnvelope,
  assertions: assertionsOf('interactive-artifact'),
  key: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
  title: z.string().min(1).max(40),
  html: z.string().min(1).max(ARTIFACT_MAX_BYTES),
  stockCodes: z.array(z.string().regex(/^\d{6}$/)).max(3).optional(),
})

/**
 * 步骤 7（其余课件）：收除回放与互动实验外的 10 类——互动实验的 HTML 由创意
 * 槽位生成，绝不作为模型工具入参（write_interactive_artifact 只收实验脚本）；
 * merge=append 用于局部失败后仅补交修正项（或传完整列表替换）。
 */
const batchDraftOptions = [
  klineAnnotatorDraft,
  patternQuizDraft,
  mcqQuizDraft,
  stepRevealDraft,
  calcTrainerDraft,
  flashcardsDraft,
  checklistDraft,
  timelineExplorerDraft,
  imageJuxtapositionDraft,
  branchingScenarioDraft,
] as const

export const widgetDraft = z.discriminatedUnion('type', [
  ...batchDraftOptions,
  replayDecisionDraft,
  interactiveArtifactDraft,
])
export type WidgetDraft = z.infer<typeof widgetDraft>

/** 步骤 5（回放）：只收 bar-replay-decision。 */
export const replayWidgetDraftList = z.object({
  widgets: z.array(replayDecisionDraft).min(1).max(6),
})
export const batchWidgetDraftList = z.object({
  widgets: z
    .array(
      z.discriminatedUnion('type', batchDraftOptions),
    )
    .min(1)
    .max(8),
  merge: z.enum(['replace', 'append']).optional(),
})
