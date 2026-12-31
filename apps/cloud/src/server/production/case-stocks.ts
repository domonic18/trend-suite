import 'server-only'
import { z } from 'zod/v4'
import { persistCaseStocks, readbackQuotes, syncQuotesForSection } from '@/server/content/quotes/service'

/**
 * 案例股工具（arch/06 §5.1）：文章版与页版两条生产车道共用同一份选型约束与落库
 * 动作——案例股一落库即同步行情并读回，之后的行情类工具才可用。共用实现放这里，
 * 两条车道各自包成自己的工具（描述文案可以不同，行为只有一份）。
 */

/** 入参格式硬规矩（与 production/tools.ts 同口径）：数组不包对象、布尔与数字不加引号。 */
export const CASE_STOCK_FORMAT_RULES =
  '- 入参格式：数组直接写 [...]，不要包成 {"item":[...]}；布尔值直接写 true/false，不加引号；数字直接写数字，不加引号。'

// 案例股：2–4 只，窗口不早于 2024-03（更早用 1w）。
export const caseStockProduct = (): z.ZodType =>
  z.object({
    stocks: z
      .array(
        z.object({
          code: z.string().regex(/^\d{6}$/),
          name: z.string().min(1).max(20),
          exchange: z.enum(['SH', 'SZ']),
          period: z.enum(['1d', '1w']),
          windowStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          windowEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
          events: z.array(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), label: z.string().min(1).max(30) })).max(5),
        }),
      )
      .min(2)
      .max(4),
  })

export async function persistCaseStocksAndSync(
  courseId: string,
  sectionId: string,
  product: unknown,
): Promise<string> {
  const count = await persistCaseStocks(courseId, sectionId, product)
  // 行情同步/读回是确定性步骤（免 LLM）：案例股一落库即同步。
  const sync = await syncQuotesForSection(courseId, sectionId)
  const readback = await readbackQuotes(courseId, sectionId)
  const unavailable = sync.perStock.filter((item) => item.status === 'unavailable').length
  const note = unavailable > 0 ? `（${unavailable} 只源不可用，已用占位降级）` : ''
  const covered = readback.perStock.filter((item) => item.marketStatus === 'ok').length
  return `案例股 ${count} 只已落库${note}，行情读回 ${covered}/${readback.perStock.length} 只窗口覆盖完整。`
}
