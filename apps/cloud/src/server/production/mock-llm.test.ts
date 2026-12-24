import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LOAD_TOOLS_NAME } from './tool-directory'
import { startMockLlm } from './mock-llm'

/**
 * mock 对「已加载折叠工具」的判定与服务端中间件同一口径：只认确认过的加载回执。
 * CI 实案：停止落在 load_tools 执行前 → 回执 CANCELED → 续跑时 mock 按历史里有
 * load_tools 调用就跳过加载直接硬调写工具，被中间件拦下又不再加载——死循环到 OOM。
 */

const SYSTEM = '节上下文：course_id=crs_mock，section_id=n2，标题「mock」。'

function transcript(loadReceipt: string) {
  return [
    { role: 'system', content: SYSTEM },
    { role: 'user', content: '开始本节的制作。' },
    {
      role: 'assistant',
      content: '',
      tool_calls: [
        { id: 'c1', type: 'function', function: { name: LOAD_TOOLS_NAME, arguments: '{"tool":"write_section_design"}' } },
      ],
    },
    { role: 'tool', tool_call_id: 'c1', content: loadReceipt },
    { role: 'assistant', content: '收到，本轮到此为止。' },
    { role: 'user', content: '开始本节的制作。' },
  ]
}

async function nextToolCallOf(mock: { url: string }, loadReceipt: string): Promise<string> {
  const res = await fetch(mock.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ messages: transcript(loadReceipt) }),
  })
  assert.equal(res.status, 200)
  const body = (await res.json()) as {
    choices: { message: { tool_calls?: { function: { name: string } }[] } }[]
  }
  return body.choices[0]?.message.tool_calls?.[0]?.function.name ?? ''
}

test('mock：load_tools 回执是 CANCELED 时不算已加载——续跑先重新 load_tools，不硬调写工具', async () => {
  const mock = await startMockLlm()
  try {
    assert.equal(
      await nextToolCallOf(mock, 'CANCELED: 已收到停止请求——不要再调用任何工具，直接结束本轮工作。'),
      LOAD_TOOLS_NAME,
    )
    assert.equal(
      await nextToolCallOf(mock, 'REJECTED: load_tools 参数必须是 {"query":"..."} 或 {"tool":"..."} 二选一'),
      LOAD_TOOLS_NAME,
      '被拒的加载同样不算',
    )
  } finally {
    await mock.close()
  }
})

test('mock：确认过的加载回执不重复加载，直接调对应写工具', async () => {
  const mock = await startMockLlm()
  try {
    assert.equal(
      await nextToolCallOf(mock, JSON.stringify({ ok: true, loaded: ['write_section_design'] })),
      'write_section_design',
    )
  } finally {
    await mock.close()
  }
})
