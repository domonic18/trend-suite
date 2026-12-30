import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { resetTestDatabase, testDatabaseUrl } from '@/server/lib/test-db'
import { query } from '@/server/lib/db'
import { createAccount } from '@/server/accounts/service'
import { createCourse } from '@/server/content/service'
import * as productionRepo from '@/server/production/repo'
import { HttpError } from '@/server/lib/http'
import { persistFigures, type FigureSpec } from './figures-service'
import {
  editSectionBody,
  listCourseFigureViews,
  listSectionRevisions,
  patchFigureBlock,
  revertRevision,
} from './edit-service'
import * as repo from './repo'
import type { SessionUser } from '@trend-suite/contracts'

/**
 * 轻量编辑保存管线（教师端需求 T17；arch/05 §12）：措辞 / 样式放行，删锚 / 带锚段
 * 数字变化 / 容器块手改 → 422 且库未动；hash 不符 409；图块换图 / 删图；修订可回退；
 * 完整性看增量——原有问题不挡措辞修改，新引入的问题才拦。
 */

const UNIT_ID = 'su_0123456789abcdef'
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

const url = testDatabaseUrl()
if (url) process.env.DATABASE_URL = url
const skip = url ? false : '未配置 TEST_DATABASE_URL'
process.env.CREDENTIAL_ENCRYPTION_KEY = randomBytes(32).toString('base64url')
process.env.MEDIA_STORAGE = 'local'
process.env.MEDIA_UPLOAD_SECRET = 'test-secret-for-figure-signing'

async function seedCourse(name: string): Promise<{ actor: SessionUser; courseId: string }> {
  const teacher = await createAccount({
    username: `edit-${randomBytes(4).toString('hex')}`,
    password: 'correct-horse',
    role: 'producer',
    displayName: '编辑老师',
  })
  const course = await createCourse(teacher.id, name)
  const assetId = `med_${createHash('sha256').update(course.id).digest('hex').slice(0, 16)}`
  await query(
    `INSERT INTO media_assets (id, course_id, original_name, source_path, status, duration_s)
     VALUES ($1, $2, 'seed.mp4', 'sources/nowhere/source', 'ready', 60)`,
    [assetId, course.id],
  )
  await query(
    `INSERT INTO source_units (id, course_id, asset_id, start_ms, end_ms, text, visual_desc, extra, chunk_index)
     VALUES ($1, $2, $3, 20000, 50000, '讲师手绘趋势线。', '讲师手绘趋势线', '{}', 0)`,
    [UNIT_ID, course.id, assetId],
  )
  return {
    actor: { id: teacher.id, username: teacher.username, role: teacher.role, displayName: teacher.displayName, courseAccess: teacher.courseAccess },
    courseId: course.id,
  }
}

async function seedSection(courseId: string, sectionId: string, order: number, body: string) {
  await productionRepo.seedProduction(courseId, [{ sectionId, title: `节 ${sectionId}`, order }])
  await repo.saveSectionBody({ courseId, sectionId, dslVersion: 2, body })
}

const BODY = ['# 趋势的定义', '', `回调 3 天，见 [[unit:${UNIT_ID}|原片 02:14]]。`, '', ' ordinary 段落。'].join('\n')

async function expectStatus(fn: () => Promise<unknown>, status: number, pattern?: RegExp): Promise<HttpError> {
  try {
    await fn()
  } catch (err) {
    assert.ok(err instanceof HttpError, `应为 HttpError，得到 ${(err as Error).message}`)
    assert.equal(err.status, status, (err as Error).message)
    if (pattern) assert.match(err.message, pattern)
    return err
  }
  throw new Error('应当抛错但没有')
}

