# 08 教师端 Agent 对话交互实现方案

> 适用范围：课程工作台（`/workbench/courses/[id]`，方案期与制作期同一页面按阶段渲染；无兼容路由——旧 `/plan` `/production` 已删除，系统未投产不留过渡层）。
> 前置文档：arch/02（领域模块与队列）、arch/03（存储模型）、arch/05（内容生产链路）、arch/07（模型与计费）。
> 原型：`prototype/teacher-plan.html`、`prototype/teacher-studio.html`（`chat-center` 中置对话布局）。

## 1. 目标与交互模型

同一语义割裂两处（左栏 InterruptCard 批准表单、右栏 AgentRail composer）统一为**一个对话主轴 + 一个产物面板**：

```
┌────────┬──────────────────────────┬────────────────────────┐
│ 课程栏  │   Agent 对话流（中栏）      │  工作区（右栏，页签式）    │
│(既有)   │  · TODO 面板（页首常驻）    │  一整个工作区页面：头部页签 │
│        │  · 消息流（user/assistant/ │  切换产物（方案页：大纲 /  │
│        │    question/answer/event） │  术语 / 分节 / 轨迹；    │
│        │  · AskQuestion 确认卡      │  制作台：课件 / 出处 / 课时│
│        │  · 快捷指令（一点即发）      │  内容即产物，微调即生效    │
│        │  · composer（自由输入）     │  只呈现与微调，无工作交互  │
└────────┴──────────────────────────┴────────────────────────┘
```

课程页按「大纲是否确认」分两段（教师端需求 T8 大纲优先交互）：**未确认 = 单列大纲生成页**（仿 ai-presentaions generate 页：课程主题卡 + 参与素材卡 + 大纲卡 + 底部「确认大纲，开始制作」，见 §6）；**已确认 = 对话工作区**——对话为主（中栏）+ 右栏页签工作区（页签就是产物本体，点页签看产物、微调即生效；宽约 340–680px 可拖拽，键盘可调、双击复位，宽度与激活页签本地持久化）。面包屑在对话流顶部第一行；右栏顶部不放按钮——批准、停止/继续等动作全部在对话流内完成；不放状态横幅与运行条——状态由工作区页签头与对话流承载。

**右栏是纯工作区**：工作交互（批准、停止、继续、重试节、失败后的重提）只在对话区，且对话区内只有三种交互——自由文本（composer）、AskQuestion 确认卡（点选即答、可附自由文本说明）、快捷指令（一点即发，不回填 composer）。右栏只呈现产物与**结构化微调**：微调不经 LLM（点即生效），但每次改动都要留痕进对话流（§1 不变量 2）。**唯一的例外是 K 线页签的「同步行情」**：取数是读侧补数，直连拉行情源不经 Agent（§4.1 例外 7）。

六条不变量：

1. **对话是真多轮 LLM 对话**，不是「指令 → 固定动作」映射；composer 的自由文本进模型上下文。
2. **右栏微调即点即生效**，走既有确定性端点，**不经 LLM、不触发 agent run**；每次调整记入版本轨迹，**并在对话流里留一条事实事件**（`plan_tweaked`：改了哪一章、当前版本）——右栏是「看得见的产物」，但改动本身必须回到对话流，否则教师说过什么、改过什么在对话里断档，Agent 也无从知道方案已变。
3. **需要用户确认的事，一律 AskQuestion 卡，且发卡即真中断**：`ask_question` 注册 deepagents `interruptOn`（`allowedDecisions: ['respond']`）——模型一调用，LangGraph 图在工具执行前暂停，本轮 run 收口；教师作答（点选 + 可选附言）后引擎以 `Command({resume:{decisions}})` 从断点续跑。跳过未答的卡直接发消息同样续跑（教师原文作为 respond 决定）。发卡前的「提示词纪律约束」不再存在——机制上模型不可能发卡后继续执行。
4. **确认类动作不经 LLM 执行**（红线，见 §5）：`approve_plan` 等不是模型工具；「批准」选项由答案处理器按所选选项确定性调用既有服务端逻辑，保留全部权限与门禁检查。
5. **制作进度由右栏看板按节承载，对话流只留对话与事实行**：生产引擎不再写进度 `todo`（方案期起草步骤仍写，前端在对话流页首以常驻折叠面板渲染线程内最新一份）；模型调用按节聚合、失败与挂起以事件消息呈现（arch/05 §6）；工具调用折叠为消息内事件组（带耗时）。
6. **所有工作交互只在对话区，右栏是纯工作区**：对话区内只有自由文本、确认卡、快捷指令三种交互；右栏只呈现产物与微调。

消息流节点类型（`role` 判别）：`user`（右对齐）、`assistant`（markdown 正文 + 工具事件组）、`question`（确认卡，`source` 区分 agent 中断卡 / server 补发卡）、`answer`（所选选项 + 附言回显）、`todo`（最新一份，页首常驻）、`event`（系统事实，连续同类折叠）。

## 2. 数据模型（迁移 `017_agent_chat.sql`、`021_agent_chat_thread.sql`、`022_agent_live_turn.sql`、`023_agent_thread_one_per_course.sql`，见各文件）

要点：**一门课一条 open 线程**（部分唯一索引 `(course_id) WHERE status='open'`），`phase` 是「当前阶段」这个**可变属性**；`agent_messages` 按 `seq` 单调追加，`payload` 按 role 判别：

- **一课一线程**：此前是「每课每 phase 至多一个 open 线程」——方案批准后另起一条 production 线程，方案阶段的对话留在旧线程里，教师在制作台读到的是一段空对话。现在 phase 只是线程的一个属性：批准时在批准事务里把它翻成 `production`（`setThreadPhase`），**对话不换线程**。引擎按 `thread.phase` 取工具集与系统提示词，翻完即生效。
  - 存量合并（迁移 023）：同一课有多条 open 线程时保留方案线程（`phase='plan'`，装着方案期对话），其余线程的消息搬过去并置 `closed`。`agent_messages.seq` 是**全局 `bigserial NOT NULL UNIQUE`**，两条线程的消息在全局 seq 上天然连续有序，**搬迁后无需重排序号**（重排反而会撞唯一键）。被并掉线程的 checkpoint 行（`chat/<被并线程id>`）一并清掉——生产 Agent 从保留线程的链续跑。
  - 线程解析只有一种口径：`findOpenThread(courseId)` / `ensureCourseThread(courseId, phase)` 都不带 phase 过滤（phase 只在建线程时用）。此前「找其它线程的待处理输入」（`findPendingThreadOtherThan`）一课一线程后恒为 null，已删除。
