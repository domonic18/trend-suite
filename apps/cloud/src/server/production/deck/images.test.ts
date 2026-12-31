import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ToolMessage } from '@langchain/core/messages'
import { createDeckImageMiddleware, deckToolMessageContent } from './images'
import { DeckImageStore, DeckRunState } from './state'

/** 图片上下文投影：字节不进 checkpoint，只有最近几轮的截图展开给模型。 */

test('截图存进进程内仓库，记号是 〔图 img_N〕；展开成文本 + image_url 块', () => {
  const store = new DeckImageStore()
  const first = store.add('image/jpeg', 'QUJD')
  const second = store.add('image/jpeg', 'REVG')
  assert.equal(first, '〔图 img_1〕')
  assert.equal(second, '〔图 img_2〕')
  const parts = deckToolMessageContent(`截图：${first} 与 ${second}，另有 ${store.get('img_1') ? '〔图 img_9〕' : ''}`, store)
  assert.equal(parts[0]?.type, 'text')
  assert.deepEqual(parts.slice(1), [
    { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,QUJD' } },
    { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,REVG' } },
  ])
  assert.equal(store.size, 2)
})

test('中间件只展开最近 N 条带图回执，更早的留一句略去说明；state 不被改写', async () => {
  const store = new DeckImageStore()
  const messages = [1, 2, 3, 4].map((index) => {
    const marker = store.add('image/jpeg', index === 4 ? 'Rk9V' : 'QUJD')
    return new ToolMessage({ content: `第 ${index} 版截图 ${marker}`, tool_call_id: `call_${index}` })
  })
  const middleware = createDeckImageMiddleware(store, { keep: 2 })
  const wrapModelCall = (middleware as unknown as {
    wrapModelCall: (request: { messages: unknown[] }, handler: (request: { messages: unknown[] }) => Promise<unknown>) => Promise<unknown>
  }).wrapModelCall
  let seen: ToolMessage[] = []
  await wrapModelCall({ messages }, async (request) => {
    seen = request.messages as ToolMessage[]
    return { ok: true }
  })
  assert.equal(seen.length, 4)
  for (const index of [0, 1]) {
    const content = seen[index]!.content
    assert.equal(typeof content, 'string')
    assert.match(content as string, /这张截图已略去/)
    assert.doesNotMatch(content as string, /〔图 img_/)
  }
  for (const index of [2, 3]) {
    const content = seen[index]!.content as { type: string }[]
    assert.equal(content[1]?.type, 'image_url')
  }
  assert.equal(seen[3]!.tool_call_id, 'call_4')
  // 原始消息（会落 checkpoint 的那一份）仍是纯文本记号
  assert.equal(typeof messages[0]!.content, 'string')
  assert.match(messages[0]!.content as string, /〔图 img_1〕/)
})

test('运行态：保存后的版本号与「看过了」跟踪', () => {
  const state = new DeckRunState({ fragment: '<section class="k-slide"><h2>x</h2></section>', version: 3 })
  assert.equal(state.version, 3)
  assert.equal(state.lookedVersion, -1)
  state.markLooked('light-wide')
  assert.equal(state.lookedVersion, 3)
  state.version += 1
  assert.ok(state.lookedVersion < state.version, '改版后要重新看')
})
