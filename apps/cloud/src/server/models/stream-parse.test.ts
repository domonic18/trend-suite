import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  createAnthropicStreamParser,
  createOpenaiStreamParser,
  type StreamDelta,
} from './stream-parse'

/**
 * 上游流式解析器（arch/08 §3）：喂固定 SSE 文本，断言吐出的语义增量序列。
 *
 * 这层最容易错位——换行风格、分片边界、工具参数分片，任何一处不对都表现为
 * 「对话静默停更」或「工具调用凭空消失」，且在集成环境里极难定位。
 */

/** 把增量序列压成可断言的形状。 */
function shape(deltas: StreamDelta[]): unknown[] {
  return deltas.map((delta) => {
    switch (delta.kind) {
      case 'text':
        return { t: 'text', v: delta.text }
      case 'thinking':
        return { t: 'think', v: delta.text }
      case 'tool_start':
        return { t: 'tool_start', id: delta.id, name: delta.name }
      case 'tool_args':
        return { t: 'tool_args', id: delta.id, v: delta.argsDelta }
      case 'usage':
        return { t: 'usage', in: delta.tokensIn, out: delta.tokensOut }
      case 'done':
        return { t: 'done' }
      case 'error':
        return { t: 'error', v: delta.message }
    }
  })
}

test('anthropic：思考 → 正文 → 工具参数分片 → 用量，顺序不乱', () => {
  const parser = createAnthropicStreamParser()
  const sse = [
    'event: message_start',
    'data: {"type":"message_start","message":{"usage":{"input_tokens":11}}}',
    '',
    'event: content_block_start',
    'data: {"type":"content_block_start","index":0,"content_block":{"type":"thinking"}}',
    '',
    'event: content_block_delta',
    'data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking","thinking":"先想想"}}',
    '',
    'event: content_block_delta',
    'data: {"type":"content_block_delta","index":0,"delta":{"type":"text","text":"你好"}}',
    '',
    'event: content_block_start',
    'data: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_1","name":"get_plan"}}',
    '',
    'event: content_block_delta',
    'data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"a\\":"}}',
    '',
    'event: content_block_delta',
    'data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"1}"}}',
    '',
    'event: message_delta',
    'data: {"type":"message_delta","usage":{"output_tokens":7},"delta":{"stop_reason":"end_turn"}}',
    '',
    'event: message_stop',
    'data: {"type":"message_stop"}',
    '',
    '',
  ].join('\n')

  const deltas = [...parser.push(sse), ...parser.flush()]
  assert.deepEqual(shape(deltas), [
    { t: 'think', v: '先想想' },
    { t: 'text', v: '你好' },
    { t: 'tool_start', id: 'toolu_1', name: 'get_plan' },
    { t: 'tool_args', id: 'toolu_1', v: '{"a":' },
    { t: 'tool_args', id: 'toolu_1', v: '1}' },
    { t: 'usage', in: 11, out: 7 },
    { t: 'done' },
  ])
})

test('anthropic：分片边界任意切都不丢内容（帧在半截）', () => {
  const parser = createAnthropicStreamParser()
  const sse =
    'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text","text":"分片"}}\n\n'
  // 一个字节一个字节喂：帧在中间断开也要能拼回来
  let deltas: StreamDelta[] = []
  for (const char of sse) deltas = deltas.concat(parser.push(char))
  deltas = deltas.concat(parser.flush())
  assert.deepEqual(shape(deltas), [{ t: 'text', v: '分片' }])
})

test('anthropic：CRLF 换行与心跳注释不影响解析', () => {
  const parser = createAnthropicStreamParser()
  const sse =
    ': hb\r\n\r\n' +
    'event: content_block_delta\r\n' +
    'data: {"type":"content_block_delta","index":0,"delta":{"type":"text","text":"行尾"}}\r\n\r\n'
  const deltas = [...parser.push(sse), ...parser.flush()]
  assert.deepEqual(shape(deltas), [{ t: 'text', v: '行尾' }])
})

test('anthropic：官方 text_delta / thinking_delta 照常解析，收尾帧的 input_tokens 为准', () => {
  // message_start 里的 input_tokens 只是首片估算：以 message_delta 的最终计数覆盖。
  const parser = createAnthropicStreamParser()
  const sse = [
    'data: {"type":"message_start","message":{"usage":{"input_tokens":3}}}',
    '',
    'data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"官方思考"}}',
    '',
    'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"官方正文"}}',
    '',
    'data: {"type":"message_delta","usage":{"input_tokens":1200,"output_tokens":8},"delta":{"stop_reason":"end_turn"}}',
    '',
    'data: {"type":"message_stop"}',
    '',
    '',
  ].join('\n')
  const deltas = [...parser.push(sse), ...parser.flush()]
  assert.deepEqual(shape(deltas), [
    { t: 'think', v: '官方思考' },
    { t: 'text', v: '官方正文' },
    { t: 'usage', in: 1200, out: 8 },
    { t: 'done' },
  ])
})

