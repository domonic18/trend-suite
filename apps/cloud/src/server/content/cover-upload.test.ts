import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resetTestDatabase, testDatabaseUrl } from '@/server/lib/test-db'
import { createAccount } from '@/server/accounts/service'
import { createCourse, deleteCourse, removeCourseCover, uploadCourseCover } from '@/server/content/service'
import { HttpError } from '@/server/lib/http'
import { getMediaStore } from '@/server/pipeline/store'
import { GET as serveCover } from '@/app/api/v1/media/covers/[courseId]/route'

/**
 * 课程封面（教师端需求 T1）：raw 字节上传 ≤5MB，魔数定类型；媒体路由验签后按
 * 落盘扩展名回 content-type；删课顺带清理封面对象。
 */

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0])

const url = testDatabaseUrl()
if (url) process.env.DATABASE_URL = url
const skip = url ? false : '未配置 TEST_DATABASE_URL'
process.env.CREDENTIAL_ENCRYPTION_KEY = randomBytes(32).toString('base64url')
process.env.MEDIA_STORAGE = 'local'
process.env.MEDIA_LOCAL_DIR = join(tmpdir(), `trend-suite-cover-${randomBytes(4).toString('hex')}`)
process.env.MEDIA_UPLOAD_SECRET = 'test-secret-for-cover-signing'

async function seedCourse(name: string) {
  const teacher = await createAccount({
    username: `cv-${randomBytes(4).toString('hex')}`,
    password: 'correct-horse',
    role: 'producer',
    displayName: '封面老师',
  })
  const course = await createCourse(teacher.id, name)
  return {
    actor: {
      id: teacher.id,
      username: teacher.username,
      role: teacher.role,
      displayName: teacher.displayName,
      courseAccess: teacher.courseAccess,
    },
    courseId: course.id,
  }
}

test('uploadCourseCover：空 400、超 5MB 413、非图片 422 且不动已有封面', { skip }, async () => {
  await resetTestDatabase()
  const { actor, courseId } = await seedCourse('校验课')
  const uploaded = await uploadCourseCover(actor, courseId, PNG)
  assert.ok(uploaded.coverUrl)

  const reject = async (bytes: Uint8Array, status: number, pattern: RegExp) => {
    try {
      await uploadCourseCover(actor, courseId, bytes)
      assert.fail('应当拒绝')
    } catch (err) {
      assert.ok(err instanceof HttpError)
      assert.equal(err.status, status, (err as Error).message)
      assert.match(err.message, pattern)
    }
  }
  await reject(new TextEncoder().encode('GIF89a....'), 422, /PNG \/ JPEG \/ WebP/)
  await reject(new Uint8Array(5 * 1024 * 1024 + 1), 413, /5MB/)
  await reject(new Uint8Array(0), 400, /为空/)
  // 拒绝不留痕：原封面字节仍在
  assert.deepEqual(await getMediaStore().getBytes(`covers/${courseId}/cover.png`), PNG)
})

test('封面媒体路由：无签 403、有签回图与 content-type、无封面或不存在 404', { skip }, async () => {
  await resetTestDatabase()
  const { actor, courseId } = await seedCourse('路由课')
  const uploaded = await uploadCourseCover(actor, courseId, PNG)

  const ok = await serveCover(new Request(`http://localhost${uploaded.coverUrl!}`), {
    params: Promise.resolve({ courseId }),
  })
  assert.equal(ok.status, 200)
  assert.equal(ok.headers.get('content-type'), 'image/png')
  assert.deepEqual(new Uint8Array(await ok.arrayBuffer()), PNG)

  const noSig = await serveCover(new Request(`http://localhost/v1/media/covers/${courseId}`), {
    params: Promise.resolve({ courseId }),
  })
  assert.equal(noSig.status, 403)

  // 换 JPEG：content-type 跟着落盘扩展名走
  const jpeg = await uploadCourseCover(actor, courseId, JPEG)
  const okJpeg = await serveCover(new Request(`http://localhost${jpeg.coverUrl!}`), {
    params: Promise.resolve({ courseId }),
  })
  assert.equal(okJpeg.status, 200)
  assert.equal(okJpeg.headers.get('content-type'), 'image/jpeg')

  // 移除封面后带有效签名也是 404
  await removeCourseCover(actor, courseId)
  const expiresAt = Date.now() + 60_000
  const sigFor = (id: string) =>
    createHmac('sha256', process.env.MEDIA_UPLOAD_SECRET!)
      .update(['cover', id, String(expiresAt)].join('\n'))
      .digest('hex')
  const removed = await serveCover(
    new Request(`http://localhost/v1/media/covers/${courseId}?exp=${expiresAt}&sig=${sigFor(courseId)}`),
    { params: Promise.resolve({ courseId }) },
  )
  assert.equal(removed.status, 404)

  const ghost = 'crs_0000000000000000'
  const missing = await serveCover(
    new Request(`http://localhost/v1/media/covers/${ghost}?exp=${expiresAt}&sig=${sigFor(ghost)}`),
    { params: Promise.resolve({ courseId: ghost }) },
  )
  assert.equal(missing.status, 404)
})

test('删除课程顺带清理封面对象前缀', { skip }, async () => {
  await resetTestDatabase()
  const { actor, courseId } = await seedCourse('清理课')
  await uploadCourseCover(actor, courseId, PNG)
  assert.notEqual(await getMediaStore().getBytes(`covers/${courseId}/cover.png`), null)

  await deleteCourse(actor, courseId)
  assert.equal(await getMediaStore().getBytes(`covers/${courseId}/cover.png`), null)
})
