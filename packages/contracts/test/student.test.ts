import assert from 'node:assert/strict'
import test from 'node:test'
import {
  studentAskRequest,
  studentAskResponse,
  studentFigure,
  studentDevicePollResponse,
  studentDeviceStartResponse,
  studentPlaybackRequest,
} from '../src/student'

test('设备授权：发起响应与轮询状态', () => {
  const started = studentDeviceStartResponse.parse({
    deviceCode: 'device-code-1',
    userCode: 'ABCD-EFGH',
    verificationUri: 'https://example.test/activate',
    expiresIn: 600,
    interval: 3,
  })
  assert.equal(started.userCode, 'ABCD-EFGH')

  assert.equal(studentDevicePollResponse.safeParse({ status: 'pending' }).success, true)
  assert.equal(
    studentDevicePollResponse.safeParse({ status: 'approved' }).success,
    false,
    'approved 必须携带 grant',
  )
  const approved = studentDevicePollResponse.parse({
    status: 'approved',
    grant: {
      deviceId: 'dev_1',
      accessToken: 'access-1',
      refreshToken: 'refresh-1',
      expiresAt: '2026-12-22T12:00:00.000Z',
    },
  })
  assert.equal(approved.grant?.deviceId, 'dev_1')
})

test('播放请求：签名片段或显式时间窗至少有一种', () => {
  assert.equal(studentPlaybackRequest.safeParse({ segmentId: 'seg_1' }).success, true)
  assert.equal(studentPlaybackRequest.safeParse({ fromMs: 1000, toMs: 6000 }).success, true)
  assert.equal(studentPlaybackRequest.safeParse({}).success, false)
  assert.equal(studentPlaybackRequest.safeParse({ fromMs: 6000, toMs: 6000 }).success, false)
  assert.equal(studentPlaybackRequest.safeParse({ fromMs: 6000 }).success, false)
})

test('问答：输入规整、空召回、引用与额度响应', () => {
  const input = studentAskRequest.parse({
    question: '  趋势和震荡怎么区分？ ',
    idempotencyKey: 'qa-00000001',
  })
  assert.equal(input.question, '趋势和震荡怎么区分？')
  assert.equal(studentAskRequest.safeParse({ question: ' ', idempotencyKey: 'qa-1' }).success, false)
  assert.equal(studentAskRequest.safeParse({ question: 'x', idempotencyKey: 'short' }).success, false)

  const result = studentAskResponse.parse({
    requestId: 'req_1',
    outcome: 'answered',
    answer: '先看高低点是否同向抬高。',
    citations: [
      {
        number: 1,
        segmentId: 'seg_1',
        label: '原片 02:14',
        courseId: 'course_1',
        sectionId: '1-1',
        sectionTitle: '趋势的定义',
      },
    ],
    nearest: [],
    usage: { charged: 1, balance: 19, unit: '次' },
  })
  assert.equal(result.usage.balance, 19)
  assert.equal(
    studentAskResponse.safeParse({
      ...result,
      outcome: 'not_covered',
      citations: [],
      nearest: [],
    }).success,
    true,
  )
})

test('节内图示：url / svg 至少一项非空，两项都可空出位', () => {
  assert.equal(
    studentFigure.safeParse({ id: 'fig_1', url: 'https://example.test/f.webp', svg: null, alt: '示意', caption: null })
      .success,
    true,
  )
  assert.equal(studentFigure.safeParse({ id: 'fig_1', url: null, svg: '<svg/>', alt: '示意', caption: '图' }).success, true)
  assert.equal(
    studentFigure.safeParse({ id: 'fig_1', url: null, svg: null, alt: '示意', caption: null }).success,
    false,
    'url 与 svg 都为空必须拒收',
  )
  assert.equal(studentFigure.safeParse({ id: 'fig_1', url: '', svg: null, alt: '示意', caption: null }).success, false)
})
