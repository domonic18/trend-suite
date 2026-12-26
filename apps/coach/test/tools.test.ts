import assert from 'node:assert/strict'
import test from 'node:test'
import type { StudentCourseListResponse } from '@trend-suite/contracts'
import type { CloudClient } from '../src/host/cloud.js'
import { createCoachTools } from '../src/host/tools.js'

function harness(courses: StudentCourseListResponse['courses']) {
  let calls = 0
  const cloud = {
    async listCourses(): Promise<StudentCourseListResponse> {
      calls += 1
      return { courses }
    },
  } as unknown as CloudClient
  return { tools: createCoachTools(cloud), calls: () => calls }
}

const COURSE = {
  id: 'course-1',
  title: '趋势的阻尼运动',
  overview: '建立可验证的趋势判断。',
  sectionCount: 2,
  completedSectionCount: 1,
  progress: 50,
  updatedAt: new Date(0).toISOString(),
}

test('只注册课程导航工具，不再暴露问答工具', () => {
  const { tools } = harness([COURSE])
  assert.deepEqual(
    tools.map((tool) => tool.name),
    ['trend_coach_list_courses'],
  )
})

test('trend_coach_list_courses：含标题、简介、进度；render 返回同文本', async () => {
  const { tools, calls } = harness([COURSE])
  const tool = tools[0]!
  const text = await tool.execute({}, { signal: new AbortController().signal })
  assert.match(text, /《趋势的阻尼运动》/)
  assert.match(text, /简介：建立可验证的趋势判断。/)
  assert.match(text, /已完成 1 \/ 2 节（50%）/)
  assert.deepEqual(tool.output.render({}, text), [{ type: 'text', text }])
  assert.equal(calls(), 1)
})

test('trend_coach_list_courses：无课程时给出明确空状态', async () => {
  const { tools } = harness([])
  const text = await tools[0]!.execute({}, { signal: new AbortController().signal })
  assert.equal(text, '当前没有已发布、可学习的趋势课程。')
})

test('trend_coach_list_courses：已中止时不请求云端', async () => {
  const { tools, calls } = harness([COURSE])
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(
    tools[0]!.execute({}, { signal: controller.signal }),
    /请求已取消/,
  )
  assert.equal(calls(), 0)
})
