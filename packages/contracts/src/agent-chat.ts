import { z } from 'zod'
import { idShape } from './ids'

/**
 * Agent 对话式交互（arch/08，教师端需求 T7/T8/T11/T21）：
 * 方案页与制作台统一的中置对话——真多轮会话 + AskQuestion 确认卡 + TODO 卡。
 * 红线：确认类动作不经模型执行——「批准」等由服务端按用户所选选项
 * 确定性调用既有端点，模型侧没有对应工具。
 *
 * 消息按 role 判别，只追加不更新（唯一例外：question 的 answeredIndex
 * 由答案处理器回写一次）；流式读取按 seq 增量游标，SSE 事件流优先、
 * 断线降级增量轮询。
 */

export const agentPhase = z.enum(['plan', 'production'])

/**
 * 工具名（唯一真相源）：服务端装配工具、系统提示词的白名单、前端的中文标签
 * 都从这里取。此前工具名散在服务端三个 tools 文件、引擎提示词与前端标签表里，
 * 各自抄一份——加了工具而漏改提示词，模型就不知道它存在。
 */
export const AGENT_TOOL = {
  getPlan: 'get_plan',
  getMaterials: 'get_materials',
  draftPlan: 'draft_plan',
  revisePlan: 'revise_plan',
  applyTweak: 'apply_tweak',
  askQuestion: 'ask_question',
  todoWrite: 'todo_write',
  getProductionStatus: 'get_production_status',
  stopProduction: 'stop_production',
  resumeProduction: 'resume_production',
  retrySection: 'retry_section',
  resyncQuotes: 'resync_quotes',
} as const

export type AgentToolName = (typeof AGENT_TOOL)[keyof typeof AGENT_TOOL]

/**
 * 每个阶段的工具白名单（arch/08 §4）：模型能看到的工具就这些。
 * 批准不在白名单——确认类动作只由服务端按教师所选选项确定性执行（红线）。
 */
export const AGENT_TOOL_WHITELIST: Record<AgentPhase, readonly AgentToolName[]> = {
  plan: [
    AGENT_TOOL.getPlan,
    AGENT_TOOL.getMaterials,
    AGENT_TOOL.draftPlan,
    AGENT_TOOL.revisePlan,
    AGENT_TOOL.applyTweak,
    AGENT_TOOL.askQuestion,
    AGENT_TOOL.todoWrite,
  ],
  production: [
    AGENT_TOOL.getProductionStatus,
    AGENT_TOOL.stopProduction,
    AGENT_TOOL.resumeProduction,
    AGENT_TOOL.retrySection,
    AGENT_TOOL.resyncQuotes,
    AGENT_TOOL.askQuestion,
    AGENT_TOOL.todoWrite,
  ],
}

/**
 * 确认卡选项可绑的确定性动作（服务端执行，不经模型——arch/08 §5 红线）。
 * 模型卡（source='agent'）的选项不带动作。
 */
export const AGENT_BOUND_ACTION = {
  approvePlan: 'approve_plan',
  revisePlan: 'revise_plan',
  resumeProduction: 'resume_production',
  retrySection: 'retry_section',
} as const

export type AgentBoundAction = (typeof AGENT_BOUND_ACTION)[keyof typeof AGENT_BOUND_ACTION]

/**
 * 系统事件的判别键（唯一真相源）：写事件的地方与前端读事件的地方都从这里取。
 * 契约里 kind 仍是开放字符串——前端遇到没登记的旧事件不该整帧崩掉。
 */
export const AGENT_EVENT_KIND = {
  planDrafting: 'plan_drafting',
  planDrafted: 'plan_drafted',
  draftFailed: 'draft_failed',
  draftRetrying: 'draft_retrying',
  planApproved: 'plan_approved',
  planRevisionStarted: 'plan_revision_started',
  planTweaked: 'plan_tweaked',
  approvalBlocked: 'approval_blocked',
  actionUnknown: 'action_unknown',
  chatStopped: 'chat_stopped',
  emptyReply: 'empty_reply',
  runFailed: 'run_failed',
  messageUnreadable: 'message_unreadable',
  productionStarted: 'production_started',
  productionCompleted: 'production_completed',
  productionFailed: 'production_failed',
  productionStopped: 'production_stopped',
  productionResumed: 'production_resumed',
  sectionRetried: 'section_retried',
  quotesResynced: 'quotes_resynced',
  modelCall: 'model_call',
  /** 九步引擎的步级事实（arch/05 §6）：步开始/完成/失败/挂起待人工。 */
  stepRunning: 'step_running',
  stepDone: 'step_done',
  stepFailed: 'step_failed',
  stepPendingManual: 'step_pending_manual',
} as const

