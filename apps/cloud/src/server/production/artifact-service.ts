import 'server-only'
import {
  ARTIFACT_HEIGHT_MAX,
  ARTIFACT_MAX_BYTES,
  ARTIFACT_THEME_VARS,
  extractArtifactHtml,
  screenArtifactHtml,
  type InteractiveArtifactBrief,
  type WidgetIssue,
} from '@trend-suite/contracts'
import { LLM_ERROR, LlmError, type LlmErrorCode } from '@/server/llm/errors'
import { runLlmTextStream, type FetchLike } from '@/server/llm/gateway'
import * as quotesRepo from '@/server/content/quotes/repo'
import { checkArtifactScriptSyntax } from '@/server/content/widgets/artifact-syntax'
import type { WidgetAssertionDeps } from '@/server/content/widgets/assertions'
import {
  checkArtifactRefs,
  listArtifactKeys,
  loadWidgetDeps,
  persistArtifacts,
  type ArtifactDraftInput,
} from '@/server/content/widgets/service'
import { promptText } from '@/server/prompts/catalog'
import { ARTIFACT_BREAKER_FAILURES, ARTIFACT_LLM_MAX_TOKENS, ARTIFACT_LLM_TIMEOUT_MS, ARTIFACT_THINKING_MAX_CHARS } from './limits'

/**
 * 互动实验生成（arch/06 §12 互动实验工艺 / §11.1 沙箱安全护栏）：节 Agent 交实验
 * 脚本（brief），这里按脚本驱动创意槽位（content.courseware_creative，未绑定时回落
 * 节制作 Agent）产出单文件 HTML——**HTML 永远不作为工具入参**。
 *
 * 每份 brief ≤2 次尝试：首版过不了安检 / 语法 / 提取就把逐条问题拼回提示词重试一次，
 * 仍不过才判失败（模型拿到的拒绝原因带每份的剩余问题）。通过的份交 persistArtifacts
 * 做落库前二次校验（断言层与这里的预检双跑是有意冗余：这里给模型快速反馈、不烧
 * 创意调用；断言层才是入库门槛）。
 *
 * 创意调用走流式（runLlmTextStream）边收边守：思考在正文未开始时超过
 * ARTIFACT_THINKING_MAX_CHARS 即提前中止（llm_thinking_overflow，带反馈重试一次），
 * 不等思考烧完整个输出预算。创意模型不可用（超时 / 网络 / 上游 / 未配置 / 重试后仍
 * 思考跑飞）走降级口径（对齐 replayMarketAvailable）：不算失败、剩余 brief 不再烧，
 * 工具返回 SKIPPED 让节 Agent 继续其余产物。
 */

export type ArtifactBriefOutcome =
  | { ok: true; draft: ArtifactDraftInput }
  | { ok: false; label: string; reason: string }

/** 创意槽位温度：富内容块迭代放宽（0.3 → 0.6），排版与视觉需要模型有发挥空间；节 Agent 主调用 0.2 不动。 */
const ARTIFACT_TEMPERATURE = 0.6
const ARTIFACT_ATTEMPTS = 2
/** 创意槽位不可用的错误码（取自 LLM_ERROR 单源）：降级（SKIPPED），不计入工具拒绝熔断。 */
const UNAVAILABLE_CODES = new Set<LlmErrorCode>([
  LLM_ERROR.timeout,
  LLM_ERROR.network,
  LLM_ERROR.upstream,
  LLM_ERROR.modelNotConfigured,
  LLM_ERROR.internal,
])

export type ArtifactGenerationResult = {
  outcomes: ArtifactBriefOutcome[]
  /** 创意模型不可用：剩余 brief 未尝试（降级口径，不算失败）。code=breaker_open 表示课程级熔断生效、本次未发起调用。 */
  unavailable: { code: string; message: string } | null
  /** 预检或落库前二次校验的问题（预检不过时 outcomes 为空、不触创意模型）。 */
  issues: WidgetIssue[]
  persisted: number
}

/** 创意槽位不可用的教师口径（run_ended 收口摘要用）：内部码不进教师可见面。
 *  键是 contracts LLM_ERROR 的码 + 熔断码 breaker_open——写错码名是编译错误。 */
const UNAVAILABLE_REASON: Partial<Record<LlmErrorCode, string>> & { breaker_open: string } = {
  breaker_open: '同课程连续多节生成失败，本节起自动跳过互动实验',
  llm_timeout: '创意模型响应超时',
  llm_thinking_overflow: '创意模型陷入长时间思考、未产出正文',
  llm_upstream: '创意模型上游异常',
  llm_network: '创意模型连接失败',
  model_not_configured: '创意模型未配置',
  llm_internal: '创意调用异常',
}
export function artifactUnavailableReason(code: string): string {
  return (UNAVAILABLE_REASON as Record<string, string>)[code] ?? '创意模型暂不可用'
}

