import 'server-only'
import {
  AGENT_NOTE_KIND,
  widgetSpec,
  type BodyEditResponse,
  type CaseStockEvent,
  type KlineEditRequest,
  type KlineEditResponse,
  type MarketPeriod,
  type RevertRequest,
  type SessionUser,
  type WidgetSpec,
} from '@trend-suite/contracts'
import { recordSystemEvent } from '@/server/agent-runtime/repo'
import { requireOwnedCourse } from '@/server/content/service'
import {
  assertSectionEditable,
  commitBody,
  type WidgetSnapshot,
} from '@/server/content/textbook/body-commit'
import { proveAssertions } from '@/server/content/widgets/assertions'
import * as widgetsRepo from '@/server/content/widgets/repo'
import { loadWidgetDeps } from '@/server/content/widgets/service'
import { badRequest, conflict, HttpError, notFound } from '@/server/lib/http'
import * as repo from './repo'
import {
  CaseStockRecheckError,
  exchangeOf,
  recheckCaseStocks,
  sectionQuotes,
  syncQuotesForSection,
  type RecheckedStock,
} from './service'

/**
 * 案例股属性编辑（教师端需求 T17；arch/06 §5）：改代码 / 周期 / 起始时间走生产同一条
 * 复检与同步链路（recheckCaseStocks → syncQuotesForSection），改代码同步改写正文引用
 * 与回放课件并按新行情重证断言——证明不过即回滚清单、422。正文、课件、修订留痕与
 * 教材编辑共用 body-commit 一条保存管线（完整性检查 + 乐观锁 + 同一事务）。
 */

type StockInput = {
  id?: string
  code: string
  name: string
  exchange: 'SH' | 'SZ'
  period: MarketPeriod
  windowStart: string
  windowEnd: string
  events: CaseStockEvent[]
  notes: string[]
}

/** 带 id：失败回滚时按原行原样还原，教师手里的 stockId 不会失效。 */
const toInput = (row: repo.CaseStockRow): StockInput => ({
  id: row.id,
  code: row.code,
  name: row.name,
  exchange: row.exchange,
  period: row.period,
  windowStart: row.window_start,
  windowEnd: row.window_end,
  events: row.events,
  notes: row.notes,
})

function snapshotOf(
  row: widgetsRepo.WidgetRow,
  validations: widgetsRepo.WidgetValidationRow[],
): WidgetSnapshot {
  return {
    id: row.id,
    type: row.type,
    code: row.code ?? '',
    specVersion: row.spec_version,
    spec: row.spec,
    proofs: validations
      .filter((proof) => proof.widget_id === row.id && proof.status === 'pass')
      .map((proof) => ({ assertion: proof.assertion, params: proof.params, detail: proof.detail })),
  }
}

function rowOf(snapshot: WidgetSnapshot, courseId: string, sectionId: string): widgetsRepo.WidgetRow {
  const at = new Date()
  return {
    id: snapshot.id,
    course_id: courseId,
    section_id: sectionId,
    type: snapshot.type,
    code: snapshot.code === '' ? null : snapshot.code,
    spec_version: snapshot.specVersion,
    version: 1,
    spec: snapshot.spec,
    created_at: at,
    updated_at: at,
  }
}

function validationRowsOf(snapshot: WidgetSnapshot): widgetsRepo.WidgetValidationRow[] {
  return snapshot.proofs.map((proof) => ({
    widget_id: snapshot.id,
    assertion: proof.assertion,
    status: 'pass' as const,
    params: proof.params,
    detail: proof.detail,
    proven_at: new Date(),
  }))
}

/** 改代码同步改写正文引用：[[stock:OLD|…]] 锚与 :::replay / :::annotation 开行的 code=OLD（含引号写法）。 */
export function rewriteStockCode(body: string, from: string, to: string): string {
  const anchor = new RegExp(String.raw`\[\[stock:${from}\|`, 'g')
  const attr = new RegExp(String.raw`(code=("?)?)${from}(?!\d)`, 'g')
  return body
    .replace(anchor, `[[stock:${to}|`)
    .split('\n')
    .map((line) => (/^:::\s*(replay|annotation)\b/.test(line.trim()) ? line.replace(attr, `$1${to}`) : line))
    .join('\n')
}

