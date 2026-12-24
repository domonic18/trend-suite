import 'server-only'
import { createDeepAgent } from 'deepagents'
import { Command } from '@langchain/langgraph'
import { AGENT_EVENT_KIND, AGENT_NOTE_KIND } from '@trend-suite/contracts'
import {
  cancelJob,
  completeJob,
  enqueueJob,
  isCancelRequested,
  type PipelineJobRow,
} from '@/server/pipeline/jobs/repo'
import { JOB_KIND } from '@/server/pipeline/jobs/kinds'
import { TrendChatModel } from '@/server/models/channel'
import { getCheckpointer } from '@/server/agent-runtime/checkpoint'
import { createRepeatGuardMiddleware } from '@/server/agent-runtime/repeat-guard'
import { estimateSystem, estimateTools } from '@/server/agent-runtime/tokens'
import { findThreadById, insertEvent, type AgentThreadRow } from '@/server/agent-runtime/repo'
import { findPendingThread, pendingInputEvents, pendingTeacherEvents, reclaimStaleChatRuns } from './repo'
import { planTools } from './tools-plan'
import { productionTools } from './tools-production'
import type { TurnScope } from './tools-shared'
import { createContextCompactionMiddleware } from './context'
import { type AnyAgent } from '@/server/agent-runtime/runtime'
import { loadMcpToolsFor } from '@/server/mcp/mount'
import { systemPromptFor, TASK_KEY } from './prompts'
import { extractAskInterrupts, renderPending, runTurn } from './turn'
import { maybePostApprovalQuestion } from './approval'
import { promptText } from '@/server/prompts/catalog'
import { CHAT_MAX_TOKENS, CHAT_TIMEOUT_MS, MAX_TURNS_PER_RUN } from './limits'
import { humanError, note, STOPPED_SUMMARY, stoppedReceipt } from './receipts'

/**
 * 会话引擎（arch/08 §4.2）：队列 worker 内的多轮循环——deepagents + 我们的通道。
 * 每个模型回合是一个显式轮次：run_started{chat} 开、run_ended 收口，轮内按迭代
 * 边界把思考 / 正文 / 工具行落成 agent_events（transcript 单源），在途分片走 live 行。
 * ask_question 注册 interruptOn（respond 决策）：模型一调用图即暂停（真中断），
 * 引擎把中断落成 source='agent' 的确认卡后本轮按 suspended 收口；教师作答（或跳卡
 * 直接发消息）后再次入队，引擎以 Command({resume}) 从断点续跑。
 * run 失败落 run_ended{failed} + 留痕后按成功收口（对话 run 不重试——重试会把
 * 同一轮回复发两遍），线程回到 idle，消息不丢。
 */

function toolsFor(thread: AgentThreadRow, scope: TurnScope) {
  switch (thread.phase) {
    case 'plan':
      return planTools(thread, scope)
    case 'production':
      return productionTools(thread, scope)
  }
}

/**
 * 跑一个会话任务：认领时按「有待处理输入的线程」解析（队列任务只挂课程，
 * 每课同时只有一个 agent_chat 任务在途），排空新输入（最多 MAX_TURNS 轮）。
 * 每轮顺序：取消检查（轮边界安全中止）→ 中断分流（Command resume）→ 正常输入；
 * 引擎收到停止时落 chat_stopped 事件并按取消收口。完成后：1) plan 阶段（已确认
 * 大纲的课程）按门禁状态补发批准确认卡；2) 收口任务；3) 若有半路到达的教师输入，为其入队续跑。
 */
