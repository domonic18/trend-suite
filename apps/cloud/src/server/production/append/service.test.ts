import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import type { SessionUser, SectionDesign } from '@trend-suite/contracts'
import { resetTestDatabase, testDatabaseUrl } from '@/server/lib/test-db'
import { createAccount } from '@/server/accounts/service'
import { query, queryOne } from '@/server/lib/db'
import { newId } from '@/server/lib/ids'
import { HttpError } from '@/server/lib/http'
import { insertAsset } from '@/server/pipeline/repo'
import { enqueueJob, findActiveJobByCourse } from '@/server/pipeline/jobs/repo'
import { JOB_KIND } from '@/server/pipeline/jobs/kinds'
import { findOpenThread } from '@/server/agent-runtime/repo'
import { createCourse } from '@/server/content/service'
import { buildSkeleton, parseOutline } from '@/server/content/plans/outline'
import { glossaryOf, validateConceptMap } from '@/server/content/plans/concepts'
import { approvePlan } from '@/server/content/plans/service'
import * as plansRepo from '@/server/content/plans/repo'
import { findSection, listSections } from '../repo'
import { applyMaterialAppend, getMaterialAppendPreview } from './service'
import { recoverAfterDraftFailure } from './recovery'
import * as appendRepo from './repo'

/**
 * 追加素材三选一（教师端需求 T9 / arch/05 §10）：
 * 预览只读 + 影响面；A 只补这节 / B 重做课程骨架 / C 只入库暂不生产；
 * 决策入库、重复触发不重复重置；重做骨架失败可恢复、批准后对账节与产物。
 */

const url = testDatabaseUrl()
if (url) process.env.DATABASE_URL = url
const skip = url ? false : '未配置 TEST_DATABASE_URL'

const OUTLINE_TEXT = [
  '第一章 什么是趋势',
  '1. 趋势的定义',
  '2. 级别的概念',
  '3. 高低点判断',
].join('\n')
const S1 = 'n2'
const S2 = 'n3'
const S3 = 'n4'

/** 中性教学设计：不含新素材的关键词，避免把 s2/s3 卷进影响面。 */
const DESIGN: SectionDesign = {
  objectives: ['说清本节的核心概念', '会做基础判断'],
  takeaways: ['先看大周期再看小周期'],
  flow: ['引入', '要点', '实例'],
  figures: [],
  interactives: [],
}

let seq = 0

function uname(tag: string): string {
  seq += 1
  return `laoshi-append-${tag}-${seq}`
}

async function makeTeacher(tag: string): Promise<SessionUser> {
  const account = await createAccount({
    username: uname(tag),
    password: 'correct-horse',
    role: 'producer',
  })
  return account as SessionUser
}

async function rejectsWith(
  promise: Promise<unknown>,
  status: number,
  code?: string,
): Promise<void> {
  await assert.rejects(promise, (err: unknown) => {
    if (!(err instanceof HttpError)) return false
    if (err.status !== status) return false
    return code === undefined ? true : err.code === code
  })
}

async function scalar(sql: string, params: unknown[]): Promise<number> {
  const rows = await query<{ count: string }>(sql, params)
  return Number(rows[0]?.count ?? 0)
}

async function clearActiveJobs(courseId: string): Promise<void> {
  await query(
    `UPDATE pipeline_jobs SET status = 'succeeded'
      WHERE course_id = $1 AND status IN ('queued', 'running')`,
    [courseId],
  )
}

async function latestNote(
  courseId: string,
): Promise<{ noteKind?: string; text?: string; sectionId?: string | null; sectionTitle?: string | null } | null> {
  const row = await queryOne<{ payload: Record<string, unknown> }>(
    `SELECT e.payload FROM agent_events e
       JOIN agent_threads t ON t.id = e.thread_id
      WHERE t.course_id = $1 AND e.kind = 'note'
      ORDER BY e.seq DESC LIMIT 1`,
    [courseId],
  )
  return (row?.payload as never) ?? null
}

async function noteCount(courseId: string): Promise<number> {
  return scalar(
    `SELECT count(*)::text AS count FROM agent_events e
       JOIN agent_threads t ON t.id = e.thread_id
      WHERE t.course_id = $1 AND e.kind = 'note'`,
    [courseId],
  )
}

type Seeded = {
  courseId: string
  approvedPlanId: string
  oldAssetId: string
  oldUnitId: string
}

