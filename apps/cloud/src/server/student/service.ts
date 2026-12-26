import 'server-only'
import { randomBytes, randomUUID } from 'node:crypto'
import { createHash } from 'node:crypto'
import {
  planSkeletonView,
  studentBillingEntry,
  studentBillingSummaryResponse,
  studentCourseListResponse,
  studentCourseOutlineResponse,
  studentDevicePollResponse,
  studentDeviceStartResponse,
  studentGrantResponse,
  studentLogoutResponse,
  studentProgressResponse,
  studentSectionResponse,
  studentPlaybackResponse,
  type SessionUser,
  type StudentCourseOutline,
  type StudentGrant,
  type StudentSection,
} from '@trend-suite/contracts'
import { findApprovedPlan } from '@/server/content/plans/repo'
import { signFigureUrl } from '@/server/content/textbook/figure-url'
import { loadSectionWidgets } from '@/server/content/textbook/section-content'
import { verifyPassword } from '@/server/lib/crypto'
import { query, queryOne } from '@/server/lib/db'
import {
  badRequest,
  conflict,
  forbidden,
  HttpError,
  notFound,
  tooManyRequests,
  unauthenticated,
} from '@/server/lib/http'
import { newId } from '@/server/lib/ids'
import { check, hit } from '@/server/lib/rate-limit'
import { findUserByUsername, type UserRow } from '@/server/accounts/repo'
import { signHlsPlaybackUrl } from '@/server/pipeline/processing/hls-url'
import * as repo from './repo'

/**
 * 学员端服务（arch/04 §3.2 三层鉴权之「插件 ↔ 云端」）：
 * 设备码授权换 grant、目录/节只读视图、按节播放签发、进度与额度账本。
 * 推理不在这一层——问答见 ./qa.ts。
 */

const DEVICE_CODE_TTL_MS = 10 * 60 * 1000
const ACCESS_TTL_MS = 60 * 60 * 1000
const REFRESH_TTL_MS = 30 * 24 * 60 * 60 * 1000
const POLL_INTERVAL_S = 1
/** 轮询最小间隔：客户端提前到达返回 slow_down，与契约一致。 */
const RATE_LIMIT_DEVICE_CODE_PER_MINUTE = 10
const RATE_LIMIT_DEVICE_APPROVE_PER_MINUTE = 10

// ---------------------------------------------------------------- 设备码授权

function clientIp(req: Request): string {
  const forwarded = req.headers.get('x-forwarded-for')
  return forwarded?.split(',').pop()?.trim() || 'unknown'
}

function firstForwardedValue(value: string | null): string | undefined {
  const first = value?.split(',')[0]?.trim()
  return first === undefined || first === '' ? undefined : first
}

/**
 * 设备授权链接必须指向用户浏览器能访问的公网 origin。反代后面的
 * `new URL(req.url)` 是容器内地址（如 https://localhost:3940），不能直接用。
 */
export function originOf(req: Request): string {
  const host =
    firstForwardedValue(req.headers.get('x-forwarded-host')) ??
    firstForwardedValue(req.headers.get('host'))
  if (host === undefined) return new URL(req.url).origin
  const proto =
    firstForwardedValue(req.headers.get('x-forwarded-proto')) ??
    new URL(req.url).protocol.replace(/:$/, '')
  return `${proto}://${host}`
}

/** 人工核对短码：去掉易混淆字符，4+4 分组。 */
function newUserCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const bytes = randomBytes(8)
  const chars = [...bytes].map((b) => alphabet[b % alphabet.length])
  return `${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}`
}

export async function startDeviceAuthorization(
  req: Request,
  _deviceLabel?: string,
): Promise<Response> {
  const key = `device-code|${clientIp(req)}`
  const verdict = check(key, RATE_LIMIT_DEVICE_CODE_PER_MINUTE, 60_000)
  if (!verdict.allowed) {
    throw tooManyRequests(`设备码申请过于频繁，请 ${verdict.retryAfterS} 秒后再试`)
  }

  const deviceCode = `devcode_${randomUUID()}`
  const userCode = newUserCode()
  await repo.insertDeviceCode({
    deviceCode,
    userCode,
    expiresAt: new Date(Date.now() + DEVICE_CODE_TTL_MS),
  })
  const origin = originOf(req)
  return Response.json(
    studentDeviceStartResponse.parse({
      deviceCode,
      userCode,
      verificationUri: `${origin}/activate`,
      verificationUriComplete: `${origin}/activate?user_code=${encodeURIComponent(userCode)}`,
      expiresIn: Math.floor(DEVICE_CODE_TTL_MS / 1000),
      interval: POLL_INTERVAL_S,
    }),
    { headers: { 'cache-control': 'no-store' } },
  )
}

