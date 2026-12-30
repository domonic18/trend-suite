import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { after, before, test } from 'node:test'
import { figureKind, studentAskStreamEvent, type StudentAskStreamEvent } from '@trend-suite/contracts'
import { listFigures } from '@/server/content/textbook/repo'
import { toFigureView } from '@/server/content/textbook/section-content'
import { db, query, queryOne } from '@/server/lib/db'
import { resetTestDatabase, testDatabaseUrl } from '@/server/lib/test-db'
import { createAccount, registerStudent, startSession, updateAccount } from '@/server/accounts/service'
import { HttpError } from '@/server/lib/http'
import { createCourse } from '@/server/content/service'
import { createModelEntry, updateTaskBinding } from '@/server/models/service'
import { newId } from '@/server/lib/ids'
import {
  approveDeviceCode,
  getBillingSummary,
  getStudentCourseOutline,
  getStudentSection,
  listStudentCourses,
  pollDeviceGrant,
  refreshDeviceGrant,
  reportStudentProgress,
  requireDeviceUser,
  requireEntitledDeviceUser,
  revokeDevice,
  startDeviceAuthorization,
} from './service'
import { askStudentQuestion, askStudentQuestionStream, retrieveEvidence } from './qa'
import { EVIDENCE_HIT_THRESHOLD, selectEvidence } from './rank'
import * as repo from './repo'

const url = testDatabaseUrl()
if (url) process.env.DATABASE_URL = url
process.env.MEDIA_UPLOAD_SECRET = process.env.MEDIA_UPLOAD_SECRET ?? 'test-hls-secret-key-0123456789abcdef'
process.env.CREDENTIAL_ENCRYPTION_KEY = process.env.CREDENTIAL_ENCRYPTION_KEY ?? randomBytes(32).toString('base64url')
const skip = url ? false : '未配置 TEST_DATABASE_URL'

type Grant = { deviceId: string; accessToken: string; refreshToken: string; expiresAt: string }

type PollBody = { status?: string; grant?: Grant | undefined }

let studentId = ''
let producerId = ''
let courseId = ''
let unitId = ''
let libraryUnitId = ''
let widgetId = ''
const grantByUser = new Map<string, Grant>()

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** 轮询最小间隔 1s：slow_down 时等待后重试，直到拿到非 slow_down 状态。 */
async function pollUntil(deviceCode: string): Promise<PollBody> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const body = await pollJson(deviceCode)
    if (body.status !== 'slow_down') return body
    await sleep(1100)
  }
  throw new Error('轮询一直 slow_down')
}

function deviceReq(path: string, grant: { deviceId: string; accessToken: string }): Request {
  return new Request(`http://student.test${path}`, {
    headers: {
      authorization: `Bearer ${grant.accessToken}`,
      'x-device-id': grant.deviceId,
    },
  })
}

async function pollJson(deviceCode: string): Promise<PollBody> {
  const res = await pollDeviceGrant(deviceCode)
  return res.json()
}

before(async () => {
  if (!url) return
  await resetTestDatabase()
  const student = await createAccount({
    username: 'stu_zhang',
    password: 'Passw0rd!stu',
    role: 'student',
    displayName: '学员小张',
  })
  const producer = await createAccount({
    username: 'stu_producer',
    password: 'Passw0rd!pro',
    role: 'producer',
  })
  studentId = student.id
  producerId = producer.id

  const course = await createCourse(producerId, '趋势的阻尼运动（云端测试）')
  courseId = course.id
  await query("UPDATE courses SET status = 'published' WHERE id = $1", [courseId])

  // 素材 + 证据单元（HLS 就绪）
  const assetId = newId('mediaAsset')
  await query(
    `INSERT INTO media_assets (id, course_id, original_name, status, hls_path, video_ok)
     VALUES ($1, $2, 'lecture.mp4', 'ready', 'hls/$1/index.m3u8', true)`,
    [assetId, courseId],
  )
  unitId = newId('sourceUnit')
  await query(
    `INSERT INTO source_units (id, course_id, asset_id, start_ms, end_ms, text)
     VALUES ($1, $2, $3, 8000, 60000, '趋势是高低点同向抬高的持续过程，回撤力度逐次衰减。')`,
    [unitId, courseId, assetId],
  )

  // 素材库独立上传的素材（course_id 空），建课时经 plan_asset_ids 挂接本课
  const libraryAssetId = newId('mediaAsset')
  await query(
    `INSERT INTO media_assets (id, status, hls_path, video_ok, original_name)
     VALUES ($1, 'ready', 'hls/$1/index.m3u8', true, 'library.mp4')`,
    [libraryAssetId],
  )
  libraryUnitId = newId('sourceUnit')
  await query(
    `INSERT INTO source_units (id, course_id, asset_id, start_ms, end_ms, text)
     VALUES ($1, NULL, $2, 20000, 40000, '仓位管理与止损纪律决定长期收益，分散配置降低回撤。')`,
    [libraryUnitId, libraryAssetId],
  )
  await query('UPDATE courses SET plan_asset_ids = ARRAY[$1] WHERE id = $2', [libraryAssetId, courseId])

  // 两节：1-1 完整（正文引用证据单元），1-2 占位未完成（学员不可见）。
  // sort_order 是批准播种写的课程全局 0 起排序键（生产口径），不是节号。
  await query(
    `INSERT INTO sections (id, course_id, section_id, title, sort_order, status, body, body_status, dsl_version)
     VALUES ($1, $2, '1-1', '趋势的定义', 0, 'complete', $3, 'none', 2)`,
    [
      newId('section'),
      courseId,
      `# 趋势的定义\n\n见 [[unit:${unitId}|原片 00:08]] 与 [[unit:${libraryUnitId}|原片 00:20]]。`,
    ],
  )
  await query(
    `INSERT INTO sections (id, course_id, section_id, title, sort_order, status)
     VALUES ($1, $2, '1-2', '阻尼运动的节奏', 1, 'pending')`,
    [newId('section'), courseId],
  )

  // 已批准方案骨架（章/节树）
  await query(
    `INSERT INTO course_plans (id, course_id, version, status, skeleton, concept_map, glossary, section_plan, created_by)
     VALUES ($1, $2, 1, 'approved', $3, '{}', '{}', '{}', $4)`,
    [
      newId('plan'),
      courseId,
      JSON.stringify({
        nodes: [
          { id: 'ch1', title: '第一章 · 看结构', level: 1, parentId: null, matchScore: null, matchStatus: 'low_match', sourceUnitIds: [] },
          { id: '1-1', title: '趋势的定义', level: 2, parentId: 'ch1', matchScore: 1, matchStatus: 'ok', sourceUnitIds: [unitId] },
          { id: '1-2', title: '阻尼运动的节奏', level: 2, parentId: 'ch1', matchScore: 0.5, matchStatus: 'ok', sourceUnitIds: [] },
        ],
      }),
      producerId,
    ],
  )

  // 课件：节 1-1 挂一份 mcq-quiz（含程序证明）；再挂一份 spec 非法的存量脏数据（应被跳过）
  widgetId = newId('widget')
  await query(
    `INSERT INTO widget_specs (id, course_id, section_id, type, spec_version, spec)
     VALUES ($1, $2, '1-1', 'mcq-quiz', 1, $3)`,
    [
      widgetId,
      courseId,
      JSON.stringify({
        type: 'mcq-quiz',
        specVersion: 1,
        citations: [unitId],
        assertions: {},
        question: '判断趋势延续的首要依据是什么？',
        options: [
          { id: 'a', label: '高点与低点依次抬升', explain: '结构高低点同步抬升，方向向上' },
          { id: 'b', label: '单根 K 线涨跌', explain: '单根 K 线不构成方向证据' },
        ],
        answerId: 'a',
        conceptRefs: ['趋势'],
      }),
    ],
  )
  await query(
    `INSERT INTO widget_validations (widget_id, assertion, status, detail)
     VALUES ($1, 'answerUnique', 'pass', '答案唯一'), ($1, 'termsInConcepts', 'pass', '术语一致')`,
    [widgetId],
  )
  await query(
    `INSERT INTO widget_specs (id, course_id, section_id, type, spec_version, spec)
     VALUES ($1, $2, '1-1', 'checklist', 1, $3)`,
    [newId('widget'), courseId, JSON.stringify({ type: 'checklist' })],
  )

  // 赠额：注册即赠（S1 未定数量，测试给 20）
  await repo.insertLedgerEntry({
    id: 'led_seed_grant',
    userId: studentId,
    delta: 20,
    reason: 'signup_grant',
    summary: '注册赠额（测试）',
  })
})

