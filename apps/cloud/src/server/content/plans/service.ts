import 'server-only'
import {
  AGENT_NOTE_KIND,
  type CourseOutlineView,
  type PlanCoverageView,
  type PlanJobView,
  type PlanMaterialView,
  type PlanReviewView,
  type PlanView,
  type SessionUser,
  type SubmitPlanInputRequest,
  type TweakPlanRequest,
  conceptEdgeRecordView,
  conceptView,
  conceptsResponse,
  normalizeOutlineNodes,
  parseOutlineText,
  planJobView,
  planView,
  renderOutlineText,
  submitPlanInputRequest,
  tweakPlanRequest,
} from '@trend-suite/contracts'
import { newId } from '@/server/lib/ids'
import { withTransaction } from '@/server/lib/db'
import { badRequest, HttpError } from '@/server/lib/http'
import { getCourseForUser, requireOwnedCourse } from '../service'
import { recordSystemEvent, findOpenThread, setThreadPhase } from '@/server/agent-runtime/repo'
import { clearSectionConversation } from '@/server/agent-runtime/checkpoint'
import { listOwnedAssetIds } from '../repo'
import { listAssetsByCourse, listAssetsByIds, listAssetsByOwner, listCourseTitles } from '@/server/pipeline/repo'
import {
  listSourceUnitPointsByCourse,
  listUnitCountsByAssets,
} from '@/server/pipeline/processing/repo'
import { enqueueJob, findJobByCourse } from '@/server/pipeline/jobs/repo'
import { JOB_KIND } from '@/server/pipeline/jobs/kinds'
import { MAX_SECTION_ATTEMPTS } from '@/server/production/limits'
import {
  findPendingRebuildDecision,
  markDecisionAppliedTx,
  reconcileSectionsTx,
} from '@/server/production/append/repo'
import {
  parseOutline,
  parseStoredOutline,
  resolveCourseOutline,
  textReproducesOutline,
} from './outline'
import { applyTweak, describeTweak, refreshAfterTweak, type PlanLesson, type TweakedContent } from './tweak'
import * as repo from './repo'

/**
 * 方案状态机（arch/05 §5 阶段三）：起草（队列）→ 批准（锁定基准版）
 * / 打回（意见重起草）/ 微调（结构化即时生效）。
 * 写动作给课程所属教师；admin 兼具 producer 做课权限（arch/01 角色口径）。
 */


export type PlanActor = SessionUser

/** 生产粒度 = 目录叶子节点（无子节点的节点即一节；篇/卷整卷无分节时它自己就是节）。 */
function leafSectionNodes(nodes: { id: string; title: string; parentId: string | null }[]): {
  id: string
  title: string
  parentId: string | null
}[] {
  const parents = new Set(
    nodes.flatMap((node) => (node.parentId ? [node.parentId] : [])),
  )
  return nodes.filter((node) => !parents.has(node.id))
}

function toPlanJobView(row: {
  id: string
  course_id: string | null
  status: string
  attempts: number
  error_code: string | null
  error_message: string | null
  step: string
  progress: string
  updated_at: Date
}): PlanJobView {
  const progress = Number(row.progress)
  return planJobView.parse({
    id: row.id,
    courseId: row.course_id,
    status: row.status,
    attempts: row.attempts,
    errorCode: row.error_code,
    errorMessage: row.error_message,
    step: row.step,
    progress: Number.isFinite(progress) ? Math.max(0, Math.min(100, Math.round(progress))) : 0,
    updatedAt: row.updated_at.toISOString(),
  })
}

/**
 * 素材覆盖率：目录覆盖了素材里多少条教学要点。
 * 没有理解结果的素材没有要点可比——返回 null，不编 0%。
 */
