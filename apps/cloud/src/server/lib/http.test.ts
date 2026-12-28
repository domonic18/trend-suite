import assert from 'node:assert/strict'
import { test } from 'node:test'
import { z } from 'zod'
import { badRequest, conflict, errorResponse, HttpError, parseInput } from './http'

function zodError(): z.ZodError {
  try {
    z.object({ order: z.number().int().min(1) }).parse({ order: 0 })
  } catch (err) {
    if (err instanceof z.ZodError) return err
  }
  throw new Error('unreachable')
}

test('errorResponse：HttpError 按状态码与错误码映射，firstIssue 透传', async () => {
  const res = errorResponse(badRequest('参数不合法', { path: 'assetIds', message: '请重新选择素材' }))
  assert.equal(res.status, 400)
  assert.deepEqual(await res.json(), {
    error: { code: 'invalid_request', message: '参数不合法', firstIssue: { path: 'assetIds', message: '请重新选择素材' } },
  })
  const conflictRes = errorResponse(conflict('起草任务已在进行中'))
  assert.equal(conflictRes.status, 409)
  assert.equal(((await conflictRes.json()) as { error: { code: string } }).error.code, 'conflict')
})

test('errorResponse：响应契约校验失败（裸 ZodError）是服务端缺陷 → 500 internal_error，不回 firstIssue', async () => {
  const logged: unknown[] = []
  const originalError = console.error
  console.error = (...args: unknown[]) => {
    logged.push(args)
  }
  let res: Response
  try {
    res = errorResponse(zodError())
  } finally {
    console.error = originalError
  }
  assert.equal(res.status, 500)
  assert.deepEqual(await res.json(), { error: { code: 'internal_error', message: '服务内部错误' } })
  assert.equal(logged.length, 1, '契约漂移必须落日志便于追查')
  assert.match(String((logged[0] as unknown[])[0]), /响应契约校验失败/)
})

test('parseInput：非法入参 → 400 invalid_request 带首个问题；合法入参返回解析后的数据', async () => {
  const schema = z.object({ text: z.string().min(1), assetIds: z.array(z.string()).optional() })
  const parsed = parseInput(schema, { text: '你好', assetIds: ['a1'] })
  assert.deepEqual(parsed, { text: '你好', assetIds: ['a1'] })

  let caught: unknown
  try {
    parseInput(schema, { text: '' })
  } catch (err) {
    caught = err
  }
  assert.ok(caught instanceof HttpError)
  const httpErr = caught as HttpError
  assert.equal(httpErr.status, 400)
  assert.equal(httpErr.code, 'invalid_request')
  assert.equal(httpErr.firstIssue?.path, 'text')
  assert.ok(httpErr.firstIssue?.message)
  const res = errorResponse(caught)
  assert.equal(res.status, 400)
  const body = (await res.json()) as { error: { code: string; firstIssue: { path: string } } }
  assert.equal(body.error.code, 'invalid_request')
  assert.equal(body.error.firstIssue.path, 'text')
})
