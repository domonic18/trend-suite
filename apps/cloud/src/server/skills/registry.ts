import 'server-only'
import { lstatSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'
import { z } from 'zod/v4'

/**
 * 工艺技能包注册表（arch/05 §6）：教材文风 / 图示选用 / 互动课件三块工艺标准
 * 从系统提示词迁入 `src/server/skills/<id>/SKILL.md`，节 Agent 写对应产物前用
 * read_skill 按需读——工艺迭代只改 Markdown，不改代码与提示词拼装。
 *
 * 校验是严格的（启动即 fail-fast）：frontmatter 只认 name / description /
 * metadata（version / when / tools），name 必须等于目录名，目录名只允许
 * `[a-z0-9-]+`；拒绝软链；包内只允许平铺的 `references/*.md`；header ≤16KB、
 * 单文件 ≤64KB。错误信息一律带包 id。
 */

export const SKILLS_DIR = join(process.cwd(), 'src', 'server', 'skills')
export const SKILL_HEADER_LIMIT = 16 * 1024
export const SKILL_DOCUMENT_LIMIT = 64 * 1024

const SKILL_ID_PATTERN = /^[a-z0-9-]+$/
const TOOL_NAME_PATTERN = /^[a-z][a-z0-9_]*$/
const REFERENCE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*\.md$/

const frontmatterSchema = z.strictObject({
  name: z.string().regex(SKILL_ID_PATTERN),
  description: z.string().min(1).max(200),
  metadata: z
    .strictObject({
      version: z.number().int().positive(),
      when: z.string().min(1).max(200),
      tools: z.array(z.string().regex(TOOL_NAME_PATTERN)).max(12).optional(),
    })
    .refine((meta) => meta.tools === undefined || new Set(meta.tools).size === meta.tools.length, {
      message: 'metadata.tools 不得重复',
    }),
})

export type SkillListing = {
  id: string
  title: string
  description: string
  when: string
  tools: string[]
  version: number
  source: 'builtin'
  references: string[]
}

export type SkillDocument = SkillListing & { body: string }

export type SkillRegistry = {
  root: string
  list(): SkillListing[]
  /** 技能正文（不含 frontmatter）；未知 id 抛错并列出可用技能。 */
  read(id: string): SkillDocument
  /** 读技能包内的引用文件（只允许回执里列出的 references/*.md）。 */
  reference(id: string, path: string): string
}

function statOf(path: string, message: string) {
  try {
    return lstatSync(path)
  } catch {
    throw new Error(message)
  }
}

function splitDocument(raw: string, id: string): { header: string; body: string } {
  if (!raw.startsWith('---\n')) throw new Error(`技能包 ${id}：SKILL.md 必须以 frontmatter（---）开头`)
  const end = raw.indexOf('\n---\n', 4)
  if (end < 0) throw new Error(`技能包 ${id}：frontmatter 没有闭合（---）`)
  const header = raw.slice(4, end)
  const body = raw.slice(end + 5).replace(/^\n+/, '')
  if (!body.trim()) throw new Error(`技能包 ${id}：技能正文为空`)
  if (Buffer.byteLength(header) > SKILL_HEADER_LIMIT) {
    throw new Error(`技能包 ${id}：frontmatter 超过 ${SKILL_HEADER_LIMIT} 字节上限`)
  }
  return { header, body }
}

function referencesOf(dir: string, id: string): string[] {
  const refsDir = join(dir, 'references')
  let refsStat
  try {
    refsStat = lstatSync(refsDir)
  } catch {
    return []
  }
  if (refsStat.isSymbolicLink()) throw new Error(`技能包 ${id}：references 目录不得是软链`)
  if (!refsStat.isDirectory()) throw new Error(`技能包 ${id}：references 必须是目录`)
  const references: string[] = []
  for (const name of readdirSync(refsDir).sort()) {
    if (!REFERENCE_NAME_PATTERN.test(name)) {
      throw new Error(`技能包 ${id}：references 只允许平铺 .md 文件，发现「${name}」`)
    }
    const stat = lstatSync(join(refsDir, name))
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new Error(`技能包 ${id}：references/${name} 必须是普通文件（不得是软链）`)
    }
    if (stat.size > SKILL_DOCUMENT_LIMIT) {
      throw new Error(`技能包 ${id}：references/${name} 超过 ${SKILL_DOCUMENT_LIMIT} 字节上限`)
    }
    references.push(name)
  }
  return references
}

