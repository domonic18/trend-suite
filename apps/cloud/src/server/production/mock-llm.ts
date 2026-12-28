import { createHash } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { FIXTURE_STOCKS } from '@/server/content/quotes/mock-quotes'
import { DEFERRED_TOOLS, LOAD_TOOLS_NAME } from './tool-directory'

/**
 * 测试用 mock LLM（openai 协议）：模拟节级 Agent 的工具调用序列——
 * 按系统提示词里的节上下文认出 course/section，从对话历史里数已调用过的工具，
 * 按建议顺序补下一个工具调用（write_* 产物 + list_figures 只读查证）；全部调用完 →
 * 最终答复。对话历史驱动、无进程内状态：checkpointer 续跑（崩溃恢复/节级重试）天然接得上。
 *
 * 注入面（不打真实网络）：
 * - failSection：提示词含该 sectionId → 上游 500（可重试错误 → 节级重试 → 挂起）；
 *   failSectionAt = N 时只在该节的第 N 次调用失败（1 起；null = 每次都失败）——
 *   中途失败让部分产物先落库，验换新对话重试的对账清单。
 * - needsWorkFor：该节的 submit_review 前 needsWorkTimes 次（默认 1）给 needs_work
 *   → 服务端 REVIEW 软评审（不计熔断）→ mock 重提；times 拉满到 3 也不再挂起
 *   （软评审设计如此——挂起要靠 rejectFor 的硬校验失败注入）。
 * - rejectFor：该节该工具前 times 次调用给「过 schema、过不了复检」的坏产物
 *   （可自定义产物）→ 服务端 REJECTED → 模型同对话自纠；times 拉满即三连拒 FATAL。
 * - delayMs：每次调用人为延迟（拉开停止/崩溃窗口）。
 * - qualityReplies：质量复核员（submit_review 质量门禁触发的流式 runLlmTextStream）的产出队列，
 *   按调用次序弹出；耗尽回落到默认达标 JSON（不注入时门禁一次放行）。
 * - 重试的对账清单（kickoff.resync 的「- 产物：已写」行）视作已成功：换新对话的
 *   重试没有旧对话可数，真模型按清单跳过已落库产物，mock 同样。
 *
 * 产物与 mock 行情源 fixture 同源（同一份案例股清单）；__MOCK_UNIT__ 占位按
 * course_id 派生确定性 unit id（测试种子用 mockUnitIdFor(courseId) 插 source_units）。
 */

/** 由 course_id 派生的确定性素材证据单元 id（su_ + 16 hex）。 */
export function mockUnitIdFor(courseId: string): string {
  return `su_${createHash('sha256').update(courseId).digest('hex').slice(0, 16)}`
}

/** 建议工作顺序（与 agent.ts 系统提示词一致；评审必须最后）。互动实验先于正文：正文要
 *  用 :::lab key= 内联已落库的实验。list_figures 是只读查证步：正文动笔前看一眼已落库
 *  图示，正文才能逐张补 :::figure 引用（好模型行为）；read_skill 同理：写正文前读文风
 *  技能（技能包与 read_skill 走真实工具面）。 */
const SCRIPT_ORDER = [
  'write_section_design',
  'write_case_stocks',
  'write_figure_spec',
  'write_replay_widget',
  'write_widgets',
  'write_interactive_artifact',
  'list_figures',
  'read_skill',
  'write_section_draft',
  'submit_review',
] as const

/** mock 创意槽位产出：单文件 HTML，过静态安检与语法校验（零外联、零存储、只用主题变量）。 */
const MOCK_ARTIFACT_HTML = [
  '<style>',
  '  .lab { padding: 16px; font-family: var(--p-font-sans); color: var(--p-ink); background: var(--c-bg-soft); border-radius: var(--r-panel); }',
  '  .lab input { vertical-align: middle; }',
  '  .lab output { display: block; margin-top: 12px; min-height: 1.5em; color: var(--p-pri-deep); }',
  '</style>',
  '<div class="lab">',
  '  <p>拖动观察：仓位越重，同样的回撤对账户伤害越大。</p>',
  '  <label>仓位 <input id="pos" type="range" min="10" max="100" step="10" value="50"></label>',
  '  <output id="out"></output>',
  '</div>',
  '<script>',
  '  (function () {',
  "    var pos = document.getElementById('pos');",
  "    var out = document.getElementById('out');",
  '    function render() {',
  '      var ratio = Number(pos.value) / 100;',
  "      out.textContent = '仓位 ' + pos.value + '%：回撤 10% 时账户缩水 ' + Math.round(ratio * 10) + '%——轻仓是活下来的前提。';",
  '    }',
  "    pos.addEventListener('input', render);",
  '    render();',
  '  })();',
  '</script>',
].join('\n')

