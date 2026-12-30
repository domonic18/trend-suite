import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resetTestDatabase, testDatabaseUrl } from '@/server/lib/test-db'
import { createAccount } from '@/server/accounts/service'
import { createCourse } from '@/server/content/service'
import * as productionRepo from '@/server/production/repo'
import { HttpError } from '@/server/lib/http'
import { getMediaStore } from '@/server/pipeline/store'
import { GET as serveFigure } from '@/app/api/v1/media/figures/[figureId]/route'
import { sniffImageExt } from '@/server/lib/image-sniff'
import { uploadFigureImage } from './edit-service'
import * as repo from './repo'

/**
 * 图片上传（教师端需求 T17）：一步 raw-body PUT ≤5MB，魔数嗅探定类型（扩展名不可信），
 * 落 uploaded 行；同名自动加后缀；媒体路由按落盘扩展名回 content-type。
 */

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0])
const WEBP = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0x10, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0, 0])

test('sniffImageExt：按魔数识别 PNG / JPEG / WebP，其余 null', () => {
  assert.equal(sniffImageExt(PNG), 'png')
  assert.equal(sniffImageExt(JPEG), 'jpg')
  assert.equal(sniffImageExt(WEBP), 'webp')
  assert.equal(sniffImageExt(new TextEncoder().encode('<svg onload=alert(1)>')), null)
  assert.equal(sniffImageExt(Uint8Array.from([0x89, 0x50])), null)
})

const url = testDatabaseUrl()
if (url) process.env.DATABASE_URL = url
const skip = url ? false : '未配置 TEST_DATABASE_URL'
process.env.CREDENTIAL_ENCRYPTION_KEY = randomBytes(32).toString('base64url')
process.env.MEDIA_STORAGE = 'local'
process.env.MEDIA_LOCAL_DIR = join(tmpdir(), `trend-suite-upload-${randomBytes(4).toString('hex')}`)
process.env.MEDIA_UPLOAD_SECRET = 'test-secret-for-figure-signing'

async function seedCourse(name: string) {
  const teacher = await createAccount({
    username: `up-${randomBytes(4).toString('hex')}`,
    password: 'correct-horse',
    role: 'producer',
    displayName: '上传老师',
  })
  const course = await createCourse(teacher.id, name)
  await productionRepo.seedProduction(course.id, [{ sectionId: '1-1', title: '节 1-1', order: 1 }])
  await repo.saveSectionBody({ courseId: course.id, sectionId: '1-1', dslVersion: 2, body: '# 标题' })
  return {
    actor: { id: teacher.id, username: teacher.username, role: teacher.role, displayName: teacher.displayName, courseAccess: teacher.courseAccess },
    courseId: course.id,
  }
}

test('uploadFigureImage：三种魔数通过、文件落盘、同名加后缀、伪造扩展名拒、超限拒', { skip }, async () => {
  await resetTestDatabase()
  const { actor, courseId } = await seedCourse('上传课')

  const png = await uploadFigureImage(actor, courseId, '1-1', PNG, '截图.png')
  assert.equal(png.figure.kind, 'uploaded')
  assert.equal(png.figure.caption, '截图')
  assert.match(png.figure.url ?? '', new RegExp(`^/v1/media/figures/${png.figure.id}\\?exp=\\d+&sig=`))
  const row = (await repo.listFigures(courseId, '1-1'))[0]!
  assert.ok(row.path?.endsWith('/upload.png'))
  assert.ok(row.path?.startsWith('figures/'), 'path 列存对象键')
  assert.deepEqual(await getMediaStore().getBytes(row.path!), PNG)

  // 扩展名写 .png 但字节是 JPEG：按魔数落 .jpg；同名 → -2 后缀
  const sneaky = await uploadFigureImage(actor, courseId, '1-1', JPEG, '截图.png')
  assert.equal(sneaky.figure.caption, '截图-2')
  assert.ok((await repo.findFigureById(sneaky.figure.id))!.path?.endsWith('/upload.jpg'))
  const webp = await uploadFigureImage(actor, courseId, '1-1', WEBP, 'C:\\fakepath\\ logo.webp ')
  assert.equal(webp.figure.caption, 'logo')
  assert.ok((await repo.findFigureById(webp.figure.id))!.path?.endsWith('/upload.webp'))

  const reject = async (bytes: Uint8Array, status: number, pattern: RegExp) => {
    try {
      await uploadFigureImage(actor, courseId, '1-1', bytes, 'x.png')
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
  assert.equal((await repo.listFigures(courseId, '1-1')).length, 3)
})

test('媒体路由：generated / uploaded 有 path 即服务，content-type 按落盘扩展名', { skip }, async () => {
  await resetTestDatabase()
  const { actor, courseId } = await seedCourse('路由课')
  const uploaded = await uploadFigureImage(actor, courseId, '1-1', PNG, 'a.png')

  const ok = await serveFigure(new Request(`http://localhost${uploaded.figure.url!}`), {
    params: Promise.resolve({ figureId: uploaded.figure.id }),
  })
  assert.equal(ok.status, 200)
  assert.equal(ok.headers.get('content-type'), 'image/png')
  assert.deepEqual(new Uint8Array(await ok.arrayBuffer()), PNG)

  const noSig = await serveFigure(new Request(`http://localhost/v1/media/figures/${uploaded.figure.id}`), {
    params: Promise.resolve({ figureId: uploaded.figure.id }),
  })
  assert.equal(noSig.status, 403)

  const ghost = 'fig_0000000000000000'
  const expiresAt = Date.now() + 60_000
  const sig = createHmac('sha256', process.env.MEDIA_UPLOAD_SECRET!)
    .update(['figure', ghost, String(expiresAt)].join('\n'))
    .digest('hex')
  const missing = await serveFigure(new Request(`http://localhost/v1/media/figures/${ghost}?exp=${expiresAt}&sig=${sig}`), {
    params: Promise.resolve({ figureId: ghost }),
  })
  assert.equal(missing.status, 404)
})
