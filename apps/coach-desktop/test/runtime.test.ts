import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import test from 'node:test'
import { dshArguments, redactDshOutput, tokenUrlFromOutput } from '../src/dsh.js'
import { desktopRuntime } from '../src/runtime.js'
import { startupErrorView } from '../src/startup.js'

test('DSH 启动参数只监听回环随机端口并应用学员壳 patch', () => {
  assert.deepEqual(dshArguments('coach-desktop', '/tmp/student.patch.yml'), [
    '--profile',
    'coach-desktop',
    '--patch',
    '/tmp/student.patch.yml',
    '--no-open',
    '--host',
    '127.0.0.1',
    '--port',
    '0',
  ])
})

test('只接受带回环 token 的 DSH URL，其他输出不误判', () => {
  assert.equal(
    tokenUrlFromOutput('noise\ndsh web: http://127.0.0.1:3946/?token=abc_DEF-123\n'),
    'http://127.0.0.1:3946/?token=abc_DEF-123',
  )
  assert.equal(tokenUrlFromOutput('http://example.com/?token=abc'), null)
  assert.equal(tokenUrlFromOutput('http://127.0.0.1:3946/'), null)
  assert.equal(tokenUrlFromOutput('http://127.0.0.1:3946/?token=bad.token'), null)
})

test('启动错误中的令牌与其他授权参数不会进入日志', () => {
  const text = 'failed http://127.0.0.1:3946/?token=secret&accessToken=also-secret'
  const redacted = redactDshOutput(text)
  assert.ok(!redacted.includes('secret'))
  assert.ok(redacted.includes('<redacted>'))
})

test('启动错误诊断隐藏授权参数与用户目录', () => {
  const view = startupErrorView(
    new Error('无法读取 /Users/example/Library/TrendCoach；http://127.0.0.1:3946/?token=private-token'),
    '/Users/example',
  )
  assert.ok(view.diagnostic.includes('~/Library/TrendCoach'))
  assert.ok(!view.diagnostic.includes('/Users/example'))
  assert.ok(!view.diagnostic.includes('private-token'))
  assert.ok(view.diagnostic.includes('<redacted>'))
})

test('非 Error 启动失败也会转为可展示诊断', () => {
  assert.deepEqual(startupErrorView('profile unavailable'), { diagnostic: 'profile unavailable' })
})

test('默认运行时与用户日常 DSH 隔离，云端配置可由环境覆盖', () => {
  const appRoot = resolve('/tmp/coach-desktop')
  const runtime = desktopRuntime({
    appRoot,
    env: { COACH_DESKTOP_CLOUD_URL: 'http://127.0.0.1:8789' },
  })
  assert.equal(runtime.profile, 'coach-desktop')
  assert.equal(runtime.home, resolve(appRoot, 'workspace/dsh-home'))
  assert.equal(runtime.cloudBaseUrl, 'http://127.0.0.1:8789')
  assert.ok(runtime.patchFile.endsWith('student-shell.patch.yml'))
  assert.ok(runtime.pidFile.startsWith(appRoot))
  const custom = desktopRuntime({ appRoot, env: { COACH_DESKTOP_DSH_HOME: '/tmp/coach-fixture-home' } })
  assert.equal(custom.pidFile, resolve('/tmp/coach-fixture-home/desktop-child.pid'))
})

test('正式运行时从解包资源取 Node 与 DSH，数据落应用用户目录', () => {
  const runtime = desktopRuntime({
    appRoot: '/unused',
    packaged: { resourcesPath: '/Applications/TrendCoach.app/Contents/Resources', userData: '/tmp/coach-user' },
  })
  assert.ok(runtime.command.includes('runtime/node_modules/node/bin/node'))
  assert.ok(runtime.commandArgs[0]?.includes('runtime/node_modules/@deepseek-ai/dsh'))
  assert.equal(runtime.home, resolve('/tmp/coach-user/dsh-home'))
  assert.ok(runtime.profileTemplate?.endsWith('coach-profile'))
})
