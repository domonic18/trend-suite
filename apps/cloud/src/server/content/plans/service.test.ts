import { before, test } from 'node:test'
import assert from 'node:assert/strict'
import { resetTestDatabase, testDatabaseUrl } from '@/server/lib/test-db'
import { createAccount } from '@/server/accounts/service'
import { query, withTransaction } from '@/server/lib/db'
import { newId } from '@/server/lib/ids'
import { HttpError } from '@/server/lib/http'
import { insertAsset } from '@/server/pipeline/repo'
import { ensureOpenThread } from '@/server/agent-runtime/repo'
import { createCourse } from '../service'
import { buildSkeleton, parseOutline } from './outline'
import { glossaryOf, validateConceptMap } from './concepts'
import * as repo from './repo'
import { approvePlan, getPlanFor, listConceptsFor, rejectPlanInternal, savePlanInputInternal, tweakPlan } from './service'

/**
 * 方案状态机用例（对齐迭代 3 验收清单）：
 * 提交→起草占位、批准锁定、拒绝留痕、微调同步、目录外剔除、重名拒绝、未就绪拦截、权限。
 */

const url = testDatabaseUrl()
if (url) process.env.DATABASE_URL = url
const skip = url ? false : '未配置 TEST_DATABASE_URL'

const OUTLINE_TEXT = ['第一章 什么是趋势', '1. 趋势的定义'].join('\n')

before(async () => {
  if (url) await resetTestDatabase()
})

async function seedReadyAsset(courseId: string, createdBy: string): Promise<string> {
  const assetId = newId('mediaAsset')
  await insertAsset({ id: assetId, courseId, createdBy, fileName: 'lecture.mp4', expectedByteSize: 1024 })
  await query(
    `UPDATE media_assets SET status = 'ready', source_path = '/tmp/x.mp4', duration_s = 600 WHERE id = $1`,
    [assetId],
  )
  await query(
    `INSERT INTO transcript_segments (id, asset_id, seq, start_ms, end_ms, text, partial)
     VALUES ($1, $2, 0, 0, 5000, '趋势是价格运行的方向', false)`,
    [newId('transcriptSegment'), assetId],
  )
  return assetId
}

type DraftContent = {
  skeleton: unknown
  conceptMap: unknown
  glossary: unknown
  sectionPlan: unknown
  violations: unknown
}

/** 造一份「无未决项」的草案内容：骨架全 ok、两个概念、无拒绝记录。 */
function draftContent(): DraftContent {
  const outline = parseOutline(OUTLINE_TEXT)
  const { skeleton } = buildSkeleton(
    outline,
    outline.nodes.map((node) => ({ nodeId: node.id, matchScore: 0.9 })),
  )
  const normalized = validateConceptMap({
    concepts: [
      { name: '趋势', aliases: [], definition: '价格运行方向' },
      { name: '级别', aliases: [], definition: '时间尺度' },
    ],
    edges: [{ from: '级别', to: '趋势', kind: 'prerequisite' }],
  })
  return {
    skeleton,
    conceptMap: normalized.conceptMap,
    glossary: glossaryOf(normalized.conceptMap),
    sectionPlan: {
      lessons: [
        {
          id: 'l1',
          sectionId: outline.nodes[1]!.id,
          title: '趋势的定义',
          subLessonCount: 3,
          estimatedMinutes: 18,
          parallelSlot: 1,
        },
      ],
    },
    violations: [],
  }
}

async function insertDraft(courseId: string, ownerId: string): Promise<string> {
  const id = newId('plan')
  await repo.insertPlan({
    id,
    courseId,
    version: await repo.nextPlanVersion(courseId),
    status: 'draft',
    origin: 'initial',
    createdBy: ownerId,
    ...draftContent(),
  })
  return id
}

