import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, createHash } from 'node:crypto'
import type { AccountView, SessionUser } from '@trend-suite/contracts'
import { resetTestDatabase, testDatabaseUrl } from '@/server/lib/test-db'
import { query, queryOne } from '@/server/lib/db'
import { HttpError } from '@/server/lib/http'
import { createAccount } from '@/server/accounts/service'
import {
  createCourse,
  deleteCourse,
  renameCourse,
  requireOwnedCourse,
} from '@/server/content/service'
import * as productionRepo from '@/server/production/repo'
import * as textbookRepo from '@/server/content/textbook/repo'
import { listStudentCourses } from '@/server/student/service'
import { inspectCourseIntegrity } from '@/server/content/textbook/integrity'
import { approvalStateOf } from './approval'
import {
  getPublishCourseDetail,
  listPublishQueue,
  publishCourse,
  signOff,
  unpublishCourse,
} from './service'

/**
 * 签批 · 发布 · 下线（T18；arch/05 §12）：就绪度前置、指纹比对、
 * 结构性改动使签批转待重签（措辞 / 换图不失效）、发布事务翻状态、
 * 下线保留签批记录、发布后写保护、角色限制。
 */

const UNIT_ID = 'su_0123456789abcdef'

const url = testDatabaseUrl()
if (url) process.env.DATABASE_URL = url
const skip = url ? false : '未配置 TEST_DATABASE_URL'
process.env.CREDENTIAL_ENCRYPTION_KEY = randomBytes(32).toString('base64url')
process.env.MEDIA_STORAGE = 'local'

function asActor(account: AccountView): SessionUser {
  return {
    id: account.id,
    username: account.username,
    role: account.role,
    displayName: account.displayName,
    courseAccess: account.courseAccess,
  }
}

function isHttpError(code: string, status: number) {
  return (err: unknown) => err instanceof HttpError && err.code === code && err.status === status
}

const READY_BODY = ['# 趋势的定义', '', '趋势是价格重心的持续方向。'].join('\n')

type Seeded = {
  courseId: string
  teacher: SessionUser
  operator: SessionUser
  admin: SessionUser
  student: SessionUser
}

async function seedCourse(name: string): Promise<Seeded> {
  const suffix = randomBytes(4).toString('hex')
  const teacherAccount = await createAccount({
    username: `pub-teacher-${suffix}`,
    password: 'correct-horse',
    role: 'producer',
  })
  const operatorAccount = await createAccount({
    username: `pub-operator-${suffix}`,
    password: 'correct-horse',
    role: 'operator',
  })
  const adminAccount = await createAccount({
    username: `pub-admin-${suffix}`,
    password: 'correct-horse',
    role: 'admin',
  })
  const studentAccount = await createAccount({
    username: `pub-student-${suffix}`,
    password: 'correct-horse',
    role: 'student',
  })
  const course = await createCourse(teacherAccount.id, name)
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
    courseId: course.id,
    teacher: asActor(teacherAccount),
    operator: asActor(operatorAccount),
    admin: asActor(adminAccount),
    student: asActor(studentAccount),
  }
}

async function seedReadySection(courseId: string, body: string, sectionId = '1-1', order = 1) {
  await productionRepo.seedProduction(courseId, [{ sectionId, title: `节 ${sectionId}`, order }])
  await textbookRepo.saveSectionBody({ courseId, sectionId, dslVersion: 2, body })
  await query(`UPDATE sections SET status = 'complete' WHERE course_id = $1 AND section_id = $2`, [
    courseId,
    sectionId,
  ])
}

async function currentFingerprint(courseId: string): Promise<string> {
  return (await inspectCourseIntegrity(courseId)).fullFingerprint
}

async function studentCourseIds(student: SessionUser): Promise<string[]> {
  const res = await listStudentCourses({ user: student, deviceId: 'dev_0123456789abcdef' })
  const body = (await res.json()) as { courses: Array<{ id: string }> }
  return body.courses.map((course) => course.id)
}

test('approvalStateOf：无记录 unsigned，结构一致 signed，结构变化 stale', () => {
  assert.equal(approvalStateOf(null, 'abc'), 'unsigned')
  assert.equal(approvalStateOf({ structural_fingerprint: 'abc' }, 'abc'), 'signed')
  assert.equal(approvalStateOf({ structural_fingerprint: 'abc' }, 'def'), 'stale')
})

