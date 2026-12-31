import 'server-only'
import { ToolMessage, type BaseMessage } from '@langchain/core/messages'
import { createMiddleware } from 'langchain'
import { DECK_IMAGE_MARKER, type DeckImageStore } from './state'

/**
 * 页版车道的图片上下文投影（arch/05 §6.2）：截图字节留在进程内的 DeckImageStore，
 * checkpoint 里只有 `〔图 img_N〕` 记号；发给模型时把**最近几轮**带图的回执展开成
 * 图片块，更早的只留一句「截图已略去，要看就重新 look」——上下文不会被几十张截图撑爆。
 *
 * 展开发生在请求级（wrapModelCall），不写回 state：落进 checkpoint 的仍然是纯文本。
 */

export const DECK_IMAGE_KEEP = 3

type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }

function textOf(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part === 'string' ? part : ((part as { text?: unknown })?.text as string) ?? ''))
      .join('')
  }
  return ''
}

function markerIds(text: string): string[] {
  return [...text.matchAll(DECK_IMAGE_MARKER)].map((match) => match[1]!)
}

/** 把一条带图回执展开成「文本 + 图片块」；store 里找不到的图只留一句说明。 */
export function deckToolMessageContent(text: string, store: DeckImageStore): ContentPart[] {
  const parts: ContentPart[] = [{ type: 'text', text }]
  for (const id of markerIds(text)) {
    const image = store.get(id)
    if (!image) continue
    parts.push({ type: 'image_url', image_url: { url: `data:${image.mime};base64,${image.data}` } })
  }
  return parts
}

export function createDeckImageMiddleware(store: DeckImageStore, options: { keep?: number } = {}) {
  const keep = options.keep ?? DECK_IMAGE_KEEP
  return createMiddleware({
    name: 'DeckImageMiddleware',
    wrapModelCall: async (request, handler) => {
      const bearers: number[] = []
      request.messages.forEach((message: BaseMessage, index: number) => {
        if (message.getType() !== 'tool') return
        if (markerIds(textOf(message.content)).length > 0) bearers.push(index)
      })
      if (bearers.length === 0) return handler(request)
      const kept = new Set(bearers.slice(-keep))
      const messages = request.messages.map((message: BaseMessage, index: number) => {
        if (!bearers.includes(index)) return message
        const text = textOf(message.content)
        const original = message as ToolMessage
        const fields = {
          tool_call_id: original.tool_call_id,
          ...(original.name ? { name: original.name } : {}),
          ...(original.id ? { id: original.id } : {}),
        }
        if (kept.has(index)) {
          return new ToolMessage({
            content: deckToolMessageContent(text, store),
            ...fields,
          })
        }
        return new ToolMessage({
          content: text.replace(DECK_IMAGE_MARKER, '（这张截图已略去，要看就重新 look）'),
          ...fields,
        })
      })
      return handler({ ...request, messages })
    },
  })
}
