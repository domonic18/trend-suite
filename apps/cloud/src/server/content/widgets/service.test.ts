import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { normalizeArtifactKey } from '@trend-suite/contracts'
import { resetTestDatabase, testDatabaseUrl } from '@/server/lib/test-db'
import { query } from '@/server/lib/db'
import { newId } from '@/server/lib/ids'
import { createAccount } from '@/server/accounts/service'
import { createCourse } from '@/server/content/service'
import { checkArtifactRefs, listArtifactKeys, persistArtifacts, persistWidgets } from './service'
import type { WidgetAssertionDeps } from './assertions'
import * as repo from './repo'

/**
 * 课件落库语义（arch/06 §9/§11/§12）：
 * - **按份独立证明与落库**：合法份先落库保留，失败份返回精确定位；全败不触库；
 * - **重跑不增殖 + 增量补交**：默认整批替换，merge='append' 保留既有并追加；
 * - **回放按覆盖键**：(节, code) 覆盖写，widgetId 不变、version+1；
 * - **互动实验（L3）**：按 (节, key) 覆盖、每节 ≤4、整批替换不触及、断言层兜底安检；
 * - **步与类型绑定**：回放步只收 bar-replay-decision，其余步只收别的类型；
 * - **只存程序证明**：widget_validations 无任何学员作答列。
 */

const url = testDatabaseUrl()
if (url) process.env.DATABASE_URL = url
const skip = url ? false : '未配置 TEST_DATABASE_URL'

process.env.CREDENTIAL_ENCRYPTION_KEY = randomBytes(32).toString('base64url')
process.env.MEDIA_STORAGE = 'local'

const SECTION_ID = '1-1'
const CODE = '600519'
const TRADING_DAYS = ['2023-01-06', '2023-05-05', '2023-06-02']

function unitIdFor(courseId: string): string {
  return `su_${createHash('sha256').update(courseId).digest('hex').slice(0, 16)}`
}

async function seedCourse(name: string): Promise<{ courseId: string; unitId: string }> {
  const username = `tushhi-${randomBytes(4).toString('hex')}`
  const teacher = await createAccount({ username, password: 'correct-horse', role: 'producer' })
  const course = await createCourse(teacher.id, name)
  const unitId = unitIdFor(course.id)

  for (const concept of ['趋势', '级别']) {
    await query(
      `INSERT INTO concepts (id, course_id, name, definition) VALUES ($1, $2, $3, '')`,
      [newId('concept'), course.id, concept],
    )
  }
  const assetId = newId('mediaAsset')
  await query(
    `INSERT INTO media_assets (id, course_id, original_name, source_path, status, duration_s)
     VALUES ($1, $2, 'seed.mp4', 'sources/nowhere/source', 'ready', 60)`,
    [assetId, course.id],
  )
  await query(
    `INSERT INTO source_units (id, course_id, asset_id, start_ms, end_ms, text, visual_desc, extra, chunk_index)
     VALUES ($1, $2, $3, 20000, 50000, '讲师手绘趋势线。', '讲师手绘趋势线', '{}', 0)`,
    [unitId, course.id, assetId],
  )
  await query(
    `INSERT INTO section_case_stocks
       (id, course_id, section_id, code, name, exchange, period, window_start, window_end)
     VALUES ($1, $2, $3, $4, '贵州茅台', 'SH', '1w', '2023-01-01', '2023-12-31')`,
    [newId('caseStock'), course.id, SECTION_ID, CODE],
  )
  for (const [index, day] of TRADING_DAYS.entries()) {
    await query(
      `INSERT INTO quote_bars (code, period, trade_date, open, high, low, close, volume)
       VALUES ($1, '1w', $2::date, $3, $4, $5, $6, $7)`,
      [CODE, day, 100 + index, 105 + index, 99 + index, 103 + index, 1000],
    )
  }
  return { courseId: course.id, unitId }
}

