import { studentAskStreamEvent } from '@trend-suite/contracts'
import type { StudentAskStreamEvent } from '@trend-suite/contracts'

/** 解析一帧 SSE（`data:` 行 + 空行分隔）：非事件帧、坏 JSON、契约不符一律跳过。 */
export function parseSseFrame(frame: string): StudentAskStreamEvent[] {
  const dataLines: string[] = []
  for (const line of frame.split('\n')) {
    if (!line.startsWith('data:')) continue
    const value = line.slice(5)
    dataLines.push(value.startsWith(' ') ? value.slice(1) : value)
  }
  if (dataLines.length === 0) return []
  let raw: unknown
  try {
    raw = JSON.parse(dataLines.join('\n')) as unknown
  } catch {
    return []
  }
  const parsed = studentAskStreamEvent.safeParse(raw)
  return parsed.success ? [parsed.data] : []
}

/** 把一条问答事件编码为一帧 SSE（`data: <json>\n\n`）。 */
export function encodeSseEvent(event: StudentAskStreamEvent): string {
  return `data: ${JSON.stringify(event)}\n\n`
}
