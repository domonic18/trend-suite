import 'server-only'
import {
  AGENT_BOUND_ACTION,
  AGENT_EVENT_KIND,
  AGENT_NOTE_KIND,
  productionWorkspaceView,
  type ProductionWorkspaceView,
  type SectionQuotesView,
  type SessionUser,
  type SyncQuotesResponse,
} from '@trend-suite/contracts'
import { forbidden, HttpError, notFound } from '@/server/lib/http'
import { getCourseForUser, requireOwnedCourse } from '@/server/content/service'
import { sectionQuotes, syncQuotesForSection } from '@/server/content/quotes/service'
import { findCoursePlanInput } from '@/server/content/plans/repo'
import { resolveCourseOutline } from '@/server/content/plans/outline'
import {
  cancelJob,
  enqueueJob,
  findActiveJobByCourse,
  findJobByCourse,
  requestCancel,
  revokeCancel,
} from '@/server/pipeline/jobs/repo'
import { ensureCourseThread, insertEvent, recordSystemEvent } from '@/server/agent-chat/repo'
import { clearSectionConversation } from '@/server/agent-chat/checkpoint'
import * as repo from './repo'
import { JOB_KIND } from '@/server/pipeline/jobs/kinds'

/**
 * 制作工作区与节动作（arch/05 §6 + arch/08 v9）：工作区视图对 producer 本人可读，
 * admin 兼具 producer 权限（arch/01 角色口径），operator 只读。停止/继续/重试/
 * 审阅在对话里由确认卡选项或 Agent 工具触发 internal 变体执行（教师意图驱动），
 * 权限已在 sendMessage/answer 时校验；HTTP 端点只剩工作区与行情等只读视图。
 */

export async function getProductionWorkspace(
  actor: SessionUser,
  courseId: string,
): Promise<ProductionWorkspaceView> {
  const course = await getCourseForUser(actor, courseId)
  if (actor.role === 'producer' && course.ownerId !== actor.id) {
    throw forbidden('只有课程所属教师可以查看该工作区')
  }
  return getProductionWorkspaceInternal(courseId)
}

/**
 * 工作区读取（线程工具复用）：右栏看板只承载节状态、产物计数与总体进度——
 * 过程呈现由消息流承载（transcript 单源），同一状态推导，不另造真相。
 */
export async function getProductionWorkspaceInternal(courseId: string): Promise<ProductionWorkspaceView> {
  const [sections, planInput] = await Promise.all([
    repo.listSections(courseId),
    findCoursePlanInput(courseId),
  ])
  // 大纲页签的树源：sections 只有叶子节（节标题还带章内课时号前缀），
  // 篇/章层级全在课程目录里——与起草/微调同一份解析口径（文本优先、jsonb 兜底）。
  const outline = resolveCourseOutline(planInput ?? { outline_text: null, outline: null })?.nodes ?? []
  const rows = await Promise.all(
    sections.map(async (section) => ({
      sectionId: section.section_id,
      title: section.title,
      order: section.sort_order,
      status: section.status,
      runStatus: section.run_status,
      runAttempts: section.run_attempts,
      runLastError: section.run_last_error,
      bodyStatus: section.body_status,
      counts: await repo.sectionProductCounts(courseId, section.section_id),
      reviewVerdict: repo.reviewVerdictOf(section),
    })),
  )
  const completed = rows.filter((row) => row.status === 'complete').length
  return productionWorkspaceView.parse({
    courseId,
    sections: rows,
    outline,
    completed,
    total: rows.length,
    pct: rows.length === 0 ? 0 : Math.round((completed / rows.length) * 100),
  })
}

/**
 * 课程级互斥（arch/05 §6）：本课制作任务在跑时不动节状态。
 *
 * runner 的待产节是**一次性快照**（job 起点读一次）——运行中把节翻回 pending
 * 没人捡，任务收口后这节永远没人做；再点重试也救不回来。所以互斥放在课程级：
 * 同一课只允许一个制作任务，改节状态必须等它跑完。
 */
async function assertCourseProductionIdle(courseId: string): Promise<void> {
  const job = await findActiveJobByCourse({ courseId, kind: JOB_KIND.productionRun })
  if (job) {
    throw new HttpError(409, 'production_not_idle', '本课制作任务正在进行中，等本轮结束再操作')
  }
}

/**
 * 节重试（挂起节回 pending）：attempts 清零、原因清空并重投 job。
 * 课程级互斥；节不在挂起态抛 409（无副作用——节状态不动）。
 */
export async function retryProductionSectionInternal(
  courseId: string,
  sectionId: string,
): Promise<void> {
  const section = await repo.findSection(courseId, sectionId)
  if (!section) throw notFound('节不存在')
  await assertCourseProductionIdle(courseId)
  const reset = await repo.retrySectionRun(courseId, sectionId)
  if (!reset) {
    throw new HttpError(409, 'production_not_retryable', '该节不在挂起态，无需重试')
  }
  // 人工重试 = 新对话：旧对话停在 FATAL，续跑模型会拒绝再动笔。
  await clearSectionConversation(courseId, sectionId).catch(() => undefined)
  await enqueueJob({ courseId, kind: JOB_KIND.productionRun, origin: 'agent' })
  await recordSystemEvent(courseId, 'production', AGENT_NOTE_KIND.sectionRetried, `「${section.title}」已重新排队制作（从本节重跑，已落库产物会被覆盖更新）。`, 'info', {
    sectionId,
    sectionTitle: section.title,
  })
}