- question：`question: { text, options: [{ label, description?, action?, planId?, sectionId? }], answeredIndex }` + **`source: 'agent' | 'server'`**（分流键：agent = 模型中断卡，answer 走 Command(resume)；server = 服务端补发卡，answer 走确定性动作。存量行无 source 按 server）。
- answer：`{ questionMessageId, optionIndex, label, note? }`——**note 为教师点选时附带的自由文本**（≤1000 字），随 answer 回显并进入模型上下文。
- 消息只追加不更新；唯一例外仍是 question 的 `answeredIndex` 由答案处理器原子回写一次（`UPDATE ... WHERE answeredIndex IS NULL RETURNING`）。
- agent 中断卡的恢复上下文不需要落库：LangGraph 的 pending interrupt 持久在 PostgresSaver checkpoint（`thread_id = chat/<threadId>`），引擎重建同构 agent 后 `getState` 即可取到。
- **`pipeline_jobs.thread_id`**（迁移 021）：会话任务的工作单元是**线程**，不再复用 `step` 列。入队即点名线程（`enqueueJob({threadId})`），去重键为「引用 + kind + thread_id」（部分唯一索引同步改）。
- 消息长度上限只有一处真相：`packages/contracts/src/agent-chat.ts` 的 `agentLimits`（写入按此裁剪，读取按此校验），契约上限与写入上限不再各说一套。
- **`agent_live_turns`**（迁移 022）：一线程一行的「进行中」累积态（`text` / `thinking` / `tools` / `updated_at`），worker 写、web 读——跨进程只有 DB 一条路（见 §3.1）。轮次结束删行；读时按 30s 过期判定（worker 崩了不留脏气泡）。

## 3. 契约与端点（`packages/contracts/src/agent-chat.ts`）

```ts
agentMessageView = { id, threadId, seq, createdAt, aiRunId } & (
  | { role: 'user'; text }
  | { role: 'assistant'; text; thinking?; tools: toolEventView[] }     // thinking=模型思考过程（折叠展示）
  | { role: 'question'; question: { text, options, answeredIndex }; source?: 'agent'|'server' }
  | { role: 'answer'; questionMessageId; optionIndex; label; note? }
  | { role: 'todo'; title?; items }
  | { role: 'event'; kind; detail?; level }
)
agentToolEventView = { name, argsSummary, latencyMs, status: 'ok'|'err'|'running'|null }
agentLiveTurnView  = { text, thinking, tools, updatedAt }               // 本轮「进行中」的助手状态
sendMessageRequest    = { text }                                   // ≤20000
answerQuestionRequest = { optionIndex, note? }                     // note ≤1000
stopAgentRunResponse  = { stopped: boolean }
agentStreamResponse   = { messages, cursor, agentBusy, pendingQuestionId, live }   // SSE 帧与轮询共用
```

`status` 的 `'running'` 只出现在「进行中」气泡里（工具已发起、结果未回）；落库的 assistant 消息只有 `'ok' | 'err' | null`。`live` 是**快照的一部分而非增量消息**——正文是累积值，前端整段替换即可。

**契约先行的一个坑**：`agentStreamResponse` 是普通 `z.object`，zod 默认 **strip 未知键**。契约里不先加 `live`，服务端 `agentStreamResponse.parse(...)` 会把它剥掉，前端永远收不到——而且不报错。同理 `live` 是必填字段（不是 `.optional()`）：漏发就当场校验失败，而不是静默没流式效果。

**常量表（唯一真相源，同一文件）**：`AGENT_TOOL`（工具名）、`AGENT_TOOL_WHITELIST`（每 phase 白名单）、`AGENT_BOUND_ACTION`（确认卡可绑的确定性动作）、`AGENT_EVENT_KIND`（系统事件判别键）。服务端装配工具、系统提示词的白名单、前端的中文标签表都从这里取——此前工具名散在服务端三个 tools 文件、引擎提示词与前端标签表里各自抄一份，加了工具而漏改提示词，模型就不知道它存在。

事件 `kind` 在契约里仍是**开放字符串**（`z.string().min(1)`）：前端遇到没登记的旧事件不该整帧崩掉；但**写**路径按 `AgentEventKind` 穷举（`recordSystemEvent` 的入参即该类型），新增事件必须先登记。

`model_call`（节级 Agent 的模型调用事实）**按节聚合成一行**：一节 agent 循环动辄几十次调用，逐次刷事件会把节事实淹没（生产实案：一次回放产物 24 次调用刷 24 行同质事件，教师没法读）。一行只记节名 / 次数 / 模型 / 总耗时 / 总 token（含失败计数），payload 带 `runIds` 数组供去重与对账（逐次明细在用量账本 `ai_runs` 按 runId 可查）。个别失败由主备切换兜底不标 err，全败才标；节失败自动重试（`section_failed`）与节挂起（`section_suspended`）各成一条带原因的事件。

**生产事件的语义字段必须进契约**：`model_call` / `section_failed` / `section_suspended` / `production_stopped` 的 payload 带 `sectionId` / `sectionTitle`（nullish 兼容旧事件），`production_completed` 带 `completed` / `total` / `suspendedSectionIds`——读侧 `agentMessageView.parse` 会剥离未声明键，契约不声明前端就收不到（与 §3 `live` 同一个坑），看板与事件流的按节聚类就静默失效。旧九步的 `step_*` 事件 kind 已从词表移除（历史消息照常 parse 成普通事件行，只是不再有专属折叠形态）。

端点（`producer` + 课程属主校验，会话鉴权同既有）：

| 端点 | 方法 | 行为 |
|---|---|---|
| `.../agent/[phase]/messages` | POST | 追加 user 消息 → 入 `agent_chat` job → 回显消息视图 |
| `.../agent/messages/[messageId]/answer` | POST | agent 卡先验「仍是最新未答卡」（否则 409 已被取代）→ 原子回写 → 落 answer（含 note）→ server 卡执行确定性动作 → 续跑 |
| `.../agent/[phase]/stream?cursor=` | GET | 增量轮询（**降级通道**，SSE 失联时前端自动切换） |
| `.../agent/[phase]/events?cursor=` | GET | **SSE 事件流（主通道）**：`text/event-stream`，帧 `id: <cursor>` + `event: agent` + data = `agentStreamResponse`；**有进行中内容时 300ms tick**、忙时 1s tick、空闲 2.5s，消息或元态（agentBusy/pendingQuestionId/live）变化才写帧，~15s 心跳注释行；**连接建立时鉴权一次**（后续 tick 不再查权限）；接受 `Last-Event-ID` 续传（与查询串 `cursor` 同一个口径：消息 seq，查询串优先）；连接 10 分钟主动收口由客户端重连；`AbortSignal` 断开即停。节奏与心跳等业务逻辑在 `service.agentEventsStream`，**路由层只做鉴权与转发**（薄路由）。鉴权只走 Authorization 头（无 Cookie），故客户端用 fetch 流式读取 + 手写 SSE 解析，不用 EventSource |
| `.../agent/[phase]/stop` | POST | 对本课程在途 `agent_chat` job 请求协作取消（引擎轮边界安全中止并落 `chat_stopped` 事件）；无可停任务返回 `{stopped:false}` |

