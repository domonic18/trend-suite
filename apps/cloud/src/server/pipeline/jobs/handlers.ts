import 'server-only'
import type { JobKind } from './kinds'
import type { PipelineJobRow } from './repo'

/**
 * worker 任务分派注册表（arch/02 §4）：kind → 处理函数。
 *
 * worker 只认这张表、不再 import 各域实现——pipeline 是最底层业务域，不能
 * 反向依赖 content / production / agent-chat。组装在 composition root
 * （src/server/worker-handlers.ts，域外）完成；JobHandlers 以 JobKind 为键，
 * 新增 kind 不注册就过不了编译。
 */

export type JobHandler = (job: PipelineJobRow) => Promise<void>

export type JobHandlers = { [K in JobKind]: JobHandler }
