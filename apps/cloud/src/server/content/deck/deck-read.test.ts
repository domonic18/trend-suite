import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DECK_KIT_VERSION, type SessionUser } from '@trend-suite/contracts'
import { resetTestDatabase, testDatabaseUrl } from '@/server/lib/test-db'
import { query } from '@/server/lib/db'
import { createAccount } from '@/server/accounts/service'
import { HttpError } from '@/server/lib/http'
import { createCourse, updateCoursewareFormat } from '@/server/content/service'
import { getSectionContent } from '@/server/content/textbook/section-content'
import { checkSectionIntegrityById, contentFingerprintOf } from '@/server/content/textbook/integrity'
import { assertSectionEditable } from '@/server/content/textbook/body-commit'
import { findSectionContent, listSectionContents } from '@/server/content/textbook/repo'
import { sectionProductCounts } from '@/server/production/repo'
import { loadQualitySnapshot } from '@/server/production/quality/service'
import { getStudentSection, type DeviceIdentity } from '@/server/student/service'
import { retrieveEvidence } from '@/server/student/qa'
import { deckTextOf } from './projection'
import { sanitizeDeckFragment } from './sanitizer'
import { deckMetaOf, findSectionDeck, saveSectionDeck } from './repo'

/**
 * 页版读侧（arch/06 §14）：落库后预览、学员端、完整性、轻量编辑拦截、指纹、
 * 看板计数、质量快照与问答检索都按页版走——库里只有片段，整页现场装配。
 */

const url = testDatabaseUrl()
if (url) process.env.DATABASE_URL = url
const skip = url ? false : '未配置 TEST_DATABASE_URL'
process.env.MEDIA_STORAGE = 'local'
process.env.MEDIA_LOCAL_DIR = join(tmpdir(), `trend-suite-deck-read-${randomBytes(4).toString('hex')}`)

const UNIT_ID = 'su_0123456789abcdef'
const SECTION_ID = '1-1'

const DECK = `<section class="k-slide k-cover">
  <h2>趋势是高低点同向抬高</h2>
  <p data-unit="${UNIT_ID}">这一节只讲一件事：趋势是持续的过程。</p>
</section>
<section class="k-slide">
  <h2>回撤力度逐次衰减</h2>
  <figure class="k-chart" data-stock="600900" data-from="2024-05-21" data-to="2024-08-30">
    <script type="application/json" class="k-anno">{"markers":[{"date":"2024-06-14","text":"前高"}]}</script>
    <figcaption>日线级别的高低点</figcaption>
  </figure>
  <p>收盘 {{600900|2024-06-14|close}} 元。</p>
</section>
<section class="k-slide">
  <h2>先判断</h2>
  <div class="k-quiz">
    <script type="application/json" class="k-quiz-data">{"question":"回撤力度逐次放大说明什么？","options":[{"label":"趋势延续","ok":true,"feedback":"力度衰减才是延续"},{"label":"趋势结束","ok":false,"feedback":"再看一次"}]}</script>
  </div>
</section>
<section class="k-slide">
  <h2>实战</h2>
  <div class="k-replay" data-stock="600900">
    <script type="application/json" class="k-stops">[{"at":"2024-06-14","question":"这里该怎么做？","options":[{"label":"持有","ok":true,"feedback":"对"},{"label":"清仓","ok":false,"feedback":"不对"}],"reveal":"随后继续走高"}]</script>
  </div>
</section>
<section class="k-slide k-summary">
  <h2>带得走的判断</h2>
  <p>只在高低点同向抬高时做多。</p>
</section>`

let teacher: SessionUser
let courseId = ''

/** 整节替换页版（走清洗器 → 落库），返回清洗结果。 */
async function saveDeck(fragment: string): Promise<ReturnType<typeof sanitizeDeckFragment>> {
  const clean = sanitizeDeckFragment(fragment)
  assert.equal(clean.ok, true)
  await saveSectionDeck({
    courseId,
    sectionId: SECTION_ID,
    html: clean.html,
    text: deckTextOf(clean.info),
    kitVersion: DECK_KIT_VERSION,
    meta: { objectives: ['看懂回撤力度'], takeaways: ['力度衰减才延续'], pages: clean.info.slides.length, version: 1 },
  })
  return clean
}

