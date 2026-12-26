import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  EVIDENCE_HIT_THRESHOLD,
  extractQueryTerms,
  rankUnits,
  selectEvidence,
  type EvidenceUnit,
} from './rank'

function unit(id: string, text: string, startMs: number, overrides: Partial<EvidenceUnit> = {}): EvidenceUnit {
  return {
    id,
    text,
    courseId: 'crs_1',
    sectionRowId: 'sec_row_1',
    sectionId: 'n14',
    sectionTitle: '有效跌破M60的三个条件',
    sectionOrder: 1,
    startMs,
    endMs: startMs + 50_000,
    ...overrides,
  }
}

const conditionQuestion = '请用要点回答，并保留引用编号：有效跌破M60的三个条件是什么？'

const units: EvidenceUnit[] = [
  unit('fa16a4', '今天先聊一聊大盘的整体节奏。', 2_240),
  unit('d33899', '有效跌破M60具有三个条件。第一个条件，收盘价收在M60下方。', 55_920),
  unit('a5be27', '第二个条件，要有量能的配合，放量破位更真实，缩量也可以。', 109_900),
  unit('e31434', '成交量有不同周期不同品种的差异，这里展开讲一段闲话，与均线无关。', 164_100),
  unit('98eec0', '第三个条件，有效跌破M60需连续三日站稳下方。', 298_600),
]

test('提词去噪：剥离指令语、标点与虚词，保留字母数字整 token 与中文二元组', () => {
  const terms = extractQueryTerms(conditionQuestion)
  assert.deepEqual(terms.tokens, ['m60'])
  assert.deepEqual([...terms.bigrams].sort(), ['个条', '三个', '效跌', '条件', '有效', '跌破'].sort())
  assert.ok(!terms.tokens.some((token) => token.includes('请')))
  assert.ok(!terms.bigrams.some((bigram) => bigram.includes('回答') || bigram.includes('引用')))
})

test('提词兜底：去噪后不足两个汉字退回单字', () => {
  assert.deepEqual(extractQueryTerms('涨').bigrams, ['涨'])
})

test('打分：条件一、条件三接近满分，条件二仅弱命中，闲话为 0', () => {
  const ranked = rankUnits(conditionQuestion, units)
  const score = (id: string) => ranked.find((item) => item.id === id)!.score
  assert.ok(score('d33899') >= 0.95)
  assert.ok(score('98eec0') >= 0.95)
  assert.ok(score('a5be27') > 0 && score('a5be27') < EVIDENCE_HIT_THRESHOLD)
  assert.equal(score('e31434'), 0)
  assert.equal(score('fa16a4'), 0)
  for (const item of ranked) assert.ok(item.score >= 0 && item.score <= 1)
  for (let i = 1; i < ranked.length; i += 1) {
    assert.ok(ranked[i - 1]!.score >= ranked[i]!.score, '按得分降序')
  }
})

test('引用选取：高分命中 + 同节相邻片段补齐（弱命中邻句入选、零分词邻句不入选），按阅读顺序输出', () => {
  const picked = selectEvidence(rankUnits(conditionQuestion, units))
  assert.deepEqual(
    picked.map((item) => item.id),
    ['d33899', 'a5be27', '98eec0'],
  )
})

test('引用选取：邻节同分片段不因近邻扩展混入；无关问题空召回', () => {
  const other = unit('other_1', '第二节课回顾：趋势的高低点同向抬高。', 1_000, {
    sectionRowId: 'sec_row_2',
    sectionOrder: 2,
  })
  const ranked = rankUnits(conditionQuestion, [...units, other])
  assert.equal(ranked.find((item) => item.id === 'other_1')!.score, 0)
  assert.ok(!selectEvidence(ranked).some((item) => item.id === 'other_1'))

  const unrelated = rankUnits('量子力学的波函数是什么', units)
  assert.ok(unrelated.every((item) => item.score === 0))
  assert.deepEqual(selectEvidence(unrelated), [])
})

test('引用读取顺序：跨节按节序、同节按起始时间', () => {
  const later = unit('later', '第三个条件，有效跌破M60需连续三日站稳下方。', 10_000, {
    sectionRowId: 'row_a',
    sectionOrder: 2,
  })
  const earlier = unit('earlier', '有效跌破M60具有三个条件。第一个条件，收盘价收在M60下方。', 90_000, {
    sectionRowId: 'row_b',
    sectionOrder: 1,
  })
  const picked = selectEvidence(rankUnits(conditionQuestion, [later, earlier]))
  assert.deepEqual(
    picked.map((item) => item.id),
    ['earlier', 'later'],
  )
})
