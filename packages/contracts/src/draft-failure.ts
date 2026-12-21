/**
 * 起草失败的归因与短句（arch/08 §4.3）：同一句「起草失败」下面可能是完全
 * 不同的事，教师该做什么也不同。两套文案并存是刻意的——服务端短句进
 * agent_events 与 run_ended 摘要（记录口径），浏览器归因带行动指引与
 * retryable（横幅口径）；码表只在契约维护一份，两侧不各自认码。
 *
 * 生成阶段没有模型轮次：失败呈现只看起草 job 的 errorCode / errorMessage；
 * retryable 决定横幅给不给「重新起草」按钮——重试就是再入队一次起草
 * （不经模型对话），配额与素材理解缺失重试也没用。
 */

export type DraftFailure = {
  /** 给教师看的一句话（已经含该怎么办）。 */
  text: string
  /** true = 给「重新起草」按钮（再入队一次可能就好了）；false = 重试也没用。 */
  retryable: boolean
}

/** 失败原因码 → 服务端短句（agent_events / run_ended 摘要用，不带行动指引）。 */
export function draftFailureShortText(code: string, message: string): string {
  switch (code) {
    case 'llm_timeout':
      return '模型响应超时（上游忙或推理耗时过长）'
    case 'llm_upstream':
      return '上游模型服务返回错误'
    case 'llm_truncated':
      return '模型输出被截断，内容不完整'
    case 'llm_bad_json':
      return '模型输出不是合法 JSON'
    case 'llm_schema':
      return '模型输出不符合约定结构'
    case 'material_not_understood':
      return '所选素材还没有理解结果'
    case 'plan_self_check_failed':
      return '规划自检连续未通过，已转人工'
    default:
      return message || code
  }
}

/** 素材理解缺失是素材页的事：重试解决不了，也不该由这里代劳。 */
const NOT_RETRYABLE_TEXT: Record<string, string> = {
  material_not_understood: '所选素材还没有理解结果——请到素材页点「重跑理解」后再试',
}

/** 参数与内容类失败：改目标或目录后重新提交才有可能过。 */
const INPUT_TEXT: Record<string, string> = {
  plan_input_missing: '课程目标缺失——补齐目标后重新提交',
  outline_draft_empty: 'Agent 没能拟出目录——补充课程目标或素材后重新提交',
  llm_schema: '模型输出不符合格式——调整课程目标或人工目录后重新提交',
  llm_bad_json: '模型输出不是合法 JSON——调整课程目标或人工目录后重新提交',
  plan_self_check_failed: '规划自检连续未通过——按下面列出的问题修掉后重新提交',
}

/**
 * 上游侧的问题：不是课程内容写错了，改目标或目录也解决不了——
 * 直接重试才是该给的动作（模型慢、上游抖动、输出被截断都归这里）。
 */
const UPSTREAM_TEXT: Record<string, string> = {
  llm_timeout: '模型响应超时（上游忙或推理耗时过长）',
  llm_network: '模型连接失败',
  llm_truncated: '模型输出被截断，内容不完整',
}

const QUOTA_PATTERN = /429|配额|用量上限|quota|rate.?limit/i

export function classifyDraftFailure(job: {
  errorCode: string | null
  errorMessage: string | null
} | null): DraftFailure {
  const code = job?.errorCode ?? null
  const message = job?.errorMessage ?? ''

  if (code && NOT_RETRYABLE_TEXT[code]) {
    return { text: `起草失败：${NOT_RETRYABLE_TEXT[code]}`, retryable: false }
  }
  if (code === 'llm_upstream' && QUOTA_PATTERN.test(message)) {
    return {
      text: '起草失败：模型配额已用尽（上游返回 429），这不是课程内容的问题——请联系运营处理配额，改目录或目标也解决不了。',
      retryable: false,
    }
  }
  if (code && INPUT_TEXT[code]) {
    return { text: `起草失败：${INPUT_TEXT[code]}`, retryable: true }
  }
  if (code && UPSTREAM_TEXT[code]) {
    return {
      text: `起草失败：${UPSTREAM_TEXT[code]}。这是上游模型的问题，改课程目标或目录也没用——直接重试即可。`,
      retryable: true,
    }
  }
  if (code === 'llm_upstream') {
    return {
      text: '起草失败：模型服务暂时不可用，稍后重试即可，不用改课程目标或目录。',
      retryable: true,
    }
  }
  return {
    text: `起草失败：${message || code || '未知原因'}。调整课程目标或人工目录后可重新提交。`,
    retryable: true,
  }
}
