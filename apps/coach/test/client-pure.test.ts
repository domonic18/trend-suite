import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { ARTIFACT_THEME_VARS } from '@trend-suite/contracts'
import { accountInitial, accountLabel } from '../src/client/account.js'
import { buildAskPrompt } from '../src/client/ask-prompt.js'
import type { Translate } from '../src/client/errors.js'
import { formatClock, formatLocalTime } from '../src/client/format.js'
import { parseCoachFence } from '../src/client/fence-model.js'
import { resolveHostTheme } from '../src/client/hostTheme.js'
import { requestCoachJump, setCoachPanelOpener, subscribeCoachJump } from '../src/client/jump.js'
import { en, zh } from '../src/client/locales.js'
import {
  historyTimeLabel,
  selectHistoryRows,
  type HistorySessionListLike,
} from '../src/client/history.js'
import { COACH_CSS, COACH_SHELL_CSS } from '../src/client/styles.js'
import {
  BRAND_THEMES,
  BRAND_THEME_IDS,
  createBrandThemeController,
  isBuiltInPreference,
  nextAppearance,
  normalizeDurable,
  resolveBrandThemeId,
  type MediaQueryEventLike,
  type ThemeSnapshotLike,
} from '../src/client/theme.js'
import {
  COACH_CITATIONS_FENCE,
  COACH_NEAREST_FENCE,
  COACH_USAGE_FENCE,
} from '../src/shared/model.js'

function translator(dict: Record<string, string>): Translate {
  return (key, params) =>
    (dict[key] ?? key).replace(/\{(\w+)\}/g, (_match, name: string) => String(params?.[name] ?? ''))
}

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

test('额度流水时间显示稳定', () => {
  assert.match(formatLocalTime('2026-12-22T10:00:00.000+08:00'), /^2026-12-22 \d\d:\d\d$/)
  assert.equal(formatLocalTime('not-a-date'), 'not-a-date')
})

test('parseCoachFence：识别引用 / 最近知识点 / 额度三种围栏', () => {
  const citations = parseCoachFence(
    COACH_CITATIONS_FENCE,
    JSON.stringify({
      citations: [
        {
          number: 1,
          segmentId: 'seg_1',
          label: '原片 00:08',
          courseId: 'course-1',
          sectionId: '1-1',
          sectionTitle: '趋势的定义',
        },
      ],
    }),
  )
  assert.deepEqual(citations, {
    kind: 'citations',
    citations: [
      {
        number: 1,
        segmentId: 'seg_1',
        label: '原片 00:08',
        courseId: 'course-1',
        sectionId: '1-1',
        sectionTitle: '趋势的定义',
      },
    ],
  })
  assert.deepEqual(
    parseCoachFence(
      COACH_NEAREST_FENCE,
      JSON.stringify({ topics: [{ courseId: 'course-1', sectionId: '1-1', title: '趋势的定义' }] }),
    ),
    {
      kind: 'nearest',
      topics: [{ courseId: 'course-1', sectionId: '1-1', title: '趋势的定义' }],
    },
  )
  assert.deepEqual(
    parseCoachFence(COACH_USAGE_FENCE, JSON.stringify({ charged: 1, balance: null, unit: '次' })),
    { kind: 'usage', usage: { charged: 1, balance: null, unit: '次' } },
  )
})

