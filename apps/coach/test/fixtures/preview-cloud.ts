/**
 * 本地联调用的最小学员云：只实现 packages/contracts 里 auth / student 两个契约的
 * HTTP 表面，让登录 / 注册、未开通提示、课程列表、阅读、问答、引用播放、额度和进度能走通。
 * 数据全是内存里的演示数据，不属于插件发布产物，也不是生产实现。
 *
 *   node --import tsx test/fixtures/preview-cloud.ts
 *   COACH_PREVIEW_PORT=8787 COACH_PREVIEW_HLS_URL=<m3u8-url> node --import tsx ...
 *
 * 账号（口令均为 preview-pass）：
 * - `coach-student`：预置已开通课程权限；
 * - `coach-disabled`：已停用，登录返回 403 account_disabled；
 * - 其余账号在插件里注册即创建，默认未开通课程权限（登录后落未开通提示）。
 * 开通 / 取消开通是开关式切换：
 *   curl "http://127.0.0.1:8787/fixture/access?username=<name>"
 */
import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'

const PORT = Number(process.env.COACH_PREVIEW_PORT ?? 8787)
const HOST = '127.0.0.1'
const FIXTURE_ORIGIN = `http://${HOST}:${PORT}`
const HLS_URL =
  process.env.COACH_PREVIEW_HLS_URL ??
  'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8'
/** 可选：SSE 每帧之间的间隔（毫秒），用于演示流式与测试「停止 / 断开」。默认 0。 */
const STREAM_DELAY_MS = Math.max(0, Number(process.env.COACH_PREVIEW_STREAM_DELAY_MS ?? 0) || 0)

const COURSE_ID = 'crs_0123456789abcdef'
const USER_ID = 'usr_0123456789abcdef'
const NOW = () => new Date().toISOString()

interface Grant {
  deviceId: string
  accessToken: string
  refreshToken: string
  expiresAt: string
  userId: string
}

interface Account {
  id: string
  username: string
  password: string
  displayName: string | null
  /** 学员课程权限：未开通时学习类接口一律 403 account_not_authorized。 */
  courseAccess: boolean
  /** 停用账号不能登录，已有 grant 一并失效。 */
  disabled: boolean
}

interface Clip {
  segmentId: string
  label: string
  fromMs: number
  toMs: number
  playable: boolean
}

interface FixtureSection {
  id: string
  courseId: string
  order: number
  title: string
  body: string
  clips: Clip[]
}

interface FixtureCourse {
  id: string
  title: string
  overview: string
  /** 封面样图序号（仓库原型的 cover-N.svg）；null = 无封面，学员端回退首字色块。 */
  cover: number | null
  chapterTitle: string
  updatedAt: string
}

const accounts = new Map<string, Account>([
  [
    'coach-student',
    {
      id: USER_ID,
      username: 'coach-student',
      password: 'preview-pass',
      displayName: '本地联调学员',
      courseAccess: true,
      disabled: false,
    },
  ],
  [
    'coach-disabled',
    {
      id: 'usr_disabled00000000',
      username: 'coach-disabled',
      password: 'preview-pass',
      displayName: null,
      courseAccess: true,
      disabled: true,
    },
  ],
])

const accountsById = new Map<string, Account>([...accounts.values()].map((account) => [account.id, account]))

/** 课程封面样图与学员端原型同源（docs/prototype/assets/cover-N.svg）；文件缺席时按无封面处理。 */
const PROTOTYPE_ASSETS = new URL('../../../../docs/prototype/assets/', import.meta.url)
const coverSvgCache = new Map<number, string | null>()
function coverSvg(index: number): string | null {
  if (coverSvgCache.has(index)) return coverSvgCache.get(index) ?? null
  const file = new URL(`cover-${index}.svg`, PROTOTYPE_ASSETS)
  const svg = existsSync(file) ? readFileSync(file, 'utf8') : null
  coverSvgCache.set(index, svg)
  return svg
}

const accessGrants = new Map<string, Grant>()
const refreshGrants = new Map<string, Grant>()
let balance = 20
const ledger: Array<{
  id: string
  delta: number
  reason: string
  summary: string | null
  createdAt: string
}> = [
  {
    id: 'led_initial_grant',
    delta: 20,
    reason: 'signup_grant',
    summary: '新学员赠额（本地联调）',
    createdAt: NOW(),
  },
]
const completed = new Set<string>()

interface FixtureAnswer {
  requestId: string
  outcome: 'answered' | 'not_covered'
  answer: string
  citations: Array<{
    number: number
    segmentId: string
    label: string
    courseId: string
    sectionId: string
    sectionTitle: string
  }>
  nearest: Array<{ courseId: string; sectionId: string; title: string }>
  usage: { charged: number; balance: number; unit: '次' }
}