/** 建课 → 原素材与旧单元 → 目标/目录 → 批准方案（播种 3 节）→ 清掉批准入队的任务（空闲）。 */
async function seedApprovedCourse(teacher: SessionUser, name: string): Promise<Seeded> {
  const course = await createCourse(teacher.id, name)
  const outline = parseOutline(OUTLINE_TEXT)
  const oldAssetId = newId('mediaAsset')
  await insertAsset({
    id: oldAssetId,
    courseId: course.id,
    createdBy: teacher.id,
    fileName: '总论.mp4',
    expectedByteSize: 10,
  })
  await query(
    `UPDATE media_assets SET status = 'ready', source_path = '/tmp/a.mp4', duration_s = 600 WHERE id = $1`,
    [oldAssetId],
  )
  const oldUnitId = newId('sourceUnit')
  await query(
    `INSERT INTO source_units (id, course_id, asset_id, start_ms, end_ms, text, extra)
     VALUES ($1, $2, $3, 0, 5000, '旧素材讲级别与高低点', '{"teachingPoints":["级别与高低点"]}'::jsonb)`,
    [oldUnitId, course.id, oldAssetId],
  )
  await plansRepo.updateCoursePlanInput(course.id, {
    goal: '学会判断趋势',
    outlineText: OUTLINE_TEXT,
    outline,
  })
  const { skeleton } = buildSkeleton(
    outline,
    outline.nodes.map((node) => ({ nodeId: node.id, matchScore: 0.9 })),
    new Map([[S1, [oldUnitId]]]),
  )
  const normalized = validateConceptMap({
    concepts: [
      { name: '趋势', aliases: ['方向'], definition: '价格运行方向' },
      { name: '级别', aliases: [], definition: '时间尺度' },
      { name: '高低点', aliases: [], definition: '转折位置' },
    ],
    edges: [{ from: '级别', to: '趋势', kind: 'prerequisite' }],
  })
  assert.equal(normalized.violations.length, 0)
  const glossary = {
    items: [
      ...glossaryOf(normalized.conceptMap).items,
      { term: '多头排列', aliases: ['多头'], note: '均线形态' },
    ],
  }
  const sectionPlan = {
    lessons: [
      {
        id: 'l1',
        sectionId: S1,
        title: '趋势的定义',
        subLessonCount: 3,
        estimatedMinutes: 18,
        parallelSlot: 1,
        sourceUnitIds: [oldUnitId],
      },
      {
        id: 'l2',
        sectionId: S2,
        title: '级别的概念',
        subLessonCount: 2,
        estimatedMinutes: 12,
        parallelSlot: 1,
        sourceUnitIds: [],
      },
      {
        id: 'l3',
        sectionId: S3,
        title: '高低点判断',
        subLessonCount: 2,
        estimatedMinutes: 12,
        parallelSlot: 1,
        sourceUnitIds: [],
      },
    ],
  }
  const planId = newId('plan')
  await plansRepo.insertPlan({
    id: planId,
    courseId: course.id,
    version: await plansRepo.nextPlanVersion(course.id),
    status: 'draft',
    origin: 'initial',
    createdBy: teacher.id,
    skeleton,
    conceptMap: normalized.conceptMap,
    glossary,
    sectionPlan,
    violations: [],
  })
  await approvePlan(teacher, course.id)
  await clearActiveJobs(course.id)
  return { courseId: course.id, approvedPlanId: planId, oldAssetId, oldUnitId }
}

async function seedAppendAsset(
  ownerId: string,
  input: {
    fileName?: string
    status?: string
    units?: { text: string; teachingPoints: string[] }[]
  } = {},
): Promise<{ assetId: string; unitIds: string[] }> {
  const assetId = newId('mediaAsset')
  await insertAsset({
    id: assetId,
    createdBy: ownerId,
    fileName: input.fileName ?? '趋势补充.mp4',
    expectedByteSize: 10,
  })
  await query(
    `UPDATE media_assets SET status = $2, source_path = '/tmp/b.mp4', duration_s = 300 WHERE id = $1`,
    [assetId, input.status ?? 'ready'],
  )
  const units = input.units ?? [
    { text: '讲解趋势方向与判断依据', teachingPoints: ['趋势由抬升序列刻画', '方向由抬升确认'] },
  ]
  const unitIds: string[] = []
  for (const [index, unit] of units.entries()) {
    const id = newId('sourceUnit')
    unitIds.push(id)
    await query(
      `INSERT INTO source_units (id, course_id, asset_id, start_ms, end_ms, text, extra)
       VALUES ($1, NULL, $2, $3, $4, $5, $6::jsonb)`,
      [
        id,
        assetId,
        index * 10000,
        index * 10000 + 8000,
        unit.text,
        JSON.stringify({ teachingPoints: unit.teachingPoints }),
      ],
    )
  }
  return { assetId, unitIds }
}

async function markSectionProduced(
  courseId: string,
  sectionId: string,
  input: { attempts: number; body: string },
): Promise<void> {
  await query(
    `UPDATE sections
        SET status = 'complete', run_status = 'complete', run_attempts = $3, body = $4,
            body_status = 'draft', dsl_version = 1, design = $5::jsonb, quality = $6::jsonb,
            placeholder = '{"stage":"done"}'::jsonb, run_last_error = '旧错误',
            run_heartbeat_at = now(), updated_at = now()
      WHERE course_id = $1 AND section_id = $2`,
    [
      courseId,
      sectionId,
      input.attempts,
      input.body,
      JSON.stringify(DESIGN),
      JSON.stringify({ result: null, error: null }),
    ],
  )
}

async function sectionBody(courseId: string, sectionId: string): Promise<string | null> {
  const row = await queryOne<{ body: string | null }>(
    `SELECT body FROM sections WHERE course_id = $1 AND section_id = $2`,
    [courseId, sectionId],
  )
  return row?.body ?? null
}

before(async () => {
  if (url) await resetTestDatabase()
})

