import 'server-only'

/**
 * Agent 轮次失败的教师口径归一（纯函数）：上游报错（含整段 JSON 响应体）
 * 不该原样怼给教师——归一成「发生了什么 + 该找谁」的一句话，兜底分支才带
 * 原始摘要（截断）供排查。大纲生成页与对话流都读这条 detail。
 */

const PATTERNS: { re: RegExp; text: string }[] = [
  {
    re: /429|配额|用量上限|额度|quota|rate.?limit|token ?plan|积分|insufficient/i,
    text: '模型额度已用尽——请联系运营补充额度或更换模型',
  },
  {
    re: /\b40[13]\b|鉴权|密钥无效|api ?key|unauthorized|forbidden/i,
    text: '模型密钥无效或无权限——请联系运营检查模型配置',
  },
  {
    re: /没有可用模型|未配置模型|无可用模型|no (default )?model|model_not_configured|未绑定/i,
    text: '还没有可用的模型配置——请联系运营在运营控制台配置并绑定',
  },
  {
    re: /超时|timeout|etimedout/i,
    text: '模型响应超时——稍后重试',
  },
  {
    re: /连接失败|网络|network|enotfound|econnrefused|econnreset|fetch failed|service unavailable/i,
    text: '模型连接失败——稍后重试',
  },
]

export function friendlyRunError(message: string): string {
  for (const { re, text } of PATTERNS) {
    if (re.test(message)) return text
  }
  const brief = message.replace(/\s+/g, ' ').slice(0, 120)
  return `模型调用失败——稍后重试或联系运营（${brief}）`
}