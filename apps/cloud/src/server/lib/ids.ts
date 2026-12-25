import { randomBytes } from 'node:crypto'
import { idPrefix, type IdKind } from '@trend-suite/contracts'

/**
 * ID 生成（arch/01 §2.4）：前缀 + 固定长度 hex，与 contracts 的 idShape 一致。
 * 会话令牌与额度流水长度加倍（32 hex）——后者沿用既有 `led_` 行的形状。
 */
export function newId(kind: IdKind): string {
  const bytes = kind === 'session' || kind === 'ledger' ? 16 : 8
  return `${idPrefix[kind]}_${randomBytes(bytes).toString('hex')}`
}
