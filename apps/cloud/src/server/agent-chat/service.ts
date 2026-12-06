import 'server-only'
import {
  AGENT_BOUND_ACTION,
  type AgentBoundAction,
  AGENT_EVENT_KIND,
  answerQuestionRequest,
  sendMessageRequest,
  type AgentLiveTurnView,
  type AgentMessageView,
  type AgentPhase,
  type AnswerQuestionResponse,
  type PlanAckResponse,
  type SendMessageResponse,
  type SessionUser,
  type StopAgentRunResponse,
  type AgentStreamResponse,
  agentStreamResponse,
} from '@trend-suite/contracts'
import { badRequest, conflict, notFound } from '@/server/lib/http'
import { query, queryOne } from '@/server/lib/db'
import { getCourseForUser, requireOwnedCourse } from '@/server/content/service'
import { approvePlan, rejectPlanInternal } from '@/server/content/plans/service'
import { resumeProductionInternal, retryProductionSectionInternal } from '@/server/production/service'
import { cancelJob, enqueueJob, findActiveJobByThread, requestCancel } from '@/server/pipeline/jobs/repo'
import { JOB_KIND } from '@/server/pipeline/jobs/kinds'
import {
  findOpenThread,
  findThreadById,
  hasBusyAgentJob,
  ensureOpenThread,
  insertMessage,
  listMessagesFrom,
  toMessageView,
  unansweredQuestion,
  writebackAnsweredIndex,
  type AgentThreadRow,
} from './repo'
import { notifyCourseActivity, waitForCourseActivity } from './activity'
import { mergeLiveTurns, productionLiveKey, readLiveTurn } from './live'

/**
 * 会话服务（arch/08 §4）：sendMessage / answerQuestion / stream。
 * 写动作限做课人（producer 限本人课程，admin 兼具）；operator 只读 stream。
 * 红线：approve_plan 等确认类动作由答案处理器按教师所选选项确定性执行，
 * 不经模型（模型工具白名单里没有它们）。
 */

/**
 * SSE 节奏：有在途轮次时 300ms、空闲 2.5s；心跳 15s；单连接最长 10 分钟。
 *
 * 忙时也是 300ms（不是 1s）：进行中状态是在途轮次**头几秒**才出现（模型还没吐字），
 * 1s 的节奏会让「正在写」迟到一秒才上屏，流式感直接没了。
 */
const ACTIVE_TICK_MS = 300
const IDLE_TICK_MS = 2_500
const HEARTBEAT_MS = 15_000
const MAX_LIFETIME_MS = 10 * 60_000

export async function sendMessage(
  actor: SessionUser,
  courseId: string,
  phase: AgentPhase,
  input: unknown,
): Promise<SendMessageResponse> {
  await requireOwnedCourse(actor, courseId)
  const body = sendMessageRequest.parse(input)
  const thread = await ensureOpenThread(actor.id, courseId, phase)
  const row = await insertMessage(thread.id, 'user', { text: body.text })
  // 任务归属本线程：入队即点名，方案/制作两条线各跑各的。
  await enqueueJob({ courseId, kind: JOB_KIND.agentChat, origin: 'agent', threadId: thread.id })
  // 叫醒该课程的 SSE 循环：不等满一拍，「在途」立刻上屏。
  notifyCourseActivity(courseId)
  return { message: rowView(row) }
}

/**
 * 确认大纲（教师端需求 T8「大纲优先交互」）：教师在大纲生成页点
 * 「确认大纲，开始制作」——置 `courses.plan_ack_at`（幂等，保留首次时间），
 * 课程页随即从单列大纲生成页切到 Agent 对话工作区。
 *
 * 确认动作同时作为教师消息进方案线程：Agent 据此复核方案并发起批准确认卡
 * （批准红线不动——仍是服务端确认卡确定性执行，arch/08 §5）。
 * 与右栏直连动作同一条口径：置位 + 留痕一次完成，不走模型。
 */
