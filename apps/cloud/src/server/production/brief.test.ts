import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { resetTestDatabase, testDatabaseUrl } from '@/server/lib/test-db'
import { query } from '@/server/lib/db'
import { newId } from '@/server/lib/ids'
import { createAccount } from '@/server/accounts/service'
import { createCourse } from '@/server/content/service'
import { approvePlan } from '@/server/content/plans/service'
import { buildSkeleton, parseOutline } from '@/server/content/plans/outline'
import { glossaryOf, validateConceptMap } from '@/server/content/plans/concepts'
import * as plansRepo from '@/server/content/plans/repo'
import * as textbookRepo from '@/server/content/textbook/repo'
import { persistFigures } from '@/server/content/textbook/figures-service'
import { persistCaseStocks } from '@/server/content/quotes/service'
import { FIXTURE_STOCKS } from '@/server/content/quotes/mock-quotes'
import { boundUnitIdsOf, relatedConceptsOf, renderBrief, renderDesign, sectionBriefOf, type BriefUnit } from './brief'
import { buildSectionTools, SectionRunContext } from './tools'
import { evidenceTools } from './evidence'
import { designOf, findSection, listSections, type SectionRow } from './repo'
import { mockUnitIdFor } from './mock-llm'

/**
 * 节简报与教学设计（arch/05 §6「设计先于制作」）：
 * - 简报是批准方案与理解产物的 join（零 LLM）：方案绑定 → 单元要点；方案覆盖不到 → 回退 / 空清单；
 * - write_section_design 落库 sections.design；submit_review 对缺设计 / needs_work 给软评审
 *   REVIEW（不计熔断、不挂起）——只有硬校验失败才走拒绝计数；
 * - 证据工具升级：search_source_units 带教学要点与关键帧；read_source_unit 分页通读全文。
 */

const url = testDatabaseUrl()
if (url) process.env.DATABASE_URL = url
const skip = url ? false : '未配置 TEST_DATABASE_URL'

process.env.CREDENTIAL_ENCRYPTION_KEY = randomBytes(32).toString('base64url')
process.env.MEDIA_STORAGE = 'local'

before(async () => {
  if (url) await resetTestDatabase()
})
after(async () => {
  if (url) await query('DISCARD ALL').catch(() => undefined)
})

const UNIT: BriefUnit = {
  id: 'su_abc',
  startMs: 20_000,
  endMs: 65_000,
  teachingPoints: ['趋势由高低点序列刻画', '先定级别再看方向'],
  visualDesc: '讲师手绘趋势线',
  chartType: 'line',
  frameIds: ['frm_1', 'frm_2'],
  excerpt: '趋势是价格运行的方向……',
}

// ---------------------------------------------------------------- 纯函数（不连库）

test('boundUnitIdsOf：骨架节点有绑定用节点的；无绑定回退本章课时并集；都没有给空', () => {
  const skeleton = {
    nodes: [
      { id: 'ch1', parentId: null, sourceUnitIds: [] as string[] },
      { id: 'ch1-1', parentId: 'ch1', sourceUnitIds: [] as string[] },
      { id: 'ch1-2', parentId: 'ch1', sourceUnitIds: ['su_node'] },
    ],
  }
  const lessons = [
    { sectionId: 'ch1', sourceUnitIds: ['su_a', 'su_b'] },
    { sectionId: 'ch1-1', sourceUnitIds: ['su_b', 'su_c'] },
    { sectionId: 'ch2', sourceUnitIds: ['su_other'] },
  ]
  assert.deepEqual(boundUnitIdsOf(skeleton, lessons, 'ch1-2'), ['su_node'], '节点绑定优先')
  assert.deepEqual(boundUnitIdsOf(skeleton, lessons, 'ch1-1'), ['su_a', 'su_b', 'su_c'], '无绑定 → 本章课时并集去重')
  assert.deepEqual(boundUnitIdsOf(skeleton, lessons, 'ch1'), ['su_a', 'su_b'], '章节点自身 → sectionId 指向本章的课时')
  assert.deepEqual(boundUnitIdsOf(skeleton, lessons, 'ch9'), [], '骨架覆盖不到 → 空')
})