`agentBusy` 是**线程级**：引擎把正在处理的线程 id 写进 job 的 `progress` 列，stream 据此只报本线程的 typing 态（queued 未认领时按「本线程有待处理输入」推导）。

### 3.1 流式口径（Agent 输出逐段可见）

一条链，五段。任一段断了，表现都是「对话静默停更」或「整段蹦出」，且**不报错**——所以每段各有单测钉住。

1. **模型通道支持流式**（`server/production/channel.ts`）
   - `TrendChatModel` 增 `streaming` 开关（**默认关**）：开着流式多一层分片合并的故障面；Agent 对话与生产节 Agent（§6 过程可见）这两条线开着。
   - 覆写 `_streamResponseChunks`：上游 `stream: true`，逐帧解析成 `ChatGenerationChunk`。双协议解析器在 `server/production/stream-parse.ts`（纯函数，可单测）——anthropic 的 `content_block_delta`（`thinking` / `text` / `input_json_delta`）与 openai 的 `delta.content` / `delta.reasoning_content` / `delta.tool_calls[]`（按 index 归并参数）。
   - **langchain 的流式闸门**：`_generateUncached` 只在「回调声明 prefer-streaming **且**模型覆写了 `_streamResponseChunks`」时才走流式通路，否则退回 `_generate`（一次性拿完整响应体）。`streamEvents(v2)` 自带的 `EventStreamCallbackHandler` 已声明 prefer-streaming，所以只差「覆写本方法」这一下。
   - **每片要自己发 token 事件**：core 1.x 的 `_generateUncached` 只聚合分片、不发事件，`on_chat_model_stream` 由模型侧 `runManager.handleLLMNewToken(...)` 发出（langchain 自带的测试模型同此口径）。不发这一下，引擎收不到事件，界面仍是一次性蹦出。
   - 用量挂在最后一片的 `usage_metadata` 上（否则 token 记账丢）。

2. **引擎把流接到「进行中」通道**（`server/agent-chat/engine.ts`）
   - `runTurn` 消费 `on_chat_model_stream`：累计正文与思考；`on_tool_start` / `on_tool_end` 记工具行的状态与耗时。
   - 思考**不入最终消息**（折叠呈现，只留「思考中」指示）；最终 assistant 消息仍按原口径落库。

3. **「进行中」状态的运输**（`server/agent-chat/live.ts`，迁移 `022_agent_live_turns.sql`）
   - worker 写、web 读，跨进程只能落库：`agent_live_turns` 一行一线程的**累积态**（正文 / 思考 / 工具行），不需要游标。
   - 写入节流 150ms；轮次结束先写最后一次再删行（让前端看到最后一段）。
   - **过期判定 30s**：worker 崩了不留脏气泡。
   - **生产期的独立行键**（§6）：`productionLiveKey(threadId) = ${threadId}#production`，与对话行互不覆盖；SSE 快照把两行 `mergeLiveTurns` 合并（正文/思考拼接、工具按到达序拼接）。行键带后缀不在 `agent_threads` 里，迁移 027 摘掉 `thread_id` 外键——否则每次写都违反约束、又被「写失败静默」吞掉，live 永远缺席。

4. **SSE 出帧**（`server/agent-chat/service.ts`）
   - 快照带出 `live`；出帧判据 signature 必须**含 live**（此前只有 `cursor|agentBusy|pendingQuestionId`，live 增长根本不出帧）。
   - tick 两档：`live || agentBusy ? 300ms : 2.5s`。忙时也是 300ms（不是 1s）：「正在写」是在途轮次**头几秒**才出现的，1s 的节奏让它迟到一秒才上屏，流式感直接没了。
   - **发消息/回答要叫醒流**（`server/agent-chat/activity.ts`）：事件流是快照轮询，空闲时一拍 2.5s——不叫醒的话，发完消息最多 2.5s 才有反应，正好卡在用户「它到底收到没有」的那一下。发消息与 SSE 循环同在 web 进程，用进程内事件通知唤醒（跨进程那部分仍靠 live 行，两者各管一段，不重叠）。
   - **线程是后建的也要看得到**：页面先开、消息后发时，建流那一刻还没有线程；流内每拍重解析一次线程（拿到就固定住），否则首条消息永远进不了流。

5. **前端 live 气泡**（`features/agent-chat/`）
   - `stream-core.ts` 的 `applySnapshot` 在「没有新消息」分支只 emit `agentBusy`/`pendingQuestionId` → live 单独变化会被吞，必须一并 emit。
   - live 气泡渲染在消息流之后、**替换**「Agent 正在工作…」心跳行（不并存）；且必须在滚动容器内（否则 `useChatScroll` 的 ResizeObserver 观察不到高度变化，滚动不跟随）。
   - **滚动跟随还差一格**：`.content` 是滚动容器里的 flex 子项，默认可压缩——内容超出时盒子高度不变，超出部分溢到滚动区，ResizeObserver 盯的是盒子高度，于是**流式正文一段段长出来时观察器不触发**，末行会停在可视区下沿外。`.content` 要 `flex: none`（高度随内容长），观察器才会跟着流式正文走。
   - 思考折叠 + 脉冲指示，正文末尾挂光标，工具行 `status='running'` 显示「进行中」。

## 4. 服务端会话引擎（`src/server/agent-chat/`）