test('提交目标与目录：素材未就绪不可起草，就绪后入队并落目标', { skip }, async () => {
  const teacher = await createAccount({
    username: 'laoshi-plan-1',
    password: 'correct-horse',
    role: 'producer',
  })
  const course = await createCourse(teacher.id, '方案课一')

  // 没有素材 → 不可起草
  await assert.rejects(
    () => savePlanInputInternal(course.id, teacher.id, { goal: '学会看盘', outlineText: OUTLINE_TEXT, allowPartial: false, mode: 'follow_manual' }),
    (err: unknown) => err instanceof HttpError && err.status === 409,
  )

  // 素材未就绪 → 仍不可起草
  const assetId = newId('mediaAsset')
  await insertAsset({ id: assetId, courseId: course.id, createdBy: teacher.id, fileName: 'a.mp4', expectedByteSize: 10 })
  await assert.rejects(
    () => savePlanInputInternal(course.id, teacher.id, { goal: '学会看盘', outlineText: OUTLINE_TEXT, allowPartial: false, mode: 'follow_manual' }),
    (err: unknown) =>
      err instanceof HttpError && err.status === 409 && err.code === 'plan_not_draftable',
  )

  await seedReadyAsset(course.id, teacher.id)
  await query(`UPDATE media_assets SET status = 'ready' WHERE course_id = $1`, [course.id])
  const job = await savePlanInputInternal(course.id, teacher.id, { goal: '学会看盘', outlineText: OUTLINE_TEXT, allowPartial: false, mode: 'follow_manual' })
  assert.equal(job.status, 'queued')
  assert.equal(job.courseId, course.id)

  const input = await repo.findCoursePlanInput(course.id)
  assert.equal(input?.goal, '学会看盘')
  assert.equal(input?.outline_text, OUTLINE_TEXT)
  assert.ok(input?.outline)
})

test('目录留空也接受：目标照常回填，目录待 Agent 代拟', { skip }, async () => {
  const teacher = await createAccount({
    username: 'laoshi-plan-empty-outline',
    password: 'correct-horse',
    role: 'producer',
  })
  const course = await createCourse(teacher.id, '方案课-空目录')
  await seedReadyAsset(course.id, teacher.id)

  const job = await savePlanInputInternal(course.id, teacher.id, {
    goal: '学会看盘',
    outlineText: '',
    allowPartial: false,
    mode: 'follow_manual',
  })
  assert.equal(job.status, 'queued')

  const stored = await repo.findCoursePlanInput(course.id)
  assert.equal(stored?.goal, '学会看盘')
  assert.equal(stored?.outline_text, '')
  assert.equal(stored?.outline, null)

  // 目标必须回填（起草失败时教师不该丢目标），目录此时为空
  const view = await getPlanFor(teacher, course.id)
  assert.equal(view.input?.goal, '学会看盘')
  assert.equal(view.input?.outlineText, '')
})

test('Agent 起草时不带模式与素材：沿用课程已存的选择，不降级也不清空', { skip }, async () => {
  const teacher = await createAccount({
    username: 'laoshi-plan-agent-fallback',
    password: 'correct-horse',
    role: 'producer',
  })
  // 建课不带素材 → 课程默认「智能重新规划目录」；方案期手工把一份素材勾进本课。
  const course = await createCourse(teacher.id, '方案课-agent回落')
  const assetId = await seedReadyAsset(course.id, teacher.id)
  await query(`UPDATE courses SET plan_asset_ids = ARRAY[$1] WHERE id = $2`, [assetId, course.id])

  const stored = await repo.findCoursePlanInput(course.id)
  assert.equal(stored?.plan_mode, 'smart')
  assert.deepEqual(stored?.plan_asset_ids, [assetId])

  // Agent 调 draft_plan 只带目标与目录（模型没收集到模式/素材）→ 不能把智能规划
  // 降级成沿用骨架，也不能把教师勾选的素材清空。
  await savePlanInputInternal(course.id, teacher.id, {
    goal: '学会看盘',
    outlineText: OUTLINE_TEXT,
    allowPartial: false,
  })
  const after = await repo.findCoursePlanInput(course.id)
  assert.equal(after?.plan_mode, 'smart')
  assert.deepEqual(after?.plan_asset_ids, [assetId])
})

