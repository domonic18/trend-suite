import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const modulePath =
  process.env.PLAYWRIGHT_MODULE ??
  '/opt/homebrew/lib/node_modules/@playwright/test/node_modules/playwright/index.mjs'
if (!existsSync(modulePath)) throw new Error(`未找到 Playwright：${modulePath}`)
const { chromium } = await import(modulePath)
const workspace = resolve(appRoot, 'workspace/icon-build')
const iconset = resolve(workspace, 'icon.iconset')
rmSync(workspace, { recursive: true, force: true })
mkdirSync(iconset, { recursive: true })
const master = resolve(workspace, 'icon-1024.png')
const browser = await chromium.launch({ headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1024, height: 1024 } })
  await page.goto(pathToFileURL(resolve(appRoot, 'assets/icon.svg')).href)
  await page.locator('svg').screenshot({ path: master, omitBackground: true })
} finally {
  await browser.close()
}
copyFileSync(master, resolve(appRoot, 'assets/icon.png'))
for (const size of [16, 32, 128, 256, 512]) {
  for (const scale of [1, 2]) {
    const pixels = size * scale
    const name = scale === 1 ? `icon_${size}x${size}.png` : `icon_${size}x${size}@2x.png`
    execFileSync('sips', ['-z', String(pixels), String(pixels), master, '--out', resolve(iconset, name)], {
      stdio: 'ignore',
    })
  }
}
execFileSync('iconutil', ['-c', 'icns', iconset, '-o', resolve(appRoot, 'assets/icon.icns')], {
  stdio: 'inherit',
})
console.log('已生成 assets/icon.png 与 assets/icon.icns')
