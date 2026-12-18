/**
 * 产物工具描述里的合规范文与正反例（arch/06 §9「范文与校验同源」）。
 * 生产实案（2026-12，两节挂起）：描述只列断言名不给形状，模型把终点选项
 * 写成字符串 "null"/"/"——形状指引必须放在模型看得见的地方。
 * 生产实案（2026-12，趋势总论）：step-reveal 窗口重叠 ×4、calc-trainer 自造
 * 参数名 ×4、optimalPath 断边 ×1、正文 JSON 块写在指令行上（body 为空）×2、
 * :::board 空正文 ×1——每类高发错误都在描述里配一份过检范文或明确反例。
 * widget-examples.test.ts 钉死「范文过草稿契约 + 断言全绿 + 进了工具描述」，
 * 契约一变范文必跟着变，描述永不失配。
 */
export const BRANCHING_SCENARIO_EXAMPLE_JSON = JSON.stringify({
  type: 'branching-scenario',
  citations: ['su_0123456789abcdef'],
  scenario: '股价放量突破平台后，你会怎么操作？',
  entryId: 'n1',
  optimalPath: ['n1', 'n2'],
  nodes: [
    {
      id: 'n1',
      prompt: '日线放量突破平台，你的选择是？',
      options: [
        { label: '等回踩确认再买', next: 'n2', feedback: '等回踩确认，是更稳的做法' },
        { label: '立刻满仓追入', next: 'n3', feedback: '追高有假突破的风险' },
      ],
    },
    {
      id: 'n2',
      prompt: '回踩平台不破，怎么处理？',
      options: [{ label: '按计划分批买入', next: null, feedback: '计划执行，止损位清晰' }],
    },
    {
      id: 'n3',
      prompt: '追入后跌破平台，怎么处理？',
      options: [{ label: '坚决止损离场', next: null, feedback: '止损纪律优先于侥幸' }],
    },
  ],
})

export const STEP_REVEAL_EXAMPLE_JSON = JSON.stringify({
  type: 'step-reveal',
  citations: ['su_0123456789abcdef'],
  data: { generator: 'uptrend', seed: 42, bars: 60 },
  steps: [
    {
      title: '第一段：低点抬高',
      fromIdx: 0,
      toIdx: 19,
      markers: [{ idx: 8, label: '突破前高' }],
      conclusion: '低点与高点依次抬升，上升结构成立',
    },
    {
      title: '第二段：回踩不破',
      fromIdx: 20,
      toIdx: 39,
      markers: [{ idx: 28, label: '回踩前高不破' }],
      conclusion: '回踩不破前高，趋势延续',
    },
  ],
  finalConclusion: '上升趋势完整，回踩不破前高是加仓点',
})

/** position-size：1000 ÷ (25.6 − 24.2) = 714.28… → 714；1000 ÷ (18 − 16.5) = 666.66… → 666。 */
export const CALC_TRAINER_EXAMPLE_JSON = JSON.stringify({
  type: 'calc-trainer',
  citations: ['su_0123456789abcdef'],
  formula: 'position-size',
  inputs: { accountEquity: 100000, riskPerTradePct: 1, entryPrice: 25.6, stopPrice: 24.2 },
  examples: [
    {
      inputs: { accountEquity: 100000, riskPerTradePct: 1, entryPrice: 25.6, stopPrice: 24.2 },
      answer: 714,
    },
    {
      inputs: { accountEquity: 50000, riskPerTradePct: 2, entryPrice: 18, stopPrice: 16.5 },
      answer: 666,
    },
  ],
})

/** uptrend / seed 42 / bars 60：锚点 0→19 触及 20 根（下限 2）、斜率角 ≈23.9°、区间内无收盘跌破。 */
export const KLINE_ANNOTATOR_EXAMPLE_JSON = JSON.stringify({
  type: 'kline-annotator',
  citations: ['su_0123456789abcdef'],
  data: { generator: 'uptrend', seed: 42, bars: 60 },
  task: '画出这段上升趋势线（连接两个有效低点并向右延伸）',
  explain: '两个锚点取轨迹下沿的两个有效低点：区间内每一根收盘都在线上方，说明多头结构未被破坏；画到收盘下方就是换了另一条不成立的线。',
  solution: { trendline: { startIdx: 0, endIdx: 19 } },
  annotations: [{ idx: 19, label: '趋势线终点' }],
})

/** 正文容器块正例：JSON 一律写在首行指令与末行 ::: 之间的正文位置。 */
export const SECTION_DRAFT_JSON_BLOCK_EXAMPLE = [
  ':::cmp',
  '{"title":"顺势与逆势的分工","left":{"head":"顺势","items":["回踩不破前低再加仓"]},"right":{"head":"逆势","items":["反弹不过前高就减仓"]}}',
  ':::',
].join('\n')

export const SECTION_DRAFT_ANNOTATION_EXAMPLE = [
  ':::annotation unitId="su_0123456789abcdef" assetId="ast_0123456789abcdef" code="600519" kind="structure" atMs="120000"',
  '{"d":"2024-01-05","label":"放量突破平台","quote":"量价齐升，趋势确认","glossary":["趋势"]}',
  ':::',
].join('\n')

export const SECTION_DRAFT_BOARD_EXAMPLE = [
  ':::board unitId="su_0123456789abcdef"',
  '讲师在这张图上先画出上升趋势线，再标出回踩不破前低的买点。',
  ':::',
].join('\n')

/** 反例：JSON 写在指令行上、::: 之间 body 为空（或 :::board 只有属性没有正文）——都会被整篇拒绝。 */
export const SECTION_DRAFT_BLOCK_ANTI_EXAMPLE = [
  ':::cmp {"title":"…","left":{"head":"…","items":["…"]},"right":{"head":"…","items":["…"]}}',
  ':::',
  '',
  ':::board unitId="su_0123456789abcdef"',
  ':::',
].join('\n')