export type AgentEventKind = (typeof AGENT_EVENT_KIND)[keyof typeof AGENT_EVENT_KIND]

/**
 * 消息字段的长度上限（唯一真相源）：契约 schema 与写路径裁剪共用同一组常量。
 * 此前契约（user.text 2000）与写入（sendMessageRequest 20000）各说一套，一条
 * 超长消息会让整段对话读不出来——写入按此截断，读入按此校验，两边不再分叉。
 */
export const agentLimits = {
  /** 教师输入：与 sendMessageRequest 同上限（目录可整段粘贴）。 */
  userText: 20000,
  /** 模型正文。 */
  assistantText: 20000,
  /** 模型思考过程。 */
  assistantThinking: 20000,
  /** 确认卡问题正文。 */
  questionText: 2000,
  /** 确认卡选项标签 / 一句说明。 */
  optionLabel: 60,
  optionDescription: 300,
  /** 确认卡选项个数（契约上限）。 */
  optionCount: 6,
  /** 回答附言。 */
  answerNote: 1000,
  /** TODO 卡标题 / 单项内容。 */
  todoTitle: 200,
  todoItem: 200,
  /** TODO 单项个数（契约上限）。 */
  todoItemCount: 12,
  /** 工具参数摘要。 */
  toolArgs: 300,
  /** 单条工具事件数（契约上限）。 */
  toolCount: 20,
  /** 系统事件详情。 */
  eventDetail: 500,
  /** 步级事件附带的节标题（步活动卡头部用）。 */
  sectionTitle: 200,
} as const

/**
 * 九步引擎的步标签（唯一真相源）：arch/05 §6 的九步——服务端 steps.ts 与
 * 前端步活动卡头部共用，不再各抄一份。字面量键：按 1..9 索引得确切类型。
 */
export const PRODUCTION_STEP_LABELS = {
  1: '案例股',
  2: '行情同步',
  3: '行情读回',
  4: '图示',
  5: '回放课件',
  6: '正文',
  7: '其余课件',
  8: '评审',
  9: '溯源',
} as const

/** 按步号取标签（越界兜底「第 N 步」）：前端动态步号经此取，不做裸索引。 */
export function productionStepLabel(step: number): string {
  return PRODUCTION_STEP_LABELS[step as 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9] ?? `第 ${step} 步`
}

/** TODO 卡单项（agent 标准 todo：pending / doing / done）。 */
export const agentTodoItem = z.object({
  content: z.string().min(1).max(agentLimits.todoItem),
  status: z.enum(['pending', 'doing', 'done']),
})

/**
 * AskQuestion 确认卡的选项：标签 + 一句说明。
 *
 * 注意：server 卡（批准/停止接续）的选项在 DB payload 里另带 action/planId/
 * sectionId 等绑定字段，但**刻意不进入本契约**——契约只暴露给浏览器的形状，
 * zod parse 会 strip 掉多余键（arch/08 §4 双轨分流的依据）。
 */
export const agentQuestionOption = z.object({
  label: z.string().min(1).max(agentLimits.optionLabel),
  description: z.string().max(agentLimits.optionDescription).nullable(),
})

/** assistant 消息内联的工具事件组（只记事实：调了什么、多久、成没成）。 */
export const agentToolEventView = z.object({
  name: z.string().min(1),
  argsSummary: z.string().max(agentLimits.toolArgs),
  latencyMs: z.number().int().min(0).nullable(),
  /** 'running' = 工具已发起、结果未回（只在「进行中」气泡里出现）。 */
  status: z.enum(['ok', 'err', 'running']).nullable(),
})