test('方案期挑素材越权：别人的素材选不进自己的课（400）', { skip }, async () => {
  const teacher = await createAccount({
    username: 'laoshi-plan-asset-owner',
    password: 'correct-horse',
    role: 'producer',
  })
  const stranger = await createAccount({
    username: 'laoshi-plan-asset-stranger',
    password: 'correct-horse',
    role: 'producer',
  })
  const course = await createCourse(teacher.id, '方案课-越权素材')

  // 素材挂在别人的名下（别人的课 + 别人上传）：课程属主与上传者都不匹配。
  const strangerCourse = await createCourse(stranger.id, '别人的方案课')
  const strangerAssetId = newId('mediaAsset')
  await insertAsset({
    id: strangerAssetId,
    courseId: strangerCourse.id,
    createdBy: stranger.id,
    fileName: '别人的素材.mp4',
    expectedByteSize: 10,
  })

  await assert.rejects(
    () =>
      savePlanInputInternal(course.id, teacher.id, {
        goal: '学会看盘',
        outlineText: OUTLINE_TEXT,
        allowPartial: false,
        assetIds: [strangerAssetId],
      }),
    (err: unknown) => err instanceof HttpError && err.status === 400 && err.message.includes('不属于你'),
  )
})

test('方案视图不带视频片段记录：骨架与课时都不下发出处明细', { skip }, async () => {
  const teacher = await createAccount({
    username: 'laoshi-plan-no-evidence',
    password: 'correct-horse',
    role: 'producer',
  })
  const course = await createCourse(teacher.id, '方案课-无出处明细')
  await insertDraft(course.id, teacher.id)

  const view = await getPlanFor(teacher, course.id)
  const plan = view.plan
  assert.ok(plan)
  // 大纲不铺视频片段记录（素材名 + 时间码 + 要点）：视图里没有 evidence 字段。
  assert.ok(plan.skeleton.nodes.every((node) => !('evidence' in node)))
  assert.ok(plan.sectionPlan.lessons.every((lesson) => !('evidence' in lesson)))
  // 匹配度与覆盖率仍在（出处仍作服务端依据，只是不进目录视图）。
  assert.ok(plan.skeleton.nodes.every((node) => node.matchScore !== undefined))
})

test('批准：锁定基准版并把概念落库；无草案再批 400', { skip }, async () => {
  const teacher = await createAccount({
    username: 'laoshi-plan-2',
    password: 'correct-horse',
    role: 'producer',
  })
  const course = await createCourse(teacher.id, '方案课二')
  await insertDraft(course.id, teacher.id)

  const approved = await approvePlan(teacher, course.id)
  assert.equal(approved.status, 'approved')
  assert.equal(approved.version, 1)

  const concepts = await listConceptsFor(teacher, course.id)
  assert.equal(concepts.items.length, 2)
  assert.equal(concepts.edges.length, 1)

  // 幂等：没有草案可批
  await assert.rejects(
    () => approvePlan(teacher, course.id),
    (err: unknown) => err instanceof HttpError && err.status === 400,
  )
})

test('批准：证据不足的分节与拒绝记录都要挡住（服务端门禁）', { skip }, async () => {
  const teacher = await createAccount({
    username: 'laoshi-plan-3',
    password: 'correct-horse',
    role: 'producer',
  })
  const course = await createCourse(teacher.id, '方案课三')
  const outline = parseOutline(OUTLINE_TEXT)
  const { skeleton } = buildSkeleton(outline, [{ nodeId: outline.nodes[0]!.id, matchScore: 0.2 }])
  const content = draftContent()
  await repo.insertPlan({
    id: newId('plan'),
    courseId: course.id,
    version: 1,
    status: 'draft',
    origin: 'initial',
    createdBy: teacher.id,
    ...content,
    skeleton,
  })

  await assert.rejects(
    () => approvePlan(teacher, course.id),
    (err: unknown) =>
      err instanceof HttpError && err.status === 409 && err.code === 'plan_unresolved',
  )
})