test('relatedConceptsOf：无绑定单元给课程概念表前 N 条；有单元按名称 / 别名出现过滤', () => {
  const concepts = [
    { name: '趋势', aliases: ['方向'], definition: '价格运行方向' },
    { name: '级别', aliases: [], definition: '时间尺度' },
    { name: '筹码', aliases: ['持仓分布'], definition: null },
    { name: '', aliases: [], definition: '空名不进' },
  ]
  assert.deepEqual(
    relatedConceptsOf(concepts, []).map((concept) => concept.name),
    ['趋势', '级别', '筹码'],
    '无单元：前 N 条（空名剔除）',
  )
  assert.deepEqual(
    relatedConceptsOf(concepts, [UNIT]).map((concept) => concept.name),
    ['趋势', '级别'],
    '要点里出现的概念才相关',
  )
  assert.deepEqual(
    relatedConceptsOf(concepts, [{ ...UNIT, teachingPoints: ['看持仓分布'], excerpt: '' }]).map((c) => c.name),
    ['筹码'],
    '别名命中也算',
  )
})

test('简报文本形态：位置 / 单元（画面 · 关键帧 · 要点 · 摘录）/ 概念别名 / 术语', () => {
  const brief = renderBrief({
    courseTitle: '趋势总论',
    goal: '建立趋势的基本判断框架',
    chapterTitle: '第一章 趋势的定义',
    index: 2,
    total: 10,
    prevTitle: '课程导读',
    nextTitle: '高低点序列',
    units: [UNIT],
    concepts: [{ name: '趋势', aliases: ['方向'], definition: '价格运行方向' }],
    glossary: [{ term: '级别', note: '观察周期' }, { term: '无量', note: null }],
  })
  assert.match(brief, /课程：《趋势总论》/)
  assert.match(brief, /课程目标：建立趋势的基本判断框架/)
  assert.match(brief, /第 2 \/ 10 节 · 所属章「第一章 趋势的定义」 · 上一节「课程导读」 · 下一节「高低点序列」/)
  assert.match(brief, /- \[su_abc\] 0:20~1:05/)
  assert.match(brief, /画面：line；讲师手绘趋势线/)
  assert.match(brief, /关键帧：frm_1、frm_2（keyframe 图示可用）/)
  assert.match(brief, /  - 趋势由高低点序列刻画\n  - 先定级别再看方向/)
  assert.match(brief, /转写摘录：趋势是价格运行的方向……/)
  assert.match(brief, /- 趋势（又称：方向）：价格运行方向/)
  assert.match(brief, /- 级别：观察周期\n- 无量/)
  assert.equal(renderBrief(null), '', '简报缺席给空串')
})

test('简报文本形态：无位置 / 无单元 / 无概念的回退文案', () => {
  const brief = renderBrief({
    courseTitle: '趋势总论',
    goal: '  ',
    chapterTitle: null,
    index: 0,
    total: 0,
    prevTitle: null,
    nextTitle: null,
    units: [],
    concepts: [],
    glossary: [],
  })
  assert.match(brief, /课程目标：（未填写）/, '空目标有占位')
  assert.match(brief, /本节位置：（无位置信息）/)
  assert.match(brief, /（方案没有为本节绑定素材单元——用 search_source_units 按关键词检索）/)
  assert.match(brief, /相关概念：\n（无）/)
  assert.match(brief, /术语表：\n（无）/)
})

