import 'server-only'
import {
  AGENT_BOUND_ACTION,
  type AgentBoundAction,
  AGENT_EVENT_KIND,
  AGENT_NOTE_KIND,
  answerQuestionRequest,
  draftPlanRequest,
  sendMessageRequest,
  type AgentLiveTurnView,
  type AgentPhase,
  type AnswerQuestionResponse,
  type DraftPlanRequest,
  type PlanAckResponse,
  type PlanResponse,
  type SendMessageResponse,
  type SessionUser,
  type StopAgentRunResponse,
  type AgentStreamResponse,
  agentStreamResponse,
} from '@trend-suite/contracts'
import { badRequest, conflict, notFound, parseInput } from '@/server/lib/http'
import { approvePlan, getPlanFor, rejectPlanInternal, savePlanInputInternal } from '@/server/content/plans/service'
import * as plansRepo from '@/server/content/plans/repo'
import {
  resumeProductionInternal,
  retryProductionSectionInternal,
  stopProductionInternal,
} from '@/server/production/service'
import { requireOwnedCourse } from '@/server/content/service'
import {
  cancelJob,
  enqueueJob,
  findActiveJobByCourse,
  findActiveJobByThread,
  findJobByCourse,
  requestCancel,
} from '@/server/pipeline/jobs/repo'
import { JOB_KIND } from '@/server/pipeline/jobs/kinds'
import { listAssetsByIds } from '@/server/pipeline/repo'
import { askAnswered, hasOpenRun, latestUnansweredAsk } from './repo'
import {
  coursePlanAcked,
  ensureOpenThread,
  findEventById,
  findOpenThread,
  findThreadById,
  insertEvent,
  listEventsFrom,
  toEventView,
  type AgentEventRow,
} from '@/server/agent-runtime/repo'
import { armCourseActivity, notifyCourseActivity, type ActivityArm } from './activity'
import { mergeLiveTurns, productionLiveKey, readLiveTurn } from '@/server/agent-runtime/live'
import { stoppedReceipt, STOPPED_SUMMARY } from './receipts'

/**
 * 会话服务（arch/08 §3）：sendMessage / answerQuestion / stream（SSE 与降级轮询）。
 * 写动作限做课人（producer 限本人课程，admin 兼具）；operator 只读 stream。
 * 红线：approve_plan 等确认类动作由答案处理器按教师所选选项确定性执行，
 * 不经模型（模型工具白名单里没有它们）。
 */

/**
 * SSE 节奏（arch/08 §3，事件驱动 + 拍兜底）：有在途内容时 300ms（流式节拍器
 * ——live 行走独立表不经 insertEvent，NOTIFY 叫不醒它，忙拍必须保留）；线程
 * 已知空闲 5s（NOTIFY/进程内叫醒是主唤醒，这一拍只是桥缺席时的兜底）；线程
 * 未建 2.5s（线程解析拍）。心跳 15s；单连接最长 10 分钟。
 * 忙时也是 300ms（不是 1s）：进行中状态是在途轮次**头几秒**才出现（模型还没吐字），
 * 1s 的节奏会让「正在写」迟到一秒才上屏，流式感直接没了。
 */
const ACTIVE_TICK_MS = 300
const THREAD_IDLE_TICK_MS = 5_000
const IDLE_TICK_MS = 2_500
const HEARTBEAT_MS = 15_000
const MAX_LIFETIME_MS = 10 * 60_000

/** 活性判据（arch/08 §2）：开轮 + live 行新鲜度 < 5s。 */
const ALIVE_FRESH_MS = 5_000

export async function sendMessage(
  actor: SessionUser,
  courseId: string,
  phase: AgentPhase,
  input: unknown,
): Promise<SendMessageResponse> {
  await requireOwnedCourse(actor, courseId)
  const body = parseInput(sendMessageRequest, input)
  const thread = await ensureOpenThread(actor.id, courseId, phase)
  const row = await insertEvent(thread.id, AGENT_EVENT_KIND.userMessage, {
    text: body.text,
    origin: body.origin ?? null,
  })
  // 页面动作留痕（建课等）只进流不叫醒：Agent 等真正有活干的动作再起跑。
  if (body.wake !== false) {
    // 任务归属本线程：入队即点名，方案/制作两条线各跑各的。
    await enqueueJob({ courseId, kind: JOB_KIND.agentChat, origin: 'agent', threadId: thread.id })
  }
  // 叫醒该课程的 SSE 循环：不等满一拍，消息立刻上屏。
  notifyCourseActivity(courseId)
  return { event: toEventView(row) }
}

