import 'server-only'
import type { MediaStage } from '@trend-suite/contracts'
import { JOB_KIND } from '@/server/pipeline/jobs/kinds'
import type { JobHandlers } from '@/server/pipeline/jobs/handlers'
import { runIngestJob, runStageJob } from '@/server/pipeline/jobs/worker'
import { runCurriculumDraft } from '@/server/content/plans/drafter'
import { runProductionRun } from '@/server/production/runner'
import { runAgentChat } from '@/server/agent-chat/engine'
import { recoverAfterDraftFailure } from '@/server/production/append/recovery'

/**
 * worker 分派表的组装点（composition root，arch/02 §4）：唯一同时看见全部
 * 业务域的文件——worker（pipeline 域）自己不 import content / production /
 * agent-chat，各域的任务实现在这里注册进 JobHandlers。新增 kind 必须在这里
 * 注册（JobHandlers 映射类型漏键即编译错）。
 */
export const workerHandlers: JobHandlers = {
  [JOB_KIND.ingest]: runIngestJob,
  [JOB_KIND.mediaStage]: (job) => runStageJob(job, (job.stage ?? 'transcript') as MediaStage),
  /** 起草失败善后（挂起重做骨架决策回灌）是生产域逻辑，从这里注入 content 的起草入口。 */
  [JOB_KIND.curriculumDraft]: (job) => runCurriculumDraft(job, { recoverAfterDraftFailure }),
  [JOB_KIND.productionRun]: runProductionRun,
  /** 会话任务：引擎按「有待处理输入的线程」解析并排空，失败落成 err event
   *  后按成功收口（不重试）；跨线程待处理输入由引擎收口后自行入队续跑。 */
  [JOB_KIND.agentChat]: runAgentChat,
}
