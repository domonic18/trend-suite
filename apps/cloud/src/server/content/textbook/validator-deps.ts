import 'server-only'
import { normalizeArtifactKey } from '@trend-suite/contracts'
import * as quotesRepo from '@/server/content/quotes/repo'
import * as widgetsRepo from '@/server/content/widgets/repo'
import { listSourceUnitsByCourse } from '@/server/pipeline/processing/repo'
import * as textbookRepo from './repo'
import { conceptTerms } from './section-content'
import type { ValidatorDeps } from './validator'

export type ValidatorBundle = {
  deps: ValidatorDeps
  /** 本节全部课件行（完整性检查复用，免二次查询）。 */
  widgets: widgetsRepo.WidgetRow[]
  /** 本节全部图示行（完整性检查复用：投影到学员视图须可渲染）。 */
  figures: textbookRepo.FigureRow[]
}

/**
 * 正文校验依赖装配（arch/05 §12）：生产复检、轻量编辑保存拦截、就绪度、发布终检
 * 都从这里取同一份依赖——图示集 / source units / 案例股与真实交易日 / 概念术语 /
 * 本节回放课件。四路并行取数，交易日逐股顺序读回（与自 recheckSectionDraft 抽出前
 * 完全一致的调用序，生产复检行为不变）。
 */
export async function loadValidatorBundle(courseId: string, sectionId: string): Promise<ValidatorBundle> {
  const [figureRows, unitRows, stocks, terms] = await Promise.all([
    textbookRepo.listFigures(courseId, sectionId),
    listSourceUnitsByCourse(courseId),
    quotesRepo.listCaseStocks(courseId, sectionId),
    conceptTerms(courseId),
  ])
  // v2 溯源块依赖（arch/06 §2.4）：案例窗口、真实交易日、本节回放课件。
  const caseWindows = new Map(stocks.map((stock) => [stock.code, { from: stock.window_start, to: stock.window_end }]))
  const tradingDays = new Map<string, Set<string>>()
  for (const stock of stocks) {
    const days = await quotesRepo.tradingDays(stock.code, stock.window_start, stock.window_end)
    tradingDays.set(stock.code, new Set(days))
  }
  const widgets = await widgetsRepo.listWidgets(courseId, sectionId)
  const replayCodes = new Map<string, number>()
  const labKeys = new Map<string, number>()
  for (const row of widgets) {
    if (!row.code) continue
    if (row.type === 'bar-replay-decision') {
      replayCodes.set(row.code, (replayCodes.get(row.code) ?? 0) + 1)
    } else if (row.type === 'interactive-artifact') {
      const key = normalizeArtifactKey(row.code)
      labKeys.set(key, (labKeys.get(key) ?? 0) + 1)
    }
  }
  return {
    deps: {
      figureIds: new Set(figureRows.map((row) => row.id)),
      units: new Map(
        unitRows.map((row) => [
          row.id,
          { assetId: row.asset_id, startMs: row.start_ms, endMs: row.end_ms },
        ]),
      ),
      stockCodes: new Set(stocks.map((stock) => stock.code)),
      terms,
      caseWindows,
      tradingDays,
      replayCodes,
      labKeys,
    },
    widgets,
    figures: figureRows,
  }
}

export async function loadValidatorDeps(courseId: string, sectionId: string): Promise<ValidatorDeps> {
  return (await loadValidatorBundle(courseId, sectionId)).deps
}