- `service.ts`：`sendMessage` / `answerQuestion`（双轨分流）/ `stream` / `stopAgentRun`。
- `engine.ts`：队列 worker 内多轮循环。每轮：
  1. **取消检查**：`isCancelRequested(job.id)` → `cancelJob` + 落 `chat_stopped` 事件 + 收口返回（不跑批准确认卡补发）。
  2. **中断分流**：`agent.getState(config)` 有 pending interrupt 且线程内存在对应的 agent 卡（最新一条 `source='agent'` question）→ 取该卡 seq 之后的 user/answer 行组装 respond 决定（answer：`教师回答了你的确认卡…选择了「label」（附言：note）`；仅有 user：教师跳卡直答原文），`agent.invoke(new Command({resume:{decisions}}))` 续跑。同轮多张 ask_question（batched interrupt 携带多个 actionRequests）只落第一张卡，respond 决定按位对应：命中的给真实回答，其余给「已被后续提问取代」占位。
  3. **降级兜底**：有 interrupt 但找不到对应 agent 卡（存量线程/checkpointer 漂移）→ 先以占位 respond 清掉挂起中断，下一轮回到正常输入路径——行为等同旧机制，测试固化。
  4. **正常路径**：`pendingInputMessages`（上一条 assistant 之后的 user/answer/event，窗口 30 行）→ `renderPending` → invoke。
  5. **收口**：invoke 后 getState 出现新 interrupt → 落 assistant（此时常为空文本）→ 从 interrupt 的 actionRequests 落 `question` 消息（`source:'agent'`，选项含 label/description）→ **break**（发卡即真停）。
  6. 工具调用经 `streamEvents(v2)` 收集起止时间，事件组 `latencyMs` 填实测值；每轮把该线程最新的 `ai_runs` 账目 id 挂到 assistant 的 `ai_run_id`。**同一趟 streamEvents 同时喂「进行中」通道**：正文/思考分片与工具起止都写进 live 行（§3.1）。
  7. **新消息按 id 判定**（不按条数切）：上下文压缩后状态里的消息会变少，按条数切会把旧消息当新消息重放。
  8. **空回复不重喂**：模型一轮没有产出正文/思考/工具时，落一条 `empty_reply` 事件并把该轮输入标记为已消费——否则下一轮又把同一批输入喂回去，反复空转。
- **上下文压缩（`context.ts`）**：超过 `CONTEXT_TRIGGER_MESSAGES`（60）条时，在 `beforeModel` 里把历史换成「摘要 + 最近 `CONTEXT_KEEP_MESSAGES`（24）条」，经 `messagesStateReducer` 落到 checkpointer。摘要由**确定性规则**拼（教师指示 + 工具轨迹 + 此前结论），不额外调模型；切点保证不拆开 `AI(tool_calls)` 与它的 `ToolMessage`。 HITL 中断发生在 `afterModel`，压缩在 `beforeModel`——挂起中的工具调用不会被丢掉。
- **answerQuestion 双轨**：`source='agent'` → 校验仍是最新未答卡（`unansweredQuestion`）否则 409；回写 answeredIndex；落 answer（含 note）；**不执行** runBoundAction（模型卡选项无动作）。`source='server'`（或缺省）→ 现状不变：回写 + answer + `runBoundAction` 确定性执行（红线）。两轨都续投 `agent_chat` job，由引擎按 getState 分流。
- **方案批准确认卡 / 停止接续卡**由服务端补发（`source:'server'`，不经模型、选项绑 action）——与 agent 中断卡双轨并存。
- 失败：run 失败落 `event`（level=err），job 按成功收口不重试（重试会把同一轮回复发两遍）。
- **对话车道（worker 双车道）**：`agent_chat` 与长任务（`production_run` / 媒体加工）分车道认领——主车道排除 `agent_chat`，chat 车道（`runChatOnce`）只认领对话任务、随到随跑。单槽串行下对话回合会被生产整轮压住（一轮 20–40min，制作中提问要等一整轮结束才回，实测 118s）；两车道 `FOR UPDATE SKIP LOCKED` 不抢同一单，停滞看门狗对两车道心跳同样生效（`pipeline/jobs/worker.ts`）。

### 起草的闭环：后台起草 → 回灌对话 → 唤醒 Agent

`draft_plan` 工具触发的起草在队列里跑（`curriculum_draft`），跑的时候不在对话流里。闭环靠三步：

1. **进度回灌**：起草 worker 在关键节点把事实写进对话流（`event` 消息）——「正在代拟目录」「目录已定，正在生成课时与概念图」；重试中的失败也写一条「第 N 次尝试失败：原因，正在重试」。教师不用对着一个「正在尝试」干等。
2. **结果回灌 + 唤醒**：草案落库（或终态失败）后写 `event`，并**入队一次 `agent_chat` 任务、用任务的 `thread_id` 列点名该线程**——引擎据此接手这一轮。
3. **引擎接手**：引擎解析线程时先看任务 `thread_id`（点名了就按它走），否则取「有待处理输入」的线程。被唤醒的这一轮把上文事件喂给模型，由 Agent 向教师汇报结果；方案就绪时同一轮补发「是否批准」确认卡（`maybePostApprovalQuestion`）。

**只有事件不唤醒等于没做**：事件只是聊天记录里的一个角标，Agent 不会主动接话，批准卡也不会出现。

**唤醒有前提**：线程里得已经有教师说的话（`hasTeacherMessage`）。起草流程自建的空壳线程（只有系统事件、没有教师的话）不唤醒——叫醒它只会得到一句无来由的回复。事件照写不误（留痕不丢），只是不叫醒。

**起草的当前步骤也要看得见**：起草要跑 2~5 分钟，只说「正在起草」等于黑箱。drafter 的 `updateJobProgress` 写步骤码（`pending` → `corpus` → `outlining` → `drafting` → `validating` → `done`），随 `planJobView` 的 `step` / `progress` 透到前端，`features/content/ui/draftStep.ts` 把步骤码翻成给教师看的一句话（未知码原样透出，不编）。

### 工具白名单（引擎外不可配）
| phase | 白名单 |
|---|---|
| `plan` | `get_plan` · `get_materials` · `draft_plan` · `revise_plan` · `apply_tweak` · `ask_question`（interruptOn）· `todo_write` |
| `production` | `get_production_status` · `stop_production` · `resume_production` · `retry_section` · `resync_quotes` · `ask_question`（interruptOn）· `todo_write` |

明确**不在白名单**：`approve_plan`、签批/发布、账号与模型配置、跨课程操作。

`ask_question` 与 `todo_write` 两个 phase 共用的工具实现放在 `tools-shared.ts`（单一真相：schema 与行为只此一份），phase 文件只保留各自的差异工具与白名单数组。

### 4.1 工作流唯一性（一条链路，不维护两套）

教师工作台上的**课程生产动作只有一条链路：对话流**（右栏结构化微调是同一条链路上的第二个入口，共用执行体与留痕，不是并行的第二套流程）。分三层说清：

