import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { test } from 'node:test'
import { dirname, join, relative, resolve, sep } from 'node:path'

/**
 * server 域边界守卫（arch/02 §2 模块表；AGENTS §3.1）：
 *
 * - 方向矩阵 lib ← pipeline ← content ← production——核心域只许引左边的核心域；
 * - 共享基础设施域（llm / prompts / models / agent-runtime / observability / skills）只许
 *   引 lib 与彼此，所有域都可以引它们；
 * - 聚合/编排域（agent-chat / agent-tools / mcp）在矩阵之上，可引全部核心域、
 *   共享域与彼此（工具目录、MCP 工具面、对话编排天生横跨全域）。
 *
 * 例外以豁免表表述 { from, to, file, reason }，且断言**违规集 == 豁免集**：
 * 新增越界边直接红（要么改结构、要么写清理由进豁免表），豁免失效（对应边被
 * 解掉）也红——豁免表永远与真实依赖一一对应，不积陈账。
 *
 * src/server 根文件（worker-handlers.ts，composition root）整文件豁免：
 * 组装点天生要看见全部域。测试文件不扫（测试可跨域取材）。
 */

const root = process.cwd() // node --test 从 apps/cloud 起
const SERVER_ROOT = join(root, 'src/server')
const FEATURES_ROOT = join(root, 'src/features')

/** 浏览器目录与服务端归属一一登记；null 是共享基础设施或浏览器-only 切片。 */
const FEATURE_SERVER_MAP: Record<string, string | null> = {
  accounts: 'accounts',
  'agent-chat': 'agent-chat',
  'agent-tools': 'agent-tools',
  content: 'content',
  courseware: null,
  lib: null,
  market: 'content/quotes/sources',
  mcp: 'mcp',
  models: 'models',
  observability: 'observability',
  pipeline: 'pipeline',
  production: 'production',
  prompts: 'prompts',
  publish: 'content/publish',
  shell: null,
}

/** 核心方向矩阵：左边可以被右边引用。 */
const ORDER = ['lib', 'pipeline', 'content', 'production']
/** 共享基础设施域：只引 lib 与彼此，所有域都可引。 */
const SHARED = ['llm', 'prompts', 'models', 'agent-runtime', 'observability', 'skills']
/** 聚合/编排域：矩阵之上，可引核心域 + 共享域 + 彼此。 */
const AGGREGATORS = ['agent-chat', 'agent-tools', 'mcp', 'student']
/** 矩阵外域的合法引用（叶服务域等）。 */
const EXTRA_ALLOW: Record<string, string[]> = {
  accounts: ['lib'],
}

type Exemption = { from: string; to: string; file: string; reason: string }

/** 豁免表：每条越界边写清文件与理由；边的粒度到文件，新文件不能搭便车。 */
const EXEMPTIONS: Exemption[] = [
  {
    from: 'pipeline',
    to: 'content',
    file: 'access.ts',
    reason: '课程属主授权口径的唯一实现在 content/service.ts——复制权限逻辑比留这条边危险',
  },
  {
    from: 'pipeline',
    to: 'content',
    file: 'service.ts',
    reason: '同 access.ts：授权与课程读取口径不复制第二份',
  },
  {
    from: 'lib',
    to: 'accounts',
    file: 'auth.ts',
    reason: '会话鉴权要查账号服务：auth 与账号本是一体，accounts 只依赖 lib，不成环',
  },
  {
    from: 'agent-runtime',
    to: 'pipeline',
    file: 'repo.ts',
    reason: '留痕即唤醒：写事件后入队 agent_chat——运行时的唤醒出口就是 pipeline 的任务队列',
  },
  {
    from: 'production',
    to: 'mcp',
    file: 'agent.ts',
    reason: '节 Agent 挂载 MCP 工具（mcp/mount 是挂载协议真相源）；mcp → production 属聚合域合法向，双向是既有形态',
  },
  {
    from: 'student',
    to: 'accounts',
    file: 'service.ts',
    reason: '设备授权页核对口令、设备鉴权与令牌轮换都要查 accounts 的 users / devices / sessions 表：accounts 只依赖 lib，不成环；学员域不复制账号与设备查询',
  },
]

