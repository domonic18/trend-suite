#!/usr/bin/env node
// 测试环境部署烟测（业务闭环）：首屏学员壳 → 启动页 / 登录注册 →（登录后）我的课程 → 进课 →
// 目录侧栏切节 → 真实读到正文与图示（无「读取失败 / 服务内部错误 / 图示当前不可用」，位图出像素）
// → 对话栏拖宽 / 折叠重开 → 面包屑回课程列表 → 无控制台错误。部署脚本在网关校验后调用；失败即让部署失败。
// 登录态：测试环境里已登录过（grant 留在本机凭据库）时直接跑课程闭环；未登录时先验启动页与登录页，
// 给了烟测账号（STAGING_SMOKE_USERNAME / STAGING_SMOKE_PASSWORD）就登录后继续，否则显式 [SKIP] 课程闭环。
// 环境变量：STAGING_GATE_URL（默认 http://127.0.0.1:8890/）、PLAYWRIGHT_MODULE、
//          STAGING_SMOKE_USERNAME、STAGING_SMOKE_PASSWORD。
import { existsSync } from 'node:fs'

const MODULE_PATH =
  process.env.PLAYWRIGHT_MODULE ??
  '/opt/homebrew/lib/node_modules/@playwright/test/node_modules/playwright/index.mjs'
const GATE_URL = process.env.STAGING_GATE_URL ?? 'http://127.0.0.1:8890/'
const FAIL_SHOT = '/tmp/coach-staging-smoke-fail.png'
const MAX_SECTIONS = 3
const FORBIDDEN_TEXT = ['读取失败', '服务内部错误', '图示当前不可用']
const SMOKE_USERNAME = process.env.STAGING_SMOKE_USERNAME ?? ''
const SMOKE_PASSWORD = process.env.STAGING_SMOKE_PASSWORD ?? ''
/** 两张居中卡片都带 aria-label，按结构区分：登录卡有表单，未开通提示卡有账号胶囊。 */
const LOGIN_CARD = '.tc-loginCard:has(.tc-authForm)'
const LOCKED_CARD = '.tc-loginCard:has(.tc-lockedPill)'

if (!existsSync(MODULE_PATH)) {
  console.log(`[SKIP] 未找到 Playwright（${MODULE_PATH}），跳过浏览器烟测`)
  process.exit(0)
}

const { chromium } = await import(MODULE_PATH)
const browser = await chromium.launch({ headless: true })
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
const page = await ctx.newPage()
const consoleErrors = []
page.on('console', (message) => {
  if (message.type() === 'error') consoleErrors.push(message.text().slice(0, 300))
})
page.on('pageerror', (error) => consoleErrors.push(`pageerror ${String(error).slice(0, 300)}`))

