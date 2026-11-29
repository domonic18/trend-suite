import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PRODUCTION_STEP_COUNT } from '@trend-suite/contracts'
import { DEFAULT_CALL_TIMEOUT_MS, DEFAULT_MAX_TOKENS } from './channel'
import { STEP_DEFS, stepMaxTokens, stepTimeoutMs } from './steps'

/**
 * 九步的输出预算（arch/05 §6）：推理型模型的思考与正文共用 max_tokens，
 * 通道的 4K 默认会被思考吃光 → llm_truncated（真环境第一次跑九步就卡在第 1 步）。
 */

test('生产步数与契约一致：契约的步序上限、前端的进度条都以它为准', () => {
  assert.equal(STEP_DEFS.length, PRODUCTION_STEP_COUNT)
  assert.deepEqual(
    STEP_DEFS.map((step) => step.n),
    Array.from({ length: PRODUCTION_STEP_COUNT }, (_, index) => index + 1),
  )
})

test('每个 agent 步都有高于通道默认的输出预算', () => {
  for (const def of STEP_DEFS) {
    if (def.kind !== 'agent') continue
    assert.ok(
      stepMaxTokens(def.key) > DEFAULT_MAX_TOKENS,
      `${def.key} 的预算 ${stepMaxTokens(def.key)} 应高于通道默认 ${DEFAULT_MAX_TOKENS}`,
    )
  }
})

test('产物越大的步预算越高：正文与课件 > 案例股', () => {
  // 32K 是按预发实测峰值定的：content.widget_spec 单次输出峰值 15727（16K 天花板，
  // 第 5 步回放课件因此被截断成 llm_truncated），content.section_draft 峰值 12791。
  assert.ok(stepMaxTokens('section_draft') >= 32_000)
  assert.ok(stepMaxTokens('widgets') >= 32_000)
  assert.ok(stepMaxTokens('replay_widget') >= 32_000)
  assert.ok(stepMaxTokens('case_stocks') >= 12_000)
})

test('未登记的步用通道默认预算', () => {
  assert.equal(stepMaxTokens('market_sync'), DEFAULT_MAX_TOKENS)
})

test('产物越大的步超时越宽：正文一步远跑不完通道默认的 120s', () => {
  assert.ok(
    stepTimeoutMs('section_draft') > DEFAULT_CALL_TIMEOUT_MS,
    '正文步（1200~3000 字 + 多次证据往返）不得落在通道默认超时内',
  )
  assert.ok(stepTimeoutMs('widgets') >= 240_000)
  assert.equal(stepTimeoutMs('market_sync'), DEFAULT_CALL_TIMEOUT_MS)
})
