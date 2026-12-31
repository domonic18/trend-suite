import type { IncomingMessage, ServerResponse } from 'node:http'
import { CoachError } from './errors.js'
import { COACH_ROUTES } from './route-table.js'
import type { CoachRouteDependencies } from './route-types.js'
import { errorBody, writeJson } from './route-utils.js'
import { COACH_API_PREFIX } from '../shared/model.js'

export type { CoachRouteDependencies } from './route-types.js'

/**
 * 本机 BFF：只转发到云端已经约定的 `/v1/*` 路由，令牌不离开 Host。
 * 路由表在 route-table.ts；这里只做请求归一、匹配与统一错误边界。
 */
export function createCoachRouteHandler(
  dependencies: CoachRouteDependencies,
): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  const maxBodyBytes = dependencies.maxBodyBytes ?? 128 * 1024

  return async (req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://trend-coach.local')
      const path = url.pathname.startsWith(COACH_API_PREFIX)
        ? url.pathname.slice(COACH_API_PREFIX.length) || '/'
        : ''
      const method = (req.method ?? 'GET').toUpperCase()
      for (const route of COACH_ROUTES) {
        if (route.method !== method) continue
        const match = typeof route.path === 'string' ? null : route.path.exec(path)
        if (typeof route.path === 'string' ? route.path !== path : match === null) continue
        await route.handle(
          { req, res, url, path, dependencies, maxBodyBytes },
          ...(match === null ? [] : [match]),
        )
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
