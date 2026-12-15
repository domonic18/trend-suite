import 'server-only'
import * as textbookRepo from '@/server/content/textbook/repo'
import * as widgetsRepo from '@/server/content/widgets/repo'
import * as quotesRepo from '@/server/content/quotes/repo'
import { promptText } from '@/server/prompts/catalog'
import { renderDesign } from './brief'
import { designOf, findSection } from './repo'

/**
 * 重试对账（arch/05 §7 失败分级）：重试分两类——模型行为类失败（评审未放行）续跑
 * 同一 checkpointer 对话，对话连续性有用（模型记得写到哪、被拒过什么）；LLM 侧失败
 * （超时 / 上游 / 截断 / 空 JSON）换新对话：旧对话往往正是超时的原因（越续越长），
 * 续跑只会更快再超时、白烧尝试次数。新对话没有记忆，已落库产物从库装配成清单
 * （resync）当首条用户消息——权威状态在产物表，不从旧对话猜。
 */

/** 评审未放行失败的分类码（run_last_error 前缀）：模型行为类 → 续跑对话。 */
export const REVIEW_PENDING_CODE = 'review_pending'

export type SectionRetryKind = 'continue' | 'fresh'

/** 上一轮失败原因 → 本轮对话处置：首轮 / 崩溃续跑 / 评审未放行续跑；其余（LLM 侧码、
 *  不带码的意外错误）一律换新对话——对话状态不可信时不赌。 */
export function retryKindOf(lastError: string | null | undefined): SectionRetryKind {
  if (!lastError) return 'continue'
  return lastError.startsWith(`${REVIEW_PENDING_CODE}: `) ? 'continue' : 'fresh'
}

/**
 * 已落库产物清单：每件产物一行「产物：状态」，已落库的带关键标识（案例股代码、
 * 图示 id·kind·caption、课件 type#code），教学设计带全文——换新对话后续写的产物
 * 仍要按它来。行首「- 名：已写 / 已落草稿」是稳定形态（mock 据此跳过已落库的）。
 */
export async function resyncProgressOf(courseId: string, sectionId: string): Promise<string> {
  const [section, content, figures, widgets, stocks] = await Promise.all([
    findSection(courseId, sectionId),
    textbookRepo.findSectionContent(courseId, sectionId),
    textbookRepo.listFigures(courseId, sectionId),
    widgetsRepo.listWidgets(courseId, sectionId),
    quotesRepo.listCaseStocks(courseId, sectionId),
  ])
  if (!section) return '（节不存在）'
  const design = designOf(section)
  const lines =
    design !== null
      ? ['- 教学设计：已写', ...renderDesign(design).split('\n').map((line) => `  ${line}`)]
      : ['- 教学设计：未写']
  lines.push(
    stocks.length > 0
      ? `- 案例股：已写（${stocks.map((row) => `${row.code} ${row.name}`).join('、')}）`
      : '- 案例股：未写',
  )
  lines.push(
    figures.length > 0
      ? [
          `- 图示：已写（${figures.length} 张）`,
          ...figures.map((row) => `  - ${row.id} [${row.kind}] ${row.caption}`),
        ].join('\n')
      : '- 图示：未写',
  )
  const replay = widgets.filter((row) => row.type === 'bar-replay-decision')
  const artifacts = widgets.filter((row) => row.type === 'interactive-artifact')
  const plain = widgets.filter((row) => row.type !== 'bar-replay-decision' && row.type !== 'interactive-artifact')
  lines.push(replay.length > 0 ? `- 回放课件：已写（${replay.map((row) => row.code ?? row.id).join('、')}）` : '- 回放课件：未写')
  lines.push(
    plain.length > 0
      ? `- 课件：已写（${plain.map((row) => `${row.type}#${row.code ?? row.id}`).join('、')}）`
      : '- 课件：未写',
  )
  lines.push(
    artifacts.length > 0 ? `- 互动实验：已写（${artifacts.map((row) => row.code ?? row.id).join('、')}）` : '- 互动实验：未写',
  )
  const body = content?.body ?? null
  lines.push(
    section.body_status === 'draft' && body
      ? `- 正文：已落草稿（${body.length} 字）`
      : section.body_status === 'rejected'
        ? '- 正文：上一版未通过检查（需重写）'
        : '- 正文：未写',
  )
  return lines.join('\n')
}

/** 重试的首条用户消息（模板 production.kickoff.resync）；清单装配失败退回普通 kickoff。 */
export async function resyncKickoffOf(courseId: string, sectionId: string): Promise<string> {
  const progress = await resyncProgressOf(courseId, sectionId).catch((err: unknown) => {
    console.log(`[production] 节 ${courseId}/${sectionId} 对账清单装配失败：${err instanceof Error ? err.message : String(err)}`)
    return ''
  })
  return progress ? promptText('production.kickoff.resync', { progress }) : promptText('production.kickoff')
}