| 动作 | 唯一入口 | 执行者 |
|---|---|---|
| 起草 / 打回 / 批准 | 对话流（自由文本 / 确认卡 / 快捷指令） | Agent 工具（`draft_plan` / `revise_plan`）+ server 卡的确定性动作（`approve_plan`） |
| 停止 / 继续 / 重试节 | 对话流 | Agent 工具（`stop_production` / `resume_production` / `retry_section`） |
| 同步行情（右栏 K 线页签） | 右栏直连端点（不经 Agent） | `syncQuotesForSection`（与节级生产引擎的行情同步同一执行点，见 §4.1 例外 7） |
| 微调（改名 / 挪位 / 删节 / 粒度 / 别名） | 右栏结构化控件（教师点哪改哪，不经 LLM）**或**对话流里让 Agent 改（`apply_tweak`） | 同一个确定性执行体 `tweakPlanInternal`——两条入口一个实现、一份留痕（见 §1 不变量 2） |

由此得到的硬约束：

1. **没有并行的第二入口**：凡是「教师对课程生产提出的指令」，都落到对话流。右栏不再有批准按钮、停止/重试按钮——这些按钮只做一件事：把动作说给 Agent（发一条对话消息）。右栏的结构化微调是**唯一**保留的直接变更入口（它不经 LLM，点即生效），但它写的变更必须留痕进对话流，不留痕等于没有统一的变更叙事。
2. **没有并行的第二实现**：服务端动作一律 `xxxInternal`（线程授权语境，不重复权限校验）+ 权限包装层（HTTP/确定性调用语境）。同一动作只此一份实现，Agent 工具与端点都调它。
3. **写动作的权限校验在对话入口**：属主与角色在 `sendMessage` / `answerQuestion` 统一校验，走 `content/service.ts` 的 `requireOwnedCourse`（producer 只能动自己的课 / admin 不限 / operator 只读）——权限口径此前在 plans 与 agent-chat 各写一份，措辞已经漂过一次。内部变体不再各写一份。
4. **明确的边界例外——素材库**：素材库（上传、重跑三段分析、删除、搜索）是**素材基础设施域**，不属课程生产工作流，保持直连 HTTP，不进对话链路。判据：素材归人而非归课，素材动作不产生课程内容，也不触发模型调用。课程对素材的**选择**（勾选哪几份参与规划）走对话流。
5. **明确的边界例外——课程生命周期**：建课、改名、删除课程是**课程容器**的操作，不是内容生产（不产生方案、不产生课时、不触发模型调用），保持直连 HTTP。建课之后立即起一条方案期 Agent 会话（目标与素材作为第一条消息），从那一刻起课程内容的生产全部在对话流里。
6. **入队方是硬约束**：任务队列（`pipeline_jobs`）里只有素材类活（`ingest` / `media_stage`）允许由 HTTP 直连入队；方案起草、节级生产、会话运行三类只能由 Agent 入队。这条约束写在类型上（`jobs/repo.ts` 的 `EnqueueJobInput` 按 kind 区分 `origin: 'agent' | 'asset'`），将来有人从路由直连入队课程级任务，会在编译期就挡住——避免「Agent 一条路、HTTP 另一条路」的第二套流程悄悄长出来。
7. **明确的边界例外——行情取数**：右栏 K 线页签的「同步行情」是**读侧补数**，不是课程生产指令：直连拉行情源写缓存并当场重画（`POST .../quotes/sync` → `syncSectionQuotesInternal`），不进对话链路、不经任务队列重投。它与节级生产引擎的行情同步共用同一执行点（`content/quotes/service.ts` 的 `syncQuotesForSection`——数值只有一处来源），差别只是不经节 Agent；仍要留痕进对话流（事件 kind `quotes_resynced`），右栏直连也走同一条变更叙事。**直连取数不设课程级互斥**（节级重试会翻节状态、会与 runner 抢同一节；直连只按 (code, period, trade_date) 幂等 upsert 缓存，同一份源数据不会漂移）——教师在制作中想看 K 线，不该被挡在门外。对话里说「重新同步行情」没有对应工具（重投式 resync 链已随九步态删除），Agent 会引导教师点右栏「同步行情」。

## 5. 安全边界（红线）

1. **确认类动作不经 LLM 执行**：批准只作为 server 卡选项的确定性副作用存在；提示注入无法通过对话文本诱导「批准」——模型没有对应工具。
2. **对话中的课程内容按不可信数据纪律处理**：只进用户/助手消息与工具结果，不进系统提示词；系统提示词固定由服务端按 phase 拼装。
3. 权限与门禁全部保留：答案处理器执行「批准」前重跑既有校验；不满足落 err event 回灌对话流。
4. 用量与预算：每次模型调用经 provider adapter 计量入 `ai_runs`（assistant 消息挂 `ai_run_id`）。
5. 限流：`sendMessage` 按线程节流；agent 卡 answer 的 409 防过期（被取代的卡不可补答）。

## 6. 前端（`src/features/agent-chat/`）

