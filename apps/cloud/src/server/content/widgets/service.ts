import 'server-only'
import {
  ARTIFACTS_PER_SECTION_MAX,
  missingRequiredAssertions,
  normalizeArtifactKey,
  type WidgetIssue,
  type WidgetSpec,
} from '@trend-suite/contracts'
import { listConceptRows } from '@/server/content/plans/repo'
import * as quotesRepo from '@/server/content/quotes/repo'
import { listSourceUnitsByCourse } from '@/server/pipeline/processing/repo'
import * as textbookRepo from '@/server/content/textbook/repo'
import { proveAssertions, type AssertionProof, type WidgetAssertionDeps } from './assertions'
import { materializeWidget } from './materialize'
import * as repo from './repo'

/**
 * 课件落库编排（arch/06 §9/§11/§12）：草稿 → 物化 → 契约严校验 →
 * 逐份断言证明 → 合法份按份落库、失败份返回精确诊断（全败不触库）。
 *
 * 三条铁律在这里收口：
 * - 课件是 spec（数据）不是代码（物化只补机械件，不生成内容）；
 * - 图表数值不由模型生成（spec 只存生成参数，数值按生成器复算）；
 * - 断言必带且必被程序证明（未证过的单份绝不入库）。
 */

export type PersistWidgetsResult = {
  issues: WidgetIssue[]
  notes: string[]
  persisted: number
}

export type WidgetMode = 'replay' | 'batch'
export type WidgetMergeMode = 'replace' | 'append'

/** 落库前的依赖装配（概念词表 / 素材单元 / 本节图示集 / 案例股真实行情）。 */
export async function loadWidgetDeps(courseId: string, sectionId: string): Promise<WidgetAssertionDeps> {
  const [conceptRows, unitRows, figureRows, stocks] = await Promise.all([
    listConceptRows(courseId),
    listSourceUnitsByCourse(courseId),
    textbookRepo.listFigures(courseId, sectionId),
    quotesRepo.listCaseStocks(courseId, sectionId),
  ])
  const barsByCode = new Map<string, Awaited<ReturnType<typeof quotesRepo.barsFor>>>()
  for (const stock of stocks) {
    barsByCode.set(
      stock.code,
      await quotesRepo.barsFor(stock.code, stock.period, stock.window_start, stock.window_end),
    )
  }
  return {
    terms: conceptRows.flatMap((row) => [row.name, ...(row.aliases ?? [])]),
    units: new Map(
      unitRows.map((row) => [
        row.id,
        { assetId: row.asset_id, startMs: row.start_ms, endMs: row.end_ms },
      ]),
    ),
    figureIds: new Set(figureRows.map((row) => row.id)),
    barsByCode,
  }
}

/**
 * 落库一批课件草稿：按份独立检验与证明，通过的份先落库保留（batch 模式支持
 * merge='replace'|'append'），失败的份随 issues 返回给模型增量补交；全批皆败不触库。
 */