export type MockLlm = {
  url: string
  calls: { path: string; body: Record<string, unknown> }[]
  /** 提示词包含该 sectionId 时上游返回 500（可重试失败注入）。 */
  failSection: string | null
  /** failSection 命中时只在该节的第 N 次调用失败（1 起）；null = 每次都失败。 */
  failSectionAt: number | null
  /** 该节的 submit_review 前 needsWorkTimes 次给 needs_work（软评审重提注入）。 */
  needsWorkFor: string | null
  /** needs_work 的次数（默认 1：软评审一次后 pass → 节一次运行完成）。 */
  needsWorkTimes: number
  /** 该节该工具前 times 次调用给坏产物（REJECTED 自纠 / 三连拒 FATAL 注入）。 */
  rejectFor: { sectionId: string; tool: string; times: number; product?: unknown } | null
  /** 按 course+tool 持续覆盖产物（换案例股清单等：正文锚要跟着清单换）。 */
  overrides: { courseId: string; tool: string; product: unknown }[]
  /** 每次调用的人为延迟毫秒数（拉开停止/崩溃窗口）。 */
  delayMs: number
  /** 创意槽位（write_interactive_artifact 触发的 runLlmText）的产出队列：按调用次序弹出，耗尽回落到默认好 HTML。 */
  artifactReplies: string[]
  /** 创意槽位调用直接回该 HTTP 状态（不可用降级 / 课程熔断注入）；null = 正常按队列回复。 */
  artifactStatus: number | null
  /** 质量复核员（submit_review 质量门禁触发的 runLlmText）的产出队列：按调用次序弹出，耗尽回落到默认达标 JSON。 */
  qualityReplies: string[]
  close(): Promise<void>
}

/** mock 复核员默认产出：六维全 4 分、无问题——门禁一次放行。 */
const MOCK_QUALITY_PASS = JSON.stringify({
  scores: { prose: 4, teaching: 4, figures: 4, interactives: 4, grounding: 4, presentation: 4 },
  issues: [],
})

/** mock 产物里的素材证据单元占位：响应前按 course_id 替换为确定性 id。 */
const MOCK_UNIT_TOKEN = '__MOCK_UNIT__'

/** mock 正文里的图示引用占位：正文步响应前按 list_figures 结果替换为逐张 :::figure 块。 */
const MOCK_FIGURE_BLOCKS_TOKEN = '__MOCK_FIGURE_BLOCKS__'

/** mock 正文里的互动实验内联占位：正文步响应前按 write_interactive_artifact 是否落库替换。 */
const MOCK_LAB_BLOCK_TOKEN = '__MOCK_LAB_BLOCK__'

/** mock 正文：五段骨架 + 证据锚 + 个股锚 + 术语边注，全部过 validator。 */
const MOCK_DRAFT_MARKDOWN = [
  `# 1. 趋势的定义`,
  ``,
  `趋势是价格运行的方向：高点与低点依次抬升为多头，依次下移为空头。这是本节最核心的概念，讲师在原片 [[unit:${MOCK_UNIT_TOKEN}|原片演示]] 中逐笔画出了这条主线。`,
  ``,
  MOCK_FIGURE_BLOCKS_TOKEN,
  ``,
  `判断依据：先定级别再看方向。周线上只看大波段，日线上才谈入场时机；两个级别打架时，听大级别的。`,
  ``,
  `:::think title=想一想`,
  `如果价格横住不创新高也不创新低，趋势还算成立吗？带着这个问题看下一节的案例。`,
  `:::`,
  ``,
  `实例：[[stock:600519|贵州茅台]] 2023 年周线重心逐级上移，回调不破前低，是教科书式的多头趋势样本。`,
  ``,
  MOCK_LAB_BLOCK_TOKEN,
  ``,
  `:::sidenote title=趋势`,
  `价格的运行方向，由高低点序列刻画，而不是主观感受。`,
  `:::`,
  ``,
  `检查清单：周期是否一致；高低点是否依次抬升；量能是否配合；级别之间是否互相印证。`,
  ``,
  `常见误用：把日内波动当趋势反转，或在两个级别信号冲突时强行入场——级别混看是初学者最常踩的坑。`,
].join('\n')

/**
 * mock 回放课件（arch/06 §2.2）：案例股与行情 fixture 同源（600519 周线
 * 2023-01-01~2023-12-31，交易日见 mock-quotes），标注日与判断点日都取真实
 * 交易日，揭晓文案含概念词「趋势」——四条必带断言逐条成立。
 */