after(async () => {
  if (url) await db().end()
})

test('设备码授权全流程：发起→批准→换发 grant→me 语义→刷新轮换→登出吊销', { skip }, async () => {
  const startRes = await startDeviceAuthorization(
    new Request('http://student.test/v1/auth/device/code', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ deviceLabel: '测试机' }),
    }),
    '测试机',
  )
  const started = await startRes.json()
  assert.match(started.userCode, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/)
  assert.equal(started.interval, 1)

  // 轮询：pending（首轮之后立即再轮会 slow_down，属契约行为）
  const pending = await pollJson(started.deviceCode)
  assert.equal(pending.status, 'pending')

  // 授权页批准（核对账号口令）
  const form = new FormData()
  form.set('user_code', started.userCode)
  form.set('username', 'stu_zhang')
  form.set('password', 'Passw0rd!stu')
  const approveRes = await approveDeviceCode(
    new Request('http://student.test/v1/auth/device/approve', { method: 'POST', body: form }),
    { user_code: started.userCode, username: 'stu_zhang', password: 'Passw0rd!stu' },
  )
  assert.equal(approveRes.status, 200)

  // 批准后一次性换发 grant；再次轮询码已 used → expired 语义
  const approved = await pollUntil(started.deviceCode)
  assert.equal(approved.status, 'approved')
  assert.ok(approved.grant)
  const approvedGrant: Grant = approved.grant
  assert.ok(approvedGrant.accessToken)
  assert.ok(approvedGrant.refreshToken)
  grantByUser.set('stu', approvedGrant)
  const again = await pollUntil(started.deviceCode)
  assert.equal(again.status, 'expired')

  // 设备请求鉴权：Bearer + x-device-id
  const identity = await requireDeviceUser(deviceReq('/v1/catalog/courses', approvedGrant))
  assert.equal(identity.user.id, studentId)
  assert.equal(identity.user.role, 'student')

  // 设备不匹配 → 403 device_mismatch
  await assert.rejects(
    requireDeviceUser(
      new Request('http://student.test/x', {
        headers: {
          authorization: `Bearer ${approvedGrant.accessToken}`,
          'x-device-id': 'dev_wrong',
        },
      }),
    ),
    (err: unknown) => {
      assert.equal((err as { code?: string }).code, 'device_mismatch')
      return true
    },
  )

  // 刷新：旧 refresh 立即作废，重放返回 401 auth_expired 语义
  const refreshed = await (
    await refreshDeviceGrant(
      new Request('http://student.test/v1/auth/refresh', {
        headers: { 'x-device-id': approvedGrant.deviceId },
      }),
      approvedGrant.refreshToken,
    )
  ).json()
  assert.ok(refreshed.grant.accessToken !== approvedGrant.accessToken)
  await assert.rejects(
    refreshDeviceGrant(
      new Request('http://student.test/v1/auth/refresh', {
        headers: { 'x-device-id': approvedGrant.deviceId },
      }),
      approvedGrant.refreshToken,
    ),
    (err: unknown) => {
      assert.equal((err as { code?: string }).code, 'auth_expired')
      return true
    },
  )

  // 登出：吊销后旧 access 不可用
  await revokeDevice(deviceReq('/v1/auth/revoke', refreshed.grant))
  await assert.rejects(requireDeviceUser(deviceReq('/v1/catalog/courses', refreshed.grant)))
})

