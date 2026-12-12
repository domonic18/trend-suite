/**
 * 本地演示用 mock LLM 服务器（无外部依赖，node 直跑）：
 *   node scripts/ops/mock-llm.mjs
 *
 * 用途：开发机没有真实模型密钥时的本机演示/联调——把 ai_models 里 llm 用途的
 * 条目 base_url 指到 http://127.0.0.1:8941（运营控制台 /ops/models 可改），
 * worker 与 dev server 的模型调用就会打到本进程。
 *
 * 行为：按 system 提示词里的角色分流——
 *  - 「课程目录设计助手」（方案起草的目录代拟阶段）：回一份固定两级目录（章 → 节）；
 *    智能规划时按「素材讲解要点」清单给每一节逐条绑定出处，并按规模边界裁节数；
 *  - 「课程方案起草助手」（方案起草的草案阶段）：解析 user 提示词里
 *    「目录（id: 标题）」段，为每个目录节点产出匹配、概念与课时计划；
 *  - 「阶段 Agent」（方案期/制作期的对话那条线）：回一段分片正文 + 一段思考，
 *    用来在本机看见**流式效果**（真模型是一段段吐出来的）；
 *  - 其他任务：回 `{}`（zod 默认值兜底，够链路跑通，内容为空）。
 *
 * 只供本机开发演示，绝不部署：生产/预发环境的模型条目是真实上游。
 */
import http from 'node:http'

const PORT = Number(process.env.MOCK_LLM_PORT ?? 8941)
/** 流式分片之间的间隔（ms）：让「逐字出现」在本机肉眼可见。 */
const STREAM_DELAY_MS = Number(process.env.MOCK_LLM_STREAM_DELAY_MS ?? 300)

/** 从提示词里解析「id: 标题」目录行（草案阶段的 user 提示词携带）。 */
function parseOutlineNodes(user) {
  const block = user.split(/## (?:人工)?目录（id: 标题）/)[1] ?? ''
  const lines = block.split('\n').slice(1)
  const nodes = []
  for (const line of lines) {
    const match = /^(?<id>\S+):\s*(?<title>.+)$/.exec(line.trim())
    if (!match) continue
    nodes.push({ id: match.groups.id, title: match.groups.title.trim() })
  }
  return nodes
}

/** 智能规划的输入清单：证据单元 id（`- su_xxx [mm:ss–mm:ss] 要点`）。 */
function parseUnitIds(user) {
  const block = user.split('## 素材讲解要点')[1]?.split('\n## ')[0] ?? ''
  return [...block.matchAll(/^-\s+(su_\S+)/gm)].map((match) => match[1])
}

/** 规模边界里的课时数上限（提示词写成「必须在 min～max 之间」）。 */
function parseLessonCap(user) {
  const block = user.split('## 规模边界')[1] ?? ''
  const match = block.match(/(\d+)\s*～\s*(\d+)/)
  return match ? Number(match[2]) : 40
}

function curriculumDraft(user) {
  const nodes = parseOutlineNodes(user)
  const units = parseUnitIds(user)
  let used = 0
  return {
    matches: nodes.map((node) => ({ nodeId: node.id, matchScore: 0.85 })),
    concepts: nodes.slice(0, 25).map((node) => ({
      name: node.title.slice(0, 40),
      aliases: [],
      definition: `${node.title.slice(0, 16)}的核心内涵与判断要点`,
    })),
    edges: [],
    lessons: nodes.slice(0, 40).map((node) => ({
      sectionId: node.id,
      title: node.title,
      subLessonCount: 3,
      estimatedMinutes: 20,
      parallelSlot: 1,
      sourceUnitIds: units.length > 0 ? [units[used++ % units.length]] : [],
    })),
  }
}

function curriculumOutline(user) {
  const units = parseUnitIds(user)
  const cap = parseLessonCap(user)
  const sections = [
    { level: 1, title: '核心概念' },
    { level: 2, title: '趋势的定义' },
    { level: 2, title: '趋势的三要素' },
    { level: 1, title: '实战应用' },
    { level: 2, title: '案例解析' },
  ]
  // 节数按规模边界裁（智能规划时规模由素材推导），同时清掉空章避免触发 empty_chapter
  let lessons = 0
  const kept = []
  for (const section of sections) {
    if (section.level === 2) {
      if (lessons >= cap) continue
      lessons += 1
    }
    kept.push(section)
  }
  const pruned = kept.filter((section, idx) => {
    if (section.level === 2) return true
    const next = kept[idx + 1]
    return next !== undefined && next.level === 2
  })
  let used = 0
  return {
    sections: pruned.map((section) => ({
      ...section,
      sourceUnitIds:
        section.level === 2 && units.length > 0 ? [units[used++ % units.length]] : [],
    })),
  }
}

/** 对话那条线（方案期/制作期 Agent）的演示回复：思考 + 正文。 */
const CHAT_THINKING = '先看看课程资料里有哪些讲解要点，再决定目录怎么排。'
const CHAT_REPLY =
  '好的，我来处理。先读一遍素材的讲解要点，把课时跟出处对齐，再把目录骨架给你确认。'

/** 把一段文本切成小片（流式观感：一片一片往外冒）。 */
function sliceText(text, size = 6) {
  const out = []
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size))
  return out
}

