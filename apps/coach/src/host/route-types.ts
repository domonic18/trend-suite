import type { IncomingMessage, ServerResponse } from 'node:http'
import type { CloudClient } from './cloud.js'
import type { StudyStore } from './study.js'
import type { CoachStatus } from '../shared/model.js'

export interface CoachRouteDependencies {
  cloud: CloudClient
  study: StudyStore
  getStatus: () => Promise<CoachStatus>
  saveCloudBaseUrl: (input: unknown) => Promise<string>
  maxBodyBytes?: number
  reportError?: (error: unknown) => void
  /** 媒体代理上游取数（测试注入）；缺省用全局 fetch。 */
  fetchMedia?: typeof fetch
}

export interface CoachRouteContext {
  req: IncomingMessage
  res: ServerResponse
  url: URL
  path: string
  dependencies: CoachRouteDependencies
  maxBodyBytes: number
}

export interface CoachRoute {
  method: 'GET' | 'POST'
  path: string | RegExp
  handle(context: CoachRouteContext, match?: RegExpExecArray): Promise<void>
}