test('课程目录：只列已发布课程；节视图只读 complete 且带片段卡', { skip }, async () => {
  const grant = grantByUser.get('stu')!
  const listRes = await listStudentCourses(await requireDeviceUser(deviceReq('/v1/catalog/courses', grant)))
  const list = await listRes.json()
  assert.equal(list.courses.length, 1)
  assert.equal(list.courses[0].id, courseId)
  assert.equal(list.courses[0].sectionCount, 1, '只统计 complete 节')
  assert.equal(list.courses[0].progress, 0)

  // 目录：章/节树（不含正文），未完成节也在目录里但阅读时被拦
  const outlineRes = await getStudentCourseOutline(
    await requireDeviceUser(deviceReq('/v1/catalog/courses/x', grant)),
    courseId,
  )
  const outline = (await outlineRes.json()).course
  assert.equal(outline.chapters.length, 1)
  assert.equal(outline.chapters[0].sections.length, 2)
  assert.equal(outline.chapters[0].sections[0].id, '1-1')

  // 节视图：正文 + 片段卡（playable = HLS 就绪）
  const sectionRes = await getStudentSection(
    await requireDeviceUser(deviceReq('/v1/catalog/sections/1-1', grant)),
    '1-1',
    courseId,
  )
  const section = (await sectionRes.json()).section
  assert.equal(section.title, '趋势的定义')
  // 节号与目录同源：章内顺序 1 起（生产事故——sort_order 为 0 时曾把排序键直接下发 → 契约 400）
  assert.equal(section.order, 1)
  assert.equal(section.order, outline.chapters[0].sections[0].order)
  assert.equal(outline.chapters[0].sections[0].order, 1)
  assert.match(section.body, new RegExp(unitId))
  assert.equal(section.clips.length, 2, '本课与 plan_asset_ids 挂接素材的单元都算片段')
  assert.deepEqual(
    section.clips.map((clip: { segmentId: string }) => clip.segmentId).sort(),
    [unitId, libraryUnitId].sort(),
  )
  assert.ok(section.clips.every((clip: { playable: boolean }) => clip.playable === true))

  // 课件：下发本节合法 spec + 断言证明（只记程序证明，无作答字段）；非法 spec 跳过
  assert.equal(section.widgets.length, 1)
  assert.equal(section.widgets[0].id, widgetId)
  assert.equal(section.widgets[0].type, 'mcq-quiz')
  assert.equal(section.widgets[0].code, null)
  assert.equal(section.widgets[0].version, 1)
  assert.equal(section.widgets[0].spec.answerId, 'a')
  assert.deepEqual(section.widgets[0].citations, [unitId])
  assert.deepEqual(
    section.widgets[0].assertions.map((proof: { name: string; status: string }) => [proof.name, proof.status]),
    [
      ['answerUnique', 'pass'],
      ['termsInConcepts', 'pass'],
    ],
  )

  // 未完成节 → 404（学员不可见）
  await assert.rejects(
    getStudentSection(
      await requireDeviceUser(deviceReq('/v1/catalog/sections/1-2', grant)),
      '1-2',
      courseId,
    ),
    (err: unknown) => {
      assert.equal((err as { code?: string }).code, 'not_found')
      return true
    },
  )
})

type FigureSeed = { assetId?: string; frameId?: string; sec?: number; path?: string; svg?: string }