const idempotentAnswers = new Map<string, FixtureAnswer>()

function chunkText(text: string, size: number): string[] {
  const pieces: string[] = []
  for (let index = 0; index < text.length; index += size) {
    pieces.push(text.slice(index, index + size))
  }
  return pieces
}

/** 四门演示课：主课两节带原片片段 / 12 类课件样例，其余是只有正文的轻量节。 */
const COURSES: FixtureCourse[] = [
  {
    id: COURSE_ID,
    title: '趋势的阻尼运动',
    overview: '用结构、级别与回撤节奏，建立可验证的趋势判断。',
    cover: 1,
    chapterTitle: '第一章 · 看结构',
    updatedAt: NOW(),
  },
  {
    id: 'crs_1111111111111111',
    title: '趋势交易理论：结构与节奏',
    overview: '从高低点结构出发，分清推动与回调，找到可以验证的入场位置。',
    cover: 2,
    chapterTitle: '第一章 · 导论',
    updatedAt: '2026-12-21T08:00:00.000+08:00',
  },
  {
    id: 'crs_2222222222222222',
    title: '风控与仓位管理',
    overview: '开仓前先定亏损边界，按风险分配仓位，让每一笔交易的代价可计算。',
    cover: 3,
    chapterTitle: '第一章 · 先定亏损',
    updatedAt: '2026-12-12T10:30:00.000+08:00',
  },
  {
    id: 'crs_3333333333333333',
    title: '交易纪律与心态',
    overview: '把判断写成流程：什么情况做、什么情况不做、做错怎么处理。',
    cover: null,
    chapterTitle: '第一章 · 纪律',
    updatedAt: '2026-11-28T19:00:00.000+08:00',
  },
]

function courseOf(courseId: string): FixtureCourse | undefined {
  return COURSES.find((course) => course.id === courseId)
}

const sections = new Map<string, FixtureSection>()

sections.set('1-1', {
  id: '1-1',
  courseId: COURSE_ID,
  order: 1,
  title: '趋势的定义',
  clips: [
    {
      segmentId: 'seg-trend-def',
      label: '趋势的定义 · 原片 00:08',
      fromMs: 8000,
      toMs: 28000,
      playable: true,
    },
  ],
  body: [
    '# 趋势不是一根 K 线',
    '',
    '趋势是高低点**同向抬高**或**同向降低**的持续过程。先看结构，再做判断。',
    '',
    ':::think title=先想一步',
    '如果高低点不再同向抬高，这段趋势还成立吗？',
    ':::',
    '',
    ':::cards',
    '{"items":[{"num":"01","title":"看方向","desc":"高点和低点是否同向移动"},{"num":"02","title":"看级别","desc":"这段结构属于哪个时间尺度"},{"num":"03","title":"看节奏","desc":"回撤力度是否逐次衰减"}]}',
    ':::',
    '',
    '[[unit:seg-trend-def|原片 00:08]] 是本节对应的原片片段。',
    '',
    ':::figure figureId=fig_0123456789abcdef caption="趋势结构与回撤节奏（本地联调示意）"',
    ':::',
    '',
    ':::replay code=600519 caption="逐根回放"',
    ':::',
  ].join('\n'),
})

sections.set('1-2', {
  id: '1-2',
  courseId: COURSE_ID,
  order: 2,
  title: '阻尼运动的节奏',
  clips: [
    {
      segmentId: 'seg-damping',
      label: '阻尼运动 · 原片 00:12',
      fromMs: 12000,
      toMs: 32000,
      playable: true,
    },
  ],
  body: [
    '# 回撤越来越浅',
    '',
    '把同向摆动的高低点连起来，观察**回撤力度**是否逐次衰减。',
    '',
    ':::clip unitId=seg-damping caption="听老师讲阻尼运动"',
    ':::',
    '',
    ':::warn title=常见误判',
    '只看一根 K 线的涨跌，容易把噪声当成趋势。',
    ':::',
    '',
    ':::timeline',
    '{"events":[{"date":"2026-01-05","title":"上涨段开始","desc":"高低点同向抬高"},{"date":"2026-02-12","title":"第一次回撤","desc":"力度较前一次减弱"},{"date":"2026-03-20","title":"第二次回撤","desc":"回撤继续变浅"}]}',
    ':::',
  ].join('\n'),
})

function addSection(courseId: string, sectionId: string, order: number, title: string, body: string): void {
  sections.set(sectionId, { id: sectionId, courseId, order, title, body, clips: [] })
}

function sectionsOf(courseId: string): FixtureSection[] {
  return [...sections.values()]
    .filter((section) => section.courseId === courseId)
    .sort((left, right) => left.order - right.order)
}