/** 合规的 mcq-quiz 草稿（可据以改坏的字段由调用方覆盖）。 */
function mcqDraft(unitId: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'mcq-quiz',
    citations: [unitId],
    assertions: {},
    question: '判断趋势延续的首要依据是什么？',
    options: [
      { id: 'a', label: '高点与低点依次抬升', explain: '结构高低点同步抬升，方向向上' },
      { id: 'b', label: '单根 K 线涨跌', explain: '单根 K 线不构成方向证据' },
    ],
    answerId: 'a',
    conceptRefs: ['趋势'],
    ...overrides,
  }
}

/** 合规的回放课件草稿。 */
function replayDraft(unitId: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'bar-replay-decision',
    citations: [unitId],
    assertions: {},
    code: CODE,
    window: { from: '2023-01-01', to: '2023-12-31' },
    period: '1w',
    annotations: [
      { unitId, atMs: 30000, kind: 'structure', d: '2023-06-02', label: '周线级别抬升的高点' },
    ],
    decisions: [
      {
        atDate: '2023-05-05',
        question: '趋势是延续还是反转？',
        options: [
          { label: '延续', explain: '重心继续上移，沿原方向看' },
          { label: '反转', explain: '尚未出现高低点序列逆转的信号' },
        ],
        correct: '延续',
        revealText: '后市重心继续上移，趋势被验证。',
        unitId,
        atMs: 30000,
      },
    ],
    ...overrides,
  }
}

test('全过才落库：课件与断言证明记录一并入库', { skip }, async () => {
  await resetTestDatabase()
  const { courseId, unitId } = await seedCourse('课件课')

  const result = await persistWidgets({
    courseId,
    sectionId: SECTION_ID,
    drafts: [mcqDraft(unitId)],
    mode: 'batch',
  })
  assert.deepEqual(result.issues, [])
  assert.equal(result.persisted, 1)

  const widgets = await repo.listWidgets(courseId, SECTION_ID)
  assert.equal(widgets.length, 1)
  assert.equal(widgets[0]?.type, 'mcq-quiz')
  assert.equal(widgets[0]?.code, null, '非回放课件不带 code')

  const proofs = await repo.listValidations([widgets[0]!.id])
  assert.deepEqual(
    proofs.map((proof) => proof.assertion).sort(),
    ['answerUnique', 'termsInConcepts'],
  )
  assert.ok(proofs.every((proof) => proof.status === 'pass'))
})

test('断言不成立 → 一行不落（问题清单回灌）', { skip }, async () => {
  await resetTestDatabase()
  const { courseId, unitId } = await seedCourse('断言不过课')

  const result = await persistWidgets({
    courseId,
    sectionId: SECTION_ID,
    drafts: [mcqDraft(unitId, { conceptRefs: ['均线'] })],
    mode: 'batch',
  })
  assert.equal(result.persisted, 0)
  assert.ok(result.issues.length > 0)
  assert.equal(result.issues[0]?.assertion, 'termsInConcepts')
  assert.deepEqual(await repo.listWidgets(courseId, SECTION_ID), [], '一行都不落')
})

test('引用的素材单元不存在 → 拒绝', { skip }, async () => {
  await resetTestDatabase()
  const { courseId } = await seedCourse('引用不接地课')

  const result = await persistWidgets({
    courseId,
    sectionId: SECTION_ID,
    drafts: [mcqDraft('su_ffffffffffffffff')],
    mode: 'batch',
  })
  assert.equal(result.persisted, 0)
  assert.equal(result.issues[0]?.code, 'citation_unknown')
})