test('打回：旧草案转 rejected，新草案版本 +1 并带上教师意见', { skip }, async () => {
  const teacher = await createAccount({
    username: 'laoshi-plan-4',
    password: 'correct-horse',
    role: 'producer',
  })
  const course = await createCourse(teacher.id, '方案课四')
  const draftId = await insertDraft(course.id, teacher.id)

  const before = await query<{ count: string }>('SELECT COUNT(*)::text AS count FROM ai_runs')
  const next = await rejectPlanInternal(course.id, '第 1 章太粗，拆细一点', teacher.id)
  assert.equal(next.version, 2)
  assert.equal(next.status, 'draft')
  assert.equal(next.origin, 'revision')

  const old = await repo.findPlanById(draftId)
  assert.equal(old?.status, 'rejected')

  const after = await query<{ count: string }>('SELECT COUNT(*)::text AS count FROM ai_runs')
  // 打回不重跑素材理解：不新增模型调用台账
  assert.equal(after[0]?.count, before[0]?.count)
})

test('微调：右栏直连也要在对话流里留痕（plan_tweaked 事件）', { skip }, async () => {
  const teacher = await createAccount({
    username: 'laoshi-plan-tweak-trace',
    password: 'correct-horse',
    role: 'producer',
  })
  const course = await createCourse(teacher.id, '方案课留痕')
  await seedReadyAsset(course.id, teacher.id)
  await savePlanInputInternal(course.id, teacher.id, { goal: '学会看盘', outlineText: OUTLINE_TEXT, allowPartial: false, mode: 'follow_manual' })
  await insertDraft(course.id, teacher.id)

  // 教师先跟 Agent 说过话（方案期线程存在），再在右栏改目录。
  const thread = await ensureOpenThread(teacher.id, course.id, 'plan')

  const tweaked = await tweakPlan(teacher, course.id, {
    op: 'set_granularity',
    lessonId: 'l1',
    subLessonCount: 5,
  })
  assert.equal(tweaked.version, 2)

  // 留痕是硬要求：改了什么、当前版本，都要在对话流里查得到。
  const rows = await query<{ noteKind: string; text: string }>(
    `SELECT payload->>'noteKind' AS "noteKind", payload->>'text' AS text
       FROM agent_events WHERE thread_id = $1 AND kind = 'note' ORDER BY seq ASC`,
    [thread.id],
  )
  const tweakedEvents = rows.filter((row) => row.noteKind === 'plan_tweaked')
  assert.equal(tweakedEvents.length, 1, '右栏微调要留一条 plan_tweaked 事件')
  assert.ok(tweakedEvents[0]!.text.includes('子节'), tweakedEvents[0]!.text)
  assert.ok(tweakedEvents[0]!.text.includes('v2'), tweakedEvents[0]!.text)
})

test('微调：只有目录原文（目录树还没落库）也能微调——起草与微调看同一棵目录', { skip }, async () => {
  const teacher = await createAccount({
    username: 'laoshi-plan-tweak-textonly',
    password: 'correct-horse',
    role: 'producer',
  })
  const course = await createCourse(teacher.id, '方案课只原文')
  await seedReadyAsset(course.id, teacher.id)
  await savePlanInputInternal(course.id, teacher.id, {
    goal: '学会看盘',
    outlineText: OUTLINE_TEXT,
    allowPartial: false,
    mode: 'follow_manual',
  })
  await insertDraft(course.id, teacher.id)
  // 目录树没落库、只有教师原文：起草侧照样认这份原文（文本优先、jsonb 兜底）。
  // 微调侧若只认 jsonb 就会误报「课程目录缺失」——两份真相，必须同口径。
  await query(`UPDATE courses SET outline = NULL WHERE id = $1`, [course.id])

  const tweaked = await tweakPlan(teacher, course.id, {
    op: 'set_granularity',
    lessonId: 'l1',
    subLessonCount: 5,
  })
  assert.equal(tweaked.version, 2)
  assert.equal(tweaked.sectionPlan.lessons[0]?.subLessonCount, 5)
})

