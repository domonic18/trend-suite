/**
 * LLM 错误码单源清单（arch/07 §9/§10）：抛点字面量与消费方（不可用降级、
 * 人话映射）都以它为准——LlmError.code 的类型由它派生，没登记的码在抛点
 * 和比对处都是编译错误。新增码先登记这里；给教师看的解释不在此维护
 * （走各消费方的人话映射）。
 */
export const LLM_ERROR = {
  modelNotConfigured: 'model_not_configured',
  budgetExhausted: 'budget_exhausted',
  canceled: 'llm_canceled',
  timeout: 'llm_timeout',
  network: 'llm_network',
  upstream: 'llm_upstream',
  truncated: 'llm_truncated',
  badJson: 'llm_bad_json',
  schema: 'llm_schema',
  emptyContent: 'llm_empty_content',
  thinkingOverflow: 'llm_thinking_overflow',
  textOverflow: 'llm_text_overflow',
  internal: 'llm_internal',
  imageProtocolUnsupported: 'image_protocol_unsupported',
  imageTimeout: 'image_timeout',
  imageUpstream: 'image_upstream',
  imageNetwork: 'image_network',
  imageEmpty: 'image_empty',
  imageInternal: 'image_internal',
} as const

export type LlmErrorCode = (typeof LLM_ERROR)[keyof typeof LLM_ERROR]
