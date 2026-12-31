import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(resolve(appRoot, 'package.json'))
const executablePath = process.env.COACH_DESKTOP_EXECUTABLE ?? require('electron')
const modulePath =
  process.env.PLAYWRIGHT_MODULE ??
  '/opt/homebrew/lib/node_modules/@playwright/test/node_modules/playwright/index.mjs'
if (!existsSync(modulePath)) throw new Error(`未找到 Playwright：${modulePath}`)
const { _electron: electron } = await import(modulePath)

let application
const checks = []
const check = (name, ok) => {
  checks.push({ name, ok })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`)
}
const dshHome = process.env.COACH_DESKTOP_DSH_HOME ?? resolve(appRoot, 'workspace/dsh-home')
const pidFile = process.env.COACH_DESKTOP_PID_FILE ?? resolve(dshHome, 'desktop-child.pid')
let activePidFile = pidFile
const username = process.env.COACH_DESKTOP_SMOKE_USERNAME ?? ''
const password = process.env.COACH_DESKTOP_SMOKE_PASSWORD ?? ''
let childPid

try {
  application = await electron.launch({
    executablePath,
    args: ['.'],
    cwd: appRoot,
    env: { ...process.env },
    timeout: 90_000,
  })
  if (process.env.COACH_DESKTOP_EXECUTABLE !== undefined && process.env.COACH_DESKTOP_PID_FILE === undefined) {
    const userData = await application.evaluate(({ app }) => app.getPath('userData'))
    activePidFile = resolve(userData, 'dsh-home/desktop-child.pid')
  }
  const page = await application.firstWindow({ timeout: 90_000 })
  await page.locator('.tc-root').waitFor({ state: 'visible', timeout: 60_000 })
  check('Electron 窗口加载学员插件', await page.locator('.tc-root').isVisible())
  check('无 DSH 通用侧栏', (await page.locator('[data-sidebar-scrollport]').count()) === 0)
  const landing = page.locator('.tc-welcome, .tc-loginCard, .tc-courseCards').first()
  await landing.waitFor({ state: 'visible', timeout: 15_000 })
  check('落在启动页 / 登录页 / 课程列表之一', await landing.isVisible())
  if (await page.locator('.tc-welcomeGo').isVisible().catch(() => false)) {
    await page.locator('.tc-welcomeGo').click()
    await page.locator('.tc-authForm').waitFor({ state: 'visible', timeout: 10_000 })
    check('启动页可进入用户名口令登录', await page.locator('.tc-authForm').isVisible())
  }
  if (username !== '' && password !== '' && (await page.locator('.tc-authForm').isVisible().catch(() => false))) {
    await page.locator('input[name="username"]').fill(username)
    await page.locator('input[name="password"]').fill(password)
    await page.locator('.tc-authSubmit').click()
    await page.locator('.tc-courseCards, .tc-lockedPill, .tc-authForm .tc-errorPanel').first().waitFor({
      state: 'visible',
      timeout: 30_000,
    })
    check('演示账号登录进入课程列表', await page.locator('.tc-courseCards').isVisible())
    const firstCourse = page.locator('.tc-courseCard').first()
    await firstCourse.click()
    await page.locator('.tc-courseRead .tc-courseTitle').waitFor({ state: 'visible', timeout: 30_000 })
    check('课程阅读区在桌面窗口呈现', await page.locator('.tc-courseRead').isVisible())
    check('伴学对话面板在桌面窗口呈现', await page.locator('.tc-courseChat').isVisible())
    check('课程目录可切节', (await page.locator('.tc-tocSec').count()) > 0)
    check('课程页无读取错误', (await page.locator('.tc-courseRead .tc-errorPanel').count()) === 0)
  }
  childPid = Number(readFileSync(activePidFile, 'utf8'))
  check('DSH 子进程已登记', Number.isInteger(childPid) && childPid > 0)
  await page.screenshot({ path: resolve(appRoot, 'workspace/desktop-smoke.png') })
} finally {
  if (application !== undefined) await application.close()
}

if (childPid !== undefined) {
  let alive = true
  for (let index = 0; index < 30 && alive; index += 1) {
    try {
      process.kill(childPid, 0)
      await new Promise((resolve) => setTimeout(resolve, 100))
    } catch {
      alive = false
    }
  }
  check('关闭窗口后 DSH 子进程退出', !alive)
}
check('退出后清理 PID 文件', !existsSync(activePidFile))
const failed = checks.filter((item) => !item.ok)
if (failed.length > 0) throw new Error(`${failed.length} 项桌面烟测失败`)
console.log(`桌面烟测完成：${checks.length}/${checks.length} 通过`)
