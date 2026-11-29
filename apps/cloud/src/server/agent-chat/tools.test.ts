import { test } from 'node:test'
import assert from 'node:assert/strict'
import { type AgentThreadRow } from './repo'
import { planTools } from './tools-plan'
import { productionTools } from './tools-production'

/**
 * 工具白名单（arch/08 §4、§4.1 工作流唯一性）：
 * 课程生产的动作只有一个入口——对话流；模型工具白名单就是这条链路的边界。
 * 批准类动作（approve_plan）不在任何白名单里（红线：确认类动作不经 LLM 执行）。
 */

const thread: AgentThreadRow = {
  id: 'th_test',
  course_id: 'course_test',
  phase: 'plan',
  status: 'open',
  created_by: 'user_test',
  created_at: new Date(),
  updated_at: new Date(),
}

function names(tools: { name: string }[]): string[] {
  return tools.map((tool) => tool.name)
}

test('方案阶段白名单：起草 / 微调 / 提问 / 清单，批准不在其中', () => {
  const toolNames = names(planTools(thread) as { name: string }[])
  assert.deepEqual(toolNames, [
    'get_plan',
    'get_materials',
    'draft_plan',
    'revise_plan',
    'apply_tweak',
    'ask_question',
    'todo_write',
  ])
  assert.ok(!toolNames.includes('approve_plan'), '批准不经模型执行')
})

test('制作阶段白名单：看板 / 停止 / 继续 / 重试 / 同步行情 / 提问 / 清单', () => {
  const toolNames = names(productionTools(thread) as { name: string }[])
  assert.deepEqual(toolNames, [
    'get_production_status',
    'stop_production',
    'resume_production',
    'retry_section',
    'resync_quotes',
    'ask_question',
    'todo_write',
  ])
})