before(async () => {
  if (!url) return
  await resetTestDatabase()
  const account = await createAccount({ username: 'deck_teacher', password: 'correct-horse', role: 'producer' })
  teacher = {
    id: account.id,
    username: account.username,
    role: account.role,
    displayName: account.displayName,
    courseAccess: account.courseAccess,
  }
  const course = await createCourse(teacher.id, '页版读写测试')
  courseId = course.id

  const assetId = 'ast_0123456789abcdef'
  await query(
    `INSERT INTO media_assets (id, course_id, original_name, status, hls_path, video_ok)
     VALUES ($1, $2, 'lecture.mp4', 'ready', 'hls/$1/index.m3u8', true)`,
    [assetId, courseId],
  )
  await query(
    `INSERT INTO source_units (id, course_id, asset_id, start_ms, end_ms, text)
     VALUES ($1, $2, $3, 8000, 60000, '趋势是高低点同向抬高的持续过程，回撤力度逐次衰减。')`,
    [UNIT_ID, courseId, assetId],
  )
  await query(
    `INSERT INTO sections (id, course_id, section_id, title, sort_order, status)
     VALUES ('sec_0123456789abcdef', $1, $2, '趋势的定义', 0, 'complete')`,
    [courseId, SECTION_ID],
  )
  await query(
    `INSERT INTO section_case_stocks (id, course_id, section_id, code, name, exchange, period, window_start, window_end)
     VALUES ('cst_0123456789abcdef', $1, $2, '600900', '长江电力', 'SH', '1d', '2024-05-21', '2024-08-30')`,
    [courseId, SECTION_ID],
  )
  await query(
    `INSERT INTO quote_bars (code, period, trade_date, open, high, low, close, volume)
     VALUES ('600900', '1d', '2024-06-14', 10, 11, 9, 10.5, 1000)`,
  )
  await saveDeck(DECK)
})

test('课程格式开关：默认文章版，可切页版；已发布课程不可切', { skip }, async () => {
  const switched = await updateCoursewareFormat(teacher, courseId, 'deck')
  assert.equal(switched.coursewareFormat, 'deck')
  await query("UPDATE courses SET status = 'published' WHERE id = $1", [courseId])
  await assert.rejects(
    updateCoursewareFormat(teacher, courseId, 'dsl'),
    (err: unknown) => err instanceof HttpError && err.status === 409 && err.code === 'course_published',
  )
  await query("UPDATE courses SET status = 'draft' WHERE id = $1", [courseId])
  assert.equal((await updateCoursewareFormat(teacher, courseId, 'dsl')).coursewareFormat, 'dsl')
})

test('落库：页版与正文互斥，整页不落库', { skip }, async () => {
  const row = await findSectionDeck(courseId, SECTION_ID)
  assert.ok(row)
  assert.equal(row.body_format, 'deck')
  assert.equal(row.deck_kit_version, DECK_KIT_VERSION)
  assert.match(row.deck_text ?? '', /〔第 1 页 · 开场〕/)
  assert.deepEqual(deckMetaOf(row).pages, 5)
  const content = await findSectionContent(courseId, SECTION_ID)
  assert.equal(content?.body, null)
  assert.equal(content?.dsl_version, null)
  assert.doesNotMatch(content?.deck_html ?? '', /<!doctype html>/i, '整页不落库')
})

