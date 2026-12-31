import assert from 'node:assert/strict'
import test from 'node:test'
import type { StudentCourseOutline, WidgetView } from '@trend-suite/contracts'
import { parseDsl } from '@trend-suite/dsl'
import { flatSections, sectionNeighbors, splitLessonWidgets } from '../src/client/features/course/course.js'
import { bodyHeadings, headingId, headingText } from '../src/client/features/reader/headings.js'

const BODY = [
  '# 趋势**不是**一根 K 线',
  '',
  '正文。',
  '',
  ':::think title=先想一步',
  '## 块内标题不进大纲',
  ':::',
  '',
  '## 看 [[unit:seg-1|原片 00:08]] 的结构',
  '',
  '### 再看 `回撤`',
  '',
  '#### 四级 [重点]{c=blue}',
  '',
  ':::replay code=600519',
  ':::',
].join('\n')

function widget(type: string, code: string | null, id: string): WidgetView {
  return { id, type, code } as unknown as WidgetView
}

test('bodyHeadings：只收顶层散文段标题，id 与渲染器一致，行内标记转可读文本', () => {
  const headings = bodyHeadings(BODY, 2)
  assert.deepEqual(headings, [
    { id: headingId(0), text: '趋势不是一根 K 线', level: 1 },
    { id: headingId(1), text: '看 原片 00:08 的结构', level: 2 },
    { id: headingId(2), text: '再看 回撤', level: 3 },
    { id: headingId(3), text: '四级 重点', level: 4 },
  ])
})

test('bodyHeadings：DSL 解析失败时按整段回退，标题仍可定位；无标题返回空', () => {
  const broken = ['# 标题一', '', ':::think', '没有闭合'].join('\n')
  assert.deepEqual(bodyHeadings(broken, 2), [
    { id: headingId(0), text: '标题一', level: 1 },
  ])
  assert.deepEqual(bodyHeadings('只有正文，没有标题。', 2), [])
  assert.equal(headingText('**粗** 与 [[stock:600519|贵州茅台]] 与 `code`'), '粗 与 贵州茅台 与 code')
  assert.equal(headingText('[重点]{c=blue u} 与 **粗**'), '重点 与 粗')
})

test('splitLessonWidgets：内联回放不进任何分区；测验题型单列，其余为互动课件', () => {
  const ast = parseDsl(BODY, 2)
  const widgets = [
    widget('bar-replay-decision', '600519', 'w1'),
    widget('mcq-quiz', null, 'w2'),
    widget('pattern-quiz', null, 'w3'),
    widget('calc-trainer', null, 'w4'),
    widget('flashcards', null, 'w5'),
    widget('checklist', null, 'w6'),
    widget('interactive-artifact', 'trend-maze', 'w7'),
  ]
  const split = splitLessonWidgets(ast, widgets)
  assert.deepEqual(split.quizzes.map((item) => item.id), ['w2', 'w3', 'w4'])
  assert.deepEqual(split.interactive.map((item) => item.id), ['w5', 'w6', 'w7'])
  assert.deepEqual(splitLessonWidgets(null, [widget('mcq-quiz', null, 'w1')]).quizzes.length, 1)
})

test('splitLessonWidgets：正文 :::lab 内联的互动实验不进任何分区（与 :::replay 同口径）', () => {
  const body = ['正文。', '', ':::lab key=trend_maze', ':::', '', ':::lab key=second-one', ':::'].join('\n')
  const ast = parseDsl(body, 3)
  const widgets = [
    widget('interactive-artifact', 'trend_maze', 'w1'),
    widget('interactive-artifact', 'other-lab', 'w2'),
    widget('mcq-quiz', null, 'w3'),
  ]
  const split = splitLessonWidgets(ast, widgets)
  assert.deepEqual(split.interactive.map((item) => item.id), ['w2'])
  assert.deepEqual(split.quizzes.map((item) => item.id), ['w3'])
})

const OUTLINE: StudentCourseOutline = {
  id: 'crs_1',
  title: '课程',
  overview: null,
  updatedAt: '2026-12-22T00:00:00.000Z',
  chapters: [
    {
      id: 'ch1',
      title: '第一章',
      order: 1,
      sections: [
        { id: 's1', title: '一', order: 1, completed: false, positionMs: 0 },
        { id: 's2', title: '二', order: 2, completed: true, positionMs: 20000 },
      ],
    },
    {
      id: 'ch2',
      title: '第二章',
      order: 2,
      sections: [{ id: 's3', title: '三', order: 1, completed: false, positionMs: 0 }],
    },
  ],
}

test('flatSections / sectionNeighbors：按阅读顺序编号并给出相邻节', () => {
  const flat = flatSections(OUTLINE)
  assert.deepEqual(
    flat.map((item) => [item.section.id, item.number, item.chapterId, item.index, item.total]),
    [
      ['s1', '1.1', 'ch1', 0, 3],
      ['s2', '1.2', 'ch1', 1, 3],
      ['s3', '2.1', 'ch2', 2, 3],
    ],
  )
  const middle = sectionNeighbors(OUTLINE, 's2')!
  assert.equal(middle.current.number, '1.2')
  assert.equal(middle.prev?.section.id, 's1')
  assert.equal(middle.next?.section.id, 's3')
  const first = sectionNeighbors(OUTLINE, 's1')!
  assert.equal(first.prev, undefined)
  const last = sectionNeighbors(OUTLINE, 's3')!
  assert.equal(last.next, undefined)
  assert.equal(sectionNeighbors(OUTLINE, 'missing'), undefined)
})