test('微调：结构化即时生效，版本 +1 且不调模型', { skip }, async () => {
  const teacher = await createAccount({
    username: 'laoshi-plan-5',
    password: 'correct-horse',
    role: 'producer',
  })
  const course = await createCourse(teacher.id, '方案课五')
  await seedReadyAsset(course.id, teacher.id)
  // 目录来自教师提交的目标与目录（微调要同步目录树）
  await savePlanInputInternal(course.id, teacher.id, { goal: '学会看盘', outlineText: OUTLINE_TEXT, allowPartial: false, mode: 'follow_manual' })
  await insertDraft(course.id, teacher.id)

  const before = await query<{ count: string }>('SELECT COUNT(*)::text AS count FROM ai_runs')
  const tweaked = await tweakPlan(teacher, course.id, {
    op: 'set_granularity',
    lessonId: 'l1',
    subLessonCount: 5,
  })
  assert.equal(tweaked.version, 2)
  assert.equal(tweaked.origin, 'tweak')
  assert.equal(tweaked.sectionPlan.lessons[0]?.subLessonCount, 5)

  const after = await query<{ count: string }>('SELECT COUNT(*)::text AS count FROM ai_runs')
  assert.equal(after[0]?.count, before[0]?.count)

  // 别名撞名 → 409
  await assert.rejects(
    () =>
      tweakPlan(teacher, course.id, {
        op: 'add_alias',
        conceptId: tweaked.conceptMap.concepts[0]!.id,
        alias: '级别',
      }),
    (err: unknown) => err instanceof HttpError && err.status === 409,
  )
})

const MOVE_OUTLINE_TEXT = [
  '第一章 甲',
  '1. 甲一',
  '2. 甲二',
  '第二章 乙',
  '1. 乙一',
].join('\n')

test('微调：移动章节换父节点，目录树与骨架同步落库', { skip }, async () => {
  const teacher = await createAccount({
    username: 'laoshi-plan-move',
    password: 'correct-horse',
    role: 'producer',
  })
  const course = await createCourse(teacher.id, '方案课移动')
  await seedReadyAsset(course.id, teacher.id)
  await savePlanInputInternal(course.id, teacher.id, {
    goal: '学会看盘',
    outlineText: MOVE_OUTLINE_TEXT,
    allowPartial: false,
    mode: 'follow_manual',
  })
  // 草案骨架要与提交的目录同源（节点 id 一致），移动才挂得上
  const moveOutline = parseOutline(MOVE_OUTLINE_TEXT)
  const moveSkeleton = buildSkeleton(
    moveOutline,
    moveOutline.nodes.map((node) => ({ nodeId: node.id, matchScore: 0.9 })),
  )
  await repo.insertPlan({
    id: newId('plan'),
    courseId: course.id,
    version: await repo.nextPlanVersion(course.id),
    status: 'draft',
    origin: 'initial',
    createdBy: teacher.id,
    skeleton: moveSkeleton.skeleton,
    conceptMap: { concepts: [], edges: [] },
    glossary: { items: [] },
    sectionPlan: { lessons: [] },
    violations: [],
  })

  const nodes = moveOutline.nodes
  const chapterB = nodes[3]!
  const lessonA2 = nodes[2]!
  const tweaked = await tweakPlan(teacher, course.id, {
    op: 'move_node',
    nodeId: lessonA2.id,
    newParentId: chapterB.id,
    position: 0,
  })
  const skeleton = tweaked.skeleton as { nodes: { id: string; parentId: string | null }[] }
  const moved = skeleton.nodes.find((node) => node.id === lessonA2.id)
  assert.equal(moved?.parentId, chapterB.id)

  // 目录树同步落库
  const stored = await query<{ outline: { nodes: { id: string; parentId: string | null }[] } }>(
    'SELECT outline FROM courses WHERE id = $1',
    [course.id],
  )
  const tree = stored[0]?.outline
  assert.equal(tree?.nodes.find((node) => node.id === lessonA2.id)?.parentId, chapterB.id)
})