test('预览只读：给出影响面（s1 命中概念与术语、s2/s3 不受影响）且不改任何库内状态', { skip }, async () => {
  const teacher = await makeTeacher('preview')
  const seeded = await seedApprovedCourse(teacher, '追加素材-预览课')
  await markSectionProduced(seeded.courseId, S1, { attempts: 2, body: '旧正文' })
  await markSectionProduced(seeded.courseId, S2, { attempts: 1, body: '二阶正文' })
  await markSectionProduced(seeded.courseId, S3, { attempts: 1, body: '三阶正文' })
  const asset = await seedAppendAsset(teacher.id)

  const preview = await getMaterialAppendPreview(teacher, seeded.courseId, asset.assetId)
  assert.equal(preview.courseId, seeded.courseId)
  assert.deepEqual(preview.asset, {
    id: asset.assetId,
    fileName: '趋势补充.mp4',
    durationS: 300,
    alreadyInCourse: false,
  })
  assert.equal(preview.unitCount, 1)
  assert.equal(preview.pointCount, 2)
  assert.equal(preview.affectedCount, 1)
  assert.equal(preview.productionIdle, true)
  assert.equal(preview.drafting, false)
  assert.deepEqual(preview.decisions, [])

  const byId = new Map(preview.sections.map((row) => [row.sectionId, row]))
  assert.deepEqual(byId.get(S1)?.reasons, ['命中概念「趋势」', '命中术语「趋势」'])
  assert.equal(byId.get(S1)?.affected, true)
  assert.equal(byId.get(S1)?.status, 'complete')
  assert.equal(byId.get(S1)?.bodyStatus, 'draft')
  assert.equal(byId.get(S2)?.affected, false)
  assert.deepEqual(byId.get(S2)?.reasons, [])
  assert.equal(byId.get(S3)?.affected, false)
  assert.deepEqual(byId.get(S3)?.reasons, [])

  // 只读：决策表、素材选择、节状态、任务队列全部未动。
  assert.equal(
    await scalar(`SELECT count(*)::text AS count FROM material_appends WHERE course_id = $1`, [seeded.courseId]),
    0,
  )
  const courseRow = await queryOne<{ plan_asset_ids: string[] | null }>(
    `SELECT plan_asset_ids FROM courses WHERE id = $1`,
    [seeded.courseId],
  )
  assert.equal(courseRow?.plan_asset_ids, null)
  const s1 = await findSection(seeded.courseId, S1)
  assert.equal(s1?.status, 'complete')
  assert.equal(s1?.run_attempts, 2)
  assert.equal(await sectionBody(seeded.courseId, S1), '旧正文')
  assert.equal(
    await scalar(
      `SELECT count(*)::text AS count FROM pipeline_jobs WHERE course_id = $1 AND status IN ('queued','running')`,
      [seeded.courseId],
    ),
    0,
  )
})

