// 学员端 API 联调冒烟：对本地 dev 服务走一遍真实链路（需先 pnpm dev:cloud + 种入演示数据）。
// 用法：node scripts/ops/student-e2e.mjs
const B = process.env.E2E_BASE_URL ?? 'http://127.0.0.1:3940'
const j = (r) => r.json()
const fail = (step, r, body) => { console.error(`FAIL ${step}: HTTP ${r.status}`, JSON.stringify(body).slice(0, 200)); process.exit(1) }

// 1. 发起设备码
let r = await fetch(`${B}/v1/auth/device/code`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
let started = await j(r); if (!r.ok) fail('device/code', r, started)
console.log('1 设备码:', started.userCode)

// 2. 授权页批准（表单）
const form = new URLSearchParams({ user_code: started.userCode, username: 'e2e_stu', password: 'Passw0rd!e2e' })
r = await fetch(`${B}/v1/auth/device/approve`, { method: 'POST', body: form })
const approveText = await r.text(); if (!r.ok || !approveText.includes('已批准')) fail('approve', r, approveText)
console.log('2 授权页: 已批准')

// 3. 轮询换发 grant
await new Promise((s) => setTimeout(s, 1100))
r = await fetch(`${B}/v1/auth/device/token`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ deviceCode: started.deviceCode }) })
const polled = await j(r); if (polled.status !== 'approved') fail('token', r, polled)
const grant = polled.grant
const auth = { authorization: `Bearer ${grant.accessToken}`, 'x-device-id': grant.deviceId }
console.log('3 grant: device', grant.deviceId.slice(0, 12))

// 4. me（既有 web 会话路由兼容设备令牌）
r = await fetch(`${B}/v1/auth/me`, { headers: auth }); const me = await j(r)
if (!r.ok || me.user.username !== 'e2e_stu') fail('me', r, me)
console.log('4 me:', me.user.displayName, me.user.role)

// 5. 课程列表
r = await fetch(`${B}/v1/catalog/courses`, { headers: auth }); const courses = await j(r)
if (!r.ok || courses.courses.length !== 1) fail('courses', r, courses)
const courseId = courses.courses[0].id
console.log('5 课程:', courses.courses[0].title, `进度 ${courses.courses[0].progress}%`)

// 6. 目录
r = await fetch(`${B}/v1/catalog/courses/${courseId}`, { headers: auth }); const outline = await j(r)
const ch = outline.course.chapters[0]
if (!r.ok || ch.sections.length !== 1) fail('outline', r, outline)
console.log('6 目录:', outline.course.chapters[0].title, '/', ch.sections[0].id, ch.sections[0].title)

// 7. 节视图
r = await fetch(`${B}/v1/catalog/sections/1-1?courseId=${courseId}`, { headers: auth }); const section = (await j(r)).section
if (!r.ok || section.clips.length !== 1 || !section.clips[0].playable) fail('section', r, section)
const segId = section.clips[0].segmentId
console.log('7 节:', section.title, '| 片段', section.clips[0].label, `(${section.clips[0].fromMs}-${section.clips[0].toMs}ms)`)

// 8. 播放签发
r = await fetch(`${B}/v1/catalog/sections/1-1/playback`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ courseId, segmentId: segId }) })
const playback = (await j(r)).playback
if (!r.ok || !playback.url.includes('/v1/media/hls/')) fail('playback', r, playback)
console.log('8 播放签发:', playback.url.slice(0, 52), `窗 ${playback.fromMs}-${playback.toMs}ms`)

// 8b. 越窗 409
r = await fetch(`${B}/v1/catalog/sections/1-1/playback`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ courseId, segmentId: segId, fromMs: 0, toMs: 5000 }) })
const winErr = await j(r)
if (r.status !== 409 || winErr.error.code !== 'playback_window_invalid') fail('window', r, winErr)
console.log('8b 越窗:', r.status, winErr.error.code)

// 9. 进度
r = await fetch(`${B}/v1/catalog/progress`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ courseId, sectionId: '1-1', positionMs: 20000 }) })
const prog = (await j(r)).progress
if (!r.ok || !prog.completed) fail('progress', r, prog)
console.log('9 进度: 完成 =', prog.completed)

// 10. 额度
r = await fetch(`${B}/v1/billing/summary`, { headers: auth }); const bill = await j(r)
if (!r.ok || bill.balance !== 20) fail('billing', r, bill)
console.log('10 余额:', bill.balance, '| 流水:', bill.ledger.map((l) => l.reason).join(','))

// 11a. 空召回
r = await fetch(`${B}/v1/qa/ask`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ question: '量子力学的波函数是什么', idempotencyKey: 'e2e-miss-000001' }) })
const miss = await j(r)
if (!r.ok || miss.outcome !== 'not_covered' || miss.usage.charged !== 0) fail('qa-miss', r, miss)
console.log('11a 空召回:', miss.outcome, '| 最近知识点:', miss.nearest.map((n) => n.title).join('、'))

// 11b. 命中但未配模型 → 503 不扣费
r = await fetch(`${B}/v1/qa/ask`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ question: '趋势的高低点怎么看', idempotencyKey: 'e2e-hit-000001' }) })
const hitErr = await j(r)
if (r.status !== 503 || hitErr.error.code !== 'model_not_configured') fail('qa-hit', r, hitErr)
console.log('11b 命中未配模型:', r.status, hitErr.error.code)

// 11c. 幂等重放
r = await fetch(`${B}/v1/qa/ask`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ question: '量子力学的波函数是什么', idempotencyKey: 'e2e-miss-000001' }) })
const replay = await j(r)
if (replay.requestId !== miss.requestId) fail('qa-replay', r, replay)
console.log('11c 幂等重放: requestId 一致 ✓')

// 12. 刷新轮换 + 登出
r = await fetch(`${B}/v1/auth/refresh`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-device-id': grant.deviceId }, body: JSON.stringify({ refreshToken: grant.refreshToken }) })
const refreshed = (await j(r)).grant
if (!r.ok || refreshed.accessToken === grant.accessToken) fail('refresh', r, refreshed)
r = await fetch(`${B}/v1/auth/revoke`, { method: 'POST', headers: { authorization: `Bearer ${refreshed.accessToken}`, 'x-device-id': refreshed.deviceId } })
if (!r.ok) fail('revoke', r, await r.json())
r = await fetch(`${B}/v1/catalog/courses`, { headers: { authorization: `Bearer ${refreshed.accessToken}`, 'x-device-id': refreshed.deviceId } })
const afterRevoke = await j(r)
if (r.status !== 401) fail('revoke-check', r, afterRevoke)
console.log('12 刷新+登出: 旧令牌已失效 ✓ (HTTP', r.status + ')')

console.log('\nE2E 全部通过')
