import 'server-only'
import {
  anthropicCached,
  createAnthropicStreamParser,
  createOpenaiStreamParser,
  openaiCached,
  openaiReasoning,
  type StreamParser,
} from './stream-parse'
import { LlmError } from './errors'

/**
 * 协议适配器（arch/07 §9）：openai / anthropic 两协议的 wire 面知识只此一份——
 * 端点路径、鉴权头、流解析器、非流式 payload 的正文/用量/截断提取。
 * 任务级网关（gateway.ts）与 Agent 通道（models/channel.ts）共用，
 * 新增协议 = 加一个 adapter，不再在调用点写三元。
 */

export type LlmProtocol = 'openai' | 'anthropic'

export type LlmUsageTuple = {
  tokensIn: number | null
  tokensOut: number | null
  tokensCached: number | null
  tokensReasoning: number | null
}

export type ProtocolAdapter = {
  protocol: LlmProtocol
  /** 端点路径，拼在 baseUrl 之后。 */
  endpoint: (baseUrl: string) => string
  /** 鉴权与协议头（content-type 由调用方随 body 补）。 */
  headers: (apiKey: string) => Record<string, string>
  createStreamParser: () => StreamParser
  /** 非流式 payload 的用量提取（cached/reasoning 细分归一，厂商没给为 null）。 */
  parseUsage: (payload: unknown) => LlmUsageTuple
  /** 非流式 payload 的截断判定（openai finish_reason=length / anthropic stop_reason=max_tokens）。 */
  isTruncated: (payload: unknown) => boolean
  /** 非流式 payload 的正文提取（工具调用/思考的提取是 Agent 通道自己的事，不在这层）。 */
  textOf: (payload: unknown) => string
}

const OPENAI_ADAPTER: ProtocolAdapter = {
  protocol: 'openai',
  endpoint: (baseUrl) => `${baseUrl}/chat/completions`,
  headers: (apiKey) => ({ authorization: `Bearer ${apiKey}` }),
  createStreamParser: createOpenaiStreamParser,
  parseUsage: (payload) => {
    const usage = (payload as { usage?: Parameters<typeof openaiCached>[0] }).usage
    return {
      tokensIn: usage?.prompt_tokens ?? null,
      tokensOut: usage?.completion_tokens ?? null,
      tokensCached: openaiCached(usage),
      tokensReasoning: openaiReasoning(usage),
    }
  },
  isTruncated: (payload) =>
    (payload as { choices?: { finish_reason?: string }[] }).choices?.[0]?.finish_reason === 'length',
  textOf: (payload) => {
    const content = (payload as { choices?: { message?: { content?: unknown } }[] }).choices?.[0]?.message
      ?.content
    return typeof content === 'string' ? content : ''
  },
}

const ANTHROPIC_ADAPTER: ProtocolAdapter = {
  protocol: 'anthropic',
  endpoint: (baseUrl) => `${baseUrl}/v1/messages`,
  headers: (apiKey) => ({ 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' }),
  createStreamParser: createAnthropicStreamParser,
  parseUsage: (payload) => {
    const usage = (payload as { usage?: Parameters<typeof anthropicCached>[0] }).usage
    return {
      tokensIn: usage?.input_tokens ?? null,
      tokensOut: usage?.output_tokens ?? null,
      tokensCached: anthropicCached(usage),
      tokensReasoning: null,
    }
  },
  isTruncated: (payload) => (payload as { stop_reason?: string }).stop_reason === 'max_tokens',
  textOf: (payload) =>
    ((payload as { content?: { type?: string; text?: unknown }[] }).content ?? [])
      .filter((block) => block.type === 'text' && typeof block.text === 'string')
      .map((block) => block.text as string)
      .join(''),
}

/**
 * ai_models.protocol → LlmProtocol。未知值直接终态失败：迁移 005 的 CHECK 与
 * PROTOCOLS_BY_PURPOSE 已保证 llm/vlm 用途只落 openai/anthropic（minimax 仅 asr，
 * asr 客户端自理），走到 throw 只可能是直改库的脏数据——静默按 openai 发请求
 * 只会把排障引向「上游 404」的歧路。
 */
export function resolveLlmProtocol(raw: string): LlmProtocol {
  if (raw === 'anthropic') return 'anthropic'
  if (raw === 'openai') return 'openai'
  throw new LlmError(`模型条目协议非法：${raw}（仅支持 openai / anthropic）`, {
    retryable: false,
    code: 'model_not_configured',
  })
}

export function adapterOf(protocol: LlmProtocol): ProtocolAdapter {
  return protocol === 'anthropic' ? ANTHROPIC_ADAPTER : OPENAI_ADAPTER
}