test('教学设计文本形态：null → 无；完整设计逐项渲染', () => {
  assert.equal(renderDesign(null), '无')
  const text = renderDesign({
    objectives: ['说清趋势的定义', '会判断方向'],
    takeaways: ['先定级别再看方向'],
    flow: ['定义', '高低点', '实例'],
    figures: [{ intent: '看到高低点抬升', kind: 'keyframe', subject: 'su_abc@30' }],
    interactives: [{ skill: '判断级别混看', controls: '切换日线/周线', insight: '同段行情不同级别方向不同' }],
  })
  assert.match(text, /- 教学目标：说清趋势的定义；会判断方向/)
  assert.match(text, /- 学员带走的判断：先定级别再看方向/)
  assert.match(text, /- 讲授顺序：1\) 定义 → 2\) 高低点 → 3\) 实例/)
  assert.match(text, /- 图示计划：\n  - \[keyframe\] 意图：看到高低点抬升 ｜ 主体：su_abc@30/)
  assert.match(text, /- 互动课件计划：\n  - 练什么：判断级别混看 ｜ 变什么：切换日线\/周线 ｜ 看到什么：同段行情不同级别方向不同/)
  assert.ok(!renderDesign({ objectives: ['a', 'b'], takeaways: ['c'], flow: ['1', '2', '3'], figures: [], interactives: [] }).includes('图示计划'), '空计划不渲染段落')
})

// ---------------------------------------------------------------- 落库与工具（连库）

const OUTLINE_TEXT = ['第一章 什么是趋势', '1. 趋势的定义', '2. 级别的概念'].join('\n')
const LONG_TEXT = `讲师在周线图上逐笔画出趋势线，讲解高低点抬升的判断依据。${'补充讲解细节。'.repeat(400)}`

/** 批准一门课：第一节骨架节点绑定素材单元（带教学要点 / 图表类型 / 关键帧），术语表带两条。 */
async function seedBoundCourse(name: string): Promise<{ courseId: string; sectionIds: string[]; unitId: string }> {
  const username = `laoshi-${randomBytes(4).toString('hex')}`
  const teacher = await createAccount({ username, password: 'correct-horse', role: 'producer' })
  const course = await createCourse(teacher.id, name)
  const outline = parseOutline(OUTLINE_TEXT)
  const unitId = mockUnitIdFor(course.id)
  await plansRepo.updateCoursePlanInput(course.id, {
    goal: '学会看盘',
    outlineText: OUTLINE_TEXT,
    outline,
  })
  const lessonNode = outline.nodes.find((node) => node.level === 2)
  assert.ok(lessonNode)
  const { skeleton } = buildSkeleton(
    outline,
    outline.nodes.map((node) => ({ nodeId: node.id, matchScore: 0.9 })),
    new Map([[lessonNode.id, [unitId]]]),
  )
  const normalized = validateConceptMap({
    concepts: [
      { name: '趋势', aliases: ['方向'], definition: '价格运行方向' },
      { name: '级别', aliases: [], definition: '时间尺度' },
    ],
    edges: [{ from: '级别', to: '趋势', kind: 'prerequisite' }],
  })
  await plansRepo.insertPlan({
    id: newId('plan'),
    courseId: course.id,
    version: await plansRepo.nextPlanVersion(course.id),
    status: 'draft',
    origin: 'initial',
    createdBy: teacher.id,
    skeleton,
    conceptMap: normalized.conceptMap,
    glossary: {
      items: [...glossaryOf(normalized.conceptMap).items, { term: '多头', aliases: [], note: '高点低点依次抬升' }],
    },
    sectionPlan: { lessons: [] },
    violations: [],
  })
  await approvePlan(teacher, course.id)

  const assetId = newId('mediaAsset')
  await query(
    `INSERT INTO media_assets (id, course_id, original_name, source_path, status, duration_s)
     VALUES ($1, $2, 'seed.mp4', 'sources/x/source', 'ready', 120)`,
    [assetId, course.id],
  )
  await query(
    `INSERT INTO source_units (id, course_id, asset_id, start_ms, end_ms, text, visual_desc, extra)
     VALUES ($1, $2, $3, 20000, 65000, $4, '讲师手绘趋势线',
             '{"chartType":"line","teachingPoints":["趋势由高低点序列刻画","先定级别再看方向"],"frameIds":["frm_seed"]}')`,
    [unitId, course.id, assetId, LONG_TEXT],
  )
  const sections = await listSections(course.id)
  return { courseId: course.id, sectionIds: sections.map((s) => s.section_id), unitId }
}

