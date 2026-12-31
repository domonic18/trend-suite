import 'server-only'
import { planSectionPlanView, planSkeletonView } from '@trend-suite/contracts'
import { findApprovedPlan } from '@/server/content/plans/repo'
import { boundUnitIdsOf } from '@/server/content/plans/sections-repo'
import { sniffImageExt } from '@/server/lib/image-sniff'
import { listFrames, listSourceUnitsByCourse } from '@/server/pipeline/processing/repo'
import { getMediaStore } from '@/server/pipeline/store'
import type { DeckFrame } from './assemble'

/**
 * 一节可用的关键帧（arch/06 §14）：方案为本节绑定的素材单元时间窗内的讲师画面。
 * 帧按「素材出场顺序 + 时间」排号（`#1` 起），作者在片段里写编号或帧 id。
 */

export type SectionFrame = {
  id: string
  assetId: string
  atMs: number
  /** 对象存储键（取字节用）。 */
  path: string
  width: number | null
  height: number | null
}

/** 一节最多给作者的帧数（缩略总图一屏放得下）。 */
export const SECTION_FRAME_MAX = 24
/** 单元时间窗两侧的余量：讲师画完、指到关键处的那一帧常在窗边。 */
const FRAME_PAD_MS = 12_000
const FRAME_CACHE_MAX = 240

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' }

/** 进程内帧字节缓存：帧对象不可变（重抽帧换 id），取过就不必再走对象存储。 */
const frameCache = new Map<string, DeckFrame>()

export type SectionDeckContext = {
  /** 所属章名（页头眉题）；骨架覆盖不到本节时为 null。 */
  chapterTitle: string | null
  frames: SectionFrame[]
}

/** 本节的方案上下文：所属章名 + 可用关键帧（页头与配图共用一次方案读取）。 */
export async function sectionDeckContext(courseId: string, sectionId: string): Promise<SectionDeckContext> {
  const plan = await findApprovedPlan(courseId)
  const skeleton = planSkeletonView.safeParse(plan?.skeleton)
  const sectionPlan = planSectionPlanView.safeParse(plan?.section_plan)
  const nodes = skeleton.success ? skeleton.data.nodes : []
  const lessons = sectionPlan.success ? sectionPlan.data.lessons : []
  const node = nodes.find((item) => item.id === sectionId)
  const chapterTitle = node?.parentId ? (nodes.find((item) => item.id === node.parentId)?.title ?? null) : null
  const unitIds = boundUnitIdsOf({ nodes }, lessons, sectionId)
  if (unitIds.length === 0) return { chapterTitle, frames: [] }
  const unitRows = await listSourceUnitsByCourse(courseId)
  const byId = new Map(unitRows.map((row) => [row.id, row]))
  const units = unitIds.flatMap((id) => {
    const row = byId.get(id)
    return row ? [row] : []
  })
  // 理解阶段为单元挑出的帧优先（它们对应教学要点），其余按时间补足。
  const preferred = new Set<string>()
  for (const unit of units) {
    const ids = (unit.extra as { frameIds?: unknown } | null)?.frameIds
    if (Array.isArray(ids)) for (const id of ids) if (typeof id === 'string') preferred.add(id)
  }
  const assetOrder: string[] = []
  const candidates: SectionFrame[] = []
  const seen = new Set<string>()
  for (const unit of units) {
    if (!assetOrder.includes(unit.asset_id)) assetOrder.push(unit.asset_id)
    const frames = await listFrames(unit.asset_id)
    for (const frame of frames) {
      if (frame.at_ms < unit.start_ms - FRAME_PAD_MS || frame.at_ms > unit.end_ms + FRAME_PAD_MS) continue
      if (seen.has(frame.id)) continue
      seen.add(frame.id)
      candidates.push({
        id: frame.id,
        assetId: frame.asset_id,
        atMs: frame.at_ms,
        path: frame.path,
        width: frame.width,
        height: frame.height,
      })
    }
  }
  const byPosition = (a: SectionFrame, b: SectionFrame): number =>
    assetOrder.indexOf(a.assetId) - assetOrder.indexOf(b.assetId) || a.atMs - b.atMs
  const sorted = candidates.sort(byPosition)
  if (sorted.length <= SECTION_FRAME_MAX) return { chapterTitle, frames: sorted }
  const kept = sorted.filter((frame) => preferred.has(frame.id)).slice(0, SECTION_FRAME_MAX)
  for (const frame of sorted) {
    if (kept.length >= SECTION_FRAME_MAX) break
    if (!kept.some((item) => item.id === frame.id)) kept.push(frame)
  }
  return { chapterTitle, frames: kept.sort(byPosition) }
}

export async function listSectionFrames(courseId: string, sectionId: string): Promise<SectionFrame[]> {
  return (await sectionDeckContext(courseId, sectionId)).frames
}

/** 取帧字节（base64 + MIME）：只认图片魔数，取不到或不是图片的帧不返回。 */
export async function loadFrameBytes(frames: readonly SectionFrame[]): Promise<Record<string, DeckFrame>> {
  const store = getMediaStore()
  const out: Record<string, DeckFrame> = {}
  for (const frame of frames) {
    const cached = frameCache.get(frame.id)
    if (cached) {
      out[frame.id] = cached
      continue
    }
    const bytes = await store.getBytes(frame.path).catch(() => null)
    if (!bytes) continue
    const ext = sniffImageExt(bytes)
    if (!ext) continue
    const value: DeckFrame = { mime: MIME[ext]!, base64: Buffer.from(bytes).toString('base64') }
    if (frameCache.size >= FRAME_CACHE_MAX) {
      const oldest = frameCache.keys().next().value
      if (oldest !== undefined) frameCache.delete(oldest)
    }
    frameCache.set(frame.id, value)
    out[frame.id] = value
  }
  return out
}
