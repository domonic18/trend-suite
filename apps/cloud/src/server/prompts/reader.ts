import 'server-only'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isMap, isScalar, LineCounter, parseDocument } from 'yaml'
import type {
  PromptCallerRef,
  PromptCatalogResponse,
  PromptGroupView,
  PromptTemplateView,
} from '@trend-suite/contracts'
import { PROMPTS_DIR, promptParamsOf } from './catalog'

type GroupMeta = { title: string; layer: string }

const GROUP_ORDER = ['agent-chat', 'content-plans', 'production', 'processing'] as const

const GROUP_META: Record<string, GroupMeta> = {
  'agent-chat': { title: '教师对话系统提示词', layer: '对话编排' },
  'content-plans': { title: '课程规划与大纲起草', layer: '课程规划' },
  production: { title: '逐节教材生产 Agent', layer: '逐节生产' },
  processing: { title: '素材切分与画面理解', layer: '素材理解' },
}

function readUsageManifest(): Record<string, PromptCallerRef[]> {
  const manifestPath = join(PROMPTS_DIR, 'usage.json')
  if (!existsSync(manifestPath)) return {}
  try {
    const parsed = JSON.parse(readFileSync(manifestPath, 'utf8')) as unknown
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {}
    return parsed as Record<string, PromptCallerRef[]>
  } catch {
    return {}
  }
}

function parseGroup(group: string, source: string, usage: Record<string, PromptCallerRef[]>): PromptGroupView {
  const lineCounter = new LineCounter()
  const doc = parseDocument(source, { lineCounter })
  const templates: PromptTemplateView[] = []

  if (isMap(doc.contents)) {
    for (const pair of doc.contents.items) {
      if (!isScalar(pair.key) || !isScalar(pair.value)) continue
      const key = String(pair.key.value ?? '')
      if (!key) continue
      const body = typeof pair.value.value === 'string' ? pair.value.value : String(pair.value.value ?? '')
      const keyStart = pair.key.range?.[0] ?? 0
      const rawEnd = pair.value.range?.[1] ?? keyStart
      let trimmedEnd = rawEnd
      while (trimmedEnd > keyStart && (source[trimmedEnd - 1] === '\n' || source[trimmedEnd - 1] === '\r')) {
        trimmedEnd -= 1
      }
      const lineStart = lineCounter.linePos(keyStart).line
      const lineEnd = Math.max(lineStart, lineCounter.linePos(Math.max(keyStart, trimmedEnd - 1)).line)
      const id = `${group}.${key}`
      templates.push({
        id,
        key,
        body,
        params: promptParamsOf(body),
        chars: body.length,
        lineStart,
        lineEnd,
        callers: usage[id] ?? [],
      })
    }
  }

  const meta = GROUP_META[group] ?? { title: group, layer: '其他' }
  return {
    group,
    title: meta.title,
    layer: meta.layer,
    file: `src/server/prompts/${group}.yaml`,
    source,
    templates,
  }
}

export function listPromptCatalog(): PromptCatalogResponse {
  const usage = readUsageManifest()
  const files = readdirSync(PROMPTS_DIR).filter((name) => name.endsWith('.yaml'))
  const orderIndex = (group: string) => {
    const idx = GROUP_ORDER.indexOf(group as (typeof GROUP_ORDER)[number])
    return idx === -1 ? GROUP_ORDER.length : idx
  }
  const groupNames = files
    .map((file) => file.slice(0, -5))
    .sort((a, b) => {
      const diff = orderIndex(a) - orderIndex(b)
      return diff !== 0 ? diff : a.localeCompare(b)
    })

  const groups = groupNames.map((group) => {
    const source = readFileSync(join(PROMPTS_DIR, `${group}.yaml`), 'utf8')
    return parseGroup(group, source, usage)
  })
  const totalTemplates = groups.reduce((sum, g) => sum + g.templates.length, 0)
  return { groups, totalTemplates }
}
