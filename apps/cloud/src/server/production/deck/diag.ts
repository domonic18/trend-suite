import 'server-only'

/**
 * 版面粗查的文本形态（arch/05 §6.2）：look-diag.js 在页面里量出的事实 → 给作者读的
 * 清单。只报事实，不下结论（「好不好」由作者自己看图判断），阈值与文案与试点一致。
 */

export type DeckDiagSlide = {
  n: number
  kind: 'cover' | 'lecture' | 'quiz' | 'replay' | 'summary'
  layout: string
  title: string
  titleLen: number
  notes: number[]
  paras: number[]
  points: number
  pointLens: number[]
  visuals: string[]
  quizzes: number
  chars: number
  height: number
}

export type DeckDiag = {
  /** 页面里没找到 .k-lesson（装配出了问题）。 */
  missing?: boolean
  width: number
  docH: number
  kitErrors: string[]
  overflowX: number
  outOfBounds: string[]
  clipped: string[]
  overlaps: string[]
  tiny: string[]
  lowContrast: string[]
  linkLike: string[]
  leaked: string[]
  brokenImgs: string[]
  noAlt: number
  headings: { tag: string; px: number; text: string; screen: number }[]
  gaps: string[]
  emptyBlocks: string[]
  sequence: string[]
  interactive: string[]
  longRuns: string[]
  repeats: string[]
  values: string[]
  handtyped: string[]
  counts: { chars?: number; imgs?: number; terms?: number }
  slides?: DeckDiagSlide[]
  stray?: string[]
}

const SLIDE_KIND_LABEL: Record<DeckDiagSlide['kind'], string> = {
  cover: '开场',
  lecture: '讲解',
  quiz: '练习',
  replay: '实战',
  summary: '小结',
}

