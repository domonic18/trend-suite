import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { ARTIFACT_THEME_VARS } from '@trend-suite/contracts'
import type { StudentCourseOutline, StudentCourseSummary } from '@trend-suite/contracts'
import { accountInitial, accountLabel } from '../src/client/features/shell/account.js'
import { authRequestBody, validateAuthForm } from '../src/client/features/auth/auth-form.js'
import { buildAskPrompt } from '../src/client/features/chat/ask-prompt.js'
import { ApiError } from '../src/client/lib/api.js'
import { errorText, isAuthError } from '../src/client/lib/errors.js'
import type { Translate } from '../src/client/lib/errors.js'
import { formatClock, formatLocalTime, formatMonthDay } from '../src/client/lib/format.js'
import { resolveHostTheme } from '../src/client/lib/hostTheme.js'
import { groupSessions, historyTimeLabel, sessionLabel, sessionStamp } from '../src/client/features/chat/history.js'
import { requestCoachJump, setCoachPanelOpener, subscribeCoachJump } from '../src/client/lib/jump.js'
import {
  CHAT_DEFAULT_WIDTH,
  CHAT_MAX_WIDTH,
  CHAT_MIN_WIDTH,
  CHAT_WIDTH_VAR,
  DEFAULT_LAYOUT,
  MENU_WIDTH,
  TOC_WIDTH,
  clampChatWidth,
  clampLayout,
  courseCardStatus,
  filterCourses,
  gridTemplateFor,
  parseLayoutJson,
  tocProgress,
} from '../src/client/features/course/layout.js'
import { en, zh } from '../src/client/locales.js'
import { COACH_CSS } from '../src/client/styles.js'
import {
  BRAND_THEMES,
  BRAND_THEME_IDS,
  createBrandThemeController,
  isBuiltInPreference,
  normalizeDurable,
  resolveBrandThemeId,
  type MediaQueryEventLike,
  type ThemeSnapshotLike,
} from '../src/client/features/shell/theme.js'

function translator(dict: Record<string, string>): Translate {
  return (key, params) =>
    (dict[key] ?? key).replace(/\{(\w+)\}/g, (_match, name: string) => String(params?.[name] ?? ''))
}

const clientFile = (path: string): URL => new URL(`../src/client/${path}`, import.meta.url)
const source = (path: string): string => readFileSync(clientFile(path), 'utf8')
/** 课程特性的全部源码拼在一起：断言关心「面板有这个行为」，不关心它落在哪个文件。 */
const courseSources = (): string => {
  const dir = clientFile('features/course/')
  return readdirSync(dir)
    .filter((name) => /\.tsx?$/.test(name))
    .map((name) => readFileSync(new URL(name, dir), 'utf8'))
    .join('\n')
}
/** src 下的相对路径清单（POSIX 分隔），用来查「某个文件不该存在」与遍历源码。 */
const srcFiles = (): string[] => readdirSync(new URL('../src', import.meta.url), { recursive: true }).map((name) => String(name).replaceAll('\\', '/'))
const twoColumn = `${MENU_WIDTH}px minmax(0, 1fr)`
const threeColumn = `${MENU_WIDTH}px minmax(0, 1fr) var(${CHAT_WIDTH_VAR}, ${CHAT_DEFAULT_WIDTH}px)`
const fourColumn = `${MENU_WIDTH}px ${TOC_WIDTH}px minmax(0, 1fr) var(${CHAT_WIDTH_VAR}, ${CHAT_DEFAULT_WIDTH}px)`

