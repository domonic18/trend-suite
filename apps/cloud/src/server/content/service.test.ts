import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resetTestDatabase, testDatabaseUrl } from '@/server/lib/test-db'
import { query } from '@/server/lib/db'
import { createAccount } from '@/server/accounts/service'
import { HttpError } from '@/server/lib/http'
import { getMediaStore } from '@/server/pipeline/store'
import {
  createCourse,
  deleteCourse,
  listCoursesFor,
  listCourseSummariesFor,
  removeCourseCover,
  updateCourseTheme,
  uploadCourseCover,
} from './service'

const url = testDatabaseUrl()
if (url) process.env.DATABASE_URL = url
const skip = url ? false : '未配置 TEST_DATABASE_URL'
process.env.MEDIA_STORAGE = 'local'
process.env.MEDIA_LOCAL_DIR = join(tmpdir(), `trend-suite-cover-svc-${randomBytes(4).toString('hex')}`)
process.env.MEDIA_UPLOAD_SECRET = 'test-secret-for-cover-signing'

before(async () => {
  if (url) await resetTestDatabase()
})

test('新建课程恒为草稿，并出现在教师自己的课程列表里', { skip }, async () => {
  const teacher = await createAccount({
    username: 'laoshi',
    password: 'correct-horse',
    role: 'producer',
  })

  const course = await createCourse(teacher.id, '总论卷')
  assert.equal(course.status, 'draft')
  assert.equal(course.title, '总论卷')

  const mine = await listCoursesFor({
    id: teacher.id,
    username: teacher.username,
    role: teacher.role,
    displayName: teacher.displayName,
    courseAccess: teacher.courseAccess,
  })
  assert.equal(mine.length, 1)
  assert.equal(mine[0]?.id, course.id)
})

test('教师只看得到自己的课，运营看得到全部', { skip }, async () => {
  const teacher = await createAccount({
    username: 'laoshi-scoped',
    password: 'correct-horse',
    role: 'producer',
  })
  const other = await createAccount({
    username: 'laoshi-scoped-2',
    password: 'correct-horse',
    role: 'producer',
  })
  const ops = await createAccount({
    username: 'yunying-scoped',
    password: 'correct-horse',
    role: 'operator',
  })

  await createCourse(teacher.id, '范围课')
  await createCourse(other.id, '范围课二')

  const teacherView = await listCoursesFor({
    id: teacher.id,
    username: teacher.username,
    role: teacher.role,
    displayName: teacher.displayName,
    courseAccess: teacher.courseAccess,
  })
  assert.equal(teacherView.length, 1)
  assert.equal(teacherView[0]?.title, '范围课')

  const opsView = await listCoursesFor({
    id: ops.id,
    username: ops.username,
    role: ops.role,
    displayName: ops.displayName,
    courseAccess: ops.courseAccess,
  })
  const opsTitles = opsView.map((c) => c.title)
  assert.ok(opsTitles.includes('范围课'))
  assert.ok(opsTitles.includes('范围课二'))
})

test('建课带目录先验：原文与目录树同源落库；认不出的行不拦建课', { skip }, async () => {
  const teacher = await createAccount({
    username: 'laoshi-outline',
    password: 'correct-horse',
    role: 'producer',
  })

  const course = await createCourse(teacher.id, '有目录的课', {
    outlineText: '第一章 什么是趋势\n1. 趋势的定义\n2. 趋势与波动',
  })

  const [row] = await query<{ outline_text: string | null; outline: unknown }>(
    'SELECT outline_text, outline FROM courses WHERE id = $1',
    [course.id],
  )
  assert.ok(row)
  assert.equal(row.outline_text, '第一章 什么是趋势\n1. 趋势的定义\n2. 趋势与波动')
  const outline = row.outline as { nodes?: { level: number; title: string }[] }
  assert.equal(outline.nodes?.length, 3)
  assert.equal(outline.nodes?.[0]?.level, 1)
  assert.equal(outline.nodes?.[2]?.level, 2)

  // 格式认不出的行：原文照存，目录树不落——教师可在方案页改格式重提。
  const bad = await createCourse(teacher.id, '坏格式目录的课', { outlineText: '这一行认不出层级' })
  const [badRow] = await query<{ outline_text: string | null; outline: unknown }>(
    'SELECT outline_text, outline FROM courses WHERE id = $1',
    [bad.id],
  )
  assert.equal(badRow?.outline_text, '这一行认不出层级')
  assert.equal(badRow?.outline, null)
})

