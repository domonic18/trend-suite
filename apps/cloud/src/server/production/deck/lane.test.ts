import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { DECK_KIT_VERSION } from '@trend-suite/contracts'
import { resetTestDatabase, testDatabaseUrl } from '@/server/lib/test-db'
import { query } from '@/server/lib/db'
import { createAccount } from '@/server/accounts/service'
import { createCourse } from '@/server/content/service'
import { findSectionDeck, deckMetaOf } from '@/server/content/deck/repo'
import { findSection } from '../repo'
import { SectionRunContext } from '../tools'
import { deckResyncKickoffOf, deckStateOf } from './agent'
import { buildDeckTools, type DeckToolDeps } from './tools'
/**
 * 页版车道的工具行为（arch/05 §6.2）：保存即过白名单并原子落库、引用必须真实存在、
 * 小改按精确替换、交稿要亲眼看过最新一版。截图与门禁是测试替身——这里验的是
 * 工具与库之间的契约，不是浏览器。
 */

const url = testDatabaseUrl()
if (url) process.env.DATABASE_URL = url
const skip = url ? false : '未配置 TEST_DATABASE_URL'

const SECTION_ID = '1-1'
const DECK = `<section class="k-slide k-cover">
  <h2>趋势是高低点同向抬高</h2>
  <p>这一节只讲一件事：趋势是持续的过程。</p>
</section>
<section class="k-slide">
  <h2>回撤力度逐次衰减</h2>
  <figure class="k-chart" data-stock="600900" data-from="2024-05-21" data-to="2024-08-30">
    <script type="application/json" class="k-anno">{"markers":[{"date":"2024-06-14","text":"前高"}]}</script>
    <figcaption>日线级别的高低点</figcaption>
  </figure>
  <p>收盘 {{600900|2024-06-14|close}} 元。</p>
</section>
<section class="k-slide k-summary">
  <h2>带得走的判断</h2>
  <p>只在高低点同向抬高时做多。</p>
</section>`

const SHOT = { mime: 'image/jpeg', data: 'QUJD' }

function depsOf(overrides: Partial<DeckToolDeps> = {}): Partial<DeckToolDeps> {
  return {
    look: async () => ({ text: '【看图】浅色 · 宽屏\n【版面】无', images: [SHOT] }),
    chart: async () => SHOT,
    sheet: async () => SHOT,
    gate: async () => ({ kind: 'skipped', reason: '测试替身' }),
    ...overrides,
  }
}

let courseId = ''
const jobId = 'job_deck_lane'

async function contextOf() {
  const section = await findSection(courseId, SECTION_ID)
  assert.ok(section)
  const ctx = new SectionRunContext({ section, jobId })
  // 每次从库里重建运行态（与崩溃续跑同一条路径），用例之间因此能接着上一版改。
  const state = await deckStateOf(section)
  const tools = buildDeckTools(ctx, section, state, { deps: depsOf() })
  const byName = new Map(tools.map((tool) => [tool.name, tool]))
  return { section, ctx, state, byName }
}

before(async () => {
  if (!url) return
  await resetTestDatabase()
  const account = await createAccount({ username: 'deck_lane', password: 'correct-horse', role: 'producer' })
  const course = await createCourse(account.id, '页版车道测试')
  courseId = course.id
  await query(
    `INSERT INTO sections (id, course_id, section_id, title, sort_order)
     VALUES ('sec_0123456789abcdef', $1, $2, '趋势的定义', 0)`,
    [courseId, SECTION_ID],
  )
  await query(
    `INSERT INTO section_case_stocks (id, course_id, section_id, code, name, exchange, period, window_start, window_end)
     VALUES ('cst_0123456789abcdef', $1, $2, '600900', '长江电力', 'SH', '1d', '2024-05-21', '2024-08-30')`,
    [courseId, SECTION_ID],
  )
  await query(
    `INSERT INTO quote_bars (code, period, trade_date, open, high, low, close, volume)
     SELECT '600900', '1d', '2024-06-14'::date + (n || ' days')::interval, 10, 11, 9, 10.5, 1000
     FROM generate_series(0, 40) AS n`,
  )
})

