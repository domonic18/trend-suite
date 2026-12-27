import assert from 'node:assert/strict'
import test from 'node:test'
import { formatClock, formatLocalTime } from '../src/client/format.js'
import { parseCoachFence } from '../src/client/fence-model.js'
import { requestCoachJump, setCoachPanelOpener, subscribeCoachJump } from '../src/client/jump.js'
import {
  COACH_CITATIONS_FENCE,
  COACH_NEAREST_FENCE,
  COACH_USAGE_FENCE,
} from '../src/shared/model.js'

test('学习时间：毫秒转 mm:ss / h:mm:ss，负数与非法值显示为 00:00', () => {
  assert.equal(formatClock(0), '00:00')
  assert.equal(formatClock(42_000), '00:42')
  assert.equal(formatClock(62_500), '01:02')
  assert.equal(formatClock(3_723_000), '1:02:03')
  assert.equal(formatClock(-1), '00:00')
  assert.equal(formatClock(Number.NaN), '00:00')
})

test('额度流水时间显示稳定', () => {
  assert.match(formatLocalTime('2026-12-22T10:00:00.000+08:00'), /^2026-12-22 \d\d:\d\d$/)
  assert.equal(formatLocalTime('not-a-date'), 'not-a-date')
})

test('parseCoachFence：识别引用 / 最近知识点 / 额度三种围栏', () => {
  const citations = parseCoachFence(
    COACH_CITATIONS_FENCE,
    JSON.stringify({
      citations: [
        {
          number: 1,
          segmentId: 'seg_1',
          label: '原片 00:08',
          courseId: 'course-1',
          sectionId: '1-1',
          sectionTitle: '趋势的定义',
        },
      ],
    }),
  )
  assert.deepEqual(citations, {
    kind: 'citations',
    citations: [
      {
        number: 1,
        segmentId: 'seg_1',
        label: '原片 00:08',
        courseId: 'course-1',
        sectionId: '1-1',
        sectionTitle: '趋势的定义',
      },
    ],
  })
  assert.deepEqual(
    parseCoachFence(
      COACH_NEAREST_FENCE,
      JSON.stringify({ topics: [{ courseId: 'course-1', sectionId: '1-1', title: '趋势的定义' }] }),
    ),
    {
      kind: 'nearest',
      topics: [{ courseId: 'course-1', sectionId: '1-1', title: '趋势的定义' }],
    },
  )
  assert.deepEqual(
    parseCoachFence(COACH_USAGE_FENCE, JSON.stringify({ charged: 1, balance: null, unit: '次' })),
    { kind: 'usage', usage: { charged: 1, balance: null, unit: '次' } },
  )
})

test('parseCoachFence：未知语言、坏 JSON、空数组与形状不符返回 null', () => {
  assert.equal(parseCoachFence('json', '{"citations":[]}'), null)
  assert.equal(parseCoachFence(COACH_CITATIONS_FENCE, 'not json'), null)
  assert.equal(parseCoachFence(COACH_CITATIONS_FENCE, '[]'), null)
  assert.equal(parseCoachFence(COACH_CITATIONS_FENCE, JSON.stringify({ citations: [] })), null)
  assert.equal(parseCoachFence(COACH_CITATIONS_FENCE, JSON.stringify({ citations: [{ number: 1 }] })), null)
  assert.equal(parseCoachFence(COACH_NEAREST_FENCE, JSON.stringify({ topics: [] })), null)
  assert.equal(parseCoachFence(COACH_USAGE_FENCE, JSON.stringify({ charged: -1, balance: 0, unit: '次' })), null)
  assert.equal(parseCoachFence(COACH_USAGE_FENCE, JSON.stringify({ charged: 1, balance: 0, unit: '元' })), null)
})

test('jump 桥：面板未挂载时暂存一次，订阅时立即取走；点击先开面板再派发', () => {
  let opened = 0
  setCoachPanelOpener(() => {
    opened += 1
  })
  const seen: unknown[] = []
  requestCoachJump({
    kind: 'section',
    topic: { courseId: 'course-1', sectionId: '1-2', title: '阻尼运动的节奏' },
  })
  assert.equal(opened, 1)
  const unsubscribe = subscribeCoachJump((jump) => seen.push(jump))
  assert.equal(seen.length, 1)
  assert.equal((seen[0] as { kind: string }).kind, 'section')

  requestCoachJump({
    kind: 'citation',
    citation: {
      number: 1,
      segmentId: 'seg_1',
      label: '原片 00:08',
      courseId: 'course-1',
      sectionId: '1-1',
      sectionTitle: '趋势的定义',
    },
  })
  assert.equal(opened, 2)
  assert.equal(seen.length, 2)
  assert.equal((seen[1] as { kind: string }).kind, 'citation')
  unsubscribe()

  requestCoachJump({
    kind: 'section',
    topic: { sectionId: '1-3', title: '无课程 id' },
  })
  assert.equal(opened, 3)
  assert.equal(seen.length, 2, '退订后不再接收')
  const again = subscribeCoachJump((jump) => seen.push(jump))
  assert.equal(seen.length, 3, '无订阅者时暂存的跳转在重新订阅时补发')
  again()
})