/**
 * 确认大纲（教师端需求 T8「大纲优先交互」）：教师在大纲生成页点
 * 「确认大纲，开始制作」= **批准方案并进入制作**，一步到位——确认就是批准，
 * 不经模型、不发消息。与确认卡批准同一个执行点（approvePlan：门禁 → 事务
 * 落库 → 播种 → 入队制作），门禁不过或没有草案时原样报错且不置位，教师停在
 * 大纲页看原因。课程页随后从单列大纲页切到 Agent 对话工作区。
 *
 * 此前确认被合成一条教师消息交给模型「复核并发起批准卡」：教师点过确认后
 * 又被问一遍批不批准，模型还会在别的轮次自拟一张不会被真正执行的批准卡。
 * 存量课程（已批准过再点确认）只补置位。
 */
export async function ackPlan(actor: SessionUser, courseId: string): Promise<PlanAckResponse> {
  await requireOwnedCourse(actor, courseId)
  const { query } = await import('@/server/lib/db')
  if (!(await plansRepo.findApprovedPlan(courseId))) {
    await approvePlan(actor, courseId)
    // 线程不存在时按制作阶段建（批准事务只翻既有线程的阶段）。
    const thread = await ensureOpenThread(actor.id, courseId, 'production')
    await notePlanApproved(thread.id)
  }
  await query(
    `UPDATE courses SET plan_ack_at = COALESCE(plan_ack_at, now()), updated_at = now() WHERE id = $1`,
    [courseId],
  )
  notifyCourseActivity(courseId)
  return { acked: true }
}

/** 批准成功的对话流留痕：确认卡批准与大纲页确认共用一份文案。 */
async function notePlanApproved(threadId: string): Promise<void> {
  await insertEvent(threadId, AGENT_EVENT_KIND.note, {
    noteKind: AGENT_NOTE_KIND.planApproved,
    text: '方案已批准并锁定为基准版，制作已解锁（每节一次 Agent 自主完成全部产物）。',
    level: 'ok',
    sectionId: null,
    sectionTitle: null,
    retryable: false,
  }).catch(() => undefined)
}

/**
 * 大纲生成页直接触发起草（教师端需求 T7/T8，Sasan 式向导）：挑素材 / 重新生成
 * **不叫醒模型**——起草任务直接入队，留痕照常落线程（「页面操作」标签）。
 * 生产实案：模型在教师看不见的单列页自拟「规划方式」确认卡，轮次永久挂起、
 * 课程卡死——根治 = 大纲确认前没有模型轮次（arch/08 §4.3）。
 * 目标与目录沿用课程已存值；就绪度与素材归属门禁在 savePlanInputInternal 全保留。
 */
export async function draftPlanFromPage(
  actor: SessionUser,
  courseId: string,
  input: unknown,
): Promise<PlanResponse> {
  await requireOwnedCourse(actor, courseId)
  const body = parseInput(draftPlanRequest, input)
  if (await coursePlanAcked(courseId)) {
    throw conflict('大纲已确认，调整请在对话里进行')
  }
  // 在途守卫与 draft_plan 工具同一口径：起草中重复触发不重复入队（409）。
  const inflight = await findJobByCourse({ courseId, kind: JOB_KIND.curriculumDraft })
  if (inflight && (inflight.status === 'queued' || inflight.status === 'running')) {
    throw conflict('起草任务已在进行中，完成后会自动呈现')
  }
  const existing = await plansRepo.findCoursePlanInput(courseId)
  const goal = existing?.goal?.trim() ?? ''
  if (!goal) throw badRequest('课程目标缺失', { path: 'goal', message: '先回建课页补齐课程主题' })
  await savePlanInputInternal(courseId, actor.id, {
    goal,
    outlineText: existing?.outline_text ?? '',
    allowPartial: false,
    ...(body.assetIds && body.assetIds.length > 0 ? { assetIds: body.assetIds } : {}),
  })
  const thread = await ensureOpenThread(actor.id, courseId, 'plan')
  await insertEvent(thread.id, AGENT_EVENT_KIND.userMessage, {
    text: await draftTraceText(body),
    origin: body.origin,
  })
  notifyCourseActivity(courseId)
  return getPlanFor(actor, courseId)
}

