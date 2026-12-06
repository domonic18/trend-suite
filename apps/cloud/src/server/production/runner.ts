import 'server-only'
import { AGENT_EVENT_KIND } from '@trend-suite/contracts'
import { ensureCourseThread } from '@/server/agent-chat/repo'
import { executeSection, type SectionOutcome } from './engine'
import { SectionLiveHub } from './live-hub'
import { recordProgressEvent } from '@/server/agent-chat/progress'
import { findSection, listSections, resetRunningSections } from './repo'
import { MAX_SECTIONS_PARALLEL } from './limits'
import * as jobs from '@/server/pipeline/jobs/repo'
import type { PipelineJobRow } from '@/server/pipeline/jobs/repo'

/**
 * production_run job 执行器（arch/05 §6 节级 Agent）：崩溃先重置孤儿 running 节
 * （整节重跑，产物按工具原子落库、覆盖写——不会产生半成品），节间并行
 * （上限 MAX_SECTIONS_PARALLEL）互不阻塞；一节挂起不影响他节。
 * complete 节天然跳过（只跑 status=pending）——重投即断点续跑。
 */

export async function runProductionRun(job: PipelineJobRow): Promise<void> {
  const courseId = job.course_id
  if (!courseId) {
    await jobs.failJob({
      jobId: job.id,
      code: 'course_not_found',
      message: 'production_run 任务缺少 course_id',
      retryable: false,
    })
    return
  }

  const reset = await resetRunningSections(courseId)
  if (reset > 0) console.log(`[production] 课程 ${courseId} 重置孤儿 running 节 ${reset} 个`)

  const sections = await listSections(courseId)
  const pending = sections.filter((section) => section.status === 'pending')
  if (pending.length === 0) {
    await jobs.completeJob(job.id)
    return
  }
  // 本轮起点入对话流：教师在制作台一眼看到「这轮要产几节」。
  await recordProgressEvent(courseId, 'production', {
    kind: AGENT_EVENT_KIND.productionStarted,
    detail: `本轮制作开始：${pending.length} 节待产，每节一次 Agent 自主完成全部产物。`,
    level: 'info',
  })
  // 过程可见（arch/08 §6）：课程级 live hub 一轮一个——并行节各持 sink，hub 合并
  // 写进生产行键；无线程（课程刚删等）hub 惰性，live 缺席不影响生产。
  const thread = await ensureCourseThread(courseId, 'production').catch(() => null)
  const hub = new SectionLiveHub()
  hub.bind(thread?.id ?? null)
  try {
    const outcomes = await mapPool(pending, MAX_SECTIONS_PARALLEL, (section) =>
      runProductionSection(job.id, courseId, section, hub, thread?.id ?? null),
    )

    const completed = outcomes.filter((o) => o === 'completed').length
    const suspended = outcomes.filter((o) => o === 'suspended').length
    const stopped = outcomes.filter((o) => o === 'stopped').length
    // 停止是教师主动动作：job 记 canceled（不是失败），成果保留，可继续。
    // 只要有节被停下，整轮就不是「成功」——已跑完的节仍留在库里。
    if (stopped > 0) {
      await jobs.cancelJob(job.id)
      return
    }
    if (pending.length > 0 && completed === 0 && suspended === pending.length) {
      await jobs.failJob({
        jobId: job.id,
        code: 'production_suspended',
        message: `全部 ${suspended} 节挂起（复检三连拒或预算触线），请在看板重试`,
        retryable: false,
      })
      await recordProgressEvent(courseId, 'production', {
        kind: AGENT_EVENT_KIND.productionFailed,
        detail: `本轮制作全部挂起：${suspended} 节失败，重试后可续跑。`,
        level: 'err',
      })
      return
    }
    await jobs.completeJob(job.id)
    // 小结卡的计数与挂起节：extra 进事件（契约已声明），前端据此渲染每节重试入口。
    const suspendedSectionIds = pending
      .filter((_, index) => outcomes[index] === 'suspended')
      .map((section) => section.section_id)
    await recordProgressEvent(courseId, 'production', {
      kind: AGENT_EVENT_KIND.productionCompleted,
      detail: `本轮制作收尾：${completed}/${pending.length} 节完成${suspended > 0 ? `，${suspended} 节挂起待人工` : ''}。`,
      level: suspended > 0 ? 'info' : 'ok',
      extra: { completed, total: pending.length, suspendedSectionIds },
    })
  } finally {
    // 整轮收口：清段清行（防重试路径漏摘；live 只是呈现，删不掉也有 TTL 兜底）。
    await hub.clear()
  }
}

/**
 * 单节执行（含节级自动重试）：executeSection 返回 retryable 表示已回 pending，
 * 立即重跑（checkpointer 续跑同一段对话）；节行每次从库里取最新——重试原因与
 * attempts 计数以库为准，不能用 job 起点的旧快照。
 */
async function runProductionSection(
  jobId: string,
  courseId: string,
  section: SectionSnapshot,
  hub: SectionLiveHub,
  threadId: string | null,
): Promise<Exclude<SectionOutcome, 'retryable'>> {
  try {
    for (;;) {
      if (await jobs.isCancelRequested(jobId)) return 'stopped'
      const fresh = await findSection(courseId, section.section_id)
      if (!fresh) return 'suspended'
      const outcome = await executeSection(fresh, jobId, { threadId, hub })
      if (outcome !== 'retryable') return outcome
    }
  } finally {
    // 节收口：摘除分段并按需清行——该节的 live 段只在它产出的过程中在场。
    await hub.remove(section.section_id)
  }
}

type SectionSnapshot = Awaited<ReturnType<typeof listSections>>[number]

/** 节间并行：固定 worker 池，单节异常冒泡由 job 层整体重试。 */
async function mapPool<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let cursor = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      const index = cursor
      cursor += 1
      if (index >= items.length) return
      const item = items[index]
      if (item === undefined) return
      results[index] = await fn(item)
    }
  })
  await Promise.all(workers)
  return results
}