test('editSectionBody：措辞 / 样式改写放行 → draft + 修订 + 新 bodyHash', { skip }, async () => {
  await resetTestDatabase()
  const { actor, courseId } = await seedCourse('编辑课')
  await seedSection(courseId, '1-1', 1, BODY)
  const baseHash = sha256(BODY)

  const result = await editSectionBody(actor, courseId, '1-1', {
    body: BODY.replace('ordinary 段落', '[**普通**]{c=blue}段落'),
    baseHash,
    note: '措辞润色',
  })
  const row = await repo.findSectionContent(courseId, '1-1')
  assert.equal(row?.body_status, 'draft')
  assert.equal(row?.body, BODY.replace('ordinary 段落', '[**普通**]{c=blue}段落'))
  assert.equal(result.content.bodyHash, sha256(row!.body!))
  assert.equal(result.revision.kind, 'body')
  assert.equal(result.revision.structural, false)
  assert.equal(result.revision.note, '措辞润色')
  assert.equal(result.revision.actorName, '编辑老师')

  const list = await listSectionRevisions(actor, courseId, '1-1')
  assert.equal(list.revisions.length, 1)
  assert.equal(list.revisions[0]?.id, result.revision.id)
})

test('editSectionBody：删锚 / 带锚段改数字 / 手改容器块 → 422 且库未动', { skip }, async () => {
  await resetTestDatabase()
  const { actor, courseId } = await seedCourse('保护课')
  await seedSection(courseId, '1-1', 1, BODY)
  const baseHash = sha256(BODY)

  await expectStatus(
    () =>
      editSectionBody(actor, courseId, '1-1', {
        body: BODY.replace(` [[unit:${UNIT_ID}|原片 02:14]]`, ''),
        baseHash,
      }),
    422,
    /结构性改动走生产回灌：移除了锚/,
  )
  await expectStatus(
    () =>
      editSectionBody(actor, courseId, '1-1', {
        body: BODY.replace('回调 3 天', '回调 5 天'),
        baseHash,
      }),
    422,
    /带锚段落的数字发生了变化/,
  )
  await expectStatus(
    () =>
      editSectionBody(actor, courseId, '1-1', {
        body: `${BODY}\n\n:::think title=手改\n内容\n:::`,
        baseHash,
      }),
    422,
    /容器块发生了变化/,
  )
  const row = await repo.findSectionContent(courseId, '1-1')
  assert.equal(row?.body, BODY)
  assert.equal((await listSectionRevisions(actor, courseId, '1-1')).revisions.length, 0)
})

test('editSectionBody：hash 不符 409；语法错 400', { skip }, async () => {
  await resetTestDatabase()
  const { actor, courseId } = await seedCourse('锁课')
  await seedSection(courseId, '1-1', 1, BODY)
  await expectStatus(
    () => editSectionBody(actor, courseId, '1-1', { body: BODY, baseHash: 'f'.repeat(64) }),
    409,
    /正文已被更新/,
  )
  await expectStatus(
    () =>
      editSectionBody(actor, courseId, '1-1', { body: ':::think title=没闭合\n正文', baseHash: sha256(BODY) }),
    400,
    /正文语法有误/,
  )
})

test('editSectionBody：完整性看增量——原有问题不挡措辞修改，新引入的问题才拦', { skip }, async () => {
  await resetTestDatabase()
  const { actor, courseId } = await seedCourse('增量课')
  const broken = ['# 标题', '', ':::figure figureId=fig_0000000000000000 caption="幽灵图"', ':::', '', '正文。'].join('\n')
  await seedSection(courseId, '1-1', 1, broken)

  const ok = await editSectionBody(actor, courseId, '1-1', { body: broken.replace('正文。', '正文改了。'), baseHash: sha256(broken) })
  assert.equal(ok.content.bodyStatus, 'draft')

  // 新增锚先被结构守卫拦下（事实段只能走生产回灌），到不了完整性检查
  const withGhost = broken.replace('正文。', '正文改了。\n\n[[unit:su_ffffffffffffffff|不存在的单元]]')
  await expectStatus(
    () => editSectionBody(actor, courseId, '1-1', { body: withGhost, baseHash: ok.content.bodyHash! }),
    422,
    /结构性改动走生产回灌：新增了锚/,
  )
})

