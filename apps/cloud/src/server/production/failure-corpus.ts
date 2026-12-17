/**
 * 生产失败语料（arch/05 §7「失败语料变测试」）：2026-12-15 一门 10 节课的
 * 347 次工具调用里 13 次被拒，按失败形状去重脱敏后归档——回归测试锁两件事：
 * 同一输入仍被拒（校验不回退）、拒绝文案仍可操作（诊断质量不回退）。
 * 每次契约 / 工具描述 / 诊断改动跑一遍；新失败形状从 agent_tool_traces 捞出来
 * 脱敏后追加在这里。素材单元 id、图示 id、caption 全是虚构值。
 */

export type FailureLayer = 'schema' | 'dsl' | 'assertion'

export type FailureSample = {
  /** 溯源编号（生产样本序号，同形状合并）。 */
  id: string
  tool: string
  layer: FailureLayer
  /** 一句话说清模型当时犯了什么。 */
  origin: string
  /** schema 层：工具入参；dsl 层：{ markdown }；assertion 层：{ spec }。 */
  input: Record<string, unknown>
  /** 拒绝文案必须命中的片段（给模型的诊断要指名问题与修法）。 */
  mustMatch: RegExp[]
  /** 拒绝文案绝不许出现的内容。 */
  mustNotMatch?: RegExp[]
  /** 该样本计入遥测的码（schema 层 = ctx.rejectStats 的 byCode 键，其余 = rejectCodesOf 输出）。 */
  codes: string[]
}

const UNIT = 'su_0123456789abcdef'

