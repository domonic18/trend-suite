import { test } from 'node:test'
import assert from 'node:assert/strict'
import { humanizeSectionFailure } from '../src/index'

/**
 * 节失败文案的教师口径归一（前后端同源）：对话流事件、看板挂起原因、重试消息
 * 三处教师可见面共用——内部码与工具名不外露，精确原因只留给 run_last_error。
 */

test('工具名换工序名、FATAL 前缀剥离', () => {
  const out = humanizeSectionFailure('FATAL: write_section_draft 连续 3 次复检拒绝：正文锚指向不存在的素材单元')
  assert.equal(out, '撰写正文 连续 3 次未通过检查：正文锚指向不存在的素材单元')
})

test('复检拒绝行的结构化前缀（issue_code@L12）剥成中文说明', () => {
  const out = humanizeSectionFailure('write_replay_widget 复检拒绝：replay_decision_missing@L12（回放课件缺判断点）')
  assert.equal(out, '生成回放课件 未通过检查：（回放课件缺判断点）')
})

test('生产实案：submit_review 三连拒 needs_work 全部归一', () => {
  const out = humanizeSectionFailure(
    'submit_review 连续 3 次复检拒绝：评审结论 needs_work：占位评审不通过——请修复问题产物后重新 submit_review',
  )
  assert.equal(
    out,
    '收尾自检 连续 3 次未通过检查：评审结论 需返工：占位评审不通过——请修复问题产物后重新 收尾自检',
  )
  assert.ok(!/[a-z]{2,}_[a-z]{2,}/.test(out), '不留 snake_case 内部码')
})

test('失败分类码前缀（run_last_error 的 code: message）与上游响应体不进教师可见面', () => {
  assert.equal(
    humanizeSectionFailure('review_pending: agent 运行结束但评审未放行——请检查产物齐备后重新调用 submit_review'),
    'agent 运行结束但评审未放行——请检查产物齐备后重新调用 收尾自检',
  )
  assert.equal(
    humanizeSectionFailure('llm_upstream: 上游返回 500：{"error":{"message":"injected failure"}}'),
    '模型调用失败（上游返回 500）——稍后重试，连续失败请联系运营',
  )
  assert.equal(humanizeSectionFailure('llm_timeout: 模型调用超时'), '模型调用超时')
})
