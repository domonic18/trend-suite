import 'server-only'
import { DynamicStructuredTool } from '@langchain/core/tools'
import { z } from 'zod/v4'
import { AGENT_TOOL } from '@trend-suite/contracts'
import {
  getProductionBoardInternal,
  resumeProductionInternal,
  retryProductionSectionInternal,
  stopProductionInternal,
} from '@/server/production/service'
import { type AgentThreadRow } from './repo'
import { askQuestionTool, todoWriteTool } from './tools-shared'

/**
 * 制作阶段的工具白名单（arch/08 §4）：get_production_status / stop_production /
 * resume_production / retry_section / ask_question / todo_write。
 * 「批准方案」等确认类动作不在本阶段也不在任何白名单（红线）。
 *
 * 所有工具都在线程授权语境下运行（sendMessage/answer 时已校验属主与角色），
 * 因此底层复用 production service 的 internal 变体，不再重复权限校验。
 * 行情同步不设对话工具：节内 write_case_stocks 落库后自动同步，右栏 K 线页签
 * 直连入口另行留痕——重置行情步的旧 resync_quotes 链已随九步一并删除。
 */

function text(args: unknown): string {
  return JSON.stringify(args)
}

/** 把 HttpError 转成模型可读的工具错误文本，避免一次失败炸掉整轮 run。 */
async function guard(fn: () => Promise<string>): Promise<string> {
  try {
    return await fn()
  } catch (err) {
    const message = (err as Error).message ?? '工具执行失败'
    return `ERROR:${message}`
  }
}

type BoardSection = {
  sectionId: string
  title: string
  status: string
  runStatus: string | null
  runLastError: string | null
  counts: { caseStocks: number; figures: number; widgets: number; replayWidgets: number; bodyChars: number }
}

export function productionTools(thread: AgentThreadRow) {
  const courseId = thread.course_id

  const getStatus = new DynamicStructuredTool({
    name: AGENT_TOOL.getProductionStatus,
    description:
      '读取制作看板：每节的状态与产物计数（案例股/图示/课件/回放课件/正文字数，含挂起原因）、制作 job 状态、当前停止点。',
    schema: z.object({}) as never,
    func: async () =>
      guard(async () => {
        const board = await getProductionBoardInternal(courseId)
        return text({
          job: board.job
            ? { status: board.job.status, error: board.job.errorMessage ?? board.job.errorCode }
            : null,
          stopped: board.stop
            ? { sectionTitle: board.stop.sectionTitle }
            : null,
          sections: board.sections.map(
            (section: BoardSection): Record<string, unknown> => ({
              sectionId: section.sectionId,
              title: section.title,
              status: section.status,
              runStatus: section.runStatus,
              counts: section.counts,
              problem: section.runStatus === 'suspended' ? section.runLastError : null,
            }),
          ),
          hint: board.sections.some((s: BoardSection) => s.runStatus === 'suspended')
            ? '有节挂起，可用 retry_section 重试（需要 sectionId）。'
            : undefined,
        })
      }),
  })

  const stopProduction = new DynamicStructuredTool({
    name: AGENT_TOOL.stopProduction,
    description:
      '停止制作：在途工具落定即在工具边界安全停下，已落库的产物保留，被停节回待产（继续时从本节重做）。仅在教师明确要停时调用。',
    schema: z.object({}) as never,
    func: async () =>
      guard(async () => {
        const stop = await stopProductionInternal(courseId)
        return stop.sectionId
          ? `已下达停止：${stop.sectionTitle ?? ''}在途工具落定后就停，已落库产物保留。`
          : '已下达停止：任务还在排队，尚未开跑就已停止。'
      }),
  })

  const resumeProduction = new DynamicStructuredTool({
    name: AGENT_TOOL.resumeProduction,
    description: '继续制作：待产节接着跑，已完成节不重跑。仅在制作处于已停止状态时调用。',
    schema: z.object({}) as never,
    func: async () =>
      guard(async () => {
        await resumeProductionInternal(courseId)
        return '已继续制作：任务重新入队，待产节接着跑，已完成节不重跑。'
      }),
  })

  const retrySection = new DynamicStructuredTool({
    name: AGENT_TOOL.retrySection,
    description:
      '重试挂起的节：该节回待产（attempts 清零、挂起原因清空）并重新入队，从本节重跑、已落库产物覆盖更新。sectionId 必须来自 get_production_status。',
    schema: z.object({ sectionId: z.string().min(1).describe('节 id（来自 get_production_status）') }) as never,
    func: async (input: { sectionId: string }) =>
      guard(async () => {
        await retryProductionSectionInternal(courseId, input.sectionId)
        return '已重试该节：重新排队制作，完成后会在对话里留痕。'
      }),
  })

  return [
    getStatus,
    stopProduction,
    resumeProduction,
    retrySection,
    askQuestionTool(thread, guard),
    todoWriteTool(thread, guard),
  ]
}
