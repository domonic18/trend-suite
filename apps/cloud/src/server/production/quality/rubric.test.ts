import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { QualityDimension } from '@trend-suite/contracts'
import { meanOf, passedOf, RUBRIC_VERSION } from './rubric'

/** 量表阈值（arch/05 §7.1）：各维 ≥ 3 且均分 ≥ 3.5。分数口径只在同 RUBRIC_VERSION 内可比。 */

function scoresOf(
  prose: number,
  teaching: number,
  figures: number,
  interactives: number,
  grounding: number,
  presentation: number,
) {
  return { prose, teaching, figures, interactives, grounding, presentation } as Record<QualityDimension, number>
}

test('量表版本：基线与对照必须在同一版本内比', () => {
  // v2：figures 维把「落库未被正文/课件引用」按凑数图计；v3：system 加思考纪律（推理模型
  // 思考与正文共用输出上限）；v4：快照引用单元改为正文锚 ∪ 图示 ∪ 课件并集、单元总是带转写
  // 摘录，量表补接地评判纪律；v5：快照说明纠正——只有 :::replay 在正文内联，课件未在正文
  // 引用不是缺陷；v6：快照说明补课件呈现口径——选择题 / 识图题选项按课件 id 确定性乱序
  // （不按位置判泄露），kline-annotator 标注在画线完成或看标准答案后才显示；v7：案例股窗口内
  // 行情事实以行情数据为准不按「未见于素材」计、标注「本节操作化定义」的判据不按编造计；
  // v8：加第 6 维 presentation（富内容呈现）——harness 打薄后「好不好看」由量表软门禁承接，
  // 快照说明补 `:::lab key=` 是互动实验的内联位——改量表或快照说明措辞必须同步升版并更新此钉子。
  assert.equal(RUBRIC_VERSION, 8)
})

test('均分：六维平均保留一位小数', () => {
  assert.equal(meanOf(scoresOf(4, 4, 4, 4, 4, 4)), 4)
  assert.equal(meanOf(scoresOf(4, 3, 4, 3, 4, 4)), 3.7)
  assert.equal(meanOf(scoresOf(5, 4, 4, 3, 3, 4)), 3.8)
  assert.equal(meanOf(scoresOf(3, 3, 3, 4, 4, 3)), 3.3)
})

test('放行线：各维 ≥ 3 且均分 ≥ 3.5', () => {
  assert.equal(passedOf(scoresOf(4, 4, 4, 4, 4, 4)), true)
  assert.equal(passedOf(scoresOf(4, 4, 3, 4, 3, 4)), true, '均分 3.7、单维 3：达标')
  assert.equal(passedOf(scoresOf(4, 4, 3, 3, 4, 4)), true, '均分 3.7：达标')
  assert.equal(passedOf(scoresOf(5, 5, 5, 3, 3, 3)), true, '均分 4.0、单维 3：达标')
})

test('放行线：均分够但单维 < 3 不放行（短板一票否决）', () => {
  assert.equal(passedOf(scoresOf(5, 5, 5, 5, 2, 5)), false, '均分 4.5 但 grounding 2')
  assert.equal(passedOf(scoresOf(4, 4, 2, 4, 4, 4)), false, '均分 3.7 但 figures 2')
  assert.equal(passedOf(scoresOf(4, 4, 4, 4, 4, 2)), false, '均分 3.7 但 presentation 2')
})

test('放行线：单维都 ≥ 3 但均分 < 3.5 不放行', () => {
  assert.equal(passedOf(scoresOf(3, 3, 3, 3, 3, 3)), false, '全 3：均分 3.0')
  assert.equal(passedOf(scoresOf(4, 3, 3, 3, 3, 3)), false, '均分 3.2')
  assert.equal(passedOf(scoresOf(4, 4, 3, 3, 3, 3)), false, '均分 3.3（四舍五入后仍 < 3.5）')
})

test('放行线：整数分下 3.5 线等价于总分 ≥ 21', () => {
  assert.equal(passedOf(scoresOf(3, 3, 4, 3, 4, 3)), false, '总分 20 → 均分 3.3')
  assert.equal(passedOf(scoresOf(3, 3, 4, 4, 4, 3)), true, '总分 21 → 均分 3.5')
})