/**
 * 授权页提交：核对账号口令后批准本次设备授权。
 * TODO(门户)：门户 SSG 上线后改为已登录 Web 会话批准，不再传口令。
 */
export async function approveDeviceCode(
  req: Request,
  input: Record<string, unknown>,
): Promise<Response> {
  const userCode = typeof input.user_code === 'string' ? input.user_code.trim().toUpperCase() : ''
  const username = typeof input.username === 'string' ? input.username.trim() : ''
  const password = typeof input.password === 'string' ? input.password : ''
  if (userCode === '' || username === '' || password === '') {
    throw badRequest('请填写授权码、用户名与口令')
  }
  const rlKey = `device-approve|${clientIp(req)}`
  const verdict = check(rlKey, RATE_LIMIT_DEVICE_APPROVE_PER_MINUTE, 60_000)
  if (!verdict.allowed) {
    throw tooManyRequests(`授权过于频繁，请 ${verdict.retryAfterS} 秒后再试`)
  }

  const user = await findUserByUsername(username)
  const ok = user !== null && user.status === 'active' && (await verifyPassword(password, user.password_hash))
  if (!ok) {
    hit(rlKey, RATE_LIMIT_DEVICE_APPROVE_PER_MINUTE, 60_000)
    throw forbidden('用户名或口令不正确')
  }
  const attempt = await repo.findDeviceCodeByUserCode(userCode)
  if (attempt === null) throw notFound('授权码不存在')
  if (attempt.expires_at.getTime() <= Date.now()) {
    await repo.markDeviceCode(attempt.device_code, 'expired')
    throw conflict('授权码已过期，请在客户端重新发起登录')
  }
  if (attempt.status !== 'pending') throw conflict('授权码已被使用或已失效')

  await repo.markDeviceCode(attempt.device_code, 'approved', user.id)
  return htmlPage('已批准', '设备授权成功，可以回到趋势伴学继续学习。')
}

function htmlPage(title: string, body: string): Response {
  return new Response(
    `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>${title}</title>` +
      `<body style="font-family:system-ui;max-width:480px;margin:60px auto;padding:24px;line-height:1.7">` +
      `<h1>${title}</h1><p>${body}</p></body></html>`,
    { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } },
  )
}

/** 事务边界：建设备 + access/refresh 两个令牌行，一次提交。 */
async function createGrant(userId: string, deviceLabel: string | null): Promise<StudentGrant> {
  const deviceId = `dev_${randomBytes(8).toString('hex')}`
  const accessToken = randomBytes(24).toString('base64url')
  const refreshToken = randomBytes(24).toString('base64url')
  const expiresAt = new Date(Date.now() + ACCESS_TTL_MS)
  const hashOf = (raw: string) => createHash('sha256').update(raw).digest('hex')

  await repo.insertDevice({ id: deviceId, userId, label: deviceLabel })
  await repo.insertSession({
    id: newId('session'),
    userId,
    tokenHash: hashOf(accessToken),
    kind: 'access',
    deviceId,
    expiresAt,
  })
  await repo.insertSession({
    id: newId('session'),
    userId,
    tokenHash: hashOf(refreshToken),
    kind: 'refresh',
    deviceId,
    expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
  })
  return {
    deviceId,
    accessToken,
    refreshToken,
    expiresAt: expiresAt.toISOString(),
  }
}

