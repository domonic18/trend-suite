import 'server-only'
import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import {
  studentAskResponse,
  type StudentAskRequest,
  type StudentCitation,
  type StudentNearestTopic,
} from '@trend-suite/contracts'
import { runLlmJson } from '@/server/llm/gateway'
import { promptText } from '@/server/prompts/catalog'
import { LlmError } from '@/server/llm/errors'
import { HttpError } from '@/server/lib/http'
import { newId } from '@/server/lib/ids'
import { query } from '@/server/lib/db'
import { withTransaction } from '@/server/lib/db'
import * as repo from './repo'
import type { DeviceIdentity } from './service'

/**
 * 学员问答（arch/07 §3 计费流程）：
 * 额度预检 → 混合检索（本迭代为词法/trgm 档，向量档后置）→ 平台模型生成
 * → 成功才扣费（账本幂等键防重放）→ 返回答案 + 引用 + 消耗。
 * 空召回：明确「课程未覆盖」+ 最近知识点（≤5，仅标题），不编造。
 */

/**
 * 命中判定阈值（字面字符重叠率 0–1）：低于它视为未覆盖、走拒答。
 * 中文没有空格分词，pg_trgm 对短句相似度趋近于 0（实测命中句仅 0.09），
 * 故用「问题去重字符在片段文本中的出现率」做无分词词法档；向量档后置（arch/03 §5）。
 */
const HIT_THRESHOLD = 0.3
const MAX_CITATIONS = 3
const MAX_NEAREST = 5

/**
 * 生成预算：绑定的问答模型是推理模型（思考不可关），预算给小了 JSON 会被
 * max_tokens 截断成 llm_truncated；回答本身限 300 字，预算主要被思考吃掉。
 */
const QA_MAX_TOKENS = 32_000

type UnitHit = {
  id: string
  text: string
  section_id: string
  section_title: string
  course_id: string
  start_ms: number
  end_ms: number
  score: number
}

function scopeClause(context: StudentAskRequest['context']): { sql: string; params: string[] } {
  const clauses = ["c.status = 'published'", "s.status = 'complete'"]
  const params: string[] = []
  if (context?.courseId !== undefined) {
    params.push(context.courseId)
    clauses.push(`s.course_id = $${params.length}`)
  }
  if (context?.sectionId !== undefined) {
    params.push(context.sectionId)
    clauses.push(`s.section_id = $${params.length}`)
  }
  return { sql: clauses.join(' AND '), params }
}

async function retrieveUnits(question: string, context: StudentAskRequest['context']): Promise<UnitHit[]> {
  const { sql, params } = scopeClause(context)
  const questionParam = params.length + 1
  const rows = await query<UnitHit>(
    `WITH qchars AS (
       SELECT DISTINCT ch
       FROM unnest(string_to_array(translate($${questionParam}, '，。？！、：；「」『』()（） ', ''), NULL)) AS ch
       WHERE ch IS NOT NULL
     )
     SELECT id, text, section_id, section_title, course_id, start_ms, end_ms, score
     FROM (
       SELECT DISTINCT ON (su.id) su.id, su.text, s.section_id, s.title AS section_title, s.course_id,
              su.start_ms, su.end_ms,
              (SELECT count(*) FROM qchars WHERE position(qchars.ch in su.text) > 0)::float
                / NULLIF((SELECT count(*) FROM qchars), 0) AS score
       FROM sections s
       JOIN courses c ON c.id = s.course_id
       JOIN source_units su ON position(su.id in COALESCE(s.body, '')) > 0
         AND (su.course_id = c.id
              OR su.asset_id = ANY(COALESCE(c.plan_asset_ids, ARRAY[]::text[])))
       WHERE ${sql} AND length(su.text) > 0
       ORDER BY su.id, score DESC, s.sort_order ASC
     ) ranked
     ORDER BY score DESC
     LIMIT 8`,
    [...params, question],
  )
  return rows
}

async function nearestSections(
  question: string,
  context: StudentAskRequest['context'],
): Promise<StudentNearestTopic[]> {
  const clauses = ["c.status = 'published'", "s.status = 'complete'"]
  const params: string[] = []
  if (context?.courseId !== undefined) {
    params.push(context.courseId)
    clauses.push(`s.course_id = $${params.length}`)
  }
  if (context?.sectionId !== undefined) {
    params.push(context.sectionId)
    clauses.push(`s.section_id <> $${params.length}`)
  }
  const rows = await query<{ section_id: string; title: string; course_id: string }>(
    `SELECT s.section_id, s.title, s.course_id
     FROM sections s JOIN courses c ON c.id = s.course_id
     WHERE ${clauses.join(' AND ')}
     ORDER BY similarity(s.title, $${params.length + 1}) DESC
     LIMIT ${MAX_NEAREST}`,
    [...params, question],
  )
  return rows.map((row) => ({ sectionId: row.section_id, title: row.title, courseId: row.course_id }))
}