const STRUCTURE = 'crs_1111111111111111'
addSection(STRUCTURE, '2-1', 1, '趋势的三种方向', [
  '# 方向由结构决定',
  '',
  '把相邻的高点与低点连起来看：**同向抬高**是上升趋势，同向降低是下降趋势，来回重叠就是震荡。',
  '',
  ':::think title=先想一步',
  '一段行情里高低点不再创新高，也没有跌破前低，它更像哪一种？',
  ':::',
  '',
  ':::cards',
  '{"items":[{"num":"01","title":"上升","desc":"高点与低点依次抬高"},{"num":"02","title":"下降","desc":"高点与低点依次降低"},{"num":"03","title":"震荡","desc":"高低点在区间内重叠"}]}',
  ':::',
].join('\n'))
addSection(STRUCTURE, '2-2', 2, '推动与回调', [
  '# 回调是趋势的一部分',
  '',
  '趋势以**推动**与**回调**交替推进。回调的深度与时间，决定了下一次入场的位置。',
  '',
  ':::warn title=常见误判',
  '把一次正常回调当成反转，是追涨杀跌的根源。',
  ':::',
].join('\n'))
addSection(STRUCTURE, '2-3', 3, '级别与嵌套', [
  '# 大级别里套着小级别',
  '',
  '同一段行情，在不同时间尺度上可能方向相反。先确定自己交易的**级别**，再在这个级别里看结构。',
  '',
  ':::note title=记住',
  '级别不清，方向判断就没有意义。',
  ':::',
].join('\n'))

const RISK = 'crs_2222222222222222'
addSection(RISK, '3-1', 1, '先定亏损边界', [
  '# 进场之前先想好在哪里认错',
  '',
  '每一笔交易在开仓前都要回答：**如果判断错了，在哪里退出？** 这个位置决定了单笔风险。',
  '',
  ':::bignum',
  '{"items":[{"value":"1%","label":"单笔风险上限（示例）"},{"value":"0","label":"没有止损位的交易"}]}',
  ':::',
].join('\n'))
addSection(RISK, '3-2', 2, '按风险分配仓位', [
  '# 仓位 = 可承受亏损 ÷ 每股风险',
  '',
  '先定可承受的亏损金额，再用入场价与止损价的差去除，得到仓位。价格离止损越远，仓位越小。',
].join('\n'))

addSection('crs_3333333333333333', '4-1', 1, '纪律是一套流程', [
  '# 把判断写成清单',
  '',
  '纪律不是意志力，而是**事先写好的流程**：符合条件就做，不符合就不做，做错按预案处理。',
].join('\n'))

const FIGURE_SVG = [
  '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="260" viewBox="0 0 640 260">',
  '<rect width="640" height="260" rx="16" fill="#171c26"/>',
  '<path d="M40 210 L130 180 L210 190 L295 140 L370 150 L450 95 L550 50" fill="none" stroke="#3DBE9B" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>',
  '<path d="M130 180 L210 190 L295 140 L370 150 L450 95" fill="none" stroke="#6ea8ff" stroke-width="2" stroke-dasharray="6 8"/>',
  '<g fill="#f4f5f7" font-family="sans-serif" font-size="18">',
  '<text x="40" y="42">趋势结构 · 本地联调示意</text>',
  '</g>',
  '<g fill="#9aa4b2" font-family="sans-serif" font-size="13">',
  '<text x="40" y="236">高点与低点同向抬高，回撤逐次变浅</text>',
  '</g></svg>',
].join('')

function token(): string {
  return randomBytes(24).toString('base64url')
}

function grant(userId: string): Grant {
  return {
    deviceId: `dev_${randomUUID()}`,
    accessToken: token(),
    refreshToken: token(),
    expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    userId,
  }
}

function remember(value: Grant): Grant {
  accessGrants.set(value.accessToken, value)
  refreshGrants.set(value.refreshToken, value)
  return value
}

function issueGrant(userId: string): Grant {
  return remember(grant(userId))
}

function revoke(value: Grant): void {
  accessGrants.delete(value.accessToken)
  refreshGrants.delete(value.refreshToken)
}

/** 各节上次学习位置（毫秒）：由 /v1/catalog/progress 写入，大纲与课程卡进度同源。 */
const positions = new Map<string, number>()

function summaryOf(course: FixtureCourse) {
  const list = sectionsOf(course.id)
  const done = list.filter((section) => completed.has(section.id)).length
  return {
    id: course.id,
    title: course.title,
    overview: course.overview,
    coverUrl: course.cover === null ? null : `/v1/media/covers/${course.id}`,
    sectionCount: list.length,
    completedSectionCount: done,
    progress: list.length === 0 ? 0 : Math.round((done / list.length) * 100),
    updatedAt: course.updatedAt,
  }
}

