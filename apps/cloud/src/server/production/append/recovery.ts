import 'server-only'
import { withTransaction } from '@/server/lib/db'
import { findOpenThread, setThreadPhase } from '@/server/agent-runtime/repo'
import { findPendingRebuildDecision } from '@/server/content/plans/sections-repo'
import * as repo from './repo'

/**
 * 重做骨架构起草任务终态失败时的收尾（arch/05 §10）：挂起的重建决策标 failed
 * （释放唯一索引可重试）、删掉占位草案（不留无主草案）、线程 phase 翻回 production。
 * 没有挂起决策时是空操作（普通起草失败不碰任何东西）。
 */
export async function recoverAfterDraftFailure(courseId: string, reason: string): Promise<boolean> {
  const pending = await findPendingRebuildDecision(courseId)
  if (!pending) return false
  await withTransaction(async (tx) => {
    await repo.markDecisionFailedTx(tx, pending.id, reason)
    await repo.deletePlaceholderDraftTx(tx, courseId, pending.id)
  })
  const thread = await findOpenThread(courseId)
  if (thread) await setThreadPhase(thread.id, 'production')
  return true
}