test('课程摘要：存量三级骨架仍按章/节计数，素材与生产进度一次取齐', { skip }, async () => {
  const teacher = await createAccount({
    username: 'laoshi-summary',
    password: 'correct-horse',
    role: 'producer',
  })
  const course = await createCourse(teacher.id, '摘要课')

  await query(
    `INSERT INTO media_assets (id, course_id, original_name, status)
     VALUES ($1, $2, '一.mp4', 'ready'), ($3, $4, '二.mp4', 'uploaded')`,
    [`ma_sum_1_${course.id}`, course.id, `ma_sum_2_${course.id}`, course.id],
  )
  await query(
    `INSERT INTO course_plans (id, course_id, version, status, skeleton, concept_map, glossary, section_plan, created_by)
     VALUES ($1, $2, 1, 'draft', $3::jsonb, '{}'::jsonb, '{}'::jsonb, '{}'::jsonb, $4)`,
    [
      `pl_sum_${course.id}`,
      course.id,
      JSON.stringify({
        nodes: [
          { id: 'n1', level: 1 },
          { id: 'n2', level: 2 },
          { id: 'n3', level: 3 },
          { id: 'n4', level: 2 },
          { id: 'n5', level: 3 },
        ],
      }),
      teacher.id,
    ],
  )
  await query(
    `INSERT INTO sections (id, course_id, section_id, title, status)
     VALUES ($1, $2, 's1', '第一节', 'complete'), ($3, $4, 's2', '第二节', 'pending')`,
    [`se_sum_1_${course.id}`, course.id, `se_sum_2_${course.id}`, course.id],
  )

  const [summary] = await listCourseSummariesFor({
    id: teacher.id,
    username: teacher.username,
    role: teacher.role,
    displayName: teacher.displayName,
    courseAccess: teacher.courseAccess,
  })

  assert.ok(summary)
  assert.equal(summary.assetCount, 2)
  assert.equal(summary.readyAssetCount, 1)
  assert.equal(summary.planStatus, 'draft')
  assert.equal(summary.planVersion, 1)
  assert.equal(summary.chapterCount, 2)
  assert.equal(summary.lessonCount, 2)
  assert.equal(summary.sectionCount, 2)
  assert.equal(summary.doneSectionCount, 1)
})

test('课程摘要：两级章/节骨架正确计数', { skip }, async () => {
  const teacher = await createAccount({
    username: 'laoshi-summary-two-level',
    password: 'correct-horse',
    role: 'producer',
  })
  const course = await createCourse(teacher.id, '两级摘要课')
  await query(
    `INSERT INTO course_plans (id, course_id, version, status, skeleton, concept_map, glossary, section_plan, created_by)
     VALUES ($1, $2, 1, 'draft', $3::jsonb, '{}'::jsonb, '{}'::jsonb, '{}'::jsonb, $4)`,
    [
      `pl_sum2_${course.id}`,
      course.id,
      JSON.stringify({
        nodes: [
          { id: 'n1', level: 1 },
          { id: 'n2', level: 2 },
          { id: 'n3', level: 2 },
          { id: 'n4', level: 1 },
          { id: 'n5', level: 2 },
        ],
      }),
      teacher.id,
    ],
  )
  const [summary] = await listCourseSummariesFor({
    id: teacher.id,
    username: teacher.username,
    role: teacher.role,
    displayName: teacher.displayName,
    courseAccess: teacher.courseAccess,
  })
  assert.equal(summary?.chapterCount, 2)
  assert.equal(summary?.lessonCount, 3)
})

test('建课只带目标与目录先验：素材勾选改在方案页（建课不收 assetIds）', { skip }, async () => {
  const teacher = await createAccount({
    username: 'laoshi-asset',
    password: 'correct-horse',
    role: 'producer',
  })

  const course = await createCourse(teacher.id, '选材新课', {
    goal: '让学员看懂趋势',
  })
  const [row] = await query<{
    goal: string | null
    plan_asset_ids: string[] | null
    plan_mode: string | null
    outline_text: string | null
  }>(
    'SELECT goal, plan_asset_ids, plan_mode, outline_text FROM courses WHERE id = $1',
    [course.id],
  )
  assert.equal(row?.goal, '让学员看懂趋势')
  // 建课不带素材：参与素材留空，方案页挑选后再由 Agent 带参起草。
  assert.equal(row?.plan_asset_ids, null)
  // 没有目录先验 = 让 Agent 代拟（smart）；有目录先验 = 沿用人工目录。
  assert.equal(row?.plan_mode, 'smart')

  const withOutline = await createCourse(teacher.id, '有目录的新课', {
    outlineText: '第一章 总论',
  })
  const [outlineRow] = await query<{ plan_mode: string | null; outline_text: string | null }>(
    'SELECT plan_mode, outline_text FROM courses WHERE id = $1',
    [withOutline.id],
  )
  assert.equal(outlineRow?.plan_mode, 'follow_manual')
  assert.equal(outlineRow?.outline_text, '第一章 总论')
})

