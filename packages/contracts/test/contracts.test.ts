import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  healthResponse,
  loginRequest,
  loginResponse,
  registerRequest,
  sessionUser,
  accountView,
  accountPhone,
  createAccountRequest,
  updateAccountRequest,
  errorCode,
  createCourseRequest,
  errorBody,
  isWorkbenchRole,
  courseSummaryView,
  courseCoverUploadResponse,
  studentCourseSummary,
  courseThemeId,
  courseThemeIds,
  COURSE_THEMES,
  outlineNodeView,
  planAckResponse,
  productionWorkspaceView,
  submitPlanInputRequest,
  processingStep,
  processingSteps,
} from '../src/index'

test('healthResponse 契约', () => {
  assert.equal(healthResponse.parse({ ok: true }).ok, true)
})

test('loginRequest 只认非空用户名与口令', () => {
  assert.equal(loginRequest.safeParse({ username: 'laoshi', password: 'x' }).success, true)
  assert.equal(loginRequest.safeParse({ username: '', password: 'x' }).success, false)
  assert.equal(loginRequest.safeParse({ username: 'laoshi', password: '' }).success, false)
})

test('createAccountRequest 拒弱口令与非法用户名', () => {
  const ok = { username: 'laoshi', password: 'correct-horse', role: 'producer' as const }
  assert.equal(createAccountRequest.safeParse(ok).success, true)
  assert.equal(createAccountRequest.safeParse({ ...ok, password: 'short' }).success, false)
  assert.equal(createAccountRequest.safeParse({ ...ok, username: 'A b' }).success, false)
  assert.equal(createAccountRequest.safeParse({ ...ok, role: 'root' }).success, false)
})

test('accountPhone：11 位大陆手机号，trim 后校验', () => {
  assert.equal(accountPhone.parse(' 13800138000 '), '13800138000')
  assert.equal(accountPhone.safeParse('13800138000').success, true)
  assert.equal(accountPhone.safeParse('12800138000').success, false)
  assert.equal(accountPhone.safeParse('1380013800').success, false)
  assert.equal(accountPhone.safeParse('138001380001').success, false)
  assert.equal(accountPhone.safeParse('1380013800a').success, false)
  const ok = { username: 'xiaoming', password: 'correct-horse', role: 'student' as const }
  assert.equal(createAccountRequest.safeParse({ ...ok, phone: '13800138000' }).success, true)
  assert.equal(createAccountRequest.safeParse({ ...ok, phone: '123' }).success, false)
  assert.equal(createAccountRequest.safeParse(ok).success, true)
})

test('updateAccountRequest：仅 phone 也通过（可清空），至少改一项', () => {
  assert.equal(updateAccountRequest.safeParse({ phone: '13800138000' }).success, true)
  assert.equal(updateAccountRequest.safeParse({ phone: null }).success, true)
  assert.equal(updateAccountRequest.safeParse({ phone: '123' }).success, false)
  assert.equal(updateAccountRequest.safeParse({}).success, false)
})

test('错误码包含账号未授权（设备授权页）', () => {
  assert.equal(errorCode.parse('account_not_authorized'), 'account_not_authorized')
})

test('createCourseRequest 拒空标题', () => {
  assert.equal(createCourseRequest.safeParse({ title: '总论卷' }).success, true)
  assert.equal(createCourseRequest.safeParse({ title: '' }).success, false)
})

test('submitPlanInputRequest：人工目录可留空（由 Agent 代拟），课程目标必填', () => {
  assert.equal(submitPlanInputRequest.safeParse({ goal: '学会看盘', outlineText: '' }).success, true)
  assert.equal(submitPlanInputRequest.safeParse({ goal: '学会看盘' }).success, false)
  assert.equal(submitPlanInputRequest.safeParse({ goal: '', outlineText: '' }).success, false)
})