test('A 只补这节：决策 applied、方案节点前插新单元、目标节重置且保留尝试数；重复触发不重复重置', { skip }, async () => {
  const teacher = await makeTeacher('patch')
  const seeded = await seedApprovedCourse(teacher, '追加素材-A课')
  await markSectionProduced(seeded.courseId, S1, { attempts: 2, body: '旧正文' })
  await markSectionProduced(seeded.courseId, S2, { attempts: 1, body: '二阶正文' })
  const asset = await seedAppendAsset(teacher.id)
  const newUnitId = asset.unitIds[0]!

  const result = await applyMaterialAppend(teacher, seeded.courseId, {
    assetId: asset.assetId,
    disposition: 'patch_section',
    sectionId: S1,
  })
  assert.equal(result.duplicate, false)
  assert.equal(result.productionQueued, true)
  assert.equal(result.redrafting, false)
  assert.equal(result.decision.disposition, 'patch_section')
  assert.equal(result.decision.sectionId, S1)
  assert.equal(result.decision.state, 'applied')
  assert.deepEqual(result.decision.affectedSectionIds, [S1])
  assert.equal(result.decision.assetName, '趋势补充.mp4')
  assert.ok(result.decision.appliedAt)

  // 本课可选素材：NULL 物化为本课自有素材后再追加。
  const selection = await queryOne<{ plan_asset_ids: string[] }>(
    `SELECT plan_asset_ids FROM courses WHERE id = $1`,
    [seeded.courseId],
  )
  assert.deepEqual(selection?.plan_asset_ids, [seeded.oldAssetId, asset.assetId])

  // 已批准方案：目标节点与挂靠课时都前插新单元（新单元优先），其他节点不动。
  const approved = await plansRepo.findApprovedPlan(seeded.courseId)
  const nodes = (approved!.skeleton as { nodes: { id: string; sourceUnitIds: string[] }[] }).nodes
  assert.deepEqual(nodes.find((node) => node.id === S1)?.sourceUnitIds, [newUnitId, seeded.oldUnitId])
  assert.deepEqual(nodes.find((node) => node.id === S2)?.sourceUnitIds, [])
  const lessons = (approved!.section_plan as { lessons: { id: string; sourceUnitIds: string[] }[] }).lessons
  assert.deepEqual(lessons.find((lesson) => lesson.id === 'l1')?.sourceUnitIds, [newUnitId, seeded.oldUnitId])

  // 目标节重置：产物字段清零、尝试数保留；其他节不动。
  const s1 = await findSection(seeded.courseId, S1)
  assert.equal(s1?.title, '1. 趋势的定义')
  assert.equal(s1?.status, 'pending')
  assert.equal(s1?.run_status, 'pending')
  assert.equal(s1?.run_last_error, null)
  assert.equal(await sectionBody(seeded.courseId, S1), null)
  assert.equal(s1?.body_status, 'none')
  assert.equal(s1?.design, null)
  assert.equal(s1?.quality, null)
  assert.deepEqual(s1?.placeholder, {})
  assert.equal(s1?.run_attempts, 2)
  const s2 = await findSection(seeded.courseId, S2)
  assert.equal(s2?.status, 'complete')
  assert.equal(s2?.run_attempts, 1)
  assert.equal(await sectionBody(seeded.courseId, S2), '二阶正文')

  // 入队制作 + 对话流留痕（线程 phase 为制作）。
  assert.ok(
    await findActiveJobByCourse({ courseId: seeded.courseId, kind: JOB_KIND.productionRun }),
  )
  const note = await latestNote(seeded.courseId)
  assert.equal(note?.noteKind, 'material_appended')
  assert.equal(
    note?.text,
    '已把素材「趋势补充.mp4」补进「1. 趋势的定义」：本节将重新制作，已落库产物会被覆盖更新。',
  )
  assert.equal(note?.sectionId, S1)
  assert.equal(note?.sectionTitle, '1. 趋势的定义')

  // 重复触发：节重新制作完后（attempts=5、新正文）再点一次 → 回显既有决策，不再重置 / 入队。
  await clearActiveJobs(seeded.courseId)
  await markSectionProduced(seeded.courseId, S1, { attempts: 5, body: '新正文' })
  const duplicate = await applyMaterialAppend(teacher, seeded.courseId, {
    assetId: asset.assetId,
    disposition: 'patch_section',
    sectionId: S1,
  })
  assert.equal(duplicate.duplicate, true)
  assert.equal(duplicate.productionQueued, false)
  assert.equal(duplicate.redrafting, false)
  assert.equal(duplicate.decision.id, result.decision.id)
  assert.equal(duplicate.decision.state, 'applied')
  assert.equal(
    await scalar(`SELECT count(*)::text AS count FROM material_appends WHERE course_id = $1`, [seeded.courseId]),
    1,
  )
  const s1AfterDup = await findSection(seeded.courseId, S1)
  assert.equal(s1AfterDup?.status, 'complete')
  assert.equal(s1AfterDup?.run_attempts, 5)
  assert.equal(await sectionBody(seeded.courseId, S1), '新正文')
  assert.equal(
    await findActiveJobByCourse({ courseId: seeded.courseId, kind: JOB_KIND.productionRun }),
    null,
  )
  const approvedAfterDup = await plansRepo.findApprovedPlan(seeded.courseId)
  const nodesAfterDup = (approvedAfterDup!.skeleton as { nodes: { id: string; sourceUnitIds: string[] }[] }).nodes
  assert.deepEqual(nodesAfterDup.find((node) => node.id === S1)?.sourceUnitIds, [newUnitId, seeded.oldUnitId])

  // 同一素材换一节补 = 另一条决策（不同目标节），只重置新目标节。
  const other = await applyMaterialAppend(teacher, seeded.courseId, {
    assetId: asset.assetId,
    disposition: 'patch_section',
    sectionId: S2,
  })
  assert.equal(other.duplicate, false)
  assert.notEqual(other.decision.id, result.decision.id)
  assert.deepEqual(other.decision.affectedSectionIds, [S2])
  assert.equal((await findSection(seeded.courseId, S1))?.status, 'complete')
  const s2Again = await findSection(seeded.courseId, S2)
  assert.equal(s2Again?.status, 'pending')
  assert.equal(s2Again?.run_attempts, 1)
})

