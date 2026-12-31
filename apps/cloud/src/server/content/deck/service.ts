import 'server-only'
import type { DeckView } from '@trend-suite/contracts'
import * as quotesRepo from '@/server/content/quotes/repo'
import { assembleDeckDoc, type DeckStock } from './assemble'
import { loadFrameBytes, sectionDeckContext, type SectionFrame } from './frames'
import { deckKit } from './kit'
import { sanitizeDeckFragment, type DeckInfo } from './sanitizer'

/**
 * 页版读取（arch/06 §14）：清洗后的片段 → 装配好的整页。预览、学员端与生产端的
 * 「眼睛」共用这一条装配路径——看到的与学员看到的是同一份。
 * 片段未过白名单（不该发生：落库前已过）时返回 null，由调用方按「暂不可读」处理。
 */

export type LoadedDeck = {
  view: DeckView
  /** 片段里的证据锚引用的素材单元（节内原片片段列表用）。 */
  unitIds: string[]
  info: DeckInfo
  warnings: string[]
}

const PERIOD_LABEL: Record<string, string> = { '1d': '日线（前复权）', '1w': '周线（前复权）' }

/** 片段里的证据锚（`data-unit`）引用了哪些素材单元——播放签发等只取锚的场景不必装配整页。 */
export function deckUnitRefsOf(html: string): string[] {
  const clean = sanitizeDeckFragment(html)
  return clean.ok ? clean.info.unitIds : []
}

export async function loadDeckView(input: {
  courseId: string
  sectionId: string
  /** 清洗后的片段（sections.deck_html）。 */
  html: string
  sectionTitle: string
  courseTitle: string
}): Promise<LoadedDeck | null> {
  const clean = sanitizeDeckFragment(input.html)
  if (!clean.ok) return null
  const [stocks, context] = await Promise.all([
    quotesRepo.listCaseStocks(input.courseId, input.sectionId),
    sectionDeckContext(input.courseId, input.sectionId),
  ])
  const frames = context.frames
  const frameByRef = new Map<string, SectionFrame>()
  frames.forEach((frame, index) => {
    frameByRef.set(`#${index + 1}`, frame)
    frameByRef.set(String(index + 1), frame)
    frameByRef.set(frame.id, frame)
  })
  const wanted = new Map<string, SectionFrame>()
  for (const ref of clean.info.frameRefs) {
    const frame = frameByRef.get(ref)
    if (frame) wanted.set(frame.id, frame)
  }
  const frameBytes = await loadFrameBytes([...wanted.values()])
  const stockData: Record<string, DeckStock> = {}
  for (const code of clean.info.stockCodes) {
    const stock = stocks.find((row) => row.code === code)
    if (!stock) continue
    const rows = await quotesRepo.barsFor(code, stock.period, stock.window_start, stock.window_end)
    stockData[code] = {
      name: stock.name,
      periodLabel: PERIOD_LABEL[stock.period] ?? '日线（前复权）',
      rows: rows.map((row) => [row.d, row.o, row.h, row.l, row.c, row.v]),
    }
  }
  const kit = deckKit()
  const assembled = assembleDeckDoc({
    fragment: clean.html,
    title: input.sectionTitle,
    eyebrow: context.chapterTitle ?? '',
    course: input.courseTitle,
    declaration: '行情为录制时点前复权数据，仅供教学演示，不构成投资建议。',
    kitCss: kit.css,
    kitJs: kit.js,
    stockCodes: clean.info.stockCodes,
    stocks: stockData,
    frames: frameBytes,
    frameOrder: frames.map((frame) => frame.id),
  })
  return {
    view: { doc: assembled.doc, pages: clean.info.slides.length, kitVersion: kit.version },
    unitIds: clean.info.unitIds,
    info: clean.info,
    warnings: assembled.warnings,
  }
}