test('自检结论：getPlanFor 带回最近一次自检结果，没有则为空', { skip }, async () => {
  const teacher = await createAccount({
    username: 'laoshi-plan-review',
    password: 'correct-horse',
    role: 'producer',
  })
  const course = await createCourse(teacher.id, '方案课自检')
  await seedReadyAsset(course.id, teacher.id)
  await savePlanInputInternal(course.id, teacher.id, {
    goal: '学会看盘',
    outlineText: OUTLINE_TEXT,
    allowPartial: false,
    mode: 'follow_manual',
  })
  await insertDraft(course.id, teacher.id)

  const before = await getPlanFor(teacher, course.id)
  assert.equal(before?.review, null)

  await repo.insertReview({
    courseId: course.id,
    planId: null,
    status: 'manual',
    attempts: 3,
    issues: [{ code: 'lesson_without_source', subject: '趋势的定义', message: '课时没有出处' }],
  })
  const after = await getPlanFor(teacher, course.id)
  assert.equal(after?.review?.status, 'manual')
  assert.equal(after?.review?.attempts, 3)
  assert.equal(after?.review?.issues.length, 1)
})

test('概念落库：同课程重名由数据库唯一约束兜底', { skip }, async () => {
  const teacher = await createAccount({
    username: 'laoshi-plan-6',
    password: 'correct-horse',
    role: 'producer',
  })
  const course = await createCourse(teacher.id, '方案课六')
  const row = (id: string) => ({
    id,
    courseId: course.id,
    name: '趋势',
    aliases: [] as string[],
    definition: null,
  })

  await assert.rejects(
    () =>
      withTransaction(async (tx) => {
        await repo.insertConcepts([row(newId('concept'))], tx)
        await repo.insertConcepts([row(newId('concept'))], tx)
      }),
    (err: unknown) => (err as { code?: string }).code === '23505',
  )
})

test('权限：非课程所属教师不能写，运营只读', { skip }, async () => {
  const teacher = await createAccount({
    username: 'laoshi-plan-7',
    password: 'correct-horse',
    role: 'producer',
  })
  const other = await createAccount({
    username: 'laoshi-plan-7b',
    password: 'correct-horse',
    role: 'producer',
  })
  const ops = await createAccount({
    username: 'yunying-plan-7',
    password: 'correct-horse',
    role: 'operator',
  })
  const course = await createCourse(teacher.id, '方案课七')
  await insertDraft(course.id, teacher.id)

  await assert.rejects(
    () => tweakPlan(other, course.id, { op: 'set_granularity', lessonId: 'l1', subLessonCount: 3 }),
    (err: unknown) => err instanceof HttpError && err.status === 403,
  )
  await assert.rejects(
    () => approvePlan(other, course.id),
    (err: unknown) => err instanceof HttpError && err.status === 403,
  )
  await assert.rejects(
    () => approvePlan(ops, course.id),
    (err: unknown) => err instanceof HttpError && err.status === 403,
  )
  // 运营只读：看得到方案
  const view = await getPlanFor(ops, course.id)
  assert.ok(view.plan)
})

