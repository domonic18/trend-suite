import 'server-only'
import { LLM_ERROR, type LlmErrorCode } from '@trend-suite/contracts'

export { LLM_ERROR, type LlmErrorCode }

export type LlmPurpose = 'llm' | 'vlm' | 'image'

export class LlmError extends Error {
  /** true = 可重试（网络/超时/429/5xx/坏 JSON/截断）；false = 终态失败（配置缺失、schema 不符）。 */
  readonly retryable: boolean
  readonly code: LlmErrorCode
  /** 上游已返回时的用量（失败调用也要入台账，否则重试的花费不可见）。 */
  readonly tokensIn: number | null
  readonly tokensOut: number | null
  readonly tokensCached: number | null
  readonly tokensReasoning: number | null

  constructor(
    message: string,
    options: {
      retryable: boolean
      code: LlmErrorCode
      tokensIn?: number | null
      tokensOut?: number | null
      tokensCached?: number | null
      tokensReasoning?: number | null
    },
  ) {
    super(message)
    this.name = 'LlmError'
    this.retryable = options.retryable
    this.code = options.code
    this.tokensIn = options.tokensIn ?? null
    this.tokensOut = options.tokensOut ?? null
    this.tokensCached = options.tokensCached ?? null
    this.tokensReasoning = options.tokensReasoning ?? null
  }
}

export type LlmChannel = {
  modelId: string
  model: string
  provider: string
  protocol: 'openai' | 'anthropic'
  baseUrl: string
  apiKey: string
}
