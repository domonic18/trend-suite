/**
 * SSE 帧解析（纯函数，arch/08 §3）。
 *
 * 规范允许 \r\n / \r / \n 三种行结束符，帧以空行分隔。此前只认 \n\n——
 * 服务端换行风格一改，帧就粘在一起，整段对话静默停更。抽成纯函数是为了
 * 能单测：浏览器里没法直接测流解析。
 */

export type SseFrame = {
  /** 帧 id（SSE 的 `id:` 字段）：断线重连时按它续传。 */
  id: string | null
  /** `data:` 字段拼起来的正文（多行以 \n 相接）。 */
  data: string
}

/**
 * 归一化行结束符。末尾孤立的 \r 可能是 \r\n 的前半截——留给下一块，
 * 别急着当成行结束（否则 \r\n 会被切成两个空行）。
 */
function normalizeLineEndings(buffer: string): string {
  const endsWithCr = buffer.endsWith('\r')
  const body = endsWithCr ? buffer.slice(0, -1) : buffer
  const normalized = body.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  return endsWithCr ? `${normalized}\r` : normalized
}

/** 单帧解析：注释行（心跳 `: hb`）与空行忽略；无 data 的帧不算帧。 */
function parseFrame(block: string): SseFrame | null {
  let id: string | null = null
  const data: string[] = []
  for (const line of block.split('\n')) {
    if (line === '' || line.startsWith(':')) continue
    const colon = line.indexOf(':')
    const field = colon < 0 ? line : line.slice(0, colon)
    let value = colon < 0 ? '' : line.slice(colon + 1)
    if (value.startsWith(' ')) value = value.slice(1) // 规范：冒号后的一个空格不算内容
    if (field === 'id') id = value
    else if (field === 'data') data.push(value)
  }
  if (data.length === 0) return null
  return { id, data: data.join('\n') }
}

/**
 * 从缓冲区切出完整帧；rest 是还没收全的尾巴（下次连同新数据再切）。
 *
 * 只切完整的帧：半帧留在 rest 里等下一块，避免把 JSON 拦腰截断。
 */
export function splitSseFrames(buffer: string): { frames: SseFrame[]; rest: string } {
  const blocks = normalizeLineEndings(buffer).split('\n\n')
  const rest = blocks.pop() ?? ''
  const frames: SseFrame[] = []
  for (const block of blocks) {
    const frame = parseFrame(block)
    if (frame) frames.push(frame)
  }
  return { frames, rest }
}
