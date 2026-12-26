import 'server-only'
import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import {
  studentAskResponse,
  studentAskStreamEvent,
  type StudentAskRequest,
  type StudentAskResponse,
  type StudentAskStreamEvent,
  type StudentCitation,
  type StudentNearestTopic,
} from '@trend-suite/contracts'
import { runLlmJson, runLlmTextStream } from '@/server/llm/gateway'
import { promptText } from '@/server/prompts/catalog'
import { LlmError } from '@/server/llm/errors'
import { HttpError } from '@/server/lib/http'
import { newId } from '@/server/lib/ids'
import { query } from '@/server/lib/db'
import { withTransaction } from '@/server/lib/db'
import * as repo from './repo'
import {
  EVIDENCE_HIT_THRESHOLD,
  rankUnits,
  selectEvidence,
  type EvidenceUnit,
  type RankedUnit,
} from './rank'
import { plainTextOfBody } from './textbook'
import type { DeviceIdentity } from './service'

/**
 * 学员问答（arch/07 §3 计费流程）：
 * 额度预检 → 检索（当前为词法档，纯函数排序见 rank.ts；向量档后置）→ 平台模型生成
 * → 成功才扣费（账本幂等键防重放）→ 返回答案 + 引用 + 消耗。
 * 空召回：明确「课程未覆盖」+ 最近知识点（≤5，仅标题），不编造。
 * 流式版（askStudentQuestionStream）复用同一前奏：建流后推 citations → delta* → done；
 * 流内失败不扣费，客户端断开即中止上游（llm_canceled）且不落库。
 */

const MAX_NEAREST = 5
const MAX_TEXTBOOK_SECTIONS = 2
const TEXTBOOK_MAX_CHARS = 6000

/**
 * 生成预算：绑定的问答模型是推理模型（思考不可关），预算给小了 JSON 会被
 * max_tokens 截断成 llm_truncated；回答本身限 300 字，预算主要被思考吃掉。
 */
const QA_MAX_TOKENS = 32_000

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

type CandidateRow = {
  id: string
  text: string
  section_row_id: string
  section_id: string
  section_title: string
  course_id: string
  sort_order: number
  start_ms: number
  end_ms: number
}

function toEvidenceUnit(row: CandidateRow): EvidenceUnit {
  return {
    id: row.id,
    text: row.text,
    courseId: row.course_id,
    sectionRowId: row.section_row_id,
    sectionId: row.section_id,
    sectionTitle: row.section_title,
    sectionOrder: row.sort_order,
    startMs: row.start_ms,
    endMs: row.end_ms,
  }
}

/** 取检索范围内全部候选片段并打分（排序口径见 rank.ts）。 */
export async function retrieveEvidence(
  question: string,
  context: StudentAskRequest['context'],
): Promise<RankedUnit[]> {
  const { sql, params } = scopeClause(context)
  const rows = await query<CandidateRow>(
    `SELECT DISTINCT ON (su.id) su.id, su.text, s.id AS section_row_id, s.section_id,
            s.title AS section_title, s.course_id, s.sort_order, su.start_ms, su.end_ms
     FROM sections s
     JOIN courses c ON c.id = s.course_id
     JOIN source_units su ON position(su.id in COALESCE(s.body, '')) > 0
       AND (su.course_id = c.id
            OR su.asset_id = ANY(COALESCE(c.plan_asset_ids, ARRAY[]::text[])))
     WHERE ${sql} AND length(su.text) > 0
     ORDER BY su.id, s.sort_order ASC`,
    params,
  )
  return rankUnits(question, rows.map(toEvidenceUnit))
}

