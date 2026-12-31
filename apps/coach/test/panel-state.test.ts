import assert from 'node:assert/strict'
import test from 'node:test'
import type {
  StudentCourseOutline,
  StudentCourseSummary,
  StudentPlaybackResponse,
  StudentSection,
} from '@trend-suite/contracts'
import { ApiError } from '../src/client/lib/api.js'
import {
  bubblePosition,
  buildQaContext,
  courseStats,
  deckDocOf,
  hasBody,
  parseSectionAst,
  sectionMetaOf,
  seedStoredPositions,
} from '../src/client/features/course/courseView.js'
import { getStoredPosition, setStoredPosition } from '../src/client/features/course/courseStore.js'
import { CHAT_MAX_WIDTH, CHAT_MIN_WIDTH, nextChatWidth } from '../src/client/features/course/layout.js'
import { initialPanelState, isLocked, isSignedIn, panelReducer } from '../src/client/features/course/panelState.js'
import type { CoursePanelState, PanelTarget } from '../src/client/features/course/panelState.js'
import { zh } from '../src/client/locales.js'
import type { Translate } from '../src/client/lib/errors.js'

const dictionary: Record<string, string> = zh
const t: Translate = (key, params) =>
  (dictionary[key] ?? key).replace(/\{(\w+)\}/g, (_match, name: string) => String(params?.[name] ?? ''))

function section(overrides: Partial<StudentSection> = {}): StudentSection {
  return {
    id: 'sec-1',
    courseId: 'crs_1',
    courseTitle: '趋势总论',
    title: '趋势的定义',
    body: '## 标题\n\n正文。',
    dslVersion: 2,
    figures: [],
    widgets: [],
    clips: [],
    ...overrides,
  } as StudentSection
}

function outline(): StudentCourseOutline {
  return {
    id: 'crs_1',
    title: '趋势总论',
    overview: null,
    updatedAt: '2026-12-31T08:00:00.000+08:00',
    chapters: [
      {
        id: 'ch-1',
        title: '第一章',
        order: 1,
        sections: [
          { id: 'sec-1', title: '趋势的定义', order: 1, completed: true, positionMs: 30_000 },
          { id: 'sec-2', title: '级别与嵌套', order: 2, completed: false, positionMs: 20_000 },
        ],
      },
    ],
  }
}

function summary(overrides: Partial<StudentCourseSummary> = {}): StudentCourseSummary {
  return {
    id: 'crs_1',
    title: '趋势总论',
    overview: null,
    sectionCount: 2,
    completedSectionCount: 1,
    progress: 50,
    updatedAt: '2026-12-31T08:00:00.000+08:00',
    ...overrides,
  } as StudentCourseSummary
}

/** 已经读到节、开着对话抽屉、有选中气泡的中间态。 */
function openedState(): CoursePanelState {
  return {
    ...initialPanelState,
    status: { signedIn: true, cloudBaseUrl: 'https://cloud.example', protocolVersion: 1, canConfigure: false },
    courses: [summary()],
    loading: false,
    activeCourseId: 'crs_1',
    outline: outline(),
    target: { courseId: 'crs_1', sectionId: 'sec-1', nonce: 1 },
    section: section(),
    selection: { text: '选中', top: 10, left: 10 },
    chatOpen: true,
    tocDrawerOpen: true,
  }
}

const playback: StudentPlaybackResponse['playback'] = {
  url: '/v1/media/hls/seg-1/index.m3u8',
  expiresAt: '2026-12-31T09:00:00.000+08:00',
  fromMs: 0,
  toMs: 1000,
  segmentId: 'seg-1',
}

test('会话：登出 / 鉴权失败一次清掉会话与阅读态；未登录不算未开通', () => {
  const left = panelReducer(openedState(), { type: 'session/left', notice: 'expired' })
  assert.equal(left.phase, 'login')
  assert.equal(left.authNotice, 'expired')
  assert.equal(left.status?.signedIn, false)
  assert.equal(left.courses, null)
  assert.equal(left.activeCourseId, null)
  assert.equal(left.outline, null)
  assert.equal(left.section, null)
  assert.equal(left.selection, null)
  assert.equal(left.chatOpen, false)
  assert.equal(left.tocDrawerOpen, false)
  assert.equal(left.playback.status, 'idle')
  assert.equal(isLocked(left, true), false)

  const failed = panelReducer(openedState(), { type: 'session/failed', error: new Error('offline') })
  assert.equal(failed.loading, false)
  assert.equal(failed.statusError instanceof Error, true)
  assert.equal(isSignedIn(openedState()), true)
  assert.equal(panelReducer(openedState(), { type: 'session/settled' }).loading, false)
})