test('重跑不增殖：步骤 7 整批替换，同节同类多份并存', { skip }, async () => {
  await resetTestDatabase()
  const { courseId, unitId } = await seedCourse('重跑课')

  await persistWidgets({ courseId, sectionId: SECTION_ID, drafts: [mcqDraft(unitId)], mode: 'batch' })
  await persistWidgets({ courseId, sectionId: SECTION_ID, drafts: [mcqDraft(unitId)], mode: 'batch' })
  assert.equal((await repo.listWidgets(courseId, SECTION_ID)).length, 1, '重跑不增殖')

  // 同批内两份同类课件并存（无覆盖键）。
  await persistWidgets({
    courseId,
    sectionId: SECTION_ID,
    drafts: [mcqDraft(unitId), mcqDraft(unitId, { question: '另一个问题' })],
    mode: 'batch',
  })
  assert.equal((await repo.listWidgets(courseId, SECTION_ID)).length, 2)
})

test('回放课件按 (节, code) 覆盖：widgetId 不变、version+1', { skip }, async () => {
  await resetTestDatabase()
  const { courseId, unitId } = await seedCourse('回放覆盖课')

  await persistWidgets({
    courseId,
    sectionId: SECTION_ID,
    drafts: [replayDraft(unitId)],
    mode: 'replay',
  })
  const first = (await repo.listWidgets(courseId, SECTION_ID))[0]!
  assert.equal(first.type, 'bar-replay-decision')
  assert.equal(first.code, CODE)
  assert.equal(first.version, 1)

  await persistWidgets({
    courseId,
    sectionId: SECTION_ID,
    drafts: [
      replayDraft(unitId, {
        decisions: [
          {
            atDate: '2023-05-05',
            question: '换个问法：趋势是延续还是反转？',
            options: [
              { label: '延续', explain: '重心继续上移，沿原方向看' },
              { label: '反转', explain: '尚未出现高低点序列逆转的信号' },
            ],
            correct: '延续',
            revealText: '后市重心继续上移，趋势被验证。',
            unitId,
            atMs: 30000,
          },
        ],
      }),
    ],
    mode: 'replay',
  })
  const second = (await repo.listWidgets(courseId, SECTION_ID))[0]!
  assert.equal(second.id, first.id, '覆盖写不改 widgetId')
  assert.equal(second.version, 2, '内容版本递增')
  assert.equal((await repo.listWidgets(courseId, SECTION_ID)).length, 1)
})

test('步与类型绑定：回放步只收回放课件，其余步只收别的类型', { skip }, async () => {
  await resetTestDatabase()
  const { courseId, unitId } = await seedCourse('步型绑定课')

  const wrongInReplay = await persistWidgets({
    courseId,
    sectionId: SECTION_ID,
    drafts: [mcqDraft(unitId)],
    mode: 'replay',
  })
  assert.equal(wrongInReplay.persisted, 0)
  assert.match(wrongInReplay.issues[0]?.message ?? '', /回放步只接受/)

  const wrongInBatch = await persistWidgets({
    courseId,
    sectionId: SECTION_ID,
    drafts: [replayDraft(unitId)],
    mode: 'batch',
  })
  assert.equal(wrongInBatch.persisted, 0)
  assert.match(wrongInBatch.issues[0]?.message ?? '', /只能产在回放步/)
})

test('回放课件的案例股不在本节清单内 → 拒绝', { skip }, async () => {
  await resetTestDatabase()
  const { courseId, unitId } = await seedCourse('陌生案例股课')

  const result = await persistWidgets({
    courseId,
    sectionId: SECTION_ID,
    drafts: [replayDraft(unitId, { code: '000001' })],
    mode: 'replay',
  })
  assert.equal(result.persisted, 0)
  assert.match(result.issues[0]?.message ?? '', /不在本节案例股清单内/)
})