async function planCoverageOf(
  courseId: string,
  lessons: PlanLesson[],
): Promise<PlanCoverageView | null> {
  const units = await listSourceUnitPointsByCourse(courseId)
  if (units.length === 0) return null
  const pointsById = new Map(units.map((unit) => [unit.id, unit.points.length]))
  const totalPoints = units.reduce((sum, unit) => sum + unit.points.length, 0)
  const bound = new Set(lessons.flatMap((lesson) => lesson.sourceUnitIds))
  const coveredPoints = [...bound].reduce((sum, id) => sum + (pointsById.get(id) ?? 0), 0)
  if (totalPoints === 0) return null
  return { coveredPoints, totalPoints, ratio: coveredPoints / totalPoints }
}

async function toPlanView(row: repo.CoursePlanRow): Promise<PlanView> {
  const lessons = (row.section_plan as TweakedContent['sectionPlan']).lessons ?? []
  const coverage = await planCoverageOf(row.course_id, lessons)
  const rawSkeleton = (row.skeleton as TweakedContent['skeleton']) ?? { nodes: [] }
  const skeleton = { nodes: normalizeOutlineNodes(rawSkeleton.nodes ?? []) }
  return planView.parse({
    id: row.id,
    courseId: row.course_id,
    version: row.version,
    status: row.status,
    origin: row.origin,
    skeleton,
    conceptMap: row.concept_map,
    glossary: row.glossary,
    sectionPlan: { lessons },
    violations: row.violations,
    coverage,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  })
}

function contentOf(row: repo.CoursePlanRow): TweakedContent {
  const rawSkeleton = (row.skeleton as TweakedContent['skeleton']) ?? { nodes: [] }
  return {
    skeleton: { nodes: normalizeOutlineNodes(rawSkeleton.nodes ?? []) },
    conceptMap: row.concept_map as TweakedContent['conceptMap'],
    glossary: row.glossary as TweakedContent['glossary'],
    sectionPlan: row.section_plan as TweakedContent['sectionPlan'],
    violations: (row.violations ?? []) as TweakedContent['violations'],
  }
}

// ---------------------------------------------------------------- 提交目标与目录（触发起草）

/**
 * 线程语境的内部变体（agent 工具复用）：调用方已在线程授权语境校验过属主与
 * 角色，这里不再重复权限检查；门禁（素材就绪度、素材归属）全部保留。
 * 规划模式与参与素材不传 = 沿用课程已存的选择（agent 漏传不能降级或清空）。
 */
