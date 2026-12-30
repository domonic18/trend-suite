import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  isCloudMediaPath,
  studentDeviceStartRequest,
  studentDevicePollRequest,
  studentPlaybackRequest,
  studentProgressRequest,
  studentQaContext,
  type StudentCourseListResponse,
  type StudentSectionResponse,
} from '@trend-suite/contracts'
import { CoachError } from './errors.js'
import { pipeAskStream } from './ask-stream.js'
import { proxyMediaRequest } from './media.js'
import type { CloudClient } from './cloud.js'
import type { StudyStore } from './study.js'
import { COACH_API_PREFIX } from '../shared/model.js'
import type { CoachErrorBody, CoachStatus } from '../shared/model.js'

export interface CoachRouteDependencies {
  cloud: CloudClient
  study: StudyStore
  getStatus: () => Promise<CoachStatus>
  saveCloudBaseUrl: (input: unknown) => Promise<string>
  /** 设备授权刚批准（凭据已落库）后调用：把伴学模型设为新会话默认模型。失败不影响轮询响应。 */
  onSignedIn?: () => Promise<void> | void
  maxBodyBytes?: number
  reportError?: (error: unknown) => void
  /** 媒体代理上游取数（测试注入）；缺省用全局 fetch。 */
  fetchMedia?: typeof fetch
}

/**
 * 本机 BFF：只转发到云端已经约定的 `/v1/*` 路由，令牌不离开 Host。
 * 时区、提供方与业务语义都不在这里重写，避免两套规则漂移。
 */
export function createCoachRouteHandler(
  dependencies: CoachRouteDependencies,
): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  const { cloud } = dependencies
  const maxBodyBytes = dependencies.maxBodyBytes ?? 128 * 1024

  return async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://trend-coach.local')
      const path = url.pathname.startsWith(COACH_API_PREFIX)
        ? url.pathname.slice(COACH_API_PREFIX.length) || '/'
        : ''
      const method = (req.method ?? 'GET').toUpperCase()

      if (method === 'GET' && path === '/status') {
        writeJson(res, 200, await dependencies.getStatus())
        return
      }
      if (method === 'POST' && path === '/settings') {
        const body = await readJsonBody(req, maxBodyBytes)
        const raw = isPlainObject(body) ? body.cloudBaseUrl : undefined
        const cloudBaseUrl = await dependencies.saveCloudBaseUrl(raw)
        writeJson(res, 200, { ok: true, cloudBaseUrl })
        return
      }
      if (method === 'POST' && path === '/auth/device/start') {
        const body = await readJsonBody(req, maxBodyBytes)
        const parsed = studentDeviceStartRequest.safeParse(body ?? {})
        requireValid(parsed.success)
        writeJson(res, 200, await cloud.startDevice(parsed.data))
        return
      }
      if (method === 'POST' && path === '/auth/device/poll') {
        const parsed = studentDevicePollRequest.safeParse(await readJsonBody(req, maxBodyBytes))
        requireValid(parsed.success)
        const result = await cloud.pollDevice(parsed.data.deviceCode)
        if (result.status === 'approved') {
          try {
            await dependencies.onSignedIn?.()
          } catch (error) {
            dependencies.reportError?.(error)
          }
        }
        writeJson(res, 200, result)
        return
      }
      if (method === 'POST' && path === '/auth/logout') {
        await cloud.logout()
        writeJson(res, 200, { ok: true })
        return
      }
      if (method === 'GET' && path === '/account') {
        writeJson(res, 200, { user: await cloud.me() })
        return
      }
      if (method === 'GET' && path === '/billing/summary') {
        writeJson(res, 200, await cloud.billingSummary())
        return
      }
      if (
        method === 'GET' &&
        (path === '/media/remote' || path.startsWith('/media/v1/media/'))
      ) {
        await proxyMediaRequest(req, res, path, url.search, {
          cloudBaseUrl: (await dependencies.getStatus()).cloudBaseUrl,
          ...(dependencies.fetchMedia === undefined ? {} : { fetchImpl: dependencies.fetchMedia }),
        })
        return
      }
      if (method === 'GET' && path === '/courses') {
        writeJson(res, 200, proxiedCourseList(await cloud.listCourses()))
        return
      }

      const courseMatch = /^\/courses\/([^/]+)$/.exec(path)
      if (method === 'GET' && courseMatch !== null) {
        writeJson(res, 200, await cloud.getCourse(decodeSegment(courseMatch[1]!)))
        return
      }

      const playbackMatch = /^\/sections\/([^/]+)\/playback$/.exec(path)
      if (method === 'POST' && playbackMatch !== null) {
        const parsed = studentPlaybackRequest.safeParse(await readJsonBody(req, maxBodyBytes))
        requireValid(parsed.success)
        const response = await cloud.playback(decodeSegment(playbackMatch[1]!), parsed.data)
        writeJson(res, 200, {
          playback: { ...response.playback, url: proxiedMediaUrl(response.playback.url) },
        })
        return
      }

      const sectionMatch = /^\/sections\/([^/]+)$/.exec(path)
      if (method === 'GET' && sectionMatch !== null) {
        const courseId = url.searchParams.get('courseId')?.trim() || undefined
        writeJson(
          res,
          200,
          proxiedSectionResponse(await cloud.getSection(decodeSegment(sectionMatch[1]!), courseId)),
        )
        return
      }

      if (method === 'POST' && path === '/progress') {
        const parsed = studentProgressRequest.safeParse(await readJsonBody(req, maxBodyBytes))
        requireValid(parsed.success)
        writeJson(res, 200, await cloud.reportProgress(parsed.data))
        return
      }
      if (method === 'POST' && path === '/ask/stream') {
        await pipeAskStream({
          res,
          cloud,
          input: await readJsonBody(req, maxBodyBytes),
        })
        return
      }
      if (method === 'POST' && path === '/study/context') {
        const body = await readJsonBody(req, maxBodyBytes)
        requireValid(isPlainObject(body))
        const rawSessionId = body.sessionId
        requireValid(
          rawSessionId === undefined ||
            rawSessionId === null ||
            typeof rawSessionId === 'string',
        )
        const sessionId = typeof rawSessionId === 'string' ? rawSessionId.trim() : ''
        requireValid(sessionId.length <= 200)
        const parsedContext = body.context === null ? null : studentQaContext.safeParse(body.context)
        requireValid(parsedContext === null || parsedContext.success)
        dependencies.study.setContext(
          sessionId === '' ? undefined : sessionId,
          parsedContext === null || !parsedContext.success ? null : parsedContext.data,
        )
        writeJson(res, 200, { ok: true })
        return
      }
      if (method === 'GET' && path === '/study/state') {
        const sessionId = url.searchParams.get('sessionId')?.trim() ?? ''
        requireValid(sessionId !== '' && sessionId.length <= 200)
        writeJson(res, 200, dependencies.study.getState(sessionId))
        return
      }
      throw new CoachError('not_found', 404, '接口不存在')
    } catch (error) {
      if (!(error instanceof CoachError)) dependencies.reportError?.(error)
      // SSE 响应头一旦提交，错误只能走 SSE 事件（ask-stream 内已收口），这里不得再写 JSON（P18）。
      if (res.writableEnded || res.destroyed || res.headersSent) return
      if (error instanceof CoachError) {
        writeJson(res, error.httpStatus, errorBody(error.code, error.message))
      } else {
        writeJson(res, 500, errorBody('internal_error', '插件内部错误，请重试'))
      }
    }
  }
}