export function formatDeckDiag(
  d: DeckDiag,
  consoleErrors: readonly string[] = [],
  options: { brief?: boolean; withValues?: boolean } = {},
): string {
  const { brief = false, withValues = true } = options
  const none = '无'
  const lines: string[] = []
  const errors = [
    ...d.kitErrors,
    ...[...new Set(consoleErrors)].slice(0, 4).map((err) => `浏览器：${err.slice(0, 200)}`),
  ]
  lines.push(`【组件与安全】${errors.length > 0 ? `\n- ${errors.join('\n- ')}` : '无报错'}`)
  const layout = [
    ...(d.overflowX > 0 ? [`页面能横向滚动 ${d.overflowX}px（有东西超出了页面宽度）`] : []),
    ...d.outOfBounds,
    ...d.clipped,
    ...d.overlaps,
  ]
  lines.push(`【版面】${layout.length > 0 ? `\n- ${layout.join('\n- ')}` : none}`)
  if (brief) return lines.join('\n')
  const read: string[] = []
  if (d.tiny.length > 0) read.push(`小于 12px 的文字：${d.tiny.join('，')}`)
  if (d.lowContrast.length > 0) {
    read.push(`对比度不足（正文要 4.5:1，大字 3:1）：${d.lowContrast.slice(0, 8).join('，')}`)
  }
  read.push(...d.linkLike.slice(0, 6))
  if (d.leaked.length > 0) read.push(`内部信息露给学员了：${d.leaked.join(' ｜ ')}`)
  lines.push(`【可读性】${read.length > 0 ? `\n- ${read.join('\n- ')}` : none}`)
  const headings = d.headings
  const issues: string[] = []
  headings.forEach((current, index) => {
    const prev = headings[index - 1]
    if (prev && current.tag !== 'h1' && prev.tag !== 'h1' && Number(current.tag[1]) - Number(prev.tag[1]) > 1) {
      issues.push(`「${current.text.slice(0, 18)}」是 ${current.tag}，上一级却直接是 ${prev.tag}（跳级了）`)
    }
    if (prev && Number(current.tag[1]) === Number(prev.tag[1]) + 1 && current.px >= prev.px) {
      issues.push(
        `「${current.text.slice(0, 18)}」（${current.tag} ${current.px}px）比上一级「${prev.text.slice(0, 14)}」（${prev.px}px）还大，层级倒置了`,
      )
    } else if (prev && Number(current.tag[1]) === Number(prev.tag[1]) + 1 && prev.px - current.px < 1.5) {
      issues.push(
        `「${current.text.slice(0, 18)}」（${current.tag} ${current.px}px）和上一级「${prev.text.slice(0, 14)}」（${prev.px}px）字号几乎一样，分不出层级`,
      )
    }
    if (current.text.length >= 44) issues.push(`「${current.text}」标题太长`)
  })
  const h1Count = headings.filter((item) => item.tag === 'h1').length
  if (h1Count !== 1) issues.push(`页面上有 ${h1Count} 个 h1（应当只有 1 个）`)
  const bodyHeadings = headings.filter((item) => item.tag !== 'h1')
  lines.push(`【标题主线】只读标题时是：${headings.map((item) => item.text).join(' → ')}`)
  lines.push(
    `字号：${headings.map((item) => `${item.tag} ${item.px}px`).join('，')}${
      issues.length > 0
        ? `\n- ${issues.join('\n- ')}`
        : bodyHeadings.length < 3
          ? `\n- 整页正文只有 ${bodyHeadings.length} 个标题，太少了`
          : ''
    }`,
  )
  if (d.slides && d.slides.length > 0) {
    const slides = d.slides
    const tally: Record<string, number> = {}
    for (const slide of slides) tally[slide.kind] = (tally[slide.kind] ?? 0) + 1
    const over: string[] = []
    for (const slide of slides) {
      if (!slide.titleLen) over.push(`第 ${slide.n} 页没有标题（每页开头要有 <h2>）`)
      if (slide.titleLen > 26) over.push(`第 ${slide.n} 页标题 ${slide.titleLen} 字（预算 26）`)
      for (const chars of slide.notes) if (chars > 140) over.push(`第 ${slide.n} 页说明 ${chars} 字（预算 140）`)
      for (const chars of slide.paras) if (chars > 90) over.push(`第 ${slide.n} 页有一段 ${chars} 字（预算 90）`)
      if (slide.points > 5) over.push(`第 ${slide.n} 页要点 ${slide.points} 条（预算 5）`)
      for (const chars of slide.pointLens) if (chars > 34) over.push(`第 ${slide.n} 页有条要点 ${chars} 字（预算 34）`)
      if (slide.chars > 340) over.push(`第 ${slide.n} 页文字共 ${slide.chars} 字（预算 340）`)
      if (slide.quizzes > 3) over.push(`第 ${slide.n} 页有 ${slide.quizzes} 道题（预算 3）`)
    }
    const total = slides.length
    const lecture = tally.lecture ?? 0
    if (slides[0]!.kind !== 'cover') over.push('第 1 页不是开场页')
    if (slides[total - 1]!.kind !== 'summary') over.push('最后一页不是小结页')
    if (total < 8 || total > 12) over.push(`共 ${total} 页（预算 8~12）`)
    if (lecture / total < 0.5) over.push(`讲解页占 ${Math.round((lecture / total) * 100)}%（预算 ≥ 50%）`)
    if ((tally.quiz ?? 0) < 1 || (tally.quiz ?? 0) > 3) over.push(`练习页 ${tally.quiz ?? 0} 页（预算 1~3）`)
    if ((tally.replay ?? 0) > 2) over.push(`实战页 ${tally.replay ?? 0} 页（预算 ≤ 2）`)
    let run = 0
    for (const slide of slides) {
      if (slide.kind === 'lecture') run += 1
      else {
        if (run > 3) over.push(`连续 ${run} 页讲解中间没有练习（预算 ≤ 3）`)
        run = 0
      }
    }
    if (run > 3) over.push(`结尾连续 ${run} 页讲解没有练习（预算 ≤ 3）`)
    lines.push(
      `【页】共 ${total} 页：${(Object.keys(SLIDE_KIND_LABEL) as DeckDiagSlide['kind'][])
        .filter((kind) => tally[kind])
        .map((kind) => `${SLIDE_KIND_LABEL[kind]} ${tally[kind]}`)
        .join(' · ')}`,
    )
    lines.push(
      slides
        .map(
          (slide) =>
            `${String(slide.n).padStart(2, '0')} ${SLIDE_KIND_LABEL[slide.kind]} · ${slide.layout} · 「${slide.title}」${
              slide.titleLen ? `（${slide.titleLen} 字）` : ''
            } · 说明 ${slide.notes.length > 0 ? `${slide.notes.join('+')} 字` : '无'} · 要点 ${slide.points} 条${
              slide.pointLens.length > 0 ? `（最长 ${Math.max(...slide.pointLens)} 字）` : ''
            } · 图 ${slide.visuals.length}${slide.visuals.length > 0 ? `（${slide.visuals.join('、')}）` : ''} · 文字共 ${slide.chars} 字`,
        )
        .join('\n'),
    )
    lines.push(over.length > 0 ? `超出预算：\n- ${over.join('\n- ')}` : '没有超出预算的页')
    if (d.stray && d.stray.length > 0) {
      lines.push(`- 有 ${d.stray.length} 个顶层块不在页里：${d.stray.slice(0, 8).join(' · ')}（每一块都要放进 <section class="k-slide">）`)
    }
  }
  lines.push(
    `【节奏】全篇 ${d.counts.chars ?? 0} 字 · 图 ${d.counts.imgs ?? 0} 张 · 术语 ${d.counts.terms ?? 0} 处 · 互动：${
      d.interactive.length > 0 ? d.interactive.join('，') : '一个都没有'
    }`,
  )
  lines.push(`${d.slides && d.slides.length > 0 ? '页序' : '顶层块顺序'}：${d.sequence.join(' · ').slice(0, 700)}`)
  const rhythm = [...d.longRuns, ...d.repeats]
  if (rhythm.length > 0) lines.push(`- ${rhythm.join('\n- ')}`)
  const space = [...d.gaps, ...d.emptyBlocks]
  lines.push(`【空白与占位】${space.length > 0 ? space.join('；') : none}`)
  lines.push(
    `【图】${d.brokenImgs.length > 0 ? d.brokenImgs.join('；') : `${d.counts.imgs ?? 0} 张都显示正常`}${
      d.noAlt ? `；${d.noAlt} 张没写 alt` : ''
    }`,
  )
  lines.push(
    withValues
      ? `【行情数值】（套件从真实日线取的，读一遍看句子通不通）${
          d.values.length > 0
            ? `\n- ${d.values.slice(0, 16).join('\n- ')}${d.values.length > 16 ? `\n- …共 ${d.values.length} 处` : ''}`
            : '正文里没有引用行情数值'
        }`
      : `【行情数值】${d.values.length} 处（保存时列出过）`,
  )
  const handtyped = d.handtyped ?? []
  lines.push(
    withValues
      ? `【手写的数字】${
          handtyped.length > 0
            ? `这些是你自己写的、套件没法替你核对的数。逐个对一下出处（逐字稿 / 教学要点 / inspect_bars）；对不上的，要么去掉数字，要么行情数字改用 k-val：\n- ${handtyped
                .slice(0, 18)
                .join('\n- ')}${handtyped.length > 18 ? `\n- …共 ${handtyped.length} 处` : ''}`
            : '正文里没有手写的数字'
        }`
      : `【手写的数字】${handtyped.length} 处（保存时列出过）`,
  )
  return lines.join('\n')
}
