import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  QUALITY_DIMENSIONS,
  QUALITY_DIMENSION_LABEL,
  qualityEvaluateResponse,
  sectionQuality,
  sectionQualityRecord,
} from '../src/index'

/**
 * 课件质量复核契约（教师端需求 T12）：六维分数 1–5 整数、问题 ≤8 条且维度取自量表；
 * 节上的记录两态——有分数 / 复核员出错（result 为 null、error 带原因）。
 */

const scores = { prose: 4, teaching: 3, figures: 4, interactives: 3, grounding: 4, presentation: 4 }

test('六维量表：维度与中文标签一一对应', () => {
  assert.deepEqual(
    [...QUALITY_DIMENSIONS],
    ['prose', 'teaching', 'figures', 'interactives', 'grounding', 'presentation'],
  )
  for (const dim of QUALITY_DIMENSIONS) assert.ok(QUALITY_DIMENSION_LABEL[dim].length > 0)
})

test('sectionQuality：分数越界 / 缺维 / 问题超 8 条 读不过', () => {
  const base = { rubricVersion: 1, model: 'Test/m', scores, mean: 3.6, passed: true, flagged: false, reviseRounds: 0, issues: [], judgedAt: '2026-12-15T00:00:00.000Z' }
  assert.equal(sectionQuality.safeParse(base).success, true)
  assert.equal(sectionQuality.safeParse({ ...base, scores: { ...scores, prose: 6 } }).success, false)
  assert.equal(sectionQuality.safeParse({ ...base, scores: { ...scores, prose: 3.5 } }).success, false)
  assert.equal(sectionQuality.safeParse({ ...base, scores: { prose: 4, teaching: 3, figures: 4, interactives: 3 } }).success, false)
  const issue = { dimension: 'prose', location: 'L3', problem: '口语碎片', suggestion: '改完整句' }
  assert.equal(sectionQuality.safeParse({ ...base, issues: Array.from({ length: 9 }, () => issue) }).success, false)
  assert.equal(sectionQuality.safeParse({ ...base, issues: [{ ...issue, dimension: 'vibes' }] }).success, false)
})

test('历史量表记录（≤ v7 五维，无 presentation）读侧照常读出——否则升维后已评分的节全显示「未复核」', () => {
  const legacy = {
    rubricVersion: 7,
    model: 'Mock/mock-quality',
    scores: { prose: 4, teaching: 3, figures: 4, interactives: 3, grounding: 4 },
    mean: 3.6,
    passed: true,
    flagged: false,
    reviseRounds: 0,
    issues: [],
    judgedAt: '2026-12-24T02:16:00.000Z',
  }
  const parsed = sectionQuality.safeParse(legacy)
  assert.equal(parsed.success, true)
  assert.ok(parsed.success)
  assert.equal(parsed.data.scores.presentation, undefined)
  assert.equal(parsed.data.rubricVersion, 7)
  assert.equal(sectionQualityRecord.safeParse({ result: legacy, error: null }).success, true)
})

test('sectionQualityRecord：有分数 / 复核员出错 两态；两者皆空读不过', () => {
  const result = { rubricVersion: 1, model: 'Test/m', scores, mean: 3.6, passed: true, flagged: false, reviseRounds: 0, issues: [], judgedAt: '2026-12-15T00:00:00.000Z' }
  assert.equal(sectionQualityRecord.safeParse({ result, error: null }).success, true)
  assert.equal(sectionQualityRecord.safeParse({ result: null, error: 'bad_json: 两次都无法解析' }).success, true)
  assert.equal(sectionQualityRecord.safeParse({ result: null, error: null }).success, false)
  assert.equal(sectionQualityRecord.safeParse({ result, error: 'x' }).success, false)
  assert.equal(qualityEvaluateResponse.safeParse({ quality: { result, error: null } }).success, true)
})
