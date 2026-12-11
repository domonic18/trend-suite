import { test } from 'node:test'
import assert from 'node:assert/strict'
import { type AgentThreadRow } from '@/server/agent-runtime/repo'
import { planTools } from './tools-plan'
import { productionTools } from './tools-production'

/**
 * 工具白名单（arch/08 v9 §4.3）：课程生产的动作只有一个入口——对话流；模型工具
 * 白名单就是这条链路的边界。确认类动作（approve_plan）不在任何白名单里
 * （红线：确认类动作不经 LLM 执行）。对话车道不配 todo_write——待办清单属于
 * 节级制作 Agent（另一个运行时，由模型经 todo_write 自拟）。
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

const scope = { runId: null }

function names(tools: { name: string }[]): string[] {
  return tools.map((tool) => tool.name)
}

test('方案阶段白名单：起草 / 微调 / 提问 / 清单，批准不在其中', () => {
  const toolNames = names(planTools(thread, scope) as { name: string }[])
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

test('制作阶段白名单：进度 / 停止 / 继续 / 重试 / 提问——无 todo_write（清单在节级 Agent）', () => {
  const toolNames = names(productionTools(thread, scope) as { name: string }[])
  assert.deepEqual(toolNames, [
    'get_production_status',
    'stop_production',
    'resume_production',
    'retry_section',
    'ask_question',
  ])
  assert.ok(!toolNames.includes('todo_write'), '待办清单由节级制作 Agent 自拟，不在对话车道')
  assert.ok(!toolNames.includes('approve_section'), '节做完不问审阅，没有逐节批准动作')
})