test('签批：未就绪被拒（course_not_ready），就绪后落库且重复签批幂等', { skip }, async () => {
  await resetTestDatabase()
  const { courseId, teacher, operator, admin } = await seedCourse('签批课')
  await seedReadySection(courseId, '# 待制作', '1-1')

  // 节未 complete → 就绪度未过
  await query(`UPDATE sections SET status = 'pending' WHERE course_id = $1`, [courseId])
  const notReadyFp = await currentFingerprint(courseId)
  await assert.rejects(
    () => signOff(operator, courseId, { fingerprint: notReadyFp }),
    isHttpError('course_not_ready', 409),
  )
  assert.deepEqual((await inspectCourseIntegrity(courseId)).readiness.approval, 'unsigned')

  await query(`UPDATE sections SET status = 'complete' WHERE course_id = $1`, [courseId])
  const fp = await currentFingerprint(courseId)
  const first = await signOff(admin, courseId, { fingerprint: fp })
  assert.equal(first.readiness.approval, 'signed')
  assert.equal(first.approval.gate, 'final')
  assert.equal(first.approval.verdict, 'approved')
  assert.equal(first.approval.fingerprint, fp)
  assert.equal(first.approval.approverId, admin.id)
  assert.equal(first.approval.approverName, null)

  // 同内容重复签批幂等：不新增行，返回同一条记录
  const second = await signOff(operator, courseId, { fingerprint: fp })
  assert.equal(second.approval.id, first.approval.id)
  const count = await queryOne<{ n: number }>(
    `SELECT count(*)::int AS n FROM approvals WHERE course_id = $1`,
    [courseId],
  )
  assert.equal(count?.n, 1)

  // 非 publishRoles 被拒
  await assert.rejects(
    () => signOff(teacher, courseId, { fingerprint: fp }),
    (err: unknown) => err instanceof HttpError && err.status === 403,
  )
  // 指纹不匹配被拒
  await assert.rejects(
    () => signOff(operator, courseId, { fingerprint: '0'.repeat(64) }),
    isHttpError('fingerprint_mismatch', 409),
  )

  const detail = await getPublishCourseDetail(operator, courseId)
  assert.equal(detail.readiness.approval, 'signed')
  assert.equal(detail.approvals.length, 1)
  const queue = await listPublishQueue(operator)
  const item = queue.find((entry) => entry.courseId === courseId)
  assert.equal(item?.approval, 'signed')
  assert.equal(item?.ready, true)
})

test('措辞改动不失效：签批仍 signed，新指纹可直接发布', { skip }, async () => {
  await resetTestDatabase()
  const { courseId, teacher, operator, student } = await seedCourse('措辞课')
  await seedReadySection(courseId, READY_BODY)
  const fp = await currentFingerprint(courseId)
  await signOff(operator, courseId, { fingerprint: fp })

  await textbookRepo.saveSectionBody({
    courseId,
    sectionId: '1-1',
    dslVersion: 2,
    body: READY_BODY.replace('持续方向', '持续的方向（润色）'),
  })
  const afterEdit = await inspectCourseIntegrity(courseId)
  assert.equal(afterEdit.readiness.ready, true)
  assert.equal(afterEdit.readiness.approval, 'signed')
  assert.notEqual(afterEdit.fullFingerprint, fp)
  assert.equal(afterEdit.structuralFingerprint, (await inspectCourseIntegrity(courseId)).structuralFingerprint)

  // 请求旧指纹被拒
  await assert.rejects(
    () => publishCourse(operator, courseId, { fingerprint: fp }),
    isHttpError('fingerprint_mismatch', 409),
  )
  const published = await publishCourse(operator, courseId, {
    fingerprint: afterEdit.fullFingerprint,
  })
  assert.equal(published.status, 'published')
  assert.equal(published.publication.action, 'publish')
  assert.equal(published.publication.actorId, operator.id)
  assert.ok(await studentCourseIds(student).then((ids) => ids.includes(courseId)))

  // 教师看不到发布记录入口不在这里断言；查询课程状态与写保护
  const row = await queryOne<{ status: string }>(`SELECT status FROM courses WHERE id = $1`, [courseId])
  assert.equal(row?.status, 'published')
  await assert.rejects(
    () => requireOwnedCourse(teacher, courseId),
    isHttpError('course_published', 409),
  )
})

test('结构性改动转待重签：发布被拒 approval_stale，重签后放行', { skip }, async () => {
  await resetTestDatabase()
  const { courseId, operator } = await seedCourse('结构课')
  await seedReadySection(courseId, READY_BODY)
  const fp = await currentFingerprint(courseId)
  await signOff(operator, courseId, { fingerprint: fp })

  // 新增带 [[unit:]] 锚的事实段 → structural 指纹变化
  const structuralBody = [READY_BODY, '', `见 [[unit:${UNIT_ID}|原片演示]]。`].join('\n')
  await textbookRepo.saveSectionBody({ courseId, sectionId: '1-1', dslVersion: 2, body: structuralBody })
  const stale = await inspectCourseIntegrity(courseId)
  assert.equal(stale.readiness.ready, true)
  assert.equal(stale.readiness.approval, 'stale')

  await assert.rejects(
    () => publishCourse(operator, courseId, { fingerprint: stale.fullFingerprint }),
    isHttpError('approval_stale', 409),
  )
  assert.equal((await inspectCourseIntegrity(courseId)).readiness.approval, 'stale')

  const resigned = await signOff(operator, courseId, { fingerprint: stale.fullFingerprint })
  assert.equal(resigned.readiness.approval, 'signed')
  const published = await publishCourse(operator, courseId, {
    fingerprint: stale.fullFingerprint,
  })
  assert.equal(published.status, 'published')
})

