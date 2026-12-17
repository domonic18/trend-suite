import { z } from 'zod'
import { idShape } from './ids'

/**
 * Agent 对话交互（arch/08 v9，教师端需求 T7/T8/T11/T21）——transcript 单源。
 *
 * 消息流的唯一真相源 = 追加式事件日志 `agent_events`：教师消息、Agent 叙述、
 * 思考 / 读取文件 / 调用工具的活动行、执行计划（TODO 前置）、统一确认
 * （ask / answer）、系统留痕——全部是事件。界面由 `fold(events) ⊕ live` 推导，
 * 不从队列表 / live 行 / 消息表 / 节运行列四真相源拼装。
 *
 * 轮次边界显式：每轮工作 run_started 开、run_ended 收口；活性 = 事件新鲜度
 * < 5s（服务端算 `alive`，前端只渲染）。
 *
 * 红线：确认类动作不经模型执行——「批准」等由服务端按教师所选选项确定性
 * 执行，模型没有对应工具。
 */

export const agentPhase = z.enum(['plan', 'production'])

/**
 * 工具名（唯一真相源）：服务端装配工具、系统提示词的白名单从这里取；
 * 工序名 / 操作类别 / 定向提示等元数据在 agent-tools.ts 的 registry。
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
} as const

export type AgentToolName = (typeof AGENT_TOOL)[keyof typeof AGENT_TOOL]

/**
 * 每个阶段的工具白名单（arch/08 §4.3）：模型能看到的工具就这些。
 * 批准不在白名单——确认类动作只由服务端按教师所选选项确定性执行（红线）。
 * 本表只管对话车道（agent-chat 引擎）；节级制作 Agent 是另一个运行时，其工具集
 * （六产物 write 工具 + 证据工具 + todo_write 自拟待办清单）在 production/tools.ts 配装。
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
    AGENT_TOOL.askQuestion,
  ],
}

/**
 * ask 选项可绑的确定性动作（服务端执行，不经模型——arch/08 §5 红线）。
 * 模型卡（source='agent'）的选项不带动作。节做完不问审阅——没有逐节的
 * 批准/重做动作，节级返工走 retry_section（工作区就地重试）。
 */
export const AGENT_BOUND_ACTION = {
  approvePlan: 'approve_plan',
  revisePlan: 'revise_plan',
  resumeProduction: 'resume_production',
  retrySection: 'retry_section',
} as const

export type AgentBoundAction = (typeof AGENT_BOUND_ACTION)[keyof typeof AGENT_BOUND_ACTION]

/**
 * 事件判别键（唯一真相源，arch/08 §2 词表）：写入按 kind 穷举；读侧对未登记
 * kind 跳过不出项，不崩帧。
 */
export const AGENT_EVENT_KIND = {
  userMessage: 'user_message',
  assistantMessage: 'assistant_message',
  runStarted: 'run_started',
  runEnded: 'run_ended',
  plan: 'plan',
  planItem: 'plan_item',
  thinking: 'thinking',
  toolCall: 'tool_call',
  ask: 'ask',
  answer: 'answer',
  note: 'note',
} as const

export type AgentEventKind = (typeof AGENT_EVENT_KIND)[keyof typeof AGENT_EVENT_KIND]

/**
 * note 事件的系统事实词表（noteKind）：节状态、起草进度、控制动作留痕。
 * note 是审计事件——**一律不进对话流渲染**（唤醒语义与测试断言在服务端），
 * 前端只认两个特例：productionCompleted 升级成小结卡、planApproved 前插阶段分界。
 */