export async function editCaseStock(
  actor: SessionUser,
  courseId: string,
  sectionId: string,
  input: KlineEditRequest,
): Promise<KlineEditResponse> {
  await requireOwnedCourse(actor, courseId)
  const { section, content } = await assertSectionEditable(courseId, sectionId, input.baseHash)
  if (content.body === null) throw conflict('正文尚未落库，无法编辑案例股')
  const stocks = await repo.listCaseStocks(courseId, sectionId)
  const target = stocks.find((stock) => stock.id === input.stockId)
  if (!target) throw notFound('案例股不存在')

  // 1. 应用 patch：落窗外的事件剔除并提示；交易所随新代码推导。
  const warnings: string[] = []
  const code = input.patch.code ?? target.code
  const windowStart = input.patch.windowStart ?? target.window_start
  const kept = target.events.filter((event) => event.date >= windowStart && event.date <= target.window_end)
  if (kept.length !== target.events.length) {
    const dropped = target.events.filter((event) => !kept.includes(event))
    warnings.push(`事件 ${dropped.map((event) => `「${event.label}」`).join('、')} 不在新窗口内，已剔除`)
  }
  const exchange = exchangeOf(code)
  if (!exchange) throw new HttpError(422, 'edit_rejected', `股票 ${code} 不是支持的 A 股代码段`)
  const next: StockInput = {
    code,
    name: target.name,
    exchange,
    period: input.patch.period ?? target.period,
    windowStart,
    windowEnd: target.window_end,
    events: kept,
    notes: [],
  }
  const others = stocks.filter((stock) => stock.id !== input.stockId).map(toInput)
  if (others.some((stock) => stock.code === code)) {
    throw badRequest(`代码 ${code} 已在本节案例股清单内`, { path: 'code', message: `代码 ${code} 已在清单内` })
  }

  // 2. 云端复检（2–4 只 / 窗口 / 周期深度）：不过即 422，库未动。
  let rechecked: RecheckedStock[]
  try {
    rechecked = recheckCaseStocks({ stocks: [...others, next] })
  } catch (err) {
    if (err instanceof CaseStockRecheckError) throw new HttpError(422, 'edit_rejected', err.message)
    throw err
  }
  const after = rechecked.find((stock) => stock.code === code)!
  warnings.push(...after.notes)
  const codeChanged = after.code !== target.code
  const marketChanged = codeChanged || after.period !== target.period || after.windowStart !== target.window_start

  // 3. 清单先落库（完整性依赖与行情同步都按库内清单读）；后续任一步失败回滚清单。
  await repo.replaceCaseStocks(courseId, sectionId, rechecked)
  try {
    if (input.fetch) {
      const output = await syncQuotesForSection(courseId, sectionId)
      for (const item of output.perStock) {
        if (item.status === 'unavailable') warnings.push(`${item.code} 行情源不可用：${item.reason ?? '未知原因'}`)
      }
    }

    // 4. 回放课件：代码 / 显式周期随之改写，按新行情重证断言；不过 → 回滚 → 422。
    const widgets = await widgetsRepo.listWidgets(courseId, sectionId)
    const validations = await widgetsRepo.listValidations(widgets.map((widget) => widget.id))
    const replayAll = widgets.filter((widget) => widget.type === 'bar-replay-decision')
    const touched = replayAll.filter((widget) => widget.code === target.code)
    const beforeWidgets = replayAll.map((widget) => snapshotOf(widget, validations))
    let nextWidgets = beforeWidgets
    if (touched.length > 0 && marketChanged) {
      const deps = await loadWidgetDeps(courseId, sectionId)
      const rewritten: WidgetSnapshot[] = []
      const issues: string[] = []
      for (const widget of touched) {
        const parsed = widgetSpec.safeParse(widget.spec)
        if (!parsed.success || parsed.data.type !== 'bar-replay-decision') {
          issues.push(`课件 ${widget.id} 的 spec 不合契约`)
          continue
        }
        const spec = {
          ...parsed.data,
          code: after.code,
          ...(parsed.data.period !== undefined ? { period: after.period } : {}),
        } as WidgetSpec
        const result = proveAssertions(spec, deps)
        if (result.issues.length > 0) {
          issues.push(...result.issues.map((issue) => issue.message))
          continue
        }
        rewritten.push({
          id: widget.id,
          type: 'bar-replay-decision',
          code: after.code,
          specVersion: spec.specVersion,
          spec: spec as unknown as Record<string, unknown>,
          proofs: result.proofs.map((proof) => ({
            assertion: proof.name,
            params: (spec.assertions[proof.name] ?? {}) as Record<string, unknown>,
            detail: proof.detail,
          })),
        })
      }
      if (issues.length > 0) {
        throw new HttpError(
          422,
          'edit_rejected',
          `${codeChanged ? '新代码行情未就绪，回放课件断言不成立' : '改后行情不满足回放课件断言'}：${issues.join('；')}`,
        )
      }
      nextWidgets = [...beforeWidgets.filter((widget) => !touched.some((row) => row.id === widget.id)), ...rewritten]
    }
    const body = codeChanged ? rewriteStockCode(content.body, target.code, after.code) : content.body

    // 5. 正文 + 课件 + 修订同一事务（完整性按新清单与新课件判）。
    const touchedIds = new Set(touched.map((widget) => widget.id))
    const result = await commitBody({
      actor,
      courseId,
      sectionId,
      body,
      kind: 'kline',
      skipStructureGuard: true,
      snapshot: {
        before: { stocks: stocks.map(toInput), widgets: beforeWidgets },
        after: { stocks: rechecked, widgets: nextWidgets },
      },
      widgets: {
        rows: [
          ...widgets.filter((widget) => widget.type !== 'bar-replay-decision'),
          ...nextWidgets.map((widget) => rowOf(widget, courseId, sectionId)),
        ],
        validations: [
          ...validations.filter((proof) => !touchedIds.has(proof.widget_id)),
          ...nextWidgets.flatMap(validationRowsOf),
        ],
      },
      inTransaction: async (tx) => {
        for (const widget of touched) await widgetsRepo.deleteWidget(widget.id, tx)
        for (const widget of nextWidgets) {
          if (!touchedIds.has(widget.id)) continue
          await widgetsRepo.upsertWidgetByCode(
            {
              courseId,
              sectionId,
              type: widget.type,
              code: widget.code,
              specVersion: widget.specVersion,
              spec: widget.spec,
              proofs: widget.proofs,
            },
            tx,
          )
        }
      },
    })
    const changed = [
      input.patch.code !== undefined ? '代码' : null,
      input.patch.period !== undefined ? '周期' : null,
      input.patch.windowStart !== undefined ? '起始时间' : null,
    ].filter((item): item is string => item !== null)
    await recordSystemEvent(
      courseId,
      'production',
      AGENT_NOTE_KIND.caseStocksEdited,
      `「${section.title}」案例股 ${target.code}${codeChanged ? ` 改为 ${after.code}` : ''}：${changed.join('、')}已更新为 ${after.period}、${after.windowStart} 起（行情${input.fetch ? '已重新拉取' : '沿用缓存'}）。`,
      warnings.length > 0 ? 'info' : 'ok',
      { sectionId, sectionTitle: section.title },
    )
    return {
      content: result.content,
      quotes: await sectionQuotes(courseId, sectionId),
      revision: result.revision,
      warnings,
    }
  } catch (err) {
    await repo
      .replaceCaseStocks(courseId, sectionId, stocks.map(toInput))
      .catch((err) => console.error('[quotes] 回滚案例股池失败（股池可能停留半更新态）', err))
    throw err
  }
}