test('节图示：五类图示投影一致且均满足学员视图契约（表驱动，契约新增图示类型须补表）', { skip }, async () => {
  const grant = grantByUser.get('stu')!
  const figCourse = await createCourse(producerId, '图示回归课')
  await query("UPDATE courses SET status = 'published' WHERE id = $1", [figCourse.id])
  await query(
    `INSERT INTO sections (id, course_id, section_id, title, sort_order, status, body, body_status, dsl_version)
     VALUES ($1, $2, 'n1', '带图示的节', 0, 'complete', '# 带图示的节\n\n正文。', 'none', 2)`,
    [newId('section'), figCourse.id],
  )
  const kindSpecs: Record<(typeof figureKind.options)[number], FigureSeed> = {
    keyframe: { assetId: 'ast_x', frameId: 'frame-1', sec: 30 },
    diagram: { svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' },
    svg: { svg: '<svg xmlns="http://www.w3.org/2000/svg"><rect /></svg>' },
    generated: { path: 'figures/fig_gen/gen.jpg' },
    uploaded: { path: 'figures/fig_up/up.png' },
  }
  assert.deepEqual(Object.keys(kindSpecs).sort(), [...figureKind.options].sort(), '图示类型表须覆盖契约全部 kind')
  for (const [kind, extra] of Object.entries(kindSpecs)) {
    await query(
      `INSERT INTO figures (id, course_id, section_id, kind, caption, asset_id, frame_id, sec, path, svg)
       VALUES ($1, $2, 'n1', $3, $4, $5, $6, $7, $8, $9)`,
      [
        newId('figure'),
        figCourse.id,
        kind,
        `图示-${kind}`,
        extra.assetId ?? null,
        extra.frameId ?? null,
        extra.sec ?? null,
        extra.path ?? null,
        extra.svg ?? null,
      ],
    )
  }
  const res = await getStudentSection(
    await requireDeviceUser(deviceReq('/v1/catalog/sections/n1', grant)),
    'n1',
    figCourse.id,
  )
  assert.equal(res.status, 200)
  const section = (await res.json()).section
  // 读侧与预览唯一投影同源：同一批图示行的学员视图 = toFigureView 派生（签名间歇不同，路径须一致）
  const rows = await listFigures(figCourse.id, 'n1')
  const previewById = new Map(rows.map((row) => [row.id, toFigureView(row)]))
  const unsignedPath = (url: string | null) => (url === null ? null : url.split('?')[0])
  assert.equal(section.figures.length, rows.length)
  for (const figure of section.figures as Array<{ id: string; url: string | null; svg: string | null; alt: string; caption: string }>) {
    const preview = previewById.get(figure.id)
    assert.ok(preview, `学员图示 ${figure.id} 必有预览行`)
    assert.equal(unsignedPath(figure.url), unsignedPath(preview.url))
    assert.equal(figure.url === null, preview.url === null)
    assert.equal(
      figure.svg,
      preview.kind === 'diagram' || preview.kind === 'svg' ? preview.svg : null,
    )
    assert.equal(figure.alt, preview.caption)
    assert.equal(figure.caption, preview.caption)
  }
  const byAlt = new Map(
    (section.figures as Array<{ alt: string; url: string | null; svg: string | null }>).map((f) => [f.alt, f]),
  )
  assert.match(byAlt.get('图示-keyframe')?.url ?? '', /^\/v1\/media\/frames\/ast_x\/frame-1\?exp=\d+&sig=[0-9a-f]+$/)
  assert.equal(byAlt.get('图示-keyframe')?.svg, null)
  assert.equal(byAlt.get('图示-diagram')?.url, null)
  assert.match(byAlt.get('图示-diagram')?.svg ?? '', /^<svg/)
  assert.equal(byAlt.get('图示-svg')?.url, null)
  assert.match(byAlt.get('图示-svg')?.svg ?? '', /^<svg/)
  for (const kind of ['generated', 'uploaded'] as const) {
    const figure = byAlt.get(`图示-${kind}`)
    assert.equal(figure?.svg, null)
    assert.match(figure?.url ?? '', /^\/v1\/media\/figures\/fig_[0-9a-f]{16}\?exp=\d+&sig=[0-9a-f]+$/)
  }
})

test('节序号：无已批准方案骨架的课程回退课程全局 sort_order + 1（恒 ≥ 1）', { skip }, async () => {
  const grant = grantByUser.get('stu')!
  const bare = await createCourse(producerId, '无骨架课程（序号回退）')
  await query("UPDATE courses SET status = 'published' WHERE id = $1", [bare.id])
  await query(
    `INSERT INTO sections (id, course_id, section_id, title, sort_order, status, body, body_status, dsl_version)
     VALUES ($1, $2, 'n7', '回退序号节', 3, 'complete', '# 回退序号节\n\n正文。', 'none', 2)`,
    [newId('section'), bare.id],
  )
  const res = await getStudentSection(
    await requireDeviceUser(deviceReq('/v1/catalog/sections/n7', grant)),
    'n7',
    bare.id,
  )
  const section = (await res.json()).section
  assert.equal(section.order, 4)

  // 骨架里找不到的节（节在骨架批准后又被手工加进来）也走同一回退
  await query(
    `INSERT INTO sections (id, course_id, section_id, title, sort_order, status, body, body_status, dsl_version)
     VALUES ($1, $2, 'n8', '骨架外补的节', 0, 'complete', '# 骨架外补的节\n\n正文。', 'none', 2)`,
    [newId('section'), courseId],
  )
  const extra = await getStudentSection(
    await requireDeviceUser(deviceReq('/v1/catalog/sections/n8', grant)),
    'n8',
    courseId,
  )
  assert.equal((await extra.json()).section.order, 1)
})

test('播放签发：窗内成功、越窗 409、片段不属于本节 404', { skip }, async () => {
  const grant = grantByUser.get('stu')!
  const identity = await requireDeviceUser(deviceReq('/v1/catalog/sections/1-1/playback', grant))
  const { createSectionPlayback } = await import('./service')

  const ok = await (
    await createSectionPlayback(identity, '1-1', { courseId, segmentId: unitId })
  ).json()
  assert.match(ok.playback.url, new RegExp(`/v1/media/hls/`))
  assert.equal(ok.playback.fromMs, 8000)

  await assert.rejects(
    createSectionPlayback(identity, '1-1', { courseId, segmentId: unitId, fromMs: 0, toMs: 5000 }),
    (err: unknown) => {
      assert.equal((err as { code?: string }).code, 'playback_window_invalid')
      return true
    },
  )
  await assert.rejects(
    createSectionPlayback(identity, '1-1', { courseId, segmentId: 'su_ffffffffffffffff' }),
    (err: unknown) => {
      assert.equal((err as { code?: string }).code, 'segment_not_found')
      return true
    },
  )
})

test('学习进度：幂等上报、时长取最大、完成不回退', { skip }, async () => {
  const grant = grantByUser.get('stu')!
  const identity = await requireDeviceUser(deviceReq('/v1/catalog/progress', grant))
  const first = await (
    await reportStudentProgress(identity, { courseId, sectionId: '1-1', positionMs: 5000 })
  ).json()
  assert.equal(first.progress.positionMs, 5000)
  assert.equal(first.progress.completed, false)

  const second = await (
    await reportStudentProgress(identity, { courseId, sectionId: '1-1', positionMs: 20000 })
  ).json()
  assert.equal(second.progress.positionMs, 20000, '时长取最大')
  assert.equal(second.progress.completed, true, '≥15s 记完成')

  const third = await (
    await reportStudentProgress(identity, { courseId, sectionId: '1-1', positionMs: 3000 })
  ).json()
  assert.equal(third.progress.positionMs, 20000, '位置不回退')
  assert.equal(third.progress.completed, true, '完成不回退')
})

test('额度：账本余额与流水；问答额度预检不足返回 quota_exhausted', { skip }, async () => {
  const grant = grantByUser.get('stu')!
  const identity = await requireDeviceUser(deviceReq('/v1/billing/summary', grant))
  const summary = await (await getBillingSummary(identity)).json()
  assert.equal(summary.balance, 20)
  assert.equal(summary.ledger[0].reason, 'signup_grant')
  assert.equal(summary.rechargeUrl, null)

  // 预检不足：耗尽额度后不再扣减（ledger 只有赠额一行）
  await repo.insertLedgerEntry({ id: 'led_drain', userId: studentId, delta: -20, reason: 'test_drain' })
  await assert.rejects(
    askStudentQuestion(identity, {
      question: '任何内容',
      idempotencyKey: 'qa-drain-test-01',
    }),
    (err: unknown) => {
      assert.equal((err as { code?: string }).code, 'quota_exhausted')
      return true
    },
  )
})

test('问答：空召回不扣费给最近知识点；命中但未配模型 → 503 不扣费；幂等重放', { skip }, async () => {
  const grant = grantByUser.get('stu')!
  // 补回额度（上个用例耗尽了）
  await repo.insertLedgerEntry({ id: 'led_refill', userId: studentId, delta: 20, reason: 'test_refill' })
  const identity = await requireDeviceUser(deviceReq('/v1/qa/ask', grant))

  // 空召回：明确 not_covered + 最近知识点（仅标题）
  const miss = await (
    await askStudentQuestion(identity, {
      question: '量子力学的波函数是什么',
      idempotencyKey: 'qa-miss-00000001',
    })
  ).json()
  assert.equal(miss.outcome, 'not_covered')
  assert.equal(miss.usage.charged, 0)
  assert.equal(miss.usage.balance, 20)
  assert.ok(miss.nearest.length >= 1)
  assert.ok(miss.nearest.length <= 5)
  assert.ok(miss.nearest.every((topic: { title: string }) => typeof topic.title === 'string' && topic.title !== ''))
  assert.ok(
    miss.nearest.some((topic: { sectionId: string }) => topic.sectionId === '1-1'),
    '最近知识点应包含已发布节标题',
  )

  // 命中检索但未配置问答模型：503 model_not_configured，不扣费
  await assert.rejects(
    askStudentQuestion(identity, {
      question: '趋势的高低点怎么看',
      idempotencyKey: 'qa-hit-000000001',
    }),
    (err: unknown) => {
      assert.equal((err as { code?: string }).code, 'model_not_configured')
      return true
    },
  )
  // 带课程范围：plan_asset_ids 挂接素材的单元（course_id 为空）仍可命中
  await assert.rejects(
    askStudentQuestion(identity, {
      question: '仓位管理和止损纪律怎么看',
      idempotencyKey: 'qa-hit-plan-0001',
      context: { courseId, sectionId: '1-1', sectionTitle: '趋势的定义' },
    }),
    (err: unknown) => {
      assert.equal((err as { code?: string }).code, 'model_not_configured')
      return true
    },
  )
  const afterFail = await (await getBillingSummary(identity)).json()
  assert.equal(afterFail.balance, 20, '失败不扣费')

  // 幂等重放：同键返回同一 requestId，不重复记录
  const replay = await (
    await askStudentQuestion(identity, {
      question: '量子力学的波函数是什么',
      idempotencyKey: 'qa-miss-00000001',
    })
  ).json()
  assert.equal(replay.requestId, miss.requestId)
  const rows = await query(
    'SELECT count(*)::int AS n FROM qa_requests WHERE user_id = $1 AND idempotency_key = $2',
    [studentId, 'qa-miss-00000001'],
  )
  assert.equal(rows[0]?.n, 1)
  // 隐私：不存问题原文
  const stored = await queryOne<{ question_hash: string }>(
    'SELECT question_hash FROM qa_requests WHERE user_id = $1 AND idempotency_key = $2',
    [studentId, 'qa-miss-00000001'],
  )
  assert.match(stored?.question_hash ?? '', /^[0-9a-f]{64}$/)
})

test('检索去噪与近邻扩展：条件一/二/三入选引用（弱命中邻句补齐），闲话段与无关问题不入', { skip }, async () => {
  const retrievalCourse = await createCourse(producerId, '有效跌破M60的三个条件（检索回归）')
  await query("UPDATE courses SET status = 'published' WHERE id = $1", [retrievalCourse.id])
  const assetId = newId('mediaAsset')
  await query(
    `INSERT INTO media_assets (id, course_id, original_name, status, hls_path, video_ok)
     VALUES ($1, $2, 'm60.mp4', 'ready', 'hls/$1/index.m3u8', true)`,
    [assetId, retrievalCourse.id],
  )
  const clips: Array<[number, number, string]> = [
    [2_240, 55_200, '今天先聊一聊大盘的整体节奏。'],
    [55_200, 109_900, '有效跌破M60具有三个条件。第一个条件，收盘价收在M60下方。'],
    [109_900, 164_100, '第二个条件，要有量能的配合，放量破位更真实，缩量也可以。'],
    [164_100, 298_600, '成交量有不同周期不同品种的差异，这里展开讲一段闲话，与均线无关。'],
    [298_600, 386_200, '第三个条件，有效跌破M60需连续三日站稳下方。'],
  ]
  const clipIds: string[] = []
  for (const [startMs, endMs, text] of clips) {
    const id = newId('sourceUnit')
    clipIds.push(id)
    await query(
      `INSERT INTO source_units (id, course_id, asset_id, start_ms, end_ms, text)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, retrievalCourse.id, assetId, startMs, endMs, text],
    )
  }
  await query(
    `INSERT INTO sections (id, course_id, section_id, title, sort_order, status, body, body_status, dsl_version)
     VALUES ($1, $2, 'm60', '有效跌破M60的三个条件', 0, 'complete', $3, 'none', 2)`,
    [
      newId('section'),
      retrievalCourse.id,
      `# 有效跌破M60的三个条件\n\n${clipIds.map((id) => `[[unit:${id}|原片]]`).join(' ')}`,
    ],
  )

  const ranked = await retrieveEvidence('请用要点回答，并保留引用编号：有效跌破M60的三个条件是什么？', {
    courseId: retrievalCourse.id,
  })
  const picked = selectEvidence(ranked)
  const selectedIds = new Set(picked.map((item) => item.id))
  for (const index of [1, 2, 4]) {
    assert.ok(selectedIds.has(clipIds[index]!), `clip #${index} 应入选引用`)
  }
  assert.ok(!selectedIds.has(clipIds[0]!), '开场闲话不入选')
  assert.ok(!selectedIds.has(clipIds[3]!), '零分词闲话段不入选')
  assert.deepEqual(
    picked.map((item) => item.id),
    [clipIds[1], clipIds[2], clipIds[4]],
    '按阅读顺序输出',
  )

  const unrelated = await retrieveEvidence('量子力学的波函数是什么', { courseId: retrievalCourse.id })
  assert.ok((unrelated[0]?.score ?? 0) < EVIDENCE_HIT_THRESHOLD)
})

async function readStreamEvents(res: Response): Promise<StudentAskStreamEvent[]> {
  assert.equal(res.status, 200)
  assert.match(res.headers.get('content-type') ?? '', /^text\/event-stream/)
  const text = await res.text()
  const events: StudentAskStreamEvent[] = []
  for (const frame of text.split('\n\n')) {
    const line = frame.trim()
    if (!line.startsWith('data:')) continue
    events.push(studentAskStreamEvent.parse(JSON.parse(line.slice(5).trim())))
  }
  return events
}

function anthropicStreamSse(): string {
  return [
    'data: {"type":"message_start","message":{"usage":{"input_tokens":12}}}',
    '',
    'data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking","thinking":"先想"}}',
    '',
    'data: {"type":"content_block_delta","index":0,"delta":{"type":"text","text":"趋势是高低点"}}',
    '',
    'data: {"type":"content_block_delta","index":0,"delta":{"type":"text","text":"同向抬高的持续过程 [1]。"}}',
    '',
    'data: {"type":"message_delta","usage":{"output_tokens":10},"delta":{"stop_reason":"end_turn"}}',
    '',
    'data: {"type":"message_stop"}',
    '',
    '',
  ].join('\n')
}

test('流式问答：SSE citations → delta → done，完成才扣费；幂等重放不重复扣费；空召回照给', { skip }, async () => {
  const grant = grantByUser.get('stu')!
  const identity = await requireDeviceUser(deviceReq('/v1/qa/ask/stream', grant))
  const model = await createModelEntry({
    name: '问答流式模型',
    purposes: ['llm'],
    provider: 'Test',
    protocol: 'anthropic',
    model: 'test-qa-stream',
    baseUrl: 'https://llm.example.com',
    apiKey: 'sk-test-key',
  })
  await updateTaskBinding({ task: 'student.qa', primaryModelId: model.id, backupModelId: null })

  const originalFetch = globalThis.fetch
  const calls: { url: string; body: Record<string, unknown> }[] = []
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), body: JSON.parse(String(init?.body)) as Record<string, unknown> })
    return new Response(anthropicStreamSse(), {
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
    })
  }) as typeof fetch
  try {
    const input = {
      question: '趋势的高低点怎么看',
      idempotencyKey: 'qa-stream-ok-0001',
      context: { courseId, sectionId: '1-1', sectionTitle: '趋势的定义' },
    }
    const events = await readStreamEvents(await askStudentQuestionStream(identity, input))
    assert.deepEqual(
      events.map((event) => event.type),
      ['citations', 'delta', 'delta', 'done'],
    )
    const first = events[0]!
    if (first.type === 'citations') {
      assert.equal(first.citations[0]?.segmentId, unitId)
      assert.equal(first.citations[0]?.number, 1)
    }
    const streamed = events
      .filter((event): event is Extract<StudentAskStreamEvent, { type: 'delta' }> => event.type === 'delta')
      .map((event) => event.text)
      .join('')
    assert.equal(streamed, '趋势是高低点同向抬高的持续过程 [1]。')
    const last = events[events.length - 1]!
    if (last.type === 'done') {
      assert.equal(last.response.outcome, 'answered')
      assert.equal(last.response.answer, streamed)
      assert.equal(last.response.usage.charged, 1)
      assert.equal(last.response.usage.balance, 19)
      assert.equal(last.response.citations[0]?.segmentId, unitId)
    } else {
      assert.fail('末事件应为 done')
    }
    assert.equal(calls.length, 1)
    assert.equal(calls[0]?.url, 'https://llm.example.com/v1/messages')
    assert.ok(!("response_format" in (calls[0]?.body ?? {})), '流式纯文本不带 JSON 模式')

    // 幂等重放：同键返回同一结果（citations + 整段 delta + done），不重复调模型/扣费。
    const replay = await readStreamEvents(await askStudentQuestionStream(identity, input))
    assert.deepEqual(
      replay.map((event) => event.type),
      ['citations', 'delta', 'done'],
    )
    assert.equal(calls.length, 1, '重放不调模型')
    const ledger = await query<{ delta: number; idempotency_key: string }>(
      "SELECT delta, idempotency_key FROM quota_ledger WHERE user_id = $1 AND reason = 'student_qa'",
      [studentId],
    )
    assert.equal(ledger.length, 1)
    assert.equal(ledger[0]?.delta, -1)
    assert.match(ledger[0]?.idempotency_key ?? '', /^qa:qa_/)

    // 流式空召回：不调模型、不扣费、最近知识点照给。
    const miss = await readStreamEvents(
      await askStudentQuestionStream(identity, {
        question: '量子力学的波函数是什么',
        idempotencyKey: 'qa-stream-miss-01',
      }),
    )
    assert.deepEqual(
      miss.map((event) => event.type),
      ['done'],
    )
    const missDone = miss[0]!
    if (missDone.type === 'done') {
      assert.equal(missDone.response.outcome, 'not_covered')
      assert.equal(missDone.response.usage.charged, 0)
      assert.equal(missDone.response.usage.balance, 19)
      assert.ok(missDone.response.nearest.length >= 1)
    }
    assert.equal(calls.length, 1, '空召回不调模型')
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('流式问答：生成失败发 error 事件、不扣费、不落 qa_requests', { skip }, async () => {
  const grant = grantByUser.get('stu')!
  const identity = await requireDeviceUser(deviceReq('/v1/qa/ask/stream', grant))
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => new Response('upstream boom', { status: 500 })) as typeof fetch
  try {
    const events = await readStreamEvents(
      await askStudentQuestionStream(identity, {
        question: '趋势的高低点怎么看',
        idempotencyKey: 'qa-stream-err-01',
        context: { courseId, sectionId: '1-1', sectionTitle: '趋势的定义' },
      }),
    )
    assert.deepEqual(
      events.map((event) => event.type),
      ['citations', 'error'],
    )
    const errorEvent = events[1]!
    if (errorEvent.type === 'error') {
      assert.equal(errorEvent.code, 'llm_upstream')
      assert.ok(errorEvent.message.length > 0)
    }
    const summary = await (await getBillingSummary(identity)).json()
    assert.equal(summary.balance, 19, '流内失败不扣费')
    const rows = await query('SELECT count(*)::int AS n FROM qa_requests WHERE idempotency_key = $1', [
      'qa-stream-err-01',
    ])
    assert.equal(rows[0]?.n, 0)
    const run = await query<{ status: string; summary: string | null }>(
      "SELECT status, summary FROM ai_runs WHERE task_key = 'student.qa' ORDER BY created_at DESC LIMIT 1",
    )
    assert.equal(run[0]?.status, 'failed')
    assert.match(run[0]?.summary ?? '', /llm_upstream/)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('流式问答：客户端断开中止上游，不落库不扣费', { skip }, async () => {
  const grant = grantByUser.get('stu')!
  const identity = await requireDeviceUser(deviceReq('/v1/qa/ask/stream', grant))
  const originalFetch = globalThis.fetch
  let upstreamAborted = false
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const encoder = new TextEncoder()
    let streamController!: ReadableStreamDefaultController<Uint8Array>
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        streamController = controller
        controller.enqueue(
          encoder.encode(
            'data: {"type":"content_block_delta","index":0,"delta":{"type":"text","text":"第一片"}}\n\n',
          ),
        )
      },
    })
    init?.signal?.addEventListener('abort', () => {
      upstreamAborted = true
      streamController.error(new DOMException('Aborted', 'AbortError'))
    })
    return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } })
  }) as typeof fetch
  try {
    const controller = new AbortController()
    const res = await askStudentQuestionStream(
      identity,
      {
        question: '趋势的高低点怎么看',
        idempotencyKey: 'qa-stream-abort-01',
        context: { courseId, sectionId: '1-1', sectionTitle: '趋势的定义' },
      },
      controller.signal,
    )
    const reader = res.body!.getReader()
    const decoder = new TextDecoder()
    let text = ''
    while (!text.includes('"type":"delta"')) {
      const { value, done } = await reader.read()
      if (done) break
      text += decoder.decode(value, { stream: true })
    }
    controller.abort()
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      text += decoder.decode(value, { stream: true })
    }
    assert.ok(text.includes('"type":"citations"'))
    assert.ok(text.includes('"type":"delta"'))
    assert.ok(!text.includes('"type":"done"'), '断开后不看 done')
    assert.ok(!text.includes('"type":"error"'), '断开不报错误事件')
    assert.equal(upstreamAborted, true, '客户端断开即中止上游')
    const summary = await (await getBillingSummary(identity)).json()
    assert.equal(summary.balance, 19, '断开不扣费')
    const rows = await query('SELECT count(*)::int AS n FROM qa_requests WHERE idempotency_key = $1', [
      'qa-stream-abort-01',
    ])
    assert.equal(rows[0]?.n, 0)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test('检索阶梯：旧模板问法本节命中；本节未命中放宽到全课（引用跨节）；全课未命中用本节教材兜底作答计 1 次', { skip }, async () => {
  const grant = grantByUser.get('stu')!
  const identity = await requireDeviceUser(deviceReq('/v1/qa/ask/stream', grant))
  const originalFetch = globalThis.fetch
  const calls: { body: Record<string, unknown> }[] = []
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ body: JSON.parse(String(init?.body)) as Record<string, unknown> })
    return new Response(anthropicStreamSse(), {
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
    })
  }) as typeof fetch
  const bodyText = (index: number): string => JSON.stringify(calls[index]?.body ?? {})
  try {
    // 第二节补全：正文引用一段只属于它的证据单元（全课档才有、本节 1-1 没有）。
    const [asset] = await query<{ id: string }>('SELECT id FROM media_assets WHERE course_id = $1 LIMIT 1', [
      courseId,
    ])
    const dampingUnitId = newId('sourceUnit')
    await query(
      `INSERT INTO source_units (id, course_id, asset_id, start_ms, end_ms, text)
       VALUES ($1, $2, $3, 70000, 95000, '阻尼运动是能量逐波衰减的过程，每一波推动都比前一波弱。')`,
      [dampingUnitId, courseId, asset!.id],
    )
    await query(
      `UPDATE sections SET status = 'complete', body = $2, body_status = 'none', dsl_version = 2
       WHERE course_id = $1 AND section_id = '1-2'`,
      [courseId, `# 阻尼运动的节奏\n\n[[unit:${dampingUnitId}|原片 01:10]]`],
    )

    // ① 旧版插件的预填模板（节标题拼进问题文本）+ 节上下文：规范化后本节命中，不再误判未覆盖。
    const templated = await readStreamEvents(
      await askStudentQuestionStream(identity, {
        question: '关于这一节《趋势的定义》：\n趋势的高低点怎么看',
        idempotencyKey: 'qa-cascade-section-01',
        context: { courseId, sectionId: '1-1', sectionTitle: '趋势的定义' },
      }),
    )
    assert.deepEqual(
      templated.map((event) => event.type),
      ['citations', 'delta', 'delta', 'done'],
    )
    const templatedFirst = templated[0]!
    if (templatedFirst.type === 'citations') assert.equal(templatedFirst.citations[0]?.segmentId, unitId)
    const templatedDone = templated[templated.length - 1]!
    if (templatedDone.type === 'done') {
      assert.equal(templatedDone.response.outcome, 'answered')
      assert.equal(templatedDone.response.usage.charged, 1)
      assert.equal(templatedDone.response.usage.balance, 18)
    }
    assert.ok(bodyText(0).includes('关于这一节《趋势的定义》'), '生成仍拿学员原文（含格式化要求）')
    assert.ok(bodyText(0).includes('趋势是高低点同向抬高的持续过程'), '命中片段进 grounding')

    // ② 本节无命中 → 放宽到全课：引用落在第二节，教材正文也取第二节的。
    const widened = await readStreamEvents(
      await askStudentQuestionStream(identity, {
        question: '阻尼运动里能量是怎么衰减的',
        idempotencyKey: 'qa-cascade-course-01',
        context: { courseId, sectionId: '1-1', sectionTitle: '趋势的定义' },
      }),
    )
    const widenedFirst = widened[0]!
    if (widenedFirst.type === 'citations') {
      assert.equal(widenedFirst.citations[0]?.segmentId, dampingUnitId)
      assert.equal(widenedFirst.citations[0]?.sectionId, '1-2', '引用可跨节')
    }
    const widenedDone = widened[widened.length - 1]!
    if (widenedDone.type === 'done') {
      assert.equal(widenedDone.response.outcome, 'answered')
      assert.equal(widenedDone.response.usage.charged, 1)
      assert.equal(widenedDone.response.usage.balance, 17)
    }
    assert.ok(bodyText(1).includes('《阻尼运动的节奏》'), '教材正文取引用所在节')

    // ③ 本节与全课都无命中（泛问零词条）→ 本节教材兜底作答：无编号引用，成功同样计 1 次。
    const fallback = await readStreamEvents(
      await askStudentQuestionStream(identity, {
        question: '请讲解本节要点',
        idempotencyKey: 'qa-cascade-fallback-1',
        context: { courseId, sectionId: '1-1', sectionTitle: '趋势的定义' },
      }),
    )
    assert.deepEqual(
      fallback.map((event) => event.type),
      ['citations', 'delta', 'delta', 'done'],
    )
    const fallbackFirst = fallback[0]!
    if (fallbackFirst.type === 'citations') assert.deepEqual(fallbackFirst.citations, [])
    const fallbackDone = fallback[fallback.length - 1]!
    if (fallbackDone.type === 'done') {
      assert.equal(fallbackDone.response.outcome, 'answered')
      assert.equal(fallbackDone.response.usage.charged, 1)
      assert.equal(fallbackDone.response.usage.balance, 16)
    }
    assert.ok(bodyText(2).includes('《趋势的定义》'), '兜底资料面是本节教材全文')
    assert.ok(!bodyText(2).includes('趋势是高低点同向抬高的持续过程'), '无命中不给字幕片段（无可标注编号）')

    // ④ 节上下文不可读（节不存在）且全课无命中 → 课程未覆盖，0 扣费。
    const uncovered = await readStreamEvents(
      await askStudentQuestionStream(identity, {
        question: '量子力学的波函数是什么',
        idempotencyKey: 'qa-cascade-uncover-1',
        context: { courseId, sectionId: '9-9' },
      }),
    )
    assert.deepEqual(
      uncovered.map((event) => event.type),
      ['done'],
    )
    const uncoveredDone = uncovered[0]!
    if (uncoveredDone.type === 'done') {
      assert.equal(uncoveredDone.response.outcome, 'not_covered')
      assert.equal(uncoveredDone.response.usage.charged, 0)
      assert.equal(uncoveredDone.response.usage.balance, 16)
    }
    assert.equal(calls.length, 3, '未覆盖不调模型')
  } finally {
    globalThis.fetch = originalFetch
  }
})