test('错误体只带首个问题（firstIssue），不带错误数组', () => {
  const parsed = errorBody.parse({
    error: { code: 'invalid_request', message: '参数不合法', firstIssue: { path: 'title', message: '课程名称必填' } },
  })
  assert.equal(parsed.error.firstIssue?.path, 'title')
  assert.equal('errors' in parsed.error, false)
})

test('学员角色不可进入生产工作台', () => {
  assert.equal(isWorkbenchRole('student'), false)
  assert.equal(isWorkbenchRole('producer'), true)
  assert.equal(isWorkbenchRole('operator'), true)
  assert.equal(isWorkbenchRole('admin'), true)
})

test('加工阶段序列与 arch/05 §3.7 一致（管线会写入的阶段都得在契约里）', () => {
  // 漏掉 transcode / understand 时，管线写进 process_step 的值会让素材列表的
  // 响应契约校验失败——教师端只看到一句「参数不合法」。
  assert.deepEqual(
    [...processingSteps],
    ['uploaded', 'audio', 'transcribe', 'transcode', 'frames', 'understand', 'index', 'done'],
  )
  for (const step of processingSteps) {
    assert.equal(processingStep.parse(step), step)
  }
})

test('productionWorkspaceView：大纲页签的树源（outline）缺省为空数组；总体进度百分比封顶', () => {
  const base = {
    courseId: 'crs_0123456789abcdef',
    sections: [],
    completed: 0,
    total: 0,
    pct: 0,
  }
  // 老响应没有 outline 字段也能过（.default([])）——没有目录树的课回退平铺。
  assert.deepEqual(productionWorkspaceView.parse(base).outline, [])
  const workspace = productionWorkspaceView.parse({
    ...base,
    outline: [
      { id: 'n1', title: '第一章 什么是趋势', level: 1, parentId: null },
      { id: 'n2', title: '1. 趋势的定义', level: 2, parentId: 'n1' },
    ],
  })
  assert.equal(workspace.outline[1]?.parentId, 'n1')
  assert.equal(
    outlineNodeView.safeParse({ id: 'n3', title: '三级节点', level: 3, parentId: 'n2' }).success,
    false,
  )
  // 百分比越界即坏数据（前端进度条直接崩）
  assert.equal(productionWorkspaceView.safeParse({ ...base, pct: 101 }).success, false)
})


test('courseSummaryView 带大纲确认位（planAcked）与主题色；ack 响应形状', () => {
  const base = {
    id: 'crs_0123456789abcdef',
    title: '总论卷',
    status: 'draft',
    ownerId: 'usr_0123456789abcdef',
    theme: 'classic',
    coverUrl: null,
    coursewareFormat: 'dsl',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    assetCount: 1,
    readyAssetCount: 1,
    planStatus: 'draft',
    planVersion: 1,
    chapterCount: 2,
    lessonCount: 6,
    sectionCount: 0,
    doneSectionCount: 0,
  }
  // 缺 planAcked 不能过（必填——课程页的三态分流靠它，静默缺省会走错页面）。
  assert.equal(courseSummaryView.safeParse(base).success, false)
  const parsed = courseSummaryView.parse({ ...base, planAcked: false })
  assert.equal(parsed.planAcked, false)
  assert.equal(parsed.theme, 'classic')
  assert.equal(planAckResponse.parse({ acked: true }).acked, true)
})

test('courseThemeId 六预置：未知主题拒绝；COURSE_THEMES 与枚举对齐', () => {
  assert.equal(courseThemeId.safeParse('classic').success, true)
  assert.equal(courseThemeId.safeParse('rose').success, true)
  assert.equal(courseThemeId.safeParse('rainbow').success, false)
  assert.deepEqual(
    COURSE_THEMES.map((theme) => theme.id),
    [...courseThemeIds],
  )
  assert.equal(new Set(COURSE_THEMES.map((theme) => theme.id)).size, COURSE_THEMES.length)
})