test('预填模板：只留短引导语、不拼节标题（范围走结构化上下文）；中英四个模板与云端规范化口径一致', () => {
  const text = '趋势的本质是什么'
  for (const dict of [zh, en]) {
    for (const prompt of [buildAskPrompt(translator(dict), null), buildAskPrompt(translator(dict), text)]) {
      assert.ok(!prompt.includes('{title}'), '模板不再有标题占位')
      assert.ok(!/《|》|"about this/i.test(prompt), '模板不带标题或旧版长引导语')
    }
    assert.ok(buildAskPrompt(translator(dict), text).includes(text), '选中原文进预填')
  }
  assert.equal(buildAskPrompt(translator(zh), null), '本节：\n')
  assert.equal(buildAskPrompt(translator(zh), text), '这段内容：\n“趋势的本质是什么”\n')
  assert.equal(buildAskPrompt(translator(en), null), 'This section:\n')
  assert.equal(buildAskPrompt(translator(en), text), 'This passage:\n"趋势的本质是什么"\n')
})

test('学习时间：毫秒转 mm:ss / h:mm:ss，负数与非法值显示为 00:00', () => {
  assert.equal(formatClock(0), '00:00')
  assert.equal(formatClock(42_000), '00:42')
  assert.equal(formatClock(62_500), '01:02')
  assert.equal(formatClock(3_723_000), '1:02:03')
  assert.equal(formatClock(-1), '00:00')
  assert.equal(formatClock(Number.NaN), '00:00')
})

test('时间显示：流水到分钟、课程卡只取月-日；非法日期各自回退', () => {
  assert.match(formatLocalTime('2026-12-22T10:00:00.000+08:00'), /^2026-12-22 \d\d:\d\d$/)
  assert.equal(formatLocalTime('not-a-date'), 'not-a-date')
  assert.equal(formatMonthDay('2026-12-22T10:00:00.000+08:00'), '12-22')
  assert.equal(formatMonthDay('2026-01-05T23:59:59.000+08:00'), '01-05')
  assert.equal(formatMonthDay('not-a-date'), '', '无效日期给空串，调用方省略「更新」')
})

test('登录态失效判定：过期 / 设备失配 / 账号停用退出登录态；未开通与口令错误留在原地并给人话', () => {
  for (const code of ['auth_expired', 'device_mismatch', 'account_disabled']) {
    assert.equal(isAuthError(new ApiError(code, 401, 'x')), true, code)
  }
  for (const code of ['account_not_authorized', 'invalid_credentials', 'network_error']) {
    assert.equal(isAuthError(new ApiError(code, 403, 'x')), false, code)
  }
  assert.equal(isAuthError(new Error('device_mismatch')), false, '只认 BFF 错误')

  const t = translator(zh)
  assert.equal(errorText(new ApiError('account_not_authorized', 403, 'raw'), t), zh['error.account_not_authorized'])
  assert.equal(errorText(new ApiError('invalid_credentials', 401, ''), t), zh['error.invalid_credentials'])
  assert.equal(errorText(new ApiError('account_disabled', 403, ''), t), zh['error.account_disabled'])
  assert.equal(errorText(new ApiError('auth_expired', 401, ''), translator(en)), en['error.auth_expired'])
})

test('jump 桥：面板未挂载时暂存一次，订阅时立即取走；点击先开面板再派发', () => {
  let opened = 0
  setCoachPanelOpener(() => {
    opened += 1
  })
  const seen: unknown[] = []
  requestCoachJump({
    kind: 'section',
    topic: { courseId: 'course-1', sectionId: '1-2', title: '阻尼运动的节奏' },
  })
  assert.equal(opened, 1)
  const unsubscribe = subscribeCoachJump((jump) => seen.push(jump))
  assert.equal(seen.length, 1)
  assert.equal((seen[0] as { kind: string }).kind, 'section')

  requestCoachJump({
    kind: 'citation',
    citation: {
      number: 1,
      segmentId: 'seg_1',
      label: '原片 00:08',
      courseId: 'course-1',
      sectionId: '1-1',
      sectionTitle: '趋势的定义',
    },
  })
  assert.equal(opened, 2)
  assert.equal(seen.length, 2)
  assert.equal((seen[1] as { kind: string }).kind, 'citation')
  unsubscribe()

  requestCoachJump({
    kind: 'section',
    topic: { sectionId: '1-3', title: '无课程 id' },
  })
  assert.equal(opened, 3)
  assert.equal(seen.length, 2, '退订后不再接收')
  const again = subscribeCoachJump((jump) => seen.push(jump))
  assert.equal(seen.length, 3, '无订阅者时暂存的跳转在重新订阅时补发')
  again()
})

test('宿主主题判定：DSH theme-source 优先，其次 body 暗色属性，最后系统偏好', () => {
  assert.equal(resolveHostTheme({ dsThemeSource: 'dark', dsDarkAttr: false, prefersDark: false }), 'dark')
  assert.equal(resolveHostTheme({ dsThemeSource: 'light', dsDarkAttr: true, prefersDark: true }), 'light')
  assert.equal(resolveHostTheme({ dsThemeSource: 'system', dsDarkAttr: true, prefersDark: false }), 'dark')
  assert.equal(resolveHostTheme({ dsThemeSource: 'system', dsDarkAttr: false, prefersDark: true }), 'dark')
  assert.equal(resolveHostTheme({ dsThemeSource: undefined, dsDarkAttr: false, prefersDark: false }), 'light')
  assert.equal(resolveHostTheme({ dsThemeSource: undefined, dsDarkAttr: true, prefersDark: false }), 'dark')
})

test('面板布局：对话宽度夹取、旧存储兼容；目录与对话各自折叠，窄屏依次改抽屉', () => {
  assert.equal(clampChatWidth(100), CHAT_MIN_WIDTH)
  assert.equal(clampChatWidth(9999), CHAT_MAX_WIDTH)
  assert.equal(clampChatWidth(420.6), 421)
  assert.equal(clampChatWidth(Number.NaN), CHAT_DEFAULT_WIDTH)
  assert.deepEqual(clampLayout(null), DEFAULT_LAYOUT)
  assert.deepEqual(clampLayout([480]), DEFAULT_LAYOUT)
  assert.deepEqual(clampLayout({ chatWidth: 'wide', chatCollapsed: 'yes', tocCollapsed: 'yes' }), DEFAULT_LAYOUT)
  assert.deepEqual(clampLayout({ chatWidth: 480, chatCollapsed: true }), {
    chatWidth: 480,
    chatCollapsed: true,
    tocCollapsed: false,
  })
  assert.deepEqual(parseLayoutJson(null), DEFAULT_LAYOUT)
  assert.deepEqual(parseLayoutJson(''), DEFAULT_LAYOUT)
  assert.deepEqual(parseLayoutJson('{not json'), DEFAULT_LAYOUT)
  assert.deepEqual(parseLayoutJson('{"chatWidth":9999,"chatCollapsed":true,"tocCollapsed":true}'), {
    chatWidth: CHAT_MAX_WIDTH,
    chatCollapsed: true,
    tocCollapsed: true,
  })
  const parsed = parseLayoutJson(null)
  parsed.tocCollapsed = true
  assert.equal(DEFAULT_LAYOUT.tocCollapsed, false, '返回拷贝，不污染默认值')

  const open = { chatWidth: 348, chatCollapsed: false, tocCollapsed: false }
  assert.equal(gridTemplateFor(1440, open, true), fourColumn)
  assert.equal(gridTemplateFor(1101, open, true), fourColumn, '1101 起目录占独立列')
  assert.equal(gridTemplateFor(1100, open, true), threeColumn, '1100 及以下目录改抽屉、不占列')
  assert.equal(gridTemplateFor(901, open, true), threeColumn, '901 起对话栏占列')
  assert.equal(
    gridTemplateFor(1440, { chatWidth: 480, chatCollapsed: false, tocCollapsed: false }, true),
    fourColumn,
    '对话列宽由 CSS 变量驱动，模板里只有默认值',
  )
  assert.equal(
    gridTemplateFor(1440, { ...open, tocCollapsed: true }, true),
    `${MENU_WIDTH}px 0px minmax(0, 1fr) var(${CHAT_WIDTH_VAR}, ${CHAT_DEFAULT_WIDTH}px)`,
  )
  assert.equal(
    gridTemplateFor(1440, { ...open, chatCollapsed: true }, true),
    `${MENU_WIDTH}px ${TOC_WIDTH}px minmax(0, 1fr) 0px`,
  )
  assert.equal(gridTemplateFor(1440, open, true, false), threeColumn, '大纲未就绪时不预留目录列')
  assert.equal(gridTemplateFor(900, open, true), twoColumn, '900 及以下对话栏也改抽屉')
  assert.equal(gridTemplateFor(701, open, true), twoColumn)
  assert.equal(gridTemplateFor(1440, open, false), twoColumn, '课程列表视图没有目录与对话栏')
  assert.equal(gridTemplateFor(700, open, true), 'minmax(0, 1fr)', '700 及以下菜单栏隐藏')
  assert.equal(gridTemplateFor(650, open, false), 'minmax(0, 1fr)')
})

function course(overrides: Partial<StudentCourseSummary> = {}): StudentCourseSummary {
  return {
    id: 'crs_0123456789abcdef',
    title: '趋势的阻尼运动',
    overview: null,
    sectionCount: 2,
    completedSectionCount: 0,
    progress: 0,
    updatedAt: '2026-12-20T08:00:00.000+08:00',
    ...overrides,
  }
}

test('课程列表纯函数：课程名搜索大小写不敏感；卡片状态按进度分未开始 / 学习中 / 已完成', () => {
  const courses = [
    course(),
    course({ id: 'crs_1111111111111111', title: 'Risk Control 风控' }),
    course({ id: 'crs_2222222222222222', title: '交易纪律' }),
  ]
  const all = filterCourses(courses, '')
  assert.deepEqual(all, courses)
  assert.notEqual(all, courses, '空查询返回副本')
  assert.deepEqual(filterCourses(courses, '  趋势 ').map((item) => item.id), ['crs_0123456789abcdef'])
  assert.deepEqual(filterCourses(courses, 'risk CONTROL').map((item) => item.id), ['crs_1111111111111111'])
  assert.deepEqual(filterCourses(courses, '不存在的课'), [])

  assert.equal(courseCardStatus(course()), 'idle')
  assert.equal(courseCardStatus(course({ sectionCount: 0, completedSectionCount: 0, progress: 0 })), 'idle')
  assert.equal(courseCardStatus(course({ completedSectionCount: 1, progress: 50 })), 'doing')
  assert.equal(courseCardStatus(course({ completedSectionCount: 0, progress: 20 })), 'doing', '学了一部分同样算学习中')
  assert.equal(courseCardStatus(course({ completedSectionCount: 2, progress: 100 })), 'done')

  const outline: StudentCourseOutline = {
    id: 'crs_0123456789abcdef',
    title: '趋势的阻尼运动',
    overview: null,
    updatedAt: '2026-12-20T08:00:00.000+08:00',
    chapters: [
      {
        id: 'chapter-1',
        title: '第一章 · 看结构',
        order: 1,
        sections: [
          { id: '1-1', title: '趋势的定义', order: 1, completed: true, positionMs: 28000 },
          { id: '1-2', title: '阻尼运动的节奏', order: 2, completed: false, positionMs: 0 },
          { id: '1-3', title: '级别与嵌套', order: 3, completed: true, positionMs: 30000 },
        ],
      },
      { id: 'chapter-2', title: '第二章 · 看节奏', order: 2, sections: [] },
    ],
  }
  assert.deepEqual(tocProgress(outline), { total: 3, done: 2, pct: 67 })
  assert.deepEqual(
    tocProgress({ ...outline, chapters: [] }),
    { total: 0, done: 0, pct: 0 },
    '没有节时不除零',
  )
})

test('登录 / 注册表单校验：登录只查非空（对错由云端判）；注册查用户名形状、口令长度与两次一致', () => {
  const t = translator(zh)
  const register = { mode: 'register', username: 'xiaoming', password: 'correct-horse', confirm: 'correct-horse' } as const
  assert.equal(validateAuthForm({ mode: 'login', username: ' ', password: '', confirm: '' }, t), zh['login.errRequired'])
  assert.equal(
    validateAuthForm({ mode: 'login', username: 'anyone', password: 'short', confirm: '' }, t),
    null,
    '登录不拦短口令：账号与口令是否正确由云端判定',
  )
  assert.equal(validateAuthForm({ ...register, username: 'Xiaoming' }, t), zh['login.errUsername'])
  assert.equal(validateAuthForm({ ...register, username: 'ab' }, t), zh['login.errUsername'])
  assert.equal(validateAuthForm({ ...register, username: '1xiaoming' }, t), zh['login.errUsername'])
  assert.equal(validateAuthForm({ ...register, password: 'short', confirm: 'short' }, t), zh['login.errPassword'])
  assert.equal(validateAuthForm({ ...register, confirm: 'correct-hors2' }, t), zh['login.errConfirm'])
  assert.equal(validateAuthForm({ ...register, username: ' xiaoming ' }, t), null, '用户名去首尾空白后校验')
  assert.equal(validateAuthForm(register, translator(en)), null)

  assert.deepEqual(authRequestBody({ ...register, username: ' xiaoming ', password: ' pass word ' }), {
    username: 'xiaoming',
    password: ' pass word ',
  })
  for (const key of [
    'login.errRequired',
    'login.errUsername',
    'login.errPassword',
    'login.errConfirm',
    'login.submitLogin',
    'login.submitRegister',
    'locked.title',
    'locked.recheck',
    'welcome.title',
    'welcome.cta',
  ] as const) {
    assert.ok(zh[key].length > 0, key)
    assert.ok(en[key].length > 0, key)
  }
})

test('COACH_CSS：.tc-root 覆盖 artifact 主题桥的全部变量（缺一个桥就丢一个 token）', () => {
  const start = COACH_CSS.indexOf('.tc-root {')
  assert.ok(start >= 0)
  const end = COACH_CSS.indexOf('\n}', start)
  const rootBlock = COACH_CSS.slice(start, end)
  for (const name of ARTIFACT_THEME_VARS) {
    assert.ok(rootBlock.includes(`${name}:`), `.tc-root 缺 ${name}`)
  }
})

test('COACH_CSS：正文阅读级与阅读宽（15px / 860px），宽屏与窄屏各就各位', () => {
  assert.match(COACH_CSS, /\.tc-prose \{ font-size: 15px; line-height: 1\.8;/)
  assert.match(COACH_CSS, /\.tc-courseReadInner \{ max-inline-size: 860px;/)
  assert.match(COACH_CSS, /\.tc-prose h2 \{ font-size: 22px; \}/)
  assert.match(COACH_CSS, /\.tc-directiveThink\b/)
  assert.match(COACH_CSS, /\.tc-table\b/)
  assert.match(COACH_CSS, /\.tc-figureSvg\b/)
})

test('COACH_CSS：列宽由脚本内联给出，样式只管侧栏、抽屉与折叠；面包屑可点，旧目录树 / 阅读条 / 最近提问样式已删', () => {
  assert.match(COACH_CSS, /\.tc-courseBar \.tc-headActions \{ margin-inline-start: auto; \}/)
  assert.match(COACH_CSS, /\.tc-courseBody \{[^}]*display: grid;/)
  const bodyStart = COACH_CSS.indexOf('.tc-courseBody {')
  const bodyBlock = COACH_CSS.slice(bodyStart, COACH_CSS.indexOf('\n}', bodyStart))
  assert.ok(!bodyBlock.includes('grid-template-columns'), '列宽走内联 gridTemplateColumns，不在样式里写死')
  assert.match(COACH_CSS, /\.tc-crumbLink \{[^}]*cursor: pointer/)
  assert.match(COACH_CSS, /\.tc-menuRail \{[^}]*var\(--dsw-specific-sidebar-fill/)
  assert.match(COACH_CSS, /\.tc-courseToc \{[^}]*display: flex; flex-direction: column;/)
  assert.match(COACH_CSS, /\.tc-courseToc\.tc-collapsed \{ border-inline-end: 0; visibility: hidden; pointer-events: none; \}/)
  assert.match(COACH_CSS, /@container \(max-width: 1100px\) \{[\s\S]*?\.tc-courseBody\.tc-tocOpen \.tc-courseToc \{[^}]*transform: none;/)
  assert.match(COACH_CSS, /\.tc-courseChat \{/)
  assert.match(COACH_CSS, /\.tc-chatInput \{/)

  assert.match(COACH_CSS, /\.tc-resizer \{[^}]*cursor: col-resize; touch-action: none;/)
  assert.match(
    COACH_CSS,
    new RegExp(`\\.tc-resizerChat \\{ inset-inline-end: calc\\(var\\(${CHAT_WIDTH_VAR}, ${CHAT_DEFAULT_WIDTH}px\\) - 3px\\); \\}`),
    '列缝跟着对话栏宽度变量走，拖动中不必重渲染',
  )
  assert.match(
    COACH_CSS,
    /@container \(min-width: 901px\) \{\s*\.tc-courseChat\.tc-collapsed \{ display: none; \}\s*\}/,
  )
  assert.match(COACH_CSS, /@container \(max-width: 900px\) \{[\s\S]*?\.tc-courseBody\.tc-chatOpen \.tc-courseChat \{ transform: none; \}/)
  assert.match(COACH_CSS, /@container \(max-width: 700px\) \{\s*\.tc-menuRail \{ display: none; \}/)
  for (const legacy of [
    'grid-template-columns: 244px',
    '.tc-courseRail',
    '.tc-histRow',
    '.tc-readBar',
    '.tc-courseTree',
    '.tc-cwToc',
    '.tc-recentRow',
    '.tc-treeCourse',
    '.tc-outlineToggle',
    '.tc-reopenTree',
  ]) {
    assert.ok(!COACH_CSS.includes(legacy), `旧样式应已移除：${legacy}`)
  }
})

test('DslBody：Prose 传入 headingIds:false 时不渲染 tc-h-N id（对话面板防撞阅读区大纲）', () => {
  const dsl = source('features/reader/prose.tsx')
  assert.match(dsl, /headingIds = true/)
  assert.match(dsl, /const id = headingIds \? headingId\(headingCursor\) : undefined/)
  const chat = source('features/chat/ChatMessage.tsx')
  assert.match(chat, /<Prose text=\{message\.text\} headingIds=\{false\} \/>/)
})

test('品牌主题：明暗两份 token 键集合一致、值非空、只用 --dsw- 变量', () => {
  const lightKeys = Object.keys(BRAND_THEMES.light.tokens).sort()
  const darkKeys = Object.keys(BRAND_THEMES.dark.tokens).sort()
  assert.deepEqual(lightKeys, darkKeys)
  assert.ok(lightKeys.length >= 50)
  for (const theme of [BRAND_THEMES.light, BRAND_THEMES.dark]) {
    for (const key of Object.keys(theme.tokens)) {
      assert.ok(key.startsWith('--dsw-'), `token 名前缀不对：${key}`)
      assert.ok((theme.tokens[key] ?? '').trim().length > 0, `token 值为空：${key}`)
    }
  }
  assert.notEqual(BRAND_THEMES.light.id, BRAND_THEMES.dark.id)
  assert.equal(BRAND_THEMES.light.colorScheme, 'light')
  assert.equal(BRAND_THEMES.dark.colorScheme, 'dark')
  assert.notEqual(BRAND_THEMES.light.tokens['--dsw-alias-bg-base'], BRAND_THEMES.dark.tokens['--dsw-alias-bg-base'])
})

test('品牌主题靛蓝：明亮 #4F46E5 / 暗黑 #818CF8，暗色 hover 更亮保证 on-color 对比度，语义绿保留', () => {
  const light = BRAND_THEMES.light.tokens
  const dark = BRAND_THEMES.dark.tokens
  assert.equal(light['--dsw-alias-brand-primary'], '#4F46E5')
  assert.equal(light['--dsw-alias-brand-text'], '#4338CA')
  assert.equal(light['--dsw-alias-button-primary-fill'], '#4F46E5')
  assert.equal(light['--dsw-alias-button-primary-hover'], '#4338CA')
  assert.equal(light['--dsw-alias-link'], '#4338CA')
  assert.equal(light['--dsw-alias-label-on-color'], '#ffffff')
  assert.equal(light['--dsw-alias-state-success-primary'], '#0e9f6e')
  assert.equal(dark['--dsw-alias-brand-primary'], '#818CF8')
  assert.equal(dark['--dsw-alias-brand-text'], '#A5B4FC')
  assert.equal(dark['--dsw-alias-button-primary-fill'], '#818CF8')
  assert.equal(dark['--dsw-alias-button-primary-hover'], '#A5B4FC')
  assert.equal(dark['--dsw-alias-link'], '#A5B4FC')
  assert.equal(dark['--dsw-alias-label-on-color'], '#0F1222')
  assert.equal(dark['--dsw-alias-label-primary-foreground'], '#0F1222')
  assert.equal(dark['--dsw-alias-brand-primary-invert'], '#0F1222')
  const legacyJade = /#17936f|#3dbe9b|#2fa383|#10795c|#2a5c4e|#a9dccd|#0b1512|rgba\(23,\s*147,\s*111|rgba\(61,\s*190,\s*155/i
  for (const theme of [BRAND_THEMES.light, BRAND_THEMES.dark]) {
    for (const value of Object.values(theme.tokens)) assert.doesNotMatch(value, legacyJade)
  }
})

test('瑞士极简视觉：样式与品牌标无玉绿无渐变无光晕，K 线绿跌保留，正文单一 15px + text-wrap', () => {
  const legacyJade = /#17936f|#3dbe9b|#2fa383|#10795c|玉绿|rgba\(61,\s*190,\s*155/i
  assert.doesNotMatch(COACH_CSS, legacyJade)
  assert.match(COACH_CSS, /--k-down: #0f9d76/)
  assert.doesNotMatch(COACH_CSS, /linear-gradient|radial-gradient/)
  const iconsSource = source('lib/icons.tsx')
  const brandMarkStart = iconsSource.indexOf('export function BrandMark')
  assert.ok(brandMarkStart >= 0)
  const brandMark = iconsSource.slice(brandMarkStart, brandMarkStart + 700)
  assert.doesNotMatch(brandMark, /linear-gradient/)
  assert.match(brandMark, /var\(--dsw-alias-brand-primary/)
  assert.doesNotMatch(COACH_CSS, /font-size: 14\.5px/)
  assert.match(COACH_CSS, /\.tc-prose h2, \.tc-prose h3, \.tc-prose h4, \.tc-prose h5 \{[^}]*text-wrap: balance/)
  assert.match(COACH_CSS, /\.tc-prose p \{[^}]*text-wrap: pretty/)
  assert.match(COACH_CSS, /\.tc-courseTitle \{[^}]*text-wrap: balance/)
  assert.match(COACH_CSS, /\.tc-welcomeTitle \{[^}]*text-wrap: balance/)
  assert.match(COACH_CSS, /\.tc-welcomeLead \{[^}]*text-wrap: pretty/)
  assert.match(COACH_CSS, /\.tc-welcomeGo \{[^}]*background: var\(--dsw-alias-brand-primary\)/)
  assert.match(COACH_CSS, /\.tc-authSubmit \{[^}]*background: var\(--dsw-alias-brand-primary\)/)
  // 明亮主题的 bg-overlay 是白色：拿它调阴影或抽屉遮罩会变成一层白雾（菜单面片用它当底色是对的）。
  assert.doesNotMatch(COACH_CSS, /box-shadow:[^;}]*--dsw-alias-bg-overlay/)
  assert.doesNotMatch(COACH_CSS, /\.tc-chatOpen::after \{[^}]*--dsw-alias-bg-overlay/)
})

test('reduced-motion：全部动画停，只留 spinner 慢转', () => {
  const start = COACH_CSS.indexOf('@media (prefers-reduced-motion: reduce)')
  assert.ok(start > 0)
  const block = COACH_CSS.slice(start, COACH_CSS.indexOf('\n}', start) + 2)
  assert.match(block, /\.tc-root \*, \.tc-root \*::before, \.tc-root \*::after \{[^}]*animation: none !important/)
  assert.match(block, /\.tc-root \.tc-spinner \{ animation: tc-spin 2\.5s linear infinite !important; \}/)
})

test('账号芯片纯函数：显示名优先、空白回退账号名；首字按码点取且拉丁大写', () => {
  assert.equal(accountLabel({ displayName: '本地联调学员', username: 'coach-student' }), '本地联调学员')
  assert.equal(accountLabel({ displayName: null, username: 'coach-student' }), 'coach-student')
  assert.equal(accountLabel({ displayName: '   ', username: 'coach-student' }), 'coach-student')
  assert.equal(accountInitial('本地联调学员'), '本')
  assert.equal(accountInitial('coach-student'), 'C')
  assert.equal(accountInitial('  élève'), 'É')
  assert.equal(accountInitial(''), '?')
})

test('账号芯片与菜单：菜单语义与余额懒取、面板登出兜底；未登录页与未开通提示只有外观钮', () => {
  const menu = source('features/shell/AccountMenu.tsx')
  assert.match(menu, /aria-haspopup="menu"/)
  assert.match(menu, /aria-expanded=\{open\}/)
  assert.match(menu, /role="menu"/)
  assert.match(menu, /role="menuitem"/)
  assert.match(menu, /useBillingSummaryOnce\(open\)/)
  const dismissible = source('lib/hooks/useDismissibleMenu.ts')
  assert.match(menu, /useDismissibleMenu\(\)/)
  assert.match(dismissible, /event\.key !== 'Escape'/)
  const billing = source('features/billing/api.ts')
  assert.match(billing, /apiRequest<StudentBillingSummaryResponse>\('\/billing\/summary'\)/)
  const panel = courseSources()
  assert.match(panel, /<AccountMenu /)
  assert.match(panel, /void loadAccount\(\)/)
  assert.match(panel, /clearAccount\(\)/)
  assert.match(COACH_CSS, /\.tc-accountMenu \{[^}]*position: absolute/)
  const narrowStart = COACH_CSS.indexOf('@container (max-width: 900px)')
  const narrowBlock = COACH_CSS.slice(narrowStart, COACH_CSS.indexOf('@container (max-width: 700px)', narrowStart))
  assert.match(narrowBlock, /\.tc-accountName \{ display: none; \}/)
  assert.match(narrowBlock, /\.tc-account \{ padding: 3px;[^}]*border-radius: 50%; \}/)

  const shell = source('features/shell/ViewShell.tsx')
  assert.match(shell, /<AppearanceButton /)
  for (const view of ['features/auth/WelcomeView.tsx', 'features/auth/LoginView.tsx', 'features/auth/LockedView.tsx']) {
    const viewSource = source(view)
    assert.match(viewSource, /<ViewShell /, view)
    assert.ok(!viewSource.includes('AccountMenu'), `${view} 不显示账号钮`)
  }
  assert.ok(zh['account.menuLabel'].length > 0)
  assert.ok(en['account.menuLabel'].length > 0)
})
test('外观钮：图标即当前模式，点开三选一菜单且当前项打勾（原型 .appear 同源），不再点击循环', () => {
  const button = source('features/shell/AppearanceButton.tsx')
  assert.match(button, /aria-haspopup="menu"/)
  assert.match(button, /aria-expanded=\{open\}/)
  assert.match(button, /role="menu"/)
  assert.match(button, /role="menuitemradio"/)
  assert.match(button, /aria-checked=\{durable === value\}/)
  assert.match(button, /appearance\.setAppearance\(value\)/)
  assert.match(button, /useDismissibleMenu\(\)/)
  assert.doesNotMatch(button, /cycleAppearance|tc-appearanceValue/)
  assert.match(COACH_CSS, /\.tc-appearanceWrap \{[^}]*position: relative/)
  assert.match(COACH_CSS, /\.tc-appearanceMenu \{[^}]*position: absolute/)
  assert.match(COACH_CSS, /\.tc-appearanceOption\[aria-checked="true"\] \.tc-appearanceCheck \{ opacity: 1; \}/)
  assert.doesNotMatch(COACH_CSS, /tc-appearanceValue|tc-headAppearance/)
  assert.equal(zh['appearance.title'], '外观')
  assert.equal(en['appearance.title'], 'Appearance')
})

test('品牌主题判定：内置三态、品牌 id 与未知值分别归一', () => {
  assert.ok(isBuiltInPreference('light'))
  assert.ok(isBuiltInPreference('dark'))
  assert.ok(isBuiltInPreference('system'))
  assert.ok(!isBuiltInPreference(BRAND_THEME_IDS.light))
  assert.equal(normalizeDurable('system'), 'system')
  assert.equal(normalizeDurable(BRAND_THEME_IDS.dark), 'dark')
  assert.equal(normalizeDurable(BRAND_THEME_IDS.light), 'light')
  assert.equal(normalizeDurable('mystery'), 'light')
  assert.equal(resolveBrandThemeId('light', true), BRAND_THEME_IDS.light)
  assert.equal(resolveBrandThemeId('dark', false), BRAND_THEME_IDS.dark)
  assert.equal(resolveBrandThemeId('system', true), BRAND_THEME_IDS.dark)
  assert.equal(resolveBrandThemeId('system', false), BRAND_THEME_IDS.light)
  assert.equal(resolveBrandThemeId('mystery', true), BRAND_THEME_IDS.light)
})

/** 模拟宿主 ThemeRuntime：setTheme 后 preference 等于传入 id 并同步派发 theme/change。 */
function fakeThemeHost(initial: string, prefersDark: boolean) {
  let preference = initial
  let darkMedia = prefersDark
  const handlers = new Set<(snapshot: ThemeSnapshotLike) => void>()
  const calls: string[] = []
  const snapshot = (): ThemeSnapshotLike => ({
    preference,
    active: {
      id: preference,
      colorScheme: preference === BRAND_THEME_IDS.dark || preference === 'dark' ? 'dark' : 'light',
    },
  })
  const mediaListeners = new Set<(event: MediaQueryEventLike) => void>()
  const mql = {
    get matches() {
      return darkMedia
    },
    addEventListener: (_type: 'change', handler: (event: MediaQueryEventLike) => void) => {
      mediaListeners.add(handler)
    },
    removeEventListener: (_type: 'change', handler: (event: MediaQueryEventLike) => void) => {
      mediaListeners.delete(handler)
    },
  }
  const emit = (): void => {
    for (const handler of [...handlers]) handler(snapshot())
  }
  return {
    calls,
    mql,
    host: {
      getTheme: snapshot,
      setTheme: (id: string) => {
        calls.push(id)
        preference = id
        emit()
      },
      subscribe: (handler: (snapshot: ThemeSnapshotLike) => void) => {
        handlers.add(handler)
        return () => {
          handlers.delete(handler)
        }
      },
      matchMedia: () => mql,
    },
    setPreference: (id: string) => {
      preference = id
      emit()
    },
    fireMedia: (matches: boolean) => {
      darkMedia = matches
      for (const handler of [...mediaListeners]) handler({ matches })
    },
  }
}

test('主题映射：启动即切品牌负责 id；内置偏好外部写入后重新映射并更新持久值', () => {
  const fake = fakeThemeHost('dark', false)
  const controller = createBrandThemeController(fake.host)
  assert.equal(controller.getDurable(), 'dark')
  assert.equal(fake.host.getTheme().preference, BRAND_THEME_IDS.dark)
  assert.deepEqual(fake.calls, [BRAND_THEME_IDS.dark])

  let notified = 0
  controller.subscribe(() => {
    notified += 1
  })
  fake.setPreference('light')
  assert.equal(controller.getDurable(), 'light')
  assert.equal(fake.host.getTheme().preference, BRAND_THEME_IDS.light)
  assert.equal(notified, 1)
  controller.dispose()
})

test('主题映射：system 跟随系统明暗，媒体变化只在 system 时切换', () => {
  const fake = fakeThemeHost('system', true)
  const controller = createBrandThemeController(fake.host)
  assert.equal(controller.getDurable(), 'system')
  assert.equal(fake.host.getTheme().preference, BRAND_THEME_IDS.dark)

  fake.fireMedia(false)
  assert.equal(fake.host.getTheme().preference, BRAND_THEME_IDS.light)

  controller.setAppearance('dark')
  assert.equal(controller.getDurable(), 'dark')
  assert.equal(fake.host.getTheme().preference, BRAND_THEME_IDS.dark)
  const callsBefore = fake.calls.length
  fake.fireMedia(false)
  assert.equal(fake.calls.length, callsBefore, '非 system 偏好不随系统媒体切换')

  controller.setAppearance('system')
  assert.equal(controller.getDurable(), 'system')
  fake.fireMedia(true)
  assert.equal(fake.host.getTheme().preference, BRAND_THEME_IDS.dark, 'system 偏好随系统媒体切换')
  controller.dispose()
  const afterDispose = fake.calls.length
  fake.fireMedia(true)
  assert.equal(fake.calls.length, afterDispose, 'dispose 后不再响应')
})

test('课程目录：整体左侧独立侧栏，头部与栏内均可开合；不再随正文渲染 details 目录块', () => {
  const body = source('features/course/CourseBody.tsx')
  const panel = source('features/course/useCoursePanel.ts')
  const drawers = source('features/course/usePanelDrawers.ts')
  const header = source('features/course/CourseHeader.tsx')
  const toc = source('features/course/CourseToc.tsx')
  assert.ok(body.indexOf('<MenuRail') < body.indexOf('<CourseToc'), '目录紧跟功能菜单栏')
  assert.ok(body.indexOf('<CourseToc') < body.indexOf('<section className="tc-courseRead"'), '目录在阅读区之外')
  assert.match(panel, /panel\.gridTemplate\(inCourse, hasToc\)/)
  assert.match(body, /collapsed=\{toc\.collapsed\}/)
  assert.match(header, /aria-controls=\{COURSE_TOC_ID\}/)
  assert.match(body, /onToggle=\{model\.onToggleToc\}/)
  assert.match(drawers, /if \(panel\.tocDesktop\) panel\.toggleToc\(\)/)
  assert.match(toc, /<aside[\s\S]*?id=\{COURSE_TOC_ID\}/)
  assert.match(toc, /className="tc-iconBtn tc-tocCollapse"/)
  assert.match(toc, /aria-current=\{current \? 'page' : undefined\}/)
  assert.doesNotMatch(toc, /<details|<summary|tc-cwToc/)
  assert.ok(zh['layout.collapseToc'].length > 0 && zh['layout.expandToc'].length > 0)
  assert.ok(en['layout.collapseToc'].length > 0 && en['layout.expandToc'].length > 0)
})
test('页版节：format=deck 时整页交给 DeckFrame（零信任 iframe），不再走 DSL 正文', () => {
  const reader = source('features/course/CourseReader.tsx')
  assert.match(reader, /import \{ DeckFrame, WidgetHost \} from '@trend-suite\/widgets'/)
  const view = source('features/course/courseView.ts')
  assert.match(view, /section\?\.format === 'deck' \? \(section\.deck\?\.doc \?\? null\) : null/)
  assert.match(reader, /<DeckFrame doc=\{model\.deckDoc\} title=\{section\.title\} className="tc-deck" \/>/)
  assert.match(reader, /\) : model\.hasBody \? \(/, '页版节之外的非空正文才走 DSL 渲染')
  const styles = source('styles/reader.ts')
  assert.ok(styles.includes('.tc-deck {'), '阅读区给页版帧留白')
})
test('面板状态机：未登录 → 启动页 / 登录注册；未开通 → 提示；已开通 → 课程列表落地 → 课程页', () => {
  const root = source('features/course/CoursePanel.tsx')
  assert.match(
    root,
    /!model\.signedIn \? \(\s*guest\.phase === 'login' \? \(\s*<LoginView[\s\S]*?\) : \(\s*<WelcomeView[\s\S]*?\) : model\.isLocked \? \(\s*<LockedView/,
  )
  assert.match(root, /onStart=\{guest\.onStart\}/)
  const state = source('features/course/panelState.ts')
  assert.match(state, /case 'guest\/login':\s*return state\.phase === 'login' \? state : \{ \.\.\.state, phase: 'login' \}/)
  assert.match(
    state,
    /courseAccess === false \|\|[\s\S]*?state\.coursesError\.code === 'account_not_authorized'/,
    '账号摘要或课程接口任一报未开通都落未开通提示',
  )

  const panel = source('features/course/useCoursePanel.ts')
  const reader = source('features/course/usePanelReader.ts')
  const session = source('features/course/usePanelSession.ts')
  assert.match(panel, /const inCourse = activeCourseId !== null/, '登录后先落课程列表，不自动进课')
  assert.match(reader, /flat\.find\(\(item\) => !item\.section\.completed\) \?\? flat\[0\]/)
  assert.match(reader, /getLastLocation\(\)/, '进课优先回到上次那一节')
  assert.match(
    session,
    /clearAccount\(\)\s*dispatch\(\{ type: 'session\/refresh' \}\)/,
    '「重新检查」清掉账号缓存后重读',
  )

  const all = `${root}\n${panel}\n${courseSources()}`
  for (const marker of [
    '<CourseListView',
    '<MenuRail',
    '<CourseToc',
    'tc-crumbLink',
    'role="separator"',
    'aria-orientation="vertical"',
    'aria-valuemin={CHAT_MIN_WIDTH}',
    'aria-valuemax={CHAT_MAX_WIDTH}',
    'gridTemplateColumns',
    '[CHAT_WIDTH_VAR]',
    'onPointerDown={panel.startChatDrag}',
    'onKeyDown={model.onResizerKeyDown}',
    'tc-reopen tc-reopenChat',
    "dispatch({ type: 'drawer/toc', open: true })",
    'tc-tocToggle',
    'panel.gridTemplate(inCourse, hasToc)',
  ]) {
    assert.ok(all.includes(marker), `课程面板缺 ${marker}`)
  }
  const layout = source('features/course/layout.ts')
  assert.match(layout, /key === 'ArrowLeft'\) return current \+ CHAT_RESIZE_STEP/)
  assert.match(layout, /key === 'Home'\) return CHAT_MIN_WIDTH/)
  for (const legacy of [
    'setActiveCourseId(courses[0]',
    'tc-courseTree',
    'tc-outlineToggle',
    'tc-courseRail',
    'RecentQuestions',
    'AuthView',
    'data-qr',
    '/auth/device/',
  ]) {
    assert.ok(!all.includes(legacy), `面板不应再有：${legacy}`)
  }

  const chat = source('features/chat/ChatPanel.tsx')
  assert.match(chat, /className=\{`tc-courseChat\$\{collapsed \? ' tc-collapsed' : ''\}`\}/)
  assert.match(chat, /aria-hidden=\{collapsed \? 'true' : undefined\}/)
})
test('启动页 / 登录注册 / 未开通提示：不用二维码与设备码，表单只有用户名与口令', () => {
  const welcome = source('features/auth/WelcomeView.tsx')
  assert.match(welcome, /<h1 className="tc-welcomeTitle">\{t\('welcome\.title'\)\}<\/h1>/)
  assert.match(welcome, /t\(`welcome\.p\$\{point\}Title`\)/)
  assert.match(welcome, /POINTS = \[1, 2, 3, 4\]/)
  assert.match(welcome, /onClick=\{onStart\}/)

  const login = source('features/auth/LoginView.tsx')
  assert.match(login, /submitAuth\(mode, form\)/)
  const authApi = source('features/auth/api.ts')
  assert.match(authApi, /apiRequest\(`\/auth\/\$\{mode\}`/)
  assert.match(login, /validateAuthForm\(form, t\)/)
  assert.match(login, /autoComplete="username"/)
  assert.match(login, /autoComplete=\{mode === 'login' \? 'current-password' : 'new-password'\}/)
  assert.match(login, /name="username"/)
  assert.match(login, /name="password"/)
  assert.match(login, /name="confirm"/)
  assert.match(login, /aria-pressed=\{mode === 'login'\}/)
  assert.match(login, /onSubmit=\{\(event\) => void submit\(event\)\} noValidate/, '不用浏览器默认校验气泡，提示走人话')
  for (const legacy of ['qr', 'QR', 'deviceCode', 'userCode', 'verificationUri', '/auth/device/']) {
    assert.ok(!login.includes(legacy), `登录页不应再有：${legacy}`)
  }

  const locked = source('features/auth/LockedView.tsx')
  assert.match(locked, /<h1 className="tc-loginTitle">\{t\('locked\.title'\)\}<\/h1>/)
  assert.match(locked, /onClick=\{onRecheck\}/)
  assert.match(locked, /onClick=\{onLogout\}/)
  assert.ok(!locked.includes('CourseListView'), '未开通不展示课程')
  assert.match(COACH_CSS, /\.tc-loginCard \{/)
  assert.match(COACH_CSS, /\.tc-welcome \{/)
})

test('独立对话面与模型适配器已删除：客户端只挂课程主面板，不再注册模型、工具与提示段', () => {
  const present = new Set(srcFiles())
  for (const file of [
    'client/App.tsx',
    'client/AuthView.tsx',
    'client/Billing.tsx',
    'client/BrandBar.tsx',
    'client/LastQa.tsx',
    'client/ReadBar.tsx',
    'client/RecentQuestions.tsx',
    'client/qr.ts',
    'client/fence-model.ts',
    'host/llm-adapter.ts',
    'host/tools.ts',
  ]) {
    assert.ok(!present.has(file), `${file} 应已删除`)
  }

  const entry = source('index.tsx')
  assert.match(entry, /export const inject = \['slots', 'locale', 'layout', 'theme'\]/)
  assert.equal([...entry.matchAll(/ctx\.slots\.inject\(/g)].length, 1, '只挂 main 一个插槽')
  assert.equal([...entry.matchAll(/ctx\.slots\.register\(/g)].length, 1, '只注册课程主面板')
  assert.match(entry, /ctx\.slots\.inject\('main', /)
  for (const legacy of ['conversation.', 'sidebarRightTabs', 'registerAdapter', 'saveSelection', 'systemPrompt', 'COACH_SHELL_CSS']) {
    assert.ok(!entry.includes(legacy), `客户端入口不应再有：${legacy}`)
  }

  const host = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8')
  for (const legacy of ['registerAdapter', 'saveSelection', 'registerTool', 'systemPrompt']) {
    assert.ok(!host.includes(legacy), `Host 入口不应再有：${legacy}`)
  }
})

test('字典键齐平：zh / en 键集合一致且非空；客户端用到的键都有，字典里没有无人使用的键', () => {
  const zhKeys = Object.keys(zh).sort()
  assert.deepEqual(Object.keys(en).sort(), zhKeys)
  for (const dict of [zh, en]) {
    for (const [key, value] of Object.entries(dict)) assert.ok(value.trim().length > 0, key)
  }

  const files = srcFiles().filter((name) => /^client\/.*\.tsx?$/.test(name) && name !== 'client/locales.ts')
  const text = files.map((name) => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8')).join('\n')
  const used = new Set(
    [...text.matchAll(/\bt\(\s*(['"])([a-zA-Z0-9_.]+)\1/g)].map((match) => match[2]!),
  )
  const templateUsed = (key: string): boolean =>
    /^welcome\.p[1-4](Title|Body)$/.test(key) && text.includes('`welcome.p${point}Title`') && text.includes('`welcome.p${point}Body`')
  const dictionary: Record<string, string> = zh
  for (const key of used) assert.ok(dictionary[key] !== undefined, `客户端用了字典里没有的键：${key}`)
  for (const key of zhKeys) assert.ok(used.has(key) || templateUsed(key), `字典键无人使用：${key}`)
})

test('会话分组：按更新时间倒序分 今天 / 昨天 / 更早，空组不出现、同组保持倒序、不改入参', () => {
  const now = new Date(2026, 11, 30, 15, 0).getTime()
  const DAY = 24 * 60 * 60 * 1000
  const sessions = [
    { id: 'today-old', updatedAt: now - 10 * 60_000 },
    { id: 'earlier-date', updatedAt: new Date(2026, 11, 12, 8, 0).getTime() },
    { id: 'yesterday', updatedAt: now - DAY },
    { id: 'today-new', updatedAt: now - 60_000 },
    { id: 'earlier-days', updatedAt: now - 3 * DAY },
    { id: 'missing', updatedAt: 0 },
  ]
  const groups = groupSessions(sessions, now)
  assert.deepEqual(
    groups.map((group) => [group.key, group.sessions.map((session) => session.id)]),
    [
      ['today', ['today-new', 'today-old']],
      ['yesterday', ['yesterday']],
      ['earlier', ['earlier-days', 'earlier-date', 'missing']],
    ],
  )
  assert.deepEqual(sessions.map((session) => session.id), [
    'today-old',
    'earlier-date',
    'yesterday',
    'today-new',
    'earlier-days',
    'missing',
  ])
  assert.deepEqual(groupSessions([], now), [])
  assert.deepEqual(
    groupSessions([{ id: 'only', updatedAt: new Date(2026, 11, 29, 23, 0).getTime() }], now).map(
      (group) => group.key,
    ),
    ['yesterday'],
  )
})

test('会话标题与相对时间：无题回退未命名；一分钟内刚刚，今天时刻，昨天，更早 N 天前或月-日', () => {
  const now = new Date(2026, 11, 31, 15, 30).getTime()
  const t = translator(zh)
  assert.equal(sessionLabel({ title: '' }, t), zh['chat.untitled'])
  assert.equal(sessionLabel({ title: '趋势是什么' }, t), '趋势是什么')
  assert.equal(sessionStamp(now - 20_000, now, t), zh['chat.justNow'])
  assert.equal(sessionStamp(new Date(2026, 11, 31, 9, 5).getTime(), now, t), '09:05')
  assert.equal(sessionStamp(new Date(2026, 11, 30, 9, 5).getTime(), now, t), zh['chat.groupYesterday'])
  assert.equal(sessionStamp(now - 3 * 24 * 60 * 60 * 1000, now, t), t('chat.daysAgo', { days: 3 }))
  assert.equal(sessionStamp(new Date(2026, 11, 1, 9, 5).getTime(), now, t), '12-1')
  assert.equal(sessionStamp(0, now, t), '', '没有时间就不显示')
})

test('会话列表：标题触发器 + 分组弹层、行内重命名、删除两步确认；最近提问的旧结构已删', () => {
  const chat = source('features/chat/ChatPanel.tsx')
  const menu = source('features/chat/SessionMenu.tsx')
  const row = source('features/chat/SessionRow.tsx')
  assert.match(menu, /className="tc-chatSessionCur"/)
  assert.match(menu, /aria-haspopup="menu"/)
  assert.match(menu, /aria-expanded=\{open\}/)
  assert.match(menu, /className="tc-chatHistoryPop" id=\{menuId\} role="menu"/)
  assert.match(menu, /className="tc-chatNew"/)
  assert.match(menu, /useDismissibleMenu\(\)/, '外点 / Esc 收起与其他头部菜单共用 hook')
  assert.match(row, /maxLength=\{SESSION_TITLE_MAX\}/)
  assert.match(row, /event\.key === 'Enter'[\s\S]{0,120}commitRename\(false\)/)
  assert.match(row, /event\.key === 'Escape'[\s\S]{0,260}commitRename\(true\)/)
  assert.match(row, /renameSession\(courseId, session\.id, draft\)/)
  assert.match(row, /deleteSession\(courseId, session\.id\)/)
  assert.match(row, /switchSession\(courseId, session\.id\)/)
  assert.match(menu, /groupSessions\(chat\.sessions, now\)/)
  assert.match(chat, /newSession\(courseId\)/)
  assert.doesNotMatch(chat, /courseTitle/)

  const store = source('features/chat/chat-store.ts')
  assert.match(store, /sessionTitle\(text\)/)
  assert.doesNotMatch(store, /recent|RecentQuestion/)
  const storage = source('features/chat/chat-storage.ts')
  assert.match(storage, /const CHAT_KEY_PREFIX = 'trend-coach\.chat\.v2\.course\.'/)
  assert.match(storage, /const LEGACY_CHAT_KEY_PREFIX = 'trend-coach\.chat\.v1\.course\.'/)
  assert.match(storage, /CHAT_SESSIONS_PER_COURSE = 20/)
  assert.match(storage, /CHAT_MESSAGES_PER_SESSION = 60/)
  assert.doesNotMatch(source('features/chat/history.ts'), /selectHistoryRows/)

  assert.match(COACH_CSS, /\.tc-chatHistoryPop \{[^}]*position: absolute/)
  assert.match(COACH_CSS, /\.tc-chatSessionRow\.tc-on \{/)
  assert.match(COACH_CSS, /\.tc-chatSessionRow\.tc-confirm \.tc-chatConfirmYes \{/)
  assert.doesNotMatch(COACH_CSS, /tc-recent|tc-chatFocus|tc-chatTitle/)
  const sessionCss = COACH_CSS.slice(COACH_CSS.indexOf('.tc-chatSessionWrap {'), COACH_CSS.indexOf('.tc-chatList {'))
  assert.doesNotMatch(sessionCss, /!important/, '会话列表样式靠选择器特异性压过通用规则')
  assert.match(sessionCss, /\.tc-chatHistoryPop \{[^}]*background: var\(--dsw-alias-bg-overlay\)/, '菜单面片底色用 overlay；阴影用 rgba（明亮主题的 overlay 是纯白）')

  for (const key of [
    'chat.newSession',
    'chat.sessionList',
    'chat.untitled',
    'chat.noSessions',
    'chat.groupToday',
    'chat.groupYesterday',
    'chat.groupEarlier',
    'chat.justNow',
    'chat.daysAgo',
    'chat.rename',
    'chat.delete',
    'chat.deleteConfirm',
    'chat.cancel',
  ] as const) {
    assert.ok((zh[key] ?? '').length > 0, key)
    assert.ok((en[key] ?? '').length > 0, key)
  }
  assert.equal(zh['chat.newSession'], '新对话')
  assert.notEqual(en['chat.newSession'], 'New chat', '烟测用 New chat 正则断言没有 DSH 侧栏按钮')
})
test('历史提问时间标签：今天 HH:MM、昨天、N 天前、更早 M-D、缺失为空', () => {
  const now = new Date(2026, 11, 29, 15, 30).getTime()
  assert.deepEqual(historyTimeLabel(new Date(2026, 11, 29, 9, 5).getTime(), now), {
    kind: 'clock',
    text: '09:05',
  })
  assert.equal(historyTimeLabel(new Date(2026, 11, 28, 23, 0).getTime(), now).kind, 'yesterday')
  const threeDays = historyTimeLabel(new Date(2026, 11, 26, 8, 0).getTime(), now)
  assert.deepEqual(threeDays, { kind: 'daysAgo', text: '', days: 3 })
  assert.deepEqual(historyTimeLabel(new Date(2026, 11, 19, 8, 0).getTime(), now), {
    kind: 'date',
    text: '12-19',
  })
  assert.deepEqual(historyTimeLabel(0, now), { kind: 'none', text: '' })
  assert.deepEqual(historyTimeLabel(Number.NaN, now), { kind: 'none', text: '' })
})
