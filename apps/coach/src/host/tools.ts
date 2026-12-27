import type { StudentCourseListResponse } from '@trend-suite/contracts'
import type { CloudClient } from './cloud.js'

/** 工具执行上下文：只用 dsh-tools 的运行时形状，不引入 @deepseek-ai 运行时包。 */
export interface CoachToolExec {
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

export function createCoachTools(cloud: CloudClient): CoachTool[] {
  return [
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