async function newDeviceCodeForTest(): Promise<{ deviceCode: string; userCode: string }> {
  const deviceCode = `devcode_test_${randomBytes(8).toString('hex')}`
  const userCode = `TST-${randomBytes(2).toString('hex').toUpperCase()}`
  await repo.insertDeviceCode({
    deviceCode,
    userCode,
    expiresAt: new Date(Date.now() + 10 * 60 * 1000),
  })
  return { deviceCode, userCode }
}

test('未授权账号批准设备：禁用学员 / 非学员 → account_not_authorized；口令错仍报口令错误；路由返回 HTML 结果页', { skip }, async () => {
  const { HttpError } = await import('@/server/lib/http')
  const { POST: approveRoute } = await import('@/app/api/v1/auth/device/approve/route')

  const disabled = await createAccount({
    username: 'stu_disabled',
    password: 'Passw0rd!dis',
    role: 'student',
  })
  await query(`UPDATE users SET status = 'disabled' WHERE id = $1`, [disabled.id])

  const approveReq = (ip: string) =>
    new Request('http://student.test/v1/auth/device/approve', {
      method: 'POST',
      headers: { 'x-forwarded-for': ip },
    })

  // 禁用学员 + 正确口令 → account_not_authorized
  const code1 = await newDeviceCodeForTest()
  await assert.rejects(
    () =>
      approveDeviceCode(approveReq('10.9.0.1'), {
        user_code: code1.userCode,
        username: 'stu_disabled',
        password: 'Passw0rd!dis',
      }),
    (err: unknown) =>
      err instanceof HttpError &&
      err.code === 'account_not_authorized' &&
      err.status === 403 &&
      err.message === '账号未授权，请联系管理员',
  )
  assert.equal((await repo.findDeviceCode(code1.deviceCode))?.status, 'pending')

  // 禁用学员 + 错误口令 → 仍是口令错误（不暴露账号状态）
  await assert.rejects(
    () =>
      approveDeviceCode(approveReq('10.9.0.1'), {
        user_code: code1.userCode,
        username: 'stu_disabled',
        password: 'wrong-pass',
      }),
    (err: unknown) =>
      err instanceof HttpError && err.code === 'forbidden' && err.message === '用户名或口令不正确',
  )

  // 非学员（producer）+ 正确口令 → account_not_authorized
  const code2 = await newDeviceCodeForTest()
  await assert.rejects(
    () =>
      approveDeviceCode(approveReq('10.9.0.1'), {
        user_code: code2.userCode,
        username: 'stu_producer',
        password: 'Passw0rd!pro',
      }),
    (err: unknown) => err instanceof HttpError && err.code === 'account_not_authorized',
  )

  // 路由层：表单 POST 返回 HTML 403 结果页（表单无 JS，业务失败不返回 JSON）
  const form = new FormData()
  form.set('user_code', code2.userCode)
  form.set('username', 'stu_producer')
  form.set('password', 'Passw0rd!pro')
  const res = await approveRoute(
    new Request('http://student.test/v1/auth/device/approve', {
      method: 'POST',
      body: form,
      headers: { 'x-forwarded-for': '10.9.0.2' },
    }),
  )
  assert.equal(res.status, 403)
  assert.match(res.headers.get('content-type') ?? '', /text\/html/)
  const html = await res.text()
  assert.match(html, /授权失败/)
  assert.match(html, /账号未授权，请联系管理员/)
  assert.ok(html.includes(`/activate?user_code=${code2.userCode}`))
  assert.equal((await repo.findDeviceCode(code2.deviceCode))?.status, 'pending')

  // 路由层：口令错误同样返回 HTML 结果页（带回退链接）
  const form2 = new FormData()
  form2.set('user_code', code2.userCode)
  form2.set('username', 'stu_zhang')
  form2.set('password', 'not-the-password')
  const res2 = await approveRoute(
    new Request('http://student.test/v1/auth/device/approve', {
      method: 'POST',
      body: form2,
      headers: { 'x-forwarded-for': '10.9.0.2' },
    }),
  )
  assert.equal(res2.status, 403)
  assert.match(await res2.text(), /用户名或口令不正确/)
})