export const AGENT_NOTE_KIND = {
  planDrafting: 'plan_drafting',
  planDrafted: 'plan_drafted',
  draftFailed: 'draft_failed',
  draftRetrying: 'draft_retrying',
  planApproved: 'plan_approved',
  planTweaked: 'plan_tweaked',
  approvalBlocked: 'approval_blocked',
  actionUnknown: 'action_unknown',
  chatStopped: 'chat_stopped',
  emptyReply: 'empty_reply',
  runFailed: 'run_failed',
  runInterrupted: 'run_interrupted',
  productionStarted: 'production_started',
  productionCompleted: 'production_completed',
  productionFailed: 'production_failed',
  productionStopped: 'production_stopped',
  productionResumed: 'production_resumed',
  sectionRetried: 'section_retried',
  quotesResynced: 'quotes_resynced',
  /** 节级事实：节挂起待人工 / 节失败（带人话原因）。 */
  sectionSuspended: 'section_suspended',
  sectionFailed: 'section_failed',
  /** 轻量编辑留痕（T17）：正文保存 / 回退、换图 / 删图 / 上传、K 线属性改动。 */
  sectionBodyEdited: 'section_body_edited',
  sectionBodyReverted: 'section_body_reverted',
  figureReplaced: 'figure_replaced',
  figureRemoved: 'figure_removed',
  figureUploaded: 'figure_uploaded',
  caseStocksEdited: 'case_stocks_edited',
  /** 质量复核（T12 软门禁）：返工一轮仍不达标、已放行但标记「质量待改」。 */
  sectionQualityFlagged: 'section_quality_flagged',
  /** 追加素材决策（T9）：A / B / C 执行或重复触发回显的审计留痕。 */
  materialAppended: 'material_appended',
} as const

export type AgentNoteKind = (typeof AGENT_NOTE_KIND)[keyof typeof AGENT_NOTE_KIND]

/** 轮次 outcome（run_ended 必写；interrupted 由崩溃重认领路径补写）。 */
export const agentRunOutcome = z.enum(['completed', 'stopped', 'failed', 'suspended', 'interrupted'])

/** 活动行的操作类别：读取文件 / 写入 / 检索 / 动作。 */
export const agentToolOp = z.enum(['read', 'write', 'search', 'action'])

/** 待办条目的状态：pending=未开始/回退、active=进行中、done=完成、skipped=跳过、suspended=挂起待人工。 */
export const agentPlanItemState = z.enum(['pending', 'active', 'done', 'skipped', 'suspended'])

/**
 * 长度上限（唯一真相源）：契约 schema 与写路径裁剪共用同一组常量——
 * 契约与写入各说一套时，一条超长事件会让整段对话读不出来。
 */
export const agentLimits = {
  userText: 20000,
  assistantText: 20000,
  thinkingText: 20000,
  questionText: 2000,
  optionLabel: 60,
  optionDescription: 300,
  optionCount: 6,
  answerNote: 1000,
  planTitle: 200,
  planItemLabel: 200,
  /** 覆盖单课目录上限（40 课时）+ 余量，避免课程级总计划被静默截断。 */
  planItemCount: 45,
  toolLabel: 60,
  toolArgs: 300,
  toolName: 100,
  runSummary: 500,
  noteText: 500,
  sectionTitle: 200,
  /** 页面操作留痕的来源标签（「建课」「选择素材」…）：教师可见短语。 */
  originLabel: 30,
} as const

// ------------------------------------------------------------------ 事件视图

const agentEventBase = z.object({
  id: z.string().regex(idShape.agentEvent),
  threadId: z.string().regex(idShape.thread),
  /** 全局单调游标（SSE Last-Event-ID 口径）。 */
  seq: z.number().int().min(1),
  /** 轮次分组：chat 每轮一个；production 每节一轮一个；系统留痕可空。 */
  runId: z.string().regex(idShape.agentRun).nullable(),
  createdAt: z.string(),
  /** 产生该事件的模型调用账目（无模型调用的事件为 null）。 */
  aiRunId: z.string().regex(idShape.aiRun).nullable(),
})

/**
 * ask 的选项：标签 + 一句说明 + 推荐位。server 卡的绑定动作不进契约
 * （zod strip，双轨分流依据）。recommended 由写路径保证至多一项；
 * 存量事件无此键，缺省即无推荐。
 */
export const agentQuestionOption = z.object({
  label: z.string().min(1).max(agentLimits.optionLabel),
  description: z.string().max(agentLimits.optionDescription).nullable(),
  recommended: z.boolean().optional(),
})

