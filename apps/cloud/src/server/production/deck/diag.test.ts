import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatDeckDiag, type DeckDiag } from './diag'

/** 粗查文本：只报事实，简报（组件视角）只留报错与版面。 */

function diagOf(overrides: Partial<DeckDiag> = {}): DeckDiag {
  return {
    width: 1100,
    docH: 2400,
    kitErrors: [],
    overflowX: 0,
    outOfBounds: [],
    clipped: [],
    overlaps: [],
    tiny: [],
    lowContrast: [],
    linkLike: [],
    leaked: [],
    brokenImgs: [],
    noAlt: 0,
    headings: [],
    gaps: [],
    emptyBlocks: [],
    sequence: [],
    interactive: [],
    longRuns: [],
    repeats: [],
    values: [],
    handtyped: [],
    counts: { chars: 1200, imgs: 2, terms: 3 },
    ...overrides,
  }
}

test('干净的页面：无报错、无版面问题、没有超出预算的页', () => {
  const text = formatDeckDiag(
    diagOf({
      headings: [
        { tag: 'h1', px: 30, text: '趋势的定义', screen: 1 },
        { tag: 'h2', px: 24, text: '回撤力度逐次衰减', screen: 2 },
      ],
      slides: [
        {
          n: 1,
          kind: 'cover',
          layout: '通栏',
          title: '趋势的定义',
          titleLen: 5,
          notes: [],
          paras: [],
          points: 0,
          pointLens: [],
          visuals: [],
          quizzes: 0,
          chars: 60,
          height: 400,
        },
        {
          n: 2,
          kind: 'summary',
          layout: '通栏',
          title: '带得走的判断',
          titleLen: 6,
          notes: [],
          paras: [],
          points: 0,
          pointLens: [],
          visuals: [],
          quizzes: 0,
          chars: 40,
          height: 300,
        },
      ],
    }),
  )
  assert.match(text, /【组件与安全】无报错/)
  assert.match(text, /【版面】无/)
  assert.match(text, /超出预算/)
  assert.match(text, /第 1 页不是开场页|最后一页不是小结页|共 2 页（预算 8~12）/)
})

test('组件视角（brief）只留组件报错与版面问题；页预算逐条列出', () => {
  const brief = formatDeckDiag(diagOf({ kitErrors: ['第 1 屏 figure.k-chart：行情里没有 600900'] }), [], { brief: true })
  assert.match(brief, /行情里没有 600900/)
  assert.doesNotMatch(brief, /【节奏】/)

  const text = formatDeckDiag(
    diagOf({
      slides: [
        {
          n: 1,
          kind: 'cover',
          layout: '通栏',
          title: '很长的标题',
          titleLen: 40,
          notes: [200],
          paras: [120],
          points: 7,
          pointLens: [50],
          visuals: ['figure.k-chart'],
          quizzes: 4,
          chars: 500,
          height: 900,
        },
        {
          n: 2,
          kind: 'summary',
          layout: '通栏',
          title: '小结',
          titleLen: 2,
          notes: [],
          paras: [],
          points: 0,
          pointLens: [],
          visuals: [],
          quizzes: 0,
          chars: 20,
          height: 200,
        },
      ],
    }),
  )
  assert.match(text, /标题 40 字（预算 26）/)
  assert.match(text, /说明 200 字（预算 140）/)
  assert.match(text, /有一段 120 字（预算 90）/)
  assert.match(text, /要点 7 条（预算 5）/)
  assert.match(text, /文字共 500 字（预算 340）/)
  assert.match(text, /有 4 道题（预算 3）/)
})

test('手写的数字与行情数值：保存时列出，单独 look 时只报处数', () => {
  const diag = diagOf({ handtyped: ['「三个月」——前高之后三个月'], values: ['600900 收盘 → 10.5'] })
  assert.match(formatDeckDiag(diag), /「三个月」/)
  assert.match(formatDeckDiag(diag), /600900 收盘 → 10.5/)
  const quiet = formatDeckDiag(diag, [], { withValues: false })
  assert.match(quiet, /【手写的数字】1 处（保存时列出过）/)
  assert.match(quiet, /【行情数值】1 处（保存时列出过）/)
})