export async function savePlanInputInternal(
  courseId: string,
  actorId: string,
  input: SubmitPlanInputRequest,
): Promise<PlanJobView> {
  const body = submitPlanInputRequest.parse(input)
  const existing = await repo.findCoursePlanInput(courseId)
  // 目录先验可留空（原型口径）：留空则由 Agent 依据目标与素材代拟一版并回写。
  const outlineText = body.outlineText.trim()
  let outline: CourseOutlineView | null = null
  if (outlineText.length > 0) {
    const parsed = parseOutlineText(outlineText)
    if (parsed.issues.length === 0) {
      outline = parseOutline(outlineText)
    } else {
      // 存量三级原文原样回传（大纲页「重新生成」/ Agent draft_plan）：
      // 若库内目录树有效则沿用归一后的树，避免历史课重新生成误报 400。
      const sameAsStored = outlineText === (existing?.outline_text ?? '').trim()
      const stored = sameAsStored ? parseStoredOutline(existing?.outline) : null
      outline = stored ?? parseOutline(outlineText)
    }
  }

  // 就绪度门禁（T7）：素材未全部就绪不可触发起草（partial 本迭代不开放）。
  // 参与本次规划的是教师勾选的那几份（可跨课）；不勾就是本课素材。
  let assets = await listAssetsByCourse(courseId)
  if (body.assetIds && body.assetIds.length > 0) {
    const owned = await listOwnedAssetIds(actorId, body.assetIds)
    if (owned.length !== body.assetIds.length) {
      throw badRequest('素材不存在或不属于你', { path: 'assetIds', message: '请重新选择素材' })
    }
    assets = await listAssetsByIds(body.assetIds)
  }
  const readyCount = assets.filter((asset) => asset.status === 'ready').length
  if (assets.length === 0) {
    throw new HttpError(409, 'plan_not_draftable', '请先上传并加工课程素材')
  }
  if (!body.allowPartial && readyCount < assets.length) {
    throw new HttpError(409, 'plan_not_draftable', '素材尚未全部就绪，无法起草方案')
  }

  // 已有草案时重新提交 = 修订提纲重起草：旧草案转 superseded。
  const draft = await repo.findDraftPlan(courseId)
  if (draft) await repo.updatePlanStatus(draft.id, 'superseded')

  // 目标与素材沿用课程上已存的值：agent 调 draft_plan 时没带的字段不能被清空。
  const goal = body.goal.trim() || existing?.goal?.trim() || ''
  if (!goal) {
    throw badRequest('课程目标缺失', { path: 'goal', message: '先在对话里给出课程目标' })
  }
  await repo.updateCoursePlanInput(courseId, {
    goal,
    outlineText: outlineText || (existing?.outline_text ?? ''),
    outline: outline ?? existing?.outline ?? null,
  })
  // 规划模式与参与素材单独存：智能规划要重排目录，但不必改教师原文。
  // 不传 = 沿用课程当前的选择（新建课程默认 smart），别把智能规划降级成沿用骨架；
  // 参与素材同理——agent 漏传 assetIds 不能把教师勾选的那几份清空。
  await repo.updatePlanSelection(courseId, {
    planMode: body.mode ?? existing?.plan_mode ?? 'follow_manual',
    planAssetIds:
      body.assetIds && body.assetIds.length > 0 ? body.assetIds : existing?.plan_asset_ids ?? null,
  })

  return toPlanJobView(await enqueueJob({ courseId, kind: JOB_KIND.curriculumDraft, origin: 'agent' }))
}

// ---------------------------------------------------------------- 当前方案（轮询）

export async function getPlanFor(
  actor: PlanActor,
  courseId: string,
): Promise<{
  plan: PlanView | null
  job: PlanJobView | null
  input: { goal: string; outlineText: string } | null
  materials: PlanMaterialView[]
  review: PlanReviewView | null
}> {
  await getCourseForUser(actor, courseId)
  const [draft, approved, job, input, courseAssets, library, review] = await Promise.all([
    repo.findDraftPlan(courseId),
    repo.findApprovedPlan(courseId),
    findJobByCourse({ courseId, kind: JOB_KIND.curriculumDraft }),
    repo.findCoursePlanInput(courseId),
    listAssetsByCourse(courseId),
    listAssetsByOwner(actor.role === 'producer' ? actor.id : null),
    repo.findLatestReview(courseId),
  ])
  const active = draft ?? approved
  // 目标必回填（教师可能只交了目标）；目录可能是空的（待 Agent 代拟）。
  const inputMeta = input?.goal ? { goal: input.goal, outlineText: input.outline_text ?? '' } : null
  const countsByAsset = new Map(
    (await listUnitCountsByAssets(library.map((asset) => asset.id))).map((row) => [
      row.asset_id,
      row,
    ]),
  )
  const courseIds = [...new Set(library.map((asset) => asset.course_id).filter((id) => id !== null))]
  const courseTitles = await listCourseTitles(courseIds)
  const selectedIds = new Set(courseAssets.map((asset) => asset.id))
  const materials: PlanMaterialView[] = library.map((asset) => {
    const counts = countsByAsset.get(asset.id)
    return {
      id: asset.id,
      fileName: asset.original_name ?? '素材',
      courseTitle: asset.course_id ? (courseTitles.get(asset.course_id) ?? null) : null,
      durationS: asset.duration_s === null ? null : Number(asset.duration_s),
      unitCount: counts?.unit_count ?? 0,
      pointCount: counts?.point_count ?? 0,
      selected: selectedIds.has(asset.id),
      status: asset.status,
    }
  })
  return {
    plan: active ? await toPlanView(active) : null,
    job: job ? toPlanJobView(job) : null,
    input: inputMeta,
    materials,
    review: review
      ? {
          id: review.id,
          courseId: review.course_id,
          status: review.status,
          attempts: review.attempts,
          issues: review.issues,
          createdAt: review.created_at.toISOString(),
        }
      : null,
  }
}

