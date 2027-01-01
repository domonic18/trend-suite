import type { DeckInfo, DeckSlideKind } from './sanitizer'

const SLIDE_KIND_LABEL: Record<DeckSlideKind, string> = {
  cover: '开场',
  lecture: '讲解',
  quiz: '练习',
  replay: '实战',
  summary: '小结',
}

/** 页版纯文本（问答检索与质量复核读，不渲染）：一页一段，页首标页序与类型。 */
export function deckTextOf(info: DeckInfo): string {
  return info.slides
    .map((slide) => `〔第 ${slide.index} 页 · ${SLIDE_KIND_LABEL[slide.kind]}〕\n${slide.text}`)
    .join('\n\n')
}

/**
 * 页版的结构画像（内容指纹的 structural 口径）：只留会改变事实与结构的成分——页型、
 * 证据锚、标的、组件参数、正文里的数字与行情占位符、数据块原值。措辞、样式、标题、
 * 术语释义与配图（关键帧只记数量，换图不改结构）不进画像。
 */
export type DeckProfile = {
  slides: {
    kind: DeckSlideKind
    units: string[]
    stocks: string[]
    frames: number
    params: string[]
    numbers: string[]
    placeholders: string[]
    data: { cls: string; value: unknown }[]
  }[]
}

const NUMBER_TOKEN = /[-+]?\d[\d,]*(?:\.\d+)?%?/g

export function deckProfileOf(info: DeckInfo): DeckProfile {
  return {
    slides: info.slides.map((slide) => ({
      kind: slide.kind,
      units: slide.unitIds,
      stocks: slide.stockCodes,
      frames: slide.frameRefs.length,
      params: slide.params,
      numbers: slide.text.match(NUMBER_TOKEN) ?? [],
      placeholders: slide.text.match(/\{\{[^}]*\}\}/g) ?? [],
      data: slide.data,
    })),
  }
}
