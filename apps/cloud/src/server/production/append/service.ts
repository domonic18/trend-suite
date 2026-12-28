import 'server-only'
import {
  AGENT_NOTE_KIND,
  applyMaterialAppendRequest,
  materialAppendPreviewResponse,
  planGlossaryView,
  planSectionPlanView,
  planSkeletonView,
  type ApplyMaterialAppendResponse,
  type MaterialAppendPreviewResponse,
  type SessionUser,
} from '@trend-suite/contracts'
import { badRequest, forbidden, HttpError, notFound, parseInput } from '@/server/lib/http'
import { withTransaction } from '@/server/lib/db'
import { newId } from '@/server/lib/ids'
import { getCourseForUser, requireOwnedCourse } from '@/server/content/service'
import { listOwnedAssetIds } from '@/server/content/repo'
import {
  findApprovedPlan,
  findCoursePlanInput,
  findDraftPlan,
  insertPlan,
  listConceptRows,
} from '@/server/content/plans/repo'
import { resolveCourseOutline } from '@/server/content/plans/outline'
import { unitFactsOf } from '@/server/content/plans/planning'
import { findAssetById, type MediaAssetRow } from '@/server/pipeline/repo'
import {
  listSourceUnitsByAsset,
  listSourceUnitsByCourse,
  type SourceUnitRow,
} from '@/server/pipeline/processing/repo'
import { enqueueJob, findActiveJobByCourse } from '@/server/pipeline/jobs/repo'
import { JOB_KIND } from '@/server/pipeline/jobs/kinds'
import {
  ensureOpenThread,
  recordSystemEvent,
  setThreadPhase,
} from '@/server/agent-runtime/repo'
import { clearSectionConversation } from '@/server/agent-runtime/checkpoint'
import { findSection, designOf, listSections } from '../repo'
import { boundUnitIdsOf } from '../brief'
import { MAX_SECTION_ATTEMPTS } from '../limits'
import { assertCourseProductionIdle } from '../service'
import {
  computeAppendImpact,
  type ImpactSection,
  type ImpactTerm,
  type ImpactUnit,
} from '../append-impact'
import { recoverAfterDraftFailure } from './recovery'
import * as repo from './repo'

/**
 * 追加素材三选一（arch/05 §10，教师端需求 T9）：影响面只读预览 + 决策执行。
 * A 只补这节 / B 重做课程骨架 / C 只入库暂不生产；决策入库、重复触发不重复重置。
 */

function unitRowToImpact(row: SourceUnitRow): ImpactUnit {
  const facts = unitFactsOf(row.extra)
  return {
    id: row.id,
    teachingPoints: facts.teachingPoints ?? [],
    text: row.text ?? '',
    visualDesc: row.visual_desc ?? null,
    conceptRefs: row.concept_refs ?? [],
  }
}

/** 影响面：新素材单元 vs 每节作用域（标题 + 教学设计 + 绑定单元 + 正文），零 LLM。 */
async function impactFor(courseId: string, units: ImpactUnit[]) {
  const [approved, sections, bodies, unitRows, concepts] = await Promise.all([
    findApprovedPlan(courseId),
    listSections(courseId),
    repo.listSectionBodies(courseId),
    listSourceUnitsByCourse(courseId),
    listConceptRows(courseId),
  ])
  const bodyBySection = new Map(bodies.map((row) => [row.section_id, row.body]))
  const sk = planSkeletonView.safeParse(approved?.skeleton)
  const sp = planSectionPlanView.safeParse(approved?.section_plan)
  const gl = planGlossaryView.safeParse(approved?.glossary)
  const nodes = sk.success ? sk.data.nodes : []
  const lessons = sp.success ? sp.data.lessons : []
  const unitById = new Map(unitRows.map((row) => [row.id, row]))
  const impactSections: ImpactSection[] = sections.map((row) => {
    const boundIds = boundUnitIdsOf({ nodes }, lessons, row.section_id)
    const boundUnitTexts = boundIds.flatMap((id) => {
      const unit = unitById.get(id)
      if (!unit) return []
      const facts = unitFactsOf(unit.extra)
      const text = [...(facts.teachingPoints ?? []), unit.text, unit.visual_desc ?? '']
        .filter((part) => typeof part === 'string' && part.length > 0)
        .join('\n')
      return [text]
    })
    return {
      sectionId: row.section_id,
      title: row.title,
      order: row.sort_order,
      status: row.status,
      runStatus: row.run_status,
      bodyStatus: row.body_status,
      design: designOf(row),
      boundUnitTexts,
      body: bodyBySection.get(row.section_id) ?? null,
    }
  })
  const conceptTerms: ImpactTerm[] = concepts.map((row) => ({
    name: row.name,
    aliases: Array.isArray(row.aliases) ? row.aliases : [],
  }))
  const glossaryTerms: ImpactTerm[] = gl.success
    ? gl.data.items.map((item) => ({ name: item.term, aliases: item.aliases }))
    : []
  return computeAppendImpact({
    units,
    concepts: conceptTerms,
    glossary: glossaryTerms,
    sections: impactSections,
  })
}