// ---------------------------------------------------------------- 批准（锁定基准版）

export async function approvePlan(actor: PlanActor, courseId: string): Promise<PlanView> {
  await requireOwnedCourse(actor, courseId)
  const draft = await repo.findDraftPlan(courseId)
  if (!draft) throw badRequest('没有待批准的方案草案')

  const content = contentOf(draft)
  const lowMatch = content.skeleton.nodes.filter((node) => node.matchStatus === 'low_match')
  // 只有「待教师裁决」的拒绝记录才阻塞批准——已自动处理（剔除 / 还原 / 裁剪）的只留痕。
  const pending = content.violations.filter((violation) => !violation.resolved)
  if (lowMatch.length > 0 || pending.length > 0) {
    throw new HttpError(
      409,
      'plan_unresolved',
      lowMatch.length > 0
        ? `存在 ${lowMatch.length} 个证据不足的分节，请先裁决（修订提纲或补充素材）`
        : `存在 ${pending.length} 条待裁决的拒绝记录，请修订提纲后重新起草`,
    )
  }

  const conceptMap = content.conceptMap
  // 逐节生产播种：目录叶子节点 = 节（arch/05 §6 粒度），批准事务内幂等对账。
  const leafNodes = leafSectionNodes(content.skeleton.nodes)
  const oldApproved = await repo.findApprovedPlan(courseId)
  const oldContent = oldApproved ? contentOf(oldApproved) : null
  const pendingRebuild = await findPendingRebuildDecision(courseId)
  let resetSections: { sectionId: string; title: string; attempts: number }[] = []
  let deletedSections: { sectionId: string; attempts: number }[] = []
  await withTransaction(async (tx) => {
    // 重新批准（B 重做课程骨架）：旧批准版入历史，概念库整体替换为新方案的概念。
    if (oldApproved) {
      await repo.updatePlanStatus(oldApproved.id, 'superseded', tx)
      await repo.clearConcepts(courseId, tx)
    }
    // 概念落库沿用草案 id（cpt_），保证后续微调 add_alias 能同步更新。
    await repo.insertConcepts(
      conceptMap.concepts.map((concept) => ({
        id: concept.id,
        courseId,
        name: concept.name,
        aliases: concept.aliases,
        definition: concept.definition,
      })),
      tx,
    )
    await repo.insertConceptEdges(
      conceptMap.edges.map((edge) => ({
        id: newId('concept'),
        courseId,
        fromConcept: edge.fromId,
        toConcept: edge.toId,
        kind: edge.kind,
      })),
      tx,
    )
    await repo.updatePlanStatus(draft.id, 'approved', tx)
    const reconciled = await reconcileSectionsTx(tx, courseId, {
      leaves: leafNodes.map((node, index) => ({
        sectionId: node.id,
        title: node.title,
        order: index,
      })),
      oldApproved: oldContent
        ? {
            nodes: oldContent.skeleton.nodes.map((node) => ({
              id: node.id,
              parentId: node.parentId,
              sourceUnitIds: node.sourceUnitIds ?? [],
            })),
            lessons: (oldContent.sectionPlan?.lessons ?? []).map((lesson) => ({
              sectionId: lesson.sectionId,
              sourceUnitIds: lesson.sourceUnitIds ?? [],
            })),
          }
        : null,
      newSkeleton: {
        nodes: content.skeleton.nodes.map((node) => ({
          id: node.id,
          parentId: node.parentId,
          sourceUnitIds: node.sourceUnitIds ?? [],
        })),
      },
      newLessons: (content.sectionPlan?.lessons ?? []).map((lesson) => ({
        sectionId: lesson.sectionId,
        sourceUnitIds: lesson.sourceUnitIds ?? [],
      })),
      decisionAffected: Array.isArray(pendingRebuild?.affected_section_ids)
        ? pendingRebuild.affected_section_ids
        : [],
    })
    resetSections = reconciled.reset
    deletedSections = reconciled.deleted
    if (pendingRebuild) {
      await markDecisionAppliedTx(
        tx,
        pendingRebuild.id,
        resetSections.map((section) => section.sectionId),
      )
    }
    // 一课一线程：批准不换线程，只把线程的阶段属性翻成 production——
    // 方案阶段的对话留在同一条流里（arch/08 §2）。与批准同事务：方案已批而阶段没翻，
    // 界面会短暂地拿生产口径读一条还在方案期的线程。
    const thread = await findOpenThread(courseId)
    if (thread) await setThreadPhase(thread.id, 'production', tx)
  })
  // 重置 / 删除的节清模型对话（含按尝试分出的新对话键）；新批次从新对话起。
  for (const section of [...resetSections, ...deletedSections]) {
    await clearSectionConversation(
      courseId,
      section.sectionId,
      section.attempts + MAX_SECTION_ATTEMPTS + 2,
    ).catch(() => undefined)
  }
  if (pendingRebuild) {
    await recordSystemEvent(
      courseId,
      'production',
      AGENT_NOTE_KIND.materialAppended,
      `方案新版本已批准：追加素材「${pendingRebuild.asset_name}」的重做骨架完成${
        resetSections.length > 0 ? `，${resetSections.length} 节将重新制作` : '，没有节需要重做'
      }。`,
      'info',
    )
  }
  await enqueueJob({ courseId, kind: JOB_KIND.productionRun, origin: 'agent' })
  const approved = await repo.findPlanById(draft.id)
  return await toPlanView(approved!)
}