export const agentEventView = z.discriminatedUnion('kind', [
  agentEventBase.extend({
    kind: z.literal(AGENT_EVENT_KIND.userMessage),
    text: z.string().min(1).max(agentLimits.userText),
    /** 非空 = 由页面动作自动合成的留痕（建课 / 选择素材 / 重新起草…），
     *  渲染成「页面操作 · {origin}」与教师键入消息区分；键入消息为 null。
     *  存量行无此键，缺省 null。 */
    origin: z.string().min(1).max(agentLimits.originLabel).nullable().default(null),
  }),
  agentEventBase.extend({
    kind: z.literal(AGENT_EVENT_KIND.assistantMessage),
    text: z.string().max(agentLimits.assistantText),
    /** 产生该段叙述的节标题（并行节分辨）；方案期为 null。 */
    sectionTitle: z.string().max(agentLimits.sectionTitle).nullable(),
  }),
  agentEventBase.extend({
    kind: z.literal(AGENT_EVENT_KIND.runStarted),
    runKind: agentPhase,
    sectionId: z.string().nullable(),
    sectionTitle: z.string().max(agentLimits.sectionTitle).nullable(),
  }),
  agentEventBase.extend({
    kind: z.literal(AGENT_EVENT_KIND.runEnded),
    outcome: agentRunOutcome,
    /** 教师可见的轮次收口语（停止说明 / 失败人话原因）；null = 无。 */
    summary: z.string().max(agentLimits.runSummary).nullable(),
  }),
  /** 待办清单：runId=null 为引擎维护的课程级总执行计划（新一轮原位替换）；runId 非空为对话车道模型 todo_write 自拟清单。 */
  agentEventBase.extend({
    kind: z.literal(AGENT_EVENT_KIND.plan),
    title: z.string().max(agentLimits.planTitle).nullable(),
    items: z.array(
      z.object({
        id: z.string().min(1),
        label: z.string().min(1).max(agentLimits.planItemLabel),
        /** 分组小标题：课程级总计划填所属章名（节标题是章内序号，脱离章读不懂）；对话车道清单不填。 */
        group: z.string().max(agentLimits.planItemLabel).nullable().optional(),
      }),
    ).min(1).max(agentLimits.planItemCount),
  }),
  /** 待办项翻态：runId=null 路由到课程级总计划（按 section-<sectionId> 寻址）；runId 非空路由到同轮清单。 */
  agentEventBase.extend({
    kind: z.literal(AGENT_EVENT_KIND.planItem),
    itemId: z.string().min(1),
    state: agentPlanItemState,
  }),
  agentEventBase.extend({
    kind: z.literal(AGENT_EVENT_KIND.thinking),
    text: z.string().max(agentLimits.thinkingText),
    durationMs: z.number().int().min(0),
  }),
  /**
   * 活动行（思考 / 读取文件 / 调用工具统一形态）：label 是人话工序名，
   * argsSummary / resultSummary 是教师视角摘录——原始 JSON 与文件路径不落。
   */
  agentEventBase.extend({
    kind: z.literal(AGENT_EVENT_KIND.toolCall),
    callId: z.string().min(1),
    name: z.string().min(1).max(agentLimits.toolName),
    label: z.string().min(1).max(agentLimits.toolLabel),
    op: agentToolOp,
    argsSummary: z.string().max(agentLimits.toolArgs).nullable(),
    resultSummary: z.string().max(agentLimits.toolArgs).nullable(),
    ok: z.boolean(),
    durationMs: z.number().int().min(0).nullable(),
    sectionTitle: z.string().max(agentLimits.sectionTitle).nullable(),
  }),
  /** 统一确认（AskUserQuestion 形态）：askId = 本事件 id。 */
  agentEventBase.extend({
    kind: z.literal(AGENT_EVENT_KIND.ask),
    question: z.string().min(1).max(agentLimits.questionText),
    options: z.array(agentQuestionOption).min(2).max(agentLimits.optionCount),
    source: z.enum(['agent', 'server']),
    sectionId: z.string().nullable(),
    sectionTitle: z.string().max(agentLimits.sectionTitle).nullable(),
  }),
  agentEventBase.extend({
    kind: z.literal(AGENT_EVENT_KIND.answer),
    askId: z.string().regex(idShape.agentEvent),
    optionIndex: z.number().int().min(0),
    label: z.string().min(1).max(agentLimits.optionLabel),
    note: z.string().max(agentLimits.answerNote).nullable(),
  }),
  /** 审计留痕（不进对话流渲染）：节状态事实、教师直改、控制动作、运行中断说明。 */
  agentEventBase.extend({
    kind: z.literal(AGENT_EVENT_KIND.note),
    noteKind: z.string().min(1).nullable(),
    text: z.string().min(1).max(agentLimits.noteText),
    level: z.enum(['info', 'ok', 'err']),
    sectionId: z.string().nullable(),
    sectionTitle: z.string().max(agentLimits.sectionTitle).nullable(),
    retryable: z.boolean(),
  }),
])