// ---------------------------------------------------------------- 预览（只读）

export async function getMaterialAppendPreview(
  actor: SessionUser,
  courseId: string,
  assetId: string,
): Promise<MaterialAppendPreviewResponse> {
  const course = await getCourseForUser(actor, courseId)
  if (actor.role === 'producer' && course.ownerId !== actor.id) {
    throw forbidden('只有课程所属教师可以查看追加素材影响面')
  }
  const asset = await findAssetById(assetId)
  if (!asset) throw badRequest('素材不存在或不属于你', { path: 'assetId', message: '请重新选择素材' })
  if (actor.role === 'producer') {
    const owned = await listOwnedAssetIds(actor.id, [assetId])
    if (owned.length === 0) {
      throw badRequest('素材不存在或不属于你', { path: 'assetId', message: '请重新选择素材' })
    }
  }
  const units = (await listSourceUnitsByAsset(assetId)).map(unitRowToImpact)
  const [impact, planInput, idleJob, draftJob, decisions] = await Promise.all([
    impactFor(courseId, units),
    findCoursePlanInput(courseId),
    findActiveJobByCourse({ courseId, kind: JOB_KIND.productionRun }),
    findActiveJobByCourse({ courseId, kind: JOB_KIND.curriculumDraft }),
    repo.listDecisions(courseId),
  ])
  const selected = planInput?.plan_asset_ids ?? null
  const alreadyInCourse =
    asset.course_id === courseId || (selected !== null && selected.includes(assetId))
  return materialAppendPreviewResponse.parse({
    courseId,
    asset: {
      id: asset.id,
      fileName: asset.original_name ?? '素材',
      durationS: asset.duration_s === null ? null : Number(asset.duration_s),
      alreadyInCourse,
    },
    unitCount: impact.unitCount,
    pointCount: impact.pointCount,
    sections: impact.sections,
    affectedCount: impact.affectedCount,
    productionIdle: !idleJob,
    drafting: Boolean(draftJob),
    decisions: decisions.map(repo.decisionViewOf),
  })
}

// ---------------------------------------------------------------- 执行（三选一）

function isAssetReady(asset: MediaAssetRow, units: SourceUnitRow[]): boolean {
  return asset.status === 'ready' && units.length > 0
}

function materialNotReady(): HttpError {
  return new HttpError(
    409,
    'material_not_ready',
    '素材尚未加工完成或没有理解要点，只能选择「只入库暂不生产」',
  )
}

function isDedupeConflict(err: unknown): boolean {
  const e = err as { code?: string; constraint?: string } | null
  return e?.code === '23505' && e?.constraint === 'material_appends_dedupe_idx'
}