// ---------------------------------------------------------------- 打回（意见重起草）

/** 打回的核心逻辑（不含权限校验）：agent-chat 的 revise_plan 工具在线程授权语境下复用。 */
export async function rejectPlanInternal(
  courseId: string,
  feedback: string,
  actorId: string,
): Promise<PlanView> {
  const draft = await repo.findDraftPlan(courseId)
  if (!draft) throw badRequest('没有可打回的草案')

  // 不重跑素材理解：占位行携带上一版内容与教师意见，worker 只重新综合。
  const version = await repo.nextPlanVersion(courseId)
  const created = await withTransaction(async (tx) => {
    await repo.updatePlanStatus(draft.id, 'rejected', tx)
    return repo.insertPlan(
      {
        id: newId('plan'),
        courseId,
        version,
        status: 'draft',
        origin: 'revision',
        parentPlanId: draft.id,
        triggerNote: feedback,
        createdBy: actorId,
        ...contentOf(draft),
      },
      tx,
    )
  })
  await enqueueJob({ courseId, kind: JOB_KIND.curriculumDraft, origin: 'agent' })
  return await toPlanView(created)
}

// ---------------------------------------------------------------- 微调（结构化，即时生效）

export async function tweakPlan(
  actor: PlanActor,
  courseId: string,
  input: unknown,
): Promise<PlanView> {
  await requireOwnedCourse(actor, courseId)
  return tweakPlanInternal(courseId, tweakPlanRequest.parse(input), actor.id)
}