test('课程权限：账号摘要或课程接口任一报未开通都落提示；权限被取消保留登录态', () => {
  assert.equal(isLocked(openedState(), false), true, '账号摘要未开通')
  const unauthorized = panelReducer(openedState(), {
    type: 'auth/unauthorized',
    error: new ApiError('account_not_authorized', 403, ''),
  })
  assert.equal(isLocked(unauthorized, true), true, '课程接口未开通')
  assert.equal(unauthorized.status?.signedIn, true, '登录态保留')
  assert.equal(unauthorized.activeCourseId, null)
  assert.equal(unauthorized.section, null)
  assert.equal(unauthorized.selection, null)
  const other = panelReducer(openedState(), {
    type: 'courses/failed',
    error: new ApiError('network_error', 0, ''),
  })
  assert.equal(isLocked(other, true), false, '网络错误不算未开通')
})

test('导航：打开课程清掉旧阅读态；只带 sectionId 的目标按 nonce 补课程；回列表重读', () => {
  const opened = panelReducer(initialPanelState, { type: 'course/open', courseId: 'crs_1', target: null })
  assert.equal(opened.activeCourseId, 'crs_1')
  assert.equal(opened.target, null)

  const target: PanelTarget = { courseId: 'crs_1', sectionId: 'sec-1', nonce: 1 }
  const sectioned = panelReducer(opened, { type: 'section/open', courseId: 'crs_1', target })
  assert.equal(sectioned.target?.sectionId, 'sec-1')
  assert.equal(panelReducer(sectioned, { type: 'target/course', nonce: 2, courseId: 'crs_2' }), sectioned, '目标已换不再补')
  assert.equal(panelReducer(sectioned, { type: 'target/course', nonce: 1, courseId: 'crs_2' }), sectioned, '已有课程不覆盖')
  const withoutCourse: CoursePanelState = { ...sectioned, target: { sectionId: 'sec-1', nonce: 1 } }
  assert.equal(
    panelReducer(withoutCourse, { type: 'target/course', nonce: 1, courseId: 'crs_1' }).target?.courseId,
    'crs_1',
  )

  const closed = panelReducer(sectioned, { type: 'course/close' })
  assert.equal(closed.activeCourseId, null)
  assert.equal(closed.target, null)
  assert.equal(closed.courses, null)
  assert.equal(closed.reloadToken, sectioned.reloadToken + 1)
  assert.equal(panelReducer(closed, { type: 'session/refresh' }).outlineReload, closed.outlineReload, '不在课程里不刷大纲')
  assert.equal(panelReducer(sectioned, { type: 'session/refresh' }).outlineReload, sectioned.outlineReload + 1)
})

test('节与播放：读取中清掉旧节与播放态；播放结果按序号丢弃迟到的响应', () => {
  const loading = panelReducer(openedState(), { type: 'section/load' })
  assert.equal(loading.section, null)
  assert.equal(loading.sectionLoading, true)
  assert.equal(loading.playback.status, 'idle')
  assert.equal(loading.selection, null)

  const loaded = panelReducer(loading, { type: 'section/loaded', section: section() })
  assert.equal(loaded.sectionLoading, false)
  const failed = panelReducer(loaded, { type: 'section/failed', error: new ApiError('not_found', 404, '') })
  assert.equal(failed.sectionLoading, false)
  assert.equal(failed.sectionError instanceof ApiError, true)

  const request = { courseId: 'crs_1', segmentId: 'seg-1' }
  const playing = panelReducer(loaded, { type: 'playback/load', seq: 1, label: '片段', request, autoplay: true })
  assert.equal(playing.activeSegmentId, 'seg-1')
  assert.equal(playing.playback.status, 'loading')
  const ready = panelReducer(playing, { type: 'playback/ready', seq: 1, data: playback })
  assert.equal(ready.playback.status, 'ready')
  assert.equal(panelReducer(ready, { type: 'playback/ready', seq: 0, data: playback }), ready, '旧序号丢弃')
  assert.equal(panelReducer(playing, { type: 'playback/failed', seq: 1, error: new Error('x') }).playback.status, 'error')
})