test('门禁与权限：未就绪只能 C、制作在途只能 C、起草中/有草案/无批准方案不能 B、缺参数与越权拒绝', { skip }, async () => {
  const teacher = await makeTeacher('gate')
  const seeded = await seedApprovedCourse(teacher, '追加素材-门禁课')
  const ready = await seedAppendAsset(teacher.id)

  // 素材还没理解要点（ready 但 0 单元）→ 只能 C。
  const noUnits = await seedAppendAsset(teacher.id, { fileName: '没要点.mp4', units: [] })
  const previewEmpty = await getMaterialAppendPreview(teacher, seeded.courseId, noUnits.assetId)
  assert.equal(previewEmpty.unitCount, 0)
  assert.equal(previewEmpty.pointCount, 0)
  assert.equal(previewEmpty.affectedCount, 0)
  await rejectsWith(
    applyMaterialAppend(teacher, seeded.courseId, {
      assetId: noUnits.assetId,
      disposition: 'patch_section',
      sectionId: S1,
    }),
    409,
    'material_not_ready',
  )
  await rejectsWith(
    applyMaterialAppend(teacher, seeded.courseId, {
      assetId: noUnits.assetId,
      disposition: 'rebuild_skeleton',
    }),
    409,
    'material_not_ready',
  )
  const stored = await applyMaterialAppend(teacher, seeded.courseId, {
    assetId: noUnits.assetId,
    disposition: 'store_only',
  })
  assert.equal(stored.duplicate, false)
  assert.equal(stored.decision.state, 'applied')

  // 素材还在加工（非 ready）→ A 拒绝。
  const processing = await seedAppendAsset(teacher.id, { fileName: '加工中.mp4', status: 'processing' })
  await rejectsWith(
    applyMaterialAppend(teacher, seeded.courseId, {
      assetId: processing.assetId,
      disposition: 'patch_section',
      sectionId: S1,
    }),
    409,
    'material_not_ready',
  )

  // 制作在途 → 预览 productionIdle=false，A/B 拒绝，C 仍可。
  await enqueueJob({ courseId: seeded.courseId, kind: JOB_KIND.productionRun, origin: 'agent' })
  const busyPreview = await getMaterialAppendPreview(teacher, seeded.courseId, ready.assetId)
  assert.equal(busyPreview.productionIdle, false)
  await rejectsWith(
    applyMaterialAppend(teacher, seeded.courseId, {
      assetId: ready.assetId,
      disposition: 'patch_section',
      sectionId: S1,
    }),
    409,
    'production_not_idle',
  )
  await rejectsWith(
    applyMaterialAppend(teacher, seeded.courseId, {
      assetId: ready.assetId,
      disposition: 'rebuild_skeleton',
    }),
    409,
    'production_not_idle',
  )
  const storedBusy = await applyMaterialAppend(teacher, seeded.courseId, {
    assetId: ready.assetId,
    disposition: 'store_only',
  })
  assert.equal(storedBusy.duplicate, false)
  assert.equal(storedBusy.productionQueued, false)
  await clearActiveJobs(seeded.courseId)

  // 起草在进行中 → 预览 drafting=true，B 拒绝。
  await enqueueJob({ courseId: seeded.courseId, kind: JOB_KIND.curriculumDraft, origin: 'agent' })
  const draftingPreview = await getMaterialAppendPreview(teacher, seeded.courseId, ready.assetId)
  assert.equal(draftingPreview.drafting, true)
  assert.equal(draftingPreview.productionIdle, true)
  await rejectsWith(
    applyMaterialAppend(teacher, seeded.courseId, {
      assetId: ready.assetId,
      disposition: 'rebuild_skeleton',
    }),
    409,
    'plan_not_draftable',
  )
  await clearActiveJobs(seeded.courseId)

  // 已有未处理的草案 → B 拒绝。
  const approved = await plansRepo.findApprovedPlan(seeded.courseId)
  const existingDraftId = newId('plan')
  await plansRepo.insertPlan({
    id: existingDraftId,
    courseId: seeded.courseId,
    version: await plansRepo.nextPlanVersion(seeded.courseId),
    status: 'draft',
    origin: 'initial',
    createdBy: teacher.id,
    skeleton: approved!.skeleton,
    conceptMap: approved!.concept_map,
    glossary: approved!.glossary,
    sectionPlan: approved!.section_plan,
    violations: approved!.violations,
  })
  await rejectsWith(
    applyMaterialAppend(teacher, seeded.courseId, {
      assetId: ready.assetId,
      disposition: 'rebuild_skeleton',
    }),
    409,
    'plan_not_draftable',
  )
  await query(`DELETE FROM course_plans WHERE id = $1`, [existingDraftId])

  // 没有已批准方案 → B 拒绝。
  const bareCourse = await createCourse(teacher.id, '追加素材-未批准课')
  await rejectsWith(
    applyMaterialAppend(teacher, bareCourse.id, {
      assetId: ready.assetId,
      disposition: 'rebuild_skeleton',
    }),
    409,
    'plan_not_draftable',
  )

  // 参数与归属。
  await rejectsWith(
    applyMaterialAppend(teacher, seeded.courseId, {
      assetId: ready.assetId,
      disposition: 'patch_section',
    }),
    400,
  )
  await rejectsWith(
    applyMaterialAppend(teacher, seeded.courseId, {
      assetId: ready.assetId,
      disposition: 'patch_section',
      sectionId: 'n99',
    }),
    404,
  )
  const other = await makeTeacher('gate-other')
  await rejectsWith(
    applyMaterialAppend(other, seeded.courseId, {
      assetId: ready.assetId,
      disposition: 'store_only',
    }),
    403,
  )
  await rejectsWith(getMaterialAppendPreview(other, seeded.courseId, ready.assetId), 403)
  const othersAsset = await seedAppendAsset(other.id, { fileName: '别人的.mp4' })
  await rejectsWith(getMaterialAppendPreview(teacher, seeded.courseId, othersAsset.assetId), 400)
  await rejectsWith(
    applyMaterialAppend(teacher, seeded.courseId, {
      assetId: othersAsset.assetId,
      disposition: 'store_only',
    }),
    400,
  )
  const missingAsset = newId('mediaAsset')
  await rejectsWith(getMaterialAppendPreview(teacher, seeded.courseId, missingAsset), 400)
})