export async function ackPlan(actor: SessionUser, courseId: string): Promise<PlanAckResponse> {
  await requireOwnedCourse(actor, courseId)
  await query(
    `UPDATE courses SET plan_ack_at = COALESCE(plan_ack_at, now()), updated_at = now() WHERE id = $1`,
    [courseId],
  )
  await sendMessage(actor, courseId, 'plan', {
    text: '大纲已确认（我在大纲生成页点了「确认大纲，开始制作」）。请复核这套方案，并向我发起批准确认卡。',
  })
  return { acked: true }
}

export async function answerQuestion(
  actor: SessionUser,
  courseId: string,
  messageId: string,
  input: unknown,
): Promise<AnswerQuestionResponse> {
  await requireOwnedCourse(actor, courseId)
  const body = answerQuestionRequest.parse(input)
  // 线程从消息本身解析（方案页与制作台共用回答端点），并校验归属课程。
  const row = await queryOne<AgentMessageRowShape>(
    `SELECT id, thread_id, seq, role, payload, ai_run_id, created_at
     FROM agent_messages WHERE id = $1`,
    [messageId],
  )
  if (!row || row.role !== 'question') {
    throw notFound('确认卡不存在')
  }
  const thread = await findThreadById(row.thread_id)
  if (!thread || thread.course_id !== courseId || thread.status !== 'open') {
    throw notFound('确认卡不存在')
  }
  const question = (row.payload as { question?: QuestionPayload }).question
  if (!question) throw notFound('确认卡数据损坏')
  if (question.answeredIndex !== null && question.answeredIndex !== undefined) {
    throw conflict('该确认卡已回答')
  }
  const option = question.options?.[body.optionIndex]
  if (!option) throw badRequest('选项不存在')

  // 双轨分流（arch/08 §4）：模型中断卡先验「仍是最新未答卡」——被后续提问/输入
  // 取代的卡不可补答（对应 interrupt 已按新输入 resume，409 防过期）。
  const source = (row.payload as { source?: 'agent' | 'server' }).source ?? 'server'
  if (source === 'agent') {
    const latest = await unansweredQuestion(thread.id)
    if (latest?.id !== messageId) throw conflict('该提问已被后续提问取代')
  }

  // 先原子抢占 answeredIndex（只允许一次），抢到才落 answer 行——并发双击在这里兜底。
  const wrote = await writebackAnsweredIndex(messageId, body.optionIndex)
  if (!wrote) throw conflict('该确认卡已回答')
  const answer = await insertMessage(thread.id, 'answer', {
    questionMessageId: messageId,
    optionIndex: body.optionIndex,
    label: option.label,
    note: body.note?.trim() ? body.note.trim() : null,
  })

  // server 卡：选项绑定的确定性动作由服务端直接执行，不经模型（红线）。
  // 结果落 event 消息。agent 卡选项无动作，续跑交给引擎 Command(resume)。
  if (source === 'server') {
    await runBoundAction(actor, courseId, thread, option)
  }

  await enqueueJob({ courseId, kind: JOB_KIND.agentChat, origin: 'agent', threadId: thread.id })
  notifyCourseActivity(courseId)
  return { message: rowView(answer) }
}

type BoundOption = {
  label: string
  description?: string | null
  /** 绑定的确定性动作（服务端执行，不经模型——arch/08 §5 红线）。 */
  action?: AgentBoundAction
  planId?: string
  sectionId?: string
}

