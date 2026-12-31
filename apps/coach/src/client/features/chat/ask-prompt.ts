import type { Translate } from '../../lib/errors.js'

/**
 * 「问这一节 / 选中即问」的预填文本：只留短引导语，不拼节标题——
 * 检索范围只走结构化上下文（buildQaContext），标题混进问题文本会稀释云端词法打分。
 * 云端 normalizeQuestion 对旧版「关于这一节《标题》：」模板仍做兼容剥离。
 */
export function buildAskPrompt(t: Translate, selectedText: string | null): string {
  return selectedText === null ? t('section.askPrompt') : t('course.selectionPrompt', { text: selectedText })
}