test('C 只入库暂不生产：决策 applied、可选素材纳入、节与任务不动；重复触发不重复留痕', { skip }, async () => {
  const teacher = await makeTeacher('store')
  const seeded = await seedApprovedCourse(teacher, '追加素材-C课')
  await markSectionProduced(seeded.courseId, S1, { attempts: 2, body: '旧正文' })
  const asset = await seedAppendAsset(teacher.id)

  const result = await applyMaterialAppend(teacher, seeded.courseId, {
    assetId: asset.assetId,
    disposition: 'store_only',
  })
  assert.equal(result.duplicate, false)
  assert.equal(result.productionQueued, false)
  assert.equal(result.redrafting, false)
  assert.equal(result.decision.disposition, 'store_only')
  assert.equal(result.decision.sectionId, null)
  assert.deepEqual(result.decision.affectedSectionIds, [])
  assert.equal(result.decision.state, 'applied')
  assert.ok(result.decision.appliedAt)

  const selection = await queryOne<{ plan_asset_ids: string[] }>(
    `SELECT plan_asset_ids FROM courses WHERE id = $1`,
    [seeded.courseId],
  )
  assert.deepEqual(selection?.plan_asset_ids, [seeded.oldAssetId, asset.assetId])

  const s1 = await findSection(seeded.courseId, S1)
  assert.equal(s1?.status, 'complete')
  assert.equal(s1?.run_attempts, 2)
  assert.equal(await sectionBody(seeded.courseId, S1), '旧正文')
  assert.equal(
    await scalar(
      `SELECT count(*)::text AS count FROM pipeline_jobs WHERE course_id = $1 AND status IN ('queued','running')`,
      [seeded.courseId],
    ),
    0,
  )
  assert.equal(
    await scalar(`SELECT count(*)::text AS count FROM course_plans WHERE course_id = $1`, [seeded.courseId]),
    1,
  )
  const note = await latestNote(seeded.courseId)
  assert.equal(note?.noteKind, 'material_appended')
  assert.equal(note?.text, '素材「趋势补充.mp4」已入库并纳入本课可选素材，暂不生产。')

  const preview = await getMaterialAppendPreview(teacher, seeded.courseId, asset.assetId)
  assert.equal(preview.asset.alreadyInCourse, true)
  assert.equal(preview.decisions.length, 1)
  assert.equal(preview.decisions[0]?.disposition, 'store_only')

  const notesBefore = await noteCount(seeded.courseId)
  const duplicate = await applyMaterialAppend(teacher, seeded.courseId, {
    assetId: asset.assetId,
    disposition: 'store_only',
  })
  assert.equal(duplicate.duplicate, true)
  assert.equal(duplicate.productionQueued, false)
  assert.equal(duplicate.redrafting, false)
  assert.equal(duplicate.decision.id, result.decision.id)
  assert.equal(
    await scalar(`SELECT count(*)::text AS count FROM material_appends WHERE course_id = $1`, [seeded.courseId]),
    1,
  )
  assert.equal(await noteCount(seeded.courseId), notesBefore)
})

test('B 重做课程骨架：占位草案 + 挂起决策 + 线程回方案期；重复不重复起草；起草失败可恢复重试', { skip }, async () => {
  const teacher = await makeTeacher('rebuild')
  const seeded = await seedApprovedCourse(teacher, '追加素材-B课')
  await markSectionProduced(seeded.courseId, S1, { attempts: 2, body: '旧正文' })
  const asset = await seedAppendAsset(teacher.id)
  const approvedBefore = await plansRepo.findApprovedPlan(seeded.courseId)

  const result = await applyMaterialAppend(teacher, seeded.courseId, {
    assetId: asset.assetId,
    disposition: 'rebuild_skeleton',
  })
  assert.equal(result.duplicate, false)
  assert.equal(result.productionQueued, false)
  assert.equal(result.redrafting, true)
  assert.equal(result.decision.disposition, 'rebuild_skeleton')
  assert.equal(result.decision.sectionId, null)
  assert.deepEqual(result.decision.affectedSectionIds, [S1])
  assert.equal(result.decision.state, 'pending')
  assert.equal(result.decision.appliedAt, null)

  const draft = await plansRepo.findDraftPlan(seeded.courseId)
  assert.ok(draft)
  assert.notEqual(draft.id, seeded.approvedPlanId)
  assert.equal(draft.version, 2)
  assert.equal(draft.status, 'draft')
  assert.equal(draft.origin, 'initial')
  assert.equal(draft.parent_plan_id, seeded.approvedPlanId)
  assert.equal(draft.trigger_note, JSON.stringify({ materialAppend: result.decision.id }))
  assert.equal(draft.created_by, teacher.id)
  assert.deepEqual(draft.skeleton, approvedBefore!.skeleton)
  assert.deepEqual(draft.concept_map, approvedBefore!.concept_map)
  assert.deepEqual(draft.glossary, approvedBefore!.glossary)
  assert.deepEqual(draft.section_plan, approvedBefore!.section_plan)
  assert.equal((await plansRepo.findPlanById(seeded.approvedPlanId))?.status, 'approved')

  const inputRow = await plansRepo.findCoursePlanInput(seeded.courseId)
  assert.deepEqual(inputRow?.plan_asset_ids, [seeded.oldAssetId, asset.assetId])
  assert.equal(inputRow?.plan_mode, 'smart')
  assert.equal((await findOpenThread(seeded.courseId))?.phase, 'plan')
  assert.ok(
    await findActiveJobByCourse({ courseId: seeded.courseId, kind: JOB_KIND.curriculumDraft }),
  )
  const note = await latestNote(seeded.courseId)
  assert.equal(note?.noteKind, 'material_appended')
  assert.equal(
    note?.text,
    '已发起重做课程骨架：新素材「趋势补充.mp4」纳入课程规划素材，起草完成后请重新批准方案。',
  )

  // 起草中重复点 B：回显既有决策，不再造第二条草案 / 决策 / 任务。
  const notesBefore = await noteCount(seeded.courseId)
  const duplicate = await applyMaterialAppend(teacher, seeded.courseId, {
    assetId: asset.assetId,
    disposition: 'rebuild_skeleton',
  })
  assert.equal(duplicate.duplicate, true)
  assert.equal(duplicate.redrafting, false)
  assert.equal(duplicate.decision.id, result.decision.id)
  assert.equal(
    await scalar(
      `SELECT count(*)::text AS count FROM material_appends WHERE course_id = $1 AND disposition = 'rebuild_skeleton'`,
      [seeded.courseId],
    ),
    1,
  )
  assert.equal(
    await scalar(`SELECT count(*)::text AS count FROM course_plans WHERE course_id = $1 AND status = 'draft'`, [
      seeded.courseId,
    ]),
    1,
  )
  assert.equal(
    await scalar(
      `SELECT count(*)::text AS count FROM pipeline_jobs WHERE course_id = $1 AND kind = 'curriculum_draft' AND status IN ('queued','running')`,
      [seeded.courseId],
    ),
    1,
  )
  assert.equal(await noteCount(seeded.courseId), notesBefore)

  // 起草终态失败：决策标 failed（可重试）、占位草案删除、线程翻回制作期。
  assert.equal(await recoverAfterDraftFailure(seeded.courseId, '起草失败：Agent 超时'), true)
  const failed = await appendRepo.findDecisionById(result.decision.id)
  assert.equal(failed?.state, 'failed')
  assert.equal(failed?.note, '起草失败：Agent 超时')
  assert.ok(failed?.failed_at)
  assert.equal(failed?.applied_at, null)
  assert.equal(await plansRepo.findDraftPlan(seeded.courseId), null)
  assert.equal(
    await scalar(`SELECT count(*)::text AS count FROM course_plans WHERE course_id = $1`, [seeded.courseId]),
    1,
  )
  assert.equal((await findOpenThread(seeded.courseId))?.phase, 'production')
  assert.equal(await recoverAfterDraftFailure(seeded.courseId, '重复收尾'), false)

  // 失败后重试：旧失败记录留着，新决策与新草案照常落地。
  await clearActiveJobs(seeded.courseId)
  const retry = await applyMaterialAppend(teacher, seeded.courseId, {
    assetId: asset.assetId,
    disposition: 'rebuild_skeleton',
  })
  assert.equal(retry.duplicate, false)
  assert.equal(retry.redrafting, true)
  assert.notEqual(retry.decision.id, result.decision.id)
  assert.equal(retry.decision.state, 'pending')
  assert.equal(
    await scalar(`SELECT count(*)::text AS count FROM material_appends WHERE course_id = $1`, [seeded.courseId]),
    2,
  )
  const redraft = await plansRepo.findDraftPlan(seeded.courseId)
  assert.equal(redraft?.trigger_note, JSON.stringify({ materialAppend: retry.decision.id }))
  assert.equal(redraft?.version, 2)
  assert.equal((await findOpenThread(seeded.courseId))?.phase, 'plan')
  assert.ok(
    await findActiveJobByCourse({ courseId: seeded.courseId, kind: JOB_KIND.curriculumDraft }),
  )
})

