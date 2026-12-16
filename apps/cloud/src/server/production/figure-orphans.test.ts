import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { DSL_VERSION } from '@trend-suite/contracts'
import { resetTestDatabase, testDatabaseUrl } from '@/server/lib/test-db'
import { query } from '@/server/lib/db'
import { newId } from '@/server/lib/ids'
import { createAccount } from '@/server/accounts/service'
import { createCourse } from '@/server/content/service'
import * as widgetsRepo from '@/server/content/widgets/repo'
import * as textbookRepo from '@/server/content/textbook/repo'
import { seedProduction } from './repo'
import { collectFigureRefs, dropSectionFigures, listOrphanFigures } from './figure-orphans'

/**
 * 孤儿图检查（arch/05 §6）：确定性判定、不耗模型——正文 :::figure 与课件 image-juxtaposition
 * 是仅有的两个引用面。落库未引用 = 凑数图：submit_review 软评审提醒一次；drop_figures 只删
 * 未被引用的（删被引用的会让已落库正文悬空），不存在的 id 原样报告。
 */

const url = testDatabaseUrl()
if (url) process.env.DATABASE_URL = url
const skip = url ? false : '未配置 TEST_DATABASE_URL'

const SECTION_ID = '1-1'
const OTHER_SECTION_ID = '1-2'

before(async () => {
  if (url) await resetTestDatabase()
})

after(async () => {
  if (url) await resetTestDatabase()
})

// ---------------------------------------------------------------- 纯单元：引用收集

test('collectFigureRefs：正文 :::figure 与课件 image-juxtaposition 两侧都算引用', () => {
  const body = ['# 标题', '', ':::figure figureId=fig_a caption="示意A"', ':::', '', ':::figure figureId=fig_b caption="示意B"', ':::'].join('\n')
  const refs = collectFigureRefs({
    body,
    dslVersion: DSL_VERSION,
    widgets: [
      { type: 'image-juxtaposition', spec: { left: { figureId: 'fig_c' }, right: { figureId: 'fig_d' } } },
      { type: 'choice-quiz', spec: { figureId: 'fig_x' } },
    ],
  })
  assert.deepEqual([...refs].sort(), ['fig_a', 'fig_b', 'fig_c', 'fig_d'], '非 juxtaposition 课件的 figureId 不算引用')
})

test('collectFigureRefs：无正文 → 空；正文语法错 → 按无引用不炸，课件侧照常收集', () => {
  assert.equal(collectFigureRefs({ body: null, dslVersion: null, widgets: [] }).size, 0)
  const refs = collectFigureRefs({
    body: ':::figure figureId=fig_a caption="未闭合"',
    dslVersion: DSL_VERSION,
    widgets: [{ type: 'image-juxtaposition', spec: { left: null, right: { figureId: 'fig_c' } } }],
  })
  assert.deepEqual([...refs], ['fig_c'])
})

// ---------------------------------------------------------------- 集成：库上的孤儿判定与删除

async function seedCourseFigures(name: string): Promise<{ courseId: string; figA: string; figB: string; figC: string }> {
  const username = `laoshi-${randomBytes(4).toString('hex')}`
  const account = await createAccount({ username, password: 'correct-horse', role: 'producer' })
  const course = await createCourse(account.id, name)
  await seedProduction(course.id, [
    { sectionId: SECTION_ID, title: '1. 趋势的定义', order: 1 },
    { sectionId: OTHER_SECTION_ID, title: '2. 趋势的级别', order: 2 },
  ])
  const insertFigure = async (sectionId: string, caption: string): Promise<string> => {
    const id = newId('figure')
    await query(`INSERT INTO figures (id, course_id, section_id, kind, caption) VALUES ($1, $2, $3, 'keyframe', $4)`, [
      id,
      course.id,
      sectionId,
      caption,
    ])
    return id
  }
  const [figA, figB, figC] = await Promise.all([
    insertFigure(SECTION_ID, '正文引用图'),
    insertFigure(SECTION_ID, '课件引用图'),
    insertFigure(SECTION_ID, '凑数图'),
  ])
  await query(`UPDATE sections SET body = $3, body_status = 'draft', dsl_version = $4 WHERE course_id = $1 AND section_id = $2`, [
    course.id,
    SECTION_ID,
    ['# 1. 趋势的定义', '', `:::figure figureId=${figA} caption="正文引用图"`, ':::', '', '趋势是价格运行的方向。'].join('\n'),
    DSL_VERSION,
  ])
  await widgetsRepo.appendSectionWidgets({
    courseId: course.id,
    sectionId: SECTION_ID,
    widgets: [
      {
        type: 'image-juxtaposition',
        code: null,
        specVersion: 1,
        spec: { left: { figureId: figB }, right: null },
        proofs: [],
      },
    ],
  })
  return { courseId: course.id, figA, figB, figC }
}