/**
 * 课程级熔断（进程内、尽力而为，不跨 worker 生效）：同一课程连续 ARTIFACT_BREAKER_FAILURES
 * 次创意槽位不可用 → 余下节直接跳过，不再每节陪跑一次完整超时；任一次创意调用成功即复位。
 */
const breakerByCourse = new Map<string, number>()
/** 测试钩子：清熔断计数（缺省清全部）。 */
export function resetArtifactBreaker(courseId?: string): void {
  if (courseId === undefined) breakerByCourse.clear()
  else breakerByCourse.delete(courseId)
}

const SIZE_HINT_TEXT: Record<NonNullable<InteractiveArtifactBrief['sizeHint']>, string> = {
  compact: promptText('production.artifact.sizeCompact'),
  medium: promptText('production.artifact.sizeMedium'),
  tall: promptText('production.artifact.sizeTall'),
}

const ARTIFACT_SYSTEM = promptText('production.artifact.system', {
  maxBytes: String(ARTIFACT_MAX_BYTES),
  maxHeight: String(ARTIFACT_HEIGHT_MAX),
  vars: ARTIFACT_THEME_VARS.join(' / '),
})

function sizeHintOf(brief: InteractiveArtifactBrief): string {
  return SIZE_HINT_TEXT[brief.sizeHint ?? 'medium']
}

/** 真实行情清单：只给代码 / 名称 / 周期 / 窗口 / 根数——数值不进提示词（桥里才有）。 */
function stocksBlockOf(
  brief: InteractiveArtifactBrief,
  deps: WidgetAssertionDeps,
  stocks: Awaited<ReturnType<typeof quotesRepo.listCaseStocks>>,
): string {
  const codes = brief.stockCodes ?? []
  if (codes.length === 0) return promptText('production.artifact.stockNone')
  const lines = codes.map((code) => {
    const stock = stocks.find((row) => row.code === code)
    return promptText('production.artifact.stockLine', {
      code,
      name: stock?.name ?? code,
      period: stock?.period ?? '',
      window: stock ? `${stock.window_start} ~ ${stock.window_end}` : '',
      count: String(deps.barsByCode.get(code)?.length ?? 0),
    })
  })
  return [promptText('production.artifact.stockHeader'), ...lines].join('\n')
}

/**
 * 生成并落库一批互动实验。预检（citations 真实 / stockCodes 有行情 / 配额）不过直接
 * 返回 issues、不动创意模型；创意模型不可用记入 unavailable（已通过的份照样落库）。
 */