test('registerRequest：3–32 位小写字母开头用户名 + ≥8 位口令，deviceLabel 可选', () => {
  assert.equal(registerRequest.safeParse({ username: 'xiaoming', password: 'correct-horse' }).success, true)
  assert.equal(
    registerRequest.safeParse({ username: 'xiaoming', password: 'correct-horse', deviceLabel: '我的 Mac' })
      .success,
    true,
  )
  assert.equal(registerRequest.safeParse({ username: 'Xiaoming', password: 'correct-horse' }).success, false)
  assert.equal(registerRequest.safeParse({ username: '1ming', password: 'correct-horse' }).success, false)
  assert.equal(registerRequest.safeParse({ username: 'xiaoming', password: 'short' }).success, false)
})

test('loginRequest 可带 deviceLabel；sessionUser 的 courseAccess 可缺省（兼容未升级云端）；loginResponse 的 grant 可选', () => {
  assert.equal(
    loginRequest.safeParse({ username: 'laoshi', password: 'x', deviceLabel: '我的 Mac' }).success,
    true,
  )
  const user = {
    id: 'usr_0123456789abcdef',
    username: 'laoshi',
    role: 'student' as const,
    displayName: null,
    courseAccess: false,
  }
  assert.equal(sessionUser.safeParse(user).success, true)
  assert.equal(sessionUser.safeParse({ ...user, courseAccess: undefined }).success, true)
  assert.equal(sessionUser.safeParse({ ...user, courseAccess: 'yes' }).success, false)
  const base = { token: 't', expiresAt: '2026-01-01T00:00:00Z', user }
  assert.equal(loginResponse.safeParse(base).success, true)
  assert.equal(
    loginResponse.safeParse({
      ...base,
      grant: { deviceId: 'd', accessToken: 'a', refreshToken: 'r', expiresAt: 'x' },
    }).success,
    true,
  )
})

test('accountView 带 courseAccess；updateAccountRequest 支持仅 courseAccess', () => {
  assert.equal(updateAccountRequest.safeParse({ courseAccess: true }).success, true)
  assert.equal(updateAccountRequest.safeParse({ courseAccess: false }).success, true)
  assert.equal(updateAccountRequest.safeParse({ courseAccess: 'yes' }).success, false)
  const account = {
    id: 'usr_0123456789abcdef',
    username: 's',
    role: 'student',
    status: 'active',
    displayName: null,
    phone: null,
    courseAccess: false,
    createdAt: '2026-01-01T00:00:00Z',
  }
  assert.equal(accountView.safeParse(account).success, true)
  assert.equal(accountView.safeParse({ ...account, courseAccess: undefined }).success, false)
})

test('课程封面：courseView 必带 coverUrl（可空）；上传响应与学员目录 coverUrl 可选', () => {
  const course = {
    id: 'crs_0123456789abcdef',
    title: '总论卷',
    status: 'draft',
    ownerId: 'usr_0123456789abcdef',
    theme: 'classic',
    coverUrl: '/v1/media/covers/crs_0123456789abcdef?exp=1&sig=a',
    coursewareFormat: 'dsl',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  }
  assert.equal(courseCoverUploadResponse.parse({ course }).course.coverUrl, course.coverUrl)
  assert.equal(courseCoverUploadResponse.safeParse({ course: { ...course, coverUrl: undefined } }).success, false)

  const summary = {
    id: 'crs_0123456789abcdef',
    title: '总论卷',
    overview: null,
    sectionCount: 2,
    completedSectionCount: 1,
    progress: 50,
    updatedAt: '2026-01-01T00:00:00Z',
  }
  assert.equal(studentCourseSummary.safeParse(summary).success, true)
  assert.equal(studentCourseSummary.safeParse({ ...summary, coverUrl: null }).success, true)
  assert.equal(studentCourseSummary.safeParse({ ...summary, coverUrl: '/v1/media/covers/crs_1?exp=1&sig=a' }).success, true)
  assert.equal(studentCourseSummary.safeParse({ ...summary, coverUrl: '' }).success, false)
})
