import { randomUUID } from 'node:crypto'
import type {
  StudentAskResponse,
  StudentCourseListResponse,
  StudentQaContext,
} from '@trend-suite/contracts'
import { CoachError } from './errors.js'
import type { CloudClient } from './cloud.js'
import type { StudyStore } from './study.js'

/** 只依赖 dsh-tools 的运行时形状，不引入 @deepseek-ai 运行时包。 */
/** 工具执行上下文：只用 dsh-tools 的运行时形状，不引入 @deepseek-ai 运行时包。 */
export interface CoachToolExec {
  agent?: {
    session?: {
      id?: unknown
      deriveMessages?: () => unknown
    }
    id?: unknown
  }
  callId?: unknown
  signal?: AbortSignal
}

export interface CoachTool {
  name: string
  description: string
  parameters: Record<string, unknown>
  output: {
    schema: Record<string, unknown>
    render: (args: unknown, value: unknown) => Array<{ type: 'text'; text: string }>
  }
  execute: (args: unknown, exec: CoachToolExec) => Promise<string>
}

function objectArg(args: unknown): Record<string, unknown> {
  return typeof args === 'object' && args !== null && !Array.isArray(args)
    ? (args as Record<string, unknown>)
    : {}
}

function sessionIdOf(exec: CoachToolExec): string | undefined {
  const id = exec?.agent?.session?.id ?? exec?.agent?.id
  return typeof id === 'string' && id !== '' ? id : undefined
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

/**
 * 最近一条真人用户消息的 id（DSH 用户输入 source.kind='user'，重试控制消息是 'retry'）。
 * deriveMessages() 是会话公开派生历史；读不到时返回 undefined，由调用方降级。
 */
function userMessageIdOf(exec: CoachToolExec): string | undefined {
  const session = exec?.agent?.session
  if (typeof session?.deriveMessages !== 'function') return undefined
  let messages: unknown
  try {
    messages = session.deriveMessages()
  } catch {
    return undefined
  }
  if (!Array.isArray(messages)) return undefined
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index] as
      | { role?: unknown; id?: unknown; source?: { kind?: unknown } }
      | null
      | undefined
    if (typeof message !== 'object' || message === null || message.role !== 'user') continue
    if (message.source?.kind !== 'user') continue
    return nonEmptyString(message.id)
  }
  return undefined
}

/**
 * 云端幂等键：同一用户消息内的模型重试 / 同一次工具调用稳定命中同一键，
 * 不重复扣费；新的用户消息得到新键。无会话身份时退回 callId，二者皆无才随机。
 */
export function askIdempotencyKey(exec: CoachToolExec): string {
  const sessionId = sessionIdOf(exec)
  const userMessageId = userMessageIdOf(exec)
  if (sessionId !== undefined && userMessageId !== undefined) {
    return `coach-ask:${sessionId}:${userMessageId}`
  }
  const callId = nonEmptyString(exec?.callId)
  if (callId !== undefined) return `coach-ask-call:${sessionId ?? 'no-session'}:${callId}`
  return `coach-ask-once:${randomUUID()}`
}

function formatQuota(usage: StudentAskResponse['usage']): string {
  return usage.balance === null
    ? `本次消耗 ${usage.charged} 次`
    : `本次消耗 ${usage.charged} 次，余额 ${usage.balance} 次`
}

/** 给 DSH 模型读的纯文本；不包含课程正文，也不含用户原始问题的持久副本。 */
export function formatToolAnswer(response: StudentAskResponse): string {
  const lines: string[] = []
  if (response.outcome === 'not_covered') {
    lines.push('课程未覆盖这个问题。')
    if (response.answer.trim() !== '') lines.push('', response.answer.trim())
    if (response.nearest.length > 0) {
      lines.push('', '最近知识点（必须说明它们尚未覆盖该问题）：')
      response.nearest.forEach((topic, index) => {
        lines.push(`${index + 1}. 《${topic.title}》`)
      })
    }
  } else {
    lines.push(response.answer.trim())
    if (response.citations.length > 0) {
      lines.push('', '引用（回答时保留编号与来源）：')
      response.citations.forEach((citation) => {
        lines.push(`[${citation.number}] 《${citation.sectionTitle}》 · ${citation.label}`)
      })
    }
  }
  lines.push('', formatQuota(response.usage))
  return lines.join('\n')
}