/** 起草留痕文案：选素材带清单，重新生成一句话。 */
async function draftTraceText(body: DraftPlanRequest): Promise<string> {
  if (body.origin === '重新生成大纲') return '重新生成大纲（按课程目标与已选素材重新起草）'
  const assets = body.assetIds?.length ? await listAssetsByIds(body.assetIds) : []
  const list = assets.map((asset) => `${asset.original_name ?? asset.id}（id：${asset.id}）`).join('、')
  return `已从素材库选择 ${assets.length} 份素材开始制作：${list}`
}

export async function answerQuestion(
  actor: SessionUser,
  courseId: string,
  messageId: string,
  input: unknown,
): Promise<AnswerQuestionResponse> {
  await requireOwnedCourse(actor, courseId)
  const body = parseInput(answerQuestionRequest, input)
  // 线程从事件本身解析（方案页与制作台共用回答端点），并校验归属课程。
  const ask = await findEventById(messageId)
  if (!ask || ask.kind !== AGENT_EVENT_KIND.ask) {
    throw notFound('确认卡不存在')
  }
  const thread = await findThreadById(ask.thread_id)
  if (!thread || thread.course_id !== courseId || thread.status !== 'open') {
    throw notFound('确认卡不存在')
  }
  const payload = ask.payload as { options?: BoundOption[]; source?: 'agent' | 'server' }
  if (await askAnswered(thread.id, ask.id)) throw conflict('该确认卡已回答')
  const option = payload.options?.[body.optionIndex]
  if (!option) throw badRequest('选项不存在')

  // 双轨分流（arch/08 §2）：模型中断卡先验「仍是最新未答卡」——被后续提问/输入
  // 取代的卡不可补答（对应 interrupt 已按新输入 resume，409 防过期）。
  if (payload.source === 'agent') {
    const latest = await latestUnansweredAsk(thread.id)
    if (latest?.id !== messageId) throw conflict('该提问已被后续提问取代')
  }

  // answer 恰好一次：先查后插，部分唯一索引兜底并发双击（撞唯一 → 409）。
  let answer: AgentEventRow
  try {
    answer = await insertEvent(
      thread.id,
      AGENT_EVENT_KIND.answer,
      {
        askId: ask.id,
        optionIndex: body.optionIndex,
        label: option.label,
        note: body.note?.trim() ? body.note.trim() : null,
      },
      { runId: ask.run_id },
    )
  } catch (err) {
    if ((err as { code?: string }).code === '23505') throw conflict('该确认卡已回答')
    throw err
  }

  // server 卡：选项绑定的确定性动作由服务端直接执行，不经模型（红线）。
  // agent 卡选项无动作，续跑交给引擎 Command(resume)。
  if (payload.source !== 'agent') {
    await runBoundAction(actor, courseId, thread.id, option)
  }

  await enqueueJob({ courseId, kind: JOB_KIND.agentChat, origin: 'agent', threadId: thread.id })
  notifyCourseActivity(courseId)
  return { event: toEventView(answer) }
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
  threadId: string,
  option: BoundOption,
): Promise<void> {
  const action = option.action
  if (!action) return
  const note = (noteKind: typeof AGENT_NOTE_KIND[keyof typeof AGENT_NOTE_KIND], text: string, level: 'info' | 'ok' | 'err') =>
    insertEvent(threadId, AGENT_EVENT_KIND.note, {
      noteKind,
      text,
      level,
      sectionId: option.sectionId ?? null,
      sectionTitle: null,
      retryable: false,
    }).catch(() => undefined)
  try {
    if (action === AGENT_BOUND_ACTION.approvePlan) {
      await approvePlan(actor, courseId)
      await notePlanApproved(threadId)
    } else if (action === AGENT_BOUND_ACTION.revisePlan) {
      // 打回后的起草进度由 drafter 逐段回灌 note（plan_drafting → plan_drafted）。
      await rejectPlanInternal(courseId, '（教师通过确认卡选择打回修订）', actor.id)
    } else if (action === AGENT_BOUND_ACTION.resumeProduction) {
      // 内部变体自记 production_resumed 事件。
      await resumeProductionInternal(courseId)
    } else if (action === AGENT_BOUND_ACTION.retrySection) {
      // 内部变体自记 section_retried 事件。
      const sectionId = option.sectionId
      if (!sectionId) throw new Error('确认卡没有绑定要重试的节')
      await retryProductionSectionInternal(courseId, sectionId)
    } else {
      await note(AGENT_NOTE_KIND.actionUnknown, `确认卡动作 ${String(action)} 未注册，已忽略。`, 'err')
    }
  } catch (err) {
    // 门禁拦截等业务失败：失败原因回灌对话流（arch/08 §5.3）
    await note(AGENT_NOTE_KIND.approvalBlocked, `动作未执行：${(err as Error).message}`, 'err')
  }
}