// ------------------------------------------------------------------ live 覆盖层

/** 在途工具行（live 覆盖层）：收口后由 tool_call 事件取代。 */
export const agentLiveToolView = z.object({
  callId: z.string().min(1),
  name: z.string().min(1).max(agentLimits.toolName),
  label: z.string().min(1).max(agentLimits.toolLabel),
  op: agentToolOp,
  argsSummary: z.string().max(agentLimits.toolArgs).nullable(),
  status: z.enum(['running', 'ok', 'err']),
  durationMs: z.number().int().min(0).nullable(),
  sectionTitle: z.string().max(agentLimits.sectionTitle).nullable(),
})

/**
 * 「进行中」覆盖层（arch/08 §2）：在途分片的运输层——worker 写、web 读，
 * 轮次结束先写末帧再删行。durables 全在事件里，live 可丢弃可重建。
 */
export const agentLiveTurnView = z.object({
  runId: z.string().regex(idShape.agentRun).nullable(),
  text: z.string().max(agentLimits.assistantText),
  thinking: z.string().max(agentLimits.thinkingText),
  tools: z.array(agentLiveToolView).max(20),
  updatedAt: z.string(),
})

export const agentStreamResponse = z.object({
  /** 自 cursor 起的新事件（首拉 cursor=0 给全量窗口）。 */
  events: z.array(agentEventView),
  cursor: z.number().int().min(0),
  /** 活性（服务端算：run_started 无 run_ended 且事件新鲜度 < 5s）。 */
  alive: z.boolean(),
  /** 最新未答 ask 的 id；有值时界面渲染统一确认。 */
  pendingAskId: z.string().regex(idShape.agentEvent).nullable(),
  live: agentLiveTurnView.nullable(),
})

// ------------------------------------------------------------------ 端点负载

export const sendMessageRequest = z.object({
  text: z.string().min(1).max(agentLimits.userText),
  /** 页面动作合成消息的来源标签；教师键入时不传。 */
  origin: z.string().min(1).max(agentLimits.originLabel).optional(),
  /**
   * 是否叫醒模型开新一轮对话（缺省 true）。页面动作留痕（如建课）可只留痕：
   * Agent 等素材挑选等真正有活干的动作再起跑。
   */
  wake: z.boolean().optional(),
})

export const sendMessageResponse = z.object({
  event: agentEventView,
})

export const answerQuestionRequest = z.object({
  optionIndex: z.number().int().min(0),
  note: z.string().max(agentLimits.answerNote).optional(),
})

export const answerQuestionResponse = z.object({
  event: agentEventView,
})

export const stopAgentRunResponse = z.object({
  stopped: z.boolean(),
})

// ------------------------------------------------------------------ 写入裁剪

function clipText(value: unknown, max: number): string {
  if (typeof value !== 'string') return ''
  return value.length > max ? `${value.slice(0, max - 1)}…` : value
}

function clipNullableText(value: unknown, max: number): string | null {
  return typeof value === 'string' ? clipText(value, max) : null
}

