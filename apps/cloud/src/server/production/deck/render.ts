import 'server-only'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, type Browser, type Page } from 'playwright-core'
import { getEnv } from '@/env'
import { assembleDeckDoc, type DeckStock } from '@/server/content/deck/assemble'
import { deckKit } from '@/server/content/deck/kit'
import { formatDeckDiag, type DeckDiag } from './diag'

/**
 * 页版车道的「眼睛」（arch/05 §6.2）：用与学员端同一条装配路径出来的整页，在真实
 * Chromium 里渲染、截图、量版面——作者看到的与学员看到的是同一份。
 * 浏览器是 worker 进程内的单例（每次 look 只开新 context，不重开浏览器）；
 * 整页经 setContent 注入，不落任何临时文件。
 */

export type DeckShot = { mime: string; /** base64 */ data: string }

export type DeckLookInput = {
  doc: string
  theme?: 'light' | 'dark' | undefined
  size?: 'wide' | 'narrow' | undefined
  /** 只看某一页 / 某个组件（CSS 选择器，配 nth 取第几个，0 起）。 */
  selector?: string | undefined
  nth?: number | undefined
  action?: DeckLookAction | undefined
  /** 只看第几段到第几段（1 起），如 [3,4]。 */
  screens?: number[] | undefined
}

export type DeckLookAction =
  | { type: 'reveal-all' }
  | { type: 'scrub'; to: 'next' | 'end' }
  | { type: 'answer'; option: number }
  | { type: 'open' }

const SIZES = { wide: { width: 1100, height: 900 }, narrow: { width: 390, height: 844 } }
const MAX_IMAGES = 12
const DIAG_FILE = join(process.cwd(), 'src', 'server', 'production', 'deck', 'look-diag.js')

let diagSource: string | null = null
function diagJs(): string {
  diagSource ??= readFileSync(DIAG_FILE, 'utf8')
  return diagSource
}

let browserPromise: Promise<Browser> | null = null

/**
 * 浏览器可执行文件：DECK_BROWSER_PATH 优先；未配置时按运行镜像（Alpine chromium 包）
 * 的常见安装位置找，都没有就交给 playwright-core 自己的浏览器注册表（本机开发）。
 */
function browserPathOf(): string | undefined {
  const configured = getEnv().DECK_BROWSER_PATH
  if (configured) return configured
  for (const candidate of ['/usr/bin/chromium-browser', '/usr/bin/chromium', '/usr/bin/chromium-headless-shell']) {
    if (existsSync(candidate)) return candidate
  }
  return undefined
}

async function browser(): Promise<Browser> {
  browserPromise ??= (async () => {
    const path = browserPathOf()
    return chromium.launch({
      ...(path ? { executablePath: path } : {}),
      // 容器里 worker 以 node 用户跑、/dev/shm 很小：不加这两个参数 Chromium 起不来。
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
    })
  })()
  return browserPromise
}

export async function closeDeckBrowser(): Promise<void> {
  if (!browserPromise) return
  const pending = browserPromise
  browserPromise = null
  await (await pending).close().catch(() => undefined)
}

const JPEG = 'image/jpeg'
const toShot = (buf: Buffer): DeckShot => ({ mime: JPEG, data: buf.toString('base64') })