export async function pollDeviceGrant(
  deviceCode: string,
): Promise<Response> {
  const attempt = await repo.findDeviceCode(deviceCode)
  if (attempt === null) throw badRequest('登录码无效', { path: 'deviceCode', message: '登录码无效' })

  const now = Date.now()
  if (attempt.last_poll_at !== null && now - attempt.last_poll_at.getTime() < POLL_INTERVAL_S * 1000) {
    return Response.json(
      studentDevicePollResponse.parse({ status: 'slow_down', interval: POLL_INTERVAL_S + 1 }),
      { headers: { 'cache-control': 'no-store' } },
    )
  }
  await repo.touchDeviceCodePoll(deviceCode)

  let status = attempt.status
  if (attempt.expires_at.getTime() <= now && status === 'pending') {
    status = 'expired'
    await repo.markDeviceCode(deviceCode, 'expired')
  }
  if (status === 'pending') {
    return Response.json(
      studentDevicePollResponse.parse({ status: 'pending', interval: POLL_INTERVAL_S }),
      { headers: { 'cache-control': 'no-store' } },
    )
  }
  // used：grant 已一次性换发，重放按 expired 处理（客户端重新发起登录）。
  if (status === 'used') status = 'expired'
  if (status === 'denied' || status === 'expired') {
    return Response.json(
      studentDevicePollResponse.parse({ status }),
      { headers: { 'cache-control': 'no-store' } },
    )
  }
  // approved：一次性换发 grant，码即作废（防重放）。
  if (attempt.user_id === null) throw new HttpError(500, 'internal_error', '授权记录缺少用户')
  await repo.markDeviceCode(deviceCode, 'used')
  const grant = await createGrant(attempt.user_id, null)
  return Response.json(
    studentDevicePollResponse.parse({ status: 'approved', grant, interval: POLL_INTERVAL_S }),
    { headers: { 'cache-control': 'no-store' } },
  )
}

// ---------------------------------------------------------------- 设备请求鉴权

export type DeviceIdentity = { user: SessionUser; deviceId: string }

function hashToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex')
}

/**
 * Bearer + x-device-id 鉴权（arch/04 §3.2）：
 * 401 → 客户端用 refreshToken 轮换一次；403 device_mismatch → 不重试，提示重新登录。
 */
export async function requireDeviceUser(req: Request): Promise<DeviceIdentity> {
  const header = req.headers.get('authorization')
  const token = header?.startsWith('Bearer ') ? header.slice(7).trim() : ''
  const deviceId = req.headers.get('x-device-id')?.trim() ?? ''
  if (token === '' || deviceId === '') throw unauthenticated('请先登录')

  const session = await repo.findSessionByTokenHash(hashToken(token))
  if (
    session === null ||
    session.kind !== 'access' ||
    session.revoked_at !== null ||
    session.expires_at.getTime() <= Date.now()
  ) {
    throw unauthenticated('登录已失效，请重新授权')
  }
  if (session.device_id !== deviceId) {
    throw new HttpError(403, 'device_mismatch', '设备与登录凭据不匹配，请重新登录')
  }
  const device = await repo.findDeviceById(deviceId)
  if (device === null || device.status !== 'active' || device.user_id !== session.user_id) {
    throw new HttpError(403, 'device_mismatch', '设备已解绑，请重新登录')
  }
  const user = await queryOne<UserRow>(
    'SELECT id, username, password_hash, display_name, role, status, created_at FROM users WHERE id = $1',
    [session.user_id],
  )
  if (user === null || user.status !== 'active') throw unauthenticated('账号不可用，请重新登录')

  void repo.touchDevice(deviceId)
  return {
    user: {
      id: user.id,
      username: user.username,
      role: user.role as SessionUser['role'],
      displayName: user.display_name,
    },
    deviceId,
  }
}

/** 刷新：refreshToken 一次性轮换（旧 refresh 即作废，重放返回 401 auth_expired 语义）。 */
export async function refreshDeviceGrant(req: Request, refreshToken: string): Promise<Response> {
  const deviceId = req.headers.get('x-device-id')?.trim() ?? ''
  const session = await repo.findSessionByTokenHash(hashToken(refreshToken))
  if (
    session === null ||
    session.kind !== 'refresh' ||
    session.revoked_at !== null ||
    session.expires_at.getTime() <= Date.now() ||
    session.device_id !== deviceId
  ) {
    throw new HttpError(401, 'auth_expired', '登录已过期，请重新设备授权')
  }
  const device = await repo.findDeviceById(deviceId)
  if (device === null || device.status !== 'active') {
    throw new HttpError(403, 'device_mismatch', '设备已解绑，请重新登录')
  }
  await repo.revokeSessionByTokenHash(hashToken(refreshToken))
  const grant = await createGrant(session.user_id, device.label)
  return Response.json(studentGrantResponse.parse({ grant }), {
    headers: { 'cache-control': 'no-store' },
  })
}

