import {
  meResponse,
  studentBillingSummaryResponse,
  studentCourseListResponse,
  studentCourseOutlineResponse,
  studentPlaybackResponse,
  studentProgressResponse,
  studentSectionResponse,
} from '@trend-suite/contracts'
import type {
  MeResponse,
  SessionUser,
  StudentAskRequest,
  StudentAskStreamEvent,
  StudentBillingSummaryResponse,
  StudentCourseListResponse,
  StudentCourseOutlineResponse,
  StudentPlaybackRequest,
  StudentPlaybackResponse,
  StudentProgressRequest,
  StudentProgressResponse,
  StudentSectionResponse,
} from '@trend-suite/contracts'
import { streamCloudAsk } from './cloud/ask.js'
import { CloudSession } from './cloud/session.js'
import { CloudTransport } from './cloud/transport.js'
import type { CloudClientOptions } from './cloud/types.js'

export type { CloudClientOptions, CoachCredentialStore, CredentialRecordLike } from './cloud/types.js'

/** 云端学员 API 门面：端点定义集中在这里；传输、会话与问答流分别在 cloud/ 下实现。 */
export class CloudClient {
  private readonly transport: CloudTransport
  private readonly session: CloudSession

  constructor(
    credentials: CloudClientOptions['credentials'],
    baseUrl: string,
    options: Omit<CloudClientOptions, 'credentials' | 'baseUrl'> = {},
  ) {
    this.transport = new CloudTransport(baseUrl, options)
    this.session = new CloudSession(credentials, this.transport, options.now)
  }

  async getStatus(): Promise<{ signedIn: boolean; grantExpiresAt?: string }> {
    return this.session.getStatus()
  }

  async login(username: string, password: string): Promise<SessionUser> {
    return this.session.signIn('/v1/auth/login', username, password)
  }

  async register(username: string, password: string): Promise<SessionUser> {
    return this.session.signIn('/v1/auth/register', username, password)
  }

  async logout(): Promise<void> {
    return this.session.logout()
  }

  /** 当前登录账号：学员 API 虽按学员视角使用，登录的可能是管理员 / 教师（测试环境实况），按通用 sessionUser 校验。 */
  async me(): Promise<SessionUser> {
    return (await this.session.authorized<MeResponse>('/v1/auth/me', 'GET', undefined, meResponse)).user
  }

  async listCourses(): Promise<StudentCourseListResponse> {
    return this.session.authorized('/v1/catalog/courses', 'GET', undefined, studentCourseListResponse)
  }

  async getCourse(courseId: string): Promise<StudentCourseOutlineResponse> {
    return this.session.authorized(
      `/v1/catalog/courses/${encodeURIComponent(courseId)}`,
      'GET',
      undefined,
      studentCourseOutlineResponse,
    )
  }

  async getSection(sectionId: string, courseId?: string): Promise<StudentSectionResponse> {
    const query = courseId === undefined ? '' : `?courseId=${encodeURIComponent(courseId)}`
    return this.session.authorized(
      `/v1/catalog/sections/${encodeURIComponent(sectionId)}${query}`,
      'GET',
      undefined,
      studentSectionResponse,
    )
  }

  async playback(sectionId: string, input: StudentPlaybackRequest): Promise<StudentPlaybackResponse> {
    return this.session.authorized(
      `/v1/catalog/sections/${encodeURIComponent(sectionId)}/playback`,
      'POST',
      input,
      studentPlaybackResponse,
    )
  }

  async reportProgress(input: StudentProgressRequest): Promise<StudentProgressResponse> {
    return this.session.authorized('/v1/catalog/progress', 'POST', input, studentProgressResponse)
  }

  async *streamAsk(
    input: StudentAskRequest,
    signal?: AbortSignal,
  ): AsyncGenerator<StudentAskStreamEvent> {
    yield* streamCloudAsk(this.session, this.transport, input, signal)
  }

  async billingSummary(): Promise<StudentBillingSummaryResponse> {
    return this.session.authorized('/v1/billing/summary', 'GET', undefined, studentBillingSummaryResponse)
  }
}