async function runBoundAction(
  actor: SessionUser,
  courseId: string,
  thread: AgentThreadRow,
  option: BoundOption,
): Promise<void> {
  const action = option.action
  if (!action) return
  try {
    if (action === AGENT_BOUND_ACTION.approvePlan) {
      await approvePlan(actor, courseId)
      await insertMessage(thread.id, 'event', {
        kind: AGENT_EVENT_KIND.planApproved,
        detail: '方案已批准并锁定为基准版，制作已解锁（每节一次 Agent 自主完成全部产物）。',
        level: 'ok',
      })
    } else if (action === AGENT_BOUND_ACTION.revisePlan) {
      const view = await rejectPlanInternal(courseId, '（教师通过确认卡选择打回修订）', actor.id)
      await insertMessage(thread.id, 'event', {
        kind: AGENT_EVENT_KIND.planRevisionStarted,
        detail: `已打回当前草案，正在按意见重新起草（新版本 v${view.version}）。`,
        level: 'info',
      })
    } else if (action === AGENT_BOUND_ACTION.resumeProduction) {
      // 停止确认卡的「改完继续制作」：内部变体自记 production_resumed 事件。
      await resumeProductionInternal(courseId)
    } else if (action === AGENT_BOUND_ACTION.retrySection) {
      // 停止确认卡的「放弃本节重做」：内部变体自记 section_retried 事件。
      const sectionId = option.sectionId
      if (!sectionId) throw new Error('确认卡没有绑定要重做的节')
      await retryProductionSectionInternal(courseId, sectionId)
    } else {
      await insertMessage(thread.id, 'event', {
        kind: AGENT_EVENT_KIND.actionUnknown,
        detail: `确认卡动作 ${String(action)} 未注册，已忽略。`,
        level: 'err',
      })
    }
  } catch (err) {
    // 门禁拦截等业务失败：失败原因回灌对话流（arch/08 §5.3）
    await insertMessage(thread.id, 'event', {
      kind: AGENT_EVENT_KIND.approvalBlocked,
      detail: `动作未执行：${(err as Error).message}`,
      level: 'err',
    })
  }
}

export async function stream(
  actor: SessionUser,
  courseId: string,
  phase: AgentPhase,
  cursor: number,
): Promise<AgentStreamResponse> {
  await getCourseForUser(actor, courseId)
  const thread = await findOpenThread(courseId)
  return snapshotOf(thread?.id ?? null, cursor)
}

/** 线程快照（增量消息 + 忙闲 + 待答卡 + 进行中轮次）——鉴权已在调用方完成。 */
async function snapshotOf(threadId: string | null, cursor: number): Promise<AgentStreamResponse> {
  if (!threadId) {
    return agentStreamResponse.parse({
      messages: [],
      cursor,
      agentBusy: false,
      pendingQuestionId: null,
      live: null,
    })
  }
  // 双行合并（arch/08 §6）：方案期对话行 ∪ 生产行（节 Agent 写 `${threadId}#production`）。
  // 教师制作中提问时，Agent 回答与生产工具行同屏；两边都不在（无在途轮次）则为 null。
  const [rows, busy, pending, chatLive, productionLive] = await Promise.all([
    listMessagesFrom(threadId, cursor),
    hasBusyAgentJob(threadId),
    unansweredQuestion(threadId),
    readLiveTurn(threadId),
    readLiveTurn(productionLiveKey(threadId)).catch(() => null),
  ])
  const nextCursor = rows.length > 0 ? Number(rows[rows.length - 1]!.seq) : cursor
  return agentStreamResponse.parse({
    messages: rows.map(rowView),
    cursor: nextCursor,
    agentBusy: busy,
    pendingQuestionId: pending?.id ?? null,
    live: mergeLiveTurns(chatLive, productionLive),
  })
}

/**
 * live 的变化签名（出帧判据用）：正文/思考的长度 + 每个工具的状态。
 *
 * 只比长度不够——工具从「进行中」变「完成」时长度不变，但那一帧必须发出去。
 * 也不必比全文：每 300ms 比一次几万个字符纯属浪费。
 */
function liveSignature(live: AgentLiveTurnView | null): string {
  if (!live) return ''
  const tools = live.tools.map((tool) => `${tool.name}:${tool.status ?? ''}`).join(',')
  return `${live.text.length}:${live.thinking.length}:${tools}`
}

/** 读取权限校验（事件流在建立连接前调用一次——流内再抛错无法回传 HTTP 状态）。 */
export async function assertChatReadable(actor: SessionUser, courseId: string): Promise<void> {
  await getCourseForUser(actor, courseId)
}

/** SSE 事件流（arch/08 §3）：忙时 300ms tick、空闲 2.5s，消息或元态变化才出帧；
 *  ~15s 心跳；10 分钟主动收口由客户端重连。发消息/回答会立刻叫醒本课程的回环
 *  （否则要等满空闲一拍才看到「在途」）。鉴权由调用方在建流前完成。 */