/**
 * 重做已完成节（审阅确认卡「重做本节」的确定性动作）：complete → pending，
 * 整节重跑、产物覆盖写。课程级互斥；节不在完成态抛 409（无副作用）。
 */
export async function redoSectionInternal(courseId: string, sectionId: string): Promise<void> {
  const section = await repo.findSection(courseId, sectionId)
  if (!section) throw notFound('节不存在')
  await assertCourseProductionIdle(courseId)
  const reset = await repo.reopenSectionRun(courseId, sectionId)
  if (!reset) {
    throw new HttpError(409, 'production_not_reviewable', '只有已完成的节可以重做')
  }
  // 重做 = 新对话：旧对话里「本节已完成」的记忆会让模型直接收工不重做。
  await clearSectionConversation(courseId, sectionId).catch(() => undefined)
  await enqueueJob({ courseId, kind: JOB_KIND.productionRun, origin: 'agent' })
  await recordSystemEvent(courseId, 'production', AGENT_NOTE_KIND.sectionRetried, `「${section.title}」已按审阅意见重做（整节重跑，已落库产物会被覆盖更新）。`, 'info', {
    sectionId,
    sectionTitle: section.title,
  })
}

/**
 * 教师审阅通过（审阅确认卡的确定性动作）：只在节已完成时可标记——
 * 没完成的节没有「审阅通过」可言。与 Agent 自评（placeholder.review）分开记，
 * 教师结论不被后续重跑的自评覆盖。
 */
export async function approveSectionInternal(courseId: string, sectionId: string): Promise<void> {
  const section = await repo.findSection(courseId, sectionId)
  if (!section) throw notFound('节不存在')
  if (section.status !== 'complete') {
    throw new HttpError(409, 'production_not_reviewable', '该节尚未完成制作，不能标记审阅通过')
  }
  await repo.markSectionTeacherApproved(courseId, sectionId)
  await recordSystemEvent(courseId, 'production', AGENT_NOTE_KIND.sectionApproved, `「${section.title}」审阅通过。`, 'ok', {
    sectionId,
    sectionTitle: section.title,
  })
}

/** 节行情视图（看板「产物」面板）：读权限同工作区（producer 本人 / operator / admin）。 */
export async function getSectionQuotes(
  actor: SessionUser,
  courseId: string,
  sectionId: string,
): Promise<SectionQuotesView> {
  const course = await getCourseForUser(actor, courseId)
  if (actor.role === 'producer' && course.ownerId !== actor.id) {
    throw forbidden('只有课程所属教师可以查看该节行情')
  }
  const section = await repo.findSection(courseId, sectionId)
  if (!section) throw notFound('节不存在')
  return sectionQuotes(courseId, sectionId)
}

/**
 * 直连同步行情（教师端需求 T21）：右栏 K 线页签的「同步行情」直接拉行情源，
 * 不经 Agent 工作流。
 *
 * 执行点与节内 write_case_stocks 落库后的自动同步同源（`syncQuotesForSection`）
 * ——差别只是不排队：教师当场拿到 bars，K 线立刻重画。仍要留痕进对话流
 * （quotes_resynced 事件），右栏直连也走同一条变更叙事。
 *
 * **不设课程级互斥**：直连取数不改节运行状态，只按 (code, period, trade_date)
 * 幂等 upsert 行情缓存——与 runner 同时写也是同一份源数据，不会漂移。
 * 教师在制作中想看 K 线，不该被挡在门外。
 *
 * 源不可用 ≠ 失败：逐股记 unavailable、不写 bar、已采到的真实缓存保留，绝不编造。
 */
export async function syncSectionQuotesInternal(
  courseId: string,
  sectionId: string,
): Promise<SyncQuotesResponse> {
  const section = await repo.findSection(courseId, sectionId)
  if (!section) throw notFound('节不存在')
  const output = await syncQuotesForSection(courseId, sectionId)
  if (output.perStock.length === 0) {
    throw new HttpError(409, 'production_not_retryable', '本节还没有案例股，先让 Agent 选好案例股再同步行情')
  }
  const unavailable = output.perStock.filter((item) => item.status === 'unavailable').length
  await recordSystemEvent(
    courseId,
    'production',
    AGENT_NOTE_KIND.quotesResynced,
    `「${section.title}」的案例股行情已直接拉取（${output.perStock.length - unavailable} 只到数` +
      `${unavailable > 0 ? ` / ${unavailable} 只源不可用` : ''}）。`,
    unavailable > 0 ? 'info' : 'ok',
    { sectionId, sectionTitle: section.title },
  )
  return {
    quotes: await sectionQuotes(courseId, sectionId),
    perStock: output.perStock.map((item) => ({
      code: item.code,
      status: item.status,
      bars: item.bars,
      reason: item.reason ?? null,
    })),
  }
}