test('sectionBriefOf：批准方案绑定的单元要点 / 关键帧进简报，位置与前后节齐全', { skip }, async () => {
  const { courseId, sectionIds, unitId } = await seedBoundCourse('简报课')
  const sections = await listSections(courseId)
  const first = sections.find((s) => s.section_id === sectionIds[0])
  assert.ok(first)
  const brief = await sectionBriefOf(courseId, first)
  assert.equal(brief.courseTitle, '简报课')
  assert.equal(brief.goal, '学会看盘')
  assert.equal(brief.chapterTitle, '第一章 什么是趋势')
  assert.equal(brief.index, 1)
  assert.equal(brief.total, 2)
  assert.equal(brief.prevTitle, null)
  assert.equal(brief.nextTitle, sections[1]?.title)
  assert.equal(brief.units.length, 1)
  assert.equal(brief.units[0]?.id, unitId)
  assert.deepEqual(brief.units[0]?.teachingPoints, ['趋势由高低点序列刻画', '先定级别再看方向'])
  assert.equal(brief.units[0]?.chartType, 'line')
  assert.equal(brief.units[0]?.visualDesc, '讲师手绘趋势线')
  assert.deepEqual(brief.units[0]?.frameIds, ['frm_seed'])
  assert.equal(brief.units[0]?.excerpt.length, 600, '摘录取 600 字')
  assert.deepEqual(
    brief.concepts.map((concept) => concept.name).sort(),
    ['级别', '趋势'],
    '要点里出现的概念才相关（别名「方向」也算）',
  )
  assert.equal(brief.glossary.some((item) => item.term === '多头'), true, '方案术语表进简报')
  assert.equal(brief.glossary.some((item) => item.term === '趋势'), false, '已在概念里的术语不重复')

  // 第二节没绑定：回退本章课时并集（空）→ 空清单；概念给课程概念表前 N 条，不抛错。
  const second = sections.find((s) => s.section_id === sectionIds[1])
  assert.ok(second)
  const brief2 = await sectionBriefOf(courseId, second)
  assert.deepEqual(brief2.units, [])
  assert.equal(brief2.prevTitle, first.title)
  assert.equal(brief2.nextTitle, null)
  assert.equal(brief2.concepts.length, 2, '无单元 → 课程概念表')
})

test('sectionBriefOf：方案前建的课（无方案无目录）不抛错，简报各段落空', { skip }, async () => {
  const teacher = await createAccount({ username: `bare-${randomBytes(4).toString('hex')}`, password: 'correct-horse', role: 'producer' })
  const course = await createCourse(teacher.id, '无方案课')
  const ghost = { id: 'sec_ghost', course_id: course.id, section_id: '1-1', title: '幽灵节' } as unknown as SectionRow
  const brief = await sectionBriefOf(course.id, ghost)
  assert.deepEqual(
    { goal: brief.goal, chapterTitle: brief.chapterTitle, index: brief.index, total: brief.total, units: brief.units, concepts: brief.concepts, glossary: brief.glossary },
    { goal: '', chapterTitle: null, index: 0, total: 0, units: [], concepts: [], glossary: [] },
  )
})