export async function persistWidgets(input: {
  courseId: string
  sectionId: string
  drafts: unknown[]
  mode: WidgetMode
  merge?: WidgetMergeMode
}): Promise<PersistWidgetsResult> {
  const issues: WidgetIssue[] = []
  const notes: string[] = []
  const candidates: { index: number; spec: WidgetSpec }[] = []

  for (const [index, draft] of input.drafts.entries()) {
    const materialized = materializeWidget(draft)
    if (!materialized.spec) {
      issues.push(
        ...materialized.issues.map((issue) => ({
          ...issue,
          message: `第 ${index + 1} 份课件：${issue.message}`,
        })),
      )
      continue
    }
    const spec = materialized.spec
    // 步与类型的绑定（arch/06 §2.2）：回放只收 bar-replay-decision，其余批只收其他 10 类。
    const wantsReplay = input.mode === 'replay'
    if (wantsReplay !== (spec.type === 'bar-replay-decision')) {
      issues.push({
        code: 'widget_spec_invalid',
        message: wantsReplay
          ? `第 ${index + 1} 份课件：回放步只接受 bar-replay-decision`
          : `第 ${index + 1} 份课件：bar-replay-decision 只能产在回放步（第 5 步）`,
        detail: spec.type,
      })
      continue
    }
    // 互动实验的 HTML 只能来自创意槽位（write_interactive_artifact），绝不作为 write_widgets 入参。
    if (spec.type === 'interactive-artifact') {
      issues.push({
        code: 'widget_spec_invalid',
        message: `第 ${index + 1} 份课件：互动实验只能经 write_interactive_artifact 生成，不在 write_widgets 清单内`,
        detail: spec.type,
      })
      continue
    }
    const missing = missingRequiredAssertions(spec)
    if (missing.length > 0) {
      issues.push({
        code: 'assertion_missing',
        message: `第 ${index + 1} 份课件缺必带断言：${missing.join('、')}`,
        assertion: missing[0],
      })
      continue
    }
    candidates.push({ index, spec })
  }

  if (candidates.length === 0) return { issues, notes, persisted: 0 }

  const deps = await loadWidgetDeps(input.courseId, input.sectionId)
  const unitIds = new Set(deps.units.keys())
  const proven: { spec: WidgetSpec; proofs: AssertionProof[] }[] = []

  for (const { index, spec } of candidates) {
    // 证据引用必须指向本课程真实存在的素材单元（arch/06 §8「citations ≥1」）。
    const unknownCitation = spec.citations.find((citation) => !unitIds.has(citation))
    if (unknownCitation) {
      issues.push({
        code: 'citation_unknown',
        message: `第 ${index + 1} 份课件引用的素材单元 ${unknownCitation} 不存在`,
        detail: unknownCitation,
      })
      continue
    }
    if (spec.type === 'bar-replay-decision' && !deps.barsByCode.has(spec.code)) {
      issues.push({
        code: 'widget_spec_invalid',
        message: `第 ${index + 1} 份回放课件的案例股 ${spec.code} 不在本节案例股清单内`,
        detail: spec.code,
      })
      continue
    }
    const result = proveAssertions(spec, deps)
    issues.push(
      ...result.issues.map((issue) => ({
        ...issue,
        message: `第 ${index + 1} 份课件：${issue.message}`,
      })),
    )
    if (result.issues.length === 0) proven.push({ spec, proofs: result.proofs })
  }

  if (proven.length === 0) return { issues, notes, persisted: 0 }

  const payloads = proven.map(({ spec, proofs }) => ({
    type: spec.type,
    code: spec.type === 'bar-replay-decision' ? spec.code : null,
    specVersion: spec.specVersion,
    spec: spec as unknown as Record<string, unknown>,
    proofs: proofs.map((proof) => ({
      assertion: proof.name,
      params: (spec.assertions[proof.name] ?? {}) as Record<string, unknown>,
      detail: proof.detail,
    })),
  }))

  let persisted = 0
  if (input.mode === 'replay') {
    for (const payload of payloads) {
      if (payload.code === null) {
        issues.push({
          code: 'widget_spec_invalid',
          message: `回放课件缺 code（正文 :::replay 按 code 定位）`,
        })
        continue
      }
      await repo.upsertWidgetByCode({
        courseId: input.courseId,
        sectionId: input.sectionId,
        type: payload.type,
        code: payload.code,
        specVersion: payload.specVersion,
        spec: payload.spec,
        proofs: payload.proofs,
      })
      persisted += 1
    }
  } else if (input.merge === 'append') {
    await repo.appendSectionWidgets({
      courseId: input.courseId,
      sectionId: input.sectionId,
      widgets: payloads,
    })
    persisted = payloads.length
  } else {
    await repo.replaceSectionWidgets({
      courseId: input.courseId,
      sectionId: input.sectionId,
      widgets: payloads,
    })
    persisted = payloads.length
  }

  return { issues, notes, persisted }
}

/** 互动实验待落库草稿（artifact-service 组装：HTML 已过安检与语法校验）。 */
export type ArtifactDraftInput = {
  key: string
  title: string
  html: string
  citations: string[]
  stockCodes?: string[] | undefined
}

/** 本节已落库互动实验的 key 集（code 列）。 */
export async function listArtifactKeys(courseId: string, sectionId: string): Promise<Set<string>> {
  const rows = await repo.listWidgets(courseId, sectionId)
  return new Set(
    rows.filter((row) => row.type === 'interactive-artifact' && row.code !== null).map((row) => row.code as string),
  )
}

/**
 * 互动实验的引用与配额校验——工具层预检（动创意模型之前）与落库前二次校验
 * 共用这一份，两边判据不会各判各的：
 * - citations 指向本课程真实素材单元（arch/06 §8「citations ≥1」）；
 * - stockCodes 必须是本节案例股且真实行情已在手（行情只经只读桥注入，不在手即空数据）；
 * - key 不超每节配额：覆盖已有 key 不占新配额，本批新 key 按出现顺序占用。
 * 返回 issues（带各份 label 定位）与未通过的份下标。
 */
export function checkArtifactRefs(input: {
  deps: WidgetAssertionDeps
  existingKeys: ReadonlySet<string>
  items: { label: string; key: string; citations: string[]; stockCodes?: string[] | undefined }[]
}): { issues: WidgetIssue[]; failed: number[] } {
  const unitIds = new Set(input.deps.units.keys())
  const keys = new Set(input.existingKeys)
  const issues: WidgetIssue[] = []
  const failed: number[] = []
  for (const [index, item] of input.items.entries()) {
    const unknownCitation = item.citations.find((citation) => !unitIds.has(citation))
    if (unknownCitation) {
      issues.push({
        code: 'citation_unknown',
        message: `${item.label}引用的素材单元 ${unknownCitation} 不存在`,
        detail: unknownCitation,
      })
      failed.push(index)
      continue
    }
    const unknownStock = (item.stockCodes ?? []).find((code) => {
      const bars = input.deps.barsByCode.get(code)
      return !bars || bars.length === 0
    })
    if (unknownStock) {
      issues.push({
        code: 'artifact_stock_unknown',
        message: `${item.label}引用的案例股 ${unknownStock} 不在本节案例股清单内或没有行情——改用清单内的代码，或去掉 stockCodes 做纯参数实验`,
        detail: unknownStock,
      })
      failed.push(index)
      continue
    }
    const key = normalizeArtifactKey(item.key)
    if (!keys.has(key)) {
      if (keys.size >= ARTIFACTS_PER_SECTION_MAX) {
        issues.push({
          code: 'artifact_quota_exceeded',
          message: `${item.label}的 key「${key}」超出每节 ${ARTIFACTS_PER_SECTION_MAX} 份上限——复用已有 key（${
            [...input.existingKeys].join('、') || '无'
          }）覆盖写，或合并实验`,
          detail: key,
        })
        failed.push(index)
        continue
      }
      keys.add(key)
    }
  }
  return { issues, failed }
}

