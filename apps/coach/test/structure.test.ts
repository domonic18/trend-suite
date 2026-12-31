import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { COACH_OWN_CSS } from '../src/client/styles.js'

/**
 * 结构守卫：把「代码该怎么放」写成机器断言，避免分层与体量随迭代悄悄腐化。
 * 规则本身写在 docs/standard/03学员端插件代码规范.md；这里只做可机械判定的部分。
 */

const srcUrl = (path: string): URL => new URL(`../src/${path}`, import.meta.url)
const listSrc = (): string[] =>
  readdirSync(srcUrl(''), { recursive: true })
    .map((name) => String(name).replaceAll('\\', '/'))
    .filter((name) => /\.tsx?$/.test(name))
    .sort()
const readSrc = (path: string): string => readFileSync(srcUrl(path), 'utf8')
const lineCount = (text: string): number => text.split('\n').length

/** 相对导入（含动态 import）的目标，解析成 src 下的相对路径；裸包名原样返回。 */
function importTargets(path: string): string[] {
  const targets: string[] = []
  for (const match of readSrc(path).matchAll(/(?:from\s+|import\s*\(\s*|import\s+)['"]([^'"]+)['"]/g)) {
    const spec = match[1]!
    if (!spec.startsWith('.')) {
      targets.push(spec)
      continue
    }
    // 源码里按 Node 约定写 .js，实际文件是 .ts / .tsx
    const url = new URL(spec, srcUrl(path))
    for (const candidate of ['.ts', '.tsx']) {
      const file = new URL(url.href.replace(/\.js$/, candidate))
      if (existsSync(file)) url.pathname = file.pathname
    }
    targets.push(fileURLToPath(url).slice(fileURLToPath(srcUrl('')).length).replaceAll('\\', '/'))
  }
  return targets
}

type Layer = 'shared' | 'host' | 'client-root' | 'styles' | 'lib' | `feature:${string}`

function layerOf(path: string): Layer {
  if (path.startsWith('shared/')) return 'shared'
  if (path === 'index.ts' || path.startsWith('host/')) return 'host'
  if (path === 'client/styles.ts' || path.startsWith('client/styles/')) return 'styles'
  if (path.startsWith('client/lib/')) return 'lib'
  const feature = /^client\/features\/([^/]+)\//.exec(path)
  if (feature !== null) return `feature:${feature[1]}`
  return 'client-root'
}

/**
 * 允许的依赖方向（只列跨层部分，同层互引恒允许）：
 * course → auth / shell / reader / chat → reader；其余特性只依赖 lib 与样式表。
 * 新增特性目录必须在这里登记，否则测试失败——登记的动作本身就是一次依赖审视。
 */
const ALLOWED: Record<Layer, readonly Layer[]> = {
  shared: [],
  host: ['shared'],
  'client-root': ['styles', 'lib', 'shared', 'feature:auth', 'feature:shell', 'feature:reader', 'feature:chat', 'feature:course', 'feature:billing'],
  styles: [],
  lib: ['shared'],
  'feature:auth': ['styles', 'lib', 'shared', 'feature:shell'],
  'feature:shell': ['styles', 'lib', 'shared', 'feature:billing'],
  'feature:billing': ['lib', 'shared'],
  'feature:reader': ['styles', 'lib', 'shared'],
  'feature:chat': ['styles', 'lib', 'shared', 'feature:reader', 'feature:billing'],
  'feature:course': ['styles', 'lib', 'shared', 'feature:auth', 'feature:shell', 'feature:reader', 'feature:chat'],
}

test('分层：shared ← host / client；client 内部 lib ← features ← 入口；跨特性只走登记过的下行方向', () => {
  for (const path of listSrc()) {
    const from = layerOf(path)
    assert.ok(ALLOWED[from] !== undefined, `${path}：所在目录没有在分层表里登记`)
    for (const target of importTargets(path)) {
      if (!/^(shared|host|client)\//.test(target)) continue
      const to = layerOf(target)
      if (to === from) continue
      assert.ok(ALLOWED[from]!.includes(to), `${path}（${from}）不得依赖 ${target}（${to}）`)
    }
  }
})

test('运行时边界：client 不碰 node:，host 不碰 react，全仓不携带 @deepseek-ai 运行时依赖（P5）', () => {
  for (const path of listSrc()) {
    for (const target of importTargets(path)) {
      if (target.startsWith('.')) continue
      assert.ok(!target.startsWith('@deepseek-ai/'), `${path} 不应导入宿主包 ${target}（P5）`)
      if (layerOf(path) === 'host') assert.ok(!target.startsWith('react'), `${path}：host 侧不依赖 react`)
      if (path.startsWith('client/')) assert.ok(!target.startsWith('node:'), `${path}：client 侧不依赖 node: 内置模块`)
    }
  }
})

test('网络收口：client 里的 fetch 只出现在接口层与问答流读取层', () => {
  const allowed = new Set(['client/lib/api.ts', 'client/features/chat/chat-stream.ts'])
  for (const path of listSrc()) {
    if (!path.startsWith('client/') || allowed.has(path)) continue
    const text = readSrc(path)
    assert.doesNotMatch(text, /\bfetch\s*\(/, `${path}：请经 lib/api.ts 或 chat-stream.ts 发请求`)
    assert.doesNotMatch(text, /\b(?:XMLHttpRequest|EventSource|WebSocket)\b/, `${path}：不经批准的传输方式`)
  }
})

test('宿主上下文只出现在两个入口：host 入口与 client 入口', () => {
  for (const path of listSrc()) {
    if (path === 'index.ts' || path === 'client/index.tsx') continue
    const text = readSrc(path)
    assert.doesNotMatch(text, /\bctx\./, `${path}：宿主上下文（ctx）只应在入口装配`)
    assert.doesNotMatch(text, /export const inject\b/, `${path}：inject 声明只应在入口`)
  }
})

test('文件体量棘轮：单文件不超过 500 行；超标文件逐个登记上限，拆分后必须从表里删掉', () => {
  const LINE_BUDGET = 500
  const overBudget: Record<string, number> = {
    'client/features/chat/ChatPanel.tsx': 750,
    'client/features/reader/DslBody.tsx': 520,
    'client/styles.ts': 1000,
    'host/cloud.ts': 520,
  }
  const seen = new Set<string>()
  for (const path of listSrc()) {
    const lines = lineCount(readSrc(path))
    const cap = overBudget[path] ?? LINE_BUDGET
    assert.ok(lines <= cap, `${path}：${lines} 行，超过上限 ${cap}`)
    if (lines > LINE_BUDGET) {
      seen.add(path)
      assert.ok(cap < lines + 60, `${path}：登记上限 ${cap} 离实际 ${lines} 行太远，请收紧`)
    }
  }
  for (const path of Object.keys(overBudget)) {
    assert.ok(seen.has(path), `${path} 已不超 ${LINE_BUDGET} 行，请从上限表里删除`)
  }
})

test('接口路径收口：BFF 路径只写在 lib/api.ts、各特性的 api.ts 与问答流读取层', () => {
  const bffPath = /['"`]\/(?:status|settings|auth|account|billing|courses|sections|progress|ask|study|media)(?:[/'"`?$}])/
  for (const path of listSrc()) {
    if (!path.startsWith('client/')) continue
    if (path === 'client/lib/api.ts' || path === 'client/features/chat/chat-stream.ts') continue
    if (/^client\/features\/[^/]+\/api\.ts$/.test(path)) continue
    for (const line of readSrc(path).split('\n')) {
      assert.ok(!bffPath.test(line), `${path}：接口路径应收口到 api.ts —— ${line.trim().slice(0, 90)}`)
    }
  }
})

test('样式纪律：顶层选择器一律 tc- 前缀（或宿主 html[data-…]），!important 只许出现在 reduced-motion', () => {
  const lines = COACH_OWN_CSS.split('\n')
  const reducedStart = lines.findIndex((line) => line.startsWith('@media (prefers-reduced-motion: reduce)'))
  assert.ok(reducedStart > 0, '找不到 reduced-motion 块')
  let depth = 0
  lines.forEach((line, index) => {
    if (index === reducedStart) depth = 1
    else if (depth > 0) {
      if (line === '}') depth = 0
      return
    }
    // 只看顶格的选择器行：声明与 @container 内的嵌套规则都缩进
    if (line === '' || line === '}' || /^\s/.test(line) || line.startsWith('/*') || line.startsWith('@')) return
    assert.match(line, /^(?:[a-z]+)?\.tc-|^html\[data-/, `第 ${index + 1} 行：顶层选择器必须带 tc- 前缀：${line.slice(0, 60)}`)
    assert.doesNotMatch(line, /!important/, `第 ${index + 1} 行：!important 只许在 reduced-motion 块里`)
  })
})