test('anthropic：流里的 error 事件被解析成错误增量', () => {
  const parser = createAnthropicStreamParser()
  const deltas = parser.push('event: error\ndata: {"type":"error","error":{"message":"上游炸了"}}\n\n')
  assert.deepEqual(shape(deltas), [{ t: 'error', v: '上游炸了' }])
})

test('openai：正文、思考、工具调用与 [DONE] 哨兵', () => {
  const parser = createOpenaiStreamParser()
  const sse = [
    'data: {"choices":[{"delta":{"reasoning_content":"想一下"}}]}',
    '',
    'data: {"choices":[{"delta":{"content":"答案"}}]}',
    '',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"get_plan","arguments":""}}]}}]}',
    '',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"{\\"x\\":1}"}}]}}]}',
    '',
    'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":3,"completion_tokens":9}}',
    '',
    'data: [DONE]',
    '',
    '',
  ].join('\n')

  const deltas = [...parser.push(sse), ...parser.flush()]
  assert.deepEqual(shape(deltas), [
    { t: 'think', v: '想一下' },
    { t: 'text', v: '答案' },
    { t: 'tool_start', id: 'call_1', name: 'get_plan' },
    { t: 'tool_args', id: 'call_1', v: '{"x":1}' },
    { t: 'usage', in: 3, out: 9 },
    { t: 'done' },
  ])
})

test('openai：工具参数按 index 归并到同一次调用', () => {
  const parser = createOpenaiStreamParser()
  const sse = [
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_a","function":{"name":"a_tool","arguments":"{\\"k\\":"}}]}}]}',
    '',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"1}"}}]}}]}',
    '',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":1,"id":"call_b","function":{"name":"b_tool","arguments":"{}"}}]}}]}',
    '',
    'data: [DONE]',
    '',
    '',
  ].join('\n')

  const deltas = [...parser.push(sse), ...parser.flush()]
  const args = deltas.filter((delta) => delta.kind === 'tool_args')
  assert.deepEqual(
    args.map((delta) => (delta.kind === 'tool_args' ? [delta.id, delta.argsDelta] : null)),
    [
      ['call_a', '{"k":'],
      ['call_a', '1}'],
      ['call_b', '{}'],
    ],
  )
})

test('anthropic：message_start 的缓存细分（读命中 + 写入）随用量帧带出', () => {
  const parser = createAnthropicStreamParser()
  const sse = [
    'data: {"type":"message_start","message":{"usage":{"input_tokens":100,"cache_read_input_tokens":30,"cache_creation_input_tokens":20}}}',
    '',
    'data: {"type":"message_delta","usage":{"output_tokens":5},"delta":{"stop_reason":"end_turn"}}',
    '',
  ].join('\n')
  const deltas = [...parser.push(sse), ...parser.flush()]
  const usage = deltas.find((delta) => delta.kind === 'usage')
  assert.ok(usage && usage.kind === 'usage')
  assert.deepEqual(
    {
      in: usage.tokensIn,
      out: usage.tokensOut,
      cached: usage.tokensCached,
      reasoning: usage.tokensReasoning,
    },
    { in: 100, out: 5, cached: 50, reasoning: null },
  )
})

test('openai：prompt_tokens_details.cached_tokens 与 reasoning_tokens 被采集', () => {
  const parser = createOpenaiStreamParser()
  const sse = [
    'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":80,"completion_tokens":40,"prompt_tokens_details":{"cached_tokens":64},"completion_tokens_details":{"reasoning_tokens":12}}}',
    '',
    'data: [DONE]',
    '',
    '',
  ].join('\n')
  const deltas = [...parser.push(sse), ...parser.flush()]
  const usage = deltas.find((delta) => delta.kind === 'usage')
  assert.ok(usage && usage.kind === 'usage')
  assert.equal(usage.tokensCached, 64)
  assert.equal(usage.tokensReasoning, 12)
})

test('openai：DeepSeek 的 prompt_cache_hit_tokens 是缓存细分的兼容口径', () => {
  const parser = createOpenaiStreamParser()
  const sse =
    'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":50,"completion_tokens":10,"prompt_cache_hit_tokens":32,"prompt_cache_miss_tokens":18}}\n\n'
  const deltas = [...parser.push(sse), ...parser.flush()]
  const usage = deltas.find((delta) => delta.kind === 'usage')
  assert.ok(usage && usage.kind === 'usage')
  assert.equal(usage.tokensCached, 32)
  assert.equal(usage.tokensReasoning, null)
})

test('usage 细分：厂商没给缓存/思考字段时保持 null，不误记为 0', () => {
  const parser = createOpenaiStreamParser()
  const sse =
    'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":2}}\n\n'
  const deltas = [...parser.push(sse), ...parser.flush()]
  const usage = deltas.find((delta) => delta.kind === 'usage')
  assert.ok(usage && usage.kind === 'usage')
  assert.equal(usage.tokensCached, null)
  assert.equal(usage.tokensReasoning, null)
})