const MOCK_REPLAY_WIDGET = {
  type: 'bar-replay-decision',
  code: '600519',
  window: { from: '2023-01-01', to: '2023-12-31' },
  period: '1w',
  citations: [MOCK_UNIT_TOKEN],
  assertions: {},
  annotations: [
    {
      unitId: MOCK_UNIT_TOKEN,
      atMs: 30000,
      kind: 'structure',
      d: '2023-06-02',
      label: '周线级别抬升的高点',
    },
  ],
  decisions: [
    {
      atDate: '2023-05-05',
      question: '这一根周线之后，趋势是延续还是反转？',
      options: [
        { label: '延续', explain: '重心仍在抬升，高点上移未被破坏——沿原方向继续。' },
        { label: '反转', explain: '当前位置还没有出现高低点序列逆转的信号，判断反转缺少依据。' },
      ],
      correct: '延续',
      revealText: '后市重心继续上移，趋势方向被验证。',
      unitId: MOCK_UNIT_TOKEN,
      atMs: 30000,
    },
  ],
}

/** mock 其余课件：三类（术语全部落在概念表「趋势/级别」内）。 */
const MOCK_OTHER_WIDGETS = {
  widgets: [
    {
      type: 'mcq-quiz',
      citations: [MOCK_UNIT_TOKEN],
      assertions: {},
      question: '判断趋势延续的首要依据是什么？',
      options: [
        { id: 'a', label: '高点与低点依次抬升', explain: '结构高低点同步抬升，方向向上' },
        { id: 'b', label: '单根 K 线的涨跌', explain: '单根 K 线不构成方向证据' },
        { id: 'c', label: '分时成交的活跃度', explain: '活跃度描述的是参与度，不是方向' },
      ],
      answerId: 'a',
      conceptRefs: ['趋势'],
    },
    {
      type: 'checklist',
      citations: [MOCK_UNIT_TOKEN],
      assertions: {},
      title: '趋势判断自检清单',
      items: [
        { text: '周期是否统一，同一级别内比较', conceptRef: '级别' },
        { text: '高点与低点是否依次抬升', conceptRef: '趋势' },
        { text: '两个级别的信号是否互相印证' },
      ],
    },
    {
      type: 'calc-trainer',
      citations: [MOCK_UNIT_TOKEN],
      assertions: {},
      formula: 'risk-reward',
      inputs: { entryPrice: 100, stopPrice: 90, targetPrice: 130 },
      examples: [{ inputs: { entryPrice: 100, stopPrice: 90, targetPrice: 130 }, answer: 3 }],
    },
  ],
}

/** mock 互动实验脚本：案例股与行情 fixture 同源（600519 周线，行情在手）。 */
const MOCK_ARTIFACT_BRIEFS = {
  artifacts: [
    {
      key: 'position-lab',
      title: '仓位与回撤实验',
      citations: [MOCK_UNIT_TOKEN],
      goal: '体会仓位轻重对账户回撤的影响，建立轻仓意识。',
      design: '一个仓位滑块（10%~100%），拖动后即时显示回撤 10% 时账户缩水比例，并给一句结论。',
      stockCodes: ['600519'],
      sizeHint: 'compact',
    },
  ],
}

/** 好产物（按脚本顺序）：全部过 schema 与服务端复检。 */
const GOOD_PRODUCTS: Record<string, unknown> = {
  write_section_design: {
    objectives: ['说清趋势的定义与高低点序列的刻画方式', '会按「先定级别再看方向」判断趋势'],
    takeaways: ['趋势由高低点序列刻画，不由主观感受决定'],
    flow: ['趋势的定义', '高低点序列', '级别与方向', '实例：招商银行周线', '检查清单与常见误用'],
    figures: [{ intent: '让学员看到讲师原片中高低点依次抬升的样子', kind: 'keyframe', subject: `${MOCK_UNIT_TOKEN}@30` }],
    interactives: [{ skill: '判断趋势延续的首要依据', controls: '切换日线/周线', insight: '级别不同方向可能不同，先定级别再看方向' }],
  },
  write_case_stocks: { stocks: FIXTURE_STOCKS },
  write_figure_spec: {
    figures: [
      { kind: 'keyframe', caption: '讲师手绘趋势线', unitId: MOCK_UNIT_TOKEN, secHint: 30 },
      {
        kind: 'diagram',
        caption: '密集与发散筹码对比',
        template: 'chip-contrast',
        params: {
          title: '筹码密集 vs 发散',
          leftLabel: '密集筹码',
          rightLabel: '发散筹码',
          leftCount: 12,
          rightCount: 8,
        },
      },
      { kind: 'generated', caption: '章节扉页装饰', prompt: '抽象蓝色几何装饰图，金融课程扉页氛围' },
    ],
  },
  write_replay_widget: { widgets: [MOCK_REPLAY_WIDGET] },
  write_section_draft: { markdown: MOCK_DRAFT_MARKDOWN },
  write_widgets: MOCK_OTHER_WIDGETS,
  write_interactive_artifact: MOCK_ARTIFACT_BRIEFS,
  submit_review: { verdict: 'pass', notes: '占位评审通过' },
}