function loadPackage(root: string, id: string): SkillDocument {
  if (!SKILL_ID_PATTERN.test(id)) {
    throw new Error(`技能包目录名不合法（只允许小写字母 / 数字 / 连字符）：${id}`)
  }
  const dir = join(root, id)
  const dirStat = statOf(dir, `技能包 ${id}：目录不存在`)
  if (dirStat.isSymbolicLink()) throw new Error(`技能包 ${id}：目录不得是软链`)
  if (!dirStat.isDirectory()) throw new Error(`技能包 ${id}：不是目录`)

  const file = join(dir, 'SKILL.md')
  const fileStat = statOf(file, `技能包 ${id}：缺 SKILL.md`)
  if (fileStat.isSymbolicLink()) throw new Error(`技能包 ${id}：SKILL.md 不得是软链`)
  if (!fileStat.isFile()) throw new Error(`技能包 ${id}：SKILL.md 不是普通文件`)
  if (fileStat.size > SKILL_DOCUMENT_LIMIT) {
    throw new Error(`技能包 ${id}：SKILL.md 超过 ${SKILL_DOCUMENT_LIMIT} 字节上限`)
  }
  const raw = readFileSync(file, 'utf8')
  if (Buffer.byteLength(raw) > SKILL_DOCUMENT_LIMIT) {
    throw new Error(`技能包 ${id}：SKILL.md 超过 ${SKILL_DOCUMENT_LIMIT} 字节上限`)
  }
  const { header, body } = splitDocument(raw, id)

  let parsedRaw: unknown
  try {
    parsedRaw = parse(header)
  } catch (err) {
    throw new Error(`技能包 ${id}：frontmatter 不是合法 YAML（${err instanceof Error ? err.message : String(err)}）`)
  }
  const parsed = frontmatterSchema.safeParse(parsedRaw)
  if (!parsed.success) {
    const issue = parsed.error.issues[0] as { path?: PropertyKey[]; keys?: string[]; message?: string } | undefined
    const where =
      issue?.keys && issue.keys.length > 0
        ? issue.keys.join('、')
        : issue?.path && issue.path.length > 0
          ? issue.path.join('.')
          : 'frontmatter'
    throw new Error(`技能包 ${id}：frontmatter 不合法（${where}：${issue?.message ?? '未知'}）`)
  }
  const meta = parsed.data
  if (meta.name !== id) throw new Error(`技能包 ${id}：frontmatter name（${meta.name}）必须等于目录名`)

  const references = referencesOf(dir, id)
  return {
    id,
    title: meta.name,
    description: meta.description,
    when: meta.metadata.when,
    tools: meta.metadata.tools ?? [],
    version: meta.metadata.version,
    source: 'builtin',
    references,
    body,
  }
}

/**
 * 扫描并校验根目录下的全部技能包（进程内一次性，启动即 fail-fast）。
 * 点开头的条目（如 .DS_Store）与平铺文件（registry.ts 与它的测试就住在这里）忽略；
 * 其余每个目录都必须是合法技能包（软链目录不忽略——交给 loadPackage 报错）。
 */
export function skillRegistry(root: string = SKILLS_DIR): SkillRegistry {
  const rootStat = statOf(root, `技能包根目录不存在：${root}`)
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw new Error(`技能包根目录必须是真实目录：${root}`)
  }
  const packages = new Map<string, SkillDocument>()
  for (const name of readdirSync(root).sort()) {
    if (name.startsWith('.')) continue
    const entryStat = statOf(join(root, name), `技能包 ${name}：目录不存在`)
    if (!entryStat.isSymbolicLink() && !entryStat.isDirectory()) continue
    packages.set(name, loadPackage(root, name))
  }
  if (packages.size === 0) throw new Error(`技能包根目录为空：${root}`)

  const listingOf = (doc: SkillDocument): SkillListing => {
    const { body: _body, ...listing } = doc
    return { ...listing, tools: [...listing.tools], references: [...listing.references] }
  }

  return {
    root,
    list: () => [...packages.values()].map(listingOf).sort((a, b) => a.id.localeCompare(b.id)),
    read: (id) => {
      const doc = packages.get(id)
      if (!doc) throw new Error(`未知技能「${id}」——可用技能：${[...packages.keys()].sort().join('、')}`)
      return { ...listingOf(doc), body: doc.body }
    },
    reference: (id, path) => {
      const doc = packages.get(id)
      if (!doc) throw new Error(`未知技能「${id}」——可用技能：${[...packages.keys()].sort().join('、')}`)
      if (!REFERENCE_NAME_PATTERN.test(path)) {
        throw new Error(`技能包 ${id}：引用路径不合法（只允许 references/*.md 平铺文件）：${path}`)
      }
      if (!doc.references.includes(path)) {
        throw new Error(`技能包 ${id}：未声明的引用文件「${path}」——可用：${doc.references.join('、') || '无'}`)
      }
      const file = join(root, id, 'references', path)
      const stat = lstatSync(file)
      if (stat.isSymbolicLink() || !stat.isFile()) {
        throw new Error(`技能包 ${id}：references/${path} 必须是普通文件（不得是软链）`)
      }
      return readFileSync(file, 'utf8')
    },
  }
}

let cached: SkillRegistry | null = null

/** 进程内单例：首次调用时扫描校验（fail-fast），之后只读。 */
export function getSkillRegistry(): SkillRegistry {
  cached ??= skillRegistry()
  return cached
}

/** 技能菜单行（拼进 production.section.skillMenu）：id — 说明（何时读）。 */
export function skillMenuText(listings: readonly SkillListing[] = getSkillRegistry().list()): string {
  return listings.map((skill) => `- ${skill.id} — ${skill.description}（何时读：${skill.when}）`).join('\n')
}