test('权限：admin 兼具 producer 权限，可提交与批准他人课程方案', { skip }, async () => {
  const teacher = await createAccount({
    username: 'laoshi-plan-8',
    password: 'correct-horse',
    role: 'producer',
  })
  const admin = await createAccount({
    username: 'guanliyuan-plan-8',
    password: 'correct-horse',
    role: 'admin',
  })
  const course = await createCourse(teacher.id, '方案课八')
  await seedReadyAsset(course.id, teacher.id)

  // admin 非归属人，但兼具 producer 权限：提交与批准都放行
  const job = await savePlanInputInternal(course.id, admin.id, {
    goal: '学会看盘',
    outlineText: OUTLINE_TEXT,
    allowPartial: false,
    mode: 'follow_manual',
  })
  assert.equal(job.status, 'queued')

  await insertDraft(course.id, teacher.id)
  const approved = await approvePlan(admin, course.id)
  assert.equal(approved.status, 'approved')
})

test('存量三级课兼容：读视图幂等归一两级、连续两次微调保留节点 id 且不漂移、sections 挂靠有效', { skip }, async () => {
  const teacher = await createAccount({
    username: 'laoshi-plan-legacy-3level',
    password: 'correct-horse',
    role: 'producer',
  })
  const course = await createCourse(teacher.id, '存量三级课')
  const legacyText = ['第一篇 总论', '第一章 什么是趋势', '1. 趋势的定义', '2. 级别的概念'].join('\n')
  const legacyOutline = {
    nodes: [
      { id: 'n1', title: '第一篇 总论', level: 1, parentId: null },
      { id: 'n2', title: '第一章 什么是趋势', level: 2, parentId: 'n1' },
      { id: 'n3', title: '1. 趋势的定义', level: 3, parentId: 'n2' },
      { id: 'n4', title: '2. 级别的概念', level: 3, parentId: 'n2' },
    ],
  }
  const legacySkeleton = {
    nodes: legacyOutline.nodes.map((node) => ({
      ...node,
      matchScore: 0.9,
      matchStatus: 'ok',
      sourceUnitIds: [],
    })),
  }
  await query(
    `UPDATE courses SET goal = '学会看盘', outline_text = $2, outline = $3::jsonb WHERE id = $1`,
    [course.id, legacyText, JSON.stringify(legacyOutline)],
  )
  await repo.insertPlan({
    id: newId('plan'),
    courseId: course.id,
    version: 1,
    status: 'draft',
    origin: 'initial',
    createdBy: teacher.id,
    skeleton: legacySkeleton,
    conceptMap: { concepts: [], edges: [] },
    glossary: { items: [] },
    sectionPlan: {
      lessons: [
        {
          id: 'l1',
          sectionId: 'n3',
          title: '趋势的定义',
          subLessonCount: 2,
          estimatedMinutes: 10,
          parallelSlot: 1,
          sourceUnitIds: [],
        },
        {
          id: 'l2',
          sectionId: 'n4',
          title: '级别的概念',
          subLessonCount: 2,
          estimatedMinutes: 10,
          parallelSlot: 1,
          sourceUnitIds: [],
        },
      ],
    },
    violations: [],
  })
  // 模拟存量已落库的 sections 行：外键式 section_id 挂在原三级节点 n3 上
  await query(
    `INSERT INTO sections (id, course_id, section_id, title, status)
     VALUES ($1, $2, 'n3', '1. 趋势的定义', 'complete')`,
    [newId('section'), course.id],
  )

  // 1) 读视图不 500：自动归一为两级，且保留 n2/n3/n4 原 id
  const initial = await getPlanFor(teacher, course.id)
  assert.ok(initial.plan)
  assert.deepEqual(
    initial.plan.skeleton.nodes.map((node) => ({ id: node.id, level: node.level, parentId: node.parentId })),
    [
      { id: 'n2', level: 1, parentId: null },
      { id: 'n3', level: 2, parentId: 'n2' },
      { id: 'n4', level: 2, parentId: 'n2' },
    ],
  )

  // 2) 连续两次微调：节点 id 保持 n2/n3/n4 不漂移成 n1/n2/n3
  const first = await tweakPlan(teacher, course.id, {
    op: 'rename_chapter',
    nodeId: 'n3',
    title: '1. 趋势的新定义',
  })
  assert.equal(first.version, 2)
  assert.deepEqual(first.skeleton.nodes.map((node) => node.id), ['n2', 'n3', 'n4'])
  assert.equal(first.sectionPlan.lessons[0]?.sectionId, 'n3')
  assert.equal(first.sectionPlan.lessons[0]?.title, '1. 趋势的新定义')

  const second = await tweakPlan(teacher, course.id, {
    op: 'rename_chapter',
    nodeId: 'n4',
    title: '2. 级别的新概念',
  })
  assert.equal(second.version, 3)
  assert.deepEqual(second.skeleton.nodes.map((node) => node.id), ['n2', 'n3', 'n4'])

  // 存量旧文本不被误回写成会重新解析出 n1.. 的文本，courses.outline 保留原 id
  const stored = await query<{ outline: { nodes: { id: string }[] }; outline_text: string }>(
    `SELECT outline, outline_text FROM courses WHERE id = $1`,
    [course.id],
  )
  assert.deepEqual(stored[0]?.outline.nodes.map((node) => node.id), ['n2', 'n3', 'n4'])
  assert.equal(stored[0]?.outline_text, legacyText)

  // sections.section_id 仍然命中目录节点
  const [sec] = await query<{ section_id: string }>(`SELECT section_id FROM sections WHERE course_id = $1`, [
    course.id,
  ])
  assert.ok(stored[0]?.outline.nodes.some((node) => node.id === sec?.section_id))
})