function outlineOf(course: FixtureCourse) {
  return {
    id: course.id,
    title: course.title,
    overview: course.overview,
    updatedAt: course.updatedAt,
    chapters: [
      {
        id: 'chapter-1',
        order: 1,
        title: course.chapterTitle,
        sections: sectionsOf(course.id).map((section) => ({
          id: section.id,
          title: section.title,
          order: section.order,
          completed: completed.has(section.id),
          positionMs: positions.get(section.id) ?? 0,
        })),
      },
    ],
  }
}

const WIDGET_UNIT = 'su_0123456789abcdef'

type FixtureBar = { d: string; o: number; h: number; l: number; c: number; v: number }

function weekBars(start: string, count: number, base: number): FixtureBar[] {
  const startMs = Date.parse(`${start}T00:00:00Z`)
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(startMs + i * 7 * 86400000).toISOString().slice(0, 10)
    const drift = Math.sin(i / 2.2) * 2 + i * 0.9
    const o = Number((base + drift).toFixed(2))
    const c = Number((o + 1.4 + Math.cos(i / 1.7)).toFixed(2))
    const h = Number((Math.max(o, c) + 0.9).toFixed(2))
    const l = Number((Math.min(o, c) - 0.8).toFixed(2))
    return { d, o, h, l, c, v: 100000 + i * 3200 }
  })
}

const ARTIFACT_HTML = [
  '<!DOCTYPE html>',
  '<html lang="zh-CN">',
  '<head>',
  '<style>',
  'body{margin:0;padding:16px;font-family:system-ui,sans-serif;background:var(--p-bg);color:var(--p-ink)}',
  'h3{margin:0 0 10px;font-size:15px}',
  'button{font:inherit;font-size:13px;padding:6px 12px;border-radius:8px;border:1px solid var(--p-line);background:var(--p-soft);color:var(--p-ink);cursor:pointer}',
  'p{margin:10px 0 0;font-size:13px;color:var(--p-mut)}',
  '</style>',
  '</head>',
  '<body>',
  '<h3>回撤到哪里算破坏结构？</h3>',
  '<button id="toggle">切换情形</button>',
  '<p id="out">当前：回撤不破前低——趋势结构仍然有效。</p>',
  '<script>',
  "var states = ['当前：回撤不破前低——趋势结构仍然有效。', '当前：回撤跌破了前一个低点——结构遭到破坏。'];",
  'var i = 0;',
  "document.getElementById('toggle').addEventListener('click', function () { i = 1 - i; document.getElementById('out').textContent = states[i]; });",
  '</script>',
  '</body>',
  '</html>',
].join('\n')