test('patchFigureBlock：同节换图改 figureId；跨节选图复制进本节；删块；回退还原', { skip }, async () => {
  await resetTestDatabase()
  const { actor, courseId } = await seedCourse('图块课')
  await productionRepo.seedProduction(courseId, [{ sectionId: '1-2', title: '节 1-2', order: 2 }])
  const diagram = (caption: string): FigureSpec => ({
    kind: 'diagram',
    caption,
    template: 'chip-contrast',
    params: { title: `${caption}图`, leftLabel: '密集', rightLabel: '发散', leftCount: 12, rightCount: 6 },
  })
  const persisted = await persistFigures({
    courseId,
    sectionId: '1-1',
    specs: [diagram('示意')],
  })
  assert.deepEqual(persisted.issues, [])
  const own = (await repo.listFigures(courseId, '1-1'))[0]!
  const other = await persistFigures({ courseId, sectionId: '1-2', specs: [diagram('跨节图')] })
  assert.deepEqual(other.issues, [])
  const foreign = (await repo.listFigures(courseId, '1-2'))[0]!

  const body = ['# 标题', '', `:::figure figureId=${own.id} caption="示意"`, ':::', '', '正文。'].join('\n')
  await seedSection(courseId, '1-1', 1, body)
  await repo.saveSectionBody({ courseId, sectionId: '1-2', dslVersion: 2, body: '# 另一节' })

  // 换成另一节的图：复制一行进本节（新 id、caption 不变），正文引用新 id
  const replaced = await patchFigureBlock(actor, courseId, '1-1', {
    line: 3,
    baseHash: sha256(body),
    action: { type: 'replace', figureId: foreign.id },
  })
  const copied = (await repo.listFigures(courseId, '1-1')).find((row) => row.caption === '跨节图')
  assert.ok(copied)
  assert.notEqual(copied.id, foreign.id)
  assert.equal(copied.svg, foreign.svg)
  assert.equal(replaced.content.body, body.replace(own.id, copied.id))
  assert.equal(replaced.revision.kind, 'figure_replace')
  assert.equal(replaced.revision.structural, true)
  assert.equal(replaced.content.figures.length, 2)

  // 同节换回原图：不复制，只改引用
  const back = await patchFigureBlock(actor, courseId, '1-1', {
    line: 3,
    baseHash: sha256(replaced.content.body!),
    action: { type: 'replace', figureId: own.id },
  })
  assert.equal(back.content.body, body)
  assert.equal((await repo.listFigures(courseId, '1-1')).length, 2)

  // 非图示块行 → 400
  await expectStatus(
    () => patchFigureBlock(actor, courseId, '1-1', { line: 1, baseHash: sha256(body), action: { type: 'remove' } }),
    400,
    /不是图示块/,
  )

  // 删块 → 回退 → 块回来
  const removed = await patchFigureBlock(actor, courseId, '1-1', {
    line: 3,
    baseHash: sha256(body),
    action: { type: 'remove' },
  })
  assert.equal(removed.content.body, ['# 标题', '', '', '正文。'].join('\n'))
  assert.equal(removed.revision.kind, 'figure_remove')
  const reverted = await revertRevision(actor, courseId, '1-1', removed.revision.id, {})
  assert.equal(reverted.content.body, body)
  assert.equal(reverted.revision.kind, 'revert')

  // 课程图示库：两节的图都在，带签名 url 的只有 generated/uploaded（diagram 为 null）
  const library = await listCourseFigureViews(actor, courseId)
  assert.equal(library.figures.length, 3)
  assert.ok(library.figures.every((figure) => figure.url === null))
})

test('revertRevision：正文修订回退到 before 快照；修订不存在 404', { skip }, async () => {
  await resetTestDatabase()
  const { actor, courseId } = await seedCourse('回退课')
  await seedSection(courseId, '1-1', 1, BODY)
  const edited = await editSectionBody(actor, courseId, '1-1', {
    body: BODY.replace('ordinary', 'fancy'),
    baseHash: sha256(BODY),
  })
  const reverted = await revertRevision(actor, courseId, '1-1', edited.revision.id, { note: '还是原来好' })
  assert.equal(reverted.content.body, BODY)
  assert.equal(reverted.revision.note, '还是原来好')
  assert.equal((await listSectionRevisions(actor, courseId, '1-1')).revisions.length, 2)
  await expectStatus(() => revertRevision(actor, courseId, '1-1', 'rev_0000000000000000', {}), 404)
})