test('学习进度：只并当前课程的对应节，位置取较大值，无关课程原样返回', () => {
  const base = { ...initialPanelState, outline: outline() }
  const progress = { courseId: 'crs_1', sectionId: 'sec-2', positionMs: 30_000, completed: true }
  const next = panelReducer(base, { type: 'progress/applied', progress })
  assert.equal(next.outline?.chapters[0]?.sections[1]?.completed, true)
  assert.equal(next.outline?.chapters[0]?.sections[1]?.positionMs, 30_000)
  const back = panelReducer(next, { type: 'progress/applied', progress: { ...progress, positionMs: 1000 } })
  assert.equal(back.outline?.chapters[0]?.sections[1]?.positionMs, 30_000, '进度不倒退')
  assert.equal(panelReducer(back, { type: 'progress/applied', progress }), back, '没变化原样返回')
  assert.equal(panelReducer(base, { type: 'progress/applied', progress: { ...progress, courseId: 'crs_9' } }), base)
})

test('浮层：同值事件返回同一状态对象；选中气泡只在有选区时移动', () => {
  assert.equal(panelReducer(initialPanelState, { type: 'drawer/toc', open: false }), initialPanelState)
  assert.equal(panelReducer(initialPanelState, { type: 'drawer/closeAll' }), initialPanelState)
  const open = panelReducer(initialPanelState, { type: 'drawer/toc', open: true })
  const both = panelReducer(open, { type: 'drawer/chat', open: true })
  const closed = panelReducer(both, { type: 'drawer/closeAll' })
  assert.equal(closed.tocDrawerOpen, false)
  assert.equal(closed.chatOpen, false)

  assert.equal(panelReducer(initialPanelState, { type: 'selection/move', top: 1, left: 1 }), initialPanelState)
  const selected = panelReducer(initialPanelState, { type: 'selection/set', bubble: { text: 'x', top: 1, left: 2 } })
  const moved = panelReducer(selected, { type: 'selection/move', top: 9, left: 9 })
  assert.equal(moved.selection?.top, 9)
  assert.equal(moved.selection?.text, 'x')
  assert.equal(panelReducer(moved, { type: 'selection/clear' }).selection, null)
  assert.equal(panelReducer(initialPanelState, { type: 'guest/login' }).phase, 'login')
  assert.equal(panelReducer({ ...initialPanelState, phase: 'login' }, { type: 'guest/login' }).phase, 'login')
})

test('对话上下文：位置与选中文本按规则带上；选中文本截断到 2000 字', () => {
  assert.deepEqual(buildQaContext(section(), 0, null), {
    courseId: 'crs_1',
    courseTitle: '趋势总论',
    sectionId: 'sec-1',
    sectionTitle: '趋势的定义',
  })
  assert.equal(buildQaContext(section(), 12_000.4, '原文').positionMs, 12_000)
  assert.equal(buildQaContext(section(), 0, '').selectedText, undefined, '空选区不带字段')
  assert.equal(buildQaContext(section(), 0, 'x'.repeat(5000)).selectedText?.length, 2000)
})

test('选中气泡位置：选区上方居中，贴顶翻到下方，左右不出视口', () => {
  const rect = { left: 100, width: 40, top: 200, bottom: 220 } as DOMRect
  assert.deepEqual(bubblePosition(rect, 1440), { top: 156, left: 120 })
  assert.deepEqual(bubblePosition({ ...rect, top: 40 }, 1440), { top: 230, left: 120 })
  assert.equal(bubblePosition({ ...rect, left: -500 }, 1440).left, 76)
  assert.equal(bubblePosition({ ...rect, left: 5000 }, 1440).left, 1364)
})