async function openDoc(doc: string, viewport: { width: number; height: number }) {
  const instance = await browser()
  const context = await instance.newContext({
    viewport,
    deviceScaleFactor: 1,
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    reducedMotion: 'reduce',
  })
  const page = await context.newPage()
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text().slice(0, 300))
  })
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message.slice(0, 300)}`))
  await page.setContent(doc, { waitUntil: 'load' })
  await settle(page)
  return { context, page, errors }
}

const settle = (page: Page): Promise<unknown> =>
  page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 60)))))

function planSlices(bounds: readonly (readonly number[])[], docH: number, maxH: number): [number, number][] {
  const cuts = [0]
  let cur = 0
  for (const [a, b] of bounds) {
    if (b === undefined || a === undefined || b <= cur || b - cur <= maxH) continue
    if (a - cur > maxH * 0.35) {
      cuts.push(a)
      cur = a
    } else {
      cuts.push(cur + maxH)
      cur += maxH
    }
    while (b - cur > maxH) {
      cuts.push(cur + maxH)
      cur += maxH
    }
  }
  cuts.push(Math.max(docH, cur))
  return cuts.slice(0, -1).map((cut, index) => [cut, cuts[index + 1]!] as [number, number])
}

const descOf = (cls: unknown): string =>
  typeof cls === 'string' && cls.trim() ? `.${cls.trim().split(/\s+/)[0]}` : '元素'

async function applyAction(page: Page, selector: string | undefined, action: DeckLookAction | undefined, nth = 0): Promise<string> {
  if (!action) return ''
  if (action.type === 'reveal-all') {
    await page.evaluate(() => {
      document.querySelectorAll('details').forEach((d) => {
        d.open = true
      })
      document.querySelectorAll('.k-replay').forEach((r) => {
        const a = r.querySelector('.k-stop a')
        if (a instanceof HTMLElement) a.click()
      })
    })
    await settle(page)
    return '展开全部（揭示全开、回放拉到结尾）'
  }
  if (!selector) return ''
  const target = page.locator(selector).nth(nth)
  if ((await target.count()) === 0) return `（没找到 ${selector}）`
  const what = descOf(await target.evaluate((el) => el.className))
  if (action.type === 'scrub') {
    const isReplay = await target.evaluate((el) => el.classList.contains('k-replay'))
    const replay = isReplay ? target : target.locator('.k-replay').first()
    if ((await replay.count()) === 0) return `（${selector} 里没有回放组件）`
    if (action.to === 'end') {
      await replay.evaluate((r) => {
        const a = r.querySelector('.k-stop a')
        if (a instanceof HTMLElement) a.click()
      })
    } else {
      await replay.evaluate((r) => {
        const b = r.querySelector('.k-stop .k-opt')
        if (b instanceof HTMLElement) b.click()
      })
      await replay.locator('input.k-scrub').evaluate((input) => {
        const el = input as HTMLInputElement
        el.value = el.max
        el.dispatchEvent(new Event('input', { bubbles: true }))
      })
    }
    await settle(page)
    return `${what}：${action.to === 'end' ? '拉到结尾' : '答掉当前这题、走到下一个判断点'}`
  }
  if (action.type === 'answer') {
    const opts = target.locator('.k-opt')
    const count = await opts.count()
    if (count === 0) return `（${selector} 里没有可点的选项）`
    const index = Math.min(Math.max(0, action.option), count - 1)
    await opts.nth(index).click()
    await settle(page)
    return `${what}：点了第 ${index + 1} 个选项`
  }
  if (action.type === 'open') {
    await target.evaluate((el) => {
      if (el.tagName === 'DETAILS') (el as HTMLDetailsElement).open = true
      else if (el instanceof HTMLElement) el.click()
    })
    await settle(page)
    return `${what}：打开`
  }
  return ''
}

export type DeckLookResult = { text: string; images: DeckShot[]; diag: DeckDiag | null }

/** 亲眼看渲染结果：截图 + 版面粗查。 */
export async function lookDeck(input: DeckLookInput): Promise<DeckLookResult> {
  const theme = input.theme === 'dark' ? 'dark' : 'light'
  const size = input.size === 'narrow' ? 'narrow' : 'wide'
  const vp = SIZES[size]
  const nth = input.nth ?? 0
  const { context, page, errors } = await openDoc(input.doc, vp)
  try {
    await page.evaluate((value) => {
      document.documentElement.dataset.theme = value
    }, theme)
    const acted = await applyAction(page, input.selector, input.action, nth)
    await settle(page)
    const docH = await page.evaluate(() => Math.max(document.documentElement.scrollHeight, document.body.scrollHeight))
    const diag = (await page.evaluate(`(${diagJs()})(${JSON.stringify({ height: vp.height, width: vp.width })})`)) as DeckDiag
    const images: DeckShot[] = []
    let label = ''
    if (input.selector) {
      const target = page.locator(input.selector).nth(nth)
      if ((await target.count()) === 0) {
        return {
          text: `没找到第 ${nth + 1} 个 ${input.selector}。页面上有的组件类名：${diag.sequence.filter((s) => s.includes('.')).slice(0, 20).join(' · ')}`,
          images,
          diag,
        }
      }
      await target.scrollIntoViewIfNeeded()
      const box = await target.boundingBox()
      if (!box) return { text: `${input.selector} 现在不可见（尺寸为 0）`, images, diag }
      await page.setViewportSize({ width: vp.width, height: Math.min(Math.max(vp.height, Math.ceil(box.height) + 80), 4000) })
      await settle(page)
      let box2 = (await target.boundingBox()) ?? box
      const scrollY = await page.evaluate(() => window.scrollY)
      // 术语气泡挂在页面根上，不在术语元素里面——取并集才拍得到
      const popLoc = page.locator('.k-term-pop').first()
      const pop = (await popLoc.count()) > 0 ? await popLoc.boundingBox() : null
      if (pop) {
        box2 = {
          x: 0,
          y: Math.min(box2.y, pop.y),
          width: vp.width,
          height: Math.max(box2.y + box2.height, pop.y + pop.height) - Math.min(box2.y, pop.y),
        }
      }
      const clip = {
        x: 0,
        y: Math.max(0, box2.y + scrollY - 8),
        width: vp.width,
        height: Math.min(Math.ceil(box2.height) + 16, 3800),
      }
      images.push(toShot(await page.screenshot({ clip, type: 'jpeg', quality: 72, fullPage: true })))
      label = descOf(await target.evaluate((el) => el.className))
    } else {
      const maxH = size === 'narrow' ? 1500 : 1000
      const bounds = await page.evaluate(() =>
        [...document.querySelector('.k-body')!.children].map((el) => {
          const r = el.getBoundingClientRect()
          return [r.top + window.scrollY, r.bottom + window.scrollY]
        }).filter(([a, b]) => (b ?? 0) > (a ?? 0)),
      )
      let slices = planSlices(bounds, docH, maxH)
      const total = slices.length
      const screens = input.screens
      if (Array.isArray(screens) && screens.length >= 2) {
        slices = slices.slice(Math.max(0, (screens[0] ?? 1) - 1), screens[1])
      }
      if (slices.length > MAX_IMAGES) slices = slices.slice(0, MAX_IMAGES)
      await page.setViewportSize({ width: vp.width, height: Math.min(Math.max(vp.height, Math.ceil(slices.at(-1)?.[1] ?? 0)), 6000) })
      await settle(page)
      for (const [top, bottom] of slices) {
        images.push(
          toShot(await page.screenshot({ clip: { x: 0, y: top, width: vp.width, height: Math.max(20, bottom - top) }, type: 'jpeg', quality: 70, fullPage: true })),
        )
      }
      const first = Array.isArray(screens) ? (screens[0] ?? 1) : 1
      label = `共 ${total} 段，附图 ${slices.length} 张（第 ${slices.length > 0 ? first : 0}–${first + slices.length - 1} 段，按整块切，不切断卡片）`
    }
    const themeName = theme === 'dark' ? '深色' : '浅色'
    const scope = input.selector
      ? `只看 ${label}${acted ? `（${acted}）` : ''}；附图是这个组件，下面只列报错和版面问题`
      : `${label}${acted ? ` · ${acted}` : ''}`
    const head = `【看图】${themeName} · ${size === 'narrow' ? '窄屏 390px' : `宽屏 ${vp.width}px`} · 页高 ${Math.round(docH)}px（约 ${Math.ceil(docH / vp.height)} 屏）\n${scope}`
    return {
      text: `${head}\n${formatDeckDiag(diag, errors, { brief: Boolean(input.selector), withValues: false })}`,
      images,
      diag,
    }
  } finally {
    await context.close()
  }
}

/** 用套件自己的图表画一段真实行情，给作者「看数据」用。 */
export async function renderDeckChart(input: {
  code: string
  stock: DeckStock
  from?: string | undefined
  to?: string | undefined
  ma?: number[] | undefined
  height?: number | undefined
}): Promise<DeckShot | null> {
  const ma = input.ma && input.ma.length > 0 ? input.ma : [20, 60]
  const kit = deckKit()
  const fragment = `<figure class="k-chart" data-stock="${input.code}" data-ma="${ma.join(',')}" data-height="${input.height ?? 420}"${
    input.from ? ` data-from="${input.from}"` : ''
  }${input.to ? ` data-to="${input.to}"` : ''}><figcaption></figcaption></figure>`
  const assembled = assembleDeckDoc({
    fragment,
    title: input.code,
    eyebrow: '',
    course: '',
    declaration: '',
    kitCss: kit.css,
    kitJs: kit.js,
    stockCodes: [input.code],
    stocks: { [input.code]: input.stock },
    frames: {},
    frameOrder: [],
  })
  const { context, page } = await openDoc(assembled.doc, { width: 1060, height: 900 })
  try {
    const svg = page.locator('figure.k-chart svg').first()
    if ((await svg.count()) === 0) return null
    await svg.scrollIntoViewIfNeeded()
    return toShot(await svg.screenshot({ type: 'jpeg', quality: 72 }))
  } finally {
    await context.close()
  }
}

export type DeckSheetFrame = { ref: string; caption: string; mime: string; base64: string }

/** 关键帧缩略总图：作者挑配图用——一屏看全本节可用的讲师画面与编号。 */
export async function renderDeckContactSheet(frames: readonly DeckSheetFrame[]): Promise<DeckShot | null> {
  if (frames.length === 0) return null
  const cells = frames
    .map(
      (frame) =>
        `<figure><img src="data:${frame.mime};base64,${frame.base64}" alt=""><figcaption>${frame.ref} · ${frame.caption}</figcaption></figure>`,
    )
    .join('')
  const doc = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>
body { margin: 0; background: #14161a; color: #e8e8e8; font: 13px/1.5 -apple-system, "PingFang SC", "Noto Sans CJK SC", sans-serif; }
.sheet { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; padding: 12px; }
figure { margin: 0; }
img { width: 100%; display: block; border-radius: 4px; background: #000; }
figcaption { padding-top: 4px; font-size: 12px; color: #b9bec7; }
</style></head><body><div class="sheet">${cells}</div></body></html>`
  const { context, page } = await openDoc(doc, { width: 1100, height: 900 })
  try {
    return toShot(await page.screenshot({ type: 'jpeg', quality: 72, fullPage: true }))
  } finally {
    await context.close()
  }
}