export async function runAgentChat(job: PipelineJobRow): Promise<void> {
  const courseId = job.course_id
  // 线程解析：任务归属线程（thread_id 列，入队时点名）。归属线程已关闭时
  // 退回「有待处理输入的线程」（教师发消息的常规路径由入队方指明线程）。
  const owned = job.thread_id ? await findThreadById(job.thread_id) : null
  const thread =
    owned && owned.status === 'open' && owned.course_id === courseId
      ? owned
      : courseId
        ? await findPendingThread(courseId)
        : null
  if (!thread) {
    await completeJob(job.id)
    return
  }
  const config = { configurable: { thread_id: `chat/${thread.id}` } }
  // 崩溃重认领：失联 chat 轮补 run_ended{interrupted}，被它吞掉的输入并进首轮重喂。
  let recovery = await reclaimStaleChatRuns(thread.id).catch(() => [])
  const scope: TurnScope = { runId: null }

  try {
    const mcp = await loadMcpToolsFor('chat')
    const tools = [...toolsFor(thread, scope), ...mcp.tools]
    const systemPrompt = systemPromptFor(thread.phase, mcp.toolListText)
    const agent = createDeepAgent({
      model: new TrendChatModel({
        task: TASK_KEY[thread.phase],
        purpose: 'llm',
        refType: 'agent_thread',
        refId: thread.id,
        maxTokens: CHAT_MAX_TOKENS,
        timeoutMs: CHAT_TIMEOUT_MS,
        // 对话这条线要流式（正文/思考/工具调用实时可见，arch/08 §3）；
        // 节级生产由生产 runner 自己开流式。
        streaming: true,
      }),
      tools,
      checkpointer: await getCheckpointer(),
      systemPrompt,
      middleware: [
        // 上下文压缩：消息条数或估算 token 超阈值就把旧消息换成摘要（同名即替换
        // deepagents 内置的 SummarizationMiddleware——内置那套只改本次请求，还会把
        // 历史转存进 checkpoint 里的 backend 文件）。预算按系统提示词 + 工具定义的
        // 估算留余量（beforeModel 的 state 里拿不到，装配点算好传入）。
        createContextCompactionMiddleware({
          threadId: thread.id,
          overheadTokens: estimateSystem(systemPrompt) + estimateTools(tools),
        }),
        // 读 / 检索工具同参重调达阈值后不再执行（软错误不计任何熔断）。
        createRepeatGuardMiddleware({
          message: (tool, count) => promptText('agent-chat.repeatGuard', { tool, count: String(count) }),
        }),
      ],
      // ask_question 真中断：模型一调用图即暂停（respond 决策把教师回答作为
      // 工具结果交还模型，工具体不执行）——arch/08 §1 不变量 3。
      interruptOn: { ask_question: { allowedDecisions: ['respond'] as const } },
    }) as unknown as AnyAgent

    let endedWithInterrupt = false
    for (let turn = 0; turn < MAX_TURNS_PER_RUN; turn++) {
      if (await isCancelRequested(job.id)) {
        await cancelJob(job.id)
        await note(thread.id, AGENT_NOTE_KIND.chatStopped, STOPPED_SUMMARY, 'info')
        await stoppedReceipt(thread.id)
        return
      }

      const state = await agent.getState(config)
      const interrupts = extractAskInterrupts((state as { tasks?: unknown[] }).tasks ?? [])
      // 失联轮捞回的输入只在首轮回合并入（重喂一次即可，run_started 会推进水位）。
      const pending = [...recovery, ...(await pendingInputEvents(thread.id))]
      recovery = []

      if (interrupts.length > 0) {
        const requests = interrupts.flatMap((request) =>
          (request.actionRequests ?? []).filter((action) => action.name === 'ask_question'),
        )
        // resume 分支：卡之后的 answer / user / note 都算对卡的回应与新材料
        // （点选优先级由渲染顺序天然保证——answer 在窗口里一定晚于卡）。
        const respondText =
          pending.length > 0 ? renderPending(pending) : promptText('agent-chat.resume.noAnswer')
        const result = await runTurn(
          agent,
          new Command({
            resume: {
              decisions: requests.map((_, index) =>
                index === 0
                  ? { type: 'respond', message: respondText }
                  : { type: 'respond', message: promptText('agent-chat.resume.superseded') },
              ),
            },
          }),
          thread,
          scope,
          job.id,
        )
        if (result.stopped) {
          await cancelJob(job.id)
          return
        }
        if (result.interrupted) {
          endedWithInterrupt = true
          break
        }
        continue
      }

      if (pending.length === 0) break
      // 纯系统事件轮（起草完成的唤醒）与教师输入轮分开处理空回复：推理型模型
      // 对着「请继续对话」常常只思考不输出，教师并没在等这条回复——静默收口；
      // 教师问了话却没回音才是问题——同输入重试一次，仍空则留痕提示重发。
      const hasTeacherInput = pending.some(
        (row) => row.kind === AGENT_EVENT_KIND.userMessage || row.kind === AGENT_EVENT_KIND.answer,
      )
      const inputTurn = () =>
        runTurn(agent, { messages: [{ role: 'user', content: renderPending(pending) }] }, thread, scope, job.id)
      let result = await inputTurn()
      if (result.empty && hasTeacherInput) result = await inputTurn()
      if (result.stopped) {
        await cancelJob(job.id)
        return
      }
      if (result.interrupted) {
        // 发卡即真停：本 job 收口。挂起 agent 卡时不补发批准卡（避免双卡并列）。
        endedWithInterrupt = true
        break
      }
      // 空回复：水位已推进、不再追轮（否则模型会去回应那条留痕）。
      if (result.empty) {
        if (hasTeacherInput) {
          await note(
            thread.id,
            AGENT_NOTE_KIND.emptyReply,
            '本轮模型没有产出回复，可以重发消息再试。',
            'err',
          )
          // note 只是审计留痕（不进对话流渲染）：教师可见面合成一行 assistant 说明，
          // 挂在重试轮的 runId 上——空轮块因这一行而渲染。
          await insertEvent(
            thread.id,
            AGENT_EVENT_KIND.assistantMessage,
            { text: '本轮模型没有产出回复，可以重发消息再试。', sectionTitle: null },
            { runId: scope.runId },
          ).catch(() => undefined)
        }
        break
      }
    }
    if (!endedWithInterrupt) await maybePostApprovalQuestion(thread)
  } catch (err) {
    // 原始错误（构造函数/code/stack）只进服务端日志，教师可见面走归一文案。
    console.error('[agent-chat] 轮次失败', err)
    const text = `本轮回复失败：${humanError(err)}。你可以重发消息再试。`
    await note(thread.id, AGENT_NOTE_KIND.runFailed, text, 'err')
    // 轮内失败已由 run_ended.summary 承载（轮次块尾收口语）；轮外失败
    // （agent 构造、模型未配置等）没有轮次块——note 不进对话流渲染，合成一行
    // 可见的 assistant 说明，别让教师对着沉默的界面等。
    if (!scope.failureCarried) {
      await insertEvent(
        thread.id,
        AGENT_EVENT_KIND.assistantMessage,
        { text, sectionTitle: null },
      ).catch(() => undefined)
    }
  }

  await completeJob(job.id)
  // 收口不吞消息：跑的过程中新到的教师输入（上一条 run_started 之后的）
  // 再入队一次，不让它停在半路没人认领。只认教师输入——note 不算（否则每条
  // 制作留痕都会把线程叫醒）。
  const leftover = await pendingTeacherEvents(thread.id)
  if (leftover.length > 0 && courseId) {
    await enqueueJob({ courseId, kind: JOB_KIND.agentChat, origin: 'agent', threadId: thread.id })
  }
}