test('删除课程幂等：二次删除不抛错（不存在视为已删除）', { skip }, async () => {
  const teacher = await createAccount({
    username: 'laoshi-del-idem',
    password: 'correct-horse',
    role: 'producer',
  })
  const course = await createCourse(teacher.id, '待删课')
  await deleteCourse(teacher, course.id)
  await assert.doesNotReject(() => deleteCourse(teacher, course.id))
})

test('删除课程：归属校验仍在——别人的课 403；已删的课任何人删都幂等', { skip }, async () => {
  const owner = await createAccount({
    username: 'laoshi-del-owner',
    password: 'correct-horse',
    role: 'producer',
  })
  const other = await createAccount({
    username: 'laoshi-del-other',
    password: 'correct-horse',
    role: 'producer',
  })
  const course = await createCourse(owner.id, '有主课')

  await assert.rejects(
    () => deleteCourse(other, course.id),
    (err: unknown) => err instanceof HttpError && err.status === 403,
  )
  await deleteCourse(owner, course.id)
  await assert.doesNotReject(() => deleteCourse(other, course.id))
})

test('课程主题色：默认 classic；教师可切自己的课且刷新保持；别人的课 403', { skip }, async () => {
  const owner = await createAccount({
    username: 'laoshi-theme-owner',
    password: 'correct-horse',
    role: 'producer',
  })
  const other = await createAccount({
    username: 'laoshi-theme-other',
    password: 'correct-horse',
    role: 'producer',
  })
  const course = await createCourse(owner.id, '主题课')
  assert.equal(course.theme, 'classic')

  const switched = await updateCourseTheme(owner, course.id, 'violet')
  assert.equal(switched.theme, 'violet')

  // 幂等：重复设同值成功；换回来也成功。
  const again = await updateCourseTheme(owner, course.id, 'violet')
  assert.equal(again.theme, 'violet')
  const reverted = await updateCourseTheme(owner, course.id, 'classic')
  assert.equal(reverted.theme, 'classic')

  await assert.rejects(
    () => updateCourseTheme(other, course.id, 'indigo'),
    (err: unknown) => err instanceof HttpError && err.status === 403,
  )
})

test('课程封面：上传回签名地址、换图替换旧键、别人 403、已发布 409、移除回 null', { skip }, async () => {
  const owner = await createAccount({
    username: 'laoshi-cover-owner',
    password: 'correct-horse',
    role: 'producer',
  })
  const other = await createAccount({
    username: 'laoshi-cover-other',
    password: 'correct-horse',
    role: 'producer',
  })
  const course = await createCourse(owner.id, '封面课')
  assert.equal(course.coverUrl, null)

  const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
  const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0])

  const uploaded = await uploadCourseCover(owner, course.id, PNG)
  assert.match(uploaded.coverUrl ?? '', new RegExp(`^/v1/media/covers/${course.id}\\?exp=\\d+&sig=`))
  const [row] = await query<{ cover_path: string | null }>(
    'SELECT cover_path FROM courses WHERE id = $1',
    [course.id],
  )
  assert.equal(row?.cover_path, `covers/${course.id}/cover.png`)
  assert.deepEqual(await getMediaStore().getBytes(`covers/${course.id}/cover.png`), PNG)

  // 换图：旧扩展名对象清掉，只留新图
  const replaced = await uploadCourseCover(owner, course.id, JPEG)
  assert.match(replaced.coverUrl ?? '', new RegExp(`^/v1/media/covers/${course.id}\\?exp=\\d+&sig=`))
  assert.equal(await getMediaStore().getBytes(`covers/${course.id}/cover.png`), null)
  assert.deepEqual(await getMediaStore().getBytes(`covers/${course.id}/cover.jpg`), JPEG)

  await assert.rejects(
    () => uploadCourseCover(other, course.id, PNG),
    (err: unknown) => err instanceof HttpError && err.status === 403,
  )

  await query("UPDATE courses SET status = 'published' WHERE id = $1", [course.id])
  await assert.rejects(
    () => uploadCourseCover(owner, course.id, PNG),
    (err: unknown) => err instanceof HttpError && err.status === 409 && err.code === 'course_published',
  )
  await assert.rejects(
    () => removeCourseCover(owner, course.id),
    (err: unknown) => err instanceof HttpError && err.status === 409 && err.code === 'course_published',
  )

  await query("UPDATE courses SET status = 'draft' WHERE id = $1", [course.id])
  const removed = await removeCourseCover(owner, course.id)
  assert.equal(removed.coverUrl, null)
  const [after] = await query<{ cover_path: string | null }>(
    'SELECT cover_path FROM courses WHERE id = $1',
    [course.id],
  )
  assert.equal(after?.cover_path, null)
  assert.equal(await getMediaStore().getBytes(`covers/${course.id}/cover.jpg`), null)
})