test('预览：整页现场装配，行情进页；正文 / 图示 / 课件清单不适用', { skip }, async () => {
  const { content } = await getSectionContent(teacher, courseId, SECTION_ID)
  assert.equal(content.format, 'deck')
  assert.equal(content.body, null)
  assert.equal(content.bodyHash, null)
  assert.equal(content.dslVersion, null)
  assert.equal(content.deck?.pages, 5)
  assert.equal(content.deck?.kitVersion, DECK_KIT_VERSION)
  assert.match(content.deck?.doc ?? '', /^<!doctype html>/)
  assert.match(content.deck?.doc ?? '', /"600900":\{"name":"长江电力","periodLabel":"日线（前复权）"/)
  assert.match(content.deck?.doc ?? '', /2024-06-14/)
  assert.deepEqual(content.figures, [])
  assert.deepEqual(content.units, [])
  assert.deepEqual(content.widgets, [])
  assert.equal(content.caseStocks.length, 1)
})

test('完整性：引用真实存在即通过；标的 / 素材单元不存在进待办', { skip }, async () => {
  // 每次都按库里当前这一行判（行是入参，保存后要重新取）。
  const codesNow = async (): Promise<string[]> => {
    const row = await findSectionContent(courseId, SECTION_ID)
    assert.ok(row)
    return (await checkSectionIntegrityById(courseId, row)).map((issue) => issue.code)
  }
  assert.deepEqual(await codesNow(), [])

  await saveDeck(DECK.replaceAll('600900', '000001'))
  assert.deepEqual(await codesNow(), ['deck_stock_unknown'])

  await saveDeck(DECK.replace(`data-unit="${UNIT_ID}"`, 'data-unit="su_fedcba9876543210"'))
  assert.deepEqual(await codesNow(), ['deck_unit_unknown'])

  // 标的在案例股清单里但窗口内没有行情
  await query(
    `INSERT INTO section_case_stocks (id, course_id, section_id, code, name, exchange, period, window_start, window_end)
     VALUES ('cst_fedcba9876543210', $1, $2, '000001', '平安银行', 'SZ', '1d', '2024-05-21', '2024-08-30')`,
    [courseId, SECTION_ID],
  )
  await saveDeck(DECK.replaceAll('600900', '000001'))
  assert.deepEqual(await codesNow(), ['deck_stock_unavailable'])
  await query("DELETE FROM section_case_stocks WHERE id = 'cst_fedcba9876543210'")

  // 片段未过白名单（正常不会落库，这里直写库模拟脏数据）
  await query("UPDATE sections SET deck_html = '<p>页外的文字</p>' WHERE course_id = $1 AND section_id = $2", [courseId, SECTION_ID])
  assert.deepEqual(await codesNow(), ['deck_invalid'])

  await saveDeck(DECK)
  assert.deepEqual(await codesNow(), [])
})

test('页版节不吃轻量编辑', { skip }, async () => {
  await assert.rejects(
    assertSectionEditable(courseId, SECTION_ID),
    (err: unknown) => err instanceof HttpError && err.status === 409 && err.code === 'deck_not_editable',
  )
})

test('内容指纹：措辞与换图不改结构，数字 / 锚 / 标的 / 数据块改了才改', { skip }, async () => {
  const fingerprint = async (fragment: string, mode: 'full' | 'structural'): Promise<string> => {
    await saveDeck(fragment)
    return contentFingerprintOf(
      { sections: await listSectionContents(courseId), figures: [], widgets: [], stocks: [] },
      mode,
    )
  }
  const baseFull = await fingerprint(DECK, 'full')
  const baseStructural = await fingerprint(DECK, 'structural')

  const reworded = DECK.replace('这一节只讲一件事', '这节课只说一件事').replace('<h2>先判断</h2>', '<h2>先想清楚</h2>')
  assert.notEqual(await fingerprint(reworded, 'full'), baseFull)
  assert.equal(await fingerprint(reworded, 'structural'), baseStructural)

  assert.notEqual(await fingerprint(DECK.replace('这一节只讲一件事', '这一节只讲 3 件事'), 'structural'), baseStructural)
  assert.notEqual(await fingerprint(DECK.replace(`data-unit="${UNIT_ID}"`, 'data-unit="su_fedcba9876543210"'), 'structural'), baseStructural)
  assert.notEqual(await fingerprint(DECK.replaceAll('600900', '000001'), 'structural'), baseStructural)
  assert.notEqual(await fingerprint(DECK.replace('"reveal":"随后继续走高"', '"reveal":"随后横盘整理"'), 'structural'), baseStructural)

  await saveDeck(DECK)
  assert.equal(await fingerprint(DECK, 'full'), baseFull)
})

test('看板计数：页版节给页数与纯文本字数', { skip }, async () => {
  const counts = await sectionProductCounts(courseId, SECTION_ID)
  assert.equal(counts.deckPages, 5)
  assert.equal(counts.caseStocks, 1)
  assert.equal(counts.bodyChars, (await findSectionDeck(courseId, SECTION_ID))?.deck_text?.length)
})

test('质量复核快照：正文给页版纯文本，画面与练习按页内组件列', { skip }, async () => {
  const snapshot = await loadQualitySnapshot(courseId, SECTION_ID)
  assert.ok(snapshot)
  assert.equal(snapshot.format, 'deck')
  assert.match(snapshot.body ?? '', /〔第 1 页 · 开场〕/)
  assert.deepEqual(snapshot.units.map((unit) => unit.id), [UNIT_ID])
  assert.deepEqual(snapshot.figures.map((figure) => figure.kind), ['chart'])
  assert.deepEqual(snapshot.widgets.map((widget) => widget.type), ['deck-quiz', 'deck-replay'])
  assert.equal(snapshot.stocks[0]?.code, '600900')
})

test('学员端：页版节下发整页，片段播放按证据锚；问答按证据锚召回', { skip }, async () => {
  await query("UPDATE courses SET status = 'published' WHERE id = $1", [courseId])
  const identity = { user: teacher, deviceId: 'dev_test' } as DeviceIdentity
  const response = await getStudentSection(identity, SECTION_ID, courseId)
  const section = (await response.json()).section
  assert.equal(section.format, 'deck')
  assert.equal(section.body, null)
  assert.equal(section.dslVersion, null)
  assert.equal(section.deck.pages, 5)
  assert.match(section.deck.doc, /"600900"/)
  assert.deepEqual(section.figures, [])
  assert.deepEqual(section.widgets, [])
  assert.deepEqual(section.clips.map((clip: { segmentId: string }) => clip.segmentId), [UNIT_ID])

  const hits = await retrieveEvidence('回撤力度逐次衰减', { courseId, sectionId: SECTION_ID })
  assert.deepEqual(hits.map((hit) => hit.id), [UNIT_ID])
  await query("UPDATE courses SET status = 'draft' WHERE id = $1", [courseId])
})