test('学习接口门禁：未开通学员 403 account_not_authorized；运营开通后放行；取消开通即刻拒绝；非学员不受门禁', { skip }, async () => {
  const admin = await createAccount({
    username: 'gate_admin',
    password: 'Passw0rd!adm',
    role: 'admin',
  })
  const adminActor = {
    id: admin.id,
    username: admin.username,
    role: admin.role,
    displayName: admin.displayName,
    courseAccess: admin.courseAccess,
  }

  // 自助注册学员：可登录拿 grant，但默认未开通
  const registered = await registerStudent({
    username: 'gate_stu',
    password: 'Passw0rd!stu',
    deviceLabel: '门禁机',
  })
  assert.equal(registered.user.courseAccess, false)
  assert.ok(registered.grant)
  const grant = registered.grant
  const identity = await requireDeviceUser(deviceReq('/v1/catalog/courses', grant))
  assert.equal(identity.user.courseAccess, false)
  await assert.rejects(
    () => requireEntitledDeviceUser(deviceReq('/v1/catalog/courses', grant)),
    (err: unknown) =>
      err instanceof HttpError && err.status === 403 && err.code === 'account_not_authorized',
  )

  // 运营开通课程权限：同一个 grant 立即放行（不吊销登录态）
  await updateAccount(adminActor, registered.user.id, { courseAccess: true })
  const entitled = await requireEntitledDeviceUser(deviceReq('/v1/catalog/courses', grant))
  assert.equal(entitled.user.id, registered.user.id)
  assert.equal(entitled.user.courseAccess, true)

  // 取消开通：同一 grant 立即被拒；web 会话仍在（不吊销登录态）
  await updateAccount(adminActor, registered.user.id, { courseAccess: false })
  await assert.rejects(
    () => requireEntitledDeviceUser(deviceReq('/v1/catalog/courses', grant)),
    (err: unknown) =>
      err instanceof HttpError && err.status === 403 && err.code === 'account_not_authorized',
  )

  // 非学员角色（教师）带 deviceLabel 登录 → grant，直接放行
  const producerLogin = await startSession('stu_producer', 'Passw0rd!pro', '内部验证机')
  assert.ok(producerLogin?.grant)
  const producerIdentity = await requireEntitledDeviceUser(
    deviceReq('/v1/catalog/courses', producerLogin.grant),
  )
  assert.equal(producerIdentity.user.courseAccess, true)
})