test('parseCoachFence：未知语言、坏 JSON、空数组与形状不符返回 null', () => {
  assert.equal(parseCoachFence('json', '{"citations":[]}'), null)
  assert.equal(parseCoachFence(COACH_CITATIONS_FENCE, 'not json'), null)
  assert.equal(parseCoachFence(COACH_CITATIONS_FENCE, '[]'), null)
  assert.equal(parseCoachFence(COACH_CITATIONS_FENCE, JSON.stringify({ citations: [] })), null)
  assert.equal(parseCoachFence(COACH_CITATIONS_FENCE, JSON.stringify({ citations: [{ number: 1 }] })), null)
  assert.equal(parseCoachFence(COACH_NEAREST_FENCE, JSON.stringify({ topics: [] })), null)
  assert.equal(parseCoachFence(COACH_USAGE_FENCE, JSON.stringify({ charged: -1, balance: 0, unit: '次' })), null)
  assert.equal(parseCoachFence(COACH_USAGE_FENCE, JSON.stringify({ charged: 1, balance: 0, unit: '元' })), null)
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

test('COACH_CSS：课程头部操作贴右（空态无面包屑也不贴左），左侧树与最近提问字号放大', () => {
  assert.match(COACH_CSS, /\.tc-courseBar \.tc-headActions \{ margin-inline-start: auto; \}/)
  assert.match(COACH_CSS, /\.tc-treeCourse \{[^}]*font-size: 13px/)
  assert.match(COACH_CSS, /\.tc-treeSection \{[^}]*font-size: 13px/)
  assert.match(COACH_CSS, /\.tc-treeChapterTitle \{[^}]*font-size: 12px/)
  assert.match(COACH_CSS, /\.tc-recentRow \{[^}]*font-size: 13px/)
})

test('COACH_CSS：三栏（目录 / 课件 / 伴学对话）与折叠阅读条样式齐备，窄屏对话变抽屉', () => {
  assert.match(COACH_CSS, /\.tc-courseBody \{[^}]*grid-template-columns: 244px minmax\(0, 1fr\) 348px/)
  assert.match(COACH_CSS, /\.tc-courseChat \{/)
  assert.match(COACH_CSS, /\.tc-chatInput \{/)
  assert.match(COACH_CSS, /\.tc-readBar \{/)
  assert.match(COACH_CSS, /@container \(max-width: 900px\) \{[\s\S]*?\.tc-courseBody\.tc-chatOpen \.tc-courseChat \{ transform: none; \}/)
  assert.ok(!COACH_CSS.includes('.tc-courseRail'), '旧右栏「本节栏」样式应已移除')
  assert.ok(!COACH_CSS.includes('.tc-histRow'), '旧历史提问样式应已移除')
})

test('DslBody：Prose 传入 headingIds:false 时不渲染 tc-h-N id（对话面板防撞阅读区大纲）', () => {
  const source = readFileSync(new URL('../src/client/DslBody.tsx', import.meta.url), 'utf8')
  assert.match(source, /headingIds = true/)
  assert.match(source, /const id = headingIds \? headingId\(headingCursor\) : undefined/)
  const chat = readFileSync(new URL('../src/client/ChatPanel.tsx', import.meta.url), 'utf8')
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
  assert.doesNotMatch(COACH_SHELL_CSS, legacyJade)
  assert.match(COACH_CSS, /--k-down: #0f9d76/)
  assert.ok(!COACH_SHELL_CSS.includes('.tc-heroMark'), 'hero 光晕应已移除')
  assert.doesNotMatch(COACH_CSS, /linear-gradient|radial-gradient/)
  assert.doesNotMatch(COACH_SHELL_CSS, /linear-gradient|radial-gradient/)
  const iconsSource = readFileSync(new URL('../src/client/icons.tsx', import.meta.url), 'utf8')
  const brandMarkStart = iconsSource.indexOf('export function BrandMark')
  const brandMark = iconsSource.slice(brandMarkStart, brandMarkStart + 700)
  assert.doesNotMatch(brandMark, /linear-gradient/)
  assert.match(brandMark, /var\(--dsw-alias-brand-primary/)
  assert.doesNotMatch(COACH_CSS + COACH_SHELL_CSS, /font-size: 14\.5px/)
  assert.match(COACH_CSS, /\.tc-readerTitle \{[^}]*text-wrap: balance/)
  assert.match(COACH_CSS, /\.tc-prose h2, \.tc-prose h3, \.tc-prose h4, \.tc-prose h5 \{[^}]*text-wrap: balance/)
  assert.match(COACH_CSS, /\.tc-prose p \{[^}]*text-wrap: pretty/)
  assert.match(COACH_CSS, /\.tc-courseTitle \{[^}]*text-wrap: balance/)
  assert.match(COACH_SHELL_CSS, /\.tc-heroTitle \{[^}]*text-wrap: balance/)
  assert.match(COACH_SHELL_CSS, /\.tc-heroLead \{[^}]*font-size: 15px/)
  assert.match(COACH_SHELL_CSS, /\.tc-heroLead \{[^}]*text-wrap: pretty/)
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

test('账号芯片与菜单：菜单语义与余额懒取、面板登出兜底、品牌栏头像与两套样式', () => {
  const menu = readFileSync(new URL('../src/client/AccountMenu.tsx', import.meta.url), 'utf8')
  assert.match(menu, /aria-haspopup="menu"/)
  assert.match(menu, /aria-expanded=\{open\}/)
  assert.match(menu, /role="menu"/)
  assert.match(menu, /role="menuitem"/)
  assert.match(menu, /apiRequest<StudentBillingSummaryResponse>\('\/billing\/summary'\)/)
  assert.match(menu, /event\.key !== 'Escape'/)
  const panel = readFileSync(new URL('../src/client/CoursePanel.tsx', import.meta.url), 'utf8')
  assert.match(panel, /<AccountMenu /)
  assert.match(panel, /void loadAccount\(\)/)
  assert.match(panel, /clearAccount\(\)/)
  const brandBar = readFileSync(new URL('../src/client/BrandBar.tsx', import.meta.url), 'utf8')
  assert.match(brandBar, /className="tc-brandAccount"/)
  assert.match(brandBar, /void loadAccount\(\)/)
  assert.match(COACH_CSS, /\.tc-accountMenu \{[^}]*position: absolute/)
  const narrowStart = COACH_CSS.indexOf('@container (max-width: 900px)')
  const narrowBlock = COACH_CSS.slice(narrowStart, COACH_CSS.indexOf('@container (max-width: 700px)', narrowStart))
  assert.match(narrowBlock, /\.tc-accountName \{ display: none; \}/)
  assert.match(narrowBlock, /\.tc-account \{ padding: 3px;[^}]*border-radius: 50%; \}/)
  assert.match(COACH_SHELL_CSS, /\.tc-brandAccount \{[^}]*border-radius: 50%/)
  assert.ok(zh['account.menuLabel'].length > 0)
  assert.ok(en['account.menuLabel'].length > 0)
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
  assert.equal(nextAppearance('light'), 'dark')
  assert.equal(nextAppearance('dark'), 'system')
  assert.equal(nextAppearance('system'), 'light')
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

  controller.cycleAppearance()
  assert.equal(controller.getDurable(), 'system')
  controller.cycleAppearance()
  assert.equal(controller.getDurable(), 'light')
  controller.dispose()
  const afterDispose = fake.calls.length
  fake.fireMedia(true)
  assert.equal(fake.calls.length, afterDispose, 'dispose 后不再响应')
})

test('历史提问：过滤空白与子代理/侧会话，按更新时间倒序并截断到上限', () => {
  const state: HistorySessionListLike = {
    ids: ['a', 'b', 'c', 'd', 'e'],
    byId: {
      a: { id: 'a', title: ' 趋势是什么 ', updatedAt: 100 },
      b: { id: 'b', title: '空白', blank: true, updatedAt: 500 },
      c: { id: 'c', title: '子代理', origin: 'subagent', updatedAt: 400 },
      d: { id: 'd', title: '', origin: 'rewind', updatedAt: 300 },
      e: { id: 'e', title: '侧会话', origin: 'side', updatedAt: 200 },
    },
  }
  assert.deepEqual(selectHistoryRows(state), [
    { id: 'd', title: '', updatedAt: 300 },
    { id: 'a', title: '趋势是什么', updatedAt: 100 },
  ])
  assert.deepEqual(
    selectHistoryRows({ byId: state.byId ?? {} }, 1).map((row) => row.id),
    ['d'],
    '无 ids 时退回 byId 键集合',
  )
  const many: HistorySessionListLike = {
    ids: [],
    byId: Object.fromEntries(
      Array.from({ length: 25 }, (_, index) => [
        `s${index}`,
        { id: `s${index}`, title: `问题 ${index}`, updatedAt: index },
      ]),
    ),
  }
  const rows = selectHistoryRows(many)
  assert.equal(rows.length, 20)
  assert.equal(rows[0]?.id, 's24')
  assert.equal(rows[19]?.id, 's5')
  assert.deepEqual(selectHistoryRows(null), [])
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

test('COACH_SHELL_CSS：品牌栏、hero 与宿主覆盖规则都在', () => {
  assert.match(COACH_SHELL_CSS, /\.tc-brandBar\b/)
  assert.match(COACH_SHELL_CSS, /\.tc-appearance\b/)
  assert.match(COACH_SHELL_CSS, /\.tc-heroIntro\b/)
  assert.match(COACH_SHELL_CSS, /\.tc-composerPlaceholder\b/)
  assert.match(COACH_SHELL_CSS, /\[data-conversation-header-leading\]/)
  assert.match(COACH_SHELL_CSS, /\[data-tc-brandbar\]/)
  assert.match(COACH_SHELL_CSS, /\[data-tc-hero\]/)
})