export async function revokeDevice(req: Request): Promise<Response> {
  const identity = await requireDeviceUser(req)
  await repo.revokeDeviceSessions(identity.deviceId)
  await repo.revokeDevice(identity.deviceId)
  return Response.json(studentLogoutResponse.parse({ ok: true }), {
    headers: { 'cache-control': 'no-store' },
  })
}

// ---------------------------------------------------------------- 课程目录（只读、仅已发布）

type CourseRow = {
  id: string
  title: string
  status: string
  position: number
  created_at: Date
}

export async function listStudentCourses(identity: DeviceIdentity): Promise<Response> {
  const courses = await query<CourseRow>(
    "SELECT id, title, status, position, created_at FROM courses WHERE status = 'published' ORDER BY position ASC, created_at ASC",
  )
  const progressRows = await repo.progressOf(
    identity.user.id,
    courses.map((c) => c.id),
  )
  const completedByCourse = new Map<string, Set<string>>()
  for (const row of progressRows) {
    if (!row.completed) continue
    const set = completedByCourse.get(row.course_id) ?? new Set<string>()
    set.add(row.section_id)
    completedByCourse.set(row.course_id, set)
  }
  const totals = await query<{ course_id: string; total: number }>(
    `SELECT course_id, count(*)::int AS total FROM sections
      WHERE course_id = ANY($1::text[]) AND status = 'complete' GROUP BY course_id`,
    [courses.map((c) => c.id)],
  )
  const totalByCourse = new Map(totals.map((row) => [row.course_id, Number(row.total)]))

  return Response.json(
    studentCourseListResponse.parse({
      courses: courses.map((course) => {
        const total = totalByCourse.get(course.id) ?? 0
        const completed = completedByCourse.get(course.id)?.size ?? 0
        return {
          id: course.id,
          title: course.title,
          overview: null,
          sectionCount: total,
          completedSectionCount: completed,
          progress: total === 0 ? 0 : Math.round((completed / total) * 100),
          updatedAt: course.created_at.toISOString(),
        }
      }),
    }),
    { headers: { 'cache-control': 'no-store' } },
  )
}

export async function getStudentCourseOutline(
  identity: DeviceIdentity,
  courseId: string,
): Promise<Response> {
  const course = await queryOne<CourseRow>(
    "SELECT id, title, status, position, created_at FROM courses WHERE id = $1 AND status = 'published'",
    [courseId],
  )
  if (course === null) throw notFound('课程不存在或未发布')
  const plan = await findApprovedPlan(courseId)
  const progressRows = await repo.progressOf(identity.user.id, [courseId])
  const progressBySection = new Map(progressRows.map((row) => [row.section_id, row]))

  let outline: StudentCourseOutline = {
    id: course.id,
    title: course.title,
    overview: null,
    chapters: [],
    updatedAt: course.created_at.toISOString(),
  }
  if (plan !== null) {
    const parsed = planSkeletonView.safeParse(plan.skeleton)
    if (parsed.success) {
      const nodes = parsed.data.nodes
      const chapters = nodes
        .filter((node) => node.level === 1)
        .map((chapter, index) => ({
          id: chapter.id,
          title: chapter.title,
          order: index + 1,
          sections: nodes
            .filter((node) => node.level === 2 && node.parentId === chapter.id)
            .map((section, sIndex) => {
              const progress = progressBySection.get(section.id)
              return {
                id: section.id,
                title: section.title,
                order: sIndex + 1,
                completed: progress?.completed ?? false,
                positionMs: progress?.position_ms ?? 0,
              }
            }),
        }))
      outline = { ...outline, chapters }
    }
  }
  return Response.json(studentCourseOutlineResponse.parse({ course: outline }), {
    headers: { 'cache-control': 'no-store' },
  })
}