test('未签批发布被拒 approval_required；重复发布被拒 course_already_published', { skip }, async () => {
  await resetTestDatabase()
  const { courseId, operator, student } = await seedCourse('未签批课')
  await seedReadySection(courseId, READY_BODY)
  const fp = await currentFingerprint(courseId)

  await assert.rejects(
    () => publishCourse(operator, courseId, { fingerprint: fp }),
    isHttpError('approval_required', 409),
  )
  assert.ok(!(await studentCourseIds(student)).includes(courseId))

  await signOff(operator, courseId, { fingerprint: fp })
  await publishCourse(operator, courseId, { fingerprint: fp })
  assert.ok((await studentCourseIds(student)).includes(courseId))

  await assert.rejects(
    () => publishCourse(operator, courseId, { fingerprint: fp }),
    isHttpError('course_already_published', 409),
  )
})

test('下线：未发布被拒；下线后学员目录不可见、签批释放保留可直接再发布', { skip }, async () => {
  await resetTestDatabase()
  const { courseId, operator, student } = await seedCourse('下线课')
  await seedReadySection(courseId, READY_BODY)

  await assert.rejects(
    () => unpublishCourse(operator, courseId),
    isHttpError('course_not_published', 409),
  )

  const fp = await currentFingerprint(courseId)
  await signOff(operator, courseId, { fingerprint: fp })
  await publishCourse(operator, courseId, { fingerprint: fp })
  assert.ok((await studentCourseIds(student)).includes(courseId))

  const unpublished = await unpublishCourse(operator, courseId)
  assert.equal(unpublished.status, 'draft')
  assert.equal(unpublished.publication.action, 'unpublish')
  assert.equal(unpublished.readiness.approval, 'signed')
  assert.ok(!(await studentCourseIds(student)).includes(courseId))

  const detail = await getPublishCourseDetail(operator, courseId)
  assert.deepEqual(
    detail.approvals.length,
    1,
  )
  assert.deepEqual(
    detail.publications.map((record) => record.action),
    ['unpublish', 'publish'],
  )

  // 内容未变，签批仍有效，可直接再发布
  const republished = await publishCourse(operator, courseId, { fingerprint: fp })
  assert.equal(republished.status, 'published')
  assert.ok((await studentCourseIds(student)).includes(courseId))
})

test('发布后写保护：改名 / 删除 / 生产写入口 409 course_published，下线后恢复', { skip }, async () => {
  await resetTestDatabase()
  const { courseId, teacher, operator } = await seedCourse('写保护课')
  await seedReadySection(courseId, READY_BODY)
  const fp = await currentFingerprint(courseId)
  await signOff(operator, courseId, { fingerprint: fp })
  await publishCourse(operator, courseId, { fingerprint: fp })

  await assert.rejects(
    () => requireOwnedCourse(teacher, courseId),
    isHttpError('course_published', 409),
  )
  await assert.rejects(
    () => renameCourse(teacher, courseId, '偷偷改名'),
    isHttpError('course_published', 409),
  )
  await assert.rejects(() => deleteCourse(teacher, courseId), isHttpError('course_published', 409))
  const stillThere = await queryOne<{ title: string }>(`SELECT title FROM courses WHERE id = $1`, [
    courseId,
  ])
  assert.equal(stillThere?.title, '写保护课')

  await unpublishCourse(operator, courseId)
  const renamed = await renameCourse(teacher, courseId, '下线后改名')
  assert.equal(renamed.title, '下线后改名')
  await requireOwnedCourse(teacher, courseId)
})

test('制作运行中发布被拒 course_not_ready', { skip }, async () => {
  await resetTestDatabase()
  const { courseId, operator } = await seedCourse('运行中课')
  await seedReadySection(courseId, READY_BODY)
  const fp = await currentFingerprint(courseId)
  await signOff(operator, courseId, { fingerprint: fp })

  await query(`UPDATE sections SET run_status = 'running' WHERE course_id = $1`, [courseId])
  await assert.rejects(
    () => publishCourse(operator, courseId, { fingerprint: fp }),
    isHttpError('course_not_ready', 409),
  )
  await query(`UPDATE sections SET run_status = 'complete' WHERE course_id = $1`, [courseId])
  const published = await publishCourse(operator, courseId, { fingerprint: fp })
  assert.equal(published.status, 'published')
})

test('发布接口角色限制：producer 调队列 / 详情 / 发布 / 下线 / 签批均 403', { skip }, async () => {
  await resetTestDatabase()
  const { courseId, teacher } = await seedCourse('权限课')
  await seedReadySection(courseId, READY_BODY)
  const fp = await currentFingerprint(courseId)

  for (const call of [
    () => listPublishQueue(teacher),
    () => getPublishCourseDetail(teacher, courseId),
    () => signOff(teacher, courseId, { fingerprint: fp }),
    () => publishCourse(teacher, courseId, { fingerprint: fp }),
    () => unpublishCourse(teacher, courseId),
  ]) {
    await assert.rejects(call, (err: unknown) => err instanceof HttpError && err.status === 403)
  }
})
