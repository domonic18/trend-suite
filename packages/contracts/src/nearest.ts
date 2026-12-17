/**
 * 最近似 id 建议（Levenshtein，忽略大小写）：模型把 su_ 素材单元 id 多打/漏打
 * 一位时，拒绝批语直接给出库里最接近的那一个——纯函数，契约包内跨端可用
 * （形状关诊断与正文校验器共用）。
 */
export function nearestId(candidates: readonly string[], value: string): string | null {
  if (candidates.length === 0 || value.length === 0) return null
  const target = value.toLowerCase()
  let best: string | null = null
  let bestDist = Number.POSITIVE_INFINITY
  for (const candidate of candidates) {
    const source = candidate.toLowerCase()
    if (source === target) return candidate
    const dist = levenshtein(source, target)
    if (dist < bestDist) {
      bestDist = dist
      best = candidate
    }
  }
  const threshold = Math.max(2, Math.floor(value.length / 4))
  return best !== null && bestDist <= threshold ? best : null
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0
  if (a.length === 0) return b.length
  if (b.length === 0) return a.length
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i += 1) {
    let diag = prev[0]!
    prev[0] = i
    for (let j = 1; j <= b.length; j += 1) {
      const temp = prev[j]!
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      prev[j] = Math.min(prev[j]! + 1, prev[j - 1]! + 1, diag + cost)
      diag = temp
    }
  }
  return prev[b.length]!
}