const results = []
const check = (name, ok, detail = '') => {
  results.push({ name, ok: Boolean(ok) })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || detail === '' ? '' : `（${detail}）`}`)
}
const visible = (selector, timeout = 15000) =>
  page
    .locator(selector)
    .first()
    .waitFor({ state: 'visible', timeout })
    .then(() => true)
    .catch(() => false)

const failShot = async () => {
  await page.screenshot({ path: FAIL_SHOT, fullPage: false }).catch(() => {})
}

/** 未登录入口页（启动页 / 登录卡）与课程列表，谁先出现算谁。 */
async function landingState() {
  await page
    .locator('.tc-welcome, .tc-loginCard, .tc-courseCards')
    .first()
    .waitFor({ state: 'visible', timeout: 30000 })
    .catch(() => {})
  if (await page.locator('.tc-courseCards').first().isVisible().catch(() => false)) return 'courses'
  if (await page.locator('.tc-welcome').first().isVisible().catch(() => false)) return 'welcome'
  if (await page.locator(LOCKED_CARD).first().isVisible().catch(() => false)) return 'locked'
  if (await page.locator('.tc-loginCard').first().isVisible().catch(() => false)) return 'login'
  return 'unknown'
}

/** 提交登录后等结果：课程列表 / 未开通提示 / 仍停在登录卡（口令不对等）。 */
async function signIn(username, password) {
  await page.locator('input[name="username"]').fill(username)
  await page.locator('input[name="password"]').fill(password)
  await page.locator('button.tc-authSubmit').click()
  await page
    .locator(`.tc-courseCard, ${LOCKED_CARD}, ${LOGIN_CARD} .tc-errorPanel`)
    .first()
    .waitFor({ state: 'visible', timeout: 30000 })
    .catch(() => {})
  return landingState()
}

let signedIn = false

try {
  await page.goto(GATE_URL, { waitUntil: 'domcontentloaded', timeout: 30000 })
  await page.waitForTimeout(4000)

  const root = page.locator('.tc-root')
  await root.waitFor({ state: 'visible', timeout: 20000 }).catch(() => {})
  check('首屏学员壳（.tc-root 可见）', await root.isVisible().catch(() => false))
  check('无 DSH 通用侧栏', (await page.locator('[data-sidebar-scrollport]').count()) === 0)
  check(
    '无 Preview Notice 继续按钮',
    (await page.getByRole('button', { name: /^(继续|Continue)$/ }).count()) === 0,
  )
  check(
    '无 DSH 侧栏「新会话」按钮',
    (await page.getByRole('button', { name: /^(新会话|New session|New chat)$/ }).count()) === 0,
  )

  // 外观钮：图标即当前模式，点开三选一菜单、当前项打勾；换一项后标题随之变化，最后还原（偏好落在 DSH profile，是持久的）。
  const appearanceButton = page.locator('.tc-appearance').first()
  await appearanceButton.waitFor({ state: 'visible', timeout: 10000 }).catch(() => {})
  const appearanceTitle = async () => (await appearanceButton.getAttribute('title').catch(() => '')) ?? ''
  const appearanceBefore = await appearanceTitle()
  check('头部外观图标钮可见（.tc-appearance）', appearanceBefore !== '')
  if (appearanceBefore !== '') {
    await appearanceButton.click()
    const menuVisible = await page.locator('.tc-appearanceMenu').first().isVisible().catch(() => false)
    const optionCount = await page.locator('.tc-appearanceMenu [role="menuitemradio"]').count()
    check('点开外观三选一菜单', menuVisible && optionCount === 3, `可见 ${menuVisible} / 选项 ${optionCount}`)
    const checked = page.locator('.tc-appearanceMenu [role="menuitemradio"][aria-checked="true"]')
    const checkedCount = await checked.count()
    const checkedLabel = (await checked.first().innerText().catch(() => '')).trim()
    check('外观菜单只有当前项打勾', checkedCount === 1, `打勾 ${checkedCount} 项`)
    check('打勾项与图标钮标题（当前模式）一致', checkedLabel !== '' && appearanceBefore.endsWith(checkedLabel), `${appearanceBefore} / ${checkedLabel}`)
    const other = page.locator('.tc-appearanceMenu [role="menuitemradio"][aria-checked="false"]').first()
    const otherLabel = (await other.innerText().catch(() => '')).trim()
    if (otherLabel !== '') {
      await other.click()
      await page.waitForTimeout(500)
      const titleAfter = await appearanceTitle()
      check('选另一项后菜单收起、图标钮标题随之变化', (await page.locator('.tc-appearanceMenu').count()) === 0 && titleAfter.endsWith(otherLabel), titleAfter)
      await appearanceButton.click()
      await page.locator('.tc-appearanceMenu [role="menuitemradio"]', { hasText: checkedLabel }).first().click()
      await page.waitForTimeout(300)
      check('外观还原为烟测前的模式', (await appearanceTitle()) === appearanceBefore)
    }
  }

  let state = await landingState()
  const canSignIn = SMOKE_USERNAME !== '' && SMOKE_PASSWORD !== ''

  if (state === 'welcome' || state === 'login') {
    if (state === 'welcome') {
      check('未登录首屏落启动页（趋势交易理论导览）', (await page.locator('.tc-welcomeTitle').first().innerText().catch(() => '')) === '趋势交易理论')
      check('启动页不出现课程与账号钮', (await page.locator('.tc-courseCards, .tc-courseCard, .tc-account').count()) === 0)
      await page.locator('.tc-welcomeGo').click()
      check('点「开始学习」进登录页', await visible(LOGIN_CARD))
    }
    check('登录页是用户名 + 口令表单（登录 / 注册页签）', (await page.locator('.tc-authTab').count()) === 2 && (await page.locator('.tc-loginCard input[name="username"], .tc-loginCard input[name="password"]').count()) === 2)
    check('登录页没有二维码 / 设备码', (await page.locator('.tc-loginCard img, .tc-loginCard canvas').count()) === 0)
    check('登录页不出现课程内容', (await page.locator('.tc-courseCards, .tc-courseCard').count()) === 0)
    if (canSignIn) {
      state = await signIn(SMOKE_USERNAME, SMOKE_PASSWORD)
      check('烟测账号登录成功', state === 'courses' || state === 'locked', `落在 ${state}`)
    }
  }
  if (state === 'locked') {
    check('未开通只显示提示、不展示课程', (await page.locator(LOCKED_CARD).first().innerText().catch(() => '')).includes('请联系管理员') && (await page.locator('.tc-courseCards, .tc-courseCard').count()) === 0)
  }
  signedIn = state === 'courses'

  if (!signedIn) {
    const reason = state === 'locked'
      ? '当前账号未开通课程权限，只验未开通提示'
      : canSignIn
        ? `烟测账号登录后落在 ${state}`
        : '测试环境未登录且未提供烟测账号（STAGING_SMOKE_USERNAME / STAGING_SMOKE_PASSWORD）'
    console.log(`[SKIP] ${reason}：跳过课程 / 图示业务闭环`)
    // 过期 grant 触发的 401 / 403 资源报错是「回登录页」这条路径的正常副产物。
    for (let index = consoleErrors.length - 1; index >= 0; index -= 1) {
      if (/status of (401|403)/.test(consoleErrors[index] ?? '')) consoleErrors.splice(index, 1)
    }
  } else {
    check('已登录并落在课程列表（.tc-courseCards 可见）', await visible('.tc-courseCards'))
    check('左列功能菜单栏可见（.tc-menuRail）', await visible('.tc-menuRail'))
    const cards = page.locator('.tc-courseCard')
    await cards.first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {})
    const courseCount = await cards.count()
    check('课程列表有可读课程', courseCount > 0)

    const accountChip = page.locator('.tc-account').first()
    await accountChip.waitFor({ state: 'visible', timeout: 10000 }).catch(() => {})
    check('头部账号芯片可见（.tc-account）', await accountChip.isVisible().catch(() => false))
    const accountName = (await page.locator('.tc-accountName').first().innerText().catch(() => '')).trim()
    check('账号芯片显示当前学员昵称', accountName.length > 0)
    if (accountName.length > 0) {
      await accountChip.click()
      check('点开账号菜单（.tc-accountMenu）', await page.locator('.tc-accountMenu').first().isVisible().catch(() => false))
      await page.keyboard.press('Escape')
      await page.waitForTimeout(300)
      check('Escape 关闭账号菜单', (await page.locator('.tc-accountMenu').count()) === 0)
    }

    if (courseCount > 0) {
      await cards.first().click()
      await page.locator('.tc-courseBody').waitFor({ state: 'visible', timeout: 20000 }).catch(() => {})
      check('点卡进课程页（.tc-courseBody 可见）', await page.locator('.tc-courseBody').isVisible().catch(() => false))
      check('阅读区可见（.tc-courseRead）', await visible('.tc-courseRead'))
      check('右侧伴学对话面板可见（.tc-courseChat）', await visible('.tc-courseChat'))
      check('对话输入框可见（.tc-chatInput）', await visible('.tc-chatInput'))
      // 会话列表：点当前会话标题开会话列表 → 点「新对话」收起列表并落到空的新对话。
      const sessionCur = page.locator('.tc-chatSessionCur').first()
      await sessionCur.waitFor({ state: 'visible', timeout: 10000 }).catch(() => {})
      if (await sessionCur.isVisible().catch(() => false)) {
        await sessionCur.click()
        check('点会话标题打开会话列表（.tc-chatHistoryPop）', await visible('.tc-chatHistoryPop', 5000))
        check(
          '会话列表有「新对话」入口',
          await page.locator('.tc-chatHistoryPop .tc-chatNew').first().isVisible().catch(() => false),
        )
        await page.locator('.tc-chatHistoryPop .tc-chatNew').first().click()
        await page.waitForTimeout(300)
        check(
          '点「新对话」收起列表并落到空的新对话',
          (await page.locator('.tc-chatHistoryPop').count()) === 0 &&
            (await page.locator('.tc-chatEmpty').first().isVisible().catch(() => false)),
        )
        check('会话标题变为「新对话」', (await sessionCur.innerText().catch(() => '')).trim() === '新对话')
      } else {
        check('课程页有会话切换器（.tc-chatSessionCur）', false)
      }
      if (!(await visible('.tc-courseToc', 5000))) await page.locator('.tc-tocToggle').click()
      check('课程目录在阅读区左侧独立呈现（.tc-courseToc）', await visible('.tc-courseToc'))
      await page.locator('.tc-tocCollapse').click()
      check('栏内按钮收起课程目录', !(await page.locator('.tc-courseToc').first().isVisible().catch(() => true)))
      await page.locator('.tc-tocToggle').click()
      check('头部「目录」按钮重新展开侧栏', await visible('.tc-courseToc', 5000))

      const sectionButtons = page.locator('.tc-tocSec')
      await sectionButtons.first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {})
      const sectionTitles = await page.locator('.tc-tocSec .tc-tocTitle').allInnerTexts()
      check('目录侧栏列出课程章节', sectionTitles.length > 0)

      const rounds = Math.min(MAX_SECTIONS, sectionTitles.length)
      for (let index = 0; index < rounds; index += 1) {
        const title = sectionTitles[index].trim()
        await sectionButtons.nth(index).click()
        await page
          .waitForFunction(
            (expected) => {
              const heading = document.querySelector('.tc-courseRead .tc-courseTitle')
              const loading = document.querySelector('.tc-courseRead .tc-loading')
              return (
                heading !== null &&
                loading === null &&
                (heading.textContent ?? '').includes(expected)
              )
            },
            title,
            { timeout: 20000 },
          )
          .catch(() => {})
        const heading = await page.locator('.tc-courseRead .tc-courseTitle').innerText().catch(() => '')
        check(`第 ${index + 1} 节「${title}」正文已读入`, heading.includes(title))

        const readText = await page.locator('.tc-courseRead').innerText().catch(() => '')
        for (const forbidden of FORBIDDEN_TEXT) {
          check(`第 ${index + 1} 节无「${forbidden}」`, !readText.includes(forbidden))
        }
        check(`第 ${index + 1} 节无错误面板`, (await page.locator('.tc-courseRead .tc-errorPanel').count()) === 0)

        const imgCount = await page.locator('.tc-courseRead .tc-figure img').count()
        const svgCount = await page.locator('.tc-courseRead .tc-figureSvg svg').count()
        let imagesOk = true
        for (let imageIndex = 0; imageIndex < imgCount; imageIndex += 1) {
          const image = page.locator('.tc-courseRead .tc-figure img').nth(imageIndex)
          await image.scrollIntoViewIfNeeded().catch(() => {})
          const loaded = await page
            .waitForFunction(
              (img) => img.complete && img.naturalWidth > 0,
              await image.elementHandle(),
              { timeout: 15000 },
            )
            .then(() => true)
            .catch(() => false)
          if (!loaded) {
            imagesOk = false
            console.log(`  位图未出像素：${await image.getAttribute('src')}`)
          }
        }
        check(`第 ${index + 1} 节图示可渲染（位图 ${imgCount} / 矢量 ${svgCount}）`, imagesOk)
      }

      // 对话栏：拖边调宽 → 头部按钮收起 → 缘边图标重开
      const chatWidth = async () => Math.round((await page.locator('.tc-courseChat').first().boundingBox())?.width ?? 0)
      const widthBefore = await chatWidth()
      const resizer = await page.locator('.tc-resizerChat').boundingBox()
      if (resizer !== null) {
        const x = resizer.x + resizer.width / 2
        const y = resizer.y + resizer.height / 2
        await page.mouse.move(x, y)
        await page.mouse.down()
        await page.mouse.move(x - 60, y, { steps: 4 })
        await page.mouse.up()
        await page.waitForTimeout(400)
        const widthAfter = await chatWidth()
        check('拖动对话栏边缘可调宽', widthAfter > widthBefore + 30, `${widthBefore} → ${widthAfter}`)
      } else {
        check('桌面宽度下有对话栏分隔条', false)
      }
      await page.locator('.tc-chatToggle').click()
      await page.locator('.tc-courseChat').first().waitFor({ state: 'hidden', timeout: 10000 }).catch(() => {})
      check('头部按钮收起对话栏', !(await page.locator('.tc-courseChat').first().isVisible().catch(() => true)))
      check('收起后缘边出现重开图标（.tc-reopenChat）', await visible('.tc-reopenChat', 5000))
      await page.locator('.tc-reopenChat').click()
      check('点重开图标恢复对话栏', await visible('.tc-courseChat', 10000))

      await page.locator('.tc-crumbLink').first().click()
      check('面包屑「我的课程」回课程列表', await visible('.tc-courseCards'))
    }
  }

  for (const error of consoleErrors.slice(0, 5)) console.log(`  console error: ${error}`)
  check('无控制台错误', consoleErrors.length === 0)
} catch (error) {
  check(`烟测异常：${String(error).slice(0, 200)}`, false)
}

const failed = results.filter((result) => !result.ok)
if (failed.length > 0) await failShot()
await browser.close()

if (failed.length > 0) {
  console.log(`FAILED ${failed.length}/${results.length}：${failed.map((item) => item.name).join('；')}`)
  console.log(`失败截图：${FAIL_SHOT}`)
  process.exit(1)
}
console.log(`OK ${results.length} 项全部通过`)