function hashQuestion(question: string): string {
  return createHash('sha256').update(question).digest('hex')
}

function clipLabel(startMs: number): string {
  const seconds = Math.floor(startMs / 1000)
  const mm = String(Math.floor(seconds / 60)).padStart(2, '0')
  const ss = String(seconds % 60).padStart(2, '0')
  return `原片 ${mm}:${ss}`
}

function respond(payload: unknown): Response {
  return Response.json(payload, { headers: { 'cache-control': 'no-store' } })
}

export async function askStudentQuestion(
  identity: DeviceIdentity,
  input: StudentAskRequest,
): Promise<Response> {
  const userId = identity.user.id

  // 幂等重放：同一逻辑提问（同 idempotencyKey）返回同一结果，不重复扣费。
  const existing = await repo.findQaRequest(userId, input.idempotencyKey)
  if (existing !== null) {
    return respond(existing.response)
  }

  // 额度预检在检索与推理之前（arch/07 §3：耗尽时不消耗平台算力）。
  const balance = await repo.balanceOf(userId)
  if (balance < 1) {
    throw new HttpError(409, 'quota_exhausted', '额度不足，请充值后继续；课程浏览与播放不受影响')
  }

  const hits = await retrieveUnits(input.question, input.context)
  const best = hits[0]?.score ?? 0
  const requestId = `qa_${randomUUID()}`
  const sectionTitle = input.context?.sectionTitle

  if (best < HIT_THRESHOLD) {
    const nearest = await nearestSections(input.question, input.context)
    const payload = studentAskResponse.parse({
      requestId,
      outcome: 'not_covered',
      answer: '',
      citations: [],
      nearest,
      usage: { charged: 0, balance, unit: '次' },
    })
    await storeOutcome(userId, input, requestId, 'not_covered', 0, payload)
    return respond(payload)
  }

  const cited = hits.slice(0, MAX_CITATIONS)
  const citations: StudentCitation[] = cited.map((hit, index) => ({
    number: index + 1,
    segmentId: hit.id,
    label: clipLabel(hit.start_ms),
    courseId: hit.course_id,
    sectionId: hit.section_id,
    sectionTitle: hit.section_title,
  }))
  const grounding = cited
    .map((hit, index) => `[${index + 1}] 《${hit.section_title}》${clipLabel(hit.start_ms)}\n${hit.text}`)
    .join('\n\n')

  let answer: string
  try {
    const generated = await runLlmJson({
      task: 'student.qa',
      purpose: 'llm',
      refType: 'qa_request',
      refId: requestId,
      source: 'student_qa',
      system: promptText('student.qa.system'),
      user: promptText('student.qa.user', { question: input.question, grounding }),
      maxTokens: QA_MAX_TOKENS,
      schema: z.object({ answer: z.string().min(1) }),
      summarize: (data) => data.answer.slice(0, 80),
    })
    answer = generated.data.answer
  } catch (error) {
    if (error instanceof LlmError && error.code === 'model_not_configured') {
      throw new HttpError(503, 'model_not_configured', '问答模型未配置，请稍后再试')
    }
    throw error
  }

  const payload = studentAskResponse.parse({
    requestId,
    outcome: 'answered',
    answer,
    citations,
    nearest: [],
    usage: { charged: 1, balance: balance - 1, unit: '次' },
  })
  await storeOutcome(userId, input, requestId, 'answered', 1, payload, sectionTitle)
  return respond(payload)
}

/** 落库 + 扣费同事务；并发同键时唯一索引兜底，读回先落库者结果（不重复扣费）。 */
async function storeOutcome(
  userId: string,
  input: StudentAskRequest,
  requestId: string,
  outcome: 'answered' | 'not_covered',
  charged: number,
  payload: unknown,
  sectionTitle?: string,
): Promise<void> {
  try {
    await withTransaction(async () => {
      await repo.insertQaRequest({
        id: requestId,
        userId,
        idempotencyKey: input.idempotencyKey,
        questionHash: hashQuestion(input.question),
        sectionId: input.context?.sectionId ?? null,
        outcome,
        charged,
        response: payload,
      })
      if (charged > 0) {
        await repo.insertLedgerEntry({
          id: newId('session').replace(/^ses_/, 'led_'),
          userId,
          delta: -charged,
          reason: 'student_qa',
          refId: requestId,
          idempotencyKey: `qa:${requestId}`,
          summary: sectionTitle === undefined ? '问答 · 课程范围' : `问答 · ${sectionTitle}`,
        })
      }
    })
  } catch (error) {
    if (typeof error === 'object' && error !== null && (error as { code?: string }).code === '23505') {
      const winner = await repo.findQaRequest(userId, input.idempotencyKey)
      if (winner !== null) return
    }
    throw error
  }
}
