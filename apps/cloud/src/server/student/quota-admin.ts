import 'server-only'
import { isQuotaGrantRole } from '@trend-suite/contracts'
import type { SessionUser, UserRole } from '@trend-suite/contracts'
import { conflict, notFound } from '@/server/lib/http'
import { query, queryOne } from '@/server/lib/db'
import { newId } from '@/server/lib/ids'
import * as repo from './repo'

/**
 * 运营侧账号额度（运营台需求 A3–A4）：账号列表用量汇总、单账号余额与流水、
 * 发放额度。余额口径与学员端一致：`SUM(delta)`，展示时负余额按 0；
 * 发放走 `ops_grant` 原因并强制幂等键（重复提交同键只入一笔）。
 */

export type QuotaUsage = { balance: number; consumed: number }

export type QuotaLedgerEntry = {
  id: string
  delta: number
  reason: string
  summary: string | null
  createdAt: string
}

function toEntry(row: repo.LedgerRow): QuotaLedgerEntry {
  return {
    id: row.id,
    delta: row.delta,
    reason: row.reason,
    summary: row.summary,
    createdAt: row.created_at.toISOString(),
  }
}

async function consumedOf(userId: string): Promise<number> {
  const row = await queryOne<{ consumed: string | null }>(
    `SELECT SUM(CASE WHEN delta < 0 THEN -delta ELSE 0 END) AS consumed
       FROM quota_ledger WHERE user_id = $1`,
    [userId],
  )
  return Math.max(0, Number(row?.consumed ?? 0))
}

/** 全部账号的余额 / 累计消耗（一条聚合查询，列表页直接合并）。 */
export async function quotaOverview(): Promise<Map<string, QuotaUsage>> {
  const rows = await query<{ user_id: string; balance: string | null; consumed: string | null }>(
    `SELECT user_id,
            SUM(delta) AS balance,
            SUM(CASE WHEN delta < 0 THEN -delta ELSE 0 END) AS consumed
       FROM quota_ledger
      GROUP BY user_id`,
  )
  return new Map(
    rows.map((row) => [
      row.user_id,
      {
        balance: Math.max(0, Number(row.balance ?? 0)),
        consumed: Math.max(0, Number(row.consumed ?? 0)),
      },
    ]),
  )
}

/** 单账号额度详情：余额、累计消耗与最近 20 条流水。 */
export async function getAccountQuota(
  userId: string,
): Promise<{ userId: string; balance: number; consumed: number; ledger: QuotaLedgerEntry[] }> {
  const user = await queryOne<{ id: string }>('SELECT id FROM users WHERE id = $1', [userId])
  if (!user) throw notFound('账号不存在')
  const [balance, consumed, ledger] = await Promise.all([
    repo.balanceOf(userId),
    consumedOf(userId),
    repo.listLedger(userId, 20),
  ])
  return {
    userId,
    balance: Math.max(0, balance),
    consumed,
    ledger: ledger.map(toEntry),
  }
}

/** 发放额度：目标须为学员或管理员（quotaGrantRoles）；同幂等键重放返回既有流水，不重复加额。 */
export async function grantQuota(
  actor: SessionUser,
  userId: string,
  input: { delta: number; note?: string | undefined; idempotencyKey: string },
): Promise<{ balance: number; entry: QuotaLedgerEntry }> {
  const user = await queryOne<{ id: string; role: string }>(
    'SELECT id, role FROM users WHERE id = $1',
    [userId],
  )
  if (!user) throw notFound('账号不存在')
  if (!isQuotaGrantRole(user.role as UserRole)) {
    throw conflict('只能向学员或管理员账号发放额度')
  }

  const row = await repo.insertLedgerEntryIfAbsent({
    id: newId('ledger'),
    userId,
    delta: input.delta,
    reason: 'ops_grant',
    refId: actor.id,
    idempotencyKey: `ops_grant:${input.idempotencyKey}`,
    summary: input.note ?? '运营发放额度',
  })
  const balance = await repo.balanceOf(userId)
  return { balance: Math.max(0, balance), entry: toEntry(row) }
}