/** 写路径按 kind 统一裁剪（只裁长度与个数，不改结构）。 */
export function clampAgentPayload(
  kind: AgentEventKind,
  payload: Record<string, unknown>,
): Record<string, unknown> {
  switch (kind) {
    case AGENT_EVENT_KIND.userMessage:
      return {
        ...payload,
        text: clipText(payload.text, agentLimits.userText),
        origin: clipNullableText(payload.origin, agentLimits.originLabel),
      }
    case AGENT_EVENT_KIND.assistantMessage:
      return {
        ...payload,
        text: clipText(payload.text, agentLimits.assistantText),
        sectionTitle: clipNullableText(payload.sectionTitle, agentLimits.sectionTitle),
      }
    case AGENT_EVENT_KIND.thinking:
      return { ...payload, text: clipText(payload.text, agentLimits.thinkingText) }
    case AGENT_EVENT_KIND.plan: {
      const items = Array.isArray(payload.items) ? payload.items : []
      return {
        ...payload,
        title: clipNullableText(payload.title, agentLimits.planTitle),
        items: items.slice(0, agentLimits.planItemCount).map((item) => {
          const entry = (item ?? {}) as Record<string, unknown>
          return {
            ...entry,
            label: clipText(entry.label, agentLimits.planItemLabel),
            group: clipNullableText(entry.group, agentLimits.planItemLabel),
          }
        }),
      }
    }
    case AGENT_EVENT_KIND.toolCall:
      return {
        ...payload,
        label: clipText(payload.label, agentLimits.toolLabel),
        name: clipText(payload.name, agentLimits.toolName),
        argsSummary: clipNullableText(payload.argsSummary, agentLimits.toolArgs),
        resultSummary: clipNullableText(payload.resultSummary, agentLimits.toolArgs),
        sectionTitle: clipNullableText(payload.sectionTitle, agentLimits.sectionTitle),
      }
    case AGENT_EVENT_KIND.ask: {
      const options = Array.isArray(payload.options) ? payload.options : []
      // 推荐位至多一项：多标时第一项生效（渲染与文案都按「唯一推荐」承诺）。
      let recommendedTaken = false
      return {
        ...payload,
        question: clipText(payload.question, agentLimits.questionText),
        options: options.slice(0, agentLimits.optionCount).map((option) => {
          const item = (option ?? {}) as Record<string, unknown>
          const next: Record<string, unknown> = {
            ...item,
            label: clipText(item.label, agentLimits.optionLabel),
            description: clipNullableText(item.description, agentLimits.optionDescription),
          }
          const recommended = item.recommended === true && !recommendedTaken
          if (recommended) {
            recommendedTaken = true
            next.recommended = true
          } else {
            delete next.recommended
          }
          return next
        }),
        sectionTitle: clipNullableText(payload.sectionTitle, agentLimits.sectionTitle),
      }
    }
    case AGENT_EVENT_KIND.answer:
      return {
        ...payload,
        label: clipText(payload.label, agentLimits.optionLabel),
        note: clipNullableText(payload.note, agentLimits.answerNote),
      }
    case AGENT_EVENT_KIND.note:
      return {
        ...payload,
        text: clipText(payload.text, agentLimits.noteText),
        sectionTitle: clipNullableText(payload.sectionTitle, agentLimits.sectionTitle),
      }
    case AGENT_EVENT_KIND.runStarted:
      return {
        ...payload,
        sectionTitle: clipNullableText(payload.sectionTitle, agentLimits.sectionTitle),
      }
    case AGENT_EVENT_KIND.runEnded:
      return { ...payload, summary: clipNullableText(payload.summary, agentLimits.runSummary) }
    case AGENT_EVENT_KIND.planItem:
      return payload
  }
}

export type AgentPhase = z.infer<typeof agentPhase>
export type AgentToolOp = z.infer<typeof agentToolOp>
export type AgentPlanItemState = z.infer<typeof agentPlanItemState>
export type AgentQuestionOption = z.infer<typeof agentQuestionOption>
export type AgentEventView = z.infer<typeof agentEventView>
export type AgentLiveToolView = z.infer<typeof agentLiveToolView>
export type AgentLiveTurnView = z.infer<typeof agentLiveTurnView>
export type AgentRunOutcome = z.infer<typeof agentRunOutcome>
export type AgentStreamResponse = z.infer<typeof agentStreamResponse>
export type SendMessageRequest = z.infer<typeof sendMessageRequest>
export type SendMessageResponse = z.infer<typeof sendMessageResponse>
export type AnswerQuestionRequest = z.infer<typeof answerQuestionRequest>
export type AnswerQuestionResponse = z.infer<typeof answerQuestionResponse>
export type StopAgentRunResponse = z.infer<typeof stopAgentRunResponse>

// ------------------------------------------------------------------ 错误口径归一

/**
 * 模型/上游错误的教师口径归一（前后端同源纯函数）：上游报错（含整段 JSON
 * 响应体）不原样呈现给教师——归一成「发生了什么 + 该找谁」的一句话；兜底
 * 分支带截断摘要供排查。
 */
const MODEL_ERROR_PATTERNS: { re: RegExp; text: string }[] = [
  {
    re: /429|配额|用量上限|额度|quota|rate.?limit|token ?plan|积分|insufficient|预算|budget/i,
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
    re: /llm_canceled|调用已取消/,
    text: '本节运行超过时间上限被取消——稍后自动重试',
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
  // 上游偶发空 message 的错误：空摘要会拼出「（）」，兜住。
  const brief = message.replace(/\s+/g, ' ').trim().slice(0, 120)
  return `模型调用失败——稍后重试或联系运营（${brief || '原因不明，请稍后重试'}）`
}
