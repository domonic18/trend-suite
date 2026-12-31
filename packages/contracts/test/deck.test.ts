import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DECK_FRAGMENT_MAX_BYTES,
  DECK_HEIGHT_MAX,
  DECK_HEIGHT_MIN,
  DECK_KIT_VERSION,
  DECK_PAGE_MAX_BYTES,
  DECK_SLIDES_MAX,
  coursewareFormat,
  deckView,
  integrityErrorCode,
  sectionContentView,
  studentSection,
  updateCoursewareFormatRequest,
  updateCoursewareFormatResponse,
} from '../src/index'

/** 页版课件契约（arch/06 §14）：格式枚举、整页视图、格式切换端点、页版完整性码。 */

const COURSE = {
  id: 'crs_0123456789abcdef',
  title: '总论卷',
  status: 'draft',
  ownerId: 'usr_0123456789abcdef',
  theme: 'classic',
  coverUrl: null,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
}

test('课件格式只有文章版与页版两种', () => {
  assert.equal(coursewareFormat.parse('dsl'), 'dsl')
  assert.equal(coursewareFormat.parse('deck'), 'deck')
  assert.equal(coursewareFormat.safeParse('ppt').success, false)
})

test('格式切换：请求只认两种格式，响应带最新课程视图（含格式）', () => {
  assert.equal(updateCoursewareFormatRequest.parse({ format: 'deck' }).format, 'deck')
  assert.equal(updateCoursewareFormatRequest.safeParse({ format: 'slides' }).success, false)
  assert.equal(updateCoursewareFormatRequest.safeParse({}).success, false)
  const response = updateCoursewareFormatResponse.parse({ course: { ...COURSE, coursewareFormat: 'deck' } })
  assert.equal(response.course.coursewareFormat, 'deck')
  // 课程视图必带格式：缺省不能过（前端按它决定制作台入口）。
  assert.equal(updateCoursewareFormatResponse.safeParse({ course: COURSE }).success, false)
})

test('页版整页视图：文档非空、页数为正整数、套件版本为正整数', () => {
  const view = deckView.parse({ doc: '<!doctype html><html></html>', pages: 12, kitVersion: DECK_KIT_VERSION })
  assert.equal(view.pages, 12)
  assert.equal(deckView.safeParse({ doc: '', pages: 1, kitVersion: 1 }).success, false)
  assert.equal(deckView.safeParse({ doc: '<p>x</p>', pages: 0, kitVersion: 1 }).success, false)
  assert.equal(deckView.safeParse({ doc: '<p>x</p>', pages: 1, kitVersion: 0 }).success, false)
})

test('体量与高度上限：片段 / 整页 / 页数 / 宿主高度限幅成对给出', () => {
  assert.ok(DECK_FRAGMENT_MAX_BYTES < DECK_PAGE_MAX_BYTES)
  assert.ok(DECK_SLIDES_MAX >= 1)
  assert.ok(DECK_HEIGHT_MIN > 0 && DECK_HEIGHT_MAX > DECK_HEIGHT_MIN)
})

test('节内容视图：页版节 body 为空、deck 给整页；两种格式都必须显式声明', () => {
  const base = {
    courseId: 'crs_0123456789abcdef',
    sectionId: '1-1',
    title: '趋势的定义',
    theme: 'classic',
    dslVersion: null,
    body: null,
    bodyHash: null,
    bodyStatus: 'draft',
    figures: [],
    units: [],
    caseStocks: [],
    widgets: [],
  }
  const deck = { doc: '<!doctype html><html></html>', pages: 3, kitVersion: 1 }
  assert.equal(sectionContentView.parse({ ...base, format: 'deck', deck }).deck?.pages, 3)
  assert.equal(sectionContentView.parse({ ...base, format: 'dsl', deck: null }).deck, null)
  assert.equal(sectionContentView.safeParse({ ...base, deck: null }).success, false)
  // 页版节带正文 = 形状自相矛盾，拒收。
  assert.equal(sectionContentView.safeParse({ ...base, format: 'deck', deck, body: '# x' }).success, false)
})

test('学员节视图：format / deck 可缺省（旧云端），页版节 body 为空', () => {
  const base = {
    id: '1-1',
    courseId: 'crs_0123456789abcdef',
    courseTitle: '总论卷',
    title: '趋势的定义',
    order: 1,
    body: null,
    dslVersion: null,
    clips: [],
    figures: [],
    widgets: [],
    updatedAt: '2026-01-01T00:00:00Z',
  }
  assert.equal(studentSection.parse(base).format, undefined)
  const deck = { doc: '<!doctype html><html></html>', pages: 3, kitVersion: 1 }
  assert.equal(studentSection.parse({ ...base, format: 'deck', deck }).deck?.doc, deck.doc)
  assert.equal(studentSection.safeParse({ ...base, format: 'deck', deck: null }).success, true)
})

test('页版完整性码全部登记', () => {
  for (const code of [
    'deck_missing',
    'deck_invalid',
    'deck_stock_unknown',
    'deck_stock_unavailable',
    'deck_frame_missing',
    'deck_unit_unknown',
  ]) {
    assert.equal(integrityErrorCode.parse(code), code)
  }
})