export function agentEventsStream(
  courseId: string,
  /** 路径里的阶段只标识「哪个视图」；一课一线程后流按课程取，与阶段无关。 */
  _phase: AgentPhase,
  cursor0: number,
  signal: AbortSignal,
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()
  const startedAt = Date.now()
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      let cursor = cursor0
      let lastSignature = ''
      let lastBeat = Date.now()
      let closed = false
      const close = () => {
        if (closed) return
        closed = true
        try {
          controller.close()
        } catch {
          // 客户端已断开
        }
      }
      signal.addEventListener('abort', close)
      try {
        // 线程可能是后建的（先开页面、再发消息）：null 时每拍重解析一次。
        let threadId = (await findOpenThread(courseId))?.id ?? null
        while (!closed && !signal.aborted && Date.now() - startedAt < MAX_LIFETIME_MS) {
          if (!threadId) threadId = (await findOpenThread(courseId))?.id ?? null
          const snap = await snapshotOf(threadId, cursor)
          // live 必须进签名：进行中轮次只改 live，不改消息也不改忙闲——
          // 签名里没有它，流式正文就永远发不出去（界面看着还是「Agent 正在工作…」）。
          const signature = `${snap.cursor}|${snap.agentBusy}|${snap.pendingQuestionId ?? ''}|${liveSignature(snap.live)}`
          if (snap.messages.length > 0) {
            cursor = snap.cursor
            lastSignature = signature
            controller.enqueue(encoder.encode(`id: ${cursor}\nevent: agent\ndata: ${JSON.stringify(snap)}\n\n`))
            lastBeat = Date.now()
          } else if (signature !== lastSignature) {
            lastSignature = signature
            controller.enqueue(encoder.encode(`id: ${cursor}\nevent: agent\ndata: ${JSON.stringify(snap)}\n\n`))
            lastBeat = Date.now()
          } else if (Date.now() - lastBeat >= HEARTBEAT_MS) {
            controller.enqueue(encoder.encode(': hb\n\n'))
            lastBeat = Date.now()
          }
          await waitForCourseActivity(
            courseId,
            snap.live || snap.agentBusy ? ACTIVE_TICK_MS : IDLE_TICK_MS,
          )
        }
      } catch {
        // 查库异常：直接收口，客户端会带游标重连
      }
      close()
    },
  })
}

/**
 * 停止在途的对话回复（arch/08 §3）：对课程的在途 agent_chat job 请求
 * 协作取消——running 的任务由引擎在轮边界安全中止并落 chat_stopped 事件；
 * 还在队列里的任务直接取消并代为落事件。没有在途任务时不动（幂等返回 stopped=false）。
 */
export async function stopAgentRun(
  actor: SessionUser,
  courseId: string,
  phase: AgentPhase,
): Promise<StopAgentRunResponse> {
  await requireOwnedCourse(actor, courseId)
  const thread = await findOpenThread(courseId)
  if (!thread) return { stopped: false }
  // 任务按线程定位（thread_id 列）：一课一线程，别的阶段的对话就是这一条。
  const job = await findActiveJobByThread({ threadId: thread.id, kind: JOB_KIND.agentChat })
  if (!job) return { stopped: false }
  if (job.status === 'running') {
    await requestCancel(job.id)
    return { stopped: true }
  }
  // 队列态：取消任务（requestCancel 只对 running 生效）并代为落 chat_stopped
  // 事件（引擎不会再跑）。
  await cancelJob(job.id)
  await insertMessage(thread.id, 'event', {
    kind: AGENT_EVENT_KIND.chatStopped,
    detail: '你停止了本轮回复；已发送的消息不会丢，可以重新发起。',
    level: 'info',
  })
  return { stopped: true }
}

// ---------------------------------------------------------------- 内部形状

type AgentMessageRowShape = {
  id: string
  thread_id: string
  seq: string
  role: AgentMessageView['role']
  payload: Record<string, unknown>
  ai_run_id: string | null
  created_at: Date
}

type QuestionPayload = {
  text?: string
  options?: BoundOption[]
  answeredIndex?: number | null
}

function rowView(row: AgentMessageRowShape): AgentMessageView {
  return toMessageView(row)
}