/** 直连同步行情（HTTP 入口）：写动作权限同其他课程写动作（producer 本人 / admin；operator 只读）。 */
export async function syncSectionQuotes(
  actor: SessionUser,
  courseId: string,
  sectionId: string,
): Promise<SyncQuotesResponse> {
  await requireOwnedCourse(actor, courseId)
  return syncSectionQuotesInternal(courseId, sectionId)
}

// ---------------------------------------------------------------- 停止 / 继续（教师端需求 T21，对话动作）

/**
 * 停止制作：**工具边界**安全中止。
 *
 * 在途工具落定即停——工具产物要么已落库要么没动笔，不会有半成品；已完成产物
 * 保留。被停节回 pending，继续时整节重跑、产物覆盖更新。
 * 停在具体节时补发「如何继续」确认卡（arch/08 §4.2）：「继续制作」绑定确定性
 * 动作，由答案处理器执行，不经模型。
 */
export async function stopProductionInternal(courseId: string): Promise<{
  sectionId: string | null
  sectionTitle: string | null
}> {
  const job = await findJobByCourse({ courseId, kind: JOB_KIND.productionRun })
  if (!job || (job.status !== 'running' && job.status !== 'queued')) {
    throw new HttpError(409, 'production_not_running', '当前没有在跑的制作任务，无需停止')
  }
  const point = await stopPointOf(courseId)
  if (job.status === 'queued') {
    // 还没开跑：直接取消 job，没有任何产物需要保留。
    await cancelJob(job.id)
  } else {
    // 在跑：置取消请求，runner 在工具边界读到后安全中止。
    await requestCancel(job.id)
  }
  await recordSystemEvent(
    courseId,
    'production',
    AGENT_NOTE_KIND.productionStopped,
    point.sectionId
      ? `已停止：「${point.sectionTitle ?? ''}」制作中止——已落库的产物保留，改完可继续`
      : '已停止：本轮尚未有节在跑',
    'info',
    { sectionId: point.sectionId, sectionTitle: point.sectionTitle },
  )
  if (point.sectionId) {
    const thread = await ensureCourseThread(courseId, 'production')
    if (thread) {
      await insertEvent(
        thread.id,
        AGENT_EVENT_KIND.ask,
        {
          question: `制作停在「${point.sectionTitle ?? ''}」。接下来怎么处理？`,
          options: [
            {
              label: '继续制作',
              description: '从停下的节接着跑，已完成节不重跑',
              recommended: true,
              action: AGENT_BOUND_ACTION.resumeProduction,
            },
            { label: '先去调整内容', description: '暂不继续，稍后在对话里吩咐「继续制作」' },
          ],
          source: 'server',
          sectionId: point.sectionId,
          sectionTitle: point.sectionTitle,
        },
      ).catch(() => undefined)
    }
  }
  return { sectionId: point.sectionId, sectionTitle: point.sectionTitle }
}

/**
 * 继续制作：接着停下的地方跑（待产节从本节重做，产物覆盖更新）。
 *
 * 三种落点：
 * ① 没有活跃 job（已停完）→ 新入队一个 job（终态 job 不复活）。
 * ② job 在跑但**停止请求还没被 worker 读到**（正走在工具边界）→ 撤销停止请求，
 *    同一个 job 继续跑。不新建 job：同一课的活跃 job 有唯一索引，
 *    新 worker 起来还会重置孤儿 running 节，可能与旧 worker 抢同一节。
 * ③ job 确实在跑 → 409（继续无意义）。
 */
export async function resumeProductionInternal(courseId: string): Promise<void> {
  const job = await findJobByCourse({ courseId, kind: JOB_KIND.productionRun })
  if (job && job.status === 'running') {
    if (!job.cancel_requested) {
      throw new HttpError(409, 'production_already_running', '制作已经在跑了，无需继续')
    }
    await revokeCancel(job.id)
  } else if (job && job.status === 'queued') {
    throw new HttpError(409, 'production_already_running', '制作已经在跑了，无需继续')
  }
  await enqueueJob({ courseId, kind: JOB_KIND.productionRun, origin: 'agent' })
  await recordSystemEvent(
    courseId,
    'production',
    AGENT_NOTE_KIND.productionResumed,
    '继续制作：待产节接着跑，已完成节不重跑。',
    'info',
  )
}

// ---------------------------------------------------------------- 停止点推导

type StopPoint = {
  sectionId: string | null
  sectionTitle: string | null
}

/** 当前正在跑的那节（停在哪）：没有 running 节 = 还没开跑或已停在工具边界。 */
async function stopPointOf(courseId: string): Promise<StopPoint> {
  const running = await repo.listRunningSections(courseId)
  const section = running[0]
  if (!section) return { sectionId: null, sectionTitle: null }
  return { sectionId: section.section_id, sectionTitle: section.title }
}