const agentMessageBase = z.object({
  id: z.string().regex(idShape.agentMessage),
  threadId: z.string().regex(idShape.thread),
  /** 增量游标（线程内单调递增）。 */
  seq: z.number().int().min(1),
  createdAt: z.string(),
  /** 产生该消息的模型调用账目（event/todo 可空）。 */
  aiRunId: z.string().regex(idShape.aiRun).nullable(),
})

export const agentMessageView = z.discriminatedUnion('role', [
  agentMessageBase.extend({
    role: z.literal('user'),
    text: z.string().min(1).max(agentLimits.userText),
  }),
  agentMessageBase.extend({
    role: z.literal('assistant'),
    text: z.string().max(agentLimits.assistantText),
    /** 思考过程（通道解析的 reasoning_content / thinking 块）；前端折叠展示，可空。 */
    thinking: z.string().max(agentLimits.assistantThinking).nullish(),
    tools: z.array(agentToolEventView).max(agentLimits.toolCount),
  }),
  agentMessageBase.extend({
    role: z.literal('question'),
    question: z.object({
      text: z.string().min(1).max(agentLimits.questionText),
      options: z.array(agentQuestionOption).min(2).max(agentLimits.optionCount),
      /** 已回答时回写所选下标（前端据此锁定并高亮）；未回答为 null。 */
      answeredIndex: z.number().int().min(0).nullable(),
    }),
    /**
     * 发起方分流键：'agent' = 模型经 ask_question 工具中断发起（真中断，
     * 引擎以 Command(resume) 续跑，防过期回答 409）；'server' = 服务端补发
     * （批准卡/停止接续卡，选项可绑确定性动作）。存量数据无此字段按 server。
     */
    source: z.enum(['agent', 'server']).nullish(),
  }),  agentMessageBase.extend({
    role: z.literal('answer'),
    /** 被回答的确认卡消息。 */
    questionMessageId: z.string().regex(idShape.agentMessage),
    optionIndex: z.number().int().min(0),
    label: z.string().min(1).max(agentLimits.optionLabel),
    /** 教师点选时附带的自由文本说明（「填写其他想法」），可空。 */
    note: z.string().max(agentLimits.answerNote).nullish(),
  }),
  agentMessageBase.extend({
    role: z.literal('todo'),
    /** 卡片标题（九步 TODO 卡=节标题）；无标题的通用任务清单为 null/缺省。 */
    title: z.string().min(1).max(agentLimits.todoTitle).nullish(),
    /** 始终渲染线程内最新一份 todo；旧 todo 由前端折叠。 */
    items: z.array(agentTodoItem).min(1).max(agentLimits.todoItemCount),
  }),
  agentMessageBase.extend({
    role: z.literal('event'),
    /** 系统事实的判别键（如 plan_drafted / approval_blocked / run_failed / stop_done）。 */
    kind: z.string().min(1),
    detail: z.string().max(agentLimits.eventDetail).nullable(),
    level: z.enum(['info', 'ok', 'err']),
    /**
     * 九步步级事件的语义字段（arch/05 §6；前端步活动卡按节/步聚类的依据）：
     * 旧事件与 plan 阶段事件无这些键，nullish 兼容。**必须声明**——读侧
     * `agentMessageView.parse` 会剥离未声明键，漏声明聚类就静默失效。
     */
    sectionId: z.string().nullish(),
    sectionTitle: z.string().max(agentLimits.sectionTitle).nullish(),
    step: z.number().int().min(1).max(9).nullish(),
    /** 本轮小结计数（production_completed 专用；前端小结卡与挂起节重试入口）。 */
    completed: z.number().int().min(0).nullish(),
    total: z.number().int().min(0).nullish(),
    suspendedSectionIds: z.array(z.string()).nullish(),
  }),
])

export const sendMessageRequest = z.object({
  /** 上限 20000：目录先验可整段粘贴进对话（与旧起草表单同量级）。 */
  text: z.string().min(1).max(agentLimits.userText),
})