const server = http.createServer((req, res) => {
  if (req.method !== 'POST' || !(req.url ?? '').endsWith('/chat/completions')) {
    res.writeHead(404)
    res.end()
    return
  }
  let body = ''
  req.on('data', (chunk) => (body += chunk))
  req.on('end', () => {
    let payload = null
    let streaming = false
    let isChat = false
    try {
      const parsed = JSON.parse(body)
      streaming = parsed.stream === true
      const system = String(parsed.messages?.[0]?.content ?? '')
      const user = String(parsed.messages?.[1]?.content ?? '')
      isChat = system.includes('阶段 Agent')
      if (system.includes('目录设计助手')) payload = curriculumOutline(user)
      else if (system.includes('方案起草助手')) payload = curriculumDraft(user)
      else if (isChat) payload = CHAT_REPLY
      else payload = {}
    } catch {
      payload = {}
    }
    const text = typeof payload === 'string' ? payload : JSON.stringify(payload)
    // 流式请求（Agent 对话那条线）回 SSE 帧——非流式的 JSON 体在流式解析器里读不出内容
    if (streaming) {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
      const chunk = (delta, finish = null) =>
        res.write(`data: ${JSON.stringify({ choices: [{ delta, ...(finish ? { finish_reason: finish } : {}) }] })}\n\n`)
      if (isChat) {
        // 思考分片 → 正文分片：一片一片来（中间真的停一下），本机才看得出「流式」
        const pieces = [
          ...sliceText(CHAT_THINKING).map((piece) => ({ reasoning_content: piece })),
          ...sliceText(CHAT_REPLY).map((piece) => ({ content: piece })),
        ]
        let index = 0
        const pump = () => {
          if (index >= pieces.length) {
            chunk({}, 'stop')
            res.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 100, completion_tokens: 200 } })}\n\n`)
            res.write('data: [DONE]\n\n')
            res.end()
            return
          }
          chunk(pieces[index])
          index += 1
          setTimeout(pump, STREAM_DELAY_MS)
        }
        pump()
        return
      }
      chunk({ content: text })
      chunk({}, 'stop')
      res.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 100, completion_tokens: 200 } })}\n\n`)
      res.write('data: [DONE]\n\n')
      res.end()
      return
    }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(
      JSON.stringify({
        choices: [{ message: { role: 'assistant', content: text } }],
        usage: { prompt_tokens: 100, completion_tokens: 200 },
      }),
    )
  })
})
server.listen(PORT, '127.0.0.1', () => console.log(`[mock-llm] http://127.0.0.1:${PORT}/chat/completions`))
