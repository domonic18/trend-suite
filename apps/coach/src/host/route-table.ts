import {
  loginRequest,
  registerRequest,
  studentPlaybackRequest,
  studentProgressRequest,
  studentQaContext,
} from '@trend-suite/contracts'
import { pipeAskStream } from './ask-stream.js'
import { proxyMediaRequest } from './media.js'
import { proxiedCourseList, proxiedPlaybackResponse, proxiedSectionResponse } from './route-media.js'
import type { CoachRoute, CoachRouteContext } from './route-types.js'
import { decodeSegment, isPlainObject, readJsonBody, requireValid, writeJson } from './route-utils.js'

async function body(context: CoachRouteContext): Promise<unknown> {
  return readJsonBody(context.req, context.maxBodyBytes)
}

/** 本机 BFF 路由表：静态路径与带参数路径统一登记，处理器之间不共享可变状态。 */
export const COACH_ROUTES: readonly CoachRoute[] = [
  {
    method: 'GET',
    path: '/status',
    async handle({ res, dependencies }) {
      writeJson(res, 200, await dependencies.getStatus())
    },
  },
  {
    method: 'POST',
    path: '/settings',
    async handle(context) {
      const input = await body(context)
      const raw = isPlainObject(input) ? input.cloudBaseUrl : undefined
      const cloudBaseUrl = await context.dependencies.saveCloudBaseUrl(raw)
      writeJson(context.res, 200, { ok: true, cloudBaseUrl })
    },
  },
  {
    method: 'POST',
    path: '/auth/login',
    async handle(context) {
      const parsed = loginRequest.safeParse(await body(context))
      requireValid(parsed.success)
      writeJson(context.res, 200, {
        user: await context.dependencies.cloud.login(parsed.data.username, parsed.data.password),
      })
    },
  },
  {
    method: 'POST',
    path: '/auth/register',
    async handle(context) {
      const parsed = registerRequest.safeParse(await body(context))
      requireValid(parsed.success)
      writeJson(context.res, 200, {
        user: await context.dependencies.cloud.register(parsed.data.username, parsed.data.password),
      })
    },
  },
  {
    method: 'POST',
    path: '/auth/logout',
    async handle({ res, dependencies }) {
      await dependencies.cloud.logout()
      writeJson(res, 200, { ok: true })
    },
  },
  {
    method: 'GET',
    path: '/account',
    async handle({ res, dependencies }) {
      writeJson(res, 200, { user: await dependencies.cloud.me() })
    },
  },
  {
    method: 'GET',
    path: '/billing/summary',
    async handle({ res, dependencies }) {
      writeJson(res, 200, await dependencies.cloud.billingSummary())
    },
  },
  {
    method: 'GET',
    path: /^\/media\/(?:remote|v1\/media\/.*)$/,
    async handle({ req, res, path, url, dependencies }) {
      await proxyMediaRequest(req, res, path, url.search, {
        cloudBaseUrl: (await dependencies.getStatus()).cloudBaseUrl,
        ...(dependencies.fetchMedia === undefined ? {} : { fetchImpl: dependencies.fetchMedia }),
      })
    },
  },
  {
    method: 'GET',
    path: '/courses',
    async handle({ res, dependencies }) {
      writeJson(res, 200, proxiedCourseList(await dependencies.cloud.listCourses()))
    },
  },
  {
    method: 'GET',
    path: /^\/courses\/([^/]+)$/,
    async handle({ res, dependencies }, match) {
      writeJson(res, 200, await dependencies.cloud.getCourse(decodeSegment(match![1]!)))
    },
  },
  {
    method: 'POST',
    path: /^\/sections\/([^/]+)\/playback$/,
    async handle(context, match) {
      const parsed = studentPlaybackRequest.safeParse(await body(context))
      requireValid(parsed.success)
      const response = await context.dependencies.cloud.playback(decodeSegment(match![1]!), parsed.data)
      writeJson(context.res, 200, proxiedPlaybackResponse(response))
    },
  },
  {
    method: 'GET',
    path: /^\/sections\/([^/]+)$/,
    async handle({ res, url, dependencies }, match) {
      const courseId = url.searchParams.get('courseId')?.trim() || undefined
      writeJson(
        res,
        200,
        proxiedSectionResponse(await dependencies.cloud.getSection(decodeSegment(match![1]!), courseId)),
      )
    },
  },
  {
    method: 'POST',
    path: '/progress',
    async handle(context) {
      const parsed = studentProgressRequest.safeParse(await body(context))
      requireValid(parsed.success)
      writeJson(context.res, 200, await context.dependencies.cloud.reportProgress(parsed.data))
    },
  },
  {
    method: 'POST',
    path: '/ask/stream',
    async handle({ req, res, maxBodyBytes, dependencies }) {
      await pipeAskStream({
        res,
        cloud: dependencies.cloud,
        input: await readJsonBody(req, maxBodyBytes),
      })
    },
  },
  {
    method: 'POST',
    path: '/study/context',
    async handle(context) {
      const input = await body(context)
      requireValid(isPlainObject(input))
      const rawSessionId = input.sessionId
      requireValid(
        rawSessionId === undefined || rawSessionId === null || typeof rawSessionId === 'string',
      )
      const sessionId = typeof rawSessionId === 'string' ? rawSessionId.trim() : ''
      requireValid(sessionId.length <= 200)
      const parsedContext = input.context === null ? null : studentQaContext.safeParse(input.context)
      requireValid(parsedContext === null || parsedContext.success)
      context.dependencies.study.setContext(
        sessionId === '' ? undefined : sessionId,
        parsedContext === null || !parsedContext.success ? null : parsedContext.data,
      )
      writeJson(context.res, 200, { ok: true })
    },
  },
]