function allowedTargets(domain: string): Set<string> {
  const targets = new Set<string>()
  const rank = ORDER.indexOf(domain)
  if (rank >= 0) {
    for (let i = 0; i < rank; i += 1) targets.add(ORDER[i]!)
    for (const shared of SHARED) targets.add(shared)
  }
  if (SHARED.includes(domain)) {
    targets.add('lib')
    for (const shared of SHARED) targets.add(shared)
  }
  if (AGGREGATORS.includes(domain)) {
    for (const core of ORDER) targets.add(core)
    for (const shared of SHARED) targets.add(shared)
    for (const agg of AGGREGATORS) targets.add(agg)
  }
  for (const target of EXTRA_ALLOW[domain] ?? []) targets.add(target)
  return targets
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) walk(full, out)
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(full)
  }
  return out
}

test('features 目录全部登记服务端归属，跨域映射只保留显式例外', () => {
  const actual = readdirSync(FEATURES_ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
  assert.deepEqual(actual, Object.keys(FEATURE_SERVER_MAP).sort(), '新增 features 目录必须先登记服务端归属')
  for (const [feature, serverPath] of Object.entries(FEATURE_SERVER_MAP)) {
    if (serverPath !== null) assert.ok(existsSync(join(SERVER_ROOT, serverPath)), `${feature} 的服务端目录不存在：${serverPath}`)
  }
})

function importSpecs(text: string): string[] {
  return [
    ...[...text.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)].map((match) => match[1]!),
    ...[...text.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]/g)].map((match) => match[1]!),
    ...[...text.matchAll(/\bimport\s+['"]([^'"]+)['"]/g)].map((match) => match[1]!),
  ]
}

/** import 说明符 → 目标域（server 根文件为 '<root>'）；不出 server 的引用返回 null。 */
function resolveDomain(spec: string, file: string): string | null {
  let target: string | null = null
  if (spec.startsWith('@/server/')) target = spec.slice('@/server/'.length)
  else if (spec === '@/server') target = ''
  else if (spec.startsWith('.')) {
    const resolved = resolve(dirname(file), spec)
    const rel = relative(SERVER_ROOT, resolved)
    if (!rel.startsWith('..') && !rel.startsWith(sep)) target = rel
  }
  if (target === null) return null
  return target.includes(sep) ? target.split(sep)[0]! : target.length > 0 ? target : '<root>'
}

test('server 域间依赖符合方向矩阵，越界边与豁免表一一对应', () => {
  const violations: string[] = []
  const usedExemptions = new Set<Exemption>()
  for (const file of walk(SERVER_ROOT)) {
    const relPath = relative(SERVER_ROOT, file)
    const from = relPath.includes(sep) ? relPath.split(sep)[0]! : '<root>'
    if (from === '<root>') continue // composition root 整文件豁免
    const text = readFileSync(file, 'utf8')
    for (const spec of importSpecs(text)) {
      const to = resolveDomain(spec, file)
      if (!to || to === from) continue
      if (allowedTargets(from).has(to)) continue
      const domainRel = relPath.slice(from.length + 1)
      const exemption = EXEMPTIONS.find(
        (item) => item.from === from && item.to === to && item.file === domainRel,
      )
      if (exemption) usedExemptions.add(exemption)
      else violations.push(`${relPath} → ${to}（${spec}）`)
    }
  }
  assert.deepEqual(violations, [], `越界依赖（改结构，或在豁免表写清理由）：\n${violations.join('\n')}`)
  const stale = EXEMPTIONS.filter((item) => !usedExemptions.has(item))
  assert.deepEqual(
    stale.map((item) => `${item.from}/${item.file} → ${item.to}`),
    [],
    '豁免已失效（对应依赖被解掉），从表里删除',
  )
})

test('features 不引 server（浏览器切片与服务端真相的边界，AGENTS §3.1）', () => {
  const violations: string[] = []
  for (const file of walk(FEATURES_ROOT)) {
    const relPath = relative(root, file)
    for (const spec of importSpecs(readFileSync(file, 'utf8'))) {
      const to = resolveDomain(spec, file)
      if (to !== null) violations.push(`${relPath}（${spec}）`)
    }
  }
  assert.deepEqual(violations, [], `features 不得 import server（共享纯逻辑下沉 packages/）：\n${violations.join('\n')}`)
})