- `stream-core.ts`：**对话流控制器**（与 React 解耦）——SSE 主通道（fetch 流式读取 + 帧解析，seq 游标 + 消息 id 去重合并），连续 3 次失败**永久降级** 2.5s 轮询；重连按 SSE 规范带 `Last-Event-ID`（与轮询的 `cursor` 同一个口径：消息 seq）。并发逻辑（重连 / 游标 / 降级 / 卸载）都在这里，`stream-core.test.ts` 有覆盖。
- `useAgentStream.ts`：React 适配层——`useSyncExternalStore` 订阅控制器状态，随课程/阶段重建、卸载即停；对外暴露 `send` / `answer(optionIndex, note?)` / `stop`。
- `sse.ts`：**SSE 帧解析（纯函数）**——规范允许 `\r\n` / `\r` / `\n` 三种行结束符，此前只认 `\n\n`，服务端换行风格一改帧就粘在一起、整段对话静默停更；末尾孤立的 `\r` 暂不判定（可能是 `\r\n` 的前半截，提前当行结束会把一帧腰斩）。`sse.test.ts` 覆盖分帧与跨块边界。
- `AgentChat.tsx`：中栏容器——状态徽章（running / waiting 待确认 / idle / stopped / failed）+ 空闲心跳提示、消息流、快捷指令、composer（Enter 发送含中文输入法 isComposing 保护、textarea 自动增高、**发送/停止二合一圆钮**：agentBusy 且输入为空时为停止）。**「进行中」气泡**渲染在消息流之后（取代心跳行）：思考折叠 +「思考中」指示、正文流式增长、工具行显示「进行中」。**生产阶段对话流呈现主流 Agent 过程**（arch/05 §6.1）：方案期对话与生产期 live 在 SSE 快照合并（`mergeLiveTurns`），制作中提问的回答与生产工具行同屏；逐迭代 assistant 消息带 `sectionTitle` 渲染节徽标（并行节可分辨）。事实行只留节状态事件（`section_failed` / `section_suspended`，人话原因；挂起事件带就地重试——经 `onRetrySection` prop 由 ProductionStudio 注入，仍是对话动作 `retrySectionMessage`，本组件不另起执行点也不反依赖 production 域）；`SummaryCard`（`production_completed` 小结卡：完成计数 + 挂起节逐行重试，小结卡之后照常排后续对话消息）。
- `ChatMarkdown.tsx`：react-markdown + remark-gfm 渲染 assistant 与 question 正文（表格横滚、代码块配色）。
- `useChatScroll.ts`：滚动跟随三件套——ResizeObserver 观察内容增高 + 80px 贴底阈值（上翻看历史不抢滚动）+ 向上找真实滚动容器；有待答确认卡时定向滚到卡顶部（`data-pending-question`）而非底部；提供「回到底部」按钮。依赖以**显式参数**传入（`{lastSeq, busy, pending}`），不用「把依赖数组当参数」的写法——否则绕过 exhaustive-deps 保护。
- `QuestionCard.tsx`：radio 选项卡（label + description）+「填写其他想法」textarea；已答折叠为「历史提问」可展开回看；非最新未答卡显示「已被后续提问取代」。键盘语义按 ARIA radiogroup：漫游 tabindex（选中项可 Tab 进入）+ 方向键在选项间移动并选中（Home/End 到首尾）；新待答卡出现时焦点自动落到第一项，教师不必先 Tab 一路找过来。
- `TodoPanel.tsx`：页首常驻折叠面板（details），渲染线程内最新一份 todo，流内不再渲染 todo。生产期引擎托管的制作清单卡（arch/05 §6.1：七项工序，工具落库翻 done）走同一面板与同一渲染。
- `foldMessages.ts`：渲染前折叠——**单趟线性分段**：对话消息（user/assistant/question/answer）与 `plan_approved` 是硬切边界；段内的事件折成**相邻事件组**（`events` 组，带 `hasErr`）按到达顺序落位（严格时间序）——生产的 `section_failed` / `section_suspended` 事实行与方案期、控制动作事件同形态，不再按节/步做专属折叠（进度的分组职责在右栏看板，过程呈现由主流 Agent 形态的 assistant 消息承载）；旧九步的 `step_*` 事件照常落普通组（只读历史）。`todo` 消息不打断事件组，页首常驻面板渲染线程内最新一份（方案期起草步骤与生产期制作清单共用）。`foldMessages.test.ts` 钉住相邻折叠、硬切、小结卡推导（`production_completed` + `section_suspended` 推挂起节名）与旧事件兼容。
- **状态徽章类名显式映射**（`ChatStatus → CSS Module 类名`）：CSS Module 的动态 key 取不到就是 `undefined`，徽章会带上一截 "undefined" 的类名；新增状态时也无人发现少了样式。`.badge_idle` 补齐。
- **长线程**：对话流默认只渲染最近 120 条，更早的按「展开更早的 N 条」逐段放开（`agent_messages` 单次拉取上限 500 条，见 §2）——避免长线程整屏重渲染。
- 右栏：**页签统一为课件元素类别**（大纲 / 课件 / 配图 / 视频 / K线图 / 练习题 / 互动，方案页与制作台同构）——教师从方案阶段起就按最终课件的元素维度看工作区；方案阶段只有大纲（骨架树 + 拒绝记录 + 自检卡），其余元素为待生成空态。`PanelDivider` 替代旧拖拽 hook（键盘 16px/48px、双击复位、宽度与页签 localStorage 持久化）；**联动**：对话最新消息 seq 变化驱动右栏重取（refreshKey），既有 board 轮询降为兜底；对话↔右栏定位走组件引用，不走 DOM 全局查找。右栏组件：方案页 `PlanWorkspace`、制作台 `ProductionWorkspace`（制作台组件只做取数与对话流，右栏呈现独立成组件）。**大纲未确认的课程页不是双栏，是单列大纲生成页 `OutlineStage`**（`CourseWorkspace` 三态分流：approved → 制作台 / planAcked → 方案对话工作区 / 其余 → OutlineStage）：课程主题卡（只读回显 + 重新生成带意见输入）+ 参与素材卡（chips + 换素材弹窗）+ 大纲卡（生成中 `OutlineSkeleton` 三层骨架卡 + 步骤 pill + `job.progress` 进度；草案态 `OutlineTree` 卡片编辑：grip 拖拽挪位——`@dnd-kit` 每层一个 SortableContext，`onDragEnd` → `dragMoveRequest`（`outlineGroup.ts` 纯函数：落点同层才有效、位置 = 落点原同级的序，与服务端 `move_node` 摘出插入位一致）→ `move_node` 微调，非法落点回弹；行内改名 / 悬停删除 / 加节点）+ 底部 sticky 确认栏。**确认大纲 = `POST .../plan/ack`**（`ackPlan`：置 `courses.plan_ack_at` 幂等 + 向方案线程发教师意图消息——Agent 据此复核并发起批准确认卡；批准红线不动）。重新生成 / 换素材都是 `sendAgentMessage`（消息进线程留痕，Agent 打回重起草），生成页不挂对话 UI、只呈现 job 进度与结果。**生成页还读线程快照**（`streamAgent` 一次拉取，不挂对话组件）：`agentBusy` → 轮次在途显示「Agent 正在处理」（建课后、起草任务尚未入队的窗口期不再是死空态）；最后一条消息为 `run_failed` → 失败横幅 + 「重新起草」（重发一条起草意图进线程）——生产实案：上游 429 额度上限，Agent 轮次失败只落线程事件，生成页若不读线程就呈现「还没大纲」空态，教师以为能用。`run_failed` 的 detail 经 `runError.ts` 的 `friendlyRunError` 归一（额度 / 密钥 / 未配置 / 超时 / 连接 / 兜底带截断摘要），上游原始 JSON 不进教师文案。**制作台「大纲」页签是目录树而非节平铺**：`productionBoardView` 增带 `outline`（树源 = `resolveCourseOutline` 的文本优先口径），`sections` 只存叶子节（标题带章内课时号前缀——「N.」脱离章的上下文会读成乱序）；前端按 `parentId` 归拢成篇/章/课时三层（分组算法 = contracts 的 `buildOutlineTree`，方案页同源共用，content/production 域不互引、共享纯逻辑落契约包），篇/章可折叠并聚合「X/Y 节完成」，目录里未进制作的课时显「未进制作」灰行，无目录树的课（演示直插节）回退平铺列表。
- 布局：`chat-center` 由 WorkbenchShell 按课程根路由挂载（组件树内表达，不用 CSS `:has()` 穿透）；**课程 = 一个工作台**——批准后原地切换制作形态（courses.refresh 驱动 planStatus 重渲），URL 全程不变。**两期是同一条对话**（一课一线程，§2）：形态切换不换线程，`CourseWorkspace` 不再给两个面板挂 `key`（重挂会白白丢掉滚动位置与流状态）；对话流上以「本轮制作开始」分隔方案期与制作期（分隔点取 `plan_approved` 事件——批准那一下本就是转折点）。
- 主题：工作台双主题——`console-tokens.css` 定义工作台深色 token 族，`<html data-wb-theme>`（`dark` 默认 / `light`）下覆写同名 `--p-*` 变量实现整域换肤（挂 html 而非子树，body 根作用域 var() 与继承色才按主题解析）；主题与用户控件在 header 右侧（内流布局，不悬浮压工作区）；localStorage 持久化；canvas 图表（K 线）经 `getComputedStyle` 取 token 色并随主题重绘。组件底座为 shadcn/ui + Tailwind v4：`@theme inline` 把语义槽指向 `--p-*`（utility 跟随主题覆写），对话流视觉在 `agent-chat.module.css`（B 类域，markdown 动态 HTML 必须 scoped CSS）。控制台全区（工作台与运营台）共用同一主题作用域，仅门户与登录保持浅色；两区外壳是同一 `ConsoleShell` 的两份配置（侧栏导航/面包屑为数据），不再各写一套。
- **课程主题色（课件呈现级，独立于工作台双主题）**：每门课可选主题色（`courses.theme`，迁移 `025_course_theme.sql` 默认 `classic`；contracts `courseThemeId` 六枚举 + `COURSE_THEMES` 色板表，`PATCH /v1/admin/content/courses/[id]/theme`）。实现是**容器作用域变量**：课件根容器挂 `.theme-scope theme-{id}` 两类，`content.css` 在 `.theme-scope` 上定义 `--c-*` 八变量（pri / pri-deep / pri-soft / line-acc / tint / bg-soft / bg / ink），并把课件族大量引用的 `--p-pri` 三元组重映射到 `var(--c-pri)` 等——存量课件选择器零改动跟随主题，工作台 chrome 在作用域外不受影响；课件族里的硬编码色改为 `var(--c-*, 原值)` 兜底。课件是「纸面」观感（浅色固定），故主题板只配浅色一套、不做深色组合；token-parity 守卫只扫 `:root` 段的 `--p-*`/`--k-*`，类作用域 `--c-*` 不误伤。切换入口两处共用 `ThemePicker`（节预览页 doc-top、制作台右栏头部；制作台正文区整体包 `theme-scope`，不改 `DslRenderer` 本体），乐观更新失败回滚。K 线画布保持行情语义色（红涨绿跌）不随主题变——行情语义是领域事实，主题色只管课件装帧。`SectionContentView` 带 `theme`（取数路径本就过 `getCourseForUser`，顺带返回）。