/** 微调的核心逻辑（不含权限校验）：agent-chat 的 apply_tweak 工具在线程授权语境下复用。 */
export async function tweakPlanInternal(
  courseId: string,
  op: TweakPlanRequest,
  actorId: string,
): Promise<PlanView> {
  const active = (await repo.findDraftPlan(courseId)) ?? (await repo.findApprovedPlan(courseId))
  if (!active) throw badRequest('暂无可微调的方案')

  const inputRow = await repo.findCoursePlanInput(courseId)
  // 目录口径与起草侧同一份（resolveCourseOutline：文本优先、jsonb 兜底）——
  // 只认 jsonb 会在「有原文、树还没落库」时误报目录缺失。
  const outline = inputRow ? resolveCourseOutline(inputRow) : null
  if (!outline) throw badRequest('课程目录缺失，请先提交课程目标与目录')
  const tweaked = applyTweak(contentOf(active), op, outline)
  // 微调后重算匹配度与课时标题：删节、挪位、改名都要立刻反映到方案视图上。
  const refreshed = refreshAfterTweak(tweaked.content, tweaked.outline)

  const version = await repo.nextPlanVersion(courseId)
  const wasApproved = active.status === 'approved'
  const created = await withTransaction(async (tx) => {
    await repo.updatePlanStatus(active.id, 'superseded', tx)
    const row = await repo.insertPlan(
      {
        id: newId('plan'),
        courseId,
        version,
        status: wasApproved ? 'approved' : 'draft',
        origin: 'tweak',
        parentPlanId: active.id,
        triggerNote: JSON.stringify(op),
        createdBy: actorId,
        ...refreshed,
      },
      tx,
    )
    // 已批准方案的别名微调要同步概念表（术语校验基准随之更新）。
    if (wasApproved && op.op === 'add_alias') {
      const concept = tweaked.content.conceptMap.concepts.find((entry) => entry.id === op.conceptId)
      if (concept) {
        await repo.updateConceptAliases(courseId, op.conceptId, concept.aliases)
      }
    }
    return row
  })
  await repo.updateCourseOutline(courseId, tweaked.outline)
  // 仅当文本可逐节点还原当前目录树 id（或本次本就以文本为源）时回写 outline_text，
  // 防止存量三级课归一或重排后文本重新解析导致节点 id 漂移。
  const rendered = renderOutlineText(
    tweaked.outline.nodes.map((node) => ({ level: node.level as 1 | 2, title: node.title })),
  )
  const textWasSource =
    !(parseStoredOutline(inputRow?.outline)?.nodes.length) &&
    Boolean(inputRow?.outline_text?.trim() && parseOutlineText(inputRow.outline_text).issues.length === 0)
  if (textWasSource || textReproducesOutline(rendered, tweaked.outline)) {
    await repo.updateCourseOutlineText(courseId, rendered)
  }
  // 微调留痕：写在这里（唯一的变更执行点），右栏直连与 Agent 的 apply_tweak
  // 都经过它——教师改了什么，对话流里都有据可查，Agent 下一轮也读得到。
  await recordSystemEvent(
    courseId,
    'plan',
    AGENT_NOTE_KIND.planTweaked,
    `${describeTweak(contentOf(active), op)}（当前版本 v${version}）`,
    'info',
  )
  return await toPlanView(created)
}

// ---------------------------------------------------------------- 概念（批准后只读）

export async function listConceptsFor(actor: PlanActor, courseId: string) {
  await getCourseForUser(actor, courseId)
  const [items, edges] = await Promise.all([
    repo.listConceptRows(courseId),
    repo.listConceptEdgeRows(courseId),
  ])
  return conceptsResponse.parse({
    items: items.map((row) =>
      conceptView.parse({
        id: row.id,
        courseId: row.course_id,
        name: row.name,
        aliases: row.aliases,
        definition: row.definition,
        createdAt: row.created_at.toISOString(),
      }),
    ),
    edges: edges.map((row) =>
      conceptEdgeRecordView.parse({
        id: row.id,
        fromConceptId: row.from_concept,
        toConceptId: row.to_concept,
        kind: row.kind,
      }),
    ),
  })
}