test('存量三级课兼容：原样回传旧 outline_text 重新生成不误报 400，新粘贴含篇文本仍报 400', { skip }, async () => {
  const teacher = await createAccount({
    username: 'laoshi-plan-legacy-redraft',
    password: 'correct-horse',
    role: 'producer',
  })
  const course = await createCourse(teacher.id, '存量重生成课')
  await seedReadyAsset(course.id, teacher.id)
  const legacyText = ['第一篇 总论', '第一章 什么是趋势', '1. 趋势的定义'].join('\n')
  const legacyOutline = {
    nodes: [
      { id: 'n1', title: '第一篇 总论', level: 1, parentId: null },
      { id: 'n2', title: '第一章 什么是趋势', level: 2, parentId: 'n1' },
      { id: 'n3', title: '1. 趋势的定义', level: 3, parentId: 'n2' },
    ],
  }
  await query(
    `UPDATE courses SET goal = '学会看盘', outline_text = $2, outline = $3::jsonb WHERE id = $1`,
    [course.id, legacyText, JSON.stringify(legacyOutline)],
  )

  // 原样回传已存三级原文 → 沿用已存树归一后起草，不误报 400
  const job = await savePlanInputInternal(course.id, teacher.id, {
    goal: '学会看盘',
    outlineText: legacyText,
    allowPartial: false,
    mode: 'follow_manual',
  })
  assert.equal(job.status, 'queued')
  const stored = await query<{ outline: { nodes: { id: string; level: number }[] } }>(
    `SELECT outline FROM courses WHERE id = $1`,
    [course.id],
  )
  assert.deepEqual(stored[0]?.outline.nodes.map((node) => ({ id: node.id, level: node.level })), [
    { id: 'n2', level: 1 },
    { id: 'n3', level: 2 },
  ])

  // 新粘贴含「第X篇」的文本 → 照常 400 提示改用两级编号
  await assert.rejects(
    () =>
      savePlanInputInternal(course.id, teacher.id, {
        goal: '学会看盘',
        outlineText: ['第一篇 新篇', '第一章 新章', '1. 新节'].join('\n'),
        allowPartial: false,
        mode: 'follow_manual',
      }),
    (err: unknown) =>
      err instanceof HttpError &&
      err.status === 400 &&
      Boolean(err.firstIssue?.message.includes('两级')),
  )
})