/**
 * 坏产物（过工具 schema、过不了服务端复检）：rejectOnceFor 注入用——
 * 服务端拒绝原因回到对话，模型下一轮换好产物（自纠）。
 */
const BAD_PRODUCTS: Record<string, unknown> = {
  // 窗口起点晚于终点：复检拒绝（「窗口起点晚于终点」）。
  write_case_stocks: {
    stocks: FIXTURE_STOCKS.map((stock, index) =>
      index === 0
        ? { ...stock, windowStart: stock.windowEnd, windowEnd: stock.windowStart }
        : stock,
    ),
  },
  // 引用不存在的素材单元：图示复检拒绝。
  write_figure_spec: {
    figures: [{ kind: 'keyframe', caption: '幽灵单元', unitId: 'su_ghost_not_seeded' }],
  },
  // 引用不存在的素材单元：回放课件复检拒绝。
  write_replay_widget: {
    widgets: [{ ...MOCK_REPLAY_WIDGET, citations: ['su_ghost_not_seeded'], annotations: [] }],
  },
  // 证据锚指向不存在的单元：正文复检拒绝（长度过 schema 的 200 字下限）。
  write_section_draft: {
    markdown: `${MOCK_DRAFT_MARKDOWN}\n\n补充：这条结论在 [[unit:su_ghost_not_seeded|幽灵锚]] 里有完整演示，值得回看原片。`,
  },
  // 引用不存在的素材单元：课件复检拒绝。
  write_widgets: {
    widgets: [
      {
        type: 'mcq-quiz',
        citations: ['su_ghost_not_seeded'],
        assertions: {},
        question: '幽灵引用的判断题',
        options: [
          { id: 'a', label: '高点与低点依次抬升', explain: '结构高低点同步抬升，方向向上' },
          { id: 'b', label: '单根 K 线的涨跌', explain: '单根 K 线不构成方向证据' },
        ],
        answerId: 'a',
        conceptRefs: ['趋势'],
      },
    ],
  },
  submit_review: { verdict: 'needs_work', notes: '占位评审不通过' },
}

function textOf(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : ((part as { text?: string }).text ?? '')))
      .join('')
  }
  return ''
}

/** 从整段对话里数「已经调用过哪些工具、各几次」（assistant.tool_calls）。 */
function calledTools(messages: { role?: string; content?: unknown; tool_calls?: unknown }[]): Map<string, number> {
  const called = new Map<string, number>()
  for (const message of messages) {
    const calls = Array.isArray(message.tool_calls) ? message.tool_calls : []
    for (const call of calls) {
      const name = (call as { function?: { name?: string } }).function?.name
      if (typeof name === 'string') called.set(name, (called.get(name) ?? 0) + 1)
    }
  }
  return called
}

/**
 * 从对话历史里取「成功落库过的工具」：assistant.tool_calls 与 tool 结果按序配对
 * （mock 一次只发一个调用，顺序配对即可），结果带 REJECTED/FATAL/CANCELED/REVIEW/Error 的
 * 算未完成——挂起重试/崩溃续跑时要重做的是这些，已成功的绝不重做。
 * SKIPPED 是确定性终态（如行情不可用回放降级）：算成功，不重做。
 */
function succeededTools(messages: { role?: string; content?: unknown; tool_calls?: unknown }[]): Set<string> {
  const done = new Set<string>()
  const pending: string[] = []
  for (const message of messages) {
    const calls = Array.isArray(message.tool_calls) ? message.tool_calls : []
    for (const call of calls) {
      const name = (call as { function?: { name?: string } }).function?.name
      if (typeof name === 'string') pending.push(name)
    }
    if (message.role === 'tool' && pending.length > 0) {
      const name = pending.shift()
      const text = textOf(message.content).trim()
      if (name && !/^(REJECTED|FATAL|CANCELED|REVIEW|Error:)/.test(text)) done.add(name)
    }
  }
  return done
}

/**
 * 从对话历史里取 mock 已加载过的折叠工具（渐进披露：好模型行为——调折叠写工具前
 * 先加载它）。只认服务端确认过的加载回执（{"ok":true,"loaded":[...]}，与中间件校验
 * 同一口径）：历史里有 load_tools 调用但回执是 CANCELED / REJECTED 的不算——否则
 * 停止后续跑会让 mock 跳过加载直接硬调，被中间件拦下又不再加载，死循环。
 */
