import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { extractQueryTerms, normalizeQuestion, rankUnits, selectEvidence, type EvidenceUnit } from './rank'

/**
 * 回归评估：用合成的「方向 / 能量」讲法片段（fixtures/，非生产转写原文）锁定生产事故形态——
 * 插件预填模板把节标题拼进问题文本，词法打分被套话稀释到阈值之下，恒判「课程未覆盖」。
 * 任何对 normalizeQuestion / extractQueryTerms / rankUnits 的改动都必须保持这里的分数关系。
 */

type FixtureUnit = { id: string; startMs: number; text: string }
const fixture = JSON.parse(
  readFileSync(new URL('./fixtures/trend-direction-units.json', import.meta.url), 'utf8'),
) as { units: FixtureUnit[] }

const units: EvidenceUnit[] = fixture.units.map((unit) => ({
  id: unit.id,
  text: unit.text,
  courseId: 'crs_regression',
  sectionRowId: 'sec_row_regression',
  sectionId: 'n1',
  sectionTitle: '趋势的方向与能量',
  sortOrder: 0,
  startMs: unit.startMs,
  endMs: unit.startMs + 50_000,
}))

const context = { sectionTitle: '2. 趋势由方向与能量构成', courseTitle: '趋势理论入门' }
const { sectionTitle } = context

/** 已安装插件的旧模板（带标题）与改版后的新模板（只留短引导语），中英 × 问本节 / 选中即问。 */
const templates: ReadonlyArray<readonly [string, (question: string) => string]> = [
  ['旧 · 问本节 zh', (question) => `关于这一节《${sectionTitle}》：\n${question}`],
  ['旧 · 选中即问 zh', (question) => `关于《${sectionTitle}》这段内容：\n“${question}”\n`],
  ['新 · 问本节 zh', (question) => `本节：\n${question}`],
  ['新 · 选中即问 zh', (question) => `这段内容：\n“${question}”\n`],
  ['旧 · 问本节 en', (question) => `About this lesson, "${sectionTitle}":\n${question}`],
  ['旧 · 选中即问 en', (question) => `About this passage in "${sectionTitle}":\n"${question}"\n`],
  ['新 · 问本节 en', (question) => `This section:\n${question}`],
  ['新 · 选中即问 en', (question) => `This passage:\n"${question}"\n`],
]

const questions = [
  '趋势的本质是什么',
  '趋势的方向怎么看',
  '趋势的能量是什么',
  '高点和低点怎么判断方向',
  '成交量和能量是什么关系',
  '上升趋势里回调幅度变小说明什么',
  '怎么判断一段趋势接近结束',
  '方向和能量有什么区别',
]

function scoresOf(question: string, withContext = true): Map<string, number> {
  const ranked = rankUnits(normalizeQuestion(question, withContext ? context : undefined), units)
  return new Map(ranked.map((unit) => [unit.id, unit.score]))
}

test('词条：8 种模板规范化后与裸问完全一致（标题、引导语、编号都不泄漏进词条）', () => {
  for (const question of questions) {
    const bare = extractQueryTerms(question)
    for (const [label, wrap] of templates) {
      const terms = extractQueryTerms(normalizeQuestion(wrap(question), context))
      assert.deepEqual(terms, bare, `${label} / ${question}`)
    }
  }
})

test('打分：模板问分数 == 裸问分数（zh 全等、en 容差 0.02）；「趋势的本质」命中本质句且 ≥ 阈值', () => {
  for (const question of questions) {
    const bare = scoresOf(question)
    for (const [label, wrap] of templates) {
      const wrapped = scoresOf(wrap(question))
      for (const [id, score] of bare) {
        const delta = Math.abs(score - (wrapped.get(id) ?? -1))
        assert.ok(delta <= (label.endsWith('zh') ? 0 : 0.02), `${label} / ${question} / ${id}`)
      }
    }
  }

  const essence = rankUnits(normalizeQuestion(`关于这一节《${sectionTitle}》：\n趋势的本质是什么`, context), units)
  assert.equal(essence[0]!.id, 'u02')
  assert.ok(essence[0]!.score >= 0.95)
  assert.ok(essence[1]!.score < 0.25, '其余片段只弱命中趋势一词，不越过阈值')
  assert.ok(selectEvidence(essence).some((unit) => unit.id === 'u02'))
})

test('泛问：只有引导语与指令语的提问零词条、全片段 0 分、无引用', () => {
  const generic = [
    '请讲解本节要点',
    '本节：\n请讲解本节要点',
    `关于这一节《${sectionTitle}》：\n介绍一下这一节`,
    `About this lesson, "${sectionTitle}":`,
  ]
  for (const question of generic) {
    assert.deepEqual(extractQueryTerms(normalizeQuestion(question, context)), { tokens: [], bigrams: [] }, question)
    assert.ok(rankUnits(normalizeQuestion(question, context), units).every((unit) => unit.score === 0), question)
    assert.deepEqual(selectEvidence(rankUnits(normalizeQuestion(question, context), units)), [], question)
  }
})

test('口语长问：旧模板不再稀释——规范化后分数 ≥ 原始文本直接打分，且与裸问一致', () => {
  const colloquial = '老师我想问一下，趋势的本质到底是什么意思啊，麻烦讲解一下'
  const raw = `关于这一节《${sectionTitle}》：\n${colloquial}`
  const bare = scoresOf(colloquial).get('u02')!
  const normalized = scoresOf(raw).get('u02')!
  const unNormalized = new Map(
    rankUnits(raw, units).map((unit) => [unit.id, unit.score]),
  ).get('u02')!
  assert.ok(normalized >= unNormalized, `规范化 ${normalized} 应 ≥ 原始 ${unNormalized}`)
  assert.ok(Math.abs(normalized - bare) <= 0.02, `模板问 ${normalized} 应与裸问 ${bare} 一致`)
})