// ---------------------------------------------------------------- 节详情与播放

type SectionRow = {
  id: string
  course_id: string
  section_id: string
  title: string
  sort_order: number
  status: string
  body: string | null
  dsl_version: number | null
  updated_at: Date
}

async function findPublishedSection(
  sectionId: string,
  courseId?: string,
): Promise<SectionRow | null> {
  if (courseId !== undefined && courseId !== '') {
    return queryOne<SectionRow>(
      `SELECT s.id, s.course_id, s.section_id, s.title, s.sort_order, s.status, s.body, s.dsl_version, s.updated_at
       FROM sections s JOIN courses c ON c.id = s.course_id
       WHERE s.course_id = $1 AND s.section_id = $2 AND c.status = 'published'`,
      [courseId, sectionId],
    )
  }
  return queryOne<SectionRow>(
    `SELECT s.id, s.course_id, s.section_id, s.title, s.sort_order, s.status, s.body, s.dsl_version, s.updated_at
     FROM sections s JOIN courses c ON c.id = s.course_id
     WHERE s.section_id = $1 AND c.status = 'published'
     ORDER BY s.sort_order ASC LIMIT 1`,
    [sectionId],
  )
}

type UnitRow = {
  id: string
  asset_id: string
  start_ms: number
  end_ms: number
  hls_ready: boolean
}

async function unitsOfSection(section: SectionRow, refs: string[]): Promise<UnitRow[]> {
  if (refs.length === 0) return []
  return query<UnitRow>(
    `SELECT su.id, su.asset_id, su.start_ms, su.end_ms,
            (ma.hls_path IS NOT NULL AND ma.status = 'ready') AS hls_ready
     FROM source_units su JOIN media_assets ma ON ma.id = su.asset_id
     WHERE su.id = ANY($2::text[])
       AND (su.course_id = $1
            OR su.asset_id = ANY(COALESCE((SELECT plan_asset_ids FROM courses WHERE id = $1), ARRAY[]::text[])))`,
    [section.course_id, refs],
  )
}

function clipLabel(startMs: number): string {
  const seconds = Math.floor(startMs / 1000)
  const mm = String(Math.floor(seconds / 60)).padStart(2, '0')
  const ss = String(seconds % 60).padStart(2, '0')
  return `原片 ${mm}:${ss}`
}

export async function getStudentSection(
  identity: DeviceIdentity,
  sectionId: string,
  courseId?: string,
): Promise<Response> {
  void identity
  const section = await findPublishedSection(sectionId, courseId)
  if (section === null || section.status !== 'complete' || section.body === null) {
    throw notFound('本课程暂无可读的已发布节')
  }
  const refs = collectUnitRefsFromBody(section.body)
  const units = await unitsOfSection(section, refs)
  const figures = await query<{ id: string; caption: string }>(
    `SELECT id, caption FROM figures
      WHERE course_id = $1 AND section_id = $2 AND path IS NOT NULL
      ORDER BY created_at ASC`,
    [section.course_id, section.section_id],
  )
  const course = await queryOne<{ title: string }>('SELECT title FROM courses WHERE id = $1', [
    section.course_id,
  ])
  const widgets = await loadSectionWidgets(section.course_id, section.section_id)
  const view: StudentSection = {
    id: section.section_id,
    courseId: section.course_id,
    courseTitle: course?.title ?? '',
    title: section.title,
    order: section.sort_order,
    body: section.body,
    dslVersion: section.dsl_version,
    clips: units.map((unit) => ({
      segmentId: unit.id,
      label: clipLabel(unit.start_ms),
      fromMs: unit.start_ms,
      toMs: unit.end_ms,
      playable: unit.hls_ready,
    })),
    figures: figures.map((figure) => ({
      id: figure.id,
      url: signFigureUrl({ figureId: figure.id }),
      alt: figure.caption,
      caption: figure.caption,
    })),
    widgets,
    updatedAt: section.updated_at.toISOString(),
  }
  return Response.json(studentSectionResponse.parse({ section: view }), {
    headers: { 'cache-control': 'no-store' },
  })
}