test('write_section_design：合格设计落库并暴露给节行；不合格形状 REJECTED 不落库', { skip }, async () => {
  const { courseId, sectionIds } = await seedBoundCourse('设计课')
  const sectionId = sectionIds[0] ?? ''
  const section = (await listSections(courseId)).find((s) => s.section_id === sectionId)
  assert.ok(section)
  const ctx = new SectionRunContext({ section, jobId: 'job_test' })
  const tool = buildSectionTools(ctx).find((item) => item.name === 'write_section_design')
  assert.ok(tool, '产物工具集含 write_section_design')

  const bad = await tool.invoke({
    product: {
      objectives: ['只有一条'],
      takeaways: ['x'],
      flow: ['一', '二', '三'],
      figures: [],
      interactives: [],
    },
  })
  assert.match(String(bad), /^REJECTED: /)
  assert.equal(designOf(section), null)

  const ok = await tool.invoke({
    product: {
      objectives: ['说清趋势的定义', '会按高低点序列判断方向'],
      takeaways: ['先定级别再看方向'],
      flow: ['趋势的定义', '高低点序列', '实例', '检查清单'],
      figures: [{ intent: '看到高低点依次抬升', kind: 'keyframe', subject: `${mockUnitIdFor(courseId)}@30` }],
      interactives: [{ skill: '判断级别混看', controls: '切换日线/周线', insight: '同段行情不同级别方向不同' }],
    },
  })
  assert.match(String(ok), /^教学设计已落库（目标 2 条 · 图示计划 1 张 · 课件计划 1 个）/)
  const saved = await findSection(courseId, sectionId)
  assert.equal(saved?.design && designOf(saved)?.objectives.length, 2, '设计落库并可读出')
  // 可重写：第二次提交覆盖。
  await tool.invoke({
    product: {
      objectives: ['新目标一', '新目标二'],
      takeaways: ['新判断'],
      flow: ['一', '二', '三'],
      figures: [],
      interactives: [],
    },
  })
  const rewritten = await findSection(courseId, sectionId)
  assert.deepEqual(designOf(rewritten!)?.objectives, ['新目标一', '新目标二'], '设计可重写覆盖')
})

test('submit_review 软评审：needs_work 反复返回 REVIEW、不计熔断、不挂起；硬缺失照常 REJECTED', { skip }, async () => {
  const { courseId, sectionIds } = await seedBoundCourse('软评审课')
  const sectionId = sectionIds[0] ?? ''
  const section = (await listSections(courseId)).find((s) => s.section_id === sectionId)
  assert.ok(section)
  const ctx = new SectionRunContext({ section, jobId: 'job_test' })
  const tool = buildSectionTools(ctx).find((item) => item.name === 'submit_review')
  assert.ok(tool)

  // 产物全空时 pass：四项全缺是硬拒绝（计入熔断），两次后仍不是 FATAL、第三次 FATAL。
  const hard = String(await tool.invoke({ product: { verdict: 'pass', notes: '' } }))
  assert.match(hard, /^REJECTED: 评审放行拒绝：产物不齐：教学设计未写、案例股不足 2 只、图示 0 张、正文未落库/)
  assert.match(String(await tool.invoke({ product: { verdict: 'pass', notes: '' } })), /^REJECTED: /)
  assert.match(String(await tool.invoke({ product: { verdict: 'pass', notes: '' } })), /^FATAL: /)
  assert.ok(ctx.fatalReason, '硬缺失三连拒照常熔断')

  // 新上下文：needs_work 连给五次都是 REVIEW（软评审不计熔断），fatalReason 始终为空。
  const ctx2 = new SectionRunContext({ section, jobId: 'job_test' })
  const tool2 = buildSectionTools(ctx2).find((item) => item.name === 'submit_review')
  for (let i = 0; i < 5; i += 1) {
    const out = String(await tool2!.invoke({ product: { verdict: 'needs_work', notes: '正文第 3 段讲稿痕迹重' } }))
    assert.match(out, /^REVIEW: 评审结论 needs_work：正文第 3 段讲稿痕迹重——修正问题产物后重新提交评审（软评审不计熔断、不挂起）$/)
  }
  assert.equal(ctx2.fatalReason, null, '软评审绝不熔断')

  // 补齐硬产物但没写设计：只缺设计 → 软评审 REVIEW（不计熔断）；写了设计后放行。
  await persistCaseStocks(courseId, sectionId, { stocks: FIXTURE_STOCKS })
  const figures = await persistFigures({
    courseId,
    sectionId,
    specs: [
      {
        kind: 'diagram',
        caption: '筹码对照',
        template: 'chip-contrast',
        params: { title: '密集 vs 发散', leftLabel: '密集', rightLabel: '发散', leftCount: 12, rightCount: 8 },
      } as never,
    ],
  })
  assert.equal(figures.persisted, 1)
  // 正文引用落库图，避免触发孤儿图软评审——本测只验 needs_work / 缺设计两条软评审路径。
  const figureId = (await textbookRepo.listFigures(courseId, sectionId))[0]?.id
  assert.ok(figureId)
  await textbookRepo.saveSectionBody({
    courseId,
    sectionId,
    dslVersion: 2,
    body: `# 占位正文\n\n:::figure figureId=${figureId} caption="筹码对照"\n:::`,
  })
  const soft = String(await tool2!.invoke({ product: { verdict: 'pass', notes: '' } }))
  assert.match(soft, /^REVIEW: 评审未放行：产物不齐：教学设计未写——先把缺的产物补齐再提交评审（软评审不计熔断、不挂起）$/)
  assert.equal(ctx2.fatalReason, null)

  const designTool = buildSectionTools(ctx2).find((item) => item.name === 'write_section_design')
  await designTool!.invoke({
    product: { objectives: ['a', 'b'], takeaways: ['c'], flow: ['1', '2', '3'], figures: [], interactives: [] },
  })
  assert.equal(String(await tool2!.invoke({ product: { verdict: 'pass', notes: '' } })), 'ok')
  const done = await findSection(courseId, sectionId)
  assert.equal(done?.status, 'complete', '设计补齐后评审放行、节完成')
})