function loadedDeferredTools(messages: { role?: string; content?: unknown; tool_calls?: unknown }[]): Set<string> {
  const loaded = new Set<string>()
  const pending: string[] = []
  for (const message of messages) {
    const calls = Array.isArray(message.tool_calls) ? message.tool_calls : []
    for (const call of calls) {
      const fn = (call as { function?: { name?: string } }).function
      if (typeof fn?.name === 'string') pending.push(fn.name)
    }
    if (message.role === 'tool' && pending.length > 0) {
      if (pending.shift() !== LOAD_TOOLS_NAME) continue
      try {
        const receipt = JSON.parse(textOf(message.content)) as { ok?: unknown; loaded?: unknown }
        if (receipt.ok !== true || !Array.isArray(receipt.loaded)) continue
        for (const tool of receipt.loaded) if (typeof tool === 'string') loaded.add(tool)
      } catch {
        // 回执不是加载结果（CANCELED / REJECTED / 非 JSON）→ 不算加载。
      }
    }
  }
  return loaded
}

/**
 * 从对话历史里取 list_figures 的结果（[{figureId,kind,caption}]），渲染成逐张 :::figure 块——
 * 好模型的正文写作行为：动笔前查落库图示、正文逐张引用，不留孤儿图。
 * 没查过图示（旧对话续跑）或结果读不出来 → 空串，孤儿图软评审会兜住。
 */
function figureBlocksFrom(messages: { role?: string; content?: unknown; tool_calls?: unknown }[]): string {
  const pending: string[] = []
  const blocks: string[] = []
  for (const message of messages) {
    const calls = Array.isArray(message.tool_calls) ? message.tool_calls : []
    for (const call of calls) {
      const name = (call as { function?: { name?: string } }).function?.name
      if (typeof name === 'string') pending.push(name)
    }
    if (message.role === 'tool' && pending.length > 0) {
      if (pending.shift() !== 'list_figures') continue
      try {
        const rows = JSON.parse(textOf(message.content)) as { figureId?: unknown; caption?: unknown }[]
        for (const row of rows) {
          if (typeof row.figureId === 'string' && typeof row.caption === 'string') {
            blocks.push(`:::figure figureId=${row.figureId} caption="${row.caption.replaceAll('"', '')}"\n:::`)
          }
        }
      } catch {
        // 图示清单读不出来（异常结果）→ 正文不带图块。
      }
    }
  }
  return blocks.join('\n\n')
}

/**
 * 从对话历史里取 write_interactive_artifact 的落库回执，成功才渲染 :::lab 块——好模型的
 * 正文写作行为：实验先落库、正文把它内联到讲对应内容的地方。创意模型不可用（SKIPPED）
 * 或被拒时正文不带 lab：引用不存在的 key 会被校验器整体拒。
 */
function labBlockFrom(messages: { role?: string; content?: unknown; tool_calls?: unknown }[]): string {
  const pending: string[] = []
  let block = ''
  for (const message of messages) {
    const calls = Array.isArray(message.tool_calls) ? message.tool_calls : []
    for (const call of calls) {
      const name = (call as { function?: { name?: string } }).function?.name
      if (typeof name === 'string') pending.push(name)
    }
    if (message.role === 'tool' && pending.length > 0) {
      if (pending.shift() !== 'write_interactive_artifact') continue
      if (/互动实验 \d+ 份已落库/.test(textOf(message.content))) {
        block = ':::lab key=position-lab caption="仓位与回撤实验"\n:::'
      }
    }
  }
  return block
}

/** 对账清单（production/resync.ts）的产物名 → 工具名。 */
const RESYNC_TOOL_BY_PRODUCT: Record<string, string> = {
  教学设计: 'write_section_design',
  案例股: 'write_case_stocks',
  图示: 'write_figure_spec',
  回放课件: 'write_replay_widget',
  正文: 'write_section_draft',
  课件: 'write_widgets',
  互动实验: 'write_interactive_artifact',
}

/**
 * 对账清单里标「已写 / 已落草稿」的产物并进成功集：重试的首条用户消息（kickoff.resync）
 * 带从库里查出的进度——真模型按它跳过已落库产物，mock 同样（换新对话的重试没有旧
 * 对话可数）。只认用户消息里行首的「- 名：状态」，设计正文（缩进行）不算。
 */
