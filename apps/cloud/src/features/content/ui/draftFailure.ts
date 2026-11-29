/**
 * 起草失败的归因（纯函数）：同一句「起草失败」下面可能是完全不同的事，
 * 教师该做什么也不同——上游配额用尽要去联系运营，参数/内容问题才该改目标或目录重提。
 *
 * 行动按钮统一走对话流（arch/08 §1 不变量 6）：按钮不直接干活，只把意图说给 Agent，
 * 动作与结果都留在对话流里；素材页自己的事（重跑理解）不在这儿给按钮。
 */

export type DraftFailureKind = 'quota' | 'input' | 'upstream' | 'unknown'

export type DraftFailure = {
  kind: DraftFailureKind
  /** 给教师看的一句话（已经含该怎么办）。 */
  text: string
  /** 横幅上的行动按钮；null = 没有可点的动作。 */
  action: { label: string; message: string } | null
}

/** 「和 Agent 重新梳理一遍再提交」——目标或目录要改时走这条。 */
const REDRAFT_MESSAGE = '上次方案起草失败了。请和我一起把课程目标与目录重新梳理一遍，再提交一版方案。'

/** 「直接重试」——上游抖了一下，改内容也没用。 */
const RETRY_MESSAGE = '上次方案起草失败是上游模型的问题（不是课程内容写错了），请直接重新提交一版方案。'

/**
 * 失败原因码 → 该怎么跟教师说。
 * action 为 null 的原因码不在这里给按钮（素材页的事不该由对话流代劳）。
 */
const INPUT_CODES: Record<string, { text: string; action: DraftFailure['action'] }> = {
  material_not_understood: {
    text: '所选素材还没有理解结果——请到素材页点「重跑理解」后再试',
    action: null,
  },
  plan_input_missing: { text: '课程目标缺失——补齐目标后重新提交', action: { label: '去修改重提', message: REDRAFT_MESSAGE } },
  outline_draft_empty: { text: 'Agent 没能拟出目录——补充课程目标或素材后重新提交', action: { label: '去修改重提', message: REDRAFT_MESSAGE } },
  llm_schema: { text: '模型输出不符合格式——调整课程目标或人工目录后重新提交', action: { label: '去修改重提', message: REDRAFT_MESSAGE } },
  llm_bad_json: { text: '模型输出不是合法 JSON——调整课程目标或人工目录后重新提交', action: { label: '去修改重提', message: REDRAFT_MESSAGE } },
  plan_self_check_failed: { text: '规划自检连续未通过——按下面列出的问题修掉后重新提交', action: { label: '去修改重提', message: REDRAFT_MESSAGE } },
}

/**
 * 上游侧的问题：不是课程内容写错了，改目标或目录也解决不了——
 * 直接重试才是该给的动作（模型慢、上游抖动、输出被截断都归这里）。
 */
const UPSTREAM_CODES: Record<string, string> = {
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

  if (code && INPUT_CODES[code]) {
    const entry = INPUT_CODES[code]
    return { kind: 'input', text: `起草失败：${entry.text}`, action: entry.action }
  }
  if (code === 'llm_upstream' && QUOTA_PATTERN.test(message)) {
    return {
      kind: 'quota',
      text: '起草失败：模型配额已用尽（上游返回 429），这不是课程内容的问题——请联系运营处理配额，改目录或目标也解决不了。',
      action: null,
    }
  }
  if (code && UPSTREAM_CODES[code]) {
    return {
      kind: 'upstream',
      text: `起草失败：${UPSTREAM_CODES[code]}。这是上游模型的问题，改课程目标或目录也没用——直接重试即可。`,
      action: { label: '重新提交', message: RETRY_MESSAGE },
    }
  }
  if (code === 'llm_upstream') {
    return {
      kind: 'upstream',
      text: '起草失败：模型服务暂时不可用，稍后重试即可，不用改课程目标或目录。',
      action: { label: '重新提交', message: RETRY_MESSAGE },
    }
  }
  return {
    kind: 'unknown',
    text: `起草失败：${message || code || '未知原因'}。调整课程目标或人工目录后可重新提交。`,
    action: { label: '去修改重提', message: REDRAFT_MESSAGE },
  }
}
