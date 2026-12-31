import 'server-only'
import { z } from 'zod'
import { QUALITY_DIMENSIONS, type SectionQuality } from '@trend-suite/contracts'
import { type FetchLike, resolveTaskChannel, runLlmTextStream } from '@/server/llm/gateway'
import { LlmError } from '@/server/llm/errors'
import { promptText } from '@/server/prompts/catalog'
import { RUBRIC_VERSION, meanOf, passedOf, type QualityScores } from './rubric'

/**
 * 质量复核员（arch/05 §7.1）：拿一份节的纯数据快照，按六维量表打分并给出问题清单。
 * 槽位 rubric_review（运营台可绑独立评委），未绑定回落节制作 Agent 的绑定——与创意
 * 槽位同一口径。纯文本流式调用 + 本地 zod 解析：坏输出带反馈重试一次，仍坏抛错由调用方
 * 按「复核员出错」处理（软门禁绝不因此挂节）。
 * 离线评测（基线 / 对照课）与在线门禁共用这一份实现，分数口径一致。
 *
 * 必须走流式（runLlmTextStream）：非流式调用要等思考全部结束才回头部，M4 思考
 * 动辄 200s+，撞上 undici 全局 fetch 默认 headersTimeout 300s 就 `fetch failed`
 * → llm_network（2026-12-28 试点实案 300.24s，480s 超时预算形同虚设）。
 * 流式首帧立刻到、思考以增量到达，不受头部超时约束。
 */

export const QUALITY_TASK = 'rubric_review'
const QUALITY_BINDING_FALLBACK = 'content.section_agent'
/**
 * 输出上限与超时按真实节提示词直连实测给档（2026-12-17，容器内探针）：MiniMax-M4
 * 自适应思考不可关（thinking.type=disabled → 400/2013）、budget_tokens 被无视、
 * temperature 无关——不约束时思考自然收在 ~18.7k，16k 档生产 13 次全部烧满即
 * llm_truncated。两层修法：user 尾部的思考纪律把思考压到 6k~16k（实测随措辞与
 * 样本波动，136~280s）；32k / 480s 档保证纪律失守时也能出正文（自然收口 ~18.7k /
 * ~230s）。两处实测都 end_turn + 可解析 JSON。
 */
const QUALITY_MAX_TOKENS = 32_000
const QUALITY_TIMEOUT_MS = 480_000
const QUALITY_TEMPERATURE = 0
const QUALITY_ATTEMPTS = 2
/**
 * 思考守卫（流式专用）：正文未开始时思考累计超过它即提前中止（llm_thinking_overflow），
 * 带反馈重试一次。按容器内直连实测标定（2026-12-28，n7 真实快照）：纪律置尾时思考
 * 1.35 万 token ≈ 4.9 万字符 / 227s，不约束时 ~18.7k token ≈ 7 万字符；M4 中文思考
 * ≈ 3.75 字符/token，32k 预算 ≈ 12 万字符。7.2 万字符 ≈ 1.9 万 token（预算 60%）——
 * 超过它就是纪律失守的失控推演，再等只会等到 llm_timeout（按 ~230 字符/s 要 ~520s）/ llm_truncated。
 */
const QUALITY_THINKING_MAX_CHARS = 72_000

/** 节的纯数据快照：service 从库里装配，critic 只看这些（没有图片像素）。 */
export type QualitySnapshot = {
  courseTitle: string
  goal: string
  sectionTitle: string
  /** 课件格式：dsl = body 是正文 DSL（带行号）；deck = body 是页版纯文本摘录（按页）。 */
  format: 'dsl' | 'deck'
  /** 教学设计已渲染成文本；没有则「无」。 */
  design: string
  /** 正文锚 → 图示 → 课件引用的单元并集（按引用顺序，service 装配）。 */
  units: { id: string; startMs: number; endMs: number; teachingPoints: string[]; excerpt: string }[]
  body: string | null
  figures: {
    id: string
    kind: string
    caption: string
    template: string | null
    prompt: string | null
    params: Record<string, unknown> | null
    unitId: string | null
    sec: number | null
    /** 被正文 :::figure 或课件引用；false = 落库未引用（按凑数图判）。 */
    referenced: boolean
  }[]
  widgets: { type: string; code: string | null; title: string | null; summary: string; unitIds: string[] }[]
  stocks: { code: string; name: string | null; period: string; windowStart: string; windowEnd: string }[]
}

const criticOutput = z.object({
  scores: z.object({
    prose: z.coerce.number().int().min(1).max(5),
    teaching: z.coerce.number().int().min(1).max(5),
    figures: z.coerce.number().int().min(1).max(5),
    interactives: z.coerce.number().int().min(1).max(5),
    grounding: z.coerce.number().int().min(1).max(5),
    presentation: z.coerce.number().int().min(1).max(5),
  }),
  issues: z
    .array(
      z.object({
        dimension: z.enum(QUALITY_DIMENSIONS),
        location: z.string().max(120).optional(),
        problem: z.string().min(1).max(400),
        suggestion: z.string().max(400).optional(),
      }),
    )
    .max(20)
    .default([]),
})
type CriticOutput = z.infer<typeof criticOutput>