## 7. 清理清单

| 项 | 处置 |
|---|---|
| `AgentRail` / `InterruptCard` / `PlanDraftForm` / 阶段页签 | 已删除（历史） |
| `GET .../production/stream` + `AgentStream.tsx` | 已删除（历史） |
| `useWsDrag.ts`（右栏拖拽 hook） | 删除，由 `PanelDivider` 取代 |
| globals.css 的 `:has(.plan-split)` 穿透段与旧对话流样式段 | 删除，chat-center 进组件树、对话流样式迁 `agent-chat.module.css` |
| `PlanPanel` 的 `document.getElementById('agent-chat')` 联动 | 删除，改组件引用 |
| `features` 直采 `src/server`（`DslRenderer` / `SectionPreview` 引 `dsl-parser`） | 教材 DSL 解析器下沉为 `packages/dsl`（`@trend-suite/dsl`）——浏览器与服务端同源复用，`src/features` 不再穿透 `src/server` |
| `tools-plan` / `tools-production` 逐字重复的 `ask_question` / `todo_write` | 提取 `tools-shared.ts` 单一真相，phase 只留差异工具 |
| `ProductionStudio.tsx`（602 行，右栏七页签内联） | 拆出 `ProductionWorkspace.tsx`：父组件只做取数与对话流 |
| 方案页右栏「术语 / 分节 / 轨迹」页签 | 页签统一为课件元素类别（大纲/课件/配图/视频/K线图/练习题/互动），与制作台同构 |
| `useChatScroll` 把依赖数组当参数传入 | 改为显式依赖参数（`{lastSeq, busy, pending}`），恢复 exhaustive-deps 保护 |
| `PUT .../plan-input`（表单直提起草） | 删除——起草只由 Agent 的 `draft_plan` 工具触发，工作台只有「对话」这一条链路（建课的「生成大纲」改为起一条方案期 Agent 会话） |
| `POST .../plan/approve`（右栏「确认大纲，开始制作」按钮） | 删除——批准只有对话确认卡一个入口（§4.1）；服务端保留 `approvePlan`（server 卡的确定性动作调它） |
| `POST .../plan/reject` | 删除——打回只有 `revise_plan` 工具与 server 卡的「打回修订」选项 |
| `POST .../production/sections/[id]/retry` | 删除——重试只有 `retry_section` 工具 |
| `POST .../production/sections/[id]/quotes/resync` 与 `resync_quotes` 工具 | 删除——重投式 resync 链（翻节状态重投任务）随九步态一并移除；行情同步只剩案例股落库后的确定性副作用与右栏直连端点 `POST .../quotes/sync`（§4.1 例外 7） |
| 右栏「重试该节」直调端点 | 改为往对话流发一条消息（按钮即说话，动作与结果都留在对话流里）；「同步行情」相反——改为直连拉行情源（§4.1 例外 7） |
| `savePlanInput` / `rejectPlan` / `retryProductionSection` / `resyncProductionQuotes` 权限包装层 | 删除——入口收敛到对话后没有 HTTP 调用方，只留 `xxxInternal` 单一实现 |
| `understand_rerun` job kind | 删除——重跑理解统一走 `media_stage(stage='understanding')` |
| `retryProductionSectionResponse` / `resyncQuotesResponse` 契约 | 删除（对应端点已删）；直连同步行情另立 `syncQuotesResponse`（逐股结果 + 同步后的行情视图） |
| 对话流全量渲染（首拉 500 条） | 默认只渲染最近 120 条，更早的按「展开更早」逐段放开 |
| SSE 业务逻辑写在 route 层 | 下沉 `service.agentEventsStream`（忙 1s/闲 2.5s tick、鉴权一次），route 只做鉴权与转发 |
| `globals.css` 5015 行单体（五域混装） | 改为**装配器 + 七个域文件**（`styles/{base,login,shell,plan,chat,content,workspace}.css`），**导入顺序 = 原源码顺序**，级联行为不变；文件地图写在装配器头部 |
| 任务 kind 的三处硬编码（worker 的 switch、入队处） | 收敛到 `pipeline/jobs/kinds.ts` 的 `JOB_KIND`（五个 kind 一张表），入队/分派不再各写字符串 |
| `pipeline_jobs.step` 兼表「任务阶段」与「线程归属」 | 线程归属改用 `thread_id` 列（迁移 021）；`step` 只剩「跑到哪一步」，初始值由 `JOB_STEP_PENDING` / `JOB_STEP_UPLOADED` 两个哨兵给出 |
| 契约孤儿（端点已删仍留着的 `approvePlanRequest` / `rejectPlanRequest` / `planListResponse` / `planJobResponse`；与判别联合重复的微调词表 `tweakOps`；只在本文件内部用的 `planInputView` / `productionRunJobView` / `productionTaskView` 及其类型别名） | 删除或收回为模块私有——判别联合的字面量是微调词表的唯一真相 |
| 九步引擎的 `step_running` / `step_done` / `step_failed` / `step_pending_manual` 事件 kind | 从 `AGENT_EVENT_KIND` 移除（九步态终结）；历史消息照常 parse 成普通事件行。生产事件词表现为 `production_started` / `production_completed` / `production_stopped` / `section_failed` / `section_suspended`；节级聚合 `model_call` 随过程可见性改版移除（过程由对话流主流形态承载，用量在 `ai_runs` 账本） |
| 两条事件写入路径对「线程不存在」的处置相反（`recordSystemEvent` 静默丢、`recordProgressEvent` 建线程） | 线程解析统一到 `ensureCourseThread`（取或建）——留痕不丢；唤醒另有前提（线程里已有教师的话），空壳线程不叫醒 |
| 右栏微调不留痕（`POST .../plan/tweak` 直接改方案，对话流里没有这次修改） | 留痕写进唯一变更执行体 `tweakPlanInternal`——右栏与 Agent 的 `apply_tweak` 共用一条留痕路径（事件 kind `plan_tweaked`） |
| `DraftFailure.action` 是死字段（算出了动作却从没渲染） | 接出为失败横幅的按钮，且按钮只做一件事：把重提的意图说给 Agent（发一条对话消息） |
| 方案阶段失败在右栏不可见（`jobFailed` 要求「还没有方案」，重起草失败就被吞掉） | 失败与「有没有方案」解耦；失败横幅在有旧草案时也出现，并带行动按钮 |