test('listOrphanFigures：正文 / 课件引用过的都不算孤儿，没引用的才算', { skip }, async () => {
  const { courseId, figC } = await seedCourseFigures('孤儿判定课')
  const orphans = await listOrphanFigures(courseId, SECTION_ID)
  assert.deepEqual(orphans.map((row) => row.id), [figC])
})

test('dropSectionFigures：删光前保住清单第一张——评审硬校验要求每节 ≥1 张图，删光烧熔断', { skip }, async () => {
  const username = `laoshi-${randomBytes(4).toString('hex')}`
  const account = await createAccount({ username, password: 'correct-horse', role: 'producer' })
  const course = await createCourse(account.id, '保底删图课')
  await seedProduction(course.id, [{ sectionId: SECTION_ID, title: '1. 趋势的定义', order: 1 }])
  const figIds = await Promise.all(
    ['孤儿一', '孤儿二', '孤儿三'].map(async (caption) => {
      const id = newId('figure')
      await query(`INSERT INTO figures (id, course_id, section_id, kind, caption) VALUES ($1, $2, $3, 'keyframe', $4)`, [
        id,
        course.id,
        SECTION_ID,
        caption,
      ])
      return id
    }),
  )

  const result = await dropSectionFigures({ courseId: course.id, sectionId: SECTION_ID, figureIds: figIds })
  assert.equal(result.deleted, 2, '三张全孤儿也只删两张')
  assert.equal(result.kept, figIds[0], '保住清单里第一张')
  const remaining = await textbookRepo.listFigures(course.id, SECTION_ID)
  assert.equal(remaining.length, 1)
  assert.equal(remaining[0]?.id, figIds[0])

  // 只剩一张再请求删它：仍保底（deleted 0 / kept 报出），且不进 blocked——它没被引用，纯粹是保底。
  const again = await dropSectionFigures({ courseId: course.id, sectionId: SECTION_ID, figureIds: [figIds[0]!] })
  assert.equal(again.deleted, 0)
  assert.equal(again.kept, figIds[0])
  assert.deepEqual(again.blocked, [], '保底不是「被引用」')
})

test('dropSectionFigures：只删未引用的；被引用的进 blocked、不存在 / 别节的进 unknown', { skip }, async () => {
  const { courseId, figA, figB, figC } = await seedCourseFigures('孤儿删除课')
  const otherSectionFig = newId('figure')
  await query(`INSERT INTO figures (id, course_id, section_id, kind, caption) VALUES ($1, $2, $3, 'keyframe', '别节的图')`, [
    otherSectionFig,
    courseId,
    OTHER_SECTION_ID,
  ])

  const result = await dropSectionFigures({ courseId, sectionId: SECTION_ID, figureIds: [figA, figC, otherSectionFig] })
  assert.equal(result.deleted, 1)
  assert.deepEqual(result.blocked, [figA], '正文引用着的图不能删')
  assert.deepEqual(result.unknown, [otherSectionFig], '别节的图对本节而言不存在')

  const remaining = (await textbookRepo.listFigures(courseId, SECTION_ID)).map((row) => row.id).sort()
  assert.deepEqual(remaining, [figA, figB].sort())
  assert.ok((await textbookRepo.listFigures(courseId, OTHER_SECTION_ID)).some((row) => row.id === otherSectionFig), '别节的图不受影响')
})