test('证据工具：search_source_units 带教学要点 / 图表类型 / 关键帧 / 800 字摘录；read_source_unit 分页通读', { skip }, async () => {
  const { courseId, unitId } = await seedBoundCourse('证据课')
  const ctx = new SectionRunContext({
    section: { course_id: courseId, section_id: 'n1', id: 'sec_x' } as never,
    jobId: 'job_test',
  })
  const tools = evidenceTools(courseId, 'n1', ctx)
  const search = tools.find((item) => item.name === 'search_source_units')
  const read = tools.find((item) => item.name === 'read_source_unit')
  assert.ok(search && read)

  const hits = JSON.parse(String(await search.invoke({ query: '高低点' }))) as Record<string, unknown>[]
  assert.equal(hits.length, 1)
  assert.equal(hits[0]?.id, unitId)
  assert.deepEqual(hits[0]?.teachingPoints, ['趋势由高低点序列刻画', '先定级别再看方向'])
  assert.equal(hits[0]?.chartType, 'line')
  assert.equal(hits[0]?.visualDesc, '讲师手绘趋势线')
  assert.deepEqual(hits[0]?.frameIds, ['frm_seed'])
  assert.equal(String(hits[0]?.excerpt).length, 800, '检索摘录 800 字')

  const page1 = JSON.parse(String(await read.invoke({ unitId, limit: 500 }))) as {
    text: string
    total: number
    offset: number
    nextOffset: number | null
    teachingPoints: string[]
  }
  assert.equal(page1.offset, 0)
  assert.equal(page1.text.length, 500)
  assert.equal(page1.total, LONG_TEXT.length)
  assert.equal(page1.nextOffset, 500, '没读完给下一页起点')
  assert.deepEqual(page1.teachingPoints, ['趋势由高低点序列刻画', '先定级别再看方向'])
  const page2 = JSON.parse(String(await read.invoke({ unitId, offset: page1.nextOffset!, limit: 4000 }))) as {
    text: string
    nextOffset: number | null
  }
  assert.equal(page2.nextOffset, null, '读完给 null')
  assert.equal(page1.text + page2.text, LONG_TEXT, '两页拼回全文')

  const missing = JSON.parse(String(await read.invoke({ unitId: 'su_not_exist' }))) as { found: boolean; note: string }
  assert.equal(missing.found, false)
  assert.match(missing.note, /用简报或 search_source_units 里的 id/)
  assert.equal(ctx.fatalReason, null, '查不到单元不算拒绝')
})