function requireValid(valid: boolean): asserts valid {
  if (!valid) throw new CoachError('invalid_request', 400, '请求参数不合法')
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function decodeSegment(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    throw new CoachError('invalid_request', 400, '无效的标识')
  }
}

function errorBody(code: string, message: string): CoachErrorBody {
  return { error: { code, message } }
}

/** 云端签发的是同源相对地址；插件页面在宿主源下，媒体地址改走 Host 媒体代理。 */
function proxiedMediaUrl(url: string): string {
  return isCloudMediaPath(url) ? `${COACH_API_PREFIX}/media${url}` : url
}

/** 学员目录：课程封面签名地址改走 Host 媒体代理（无封面原样保留）。 */
function proxiedCourseList(response: StudentCourseListResponse): StudentCourseListResponse {
  return {
    courses: response.courses.map((course) =>
      typeof course.coverUrl === 'string' && course.coverUrl !== ''
        ? { ...course, coverUrl: proxiedMediaUrl(course.coverUrl) }
        : course,
    ),
  }
}

/** 节图示（关键帧 / 生成图 / 上传图）的签名地址改走 Host 媒体代理，内联 SVG 原样保留。 */
function proxiedSectionResponse(response: StudentSectionResponse): StudentSectionResponse {
  return {
    section: {
      ...response.section,
      figures: response.section.figures.map((figure) => ({
        ...figure,
        url: figure.url === null ? null : proxiedMediaUrl(figure.url),
      })),
    },
  }
}

async function readJsonBody(req: IncomingMessage, maxBodyBytes: number): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
    size += buffer.byteLength
    if (size > maxBodyBytes) {
      throw new CoachError('payload_too_large', 413, '请求体过大')
    }
    chunks.push(buffer)
  }
  if (size === 0) return undefined
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
  } catch {
    throw new CoachError('invalid_request', 400, '请求体不是有效的 JSON')
  }
}

function writeJson(res: ServerResponse, status: number, body: unknown): void {
  if (res.writableEnded || res.destroyed) return
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(JSON.stringify(body))
}
