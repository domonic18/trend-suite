import 'server-only'
import { z } from 'zod'
import {
  AGENT_NOTE_KIND,
  buildOutlineFromSections,
  stripOutlineNumbering,
  type CourseOutlineView,
  type OutlineNode,
  type PlanCheckIssueView,
  type PlanConceptMapView,
  type PlanGlossaryView,
  type PlanSkeletonView,
  type PlanViolationView,
} from '@trend-suite/contracts'
import { newId } from '@/server/lib/ids'
import { findCourseById } from '../repo'
import * as jobs from '@/server/pipeline/jobs/repo'
import type { PipelineJobRow } from '@/server/pipeline/jobs/repo'
import { listAssetsByCourse } from '@/server/pipeline/repo'
import { listSourceUnitsByCourse } from '@/server/pipeline/processing/repo'
import { runLlmJson, LlmError } from '../agents/llm'
import { recordSystemEvent } from '@/server/agent-runtime/repo'
import {
  buildSkeleton,
  deriveMatchesFromUnits,
  resolveCourseOutline,
  trimOutlineToBudget,
  type OutlineMatch,
} from './outline'
import { validateConceptMap, glossaryOf } from './concepts'
import {
  buildPlanningUnits,
  deriveLessonBudget,
  deriveTotalMinutes,
  formatPlanningUnits,
  totalPoints,
  MAX_POINTS_PER_LESSON,
  MIN_POINTS_PER_LESSON,
  type PlanningUnit,
} from './planning'
import { buildLessonsFromOutline } from './lessons'
import { checkPlanDraft, formatCheckIssues } from './selfcheck'
import * as repo from './repo'
import type { PlanLesson } from './tweak'
import { promptText } from '@/server/prompts/catalog'
import { recoverAfterDraftFailure } from '@/server/production/append/recovery'

/**
 * 方案起草 worker 入口（arch/05 §5 阶段三）：join 课程目标 + 人工目录 + 就绪素材
 * 转写语料 → LLM 产 JSON → 目录/概念校验 → 回写草案行。打回重起草不重跑素材理解，
 * 只追加教师意见。失败经 failJob 走队列退避（LlmError.retryable）。
 */

const CURRICULUM_TASK = 'content.curriculum'
/**
 * 综合起草的 token 上限：推理型模型的思考与正文共用 max_tokens 预算，
 * 目录较大时思考可能吃掉 10K+，16K 会把 JSON 截断（实测连续三次撞满 16000）。
 */
const MAX_TOKENS = 32_000
/** 转写语料字符上限：超长课程按序截断（标记省略），避免单请求超上下文。 */
const CORPUS_MAX_CHARS = 48_000

const draftOutputSchema = z.object({
  matches: z
    .array(
      z.object({
        nodeId: z.string(),
        /** 缺省即「无证据支撑」：模型漏写该键不该让整轮起草报废（null 本就是合法取值）。 */
        matchScore: z.number().min(0).max(1).nullable().default(null),
      }),
    )
    .default([]),
  concepts: z
    .array(
      z.object({
        name: z.string().min(1),
        aliases: z.array(z.string()).default([]),
        definition: z.string().nullable().default(null),
      }),
    )
    .default([]),
  edges: z
    .array(
      z.object({
        from: z.string().min(1),
        to: z.string().min(1),
        kind: z.string(),
      }),
    )
    .default([]),
  lessons: z
    .array(
      z.object({
        sectionId: z.string().nullable().default(null),
        title: z.string().min(1),
        subLessonCount: z.number().int(),
        estimatedMinutes: z.number().int(),
        parallelSlot: z.number().int(),
        /** 该课时覆盖的证据单元 id（智能规划输入里给过的那批）。 */
        sourceUnitIds: z.array(z.string()).default([]),
      }),
    )
    .default([]),
})

/** 失败原因码 → 教师看得懂的一句话（对齐前端 draftFailure 的归因口径）。 */
function describeDraftFailure(code: string, message: string): string {
  switch (code) {
    case 'llm_timeout':
      return '模型响应超时（上游忙或推理耗时过长）'
    case 'llm_upstream':
      return '上游模型服务返回错误'
    case 'llm_truncated':
      return '模型输出被截断，内容不完整'
    case 'llm_bad_json':
      return '模型输出不是合法 JSON'
    case 'llm_schema':
      return '模型输出不符合约定结构'
    case 'material_not_understood':
      return '所选素材还没有理解结果'
    case 'plan_self_check_failed':
      return '规划自检连续未通过，已转人工'
    default:
      return message || code
  }
}

