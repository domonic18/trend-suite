#!/usr/bin/env node
// 测试环境部署烟测（业务闭环）：首屏学员壳 → 打开已发布课程目录的前几节 →
// 真实读到正文与图示（无「读取失败 / 服务内部错误 / 图示当前不可用」，位图出像素）
// → 无控制台错误。部署脚本在网关校验后调用；失败即让部署失败。
// 未登录（设备授权需人工批准）时只验壳体并显式提示跳过业务闭环。
// 环境变量：STAGING_GATE_URL（默认 http://127.0.0.1:8890/）、PLAYWRIGHT_MODULE。
import { existsSync } from 'node:fs'

const MODULE_PATH =
  process.env.PLAYWRIGHT_MODULE ??
  '/opt/homebrew/lib/node_modules/@playwright/test/node_modules/playwright/index.mjs'
const GATE_URL = process.env.STAGING_GATE_URL ?? 'http://127.0.0.1:8890/'
const FAIL_SHOT = '/tmp/coach-staging-smoke-fail.png'
const MAX_SECTIONS = 3
const FORBIDDEN_TEXT = ['读取失败', '服务内部错误', '图示当前不可用']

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
const check = (name, ok) => {
  results.push({ name, ok: Boolean(ok) })
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`)
}

const failShot = async () => {
  await page.screenshot({ path: FAIL_SHOT, fullPage: false }).catch(() => {})
}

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

  const authCardVisible = await page
    .locator('.tc-authCard')
    .first()
    .isVisible()
    .catch(() => false)
  if (authCardVisible) {
    console.log('[SKIP] 测试环境未登录（设备授权待人工批准）：只验壳体，跳过课程/图示业务闭环')
  } else {
    check('已登录并落在课程学习页（.tc-courseBody 可见）', await page.locator('.tc-courseBody').isVisible().catch(() => false))
    check('右侧伴学对话面板可见（.tc-courseChat）', await page.locator('.tc-courseChat').isVisible().catch(() => false))
    check('对话输入框可见（.tc-chatInput）', await page.locator('.tc-chatInput').isVisible().catch(() => false))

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

    const courseButtons = page.locator('.tc-treeCourse')
    await courseButtons.first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {})
    const courseCount = await courseButtons.count()
    check('课程目录有可读课程', courseCount > 0)
    if (courseCount > 0) {
      await courseButtons.first().click()
      const sectionButtons = page.locator('.tc-treeSection')
      await sectionButtons.first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {})
      const sectionTitles = await page.locator('.tc-treeSection .tc-treeSectionTitle').allInnerTexts()
      check('课程目录展开出节', sectionTitles.length > 0)

      const rounds = Math.min(MAX_SECTIONS, sectionTitles.length)
      for (let index = 0; index < rounds; index += 1) {
        const title = sectionTitles[index].trim()
        await page.locator('.tc-treeSection').nth(index).click()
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