/** 正文里的证据锚引用（单括号误写在落库前已规范，这里只认规范形态）。 */
function collectUnitRefsFromBody(body: string): string[] {
  const refs: string[] = []
  const seen = new Set<string>()
  for (const match of body.matchAll(/\[\[unit:([^\|\]\s]+)\|[^\]]+\]\]/g)) {
    const ref = match[1]!
    if (!seen.has(ref)) {
      seen.add(ref)
      refs.push(ref)
    }
  }
  // :::clip unitId=... 与 :::board unitId=... 也是片段来源
  for (const match of body.matchAll(/:::(?:clip|board)\s+[^\n]*?unitId=([^\s"]+)/g)) {
    const ref = match[1]!.replace(/^"|"$/g, '')
    if (ref !== undefined && !seen.has(ref)) {
      seen.add(ref)
      refs.push(ref)
    }
  }
  return refs
}

export async function createSectionPlayback(
  identity: DeviceIdentity,
  sectionId: string,
  input: {
    segmentId?: string | undefined
    courseId?: string | undefined
    fromMs?: number | undefined
    toMs?: number | undefined
  },
): Promise<Response> {
  void identity
  const section = await findPublishedSection(sectionId, input.courseId)
  if (section === null || section.status !== 'complete') {
    throw notFound('本课程暂无可读的已发布节')
  }
  const refs = collectUnitRefsFromBody(section.body ?? '')
  const units = await unitsOfSection(section, refs)
  const unit =
    input.segmentId !== undefined
      ? units.find((candidate) => candidate.id === input.segmentId)
      : undefined
  if (unit === undefined) {
    throw new HttpError(404, 'segment_not_found', '该引用片段已不可用，内容可能已经更新')
  }
  if (!unit.hls_ready) throw conflict('该片段暂不可播（素材尚未加工完成）')

  const fromMs = input.fromMs ?? unit.start_ms
  const toMs = input.toMs ?? Math.min(unit.end_ms, unit.start_ms + 60_000)
  if (fromMs < unit.start_ms || toMs > unit.end_ms || fromMs >= toMs) {
    throw new HttpError(
      409,
      'playback_window_invalid',
      `播放窗必须落在该片段范围内（${unit.start_ms}–${unit.end_ms} 毫秒）`,
    )
  }
  const signed = signHlsPlaybackUrl({ assetId: unit.asset_id })
  return Response.json(
    studentPlaybackResponse.parse({
      playback: {
        url: signed.url,
        expiresAt: signed.expiresAt,
        fromMs,
        toMs,
        ...(input.segmentId === undefined ? {} : { segmentId: input.segmentId }),
      },
    }),
    { headers: { 'cache-control': 'no-store' } },
  )
}

export async function reportStudentProgress(
  identity: DeviceIdentity,
  input: { courseId: string; sectionId: string; positionMs: number },
): Promise<Response> {
  const row = await repo.upsertProgress({
    userId: identity.user.id,
    courseId: input.courseId,
    sectionId: input.sectionId,
    positionMs: Math.max(0, Math.floor(input.positionMs)),
    completed: input.positionMs >= 15_000,
  })
  return Response.json(
    studentProgressResponse.parse({
      progress: {
        courseId: input.courseId,
        sectionId: input.sectionId,
        positionMs: row.position_ms,
        completed: row.completed,
      },
    }),
    { headers: { 'cache-control': 'no-store' } },
  )
}

// ---------------------------------------------------------------- 额度

export async function getBillingSummary(identity: DeviceIdentity): Promise<Response> {
  const [balance, ledger] = await Promise.all([
    repo.balanceOf(identity.user.id),
    repo.listLedger(identity.user.id, 20),
  ])
  return Response.json(
    studentBillingSummaryResponse.parse({
      balance: Math.max(0, balance),
      unit: '次',
      ledger: ledger.map((entry) =>
        studentBillingEntry.parse({
          id: entry.id,
          delta: entry.delta,
          reason: entry.reason,
          summary: entry.summary,
          createdAt: entry.created_at.toISOString(),
        }),
      ),
      rechargeUrl: null,
    }),
    { headers: { 'cache-control': 'no-store' } },
  )
}

/** 供 qa.ts 复用：当前余额（预检用）。 */
export function currentBalance(userId: string): Promise<number> {
  return repo.balanceOf(userId)
}