test('回放课件的判断点日期不是真实交易日 → 拒绝', { skip }, async () => {
  await resetTestDatabase()
  const { courseId, unitId } = await seedCourse('非交易日课')

  const result = await persistWidgets({
    courseId,
    sectionId: SECTION_ID,
    drafts: [
      replayDraft(unitId, {
        decisions: [
          {
            atDate: '2023-05-06',
            question: '趋势是延续还是反转？',
            options: [
              { label: '延续', explain: '重心继续上移，沿原方向看' },
              { label: '反转', explain: '尚未出现高低点序列逆转的信号' },
            ],
            correct: '延续',
            revealText: '后市重心继续上移，趋势被验证。',
            unitId,
            atMs: 30000,
          },
        ],
      }),
    ],
    mode: 'replay',
  })
  assert.equal(result.persisted, 0)
  assert.equal(result.issues[0]?.assertion, 'decisionPointsGrounded')
  assert.deepEqual(await repo.listWidgets(courseId, SECTION_ID), [])
})

test('省略 assertions + 混批部分落库 + merge=append 增量补交 + 全败不清空既有', { skip }, async () => {
  await resetTestDatabase()
  const { courseId, unitId } = await seedCourse('增量课件课')

  const noAssertions = mcqDraft(unitId)
  delete noAssertions.assertions

  // 1 份合法 + 1 份失败 → 合法份先落库，失败份回传第 2 份诊断
  const mixed = await persistWidgets({
    courseId,
    sectionId: SECTION_ID,
    drafts: [noAssertions, mcqDraft(unitId, { conceptRefs: ['均线'] })],
    mode: 'batch',
  })
  assert.equal(mixed.persisted, 1)
  assert.equal(mixed.issues.length, 1)
  assert.match(mixed.issues[0]?.message ?? '', /第 2 份课件/)
  assert.equal((await repo.listWidgets(courseId, SECTION_ID)).length, 1)

  // 全败提交不得清空已落库课件
  const allFail = await persistWidgets({
    courseId,
    sectionId: SECTION_ID,
    drafts: [mcqDraft(unitId, { conceptRefs: ['均线'] })],
    mode: 'batch',
  })
  assert.equal(allFail.persisted, 0)
  assert.equal((await repo.listWidgets(courseId, SECTION_ID)).length, 1, '全败不清空既有')

  // merge='append' 增量补交第 2 份 → 合计 2 份
  const appended = await persistWidgets({
    courseId,
    sectionId: SECTION_ID,
    drafts: [mcqDraft(unitId, { question: '补交的第二道题' })],
    mode: 'batch',
    merge: 'append',
  })
  assert.deepEqual(appended.issues, [])
  assert.equal(appended.persisted, 1)
  assert.equal((await repo.listWidgets(courseId, SECTION_ID)).length, 2)
})

/** 过安检与语法的最小互动实验 HTML。 */
const ARTIFACT_HTML =
  '<style>.lab{color:var(--p-ink)}</style>' +
  '<div class="lab"><input id="pos" type="range" min="10" max="100"><output id="out"></output></div>' +
  '<script>(function(){var pos=document.getElementById("pos");var out=document.getElementById("out");' +
  'function render(){out.textContent=pos.value+"%"}pos.addEventListener("input",render);render()})();</script>'

function artifactDraft(unitId: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { key: 'position-lab', title: '仓位与回撤实验', html: ARTIFACT_HTML, citations: [unitId], ...overrides }
}