test('保存：白名单不过退回原因，代码不在案例股清单里退回可用清单', { skip }, async () => {
  const { byName, ctx } = await contextOf()
  const save = byName.get('save_page')!
  const rejected = await save.invoke({ html: '<p>页外的文字</p><section class="k-slide"><h2>x</h2></section>' })
  assert.match(String(rejected), /REJECTED:/)
  assert.match(String(rejected), /页外面/)

  const unknownStock = await save.invoke({ html: DECK.replaceAll('600900', '000001') })
  assert.match(String(unknownStock), /不在本节案例股清单里/)
  assert.match(String(unknownStock), /600900 长江电力/)
  assert.equal(ctx.fatalReason, null, '还没到三连拒')
})

test('保存成功：落库、版本递增、带回截图记号与粗查；教学目标进 meta', { skip }, async () => {
  const { byName, state } = await contextOf()
  const result = String(
    await byName.get('save_page')!.invoke({
      html: `\`\`\`html\n<main class="k-lesson"><h1>页头</h1>${DECK}</main>\n\`\`\``,
      objectives: ['说出趋势的定义', '看懂回撤力度'],
      takeaways: ['力度衰减才延续'],
    }),
  )
  assert.match(result, /已保存：/)
  assert.match(result, /第 1 版 · 3 页/)
  assert.match(result, /〔图 img_1〕/)
  assert.equal(state.lookedVersion, 1)
  const row = await findSectionDeck(courseId, SECTION_ID)
  assert.ok(row)
  assert.equal(row.body_format, 'deck')
  assert.equal(row.deck_kit_version, DECK_KIT_VERSION)
  assert.deepEqual(deckMetaOf(row).objectives, ['说出趋势的定义', '看懂回撤力度'])
  assert.doesNotMatch(row.deck_html ?? '', /<main class="k-lesson">/, '外壳被剥掉')
  assert.doesNotMatch(row.deck_html ?? '', /<h1>/, '页头由系统写')

  // 续跑：运行态从库里重建，版本接着数
  const restored = await deckStateOf((await findSection(courseId, SECTION_ID))!)
  assert.equal(restored.version, 1)
  assert.deepEqual(restored.takeaways, ['力度衰减才延续'])
  const kickoff = await deckResyncKickoffOf((await findSection(courseId, SECTION_ID))!)
  assert.match(kickoff, /第 1 版（3 页）/)
  assert.match(kickoff, /600900 长江电力/)
})

test('小改：恰好一处的替换生效，多处命中与没命中都不改原文', { skip }, async () => {
  const { byName, state } = await contextOf()
  const edit = byName.get('edit_page')!
  const miss = String(await edit.invoke({ edits: [{ find: '不存在的文字', replace: 'x' }] }))
  assert.match(miss, /一处都没改/)

  const changed = String(await edit.invoke({ edits: [{ find: '这一节只讲一件事', replace: '这节课只说一件事' }] }))
  assert.match(changed, /改了 1 \/ 1 处/)
  assert.match(changed, /第 2 版/)
  assert.match(state.fragment, /这节课只说一件事/)
  const row = await findSectionDeck(courseId, SECTION_ID)
  assert.equal(deckMetaOf(row!).version, 2)
})

test('交稿：没看过最新一版先软评审，看过之后放行并翻 complete', { skip }, async () => {
  const { byName, state, section } = await contextOf()
  const submit = byName.get('submit_review')!
  state.lookedVersion = -1
  const soft = String(await submit.invoke({ verdict: 'pass' }))
  assert.match(soft, /REVIEW: 交稿前要先亲眼看过最新这一版/)
  assert.equal((await findSection(courseId, SECTION_ID))!.status, 'pending')

  await byName.get('look')!.invoke({ theme: 'dark', size: 'narrow' })
  assert.ok(state.lookedKinds.has('dark-narrow'))
  const done = String(await submit.invoke({ verdict: 'pass' }))
  assert.equal(done, 'ok')
  const final = await findSection(courseId, SECTION_ID)
  assert.equal(final?.status, 'complete')
  assert.equal(final?.run_status, 'complete')
  void section
})

test('看行情：返回报告与行情图；没选案例股时说人话', { skip }, async () => {
  const { byName } = await contextOf()
  const result = String(await byName.get('inspect_bars')!.invoke({ code: '600900', rows: true }))
  assert.match(result, /长江电力 600900 · 日线（前复权）/)
  assert.match(result, /〔图 img_/)
  assert.match(result, /逐日数据/)

  const unknown = String(await byName.get('inspect_bars')!.invoke({ code: '000001' }))
  assert.match(unknown, /没有叫「000001」的案例股/)

  const frames = String(await byName.get('list_frames')!.invoke({}))
  assert.match(frames, /没有可用的关键帧/)
})