export async function stream(
  actor: SessionUser,
  courseId: string,
  phase: AgentPhase,
  cursor: number,
): Promise<AgentStreamResponse> {
  void phase
  const { getCourseForUser } = await import('@/server/content/service')
  await getCourseForUser(actor, courseId)
  const thread = await findOpenThread(courseId)
  return snapshotOf(thread?.id ?? null, cursor)
}

/** 线程快照（增量事件 + 活性 + 待答卡 + live 覆盖层）——鉴权已在调用方完成。 */
async function snapshotOf(threadId: string | null, cursor: number): Promise<AgentStreamResponse> {
  if (!threadId) {
    return agentStreamResponse.parse({
      events: [],
      cursor,
      alive: false,
      pendingAskId: null,
      live: null,
    })
  }
  // 双行合并（arch/08 §2）：方案期对话行 ∪ 生产行（节 Agent 写 `${threadId}#production`）。
  // 教师制作中提问时，Agent 回答与生产工具行同屏；两边都不在（无在途轮次）则为 null。
  const [events, pending, chatLive, productionLive, openRun] = await Promise.all([
    listEventsFrom(threadId, cursor),
    latestUnansweredAsk(threadId),
    readLiveTurn(threadId),
    readLiveTurn(productionLiveKey(threadId)).catch(() => null),
    hasOpenRun(threadId),
  ])
  const live = mergeLiveTurns(chatLive, productionLive)
  // 活性如实（arch/08 §1 不变量 2）：开轮且 live 新鲜才算在跑——worker 崩溃
  // = 事件停更 = 界面转「已中断」，不存在心跳剧场。
  const alive = openRun && live !== null && Date.now() - Date.parse(live.updatedAt) < ALIVE_FRESH_MS
  const nextCursor = events.length > 0 ? Number(events[events.length - 1]!.seq) : cursor
  return agentStreamResponse.parse({
    events: events.map(toEventView),
    cursor: nextCursor,
    alive,
    pendingAskId: pending?.id ?? null,
    live,
  })
}

/**
 * live 的变化签名（出帧判据用）：正文/思考的长度 + 每个工具的状态。
 * 只比长度不够——工具从「进行中」变「完成」时长度不变，但那一帧必须发出去。
 */
function liveSignature(live: AgentLiveTurnView | null): string {
  if (!live) return ''
  const tools = live.tools.map((tool) => `${tool.callId}:${tool.status}`).join(',')
  return `${live.text.length}:${live.thinking.length}:${tools}`
}

/** 读取权限校验（事件流在建立连接前调用一次——流内再抛错无法回传 HTTP 状态）。 */
export async function assertChatReadable(actor: SessionUser, courseId: string): Promise<void> {
  const { getCourseForUser } = await import('@/server/content/service')
  await getCourseForUser(actor, courseId)
}

