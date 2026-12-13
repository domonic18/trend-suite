import 'server-only'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'

/**
 * 提示词目录（arch/02 §2.1 prompts 模块）：发往模型的提示词文本单一来源。
 * YAML 按域分文件（组名 = 文件名），扁平 map；模板 ID = `组.键`（键可带点），
 * 占位符 {{param}}。文本进 YAML，拼装逻辑（条件分支 / 数组 join）留在调用方——
 * 只在条件边界处切键。目录经 process.cwd() 定位：web 与 worker 的 cwd 都是
 * 应用根，镜像整目录拷 src/server，零部署改动。守卫测试 catalog.test.ts 钉住
 * 「调用实参键集 == 模板占位符集」与「无孤儿模板」，并在 LLM 调用边界禁硬编码。
 */

export const PROMPTS_DIR = join(process.cwd(), 'src', 'server', 'prompts')
export const PROMPT_PARAM_PATTERN = /\{\{([a-zA-Z_][a-zA-Z_0-9]*)\}\}/g
const catalogs = new Map<string, Readonly<Record<string, string>>>()

export function promptParamsOf(template: string): string[] {
  return [...new Set(Array.from(template.matchAll(PROMPT_PARAM_PATTERN), (m) => m[1]!))].sort()
}

function readCatalog(group: string): Readonly<Record<string, string>> {
  const parsed: unknown = parse(readFileSync(join(PROMPTS_DIR, `${group}.yaml`), 'utf8'))
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`无效的提示词目录：${group}`)
  }
  const templates: Record<string, string> = {}
  for (const [key, value] of Object.entries(parsed)) {
    if (typeof value !== 'string') throw new Error(`无效的提示词条目：${group}.${key}`)
    templates[key] = value
  }
  return templates
}

function catalogOf(group: string): Readonly<Record<string, string>> {
  const cached = catalogs.get(group)
  if (cached) return cached
  const templates = readCatalog(group)
  catalogs.set(group, templates)
  return templates
}

/** 单遍替换：插入值里的 {{}} 保持原样（教师文本与序列化数据不被二次扫描）。 */
export function renderPrompt(
  catalog: Readonly<Record<string, string>>,
  key: string,
  values: Record<string, unknown> = {},
): string {
  const template = catalog[key]
  if (template === undefined) throw new Error(`未知的提示词：${key}`)
  return template.replace(PROMPT_PARAM_PATTERN, (_, name: string) => {
    if (!Object.hasOwn(values, name)) throw new Error(`缺少提示词参数：${key}.${name}`)
    return String(values[name])
  })
}

export function promptText(id: string, values: Record<string, unknown> = {}): string {
  const separator = id.indexOf('.')
  const group = id.slice(0, separator)
  if (separator < 1 || !/^[a-z][a-z0-9-]*$/.test(group)) throw new Error(`无效的提示词 ID：${id}`)
  const catalog = catalogOf(group)
  return renderPrompt(catalog, id.slice(separator + 1), values)
}