test('节形态：页版节取整页文档，文章版节按正文非空走 DSL；解析失败回退原文', () => {
  assert.equal(deckDocOf(section({ format: 'deck', deck: { doc: '<html/>', pages: 1, kitVersion: 1 } })), '<html/>')
  assert.equal(deckDocOf(section()), null)
  assert.equal(deckDocOf(section({ format: 'deck' })), null)
  assert.equal(hasBody(section()), true)
  assert.equal(hasBody(section({ body: null })), false)
  assert.equal(hasBody(section({ body: '  \n ' })), false)
  assert.notEqual(parseSectionAst(section()), null)
  assert.equal(parseSectionAst(section({ body: '' })), null)
  assert.equal(parseSectionAst(section({ body: null })), null)
})

test('头部进度：大纲就绪按节算，否则用课程列表摘要；没有节不除零', () => {
  assert.deepEqual(courseStats(outline(), 'crs_1', summary()), { total: 2, done: 1, pct: 50 })
  assert.deepEqual(courseStats(null, 'crs_1', summary({ progress: 30 })), { total: 2, done: 1, pct: 30 })
  assert.deepEqual(courseStats({ ...outline(), id: 'crs_2' }, 'crs_1', summary()), { total: 2, done: 1, pct: 50 }, '别的课程的大纲不算')
  assert.deepEqual(courseStats({ ...outline(), chapters: [] }, 'crs_1', null), { total: 0, done: 0, pct: 0 })
})

test('节头摘要：完成态 / 观看百分比 / 已看片段 / 随堂测验；本机位置表按课程与节取', () => {
  setStoredPosition('crs_1', 'sec-1', 500)
  const withClips = section({ clips: [{ segmentId: 'seg-1', label: '片段', fromMs: 0, toMs: 1000, playable: true }] })
  assert.deepEqual(sectionMetaOf(t, withClips, false, 0), ['进度 50%', '已看 0/1 片段'])
  assert.equal(sectionMetaOf(t, withClips, true, 2)[0], '已完成')
  assert.equal(sectionMetaOf(t, withClips, false, 2).at(-1), '测验 2')
  assert.deepEqual(sectionMetaOf(t, section({ id: 'sec-none' }), false, 0), ['进度 0%'])
  setStoredPosition('crs_1', 'sec-1', 1000)
  assert.equal(sectionMetaOf(t, withClips, false, 0)[0], '进度 100%')
  const noClipsButPositioned = section()
  setStoredPosition('crs_1', 'sec-2', 10)
  assert.equal(sectionMetaOf(t, { ...noClipsButPositioned, id: 'sec-2' }, false, 0)[0], '进度 100%', '没有片段但有位置按已看')
})

test('本机位置表：只灌本机还没有的位置，零位置不灌', () => {
  assert.equal(getStoredPosition('crs_seed', 'sec-1'), undefined)
  seedStoredPositions({
    ...outline(),
    id: 'crs_seed',
    chapters: [
      {
        id: 'ch-1',
        title: '第一章',
        order: 1,
        sections: [
          { id: 'sec-1', title: '一', order: 1, completed: false, positionMs: 1000 },
          { id: 'sec-2', title: '二', order: 2, completed: false, positionMs: 0 },
        ],
      },
    ],
  })
  assert.equal(getStoredPosition('crs_seed', 'sec-1'), 1000)
  assert.equal(getStoredPosition('crs_seed', 'sec-2'), undefined)
  seedStoredPositions({
    ...outline(),
    id: 'crs_seed',
    chapters: [{ id: 'ch-1', title: '第一章', order: 1, sections: [{ id: 'sec-1', title: '一', order: 1, completed: false, positionMs: 9000 }] }],
  })
  assert.equal(getStoredPosition('crs_seed', 'sec-1'), 1000, '本机已有的位置不被云端覆盖')
})

test('对话栏键盘调宽：← 变宽、→ 变窄、Home / End 到两端，其余键不动', () => {
  assert.equal(nextChatWidth(348, 'ArrowLeft'), 364)
  assert.equal(nextChatWidth(348, 'ArrowRight'), 332)
  assert.equal(nextChatWidth(348, 'Home'), CHAT_MIN_WIDTH)
  assert.equal(nextChatWidth(348, 'End'), CHAT_MAX_WIDTH)
  assert.equal(nextChatWidth(348, 'Enter'), null)
})