export const sendMessageResponse = z.object({
  /** 回显落库后的 user 消息（含 seq）；agent 回复经流端点增量到达。 */
  message: agentMessageView,
})

export const answerQuestionRequest = z.object({
  optionIndex: z.number().int().min(0),
  /** 附带的自由文本说明；与所选选项一起回显并进入模型上下文。 */
  note: z.string().max(agentLimits.answerNote).optional(),
})

export const answerQuestionResponse = z.object({
  /** 回显落库后的 answer 消息；确定性动作结果以 event 消息经流端点到达。 */
  message: agentMessageView,
})

export const stopAgentRunResponse = z.object({
  /** true = 已对在途对话任务发出取消请求（引擎在轮边界安全中止并落事件）。 */
  stopped: z.boolean(),
})

/**
 * 「进行中」的助手状态（arch/08 §3 流式口径）：本轮还在跑时，Agent 已产出的
 * 正文、思考与工具调用。轮次结束后清空（最终消息落库即取代它）。
 *
 * 它是**快照的一部分**而非增量消息——正文是累积值，前端整段替换即可。
 */
export const agentLiveTurnView = z.object({
  /** 已产出的正文（累积）。 */
  text: z.string().max(agentLimits.assistantText),
  /** 已产出的思考过程（累积）。前端默认折叠，只留「思考中」指示。 */
  thinking: z.string().max(agentLimits.assistantThinking),
  /** 已发起的工具调用（进行中为 'running'）。 */
  tools: z.array(agentToolEventView).max(agentLimits.toolCount),
  /** 最后一次更新时刻（ISO）；超期未更新的视为过期，不呈现。 */
  updatedAt: z.string(),
})

export const agentStreamResponse = z.object({
  /** 自 cursor 起的新消息（首拉为空 cursor 时给全量）。 */
  messages: z.array(agentMessageView),
  /** 增量游标：下次带回来只取 seq 更大的消息。 */
  cursor: z.number().int().min(0),
  /** 该线程是否有在途 agent run（驱动 typing 态）。 */
  agentBusy: z.boolean(),
  /** 未回答的确认卡消息 id；有值时右栏「去对话处理」可定位。 */
  pendingQuestionId: z.string().regex(idShape.agentMessage).nullable(),
  /** 本轮「进行中」的助手状态；无在途轮次时为 null。 */
  live: agentLiveTurnView.nullable(),
})

// ------------------------------------------------------------------ 写入裁剪

/**
 * 写路径按 role 统一裁剪（arch/08 §4）：契约上限与写入上限此前各说一套，
 * 一条超长消息会让整段对话读不出来。截断统一收在这里（截断处补省略号），
 * 长度仍 ≤ 上限——调用点不必各自记得裁。
 *
 * 只裁长度与个数，不改结构：结构坏数据（缺字段等）裁不出来，由读路径降级。
 */
function clipText(value: unknown, max: number): string {
  if (typeof value !== 'string') return ''
  return value.length > max ? `${value.slice(0, max - 1)}…` : value
}

function clipNullableText(value: unknown, max: number): string | null {
  return typeof value === 'string' ? clipText(value, max) : null
}