test('B 批准对账：新叶子补种、绑定/标题变化与受影响节重置保留尝试数、移除节连产物删除、决策回写实际集合', { skip }, async () => {
  const teacher = await makeTeacher('approve')
  const seeded = await seedApprovedCourse(teacher, '追加素材-对账课')
  await markSectionProduced(seeded.courseId, S1, { attempts: 3, body: '第一节旧正文' })
  await markSectionProduced(seeded.courseId, S2, { attempts: 2, body: '第二节旧正文' })
  await markSectionProduced(seeded.courseId, S3, { attempts: 4, body: '第三节旧正文' })
  const asset = await seedAppendAsset(teacher.id)
  const newUnitId = asset.unitIds[0]!

  // 产物行：s1 一张图（应保留），s3 图/课件/案例股/修订（随节删除）。
  await query(
    `INSERT INTO figures (id, course_id, section_id, kind, caption) VALUES ($1, $2, $3, 'diagram', '第一节的图')`,
    [newId('figure'), seeded.courseId, S1],
  )
  await query(
    `INSERT INTO figures (id, course_id, section_id, kind, caption) VALUES ($1, $2, $3, 'diagram', '旧图')`,
    [newId('figure'), seeded.courseId, S3],
  )
  await query(
    `INSERT INTO widget_specs (id, course_id, section_id, type, spec) VALUES ($1, $2, $3, 'mcq-quiz', '{}'::jsonb)`,
    [newId('widget'), seeded.courseId, S3],
  )
  await query(
    `INSERT INTO section_case_stocks (id, course_id, section_id, code, name, exchange, period, window_start, window_end)
     VALUES ($1, $2, $3, '600000', '浦发银行', 'SH', '1d', '2024-01-01', '2024-02-01')`,
    [newId('caseStock'), seeded.courseId, S3],
  )
  await query(
    `INSERT INTO section_edit_revisions (id, course_id, section_id, kind, actor_name) VALUES ($1, $2, $3, 'body', '教师')`,
    [newId('revision'), seeded.courseId, S3],
  )

  const applied = await applyMaterialAppend(teacher, seeded.courseId, {
    assetId: asset.assetId,
    disposition: 'rebuild_skeleton',
  })
  assert.equal(applied.redrafting, true)
  const draft = await plansRepo.findDraftPlan(seeded.courseId)
  assert.ok(draft)

  // 模拟起草完成：骨架重排（s2 绑定变化、s3 移除、新增 n5），概念库整体换新。
  const newConcept = validateConceptMap({
    concepts: [{ name: '新概念', aliases: [], definition: '新定义' }],
    edges: [],
  })
  await plansRepo.updatePlanContent(draft.id, {
    skeleton: {
      nodes: [
        { id: 'n1', title: '第一章 什么是趋势', level: 1, parentId: null, matchScore: 0.9, matchStatus: 'ok', sourceUnitIds: [] },
        { id: S1, title: '1. 趋势的定义', level: 2, parentId: 'n1', matchScore: 0.9, matchStatus: 'ok', sourceUnitIds: [seeded.oldUnitId] },
        { id: S2, title: '2. 级别的概念', level: 2, parentId: 'n1', matchScore: 0.9, matchStatus: 'ok', sourceUnitIds: [newUnitId] },
        { id: 'n5', title: '3. 量价关系', level: 2, parentId: 'n1', matchScore: 0.9, matchStatus: 'ok', sourceUnitIds: [newUnitId] },
      ],
    },
    conceptMap: newConcept.conceptMap,
    glossary: glossaryOf(newConcept.conceptMap),
    sectionPlan: {
      lessons: [
        { id: 'l1', sectionId: S1, title: '趋势的定义', subLessonCount: 2, estimatedMinutes: 15, parallelSlot: 1, sourceUnitIds: [seeded.oldUnitId] },
        { id: 'l2', sectionId: S2, title: '级别的概念', subLessonCount: 2, estimatedMinutes: 12, parallelSlot: 1, sourceUnitIds: [newUnitId] },
        { id: 'l4', sectionId: 'n5', title: '量价关系', subLessonCount: 2, estimatedMinutes: 12, parallelSlot: 1, sourceUnitIds: [newUnitId] },
      ],
    },
    violations: [],
    aiRunId: null,
  })
  await clearActiveJobs(seeded.courseId)
  await approvePlan(teacher, seeded.courseId)

  // 方案版本：新草案批准、旧批准版入历史。
  const approved = await plansRepo.findApprovedPlan(seeded.courseId)
  assert.equal(approved?.id, draft.id)
  assert.equal(approved?.version, 2)
  assert.equal((await plansRepo.findPlanById(seeded.approvedPlanId))?.status, 'superseded')

  // 决策回写实际重置集合（s1 受影响清单 + s2 绑定变化；n5 是新节不算重置）。
  const decision = await appendRepo.findDecisionById(applied.decision.id)
  assert.equal(decision?.state, 'applied')
  assert.deepEqual(decision?.affected_section_ids, [S1, S2])
  assert.ok(decision?.applied_at)

  // 概念库整体替换。
  const concepts = await plansRepo.listConceptRows(seeded.courseId)
  assert.deepEqual(concepts.map((row) => row.name), ['新概念'])
  assert.deepEqual(await plansRepo.listConceptEdgeRows(seeded.courseId), [])

  // 节对账：s1/s2 重置保留尝试数，n5 补种，s3 连同产物删除。
  const sections = await listSections(seeded.courseId)
  assert.deepEqual(sections.map((row) => row.section_id), [S1, S2, 'n5'])
  const s1 = sections.find((row) => row.section_id === S1)
  assert.equal(s1?.title, '1. 趋势的定义')
  assert.equal(s1?.sort_order, 0)
  assert.equal(s1?.status, 'pending')
  assert.equal(s1?.run_status, 'pending')
  assert.equal(s1?.run_attempts, 3)
  assert.equal(await sectionBody(seeded.courseId, S1), null)
  assert.equal(s1?.body_status, 'none')
  assert.equal(s1?.design, null)
  assert.equal(s1?.quality, null)
  assert.equal(s1?.run_last_error, null)
  const s2 = sections.find((row) => row.section_id === S2)
  assert.equal(s2?.title, '2. 级别的概念')
  assert.equal(s2?.sort_order, 1)
  assert.equal(s2?.status, 'pending')
  assert.equal(s2?.run_attempts, 2)
  assert.equal(await sectionBody(seeded.courseId, S2), null)
  const n5 = sections.find((row) => row.section_id === 'n5')
  assert.equal(n5?.title, '3. 量价关系')
  assert.equal(n5?.sort_order, 2)
  assert.equal(n5?.status, 'pending')
  assert.equal(n5?.run_status, 'pending')
  assert.equal(n5?.run_attempts, 0)
  assert.equal(n5?.body_status, 'none')

  assert.equal(
    await scalar(`SELECT count(*)::text AS count FROM figures WHERE course_id = $1 AND section_id = $2`, [
      seeded.courseId,
      S1,
    ]),
    1,
  )
  assert.equal(
    await scalar(`SELECT count(*)::text AS count FROM figures WHERE course_id = $1 AND section_id = $2`, [
      seeded.courseId,
      S3,
    ]),
    0,
  )
  assert.equal(
    await scalar(`SELECT count(*)::text AS count FROM widget_specs WHERE course_id = $1 AND section_id = $2`, [
      seeded.courseId,
      S3,
    ]),
    0,
  )
  assert.equal(
    await scalar(`SELECT count(*)::text AS count FROM section_case_stocks WHERE course_id = $1 AND section_id = $2`, [
      seeded.courseId,
      S3,
    ]),
    0,
  )
  assert.equal(
    await scalar(
      `SELECT count(*)::text AS count FROM section_edit_revisions WHERE course_id = $1 AND section_id = $2`,
      [seeded.courseId, S3],
    ),
    0,
  )

  // 线程翻回制作期、制作任务入队、对话流留痕。
  assert.equal((await findOpenThread(seeded.courseId))?.phase, 'production')
  assert.ok(
    await findActiveJobByCourse({ courseId: seeded.courseId, kind: JOB_KIND.productionRun }),
  )
  const note = await latestNote(seeded.courseId)
  assert.equal(note?.noteKind, 'material_appended')
  assert.equal(
    note?.text,
    '方案新版本已批准：追加素材「趋势补充.mp4」的重做骨架完成，2 节将重新制作。',
  )
})