export async function applyMaterialAppend(
  actor: SessionUser,
  courseId: string,
  input: unknown,
): Promise<ApplyMaterialAppendResponse> {
  const body = parseInput(applyMaterialAppendRequest, input)
  if (body.disposition === 'patch_section' && !body.sectionId) {
    throw badRequest('请指定要补的节', { path: 'sectionId', message: '选择目标节' })
  }
  await requireOwnedCourse(actor, courseId)
  const asset = await findAssetById(body.assetId)
  if (!asset) throw badRequest('素材不存在或不属于你', { path: 'assetId', message: '请重新选择素材' })
  if (actor.role === 'producer') {
    const owned = await listOwnedAssetIds(actor.id, [body.assetId])
    if (owned.length === 0) {
      throw badRequest('素材不存在或不属于你', { path: 'assetId', message: '请重新选择素材' })
    }
  }
  const assetName = asset.original_name ?? '素材'
  const sectionId = body.disposition === 'patch_section' ? body.sectionId! : null
  // 重复触发同一追加决策（同素材同处置同目标节）→ 回显既有决策，不重复重置。
  const existing = await repo.findExistingDecision({
    courseId,
    assetId: body.assetId,
    disposition: body.disposition,
    sectionId,
  })
  if (existing) {
    return {
      decision: repo.decisionViewOf(existing),
      duplicate: true,
      productionQueued: false,
      redrafting: false,
    }
  }
  try {
    if (body.disposition === 'patch_section') {
      return await applyPatchSection(actor.id, courseId, asset, assetName, sectionId!)
    }
    if (body.disposition === 'rebuild_skeleton') {
      return await applyRebuildSkeleton(actor.id, courseId, asset, assetName)
    }
    return await applyStoreOnly(actor.id, courseId, asset, assetName)
  } catch (err) {
    if (isDedupeConflict(err)) {
      const raced = await repo.findExistingDecision({
        courseId,
        assetId: body.assetId,
        disposition: body.disposition,
        sectionId,
      })
      if (raced) {
        return {
          decision: repo.decisionViewOf(raced),
          duplicate: true,
          productionQueued: false,
          redrafting: false,
        }
      }
    }
    throw err
  }
}

async function applyPatchSection(
  actorId: string,
  courseId: string,
  asset: MediaAssetRow,
  assetName: string,
  sectionId: string,
): Promise<ApplyMaterialAppendResponse> {
  const section = await findSection(courseId, sectionId)
  if (!section) throw notFound('节不存在')
  const units = await listSourceUnitsByAsset(asset.id)
  if (!isAssetReady(asset, units)) throw materialNotReady()
  await assertCourseProductionIdle(courseId)

  const unitIds = units.map((unit) => unit.id)
  const result = await withTransaction(async (tx) => {
    const decision = await repo.insertDecisionTx(tx, {
      courseId,
      assetId: asset.id,
      assetName,
      disposition: 'patch_section',
      sectionId,
      affectedSectionIds: [sectionId],
      state: 'applied',
      createdBy: actorId,
    })
    await repo.appendAssetToPlanSelectionTx(tx, courseId, asset.id)
    // 已批准方案绑定前插新素材单元（新单元优先，进简报不被截断挤掉）。
    const approvedId = await repo.findApprovedPlanIdTx(tx, courseId)
    if (approvedId) await repo.prependAssetUnitsToSectionTx(tx, approvedId, sectionId, unitIds)
    const reset = await repo.resetSectionForRerunTx(tx, courseId, sectionId)
    if (!reset) throw notFound('节不存在')
    return { decision, reset }
  })

  await clearSectionConversation(
    courseId,
    sectionId,
    result.reset.attempts + MAX_SECTION_ATTEMPTS + 2,
  ).catch(() => undefined)
  await enqueueJob({ courseId, kind: JOB_KIND.productionRun, origin: 'agent' })
  await recordSystemEvent(
    courseId,
    'production',
    AGENT_NOTE_KIND.materialAppended,
    `已把素材「${assetName}」补进「${result.reset.title}」：本节将重新制作，已落库产物会被覆盖更新。`,
    'info',
    { sectionId, sectionTitle: result.reset.title },
  )
  return {
    decision: repo.decisionViewOf(result.decision),
    duplicate: false,
    productionQueued: true,
    redrafting: false,
  }
}

