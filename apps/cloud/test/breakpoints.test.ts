import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { CSS_BREAKPOINTS_PX } from '../src/lib/breakpoints'

/**
 * 断点两源互指的机器守卫：lib/breakpoints.ts 的 CSS_BREAKPOINTS_PX 与
 * src 下全部 .css 里 @media (max-width: Npx) 的实际取值必须完全一致——
 * 此前互指全靠注释（评审发现 5 个历史断点游离在 TS 清单外、漂移无人知）。
 */

const root = process.cwd() // node --test 从 apps/cloud 起

function cssFilesUnder(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...cssFilesUnder(full))
    else if (name.endsWith('.css')) out.push(full)
  }
  return out
}

test('CSS @media (max-width) 断点值与 CSS_BREAKPOINTS_PX 完全一致（双向）', () => {
  const seen = new Map<number, string>()
  for (const file of cssFilesUnder(join(root, 'src'))) {
    const css = readFileSync(file, 'utf8')
    for (const m of css.matchAll(/@media[^{]*?max-width:\s*([\d.]+)px/g)) {
      const px = Number(m[1])
      if (!seen.has(px)) seen.set(px, file)
    }
  }
  const inCss = [...seen.keys()].sort((a, b) => a - b)
  const inTs = [...CSS_BREAKPOINTS_PX].sort((a, b) => a - b)
  assert.deepEqual(
    inCss,
    inTs,
    `断点漂移：CSS 实际 ${inCss.join('/')} vs TS 登记 ${inTs.join('/')}——新增断点先登记 CSS_BREAKPOINTS_PX，废弃断点从 CSS 里清干净`,
  )
})