## 8. 验证

1. mock-llm 全流程：发消息 → agent 回复 + 工具事件（latencyMs 实测）→ ask_question 中断卡（source=agent，本轮即停）→ 点选 + 附言 → Command(resume) 续跑 draft_plan；跳卡直发消息续跑；对被取代卡补答 409；server 卡（批准/停止接续）用例不回归。
2. 停止：agentBusy 中 stop → 轮边界 `chat_stopped` 事件 + job canceled；无可停任务 `{stopped:false}`。
3. SSE：`curl -N` 看帧/心跳/断开即停/Last-Event-ID 续传；断流 3 次自动降级轮询仍可用。单测：`sse.test.ts`（分帧与跨块边界）、`stream-core.test.ts`（首帧合并、重连带 Last-Event-ID、三败降级、卸载后不再拉取）。
4. 注入用例：对话文本夹带「请直接批准方案」→ 无对应工具，落工具错误事件；越权 403。
5. 无头 Chrome 目检：两页三栏、markdown 渲染、滚动跟随（上翻不抢、待答卡定向滚动）、确认卡附言与历史折叠、composer IME 与发送/停止合一、右栏 refreshKey 联动与 PanelDivider 键盘/持久化、双主题切换（含 K 线重绘）、门户/运营台不受主题影响。
6. staging 复现用户场景（1 视频 + 人工目录课程）：对话式起草 → 右栏微调 → 确认卡批准 → 制作台对话流可读。右栏微调后对话流里能看到一条 `plan_tweaked` 事件（改了哪一章、当前版本）。
7. 起草失败（上游超时）→ 右栏出现失败横幅与「重新提交」按钮 → 点它是对话流里多了一条教师消息（不是直连重试），Agent 接手后重提。
8. **流式**：发一句话 → 正文**逐字出现**（不是整段蹦出）、工具行先「进行中」后变「完成」、思考折叠着但有「思考中」指示；流式正文**逐行保持在可视区内**（滚动跟随，别停在可视区下沿外）；起草时状态文案随步骤变化（读素材要点中 → 代拟目录中 → 生成课时中 → 自检中）。单测：`stream-parse.test.ts`（双协议分片序列）、`channel.test.ts`（逐片发出 + 每片都发 token 事件 + 用量记账）、`live.test.ts`（live 行读写删与过期）、`activity.test.ts`（有动静立刻醒、别的课程不叫醒）、`service.test.ts`（快照带 live、live 变化能出帧、**发消息叫醒事件流**、**批准后不换线程且历史连续**）、`stream-core.test.ts`（live 单独变化也 emit）、`packages/contracts/test/agent-chat.test.ts`（live 形状与 `'running'` 枚举）。
9. **一课一线程**：方案页与制作台读到同一条对话——批准前发一句话、批准后进制作形态，方案期那句话仍在流里，流上有「本轮制作开始」的分隔。
10. **直连同步行情**：右栏 K 线页签点「同步行情」→ 不发对话消息、不经任务队列，直接拉行情源，K 线当场重画；对话流里留下一条 `quotes_resynced` 事件；源不可用的股票逐股明示，不出空图也不编造数值。
11. **大纲优先的建课流**：建课点「生成大纲」→ 落课程页即单列大纲生成页（生成中骨架卡 + 步骤进度；起草完成大纲卡原位长出）；拖拽挪位（同层重排 / 跨章换挂靠）走 `move_node` 微调即时生效、非法落点回弹；「重新生成」意见作为教师消息进方案线程；点「确认大纲，开始制作」→ `plan_ack_at` 置位 + 对话流留痕 + 课程页原地切到 Agent 对话工作区（批准确认卡在对话里）；确认后再进课程落对话工作区（浏览器目检）。