function formatCourses(input: StudentCourseListResponse): string {
  if (input.courses.length === 0) return '当前没有已发布、可学习的趋势课程。'
  const lines = ['学员当前可以学习以下趋势课程：']
  input.courses.forEach((course, index) => {
    lines.push(`${index + 1}. 《${course.title}》`)
    if (course.overview) lines.push(`   简介：${course.overview}`)
    lines.push(
      `   学习进度：已完成 ${course.completedSectionCount} / ${course.sectionCount} 节（${course.progress}%）`,
    )
  })
  return lines.join('\n')
}

/**
 * 模型传的节标识不可信：它常把面板当前的节标题当成节号传回来，直接透传会让
 * 云端把检索范围收窄到不存在的节、恒返回「未覆盖」。这里用课程目录把节号或
 * 标题解析成真实节；解析不到就退回整课范围，不猜节。
 */
async function askContext(
  cloud: CloudClient,
  study: StudyStore,
  sessionId: string | undefined,
  requested: unknown,
): Promise<StudentQaContext | undefined> {
  const base = study.getContext(sessionId)
  if (typeof requested !== 'string' || requested.trim() === '') return base
  const wanted = requested.trim()
  if (base?.sectionId === wanted) return base
  if (base?.courseId === undefined) return { sectionId: wanted }
  try {
    const outline = await cloud.getCourse(base.courseId)
    for (const chapter of outline.course.chapters) {
      for (const section of chapter.sections) {
        if (section.id === wanted || section.title === wanted) {
          return { courseId: base.courseId, sectionId: section.id, sectionTitle: section.title }
        }
      }
    }
  } catch {
    // 目录取不到时不猜节，退回整课范围。
  }
  return { courseId: base.courseId }
}

export function createCoachTools(cloud: CloudClient, study: StudyStore): CoachTool[] {
  return [
    {
      name: 'trend_coach_ask',
      description:
        '回答学员正在学习的趋势理论课程问题。只要学员在问课程里的概念、例子、关系、总结或基于当前课程的追问，就应调用本工具，即使他们没有提到 Trend Coach。工具会自动带入 Trend Coach 面板里当前打开的课程与节作为检索范围，并返回云端基于已发布教材的带引用回答。把返回值作为课程依据：保留引用编号与来源，不改写额度数字，也不要补充工具没有返回的引用或断言。不要用它处理普通闲聊或与趋势理论无关的请求。',
      parameters: {
        type: 'object',
        properties: {
          question: {
            type: 'string',
            description: '学员的完整问题；保留其限定与前提。',
          },
          sectionId: {
            type: 'string',
            description: '可选：学员明确要求查询另一节时传该节号或节标题；省略则使用面板当前节。',
          },
        },
        required: ['question'],
        additionalProperties: false,
      },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: String(value) }],
      },
      async execute(args: unknown, exec: CoachToolExec): Promise<string> {
        if (exec.signal?.aborted) throw new Error('问答请求已取消')
        const question = objectArg(args).question
        if (typeof question !== 'string' || question.trim() === '') {
          throw new Error('question 必须是非空字符串')
        }
        if (question.trim().length > 2000) throw new Error('question 不能超过 2000 个字符')
        const sessionId = sessionIdOf(exec)
        const context = await askContext(cloud, study, sessionId, objectArg(args).sectionId)
        let response: StudentAskResponse
        try {
          response = await cloud.ask({
            question: question.trim(),
            idempotencyKey: askIdempotencyKey(exec),
            ...(context === undefined ? {} : { context }),
          })
        } catch (error) {
          study.recordQaFailure(sessionId, error instanceof CoachError ? error.code : 'unknown')
          throw error
        }
        study.recordQa(sessionId, response)
        return formatToolAnswer(response)
      },
    },
    {
      name: 'trend_coach_list_courses',
      description:
        '查看学员当前可学习的趋势课程（标题、简介、学习进度）。用于“有哪些课”“我现在学到哪”“下一步学什么”这类课程导航问题；不消耗智能问答额度。',
      parameters: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: String(value) }],
      },
      async execute(_args: unknown, exec: CoachToolExec): Promise<string> {
        if (exec.signal?.aborted) throw new Error('请求已取消')
        return formatCourses(await cloud.listCourses())
      },
    },
  ]
}