test('互动实验落库：三条断言证明、code=归一化 key、同 key 覆盖 version+1', { skip }, async () => {
  await resetTestDatabase()
  const { courseId, unitId } = await seedCourse('互动实验课')

  const first = await persistArtifacts({
    courseId,
    sectionId: SECTION_ID,
    drafts: [artifactDraft(unitId, { key: 'Position_Lab', stockCodes: [CODE] })] as never,
  })
  assert.deepEqual(first.issues, [])
  assert.equal(first.persisted, 1)

  const row = (await repo.listWidgets(courseId, SECTION_ID))[0]!
  assert.equal(row.type, 'interactive-artifact')
  assert.equal(row.code, 'position-lab', 'key 归一化（小写、_→-）后存 code 列')
  assert.equal(row.version, 1)
  assert.deepEqual((row.spec as { stockCodes?: string[] }).stockCodes, [CODE])
  assert.deepEqual(
    new Set((await repo.listValidations([row.id])).map((proof) => proof.assertion)),
    new Set(['artifactWithinSize', 'artifactNoExternalRefs', 'artifactScriptSyntax']),
  )
  assert.ok((await repo.listValidations([row.id])).every((proof) => proof.status === 'pass'))
  assert.deepEqual([...(await listArtifactKeys(courseId, SECTION_ID))], ['position-lab'])

  const second = await persistArtifacts({
    courseId,
    sectionId: SECTION_ID,
    drafts: [artifactDraft(unitId, { key: 'position-lab', title: '改版实验' })] as never,
  })
  assert.deepEqual(second.issues, [])
  const covered = (await repo.listWidgets(courseId, SECTION_ID))[0]!
  assert.equal(covered.id, row.id, '同 key 覆盖不改 widgetId')
  assert.equal(covered.version, 2)
  assert.equal((await repo.listWidgets(courseId, SECTION_ID)).length, 1)
  assert.equal((await repo.listValidations([row.id])).length, 3, '证明整体替换不增殖')
})

test('互动实验配额：每节 ≤4 份，第五个新 key 拒绝并提示复用旧 key', { skip }, async () => {
  await resetTestDatabase()
  const { courseId, unitId } = await seedCourse('实验配额课')

  const four = await persistArtifacts({
    courseId,
    sectionId: SECTION_ID,
    drafts: [
      artifactDraft(unitId, { key: 'lab-a' }),
      artifactDraft(unitId, { key: 'lab-b' }),
      artifactDraft(unitId, { key: 'lab-c' }),
      artifactDraft(unitId, { key: 'lab-d' }),
    ] as never,
  })
  assert.deepEqual(four.issues, [])
  assert.equal(four.persisted, 4)

  const fifth = await persistArtifacts({
    courseId,
    sectionId: SECTION_ID,
    drafts: [artifactDraft(unitId, { key: 'lab-e' })] as never,
  })
  assert.equal(fifth.persisted, 0)
  assert.equal(fifth.issues[0]?.code, 'artifact_quota_exceeded')
  assert.match(fifth.issues[0]?.message ?? '', /lab-a、lab-b、lab-c、lab-d/)
  assert.equal((await repo.listWidgets(courseId, SECTION_ID)).length, 4)

  // 覆盖已有 key 不占新配额。
  const overwrite = await persistArtifacts({
    courseId,
    sectionId: SECTION_ID,
    drafts: [artifactDraft(unitId, { key: 'lab-a', title: '覆盖写' })] as never,
  })
  assert.deepEqual(overwrite.issues, [])
  assert.equal(overwrite.persisted, 1)
  assert.equal((await repo.listWidgets(courseId, SECTION_ID)).length, 4)
})

test('互动实验引用关：stockCodes 须是本节有行情的案例股、citations 须真实', { skip }, async () => {
  await resetTestDatabase()
  const { courseId, unitId } = await seedCourse('实验引用课')

  const unknownStock = await persistArtifacts({
    courseId,
    sectionId: SECTION_ID,
    drafts: [artifactDraft(unitId, { stockCodes: ['000001'] })] as never,
  })
  assert.equal(unknownStock.persisted, 0)
  assert.equal(unknownStock.issues[0]?.code, 'artifact_stock_unknown')

  const unknownCitation = await persistArtifacts({
    courseId,
    sectionId: SECTION_ID,
    drafts: [artifactDraft('su_ffffffffffffffff')] as never,
  })
  assert.equal(unknownCitation.persisted, 0)
  assert.equal(unknownCitation.issues[0]?.code, 'citation_unknown')
  assert.deepEqual(await repo.listWidgets(courseId, SECTION_ID), [])
})

