import 'server-only'
import { getEnv } from '@/env'
import { query, queryOne } from '@/server/lib/db'
import { newId } from '@/server/lib/ids'
import { LlmError, type LlmChannel } from './errors'

/**
 * LLM 记账台账（arch/07 §10）：ai_runs 一次调用一行（succeeded 记 tokens/时延/
 * 摘要，failed 记错误码与已花用量——会重试的失败花了钱不能不算），
 * ai_usage_events 逐 run 记 token 流水。生产端预算硬停也在这里（同一张
 * ai_usage_events 是数据源）。
 */

const SUMMARY_MAX_BYTES = 8 * 1024

function clipSummary(summary: string): string {
  const clipped = summary.slice(0, SUMMARY_MAX_BYTES)
  return clipped === summary ? clipped : `${clipped}…`
}

/**
 * 记账归属 → 课程归属的解析（与迁移 029 的历史回填同一口径）：
 * course 直取；agent_thread / production_section / media_asset / figure 经关联表。
 * 解析不出（未登记的 ref_type、引用已删）返回 null——运行统计按「无课程归属」处理。
 */
export async function resolveRunCourseId(refType: string, refId: string): Promise<string | null> {
  const lookup: Record<string, string> = {
    course: `SELECT id AS course_id FROM courses WHERE id = $1`,
    agent_thread: `SELECT course_id FROM agent_threads WHERE id = $1`,
    production_section: `SELECT course_id FROM sections WHERE id = $1`,
    media_asset: `SELECT course_id FROM media_assets WHERE id = $1`,
    figure: `SELECT course_id FROM figures WHERE id = $1`,
  }
  const sql = lookup[refType]
  if (!sql) return null
  const row = await queryOne<{ course_id: string | null }>(sql, [refId]).catch(() => null)
  return row?.course_id ?? null
}

export async function startRun(input: {
  task: string
  refType: string
  refId: string
  channel: LlmChannel
  runId: string
  /** 用量通道（arch/07 §10）：producer=教师生产，student_qa=学员问答。 */
  source?: 'producer' | 'student_qa'
  /** 操作者账号（actor_id 列）；系统任务可省略。 */
  actorId?: string
}): Promise<void> {
  const courseId = await resolveRunCourseId(input.refType, input.refId)
  await query(
    `INSERT INTO ai_runs (id, source, task_key, ref_type, ref_id, model_id, model, provider, status, course_id, actor_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'running', $9, $10)`,
    [
      input.runId,
      input.source ?? 'producer',
      input.task,
      input.refType,
      input.refId,
      input.channel.modelId,
      input.channel.model,
      input.channel.provider,
      courseId,
      input.actorId ?? null,
    ],
  )
}

export async function finishRun(input: {
  runId: string
  tokensIn: number | null
  tokensOut: number | null
  tokensCached?: number | null
  tokensReasoning?: number | null
  latencyMs: number
  summary: string
}): Promise<void> {
  await query(
    `UPDATE ai_runs
     SET status = 'succeeded', tokens_in = $2, tokens_out = $3,
         tokens_cached = $6, tokens_reasoning = $7,
         latency_ms = $4, summary = $5, finished_at = now()
     WHERE id = $1`,
    [
      input.runId,
      input.tokensIn,
      input.tokensOut,
      input.latencyMs,
      clipSummary(input.summary),
      input.tokensCached ?? null,
      input.tokensReasoning ?? null,
    ],
  )
  if (input.tokensIn !== null || input.tokensOut !== null) {
    await query(
      `INSERT INTO ai_usage_events (id, run_id, kind, tokens_in, tokens_out)
       VALUES ($1, $2, 'tokens', $3, $4)`,
      [newId('aiUsage'), input.runId, input.tokensIn, input.tokensOut],
    )
  }
}

export async function failRun(input: {
  runId: string
  code: string
  message: string
  tokensIn?: number | null
  tokensOut?: number | null
  tokensCached?: number | null
  tokensReasoning?: number | null
  /** 失败也要记时延：超时的排查靠它（历史上失败行没有时延，只能靠墙钟猜）。 */
  latencyMs?: number | null
}): Promise<void> {
  await query(
    `UPDATE ai_runs
     SET status = 'failed', tokens_in = $3, tokens_out = $4,
         tokens_cached = $6, tokens_reasoning = $7,
         latency_ms = $5, summary = $2, finished_at = now()
     WHERE id = $1`,
    [
      input.runId,
      clipSummary(`${input.code}: ${input.message}`),
      input.tokensIn ?? null,
      input.tokensOut ?? null,
      input.latencyMs ?? null,
      input.tokensCached ?? null,
      input.tokensReasoning ?? null,
    ],
  )
  // 上游已回的用量照样入台账：失败调用（尤其会重试的）花了钱不能不算。
  if (input.tokensIn != null || input.tokensOut != null) {
    await query(
      `INSERT INTO ai_usage_events (id, run_id, kind, tokens_in, tokens_out)
       VALUES ($1, $2, 'tokens', $3, $4)`,
      [newId('aiUsage'), input.runId, input.tokensIn ?? null, input.tokensOut ?? null],
    )
  }
}

/** 预算硬停（arch/05 §14）：生产端当日 token 总量上限，0/未配置 = 不限。 */
export async function assertProducerBudget(): Promise<void> {
  const budget = getEnv().AI_TOKEN_BUDGET_DAILY
  if (budget <= 0) return
  const row = await queryOne<{ total: string }>(
    `SELECT COALESCE(SUM(COALESCE(e.tokens_in, 0) + COALESCE(e.tokens_out, 0)), 0) AS total
     FROM ai_usage_events e
     JOIN ai_runs r ON r.id = e.run_id
     WHERE r.source = 'producer' AND r.created_at >= date_trunc('day', now())`,
  )
  if (Number(row?.total ?? 0) >= budget) {
    throw new LlmError('生产端当日 token 预算已触线', { retryable: false, code: 'budget_exhausted' })
  }
}