function withResyncDone(done: Set<string>, messages: { role?: string; content?: unknown }[]): Set<string> {
  const merged = new Set(done)
  for (const message of messages) {
    if (message.role !== 'user') continue
    for (const match of textOf(message.content).matchAll(/^- ([^：\n]+)：(已写|已落草稿)/gm)) {
      const tool = RESYNC_TOOL_BY_PRODUCT[match[1] ?? '']
      if (tool) merged.add(tool)
    }
  }
  return merged
}

export async function startMockLlm(): Promise<MockLlm> {
  const state: {
    failSection: string | null
    failSectionAt: number | null
    needsWorkFor: string | null
    needsWorkTimes: number
    rejectFor: { sectionId: string; tool: string; times: number; product?: unknown } | null
    overrides: { courseId: string; tool: string; product: unknown }[]
    delayMs: number
    artifactReplies: string[]
    artifactStatus: number | null
    qualityReplies: string[]
  } = {
    failSection: null,
    failSectionAt: null,
    needsWorkFor: null,
    needsWorkTimes: 1,
    rejectFor: null,
    overrides: [],
    delayMs: 0,
    artifactReplies: [],
    artifactStatus: null,
    qualityReplies: [],
  }
  const calls: { path: string; body: Record<string, unknown> }[] = []
  /** failSection 命中节的累计调用次数（换新对话的重试没有旧对话可数，只能记账）。 */
  const failCounts = new Map<string, number>()

  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let raw = ''
    req.on('data', (chunk: Buffer) => {
      raw += chunk.toString('utf8')
    })
    req.on('end', () => {
      void handle(req, res, raw).catch(() => {
        res.writeHead(500, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: 'mock_internal' }))
      })
    })
  })

  /** 产物：__MOCK_UNIT__ 占位按对话里的 course_id 替换为确定性 id。 */
  function productFor(tool: string, courseId: string, bad: boolean): unknown {
    const base = bad ? (BAD_PRODUCTS[tool] ?? {}) : (GOOD_PRODUCTS[tool] ?? {})
    return JSON.parse(JSON.stringify(base).replaceAll(MOCK_UNIT_TOKEN, mockUnitIdFor(courseId)))
  }

  async function handle(req: IncomingMessage, res: ServerResponse, raw: string): Promise<void> {
    const body = raw.length > 0 ? (JSON.parse(raw) as Record<string, unknown>) : {}
    calls.push({ path: req.url ?? '', body })
    if (state.delayMs > 0) await new Promise((resolve) => setTimeout(resolve, state.delayMs))

    const messages = (body.messages ?? []) as {
      role?: string
      content?: unknown
      tool_calls?: unknown
    }[]
    const last = messages[messages.length - 1]
    const lastRole = typeof last?.role === 'string' ? last.role : ''
    const transcript = messages.map((message) => textOf(message.content)).join('\n')
    const courseId = transcript.match(/course_id=([\w-]+)/)?.[1] ?? ''
    const sectionId = transcript.match(/section_id=([\w-]+)/)?.[1] ?? ''

    const reply = (payload: unknown): void => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(payload))
    }

    /** 流式回放（body.stream=true）：语义不变，拆成 SSE 增量帧——正文拆两片、
     *  工具参数拆三片（大 JSON 分片合并是生产侧必须活下来的形态）。 */
    const streamReply = (
      outcome: { text: string; usage?: { prompt_tokens: number; completion_tokens: number } } | {
        toolCall: {
          id: string
          name: string
          argsJson: string
          narration?: { reasoning: string; text: string }
        }
        usage?: { prompt_tokens: number; completion_tokens: number }
      },
    ): void => {
      const frames: string[] = []
      const push = (payload: unknown): void => {
        frames.push(`data: ${JSON.stringify(payload)}\n\n`)
      }
      if ('text' in outcome) {
        const mid = Math.ceil(outcome.text.length / 2)
        push({
          choices: [{ delta: { reasoning_content: '先看一下这节要做哪些产物，再按顺序逐个落库。' } }],
        })
        push({ choices: [{ delta: { content: outcome.text.slice(0, mid) } }] })
        if (outcome.text.length > mid) push({ choices: [{ delta: { content: outcome.text.slice(mid) } }] })
        push({ choices: [{ delta: {}, finish_reason: 'stop' }] })
      } else {
        const narration = outcome.toolCall.narration
        push({
          choices: [
            {
              delta: {
                reasoning_content: narration?.reasoning ?? '按建议顺序，下一个该落的产物还没落，调用写入工具。',
              },
            },
          ],
        })
        push({ choices: [{ delta: { content: narration?.text ?? '下一步：按建议顺序把还没落库的产物写入。' } }] })
        push({
          choices: [
            {
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: outcome.toolCall.id,
                    type: 'function',
                    function: { name: outcome.toolCall.name, arguments: '' },
                  },
                ],
              },
            },
          ],
        })
        const args = outcome.toolCall.argsJson
        const size = Math.max(1, Math.ceil(args.length / 3))
        for (let i = 0; i < args.length; i += size) {
          push({
            choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: args.slice(i, i + size) } }] } }],
          })
        }
        push({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] })
      }
      push({
        choices: [],
        usage: outcome.usage ?? { prompt_tokens: 120, completion_tokens: 40 },
      })
      frames.push('data: [DONE]\n\n')
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.end(frames.join(''))
    }
    const streaming = body.stream === true

    // 创意槽位调用（流式 runLlmTextStream，系统提示词是互动实验实现工程师）：回纯文本 HTML。
    // 产出队列按调用次序弹出（坏→好的自纠注入），耗尽回落到默认好 HTML。
    if (transcript.includes('互动教学课件的实现工程师')) {
      if (state.artifactStatus !== null) {
        res.writeHead(state.artifactStatus, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: { message: 'injected artifact failure' } }))
        return
      }
      const html = state.artifactReplies.shift() ?? MOCK_ARTIFACT_HTML
      if (streaming) {
        streamReply({ text: html })
        return
      }
      reply({
        choices: [{ message: { content: html } }],
        usage: { prompt_tokens: 300, completion_tokens: 200 },
      })
      return
    }

    // 质量复核员调用（流式 runLlmTextStream——非流式会撞 undici headersTimeout 300s；系统
    // 提示词是课程主编，submit_review 的质量门禁触发）：回复队列按调用次序弹出
    // （不达标→达标的返工注入），耗尽回落到默认达标 JSON。只认 system 消息里的身份句，
    // 不扫整段对话（节 Agent 的工具回执里可能引用复核结论）。
    if (messages.some((message) => message.role === 'system' && textOf(message.content).includes('你是课程主编'))) {
      const json = state.qualityReplies.shift() ?? MOCK_QUALITY_PASS
      if (streaming) {
        streamReply({ text: json })
        return
      }
      reply({
        choices: [{ message: { content: json } }],
        usage: { prompt_tokens: 300, completion_tokens: 120 },
      })
      return
    }

    if (state.failSection && state.failSection === sectionId) {
      const key = `${courseId}/${sectionId}`
      const n = (failCounts.get(key) ?? 0) + 1
      failCounts.set(key, n)
      if (state.failSectionAt === null || n === state.failSectionAt) {
        res.writeHead(500, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: { message: 'injected failure' } }))
        return
      }
    }

    const called = calledTools(messages)
    const succeeded = withResyncDone(succeededTools(messages), messages)
    const loadedDeferred = loadedDeferredTools(messages)
    const totalCalls = [...called.values()].reduce((sum, count) => sum + count, 0)

    const emitToolCall = (toolCall: { id: string; name: string; argsJson: string }): void => {
      if (streaming) {
        streamReply({ toolCall })
        return
      }
      reply({
        choices: [
          {
            message: {
              content: '下一步：按建议顺序把还没落库的产物写入。',
              tool_calls: [
                {
                  id: toolCall.id,
                  type: 'function',
                  function: { name: toolCall.name, arguments: toolCall.argsJson },
                },
              ],
            },
          },
        ],
        usage: { prompt_tokens: 120, completion_tokens: 40 },
      })
    }

    // 上一个工具结果带 FATAL / CANCELED → 不再调用任何工具，直接结束（提示词规矩）。
    if (lastRole === 'tool' && /FATAL:|CANCELED:/.test(textOf(last?.content))) {
      const text = '收到，本轮到此为止。'
      if (streaming) {
        streamReply({ text })
        return
      }
      reply({
        choices: [{ message: { content: text } }],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      })
      return
    }

    // 下一个脚本工具：按建议顺序找还没**成功**过的（被拒/被停的不算，续跑要重做）；
    // 全部成功 → 最终答复。
    const next = SCRIPT_ORDER.find((tool) => !succeeded.has(tool))
    if (!next) {
      const text = '本节产物齐备、评审通过，制作完成。'
      if (streaming) {
        streamReply({ text, usage: { prompt_tokens: 60, completion_tokens: 20 } })
        return
      }
      reply({
        choices: [{ message: { content: text } }],
        usage: { prompt_tokens: 60, completion_tokens: 20 },
      })
      return
    }

    // 渐进披露（好模型行为）：折叠写工具调用前先 load_tools({tool}) 加载它。
    if (DEFERRED_TOOLS.has(next) && !loadedDeferred.has(next)) {
      emitToolCall({
        id: `call_mock_${totalCalls + 1}`,
        name: LOAD_TOOLS_NAME,
        argsJson: JSON.stringify({ tool: next }),
      })
      return
    }

    // 注入一：该工具本节前 N 次调用给坏产物（服务端 REJECTED → 模型自纠；N 拉满即 FATAL）。
    const inj = state.rejectFor
    const badCalls = called.get(next) ?? 0
    const bad = !!inj && inj.sectionId === sectionId && inj.tool === next && badCalls < inj.times
    // 注入二：评审前 needsWorkTimes 次 needs_work（服务端 REVIEW 软评审 → 重提），之后 pass。
    const needsWork =
      state.needsWorkFor === sectionId && next === 'submit_review' && (called.get('submit_review') ?? 0) < state.needsWorkTimes
    // 注入三：按 course+tool 持续覆盖产物（换案例股清单，正文锚跟清单走）。
    const override = state.overrides.find((item) => item.courseId === courseId && item.tool === next)
    const product = needsWork
      ? productFor('submit_review', courseId, true)
      : bad && inj?.product
        ? JSON.parse(JSON.stringify(inj.product).replaceAll(MOCK_UNIT_TOKEN, mockUnitIdFor(courseId)))
        : override
          ? JSON.parse(JSON.stringify(override.product).replaceAll(MOCK_UNIT_TOKEN, mockUnitIdFor(courseId)))
          : productFor(next, courseId, bad)

    // 自纠仿真：互动实验脚本被拒（案例股不在清单 / 没行情）后，真模型会按反馈改脚本——
    // mock 从第二次起去掉 stockCodes（纯参数实验），不再拿同一份脚本硬重试撞步数上限。
    if (next === 'write_interactive_artifact' && badCalls >= 1 && product && typeof product === 'object' && 'artifacts' in product) {
      for (const artifact of (product as { artifacts: Record<string, unknown>[] }).artifacts) delete artifact.stockCodes
    }

    // 好模型行为：正文步动笔前已按脚本顺序 list_figures 查过落库图示，正文逐张引用进来；
    // 互动实验先于正文落库，正文用 :::lab key= 把它内联到讲对应内容的地方。
    if (next === 'write_section_draft' && product && typeof product === 'object' && 'markdown' in product) {
      const draft = product as { markdown?: unknown }
      if (typeof draft.markdown === 'string') {
        draft.markdown = draft.markdown
          .replace(MOCK_FIGURE_BLOCKS_TOKEN, figureBlocksFrom(messages))
          .replace(MOCK_LAB_BLOCK_TOKEN, labBlockFrom(messages))
      }
    }

    emitToolCall({
      id: `call_mock_${totalCalls + 1}`,
      name: next,
      // list_figures / read_skill 是裸 schema 的只读工具（无 product 包装）。
      argsJson:
        next === 'list_figures'
          ? '{}'
          : next === 'read_skill'
            ? JSON.stringify({ id: 'section-style' })
            : JSON.stringify({ product }),
    })
  }

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0

  return {
    url: `http://127.0.0.1:${port}`,
    calls,
    get failSection() {
      return state.failSection
    },
    set failSection(value: string | null) {
      state.failSection = value
    },
    get failSectionAt() {
      return state.failSectionAt
    },
    set failSectionAt(value: number | null) {
      state.failSectionAt = value
    },
    get needsWorkFor() {
      return state.needsWorkFor
    },
    set needsWorkFor(value: string | null) {
      state.needsWorkFor = value
    },
    get needsWorkTimes() {
      return state.needsWorkTimes
    },
    set needsWorkTimes(value: number) {
      state.needsWorkTimes = value
    },
    get rejectFor() {
      return state.rejectFor
    },
    set rejectFor(value: { sectionId: string; tool: string; times: number; product?: unknown } | null) {
      state.rejectFor = value
    },
    get overrides() {
      return state.overrides
    },
    set overrides(value: { courseId: string; tool: string; product: unknown }[]) {
      state.overrides = value
    },
    get delayMs() {
      return state.delayMs
    },
    set delayMs(value: number) {
      state.delayMs = value
    },
    get artifactReplies() {
      return state.artifactReplies
    },
    set artifactReplies(value: string[]) {
      state.artifactReplies = value
    },
    get artifactStatus() {
      return state.artifactStatus
    },
    set artifactStatus(value: number | null) {
      state.artifactStatus = value
    },
    get qualityReplies() {
      return state.qualityReplies
    },
    set qualityReplies(value: string[]) {
      state.qualityReplies = value
    },
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections()
        server.close((err) => (err ? reject(err) : resolve()))
      }),
  }
}
