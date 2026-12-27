/**
 * 学员问答的证据排序（纯函数，无 DB / 无 IO）：问题去噪 → 词条（字母数字 token + 中文二元组）
 * → IDF 加权覆盖率打分 → 近邻扩展选取引用片段。
 *
 * 设计口径：
 * - 去噪：提问常带「请用要点回答，并保留引用编号」这类指令语，按字符重叠算分会把它们带进分母，
 *   真实问题词被稀释；先剥离指令语与虚词，再取词条。
 * - 词条：中文无空格分词，取相邻二元组；字母数字（如 M60）按整 token 匹配，不拆成单字符。
 * - 打分：词条按候选集内的 IDF 加权，得分 = 命中词条权重和 / 全部词条权重和（0–1，
 *   与旧「问题字符覆盖率」同量纲，阈值语义不变）。
 * - 近邻扩展：转录片段是连续讲解切出来的，单条片段常缺上下文（如「第二，要有量能的配合」
 *   字面命中弱却正是答案所在）；对高分命中补上同节相邻片段（须与问题共享至少一个词条），
 *   让引用覆盖完整论述。
 */

export const EVIDENCE_HIT_THRESHOLD = 0.25
export const MAX_CITATIONS = 5
const TOP_HITS = 3

const PUNCTUATION = /[\s，。？！、：；「」『』()（）《》〈〉【】[\]"“”'‘’.,!?;:—\-_/\\|~`@#$%^&*+=<>]/g
const QUERY_FILLER =
  /(请(用|以)?(要点|简洁|简要|简短|中文|简体中文|详细)?(回答|作答|说明|解释)(一下)?|(并|同时)?保留?引用编号|引用编号|请问|一下|什么|怎么|怎样|如何|为什么|为何|哪些|哪个|多少|是否|可以|吗|呢|吧)/g
const STOP_CHARS = /[的了吗呢啊吧是和与及或在把被就也而之其这那我你您请问答要]/g
const LATIN_TOKEN = /[a-z0-9]+(?:\.[0-9]+)?/g

export type EvidenceUnit = {
  id: string
  text: string
  courseId: string
  /** sections.id（行主键）：同课内节号可复用，近邻/正文查询按行主键消歧。 */
  sectionRowId: string
  sectionId: string
  sectionTitle: string
  sectionOrder: number
  startMs: number
  endMs: number
}

export type RankedUnit = EvidenceUnit & { score: number }

export type QueryTerms = { tokens: string[]; bigrams: string[] }

/** 从问题文本抽取词条：剥离指令语/标点/虚词后，取字母数字 token 与中文二元组。 */
export function extractQueryTerms(question: string): QueryTerms {
  const cleaned = question
    .replace(PUNCTUATION, '')
    .replace(QUERY_FILLER, '')
    .toLowerCase()
  const tokens = [...new Set(cleaned.match(LATIN_TOKEN) ?? [])]
  const runs = cleaned
    .replace(LATIN_TOKEN, ' ')
    .replace(STOP_CHARS, '')
    .split(/\s+/)
    .filter((run) => run.length > 0)
  const bigrams = new Set<string>()
  for (const run of runs) {
    for (let i = 0; i < run.length - 1; i += 1) bigrams.add(run.slice(i, i + 2))
  }
  if (bigrams.size === 0 && tokens.length === 0) {
    // 去噪后不足两个汉字（如单独一个「涨」）：退回单字，避免整句无词条恒判未覆盖。
    for (const run of runs) for (const ch of run) bigrams.add(ch)
  }
  return { tokens, bigrams: [...bigrams] }
}

function termWeights(terms: QueryTerms, units: readonly EvidenceUnit[]): Map<string, number> {
  const n = units.length
  const weights = new Map<string, number>()
  for (const term of [...terms.tokens, ...terms.bigrams]) {
    const df = units.filter((unit) => unit.text.toLowerCase().includes(term)).length
    weights.set(term, Math.log(1 + n / (1 + df)))
  }
  return weights
}

/** 对候选单元打分并按得分降序（同分按时间先后）返回；候选为空或无词条时全部得 0。 */
export function rankUnits(question: string, units: readonly EvidenceUnit[]): RankedUnit[] {
  const terms = extractQueryTerms(question)
  const weights = termWeights(terms, units)
  let totalWeight = 0
  for (const weight of weights.values()) totalWeight += weight
  return units
    .map((unit) => {
      const haystack = unit.text.toLowerCase()
      let matchedWeight = 0
      for (const [term, weight] of weights) {
        if (haystack.includes(term)) matchedWeight += weight
      }
      const score = totalWeight > 0 ? matchedWeight / totalWeight : 0
      return { ...unit, score }
    })
    .sort((a, b) => b.score - a.score || a.startMs - b.startMs)
}

export type SelectEvidenceOptions = {
  hitThreshold?: number
  topHits?: number
  maxCitations?: number
}

/**
 * 从全量排序结果选出引用片段：高分命中（前 topHits）→ 同节相邻片段扩展（共享至少一个词条）
 * → 按得分截断 maxCitations → 按教材阅读顺序（节序、起始时间）输出，供编号 [1..n]。
 */
export function selectEvidence(
  ranked: readonly RankedUnit[],
  options: SelectEvidenceOptions = {},
): RankedUnit[] {
  const hitThreshold = options.hitThreshold ?? EVIDENCE_HIT_THRESHOLD
  const topHits = options.topHits ?? TOP_HITS
  const maxCitations = options.maxCitations ?? MAX_CITATIONS

  const hits = ranked.filter((unit) => unit.score >= hitThreshold).slice(0, topHits)
  if (hits.length === 0) return []

  const bySection = new Map<string, RankedUnit[]>()
  for (const unit of ranked) {
    const list = bySection.get(unit.sectionRowId)
    if (list === undefined) bySection.set(unit.sectionRowId, [unit])
    else list.push(unit)
  }
  for (const list of bySection.values()) list.sort((a, b) => a.startMs - b.startMs)

  const pool = new Map<string, RankedUnit>(hits.map((hit) => [hit.id, hit]))
  for (const hit of hits) {
    const list = bySection.get(hit.sectionRowId) ?? []
    const position = list.findIndex((unit) => unit.id === hit.id)
    for (const neighbor of [list[position - 1], list[position + 1]]) {
      if (neighbor === undefined || neighbor.score <= 0 || pool.has(neighbor.id)) continue
      pool.set(neighbor.id, neighbor)
    }
  }

  return [...pool.values()]
    .sort((a, b) => b.score - a.score || a.startMs - b.startMs)
    .slice(0, maxCitations)
    .sort((a, b) => a.sectionOrder - b.sectionOrder || a.startMs - b.startMs)
}