/** SSE 事件流（arch/08 §3）：事件驱动（进程内叫醒 + LISTEN 桥）为主、拍兜底
 *  （忙 300ms / 线程已知空闲 5s / 线程未建 2.5s），消息或元态变化才出帧；
 *  ~15s 心跳；10 分钟主动收口由客户端重连。鉴权由调用方在建流前完成。 */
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
      let arm: ActivityArm | null = null
      const close = () => {
        if (closed) return
        closed = true
        try {
          controller.close()
        } catch {
          // 客户端已断开
        }
      }
      // 断开时撤销本拍登记：挂起的 wait 立即返回，循环不用等满一拍才退出。
      signal.addEventListener('abort', () => {
        arm?.cancel()
        close()
      })
      try {
        // 线程可能是后建的（先开页面、再发消息）：null 时每拍重解析一次。
        let threadId = (await findOpenThread(courseId))?.id ?? null
        while (!closed && !signal.aborted && Date.now() - startedAt < MAX_LIFETIME_MS) {
          if (!threadId) threadId = (await findOpenThread(courseId))?.id ?? null
          // 先登记后快照：封死「快照已读、监听未挂」的窗口——两步之间到达的
          // NOTIFY/进程内动静被闩锁，wait 挂上即返回补一拍。
          const tick = armCourseActivity(courseId, threadId)
          arm = tick
          try {
            const snap = await snapshotOf(threadId, cursor)
            // live 与 alive 都必须进签名：进行中轮次只改 live，不改事件——
            // 签名里没有它，流式正文就永远发不出去。
            const signature = `${snap.cursor}|${snap.alive}|${snap.pendingAskId ?? ''}|${liveSignature(snap.live)}`
            if (snap.events.length > 0) {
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
            await tick.wait(
              snap.live || snap.alive
                ? ACTIVE_TICK_MS
                : threadId
                  ? THREAD_IDLE_TICK_MS
                  : IDLE_TICK_MS,
            )
          } catch (err) {
            tick.cancel()
            throw err
          } finally {
            if (arm === tick) arm = null
          }
        }
      } catch {
        // 查库异常：直接收口，客户端会带游标重连
      }
      close()
    },
  })
}

/**
 * 停止在途任务（arch/08 §3、§4.2）：composer 的停止键同时管两条车道。
 * 对话车道：对课程的在途 agent_chat job 请求协作取消——running 的任务由引擎在
 * 轮边界安全中止并落 run_ended{stopped} 与 chat_stopped 留痕；还在队列里的任务
 * 直接取消并代为落留痕。
 * 制作车道：没有在途对话时转停止制作（工具边界安全中止、被停节回 pending、
 * 产物保留，停在具体节时补发「如何继续」确认卡）——制作期在跑的是 productionRun
 * job，没有 agent_chat job，只看对话车道会让停止键静默失效。
 * 两条车道都没有在途任务时不动（幂等返回 stopped=false，前端据此给说明）。
 */
export async function stopAgentRun(
  actor: SessionUser,
  courseId: string,
  _phase: AgentPhase,
): Promise<StopAgentRunResponse> {
  await requireOwnedCourse(actor, courseId)
  const thread = await findOpenThread(courseId)
  // 任务按线程定位（thread_id 列）：一课一线程，别的阶段的对话就是这一条。
  const job = thread
    ? await findActiveJobByThread({ threadId: thread.id, kind: JOB_KIND.agentChat })
    : null
  if (!job || !thread) {
    const production = await findActiveJobByCourse({ courseId, kind: JOB_KIND.productionRun })
    if (!production) return { stopped: false }
    await stopProductionInternal(courseId)
    return { stopped: true }
  }
  if (job.status === 'running') {
    await requestCancel(job.id)
    return { stopped: true }
  }
  // 队列态：取消任务（requestCancel 只对 running 生效）并代为落 chat_stopped
  // 留痕 + 停止回执（note 不进对话流渲染，回执行让停止有可见反馈）。
  await cancelJob(job.id)
  await insertEvent(thread.id, AGENT_EVENT_KIND.note, {
    noteKind: AGENT_NOTE_KIND.chatStopped,
    text: STOPPED_SUMMARY,
    level: 'info',
    sectionId: null,
    sectionTitle: null,
    retryable: false,
  }).catch(() => undefined)
  await stoppedReceipt(thread.id)
  return { stopped: true }
}