export async function generateAndPersistArtifacts(input: {
  courseId: string
  sectionId: string
  /** 节行 id：创意调用的 refId 与节 Agent 一致（ai_runs 按 production_section 对账）。 */
  sectionRowId: string
  briefs: InteractiveArtifactBrief[]
  fetchImpl?: FetchLike | undefined
}): Promise<ArtifactGenerationResult> {
  const result: ArtifactGenerationResult = { outcomes: [], unavailable: null, issues: [], persisted: 0 }

  const [deps, existingKeys, stocks] = await Promise.all([
    loadWidgetDeps(input.courseId, input.sectionId),
    listArtifactKeys(input.courseId, input.sectionId),
    quotesRepo.listCaseStocks(input.courseId, input.sectionId),
  ])
  const refs = checkArtifactRefs({
    deps,
    existingKeys,
    items: input.briefs.map((brief, index) => ({
      label: `第 ${index + 1} 份实验`,
      key: brief.key,
      citations: brief.citations,
      stockCodes: brief.stockCodes,
    })),
  })
  if (refs.issues.length > 0) return { ...result, issues: refs.issues }

  if ((breakerByCourse.get(input.courseId) ?? 0) >= ARTIFACT_BREAKER_FAILURES) {
    result.unavailable = {
      code: 'breaker_open',
      message: `同课程连续 ${ARTIFACT_BREAKER_FAILURES} 次创意槽位不可用，本节不再发起创意调用`,
    }
    return result
  }

  for (const [index, brief] of input.briefs.entries()) {
    const label = `第 ${index + 1} 份实验`
    const stocksBlock = stocksBlockOf(brief, deps, stocks)
    const sizeHint = sizeHintOf(brief)
    let feedback: string | null = null
    let extra = ''
    let failure = ''
    let passed = false

    for (let attempt = 1; attempt <= ARTIFACT_ATTEMPTS && !passed; attempt += 1) {
      const userBody =
        feedback === null
          ? promptText('production.artifact.user', {
              title: brief.title,
              goal: brief.goal,
              design: brief.design,
              stocks: stocksBlock,
              sizeHint,
            })
          : promptText('production.artifact.retryUser', {
              feedback,
              extra,
              title: brief.title,
              goal: brief.goal,
              design: brief.design,
              stocks: stocksBlock,
              sizeHint,
            })
      // 思考纪律置尾（与节提示词 section.discipline 同一发现：写在 system 里约束力弱、user 尾部最紧）。
      const user = `${userBody}\n\n${promptText('production.artifact.discipline')}`
      let text: string
      try {
        ;({ text } = await runLlmTextStream({
          task: 'content.courseware_creative',
          purpose: 'llm',
          bindingTask: 'content.section_agent',
          refType: 'production_section',
          refId: input.sectionRowId,
          system: ARTIFACT_SYSTEM,
          user,
          maxTokens: ARTIFACT_LLM_MAX_TOKENS,
          temperature: ARTIFACT_TEMPERATURE,
          timeoutMs: ARTIFACT_LLM_TIMEOUT_MS,
          thinkingMaxChars: ARTIFACT_THINKING_MAX_CHARS,
          textMaxBytes: ARTIFACT_MAX_BYTES,
          phase: 'artifact',
          ...(input.fetchImpl ? { fetchImpl: input.fetchImpl } : {}),
        }))
        // 创意调用成功（拿到了产出文本）即复位课程熔断：不可用是暂态，别让一次抖动记到整门课。
        breakerByCourse.delete(input.courseId)
      } catch (err) {
        if (!(err instanceof LlmError)) throw err
        if (UNAVAILABLE_CODES.has(err.code)) {
          breakerByCourse.set(input.courseId, (breakerByCourse.get(input.courseId) ?? 0) + 1)
          result.unavailable = { code: err.code, message: err.message }
          break
        }
        if (err.code === 'llm_thinking_overflow') {
          if (attempt === ARTIFACT_ATTEMPTS) {
            // 带反馈重试仍思考跑飞 = 创意模型当前状态不可用（与超时同口径）：降级 + 计熔断，
            // 不判产物失败——这是模型状态问题，重试同一份脚本没有意义，也不能因此挂节。
            breakerByCourse.set(input.courseId, (breakerByCourse.get(input.courseId) ?? 0) + 1)
            result.unavailable = { code: err.code, message: err.message }
            break
          }
          feedback = promptText('production.artifact.thinkingOverflowFeedback')
          extra = promptText('production.artifact.condenseHint')
          continue
        }
        const condensable = err.code === 'llm_truncated' || err.code === 'llm_text_overflow'
        const issues = condensable
          ? [promptText('production.artifact.truncatedFeedback')]
          : [promptText('production.artifact.modelError', { code: err.code })]
        if (attempt === ARTIFACT_ATTEMPTS) {
          failure = issues.join('；')
          break
        }
        feedback = issues.join('\n')
        extra = condensable ? promptText('production.artifact.condenseHint') : ''
        continue
      }

      const html = extractArtifactHtml(text)
      const issues =
        html === null
          ? [promptText('production.artifact.noHtml')]
          : [...screenArtifactHtml(html), ...checkArtifactScriptSyntax(html)]
      if (html !== null && issues.length === 0) {
        result.outcomes.push({
          ok: true,
          draft: {
            key: brief.key,
            title: brief.title,
            html,
            citations: brief.citations,
            ...(brief.stockCodes && brief.stockCodes.length > 0 ? { stockCodes: brief.stockCodes } : {}),
          },
        })
        passed = true
        break
      }
      if (attempt === ARTIFACT_ATTEMPTS) {
        failure = issues.join('；')
        break
      }
      feedback = issues.map((line) => `- ${line}`).join('\n')
      extra = ''
    }

    if (!passed) {
      if (result.unavailable) break
      result.outcomes.push({ ok: false, label, reason: failure })
    }
  }

  const drafts = result.outcomes.flatMap((outcome) => (outcome.ok ? [outcome.draft] : []))
  if (drafts.length > 0) {
    const persisted = await persistArtifacts({ courseId: input.courseId, sectionId: input.sectionId, drafts })
    result.issues = persisted.issues
    result.persisted = persisted.persisted
  }
  return result
}
