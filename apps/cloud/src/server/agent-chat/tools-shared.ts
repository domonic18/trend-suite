import 'server-only'
import { DynamicStructuredTool } from '@langchain/core/tools'
import { z } from 'zod/v4'
import { AGENT_EVENT_KIND, AGENT_TOOL, agentLimits } from '@trend-suite/contracts'
import { insertEvent, type AgentThreadRow } from '@/server/agent-runtime/repo'

/**
 * 两个 phase 共用的工具（arch/08 §4.3 白名单）：ask_question（确认卡）与
 * todo_write（执行计划）——schema 与行为单一真相，phase 只留差异工具。
 * 两者都写 agent_events 事件（transcript 单源）：ask → ask 事件（真中断，
 * interruptOn 拦截后由引擎落事件）；todo_write → plan / plan_item 事件。
 */

/**
 * 轮次作用域：引擎每轮起跑时更新 runId，工具写事件时挂到当前轮（事件按 run_id 折叠成工作块）。
 * failureCarried 是引擎簿记：轮内失败已由 run_ended.summary 承载时置位，
 * 外层 catch 据此决定要不要再合成可见行（工具不读它）。
 */
export type TurnScope = { runId: string | null; failureCarried?: boolean }

/** 工具错误包装：把异常转成 `ERROR:…` 文本交还模型，不炸整轮。 */
export type ToolGuard = (fn: () => Promise<string>) => Promise<string>

const askSchema = z.object({
  text: z.string().min(1).max(500).describe('问题正文'),
  options: z
    .array(
      z.object({
        label: z.string().min(1).max(60).describe('选项标签'),
        description: z.string().max(300).optional().describe('一句说明，可省略'),
        recommended: z.boolean().optional().describe('有明确倾向时把最推荐的一项标 true（至多一项）'),
      }),
    )
    .min(2)
    .max(4)
    .describe('选项列表'),
})

/**
 * 确认卡工具：问题 + 2~4 个选项 + 一句说明；调用后本轮中断等教师点选。
 * 有建议时把最推荐的选项标 recommended（教师端显示「推荐」徽章）。
 * 正常路径是 interruptOn 拦截、引擎检测中断后落 ask 事件（工具体不执行）；
 * 本体只在被直接 invoke 时兜底写同一份事件，不会双写（respond 决策不执行工具）。
 */
export function askQuestionTool(thread: AgentThreadRow, guard: ToolGuard, scope: TurnScope) {
  return new DynamicStructuredTool({
    name: AGENT_TOOL.askQuestion,
    description:
      '向教师发起确认卡提问（问题 + 2~4 个选项 + 一句说明；有建议时把最推荐的选项标 recommended）。调用后本轮中断、等待教师点选，不要再调用其它工具。',
    schema: askSchema as never,
    func: async (input: {
      text: string
      options: { label: string; description?: string; recommended?: boolean }[]
    }) =>
      guard(async () => {
        await insertEvent(
          thread.id,
          AGENT_EVENT_KIND.ask,
          {
            question: input.text,
            options: input.options.map((option) => ({
              label: option.label,
              description: option.description ?? null,
              ...(option.recommended ? { recommended: true } : {}),
            })),
            source: 'agent',
            sectionId: null,
            sectionTitle: null,
          },
          { runId: scope.runId },
        )
        return '已向教师发出确认卡。本轮到此为止，等待教师回答。'
      }),
  })
}

const todoSchema = z.object({
  items: z
    .array(
      z.object({
        content: z.string().min(1).max(200).describe('任务内容'),
        status: z.enum(['pending', 'doing', 'done']).describe('状态'),
      }),
    )
    .min(1)
    .max(12),
})

/**
 * 执行计划工具：动手前列出计划，做完逐步勾掉。
 * plan 事件整单替换同 run 前单（items 稳定 id = 位序）；非 pending 项紧跟
 * plan_item 事件翻态——清单的勾选状态由 plan ⊕ plan_item 推导。
 */
export function todoWriteTool(thread: AgentThreadRow, guard: ToolGuard, scope: TurnScope) {
  return new DynamicStructuredTool({
    name: AGENT_TOOL.todoWrite,
    description:
      '更新执行计划（会展示在对话里，TODO 勾选清单随进度勾选）。动手前列出计划，做完逐步勾掉。',
    schema: todoSchema as never,
    func: async (input: { items: { content: string; status: 'pending' | 'doing' | 'done' }[] }) =>
      guard(async () => {
        const items = input.items.slice(0, agentLimits.planItemCount)
        await insertEvent(
          thread.id,
          AGENT_EVENT_KIND.plan,
          { title: null, items: items.map((item, index) => ({ id: `item-${index}`, label: item.content })) },
          { runId: scope.runId },
        )
        for (const [index, item] of items.entries()) {
          if (item.status === 'pending') continue
          await insertEvent(
            thread.id,
            AGENT_EVENT_KIND.planItem,
            { itemId: `item-${index}`, state: item.status === 'done' ? 'done' : 'active' },
            { runId: scope.runId },
          )
        }
        return '执行计划已展示给教师。'
      }),
  })
}
