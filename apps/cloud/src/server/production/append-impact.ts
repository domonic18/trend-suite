import 'server-only'
import type {
  MaterialAppendSectionImpact,
  ProductionRunStatus,
  ProductionSectionStatus,
  SectionContentBodyStatus,
  SectionDesign,
} from '@trend-suite/contracts'

/**
 * 追加素材影响面（arch/05 §10，T9）：新素材的理解单元与每节作用域比对，
 * 只答复「哪些节会被重评」——纯函数、零 LLM、只读，不碰任何库内状态。
 *
 * 强信号：概念名 / 别名 / 术语两侧都出现（新素材文本+概念引用，节标题+教学设计+
 * 绑定单元+正文）。无强信号时按字符 4-gram 重合度兜底。
 */

export type ImpactUnit = {
  id: string
  teachingPoints: string[]
  text: string
  visualDesc: string | null
  conceptRefs: string[]
}

export type ImpactSection = {
  sectionId: string
  title: string
  order: number
  status: ProductionSectionStatus
  runStatus: ProductionRunStatus | null
  bodyStatus: SectionContentBodyStatus
  design: SectionDesign | null
  boundUnitTexts: string[]
  body: string | null
}

export type ImpactTerm = { name: string; aliases: string[] }

export type AppendImpactResult = {
  sections: MaterialAppendSectionImpact[]
  affectedCount: number
  unitCount: number
  pointCount: number
}

const REASON_MAX = 5
const MIN_UNIT_SHINGLES = 6
const FALLBACK_RATIO = 0.15

function normalize(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
}

function shinglesOf(normalized: string): Set<string> {
  const set = new Set<string>()
  if (normalized.length < 4) return set
  for (let i = 0; i + 4 <= normalized.length; i += 1) {
    set.add(normalized.slice(i, i + 4))
  }
  return set
}

function designText(design: SectionDesign | null): string {
  if (!design) return ''
  return [
    ...design.objectives,
    ...design.takeaways,
    ...design.flow,
    ...design.figures.flatMap((figure) => [figure.intent, figure.subject]),
    ...design.interactives.flatMap((item) => [item.skill, item.controls, item.insight]),
  ].join('\n')
}

function sectionScopeText(section: ImpactSection): string {
  return [section.title, designText(section.design), ...section.boundUnitTexts, section.body ?? ''].join('\n')
}

function newAssetText(units: ImpactUnit[]): string {
  return units
    .flatMap((unit) => [...unit.teachingPoints, unit.text, unit.visualDesc ?? '', ...unit.conceptRefs])
    .join('\n')
}

/**
 * 一次强信号命中：name/alias 任一（去空白后非空、去重后长度 ≥ 2）在素材文本与
 * 节作用域两侧都出现。返回命中的展示词（主名优先）。
 */
function termHit(
  assetLower: string,
  scopeLower: string,
  term: ImpactTerm,
): string | null {
  const names = [term.name, ...term.aliases]
    .map((value) => value.trim().toLowerCase())
    .filter((value) => value.length >= 2)
  const hit = names.find((name) => assetLower.includes(name) && scopeLower.includes(name))
  return hit ? term.name.trim() : null
}

export function computeAppendImpact(input: {
  units: ImpactUnit[]
  concepts: ImpactTerm[]
  glossary: ImpactTerm[]
  sections: ImpactSection[]
}): AppendImpactResult {
  const pointCount = input.units.reduce((sum, unit) => sum + unit.teachingPoints.length, 0)
  const assetPlain = newAssetText(input.units)
  const assetLower = assetPlain.toLowerCase()
  // 每单元的 4-gram 集合先算好：兜底判定逐节复用。
  const unitShingleSets = input.units.map((unit) =>
    shinglesOf(normalize([...unit.teachingPoints, unit.text, unit.visualDesc ?? '', ...unit.conceptRefs].join('\n'))),
  )

  const rows: MaterialAppendSectionImpact[] = input.sections.map((section) => {
    const scopeText = sectionScopeText(section)
    const scopeLower = scopeText.toLowerCase()
    const reasons: string[] = []
    const push = (reason: string) => {
      if (!reasons.includes(reason)) reasons.push(reason)
    }

    for (const concept of input.concepts) {
      const hit = termHit(assetLower, scopeLower, concept)
      if (hit) push(`命中概念「${hit}」`)
    }
    for (const term of input.glossary) {
      const hit = termHit(assetLower, scopeLower, term)
      if (hit) push(`命中术语「${hit}」`)
    }

    if (reasons.length === 0) {
      const scopeShingles = shinglesOf(normalize(scopeText))
      let bestHits = 0
      for (const unitShingles of unitShingleSets) {
        if (unitShingles.size < MIN_UNIT_SHINGLES) continue
        let hits = 0
        for (const shingle of unitShingles) {
          if (scopeShingles.has(shingle)) hits += 1
        }
        if (hits >= Math.max(MIN_UNIT_SHINGLES, Math.ceil(FALLBACK_RATIO * unitShingles.size))) {
          bestHits = Math.max(bestHits, hits)
        }
      }
      if (bestHits > 0) push(`教学要点重合 ${bestHits} 处`)
    }

    const affected = reasons.length > 0
    return {
      sectionId: section.sectionId,
      title: section.title,
      order: section.order,
      status: section.status,
      runStatus: section.runStatus,
      bodyStatus: section.bodyStatus,
      affected,
      reasons: reasons.slice(0, REASON_MAX),
    }
  })

  return {
    sections: rows,
    affectedCount: rows.filter((row) => row.affected).length,
    unitCount: input.units.length,
    pointCount,
  }
}