// ---------------------------------------------------------------- 快照 → 提示词文本块

const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max)}…` : text)
const mmss = (ms: number): string => {
  const total = Math.floor(ms / 1000)
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

const UNIT_ID_PATTERN = /^su_[0-9a-f]{16}$/

/**
 * 课件 spec 里出现的素材单元 id：深度遍历不认字段名——envelope 的 citations、
 * replay 的 annotations[].unitId / decisions[].unitId 等形状各异，漏一种就漏一片依据。
 */
export function collectSpecUnitRefs(spec: unknown): string[] {
  const found: string[] = []
  const walk = (node: unknown): void => {
    if (typeof node === 'string') {
      if (UNIT_ID_PATTERN.test(node)) found.push(node)
      return
    }
    if (Array.isArray(node)) {
      for (const item of node) walk(item)
      return
    }
    if (node !== null && typeof node === 'object') {
      for (const value of Object.values(node)) walk(value)
    }
  }
  walk(spec)
  return found
}

/** 每个单元：教学要点 + 转写摘录都给——要点是概括，年份 / 数字 / 原话只在转写里（对照课实案：有要点的单元被隐藏摘录后，素材原话被判「无依据」）。 */
export function renderPoints(units: QualitySnapshot['units']): string {
  if (units.length === 0) return '（无引用素材）'
  return units
    .map((unit) => {
      const lines = unit.teachingPoints.map((p) => `  - ${p}`)
      lines.push(`  - （转写摘录）${clip(unit.excerpt, 600)}`)
      return `- [${unit.id}] ${mmss(unit.startMs)}~${mmss(unit.endMs)}\n${lines.join('\n')}`
    })
    .join('\n')
}

export function renderBody(body: string | null, format: QualitySnapshot['format'] = 'dsl'): string {
  if (body === null) return '（无正文）'
  if (format === 'deck') return clip(body, 30_000)
  return clip(
    body
      .split('\n')
      .map((line, index) => `L${index + 1}: ${line}`)
      .join('\n'),
    30_000,
  )
}

export function renderFigures(figures: QualitySnapshot['figures']): string {
  if (figures.length === 0) return '（无图示）'
  return figures
    .map((figure) => {
      const parts = [`kind=${figure.kind}`, `caption=「${figure.caption}」`]
      if (figure.unitId) parts.push(`unit=${figure.unitId}${figure.sec !== null ? `@${figure.sec}s` : ''}`)
      if (figure.template) parts.push(`template=${figure.template}`)
      if (figure.params) parts.push(`params=${clip(JSON.stringify(figure.params), 200)}`)
      if (figure.prompt) parts.push(`prompt=${clip(figure.prompt, 200)}`)
      if (!figure.referenced) parts.push('【未被正文/课件引用】')
      return `- [${figure.id}] ${parts.join(' ')}`
    })
    .join('\n')
}

export function renderWidgets(widgets: QualitySnapshot['widgets']): string {
  if (widgets.length === 0) return '（无课件）'
  return widgets
    .map((widget) => {
      const head = `- [${widget.code ?? '-'}] type=${widget.type}${widget.title ? ` title=「${widget.title}」` : ''}`
      const cited = widget.unitIds.length > 0 ? `  引用素材：${widget.unitIds.join('、')}\n` : ''
      return `${head}\n${cited}  ${widget.summary}`
    })
    .join('\n')
}

export function renderStocks(stocks: QualitySnapshot['stocks']): string {
  if (stocks.length === 0) return '（无案例股）'
  return stocks.map((stock) => `${stock.code}${stock.name ? ` ${stock.name}` : ''}（${stock.period}，${stock.windowStart} ~ ${stock.windowEnd}）`).join('；')
}

/** 课件一行摘要：互动实验给标题 + 正文文本摘录（HTML 不进提示词），其余给 spec 摘要；两者都带引用的素材单元 id。 */
export function widgetSummaryOf(type: string, spec: Record<string, unknown>): { title: string | null; summary: string; unitIds: string[] } {
  const unitIds = collectSpecUnitRefs(spec).filter((id, index, all) => all.indexOf(id) === index)
  if (type === 'interactive-artifact') {
    const title = typeof spec.title === 'string' ? spec.title : null
    const html = typeof spec.html === 'string' ? spec.html : ''
    const text = html
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    return { title, summary: clip(text, 500) || '（无可读正文文本）', unitIds }
  }
  const { citations: _citations, ...rest } = spec
  return { title: null, summary: clip(JSON.stringify(rest), 1_200), unitIds }
}

// ---------------------------------------------------------------- 解析

/** 模型输出的容错 JSON 提取：剥围栏、取首个 { 到最后一个 }。 */
function extractJson(text: string): unknown {
  let raw = text.trim()
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fence) raw = fence[1]!.trim()
  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start < 0 || end <= start) throw new Error('输出里没有 JSON 对象')
  return JSON.parse(raw.slice(start, end + 1))
}

export function parseCriticOutput(text: string): { ok: true; value: CriticOutput } | { ok: false; reason: string } {
  try {
    const value = criticOutput.parse(extractJson(text))
    return { ok: true, value }
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? clip(err.message, 300) : String(err) }
  }
}

export function qualityOf(output: CriticOutput, model: string): SectionQuality {
  const scores = Object.fromEntries(QUALITY_DIMENSIONS.map((dim) => [dim, output.scores[dim]])) as QualityScores
  return {
    rubricVersion: RUBRIC_VERSION,
    model,
    scores,
    mean: meanOf(scores),
    passed: passedOf(scores),
    flagged: false,
    reviseRounds: 0,
    issues: output.issues.slice(0, 8).map((issue) => ({
      dimension: issue.dimension,
      location: issue.location?.trim() || '（未指明位置）',
      problem: issue.problem.trim(),
      suggestion: issue.suggestion?.trim() || '（未给建议）',
    })),
    judgedAt: new Date().toISOString(),
  }
}

// ---------------------------------------------------------------- 调用

export class QualityCriticError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'QualityCriticError'
  }
}

/**
 * 复核一节：返回全新一次判定（flagged / reviseRounds 由门禁侧按轮次改写）。
 * 模型调用自身的错误（超时 / 未配置）原样抛出，调用方按「复核员出错」记录。
 */
export async function runQualityCritic(input: { snapshot: QualitySnapshot; refId: string; fetchImpl?: FetchLike }): Promise<SectionQuality> {
  const channel = await resolveTaskChannel(QUALITY_TASK, 'llm', QUALITY_BINDING_FALLBACK)
  const model = `${channel.provider}/${channel.model}`
  const system = promptText('production.quality.system')
  const { snapshot } = input
  const userBody = promptText('production.quality.user', {
    courseTitle: snapshot.courseTitle,
    goal: snapshot.goal.trim() || '（未填写）',
    sectionTitle: snapshot.sectionTitle,
    design: snapshot.design,
    points: renderPoints(snapshot.units),
    bodyLabel:
      snapshot.format === 'deck'
        ? promptText('production.quality.deckBodyLabel')
        : promptText('production.quality.dslBodyLabel'),
    body: renderBody(snapshot.body, snapshot.format),
    figures: renderFigures(snapshot.figures),
    widgets: renderWidgets(snapshot.widgets),
    stocks: renderStocks(snapshot.stocks),
  })
  // 思考纪律置尾（与节提示词 section.discipline 同一发现：写在 system 末尾约束力弱、user 尾部最紧）。
  const discipline = promptText('production.quality.discipline')
  const compose = (retry: string | null): string => (retry === null ? `${userBody}\n\n${discipline}` : `${userBody}\n\n${retry}\n\n${discipline}`)
  let attemptUser = compose(null)
  for (let attempt = 1; attempt <= QUALITY_ATTEMPTS; attempt += 1) {
    let text: string
    try {
      ;({ text } = await runLlmTextStream({
        task: QUALITY_TASK,
        purpose: 'llm',
        bindingTask: QUALITY_BINDING_FALLBACK,
        refType: 'production_section',
        refId: input.refId,
        system,
        user: attemptUser,
        maxTokens: QUALITY_MAX_TOKENS,
        temperature: QUALITY_TEMPERATURE,
        timeoutMs: QUALITY_TIMEOUT_MS,
        thinkingMaxChars: QUALITY_THINKING_MAX_CHARS,
        phase: 'quality',
        ...(input.fetchImpl ? { fetchImpl: input.fetchImpl } : {}),
      }))
    } catch (err) {
      // 思考跑飞（流式守卫提前中止）与坏输出同一口径：带反馈重试一次，仍失败由调用方按「复核员出错」记录。
      if (!(err instanceof LlmError) || err.code !== 'llm_thinking_overflow' || attempt === QUALITY_ATTEMPTS) throw err
      attemptUser = compose(promptText('production.quality.thinkingOverflowRetry'))
      continue
    }
    const parsed = parseCriticOutput(text)
    if (parsed.ok) return qualityOf(parsed.value, model)
    if (attempt === QUALITY_ATTEMPTS) throw new QualityCriticError(`复核输出两次都无法解析：${parsed.reason}`)
    attemptUser = compose(promptText('production.quality.retryUser', { reason: parsed.reason }))
  }
  throw new QualityCriticError('复核未执行')
}