/** 节 1-1 的 12 类课件样例（回放课件被正文 :::replay 内联，其余 11 个单列）。 */
function widgetsFor(id: string): Array<Record<string, unknown>> {
  if (id !== '1-1') return []
  const ok = (name: string, detail: string) => ({ name, status: 'pass', detail })
  const base = (
    index: number,
    type: string,
    spec: Record<string, unknown>,
    extra: Record<string, unknown> = {},
    assertions: Array<{ name: string; status: string; detail: string }> = [ok('specValid', '规格校验通过')],
  ) => ({
    id: `wid_${String(index).padStart(16, '0')}`,
    sectionId: '1-1',
    type,
    code: null as string | null,
    specVersion: 1,
    version: 1,
    spec: { type, specVersion: 1, citations: [WIDGET_UNIT], assertions: {}, ...spec },
    assertions,
    citations: [WIDGET_UNIT],
    ...extra,
  })
  return [
    base(
      1,
      'bar-replay-decision',
      {
        code: '600519',
        window: { from: '2023-04-03', to: '2023-09-29' },
        period: '1w',
        ma: true,
        annotations: [
          { unitId: WIDGET_UNIT, atMs: 8000, kind: 'structure', d: '2023-06-09', label: '高点抬高，结构向上' },
        ],
        decisions: [
          {
            atDate: '2023-05-19',
            question: '这一段高低点同向抬高，趋势更可能如何延续？',
            options: [
              { label: '延续上行', explain: '高低点同向抬高，趋势结构未破坏' },
              { label: '立刻反转', explain: '结构没有破坏之前不预判反转' },
            ],
            correct: '延续上行',
            revealText: '此后一周继续收高，结构保持向上。',
            unitId: WIDGET_UNIT,
            atMs: 8000,
          },
        ],
      },
      { code: '600519', bars: weekBars('2023-04-07', 22, 168) },
      [ok('replayBarsCoverDecisions', '判断点均落在回放区间内')],
    ),
    base(
      2,
      'mcq-quiz',
      {
        question: '判断趋势延续的首要依据是什么？',
        options: [
          { id: 'a', label: '高点与低点依次抬升', explain: '结构高低点同步抬升，方向向上' },
          { id: 'b', label: '单根 K 线涨跌', explain: '单根 K 线不构成方向证据' },
        ],
        answerId: 'a',
        conceptRefs: ['趋势'],
      },
      {},
      [ok('answerUnique', '答案唯一'), ok('termsInConcepts', '术语一致')],
    ),
    base(3, 'pattern-quiz', {
      data: { generator: 'uptrend', seed: 7, bars: 40 },
      question: '哪一张图符合「高低点同向抬高」？',
      options: [
        { id: 'a', label: '上升趋势', generator: 'uptrend', seed: 7, bars: 40, explain: '高低点持续抬升' },
        { id: 'b', label: '震荡区间', generator: 'range', seed: 12, bars: 40, explain: '上下边界反复触碰' },
      ],
      answerId: 'a',
    }),
    base(4, 'calc-trainer', {
      formula: 'position-size',
      inputs: { accountEquity: 100000, riskPerTradePct: 1, entryPrice: 20, stopPrice: 18 },
      examples: [
        {
          inputs: { accountEquity: 100000, riskPerTradePct: 1, entryPrice: 20, stopPrice: 18 },
          answer: 500,
        },
      ],
    }),
    base(5, 'flashcards', {
      cards: [
        { front: '趋势', back: '高低点同向抬高或同向降低的持续过程。', conceptRef: '趋势' },
        { front: '结构', back: '由一连串高低点组成的走势骨架。', conceptRef: '结构' },
        { front: '回撤', back: '趋势过程中逆主方向的短暂摆动。', conceptRef: '回撤' },
      ],
    }),
    base(6, 'checklist', {
      title: '趋势延续的观察清单',
      items: [
        { text: '高低点是否同向抬高', conceptRef: '结构' },
        { text: '回撤力度是否逐次衰减', conceptRef: '回撤' },
        { text: '回撤是否不破前一个低点', conceptRef: '结构' },
      ],
    }),
    base(7, 'timeline-explorer', {
      nodes: [{ conceptRef: '趋势' }, { conceptRef: '结构' }, { conceptRef: '回撤' }],
      edges: [
        { from: '趋势', to: '结构', kind: 'related' },
        { from: '结构', to: '回撤', kind: 'prerequisite' },
      ],
    }),
    base(8, 'kline-annotator', {
      data: { generator: 'uptrend', seed: 5, bars: 40 },
      task: '在这段上升趋势上标出趋势线：起点和终点分别取哪一根？',
      explain: '锚点取两次回撤的低点，连线向右上方延伸。',
      solution: { trendline: { startIdx: 0, endIdx: 39 } },
      annotations: [
        { idx: 4, label: '回撤低点', kind: 'structure' },
        { idx: 30, label: '高点抬高', kind: 'rhythm' },
      ],
    }),
    base(9, 'step-reveal', {
      data: { generator: 'uptrend', seed: 7, bars: 40 },
      steps: [
        {
          title: '先找结构',
          fromIdx: 0,
          toIdx: 19,
          markers: [{ idx: 4, label: '低点' }],
          conclusion: '高低点依次抬高，方向向上。',
        },
        {
          title: '再看回撤',
          fromIdx: 20,
          toIdx: 39,
          markers: [{ idx: 28, label: '回撤' }],
          conclusion: '回撤不破前低，趋势延续。',
        },
      ],
      finalConclusion: '方向与回撤节奏共同确认趋势延续。',
    }),
    base(10, 'image-juxtaposition', {
      left: { figureId: 'fig_0123456789abcdef' },
      right: { generator: 'range', seed: 12, bars: 40 },
      labels: { left: '趋势结构', right: '震荡区间' },
      captions: { left: '高低点同向抬高', right: '上下边界反复触碰' },
    }),
    base(11, 'branching-scenario', {
      scenario: '价格回撤到前低附近，还没有出现结构破坏。你如何应对？',
      nodes: [
        {
          id: 'n1',
          prompt: '回撤逼近前低，你会怎么做？',
          options: [
            { label: '继续观察结构是否破坏', next: 'n2', feedback: '对：先确认结构，再决定方向。' },
            { label: '立刻判定反转', next: 'n3', feedback: '过早：单次回撤不等于反转。' },
          ],
        },
        {
          id: 'n2',
          prompt: '结构仍未破坏，接下来重点看什么？',
          options: [{ label: '回撤力度是否衰减', next: null, feedback: '对：回撤逐次变浅说明趋势延续。' }],
        },
        {
          id: 'n3',
          prompt: '你判定反转后，价格又创了新高。',
          options: [{ label: '回到结构判断', next: null, feedback: '修正判断：结构未破坏前不预判反转。' }],
        },
      ],
      entryId: 'n1',
      optimalPath: ['n1', 'n2'],
    }),
    base(
      12,
      'interactive-artifact',
      {
        key: 'trend-maze',
        title: '回撤结构小实验',
        html: ARTIFACT_HTML,
      },
      { code: 'trend-maze', stockBars: [{ code: '600519', name: '贵州茅台', bars: weekBars('2023-04-07', 22, 168) }] },
      [ok('artifactSafe', '静态安检通过'), ok('artifactWithinSize', '体积在限额内')],
    ),
  ]
}