/** 引用片段所在节的教材正文（权威口径），按节序去重、限节数与长度。 */
async function sectionTextbook(units: readonly RankedUnit[]): Promise<string> {
  const sections: { rowId: string; order: number }[] = []
  for (const unit of units) {
    if (sections.some((section) => section.rowId === unit.sectionRowId)) continue
    sections.push({ rowId: unit.sectionRowId, order: unit.sectionOrder })
  }
  const picked = sections.sort((a, b) => a.order - b.order).slice(0, MAX_TEXTBOOK_SECTIONS)
  if (picked.length === 0) return ''
  const rows = await query<{ id: string; title: string; body: string | null }>(
    'SELECT id, title, body FROM sections WHERE id = ANY($1::text[])',
    [picked.map((section) => section.rowId)],
  )
  const byId = new Map(rows.map((row) => [row.id, row]))
  const parts: string[] = []
  for (const section of picked) {
    const row = byId.get(section.rowId)
    if (row === undefined || row.body === null) continue
    const text = plainTextOfBody(row.body)
    if (text.length === 0) continue
    const clipped = text.length > TEXTBOOK_MAX_CHARS ? `${text.slice(0, TEXTBOOK_MAX_CHARS)}…` : text
    parts.push(`《${row.title}》\n${clipped}`)
  }
  return parts.join('\n\n')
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

type AnswerPlan = {
  requestId: string
  balance: number
  citations: StudentCitation[]
  textbook: string
  grounding: string
  sectionTitle: string | undefined
}

type Prepared =
  | { kind: 'replay'; payload: StudentAskResponse }
  | { kind: 'not_covered'; payload: StudentAskResponse }
  | { kind: 'answer'; plan: AnswerPlan }

/**
 * 问答前奏（流式/非流式共用）：幂等重放 → 额度预检 → 检索 → 引用与 grounding。
 * 重放与空召回直接落库并返回成品；可作答时返回待生成计划（requestId 已定）。
 */
async function prepareQuestion(identity: DeviceIdentity, input: StudentAskRequest): Promise<Prepared> {
  const userId = identity.user.id

  // 幂等重放：同一逻辑提问（同 idempotencyKey）返回同一结果，不重复扣费。
  const existing = await repo.findQaRequest(userId, input.idempotencyKey)
  if (existing !== null) {
    return { kind: 'replay', payload: studentAskResponse.parse(existing.response) }
  }

  // 额度预检在检索与推理之前（arch/07 §3：耗尽时不消耗平台算力）。
  const balance = await repo.balanceOf(userId)
  if (balance < 1) {
    throw new HttpError(409, 'quota_exhausted', '额度不足，请充值后继续；课程浏览与播放不受影响')
  }

  const ranked = await retrieveEvidence(input.question, input.context)
  const best = ranked[0]?.score ?? 0
  const requestId = `qa_${randomUUID()}`
  const sectionTitle = input.context?.sectionTitle

  if (best < EVIDENCE_HIT_THRESHOLD) {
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
    return { kind: 'not_covered', payload }
  }

  const cited = selectEvidence(ranked)
  const citations: StudentCitation[] = cited.map((hit, index) => ({
    number: index + 1,
    segmentId: hit.id,
    label: clipLabel(hit.startMs),
    courseId: hit.courseId,
    sectionId: hit.sectionId,
    sectionTitle: hit.sectionTitle,
  }))
  const textbook = await sectionTextbook(cited)
  const grounding = cited
    .map((hit, index) => `[${index + 1}] 《${hit.sectionTitle}》${clipLabel(hit.startMs)}\n${hit.text}`)
    .join('\n\n')
  return { kind: 'answer', plan: { requestId, balance, citations, textbook, grounding, sectionTitle } }
}

export async function askStudentQuestion(
  identity: DeviceIdentity,
  input: StudentAskRequest,
): Promise<Response> {
  const prepared = await prepareQuestion(identity, input)
  if (prepared.kind !== 'answer') return respond(prepared.payload)
  const { plan } = prepared

  let answer: string
  try {
    const generated = await runLlmJson({
      task: 'student.qa',
      purpose: 'llm',
      refType: 'qa_request',
      refId: plan.requestId,
      source: 'student_qa',
      system: promptText('student.qa.system'),
      user: promptText('student.qa.user', {
        question: input.question,
        textbook: plan.textbook,
        grounding: plan.grounding,
      }),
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
    requestId: plan.requestId,
    outcome: 'answered',
    answer,
    citations: plan.citations,
    nearest: [],
    usage: { charged: 1, balance: plan.balance - 1, unit: '次' },
  })
  await storeOutcome(identity.user.id, input, plan.requestId, 'answered', 1, payload, plan.sectionTitle)
  return respond(payload)
}

/** SSE 事件流响应头（与 agent 事件流同口径）。 */
const SSE_HEADERS = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-cache, no-transform',
  connection: 'keep-alive',
  'x-accel-buffering': 'no',
} as const

function sseFrame(event: StudentAskStreamEvent): string {
  return `data: ${JSON.stringify(studentAskStreamEvent.parse(event))}\n\n`
}

/** 流内错误的对外文案：不外泄上游细节；模型未配置沿用非流式口径。 */
function streamErrorOf(error: unknown): { code: string; message: string } {
  if (error instanceof HttpError) return { code: error.code, message: error.message }
  if (error instanceof LlmError) {
    if (error.code === 'model_not_configured') {
      return { code: 'model_not_configured', message: '问答模型未配置，请稍后再试' }
    }
    return { code: error.code, message: '回答生成失败，请稍后重试' }
  }
  return { code: 'internal_error', message: '服务内部错误' }
}

/**
 * POST /v1/qa/ask/stream：SSE 流式问答（问题 1 首 token 优化）。
 * 前奏同非流式（鉴权/参数校验/幂等/预检在路由层建流前完成，失败仍回 HTTP JSON）：
 * 命中先发 citations → 正文逐片 delta → 生成完成后落库扣费并发 done（response 同非流式契约）；
 * 流内失败发 error 且不扣费；客户端断开（signal 或流 cancel）中止上游、不落库。
 */
export async function askStudentQuestionStream(
  identity: DeviceIdentity,
  input: StudentAskRequest,
  signal?: AbortSignal,
): Promise<Response> {
  const prepared = await prepareQuestion(identity, input)
  const encoder = new TextEncoder()
  const abort = new AbortController()
  const onExternalAbort = (): void => abort.abort()
  if (signal !== undefined) {
    if (signal.aborted) abort.abort()
    else signal.addEventListener('abort', onExternalAbort, { once: true })
  }

  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false
      const send = (event: StudentAskStreamEvent): void => {
        if (closed) return
        try {
          controller.enqueue(encoder.encode(sseFrame(event)))
        } catch {
          closed = true
        }
      }
      const close = (): void => {
        if (closed) return
        closed = true
        try {
          controller.close()
        } catch {
          // 客户端已断开
        }
      }
      try {
        if (prepared.kind !== 'answer') {
          const payload = prepared.payload
          if (payload.outcome === 'answered') {
            send({ type: 'citations', requestId: payload.requestId, citations: payload.citations })
            if (payload.answer.length > 0) send({ type: 'delta', text: payload.answer })
          }
          send({ type: 'done', response: payload })
          return
        }
        const { plan } = prepared
        send({ type: 'citations', requestId: plan.requestId, citations: plan.citations })

        let answer: string
        try {
          const generated = await runLlmTextStream({
            task: 'student.qa',
            purpose: 'llm',
            refType: 'qa_request',
            refId: plan.requestId,
            source: 'student_qa',
            system: promptText('student.qaStream.system'),
            user: promptText('student.qaStream.user', {
              question: input.question,
              textbook: plan.textbook,
              grounding: plan.grounding,
            }),
            maxTokens: QA_MAX_TOKENS,
            onText: (delta) => send({ type: 'delta', text: delta }),
            signal: abort.signal,
          })
          answer = generated.text
        } catch (error) {
          if (abort.signal.aborted) return
          send({ type: 'error', ...streamErrorOf(error) })
          return
        }
        if (abort.signal.aborted) return

        const payload = studentAskResponse.parse({
          requestId: plan.requestId,
          outcome: 'answered',
          answer,
          citations: plan.citations,
          nearest: [],
          usage: { charged: 1, balance: plan.balance - 1, unit: '次' },
        })
        await storeOutcome(identity.user.id, input, plan.requestId, 'answered', 1, payload, plan.sectionTitle)
        send({ type: 'done', response: payload })
      } catch (error) {
        if (!abort.signal.aborted) send({ type: 'error', ...streamErrorOf(error) })
      } finally {
        signal?.removeEventListener('abort', onExternalAbort)
        close()
      }
    },
    cancel() {
      abort.abort()
    },
  })
  return new Response(body, { headers: SSE_HEADERS })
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
