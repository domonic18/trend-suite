import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * 架构守卫：学员节视图的图示投影只许经 content/textbook 的单一投影
 * （toStudentFigure → toFigureView），读路由不许自己查 figures 表或自己签名。
 * 历史故障就是读侧另写一份 SQL 投影、与预览/契约漂移，发布后整节 500。
 */
test('student/service.ts 不直接查 figures 表、不自行签发图示/帧地址', () => {
  const source = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'service.ts'), 'utf8')
  assert.doesNotMatch(
    source,
    /FROM\s+figures/i,
    '学员读路由禁止直接 SQL 查 figures 表，须走 listFigures + toStudentFigure',
  )
  assert.doesNotMatch(
    source,
    /signFigureUrl|signFrameUrl|createHmac/,
    '学员读路由禁止自行签发图示/帧地址或自写 HMAC，须经同源签名器',
  )
  assert.match(source, /toStudentFigure/)
  assert.match(source, /signCoverUrl/, '课程封面地址须经 cover-url 的 signCoverUrl 签发')
})