export const FAILURE_CORPUS: FailureSample[] = [
  // ---------------------------------------------------------------- 形状关（工具 schema）
  {
    id: 'prod-1',
    tool: 'write_figure_spec',
    layer: 'schema',
    origin: 'keyframe 的素材单元 id 多打一位 0（生产实案：抄 id 手滑）',
    input: {
      product: {
        figures: [{ kind: 'keyframe', unitId: 'su_0123456789abcdef0', caption: '高低点依次抬升——注意三个低点逐个上移' }],
      },
    },
    mustMatch: [
      /figures\[0\]\.unitId：应为真实素材单元 id（格式 su_ 加 16 位十六进制，原样复制 search_source_units 返回的 id，不要增删字符），实际收到 "su_0123456789abcdef0"/,
    ],
    mustNotMatch: [/"caption"/],
    codes: ['schema:invalid_format'],
  },
  {
    id: 'prod-10',
    tool: 'write_figure_spec',
    layer: 'schema',
    origin: '把正文 DSL 块名 cmp 当 diagram template',
    input: {
      product: { figures: [{ kind: 'diagram', template: 'cmp', caption: '筹码密集与发散的对比', params: {} }] },
    },
    mustMatch: [
      /figures\[0\]\.template：取值只能是 "chip-contrast" \/ "chip-horizontal" \/ "timeline" \/ "stat-inline"，实际收到 "cmp"/,
      /正文 DSL 容器块名，不是图示 template/,
    ],
    codes: ['schema:invalid_enum'],
  },
  {
    id: 'prod-5-8',
    tool: 'write_widgets',
    layer: 'schema',
    origin: 'calc-trainer 自造参数名 account/riskPct/stopPct（当时公式参数名不在模型可见面，#133 已补）',
    input: {
      product: {
        widgets: [
          {
            type: 'calc-trainer',
            formula: 'position-size',
            citations: [UNIT],
            assertions: { paramsInBounds: true, examplesRecomputable: true },
            inputs: { account: 100000, riskPct: 1, stopPct: 5 },
            examples: [{ inputs: { account: 100000, riskPct: 1, stopPct: 5 }, answer: 2000 }],
          },
        ],
      },
    },
    mustMatch: [
      /widgets\[0\]\.inputs：包含未定义字段 account、riskPct、stopPct（请删去）/,
      /缺少必填字段/,
    ],
    codes: ['schema:missing_required', 'schema:unrecognized_keys'],
  },

  // ---------------------------------------------------------------- 正文 DSL 语义复检
  {
    id: 'prod-2a',
    tool: 'write_section_draft',
    layer: 'dsl',
    origin: ':::board 只写了属性行、没有正文',
    input: {
      markdown: [
        '# 趋势的级别',
        '',
        '趋势是方向，讲师在 [[unit:su_0123456789abcdef|原片演示]] 里逐笔画线。',
        '',
        ':::board unitId=su_0123456789abcdef',
        ':::',
      ].join('\n'),
    },
    mustMatch: [/正文复检拒绝：body_schema_failed@L5（:::board 正文须 1~500 字（得到 0）——正文须写在指令行下一行、单独一行的 ::: 之前）/],
    codes: ['body_schema_failed'],
  },
  {
    id: 'prod-2b',
    tool: 'write_section_draft',
    layer: 'dsl',
    origin: '把 :::cmp 的 JSON 写在指令行上（正文位置为空）',
    input: {
      markdown: [
        ':::cmp {"title":"级别对比","left":{"head":"日线","items":["回调"]},"right":{"head":"周线","items":["上升途中一根阴线"]}}',
        ':::',
      ].join('\n'),
    },
    mustMatch: [/:::cmp body 不是合法 JSON——JSON 写在了指令行；应写在指令行下一行、单独一行的 ::: 之前/],
    codes: ['body_schema_failed'],
  },
  {
    id: 'prod-12',
    tool: 'write_section_draft',
    layer: 'dsl',
    origin: ':::annotation 的 JSON 少逗号',
    input: {
      markdown: [
        ':::annotation unitId=su_0123456789abcdef assetId=ma_0123456789abcdef code=600519 kind=structure atMs=30000',
        '{"d":"2024-03-04","label":"结构确立","quote":"这里就是平台突破" "glossary":["趋势"]}',
        ':::',
      ].join('\n'),
    },
    mustMatch: [/:::annotation body 不是合法 JSON/],
    codes: ['body_schema_failed'],
  },

  // ---------------------------------------------------------------- 课件断言证明
  {
    id: 'prod-3',
    tool: 'write_widgets',
    layer: 'assertion',
    origin: 'step-reveal 相邻两步窗口共边界（前止于 40、本起于 40）',
    input: {
      spec: {
        type: 'step-reveal',
        specVersion: 1,
        citations: [UNIT],
        assertions: { markersInRange: true, conclusionsNonEmpty: true },
        data: { generator: 'uptrend', seed: 42, bars: 60 },
        steps: [
          { title: '第一段', fromIdx: 0, toIdx: 40, conclusion: '重心逐级抬升' },
          { title: '第二段', fromIdx: 40, toIdx: 59, conclusion: '趋势延续' },
        ],
        finalConclusion: '趋势由高低点序列刻画',
      },
    },
    mustMatch: [/第 2 步窗口与前一步重叠或不单调（前一止于 40，本步起于 40）/],
    codes: ['assertion_unproven:markersInRange'],
  },
  {
    id: 'prod-11-13',
    tool: 'write_widgets',
    layer: 'assertion',
    origin: 'step-reveal 步窗口倒着走（24 结束下一步 20 起）',
    input: {
      spec: {
        type: 'step-reveal',
        specVersion: 1,
        citations: [UNIT],
        assertions: { markersInRange: true, conclusionsNonEmpty: true },
        data: { generator: 'uptrend', seed: 42, bars: 60 },
        steps: [
          { title: '第一段', fromIdx: 0, toIdx: 24, conclusion: '重心逐级抬升' },
          { title: '第二段', fromIdx: 20, toIdx: 39, conclusion: '趋势延续' },
        ],
        finalConclusion: '趋势由高低点序列刻画',
      },
    },
    mustMatch: [/第 2 步窗口与前一步重叠或不单调（前一止于 24，本步起于 20）/],
    codes: ['assertion_unproven:markersInRange'],
  },
  {
    id: 'prod-4',
    tool: 'write_widgets',
    layer: 'assertion',
    origin: 'branching-scenario 声明的最优路径含不存在的边 n1→n3',
    input: {
      spec: {
        type: 'branching-scenario',
        specVersion: 1,
        citations: [UNIT],
        assertions: { graphAcyclic: true, allPathsTerminate: true, optimalPathReachable: true, feedbackNonEmpty: true },
        scenario: '跌破均线后的处置',
        entryId: 'n1',
        optimalPath: ['n1', 'n3'],
        nodes: [
          { id: 'n1', prompt: '股价跌破 M60，先做什么？', options: [{ label: '减仓观察', next: 'n2', feedback: '对，先降风险' }] },
          { id: 'n2', prompt: '减仓后看什么？', options: [{ label: '看回抽确认', next: null, feedback: '对' }] },
          { id: 'n3', prompt: '直接清仓对吗？', options: [{ label: '不对', next: null, feedback: '过度反应' }] },
        ],
      },
    },
    mustMatch: [/optimalPathReachable 不成立：最优路径在 n1→n3 处断开：n1 没有指向 n3 的选项/],
    codes: ['assertion_unproven:optimalPathReachable'],
  },
  {
    id: 'prod-9',
    tool: 'write_widgets',
    layer: 'assertion',
    origin: 'kline-annotator 整段弦线当趋势线，中间收盘跌破（盲填锚点、没先看复算走势）',
    input: {
      spec: {
        type: 'kline-annotator',
        specVersion: 1,
        citations: [UNIT],
        assertions: { trendlineTouches: { min: 2 }, slopeRange: { min: 0, max: 90 }, noBreakBelow: true },
        data: { generator: 'uptrend', seed: 42, bars: 60 },
        task: '在图上画出上升趋势线',
        solution: { trendline: { startIdx: 0, endIdx: 59 } },
        annotations: [{ idx: 0, label: '起点' }],
      },
    },
    mustMatch: [/noBreakBelow 不成立：第 \d+ 根收盘 [\d.]+ 跌破趋势线 [\d.]+（容差 [\d.]+）/],
    codes: ['assertion_unproven:noBreakBelow'],
  },
  {
    id: 'prod-5-8-assertion',
    tool: 'write_widgets',
    layer: 'assertion',
    origin: 'calc-trainer 参数名对但单笔风险写成 8%（越出 ≤5 的域）——spec 层防线',
    input: {
      spec: {
        type: 'calc-trainer',
        specVersion: 1,
        citations: [UNIT],
        assertions: { paramsInBounds: true, examplesRecomputable: true },
        formula: 'position-size',
        inputs: { accountEquity: 100000, riskPerTradePct: 8, entryPrice: 10, stopPrice: 9.5 },
        examples: [{ inputs: { accountEquity: 100000, riskPerTradePct: 8, entryPrice: 10, stopPrice: 9.5 }, answer: 16000 }],
      },
    },
    mustMatch: [
      /1\) assertion_unproven（paramsInBounds） 第 1 份课件：paramsInBounds 不成立：顶层 inputs 越出 position-size 的参数域/,
      /2\) assertion_unproven（examplesRecomputable） 第 1 份课件：examplesRecomputable 不成立：第 1 个示例的参数不满足公式 position-size 的域，无法复算/,
    ],
    codes: ['assertion_unproven:paramsInBounds', 'assertion_unproven:examplesRecomputable'],
  },
]