test('断言层兜底：绕过工具层预检的坏 HTML 在落库前被 artifactNoExternalRefs 拒', { skip }, async () => {
  await resetTestDatabase()
  const { courseId, unitId } = await seedCourse('实验安检课')

  const result = await persistArtifacts({
    courseId,
    sectionId: SECTION_ID,
    drafts: [
      artifactDraft(unitId, {
        html: `${ARTIFACT_HTML}<script>fetch("https://example.invalid")</script>`,
      }),
    ] as never,
  })
  assert.equal(result.persisted, 0)
  assert.equal(result.issues[0]?.assertion, 'artifactNoExternalRefs')
  assert.match(result.issues[0]?.message ?? '', /第 1 份实验/)
  assert.deepEqual(await repo.listWidgets(courseId, SECTION_ID), [])
})

test('write_widgets 整批替换不触及互动实验；batch 清单拒收 artifact 入参', { skip }, async () => {
  await resetTestDatabase()
  const { courseId, unitId } = await seedCourse('实验共存课')

  await persistArtifacts({ courseId, sectionId: SECTION_ID, drafts: [artifactDraft(unitId)] as never })
  await persistWidgets({ courseId, sectionId: SECTION_ID, drafts: [mcqDraft(unitId)], mode: 'batch' })

  const replaced = await persistWidgets({
    courseId,
    sectionId: SECTION_ID,
    drafts: [mcqDraft(unitId, { question: '换一道题' })],
    mode: 'batch',
  })
  assert.equal(replaced.persisted, 1)
  const rows = await repo.listWidgets(courseId, SECTION_ID)
  assert.deepEqual(
    rows.map((row) => row.type).sort(),
    ['interactive-artifact', 'mcq-quiz'],
    '整批替换只换声明式课件，互动实验保留',
  )

  const smuggled = await persistWidgets({
    courseId,
    sectionId: SECTION_ID,
    drafts: [
      {
        type: 'interactive-artifact',
        citations: [unitId],
        assertions: {},
        key: 'smuggled',
        title: '混进批量工具',
        html: ARTIFACT_HTML,
      },
    ],
    mode: 'batch',
  })
  assert.equal(smuggled.persisted, 0)
  assert.match(smuggled.issues[0]?.message ?? '', /write_interactive_artifact/)
})

test('checkArtifactRefs：覆盖已有 key 不占新配额、本批新 key 按序占用、归一化后比对', () => {
  const deps = {
    units: new Map([['su_a', { assetId: 'm', startMs: 0, endMs: 1 }]]),
    barsByCode: new Map([['600519', [{ d: '2023-01-06', o: 1, h: 1, l: 1, c: 1, v: 1 }]]]),
  } as unknown as WidgetAssertionDeps
  const base = { label: '第 1 份实验', key: 'lab', citations: ['su_a'] }

  const fresh = checkArtifactRefs({
    deps,
    existingKeys: new Set(),
    items: [
      base,
      { ...base, label: '第 2 份实验', key: 'Lab_2' },
      { ...base, label: '第 3 份实验', key: 'lab-3' },
      { ...base, label: '第 4 份实验', key: 'lab-4' },
      { ...base, label: '第 5 份实验', key: 'lab-5' },
    ],
  })
  assert.deepEqual(fresh.failed, [4])
  assert.equal(fresh.issues[0]?.code, 'artifact_quota_exceeded')

  const overwrite = checkArtifactRefs({
    deps,
    existingKeys: new Set(['lab', 'lab-2']),
    items: [{ ...base, key: 'LAB' }, { ...base, label: '第 2 份实验', key: 'lab-2', stockCodes: ['600519'] }],
  })
  assert.deepEqual(overwrite, { issues: [], failed: [] })

  const badStock = checkArtifactRefs({
    deps,
    existingKeys: new Set(),
    items: [{ ...base, stockCodes: ['000001'] }],
  })
  assert.equal(badStock.issues[0]?.code, 'artifact_stock_unknown')
  assert.deepEqual(badStock.failed, [0])
  assert.equal(normalizeArtifactKey('Position_Lab'), 'position-lab')
})