// ---------------------------------------------------------------- K 线修订回退

type KlineSnapshot = { body: string; stocks: StockInput[]; widgets: WidgetSnapshot[] }

function parseKlineSnapshot(snapshot: Record<string, unknown>): KlineSnapshot {
  const { body, stocks, widgets } = snapshot
  if (typeof body !== 'string' || !Array.isArray(stocks) || !Array.isArray(widgets)) {
    throw conflict('这笔 K 线修订的快照不完整，无法回退')
  }
  return {
    body,
    stocks: stocks as StockInput[],
    widgets: widgets.filter(
      (item): item is WidgetSnapshot =>
        typeof item === 'object' && item !== null && typeof (item as WidgetSnapshot).code === 'string',
    ),
  }
}

/** 回退 K 线修订 = 还原清单 / 回放课件 / 正文三元后走同一条保存管线（kind='revert'）。 */
export async function revertKlineRevision(
  actor: SessionUser,
  courseId: string,
  sectionId: string,
  snapshot: Record<string, unknown>,
  input: RevertRequest,
): Promise<BodyEditResponse> {
  const before = parseKlineSnapshot(snapshot)
  await assertSectionEditable(courseId, sectionId)
  const stocks = await repo.listCaseStocks(courseId, sectionId)
  const widgets = await widgetsRepo.listWidgets(courseId, sectionId)
  const validations = await widgetsRepo.listValidations(widgets.map((widget) => widget.id))
  const replayAll = widgets.filter((widget) => widget.type === 'bar-replay-decision')

  let restored: RecheckedStock[]
  try {
    restored = recheckCaseStocks({ stocks: before.stocks })
  } catch (err) {
    throw conflict(`修订快照无法重放：${(err as Error).message}`)
  }
  await repo.replaceCaseStocks(courseId, sectionId, restored)
  try {
    const result = await commitBody({
      actor,
      courseId,
      sectionId,
      body: before.body,
      kind: 'revert',
      skipStructureGuard: true,
      ...(input.note !== undefined ? { note: input.note } : {}),
      snapshot: {
        before: { stocks: stocks.map(toInput), widgets: replayAll.map((widget) => snapshotOf(widget, validations)) },
        after: { stocks: restored, widgets: before.widgets },
      },
      widgets: {
        rows: [
          ...widgets.filter((widget) => widget.type !== 'bar-replay-decision'),
          ...before.widgets.map((widget) => rowOf(widget, courseId, sectionId)),
        ],
        validations: [
          ...validations.filter((proof) => !replayAll.some((widget) => widget.id === proof.widget_id)),
          ...before.widgets.flatMap(validationRowsOf),
        ],
      },
      inTransaction: async (tx) => {
        for (const widget of replayAll) await widgetsRepo.deleteWidget(widget.id, tx)
        for (const widget of before.widgets) {
          await widgetsRepo.upsertWidgetByCode(
            {
              courseId,
              sectionId,
              type: widget.type,
              code: widget.code,
              specVersion: widget.specVersion,
              spec: widget.spec,
              proofs: widget.proofs,
            },
            tx,
          )
        }
      },
    })
    return { content: result.content, revision: result.revision }
  } catch (err) {
    await repo
      .replaceCaseStocks(courseId, sectionId, stocks.map(toInput))
      .catch((err) => console.error('[quotes] 回滚案例股池失败（股池可能停留半更新态）', err))
    throw err
  }
}