export function clampAgentPayload(
  role: AgentMessageView['role'],
  payload: Record<string, unknown>,
): Record<string, unknown> {
  switch (role) {
    case 'user':
      return { ...payload, text: clipText(payload.text, agentLimits.userText) }
    case 'assistant': {
      const tools = Array.isArray(payload.tools) ? payload.tools : []
      return {
        ...payload,
        text: clipText(payload.text, agentLimits.assistantText),
        ...(typeof payload.thinking === 'string'
          ? { thinking: clipText(payload.thinking, agentLimits.assistantThinking) }
          : {}),
        tools: tools.slice(0, agentLimits.toolCount).map((tool) => {
          const item = (tool ?? {}) as Record<string, unknown>
          return { ...item, argsSummary: clipText(item.argsSummary, agentLimits.toolArgs) }
        }),
      }
    }
    case 'question': {
      const question = (payload.question ?? {}) as Record<string, unknown>
      const options = Array.isArray(question.options) ? question.options : []
      return {
        ...payload,
        question: {
          ...question,
          text: clipText(question.text, agentLimits.questionText),
          options: options.slice(0, agentLimits.optionCount).map((option) => {
            const item = (option ?? {}) as Record<string, unknown>
            return {
              ...item,
              label: clipText(item.label, agentLimits.optionLabel),
              description: clipNullableText(item.description, agentLimits.optionDescription),
            }
          }),
        },
      }
    }
    case 'answer':
      return {
        ...payload,
        label: clipText(payload.label, agentLimits.optionLabel),
        ...(typeof payload.note === 'string'
          ? { note: clipText(payload.note, agentLimits.answerNote) }
          : {}),
      }
    case 'todo': {
      const items = Array.isArray(payload.items) ? payload.items : []
      return {
        ...payload,
        ...(typeof payload.title === 'string'
          ? { title: clipText(payload.title, agentLimits.todoTitle) }
          : {}),
        items: items.slice(0, agentLimits.todoItemCount).map((item) => {
          const entry = (item ?? {}) as Record<string, unknown>
          return { ...entry, content: clipText(entry.content, agentLimits.todoItem) }
        }),
      }
    }
    case 'event':
      return {
        ...payload,
        ...(typeof payload.detail === 'string'
          ? { detail: clipText(payload.detail, agentLimits.eventDetail) }
          : {}),
        ...(typeof payload.sectionTitle === 'string'
          ? { sectionTitle: clipText(payload.sectionTitle, agentLimits.sectionTitle) }
          : {}),
      }
  }
}

export type AgentPhase = z.infer<typeof agentPhase>
export type AgentTodoItem = z.infer<typeof agentTodoItem>
export type AgentQuestionOption = z.infer<typeof agentQuestionOption>
export type AgentToolEventView = z.infer<typeof agentToolEventView>
export type AgentLiveTurnView = z.infer<typeof agentLiveTurnView>
export type AgentMessageView = z.infer<typeof agentMessageView>
export type SendMessageRequest = z.infer<typeof sendMessageRequest>
/**
 * 模型/上游错误的教师口径归一（前后端同源纯函数）：上游报错（含整段 JSON
 * 响应体）不原样呈现给教师——归一成「发生了什么 + 该找谁」的一句话；兜底
 * 分支带截断摘要供排查。引擎落 run_failed 事件时用，大纲生成页渲染存量
 * 旧事件时也用（旧文案是原始报错，不归一会把 JSON 怼给教师）。
 */
const MODEL_ERROR_PATTERNS: { re: RegExp; text: string }[] = [
  {
    re: /429|配额|用量上限|额度|quota|rate.?limit|token ?plan|积分|insufficient/i,
    text: '模型额度已用尽——请联系运营补充额度或更换模型',
  },
  {
    re: /\b40[13]\b|鉴权|密钥无效|api ?key|unauthorized|forbidden/i,
    text: '模型密钥无效或无权限——请联系运营检查模型配置',
  },
  {
    re: /没有可用模型|未配置模型|无可用模型|no (default )?model|model_not_configured|未绑定/i,
    text: '还没有可用的模型配置——请联系运营在运营控制台配置并绑定',
  },
  {
    re: /超时|timeout|etimedout/i,
    text: '模型响应超时——稍后重试',
  },
  {
    re: /连接失败|网络|network|enotfound|econnrefused|econnreset|fetch failed|service unavailable/i,
    text: '模型连接失败——稍后重试',
  },
]

export function friendlyModelError(message: string): string {
  for (const { re, text } of MODEL_ERROR_PATTERNS) {
    if (re.test(message)) return text
  }
  const brief = message.replace(/\s+/g, ' ').slice(0, 120)
  return `模型调用失败——稍后重试或联系运营（${brief}）`
}

export type SendMessageResponse = z.infer<typeof sendMessageResponse>
export type AnswerQuestionRequest = z.infer<typeof answerQuestionRequest>
export type AnswerQuestionResponse = z.infer<typeof answerQuestionResponse>
export type AgentStreamResponse = z.infer<typeof agentStreamResponse>
export type StopAgentRunResponse = z.infer<typeof stopAgentRunResponse>