/** Agent 代拟目录的结构（章=1 / 节=2）。 */
const outlineDraftSchema = z.object({
  sections: z
    .array(
      z.object({
        level: z.union([z.literal(1), z.literal(2)]),
        title: z.string().min(1),
        /** 节级条目覆盖的证据单元 id（智能规划时逐条绑定出处）。 */
        sourceUnitIds: z.array(z.string()).default([]),
      }),
    )
    .max(200, '目录条目过多')
    .default([]),
})

/**
 * 代拟目录的 token 上限：推理型模型的思考与正文共用 max_tokens 预算，
 * 4K 会被思考吃光导致 JSON 截断——给足余量（综合方案那步是 32K）。
 * 实测目录正文 1 万～1.2 万 token：12K 会撞满截断，16K 才留得住。
 */
const OUTLINE_MAX_TOKENS = 16_000

function msToClock(ms: number): string {
  const total = Math.floor(ms / 1000)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`
}

function buildCorpus(lines: repo.TranscriptLineRow[]): string {
  const parts: string[] = []
  let used = 0
  for (const line of lines) {
    const name = line.original_name ?? '素材'
    const part = `【${name} ${msToClock(line.start_ms)}】${line.text}\n`
    if (used + part.length > CORPUS_MAX_CHARS) {
      parts.push(`（语料过长，已截断：仅保留前 ${parts.length} 段）\n`)
      break
    }
    parts.push(part)
    used += part.length
  }
  return parts.join('')
}

function buildPrompt(input: {
  mode: 'smart' | 'follow_manual'
  goal: string
  outlineNodes: { id: string; title: string }[]
  corpus: string
  feedback: string | null
  units: PlanningUnit[]
  budget: { min: number; max: number; target: number } | null
}): { system: string; user: string } {
  const smart = input.mode === 'smart'
  const hasUnits = input.units.length > 0
  const system = promptText('content-plans.plan.system', {
    matchRule: smart
      ? promptText('content-plans.plan.matchRule.smart')
      : promptText('content-plans.plan.matchRule.strict'),
    unitsRule: hasUnits
      ? promptText('content-plans.plan.unitsRule.with')
      : promptText('content-plans.plan.unitsRule.without'),
  })

  const outlineList = input.outlineNodes.map((node) => `${node.id}: ${node.title}`).join('\n')
  const user = [
    promptText('content-plans.user.goal', { goal: input.goal }),
    promptText('content-plans.user.outline', { outline: outlineList }),
    input.feedback ? promptText('content-plans.user.feedback.draft', { feedback: input.feedback }) : null,
    hasUnits
      ? promptText('content-plans.user.units', { units: formatPlanningUnits(input.units) })
      : promptText('content-plans.user.corpus', {
          corpus: input.corpus || promptText('content-plans.corpus.empty'),
        }),
    smart && input.budget
      ? promptText('content-plans.user.budget.plan', {
          points: totalPoints(input.units),
          min: input.budget.min,
          max: input.budget.max,
          target: input.budget.target,
        })
      : null,
  ]
    .filter((section) => section !== null)
    .join('\n\n')
  return { system, user }
}

/** 语料兜底的代拟提示词：素材没有理解结果时仍能起草（质量不如要点驱动）。 */
function buildCorpusOutlinePrompt(input: {
  goal: string
  corpus: string
  feedback: string | null
}): { system: string; user: string } {
  const system = promptText('content-plans.outline.corpus.system')
  const user = [
    promptText('content-plans.user.goal', { goal: input.goal }),
    input.feedback ? promptText('content-plans.user.feedback.outline', { feedback: input.feedback }) : null,
    promptText('content-plans.user.corpus', {
      corpus: input.corpus || promptText('content-plans.corpus.empty'),
    }),
  ]
    .filter((section) => section !== null)
    .join('\n\n')
  return { system, user }
}

/**
 * 要点驱动的智能规划提示词（迭代 8）。
 *
 * 目录规模由素材推导（规模边界写进提示词），每个课时必须给出出处——
 * 出处是后面「素材覆盖率」与「证据不足」判定的唯一依据。
 */
function buildSmartOutlinePrompt(input: {
  goal: string
  units: PlanningUnit[]
  budget: { min: number; max: number; target: number }
  feedback: string | null
}): { system: string; user: string } {
  const system = promptText('content-plans.outline.smart.system', {
    minPoints: MIN_POINTS_PER_LESSON,
    maxPoints: MAX_POINTS_PER_LESSON,
  })
  const user = [
    promptText('content-plans.user.goal', { goal: input.goal }),
    input.feedback ? promptText('content-plans.user.feedback.outline', { feedback: input.feedback }) : null,
    promptText('content-plans.user.units', { units: formatPlanningUnits(input.units) }),
    promptText('content-plans.user.budget.outline', {
      points: totalPoints(input.units),
      min: input.budget.min,
      max: input.budget.max,
      target: input.budget.target,
    }),
  ]
    .filter((section) => section !== null)
    .join('\n\n')
  return { system, user }
}

/** Agent 代拟目录 → 规范目录文本 + 目录树（文本与树同源，见 contracts outline.ts）。 */
async function draftOutline(input: {
  courseId: string
  goal: string
  corpus: string
  feedback: string | null
  units: PlanningUnit[]
  budget: { min: number; max: number; target: number } | null
}): Promise<{ text: string; nodes: OutlineNode[]; unitIdsByNodeId: Map<string, string[]> }> {
  const smart = input.units.length > 0 && input.budget !== null
  const prompt = smart
    ? buildSmartOutlinePrompt({
        goal: input.goal,
        units: input.units,
        budget: input.budget!,
        feedback: input.feedback,
      })
    : buildCorpusOutlinePrompt({ goal: input.goal, corpus: input.corpus, feedback: input.feedback })
  const { data } = await runLlmJson({
    task: CURRICULUM_TASK,
    purpose: 'llm',
    refType: 'course',
    refId: input.courseId,
    system: prompt.system,
    user: prompt.user,
    maxTokens: OUTLINE_MAX_TOKENS,
    schema: outlineDraftSchema,
    phase: 'outline',
    summarize: (out) => `sections=${out.sections.length}`,
  })
  // 空标题的条目不进目录（渲染时会跳过），先滤掉再与目录树按序对齐。
  const sections = data.sections.filter(
    (section) => stripOutlineNumbering(section.title).length > 0,
  )
  const { text, nodes } = buildOutlineFromSections(
    sections.map((section) => ({ level: section.level, title: section.title })),
  )
  const unitIdsByNodeId = new Map<string, string[]>()
  nodes.forEach((node, index) => {
    unitIdsByNodeId.set(node.id, sections[index]?.sourceUnitIds ?? [])
  })
  return { text, nodes, unitIdsByNodeId }
}

/** 规划自检的最大尝试次数：不通过的方案不呈现给教师，自动重规划 ≤3 次后转人工。 */
const MAX_PLAN_ATTEMPTS = 3

/** 一次规划尝试的产物：自检通过后才落库。 */
type DraftAttempt = {
  outline: CourseOutlineView
  unitIdsByNodeId: Map<string, string[]>
  skeleton: PlanSkeletonView
  conceptMap: PlanConceptMapView
  glossary: PlanGlossaryView
  lessons: PlanLesson[]
  violations: PlanViolationView[]
  runId: string
  /** Agent 代拟出的目录文本（沿用人工目录骨架时才回写）。 */
  draftedText: string
  /** 本次是否真的代拟了目录（教师已有目录则不动教师那份）。 */
  draftedOutline: boolean
}

/** worker 分派入口：跑一个 curriculum_draft 任务。 */
export async function runCurriculumDraft(job: PipelineJobRow): Promise<void> {
  const courseId = job.course_id
  if (!courseId) {
    await jobs.failJob({ jobId: job.id, code: 'course_not_found', message: '任务未挂课程', retryable: false })
    return
  }
  try {
    const course = await findCourseById(courseId)
    if (!course) {
      await jobs.failJob({ jobId: job.id, code: 'course_not_found', message: '课程不存在', retryable: false })
      return
    }
    const inputRow = await repo.findCoursePlanInput(courseId)
    if (!inputRow?.goal) {
      await jobs.failJob({
        jobId: job.id,
        code: 'plan_input_missing',
        message: '课程目标缺失，无法起草',
        retryable: false,
      })
      await recoverAfterDraftFailure(courseId, '课程目标缺失，无法起草').catch(() => undefined)
      return
    }
    const goal = inputRow.goal

    await jobs.updateJobProgress({ jobId: job.id, step: 'corpus', progress: 10 })
    const lines = await repo.listTranscriptLines(courseId)
    const corpus = buildCorpus(lines)
    const draft = await repo.findDraftPlan(courseId)
    const teacherFeedback = draft?.origin === 'revision' ? draft.trigger_note : null

    // 参与规划的素材：教师勾选的子集（不勾 = 课程全部素材）。
    const assets = await listAssetsByCourse(courseId)
    const selectedIds = inputRow.plan_asset_ids
    const selected =
      selectedIds && selectedIds.length > 0
        ? assets.filter((asset) => selectedIds.includes(asset.id))
        : assets
    const selectedIdSet = new Set(selected.map((asset) => asset.id))
    const assetNames = new Map(assets.map((asset) => [asset.id, asset.original_name ?? '素材']))
    const assetDurations = new Map(
      assets.map((asset) => [asset.id, asset.duration_s === null ? null : Number(asset.duration_s)]),
    )
    const unitRows = await listSourceUnitsByCourse(courseId)
    const units = buildPlanningUnits(
      unitRows.filter((row) => selectedIdSet.has(row.asset_id)),
      assetNames,
    )
    const totalMinutes = deriveTotalMinutes(units, assetDurations)
    const budget = units.length > 0 ? deriveLessonBudget({ pointCount: totalPoints(units), totalMinutes }) : null

    const mode = inputRow.plan_mode === 'smart' ? 'smart' : 'follow_manual'

    // 智能规划的前提是素材有理解结果：没有要点就没法推导规模与出处，
    // 与其让模型凭空编，不如明确告诉教师去重跑理解。
    if (mode === 'smart' && units.length === 0) {
      await jobs.failJob({
        jobId: job.id,
        code: 'material_not_understood',
        message: '所选素材还没有理解结果，无法智能规划；请到素材页点「重跑理解」后再试',
        retryable: false,
      })
      await recoverAfterDraftFailure(courseId, '所选素材还没有理解结果，无法智能规划').catch(() => undefined)
      return
    }

    const knownUnitIds = new Set(units.map((unit) => unit.id))

    /** 跑一轮规划（目录 + 方案），产出自检用的完整产物；不落库。 */
    const draftOnce = async (feedback: string | null): Promise<DraftAttempt | null> => {
      // 目录先验：人工目录优先；智能规划重排目录；都没有则 Agent 代拟一版。
      // 口径与微调侧共用 resolveCourseOutline（outline.ts）——起草与微调看同一棵目录，
      // 智能规划只换工作目录树，不动教师粘贴的原文。
      let outline = mode === 'smart' ? null : resolveCourseOutline(inputRow)
      let unitIdsByNodeId = new Map<string, string[]>()
      const scaleViolations: PlanViolationView[] = []
      let draftedText = ''
      let draftedOutline = false

      if (!outline) {
        await jobs.updateJobProgress({ jobId: job.id, step: 'outlining', progress: 20 })
        await recordSystemEvent(
          courseId,
          'plan',
          AGENT_NOTE_KIND.planDrafting,
          '正在依据素材讲解要点代拟课程目录…',
          'info',
        )
        const drafted = await draftOutline({
          courseId,
          goal,
          corpus,
          feedback,
          units,
          budget,
        })
        if (drafted.nodes.length === 0) return null
        outline = { nodes: drafted.nodes }
        unitIdsByNodeId = drafted.unitIdsByNodeId
        draftedText = drafted.text
        draftedOutline = true
        // 规模裁剪：模型给的课时数超出素材推导的上限时裁掉多出来的，并留痕。
        // 只裁「Agent 代拟的」目录——教师粘贴的目录是目录先验，一个字都不动。
        if (budget) {
          const trimmed = trimOutlineToBudget(outline, budget.max)
          if (trimmed.trimmed > 0) {
            outline = trimmed.outline
            scaleViolations.push({
              kind: 'outline_violation',
              subject: '规划规模',
              reason: `节数超出素材推导的上限（${budget.max} 节），已裁掉 ${trimmed.trimmed} 个`,
              resolved: true,
            })
          }
        }
      }

      await jobs.updateJobProgress({ jobId: job.id, step: 'drafting', progress: 30 })
      await recordSystemEvent(
        courseId,
        'plan',
        AGENT_NOTE_KIND.planDrafting,
        '目录已定，正在生成课时、概念图与术语…',
        'info',
      )
      const prompt = buildPrompt({
        mode,
        goal,
        outlineNodes: outline.nodes,
        corpus,
        feedback,
        units,
        budget,
      })
      const { data, runId } = await runLlmJson({
        task: CURRICULUM_TASK,
        purpose: 'llm',
        refType: 'course',
        refId: courseId,
        system: prompt.system,
        user: prompt.user,
        maxTokens: MAX_TOKENS,
        schema: draftOutputSchema,
        phase: 'draft',
        summarize: (out) =>
          `nodes=${outline.nodes.length} matches=${out.matches.length} concepts=${out.concepts.length} edges=${out.edges.length} lessons=${out.lessons.length} units=${units.length}`,
      })

      await jobs.updateJobProgress({ jobId: job.id, step: 'validating', progress: 70 })
      // 顺序要紧：先按目录把课时与出处归位，再由出处推导匹配度——
      // 出处晚于匹配度推导时，人工目录模式下每一行都会变成「无证据支撑」。
      const built = buildLessonsFromOutline({
        outline,
        modelLessons: data.lessons,
        units,
        knownUnitIds,
        unitIdsByNodeId,
      })
      unitIdsByNodeId = built.unitIdsByNodeId
      const derived = deriveMatchesFromUnits(outline, unitIdsByNodeId)
      const derivedById = new Map(derived.map((match) => [match.nodeId, match.matchScore]))
      const modelScoreById = new Map(data.matches.map((match) => [match.nodeId, match.matchScore]))
      // 有出处以出处为准（两种模式同口径）；人工目录模式下没有出处的节点
      // 用模型的语料判断兜底，别让整页都飘红。
      const resolvedById = new Map<string, number | null>()
      for (const node of outline.nodes) {
        const derivedScore = derivedById.get(node.id) ?? null
        if (mode === 'smart') {
          resolvedById.set(node.id, derivedScore)
        } else {
          resolvedById.set(node.id, derivedScore !== null ? derivedScore : (modelScoreById.get(node.id) ?? null))
        }
      }
      const scoreOf = (nodeId: string, fallback: number | null): number | null =>
        resolvedById.has(nodeId) ? (resolvedById.get(nodeId) ?? null) : fallback
      const matches: OutlineMatch[] = [
        // 模型提到的节点（目录外的由 buildSkeleton 记进拒绝记录）。
        ...data.matches.map((match) => ({
          nodeId: match.nodeId,
          matchScore: scoreOf(match.nodeId, match.matchScore),
        })),
        // 模型没提到的目录节点：只有出处能给它打分。
        ...outline.nodes
          .filter((node) => !modelScoreById.has(node.id))
          .map((node) => ({ nodeId: node.id, matchScore: scoreOf(node.id, null) })),
      ]
      const skeleton = buildSkeleton(outline, matches, unitIdsByNodeId)
      const normalized = validateConceptMap({
        concepts: data.concepts,
        edges: data.edges,
      })
      const lessons = built.lessons
      const glossary = glossaryOf(normalized.conceptMap)
      const violations = [
        ...skeleton.violations,
        ...normalized.violations,
        ...built.violations,
        ...scaleViolations,
      ]
      return {
        outline,
        unitIdsByNodeId,
        skeleton: skeleton.skeleton,
        conceptMap: normalized.conceptMap,
        glossary,
        lessons,
        violations,
        runId,
        draftedText,
        draftedOutline,
      }
    }

    // 智能规划：自检不通过不呈现给教师——带失败原因自动重规划，≤3 次后转人工。
    const maxAttempts = mode === 'smart' ? MAX_PLAN_ATTEMPTS : 1
    let feedback: string | null = teacherFeedback
    let attempt: DraftAttempt | null = null
    let round = 0

    for (round = 1; round <= maxAttempts; round += 1) {
      const result = await draftOnce(feedback)
      if (mode !== 'smart') {
        attempt = result
        break
      }
      const issues: PlanCheckIssueView[] =
        result === null
          ? [
              {
                code: 'outline_empty',
                subject: '课程目录',
                message: 'Agent 没有产出任何目录条目',
              },
            ]
          : checkPlanDraft({
              nodes: result.outline.nodes,
              unitIdsByNodeId: result.unitIdsByNodeId,
              lessons: result.lessons,
              knownUnitIds,
              budget,
            })
      if (issues.length === 0) {
        attempt = result
        break
      }
      await repo.insertReview({
        courseId,
        planId: draft?.id ?? null,
        status: 'fail',
        attempts: round,
        issues,
      })
      if (round === maxAttempts) {
        await repo.insertReview({
          courseId,
          planId: draft?.id ?? null,
          status: 'manual',
          attempts: round,
          issues,
        })
        await jobs.failJob({
          jobId: job.id,
          code: 'plan_self_check_failed',
          message: `规划自检连续 ${round} 次未通过，已转人工处理：${issues
            .slice(0, 3)
            .map((issue) => issue.message)
            .join('；')}`,
          retryable: false,
        })
        await recoverAfterDraftFailure(courseId, '规划自检连续未通过，已转人工').catch(() => undefined)
        return
      }
      feedback = promptText('content-plans.plan.selfCheckFeedback', { issues: formatCheckIssues(issues) })
    }

    if (!attempt) {
      await jobs.failJob({
        jobId: job.id,
        code: 'outline_draft_empty',
        message: 'Agent 未能拟出课程目录，请补充课程目标或素材后重新提交',
        retryable: false,
      })
      await recoverAfterDraftFailure(courseId, 'Agent 未能拟出课程目录').catch(() => undefined)
      return
    }

    // 草案行：reject 占位行已存在则覆盖内容；首次起草由 worker 补建占位行。
    const target =
      draft ??
      (await repo.insertPlan({
        id: newId('plan'),
        courseId,
        version: await repo.nextPlanVersion(courseId),
        status: 'draft',
        origin: 'initial',
        createdBy: course.owner_id,
        skeleton: { nodes: [] },
        conceptMap: { concepts: [], edges: [] },
        glossary: { items: [] },
        sectionPlan: { lessons: [] },
        violations: [],
        aiRunId: null,
      }))
    await repo.updatePlanContent(target.id, {
      skeleton: attempt.skeleton,
      conceptMap: attempt.conceptMap,
      glossary: attempt.glossary,
      sectionPlan: { lessons: attempt.lessons },
      violations: attempt.violations,
      aiRunId: attempt.runId,
    })
    // 目录落库放在自检通过之后：坏目录不留痕。
    if (attempt.draftedOutline) {
      if (mode === 'smart') {
        // 智能规划只换工作目录树，教师原文（outline_text）留得住。
        await repo.updateCourseOutline(courseId, attempt.outline)
      } else {
        await repo.updateCoursePlanInput(courseId, {
          goal,
          outlineText: attempt.draftedText,
          outline: attempt.outline,
        })
      }
    }
    if (mode === 'smart') {
      await repo.insertReview({
        courseId,
        planId: target.id,
        status: 'pass',
        attempts: round,
        issues: [],
      })
    }

    // 起草完成通知对话流；唤醒只对已确认大纲的课程生效（教师已在 Agent 工作区，
    // 模型接着汇报要点并补发批准确认卡）——未确认时教师在大纲页看结果，不唤醒。
    await recordSystemEvent(
      courseId,
      'plan',
      AGENT_NOTE_KIND.planDrafted,
      '方案草案已生成，可查看并继续调整；确认后即批准进入制作。',
      'ok',
      { wake: true },
    )
    await jobs.completeJob(job.id, 'drafted')
  } catch (err) {
    const retryable = err instanceof LlmError ? err.retryable : false
    const code = err instanceof LlmError ? err.code : 'draft_failed'
    const reason = describeDraftFailure(code, (err as Error).message)
    const outcome = await jobs.failJob({ jobId: job.id, code, message: (err as Error).message, retryable })
    if (outcome === 'failed') {
      await recoverAfterDraftFailure(courseId, reason).catch(() => undefined)
      await recordSystemEvent(
        courseId,
        'plan',
        AGENT_NOTE_KIND.draftFailed,
        `起草失败：${reason}。可以在对话里让 Agent 重新起草。`,
        'err',
        { wake: true },
      )
    } else {
      // 还要重试：先把这一轮失败说清楚，别让教师对着「正在尝试」干等。
      await recordSystemEvent(
        courseId,
        'plan',
        AGENT_NOTE_KIND.draftRetrying,
        `第 ${job.attempts} 次尝试失败：${reason}。正在重试…`,
        'info',
      )
    }
  }
}