function sectionView(id: string) {
  const section = sections.get(id)
  const course = section === undefined ? undefined : courseOf(section.courseId)
  if (section === undefined || course === undefined) return undefined
  return {
    id: section.id,
    courseId: section.courseId,
    courseTitle: course.title,
    title: section.title,
    order: section.order,
    body: section.body,
    dslVersion: 2,
    clips: section.clips,
    figures:
      id === '1-1'
        ? [{ id: 'fig_0123456789abcdef', url: `${FIXTURE_ORIGIN}/fixture/figure.svg`, svg: null, alt: '趋势结构与回撤节奏示意图', caption: '趋势结构与回撤节奏（本地联调示意）' }]
        : [],
    widgets: widgetsFor(id),
    updatedAt: NOW(),
  }
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

function fail(res: ServerResponse, status: number, code: string, message: string): void {
  json(res, status, { error: { code, message } })
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  if (chunks.length === 0) return {}
  try {
    const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/** Bearer accessToken + x-device-id 都对上才算已登录；账号停用后旧 grant 一并失效。 */
function grantOf(req: IncomingMessage): Grant | undefined {
  const header = req.headers.authorization
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) return undefined
  const value = accessGrants.get(header.slice(7))
  if (value === undefined) return undefined
  if (req.headers['x-device-id'] !== value.deviceId) return undefined
  const account = accountsById.get(value.userId)
  return account === undefined || account.disabled ? undefined : value
}

function sessionUserOf(account: Account) {
  return {
    id: account.id,
    username: account.username,
    role: 'student',
    displayName: account.displayName,
    courseAccess: account.courseAccess,
  }
}

/** 学习类接口（目录 / 节详情 / 播放 / 进度 / 问答）：未开通课程权限一律 403 account_not_authorized。 */
function requireEntitled(res: ServerResponse, account: Account): boolean {
  if (account.courseAccess) return true
  fail(res, 403, 'account_not_authorized', '账号尚未开通学习权限，请联系管理员开通')
  return false
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? `${HOST}:${PORT}`}`)
  const path = url.pathname
  const method = req.method ?? 'GET'

  if (method === 'GET' && path === '/health') {
    json(res, 200, { ok: true, service: 'trend-coach-preview-cloud', protocolVersion: 1 })
    return
  }
  if (method === 'GET' && path === '/fixture/figure.svg') {
    res.writeHead(200, { 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': 'no-store' })
    res.end(FIGURE_SVG)
    return
  }
  // 开通 / 取消开通课程权限（开关式）：对应运营台的「开通课程权限」。
  if (method === 'GET' && path === '/fixture/access') {
    const account = accounts.get(url.searchParams.get('username') ?? '')
    if (account === undefined) {
      fail(res, 404, 'not_found', '没有这个账号')
      return
    }
    account.courseAccess = !account.courseAccess
    console.log(`[fixture] ${account.username} 课程权限：${account.courseAccess ? '已开通' : '已取消开通'}`)
    json(res, 200, { username: account.username, courseAccess: account.courseAccess })
    return
  }
  // 课程封面签名地址的替身：Host 媒体代理不带凭据直接取图，故放在鉴权之前。
  const cover = /^\/v1\/media\/covers\/([^/]+)$/.exec(path)
  if (method === 'GET' && cover !== null) {
    const course = courseOf(decodeURIComponent(cover[1]!))
    const svg = course === undefined || course.cover === null ? null : coverSvg(course.cover)
    if (svg === null) {
      fail(res, 404, 'not_found', '这门课没有封面')
      return
    }
    res.writeHead(200, { 'content-type': 'image/svg+xml; charset=utf-8', 'cache-control': 'no-store' })
    res.end(svg)
    return
  }

  const startSession = (account: Account, status: number): void => {
    const grant = issueGrant(account.id)
    json(res, status, {
      token: `web_${randomUUID()}`,
      expiresAt: grant.expiresAt,
      user: sessionUserOf(account),
      grant,
    })
  }
  if (method === 'POST' && (path === '/v1/auth/login' || path === '/v1/auth/register')) {
    const body = await readJson(req)
    const username = typeof body.username === 'string' ? body.username : ''
    const password = typeof body.password === 'string' ? body.password : ''
    if (path === '/v1/auth/register') {
      if (!/^[a-z][a-z0-9_.-]{2,31}$/.test(username) || password.length < 8) {
        fail(res, 400, 'invalid_request', '用户名须为 3–32 位且以小写字母开头，口令至少 8 位')
        return
      }
      if (accounts.has(username)) {
        fail(res, 409, 'conflict', '该用户名已被占用')
        return
      }
      const account: Account = {
        id: `usr_${randomBytes(8).toString('hex')}`,
        username,
        password,
        displayName: null,
        courseAccess: false,
        disabled: false,
      }
      accounts.set(username, account)
      accountsById.set(account.id, account)
      console.log(`[fixture] 新注册账号 ${username}（未开通）：curl "${FIXTURE_ORIGIN}/fixture/access?username=${username}" 可开通`)
      startSession(account, 201)
      return
    }
    const account = accounts.get(username)
    if (account === undefined || account.password !== password) {
      fail(res, 401, 'invalid_credentials', '用户名或口令不正确')
      return
    }
    if (account.disabled) {
      fail(res, 403, 'account_disabled', '账号已停用，请联系管理员')
      return
    }
    startSession(account, 200)
    return
  }
  if (method === 'POST' && path === '/v1/auth/refresh') {
    const body = await readJson(req)
    const current = typeof body.refreshToken === 'string' ? refreshGrants.get(body.refreshToken) : undefined
    if (current === undefined) {
      fail(res, 401, 'unauthenticated', '刷新令牌已失效')
      return
    }
    revoke(current)
    json(res, 200, { grant: issueGrant(current.userId) })
    return
  }
  if (method === 'POST' && path === '/v1/auth/revoke') {
    const current = grantOf(req)
    if (current !== undefined) revoke(current)
    json(res, 200, { ok: true })
    return
  }

  if (path.startsWith('/v1/')) {
    const grant = grantOf(req)
    if (grant === undefined) {
      fail(res, 401, 'unauthenticated', '登录已失效，请重新登录')
      return
    }
    await handleApi(req, res, url, accountsById.get(grant.userId)!)
  }
}

async function handleApi(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  account: Account,
): Promise<void> {
  const path = url.pathname
  const method = req.method ?? 'GET'

  if (method === 'GET' && path === '/v1/auth/me') {
    json(res, 200, { user: sessionUserOf(account) })
    return
  }
  if (method === 'GET' && path === '/v1/catalog/courses') {
    if (!requireEntitled(res, account)) return
    json(res, 200, { courses: COURSES.map(summaryOf) })
    return
  }
  const courseMatch = /^\/v1\/catalog\/courses\/([^/]+)$/.exec(path)
  if (method === 'GET' && courseMatch !== null) {
    if (!requireEntitled(res, account)) return
    const course = courseOf(decodeURIComponent(courseMatch[1]!))
    if (course === undefined) {
      fail(res, 404, 'not_found', '这门课不存在')
      return
    }
    json(res, 200, { course: outlineOf(course) })
    return
  }

  const playback = /^\/v1\/catalog\/sections\/([^/]+)\/playback$/.exec(path)
  if (method === 'POST' && playback !== null) {
    if (!requireEntitled(res, account)) return
    const id = decodeURIComponent(playback[1]!)
    const section = sections.get(id)
    if (section === undefined) {
      fail(res, 404, 'not_found', '这一节不存在')
      return
    }
    const body = await readJson(req)
    const clip = section.clips.find((candidate) => candidate.segmentId === body.segmentId)
    if (clip === undefined) {
      fail(res, 404, 'segment_not_found', '该引用片段已不可用，内容可能已经更新')
      return
    }
    json(res, 200, {
      playback: {
        url: HLS_URL,
        expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
        fromMs: clip.fromMs,
        toMs: clip.toMs,
        segmentId: clip.segmentId,
      },
    })
    return
  }

  const detail = /^\/v1\/catalog\/sections\/([^/]+)$/.exec(path)
  if (method === 'GET' && detail !== null) {
    if (!requireEntitled(res, account)) return
    const section = sectionView(decodeURIComponent(detail[1]!))
    if (section === undefined) {
      fail(res, 404, 'not_found', '这一节不存在')
      return
    }
    json(res, 200, { section })
    return
  }

  if (method === 'POST' && path === '/v1/catalog/progress') {
    if (!requireEntitled(res, account)) return
    const body = await readJson(req)
    const sectionId = typeof body.sectionId === 'string' ? body.sectionId : ''
    const positionMs = typeof body.positionMs === 'number' ? body.positionMs : 0
    const section = sections.get(sectionId)
    if (section === undefined) {
      fail(res, 404, 'not_found', '这一节不存在')
      return
    }
    positions.set(sectionId, positionMs)
    if (positionMs >= 15_000) completed.add(sectionId)
    json(res, 200, {
      progress: {
        courseId: section.courseId,
        sectionId,
        positionMs,
        completed: completed.has(sectionId),
      },
    })
    return
  }

  if (method === 'POST' && path === '/v1/qa/ask/stream') {
    if (!requireEntitled(res, account)) return
    const body = await readJson(req)
    const question = typeof body.question === 'string' ? body.question.trim() : ''
    const key = typeof body.idempotencyKey === 'string' ? body.idempotencyKey : ''
    if (question === '' || question.length > 2000) {
      fail(res, 400, 'invalid_request', '问题不能为空或过长')
      return
    }
    if (key.length < 8 || key.length > 128) {
      fail(res, 400, 'invalid_request', '幂等键不合法')
      return
    }
    const context =
      typeof body.context === 'object' && body.context !== null
        ? (body.context as Record<string, unknown>)
        : undefined
    const sectionTitle = typeof context?.sectionTitle === 'string' ? context.sectionTitle : undefined
    let answer = idempotentAnswers.get(key) as FixtureAnswer | undefined
    if (answer === undefined) {
      if (question.includes('量子') || question.includes('不覆盖')) {
        answer = {
          requestId: `req_${randomUUID()}`,
          outcome: 'not_covered',
          answer: '',
          citations: [],
          nearest: [
            { courseId: COURSE_ID, sectionId: '1-1', title: '趋势的定义' },
            { courseId: COURSE_ID, sectionId: '1-2', title: '阻尼运动的节奏' },
          ],
          usage: { charged: 0, balance, unit: '次' },
        }
      } else if (balance < 1) {
        fail(res, 409, 'quota_exhausted', '额度不足，请充值后继续')
        return
      } else {
        balance -= 1
        ledger.unshift({
          id: `led_${randomUUID()}`,
          delta: -1,
          reason: 'student_qa',
          summary: sectionTitle === undefined ? '问答 · 课程范围' : `问答 · ${sectionTitle}`,
          createdAt: NOW(),
        })
        answer = {
          requestId: `req_${randomUUID()}`,
          outcome: 'answered',
          answer: `按教材的思路，先看高低点是否同向移动，再看这段结构属于哪个级别，最后看回撤力度是否逐次衰减。\n\n本次回答来自本地联调服务，用来验证引用回跳和额度展示。`,
          citations: [
            {
              number: 1,
              segmentId: 'seg-trend-def',
              label: '原片 00:08',
              courseId: COURSE_ID,
              sectionId: '1-1',
              sectionTitle: '趋势的定义',
            },
            {
              number: 2,
              segmentId: 'seg-damping',
              label: '原片 00:12',
              courseId: COURSE_ID,
              sectionId: '1-2',
              sectionTitle: '阻尼运动的节奏',
            },
          ],
          nearest: [],
          usage: { charged: 1, balance, unit: '次' },
        }
      }
      idempotentAnswers.set(key, answer)
    }
    const frame = (event: unknown): string => `data: ${JSON.stringify(event)}\n\n`
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
    })
    let aborted = false
    res.once('close', () => {
      aborted = true
    })
    const writeFrame = async (event: unknown): Promise<boolean> => {
      if (aborted || res.writableEnded || res.destroyed) return false
      res.write(frame(event))
      if (STREAM_DELAY_MS > 0) await new Promise((resolve) => setTimeout(resolve, STREAM_DELAY_MS))
      return !(aborted || res.writableEnded || res.destroyed)
    }
    if (answer.citations.length > 0) {
      if (!(await writeFrame({ type: 'citations', requestId: answer.requestId, citations: answer.citations }))) return
    }
    for (const piece of chunkText(answer.answer, 18)) {
      if (!(await writeFrame({ type: 'delta', text: piece }))) return
    }
    if (aborted || res.writableEnded || res.destroyed) return
    res.end(frame({ type: 'done', response: answer }))
    return
  }

  if (method === 'GET' && path === '/v1/billing/summary') {
    json(res, 200, {
      balance,
      unit: '次',
      ledger: ledger.slice(0, 20),
      rechargeUrl: null,
    })
    return
  }

  fail(res, 404, 'not_found', '本地联调服务没有这个接口')
}

const server = createServer((req, res) => {
  void handle(req, res).catch((error: unknown) => {
    console.error('preview cloud error', error)
    if (!res.headersSent) fail(res, 500, 'internal_error', '本地联调服务内部错误')
    else res.end()
  })
})

server.listen(PORT, HOST, () => {
  console.log(`trend-coach preview cloud: http://${HOST}:${PORT}`)
  console.log(`HLS fixture source: ${HLS_URL}`)
  console.log('账号（口令 preview-pass）：coach-student 已开通 · coach-disabled 已停用 · 插件内注册的账号默认未开通')
})

