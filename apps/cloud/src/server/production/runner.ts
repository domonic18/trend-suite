import 'server-only'
import { AGENT_EVENT_KIND, AGENT_NOTE_KIND } from '@trend-suite/contracts'
import { ensureCourseThread, insertEvent, openRunStarts, recordSystemEvent } from '@/server/agent-runtime/repo'
import { executeSection, type SectionOutcome } from './engine'
import { SectionLiveHub } from './live-hub'
import { markCoursePlanItem, openCoursePlan } from './plan-board'
import { findSection, listSections, resetRunningSections } from './repo'
import { MAX_SECTIONS_PARALLEL } from './limits'
import * as jobs from '@/server/pipeline/jobs/repo'
import type { PipelineJobRow } from '@/server/pipeline/jobs/repo'

/**
 * production_run job 执行器（arch/05 §6 节级 Agent + arch/08 §4.2）：崩溃先重置
 * 孤儿 running 节并给失联节轮补写 run_ended{interrupted}（整节重跑，产物按工具
 * 原子落库、覆盖写——不会产生半成品），节间并行（上限 MAX_SECTIONS_PARALLEL）
 * 互不阻塞；一节挂起不影响他节。complete 节天然跳过（只跑 status=pending）——
 * 重投即断点续跑。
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
  // 过程可见（arch/08 §4.2）：课程级 live hub 一轮一个——并行节各持 sink，hub 合并
  // 写进生产行键；无线程（课程刚删等）hub 惰性，live 缺席不影响生产。
  const thread = await ensureCourseThread(courseId, 'production').catch(() => null)
  if (thread) await reclaimStaleSectionRuns(thread.id)
  // 本轮起点入对话流：教师在制作台一眼看到「这轮要产几节」，并写课程级总执行计划。
  await recordSystemEvent(
    courseId,
    'production',
    AGENT_NOTE_KIND.productionStarted,
    `本轮制作开始：${pending.length} 节待产，每节一次 Agent 自主完成全部产物。`,
    'info',
  )
  if (thread) await openCoursePlan(thread.id, courseId, sections)
  const hub = new SectionLiveHub()
  hub.bind(thread?.id ?? null)
  hub.startHeartbeat()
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
        message: `全部 ${suspended} 节挂起（复检三连拒或预算触线），可在对话里重试`,
        retryable: false,
      })
      await recordSystemEvent(
        courseId,
        'production',
        AGENT_NOTE_KIND.productionFailed,
        `本轮制作全部挂起：${suspended} 节失败，重试后可续跑。`,
        'err',
      )
      return
    }
    await jobs.completeJob(job.id)
    // 小结：挂起节各有 section_suspended 留痕（带 retryable，前端就地重试），
    // 这里只报总账。
    await recordSystemEvent(
      courseId,
      'production',
      AGENT_NOTE_KIND.productionCompleted,
      `本轮制作收尾：${completed}/${pending.length} 节完成${suspended > 0 ? `，${suspended} 节挂起待人工` : ''}。`,
      suspended > 0 ? 'info' : 'ok',
    )
  } finally {
    // 整轮收口：清段清行停心跳（防重试路径漏摘；live 只是呈现，删不掉也有 TTL 兜底）。
    await hub.clear()
  }
}

/**
 * 崩溃重认领（section 车道，arch/08 §1 不变量 2）：给失联节轮补写
 * run_ended{interrupted}——worker 崩溃 = 轮次没有收口，界面据此转「已中断」，
 * 不存在心跳剧场。节本身已被 resetRunningSections 回 pending，本轮自动续跑。
 */
async function reclaimStaleSectionRuns(threadId: string): Promise<void> {
  const stale = await openRunStarts(threadId, 'section').catch(() => [])
  for (const row of stale) {
    await insertEvent(
      threadId,
      AGENT_EVENT_KIND.runEnded,
      { outcome: 'interrupted', summary: '这节制作因服务重启而中断，已自动续跑。' },
      { runId: row.run_id },
    ).catch(() => undefined)
    if (row.section_id) await markCoursePlanItem(threadId, row.section_id, 'pending')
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
      if (outcome === 'stopped') {
        // 停止后马上继续（revokeCancel 已清请求）：被停节已回 pending，
        // 同一个 job 接着重跑——不新建 job（活跃 job 唯一索引）。
        if (!(await jobs.isCancelRequested(jobId))) continue
        return 'stopped'
      }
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