async function applyRebuildSkeleton(
  actorId: string,
  courseId: string,
  asset: MediaAssetRow,
  assetName: string,
): Promise<ApplyMaterialAppendResponse> {
  const units = await listSourceUnitsByAsset(asset.id)
  if (!isAssetReady(asset, units)) throw materialNotReady()
  await assertCourseProductionIdle(courseId)
  const activeDraftJob = await findActiveJobByCourse({ courseId, kind: JOB_KIND.curriculumDraft })
  if (activeDraftJob) {
    throw new HttpError(409, 'plan_not_draftable', '起草任务已在进行中，完成后会自动呈现')
  }
  const draft = await findDraftPlan(courseId)
  if (draft) {
    throw new HttpError(409, 'plan_not_draftable', '当前有未处理的方案草案，请先批准或打回后再重做骨架')
  }
  const approved = await findApprovedPlan(courseId)
  if (!approved) {
    throw new HttpError(409, 'plan_not_draftable', '还没有已批准的方案，无法重做课程骨架')
  }
  const inputRow = await findCoursePlanInput(courseId)
  const planMode =
    inputRow?.plan_mode ??
    (resolveCourseOutline(inputRow ?? { outline_text: null, outline: null }) ? 'follow_manual' : 'smart')
  // 决策先记预测受影响节；批准对账时按实际重置集合回写。
  const impact = await impactFor(courseId, units.map(unitRowToImpact))
  const predicted = impact.sections.filter((row) => row.affected).map((row) => row.sectionId)
  const thread = await ensureOpenThread(actorId, courseId, 'plan')

  const decision = await withTransaction(async (tx) => {
    const inserted = await repo.insertDecisionTx(tx, {
      courseId,
      assetId: asset.id,
      assetName,
      disposition: 'rebuild_skeleton',
      sectionId: null,
      affectedSectionIds: predicted,
      state: 'pending',
      createdBy: actorId,
    })
    const version = await repo.nextPlanVersionTx(tx, courseId)
    await insertPlan(
      {
        id: newId('plan'),
        courseId,
        version,
        status: 'draft',
        origin: 'initial',
        parentPlanId: approved.id,
        triggerNote: JSON.stringify({ materialAppend: inserted.id }),
        createdBy: actorId,
        ...repo.placeholderContentOf(approved),
      },
      tx,
    )
    const ids = await repo.appendAssetToPlanSelectionTx(tx, courseId, asset.id)
    await repo.setPlanSelectionTx(tx, courseId, { planMode, planAssetIds: ids })
    await setThreadPhase(thread.id, 'plan', tx)
    return inserted
  })

  try {
    await enqueueJob({ courseId, kind: JOB_KIND.curriculumDraft, origin: 'agent' })
  } catch (err) {
    await recoverAfterDraftFailure(courseId, '起草任务入队失败，请稍后重试').catch(() => undefined)
    throw err
  }
  await recordSystemEvent(
    courseId,
    'plan',
    AGENT_NOTE_KIND.materialAppended,
    `已发起重做课程骨架：新素材「${assetName}」纳入课程规划素材，起草完成后请重新批准方案。`,
    'info',
  )
  return {
    decision: repo.decisionViewOf(decision),
    duplicate: false,
    productionQueued: false,
    redrafting: true,
  }
}

async function applyStoreOnly(
  actorId: string,
  courseId: string,
  asset: MediaAssetRow,
  assetName: string,
): Promise<ApplyMaterialAppendResponse> {
  const decision = await withTransaction(async (tx) => {
    const inserted = await repo.insertDecisionTx(tx, {
      courseId,
      assetId: asset.id,
      assetName,
      disposition: 'store_only',
      sectionId: null,
      affectedSectionIds: [],
      state: 'applied',
      createdBy: actorId,
    })
    await repo.appendAssetToPlanSelectionTx(tx, courseId, asset.id)
    return inserted
  })
  await recordSystemEvent(
    courseId,
    'production',
    AGENT_NOTE_KIND.materialAppended,
    `素材「${assetName}」已入库并纳入本课可选素材，暂不生产。`,
    'info',
  )
  return {
    decision: repo.decisionViewOf(decision),
    duplicate: false,
    productionQueued: false,
    redrafting: false,
  }
}
