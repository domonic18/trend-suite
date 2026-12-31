import { existsSync, readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(resolve(appRoot, 'package.json'))
const executablePath = process.env.COACH_DESKTOP_EXECUTABLE ?? require('electron')
const runtimeRoot =
  process.env.COACH_DESKTOP_EXECUTABLE === undefined
    ? resolve(appRoot, 'workspace/runtime/node_modules')
    : resolve(dirname(executablePath), '../Resources/runtime/node_modules')
const modulePath =
  process.env.PLAYWRIGHT_MODULE ??
  '/opt/homebrew/lib/node_modules/@playwright/test/node_modules/playwright/index.mjs'
if (!existsSync(modulePath)) throw new Error(`未找到 Playwright：${modulePath}`)
const { _electron: electron } = await import(modulePath)
const marker = resolve(appRoot, 'workspace/startup-error-smoke.failed')
const wrapper = resolve(appRoot, 'workspace/startup-error-smoke-command.sh')
await writeFile(
  wrapper,
  `#!/bin/sh
if [ ! -f "$COACH_ERROR_MARKER" ]; then
  printf '%s\\n' 'fixture startup failure: /?accessToken=fixture-secret' >&2
  : > "$COACH_ERROR_MARKER"
  exit 1
fi
exec "$COACH_ERROR_NODE" "$COACH_ERROR_DSH" "$@"
`,
  { mode: 0o755 },
)
await writeFile(marker, '')
const { rm } = await import('node:fs/promises')
await rm(marker, { force: true })

const dshHome = process.env.COACH_DESKTOP_DSH_HOME ?? resolve(appRoot, 'workspace/dsh-home')
const pidFile = process.env.COACH_DESKTOP_PID_FILE ?? resolve(dshHome, 'desktop-child.pid')
let activePidFile = pidFile
const checks = []
const check = (name, ok) => {
  checks.push({ name, ok })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`)
}
let application
let childPid
let processOutput = ''
const captureOutput = (chunk) => {
  processOutput = `${processOutput}${chunk}`.slice(-16_384)
}
try {
  application = await electron.launch({
    executablePath,
    args: ['.'],
    cwd: appRoot,
    env: {
      ...process.env,
      COACH_DESKTOP_DSH_COMMAND: wrapper,
      COACH_ERROR_MARKER: marker,
      COACH_ERROR_NODE: resolve(runtimeRoot, 'node/bin/node'),
      COACH_ERROR_DSH: resolve(runtimeRoot, '@deepseek-ai/dsh/lib/bin.js'),
    },
    timeout: 90_000,
  })
  application.process().stdout?.on('data', captureOutput)
  application.process().stderr?.on('data', captureOutput)
  if (process.env.COACH_DESKTOP_EXECUTABLE !== undefined && process.env.COACH_DESKTOP_PID_FILE === undefined) {
    const userData = await application.evaluate(({ app }) => app.getPath('userData'))
    activePidFile = resolve(userData, 'dsh-home/desktop-child.pid')
  }
  const errorPage = await application.firstWindow({ timeout: 90_000 })
  await errorPage.locator('#retry').waitFor({ state: 'visible', timeout: 30_000 })
  check('启动失败呈现专用错误界面', (await errorPage.locator('h1').textContent()).includes('暂时未能启动'))
  check(
    '错误页保持沙箱且只暴露桌面桥',
    await errorPage.evaluate(() => typeof process === 'undefined' && typeof window.coachDesktop?.retry === 'function'),
  )
  await errorPage.locator('details').click()
  const diagnostic = await errorPage.locator('#diagnostic-text').textContent()
  check('诊断保留失败原因', diagnostic.includes('fixture startup failure'))
  check('诊断不泄露启动令牌', !diagnostic.includes('fixture-secret') && diagnostic.includes('<redacted>'))
  await errorPage.locator('#copy').click()
  check('复制诊断使用脱敏文本', !(await application.evaluate(({ clipboard }) => clipboard.readText())).includes('fixture-secret'))
  await errorPage.screenshot({ path: resolve(appRoot, 'workspace/startup-error-smoke.png') })

  const studentWindow = application.waitForEvent('window', { timeout: 90_000 })
  await errorPage.locator('#retry').click()
  const studentPage = await studentWindow
  await studentPage.locator('.tc-root').waitFor({ state: 'visible', timeout: 60_000 })
  check('重试后正常加载学员插件', await studentPage.locator('.tc-root').isVisible())
  childPid = Number(readFileSync(activePidFile, 'utf8'))
  check('重试后登记 DSH 子进程', Number.isInteger(childPid) && childPid > 0)
} catch (error) {
  console.error(processOutput.replace(/([?&](?:token|accessToken|refreshToken)=)[^&\s]+/gi, '$1<redacted>'))
  throw error
} finally {
  if (application !== undefined) await application.close()
  await rm(marker, { force: true })
  await rm(wrapper, { force: true })
}
check('退出后清理 PID 文件', !existsSync(activePidFile))
const failed = checks.filter((item) => !item.ok)
if (failed.length > 0) throw new Error(`${failed.length} 项启动错误烟测失败`)
console.log(`启动错误烟测完成：${checks.length}/${checks.length} 通过`)