/**
 * 互动实验落库（arch/06 §12）：草稿由 artifact-service 在服务端组装（创意槽位产出
 * 已过工具层安检与语法校验），这里仍是**入库前的程序证明**——断言层与工具层
 * 双跑是有意冗余（工具层给模型快速反馈，断言层才是门槛）。按 key 覆盖写
 * （同节同 key widgetId 不变、version+1），每节 ≤ ARTIFACTS_PER_SECTION_MAX 份。
 */
export async function persistArtifacts(input: {
  courseId: string
  sectionId: string
  drafts: ArtifactDraftInput[]
}): Promise<PersistWidgetsResult> {
  const issues: WidgetIssue[] = []
  const notes: string[] = []
  const candidates: { index: number; spec: Extract<WidgetSpec, { type: 'interactive-artifact' }> }[] = []

  for (const [index, draft] of input.drafts.entries()) {
    const materialized = materializeWidget({
      type: 'interactive-artifact',
      citations: draft.citations,
      key: normalizeArtifactKey(draft.key),
      title: draft.title,
      html: draft.html,
      ...(draft.stockCodes && draft.stockCodes.length > 0 ? { stockCodes: draft.stockCodes } : {}),
    })
    if (!materialized.spec) {
      issues.push(
        ...materialized.issues.map((issue) => ({
          ...issue,
          message: `第 ${index + 1} 份实验：${issue.message}`,
        })),
      )
      continue
    }
    const missing = missingRequiredAssertions(materialized.spec)
    if (missing.length > 0) {
      issues.push({
        code: 'assertion_missing',
        message: `第 ${index + 1} 份实验缺必带断言：${missing.join('、')}`,
        assertion: missing[0],
      })
      continue
    }
    if (materialized.spec.type !== 'interactive-artifact') continue
    candidates.push({ index, spec: materialized.spec })
  }

  if (candidates.length === 0) return { issues, notes, persisted: 0 }

  const [deps, existingKeys] = await Promise.all([
    loadWidgetDeps(input.courseId, input.sectionId),
    listArtifactKeys(input.courseId, input.sectionId),
  ])
  const refs = checkArtifactRefs({
    deps,
    existingKeys,
    items: candidates.map(({ index, spec }) => ({
      label: `第 ${index + 1} 份实验`,
      key: spec.key,
      citations: spec.citations,
      stockCodes: spec.stockCodes,
    })),
  })
  issues.push(...refs.issues)

  const proven: { spec: WidgetSpec; proofs: AssertionProof[] }[] = []
  for (const [position, { index, spec }] of candidates.entries()) {
    if (refs.failed.includes(position)) continue
    const result = proveAssertions(spec, deps)
    issues.push(
      ...result.issues.map((issue) => ({
        ...issue,
        message: `第 ${index + 1} 份实验：${issue.message}`,
      })),
    )
    if (result.issues.length === 0) proven.push({ spec, proofs: result.proofs })
  }

  if (proven.length === 0) return { issues, notes, persisted: 0 }

  for (const { spec, proofs } of proven) {
    if (spec.type !== 'interactive-artifact') continue
    await repo.upsertWidgetByCode({
      courseId: input.courseId,
      sectionId: input.sectionId,
      type: spec.type,
      code: spec.key,
      specVersion: spec.specVersion,
      spec: spec as unknown as Record<string, unknown>,
      proofs: proofs.map((proof) => ({
        assertion: proof.name,
        params: (spec.assertions[proof.name] ?? {}) as Record<string, unknown>,
        detail: proof.detail,
      })),
    })
  }
  return { issues, notes, persisted: proven.length }
}

/**
 * 回放课件的前置条件：本节有案例股且**真实行情已在缓存里**。
 * 行情源不可用 → 不产课件、步照常 done（arch/06 §5.4 的降级口径）。
 */
export async function replayMarketAvailable(courseId: string, sectionId: string): Promise<boolean> {
  const stocks = await quotesRepo.listCaseStocks(courseId, sectionId)
  if (stocks.length === 0) return false
  for (const stock of stocks) {
    const bars = await quotesRepo.barsFor(stock.code, stock.period, stock.window_start, stock.window_end)
    if (bars.length > 0) return true
  }
  return false
}
