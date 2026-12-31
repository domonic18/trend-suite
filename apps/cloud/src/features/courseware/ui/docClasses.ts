import type { DslSpanColor, DslSpanSize } from '@trend-suite/contracts'

/**
 * 课件正文的版式类（Tailwind）。课程主题色走 --c-*（content.css 的 .theme-scope
 * 作用域，经 globals.css 的 @theme inline 桥成 text-c-ink / bg-c-tint 等 utility）；
 * --p-pri 三元组在作用域内已映射到课程色，text-pri / bg-pri-soft 自动跟随。
 * DslRenderer / ProseBlock / BlockView 与各张卡片共用这一份，避免类名散落。
 */

/* ---------------- 文档面板 ---------------- */

/**
 * 外框：主题色径向光晕 + 描边圆角（视觉对齐 docs/prototype/teacher-textbook.html）。
 * 底色单独走 bg-c-bg：background-image 的最后一层不能是纯色（那是 background 简写才允许的）。
 */
export const DOC_WRAP_CLASS =
  'overflow-hidden rounded-[12px] border border-line bg-c-bg ' +
  '[background-image:radial-gradient(120%_90%_at_100%_0%,color-mix(in_srgb,var(--c-pri-soft)_55%,transparent),transparent_50%),radial-gradient(80%_70%_at_0%_0%,color-mix(in_srgb,var(--c-pri-soft)_30%,transparent),transparent_45%)]'

/** 预览页两栏：文档 + 右栏检查器（≤1100px 单栏堆叠）。 */
export const DOC_ASIDE_LAYOUT_CLASS =
  'grid grid-cols-[minmax(0,1fr)_336px] items-start max-compact:grid-cols-[minmax(0,1fr)]'

export const DOC_TOP_CLASS = 'flex flex-wrap items-center gap-2 border-b border-line bg-c-bg-soft px-4 py-[9px]'

export const DOC_ASIDE_CLASS =
  'min-w-0 border-l border-line bg-soft text-[12.5px] leading-[1.7] text-ink max-compact:border-t max-compact:border-l-0'

/* ---------------- 散文段 ---------------- */

export const DOC_BODY_CLASS = 'max-w-[820px] px-[26px] pt-[22px] pb-[30px] text-[13.5px] leading-[1.85] text-c-ink'

/** 标题 h2–h5（下标 = 标题层级 1–4，h4 / h5 沿用正文字号）。 */
export const DOC_HEADING_CLASS = 'mt-[22px] mb-2.5 text-ink'
export const DOC_HEADING_SIZE_CLASS = ['', 'text-[18px]', 'text-[15px]', '', '']

export const DOC_PARA_CLASS = 'mb-[14px]'

/** 列表：无序沿用 preflight 的无项目符号，有序显式十进制。 */
export const DOC_LIST_CLASS = 'mb-[14px] list-none pl-5'
export const DOC_LIST_ORDERED_CLASS = 'list-decimal'
export const DOC_LIST_ITEM_CLASS = 'mb-1'
/** 任务列表：勾选框与文字基线对齐（只读——正文是产物，不接受学员勾选）。 */
export const DOC_TASK_CLASS = '-ml-[18px] flex list-none items-baseline gap-[7px]'

export const DOC_QUOTE_CLASS =
  'mb-[14px] rounded-r-[9px] border-l-[3px] border-line bg-c-bg-soft px-[13px] py-2 text-mut'

/** 表格：窄屏横向滚动兜底，表头跟随主题软底色。 */
export const DOC_TABLE_WRAP_CLASS = 'mb-[14px] overflow-hidden rounded-[10px] border border-line'
export const DOC_TABLE_CLASS = 'text-[12.5px]'
export const DOC_TABLE_ROW_CLASS = 'hover:bg-transparent'
export const DOC_TABLE_HEAD_CLASS =
  'bg-soft px-[11px] py-[7px] align-top text-[12.5px] font-semibold tracking-normal text-ink'
export const DOC_TABLE_CELL_CLASS = 'whitespace-normal px-[11px] py-[7px] align-top text-[12.5px]'

export const DOC_CODE_CLASS = 'rounded-[5px] border border-line bg-soft px-[5px] py-px font-mono text-[0.92em]'

/** 行内样式标记（arch/06 §2.0，教师轻量编辑专用）：语义色映射既有 token，不新增。 */
export const DOC_SPAN_COLOR_CLASS: Record<DslSpanColor, string> = {
  ink: 'text-ink',
  blue: 'text-pri',
  green: 'text-success',
  orange: 'text-warn',
}
export const DOC_SPAN_SIZE_CLASS: Record<DslSpanSize, string> = {
  sm: 'text-[0.86em]',
  md: '',
  lg: 'text-[1.18em]',
  xl: 'text-[1.42em] font-semibold',
}
export const DOC_SPAN_UNDERLINE_CLASS = 'underline underline-offset-[3px]'

/* ---------------- 行内锚 ---------------- */

export const UNIT_ANCHOR_CLASS =
  'mx-px cursor-pointer border-0 border-b border-dashed border-b-c-line-acc bg-transparent p-0 text-pri hover:border-b-solid hover:bg-pri-soft'
export const UNIT_ANCHOR_ON_CLASS = 'border-b-solid bg-pri-soft'

export const STOCK_ANCHOR_CLASS = 'relative'
export const STOCK_CHIP_CLASS =
  'cursor-pointer rounded-[7px] border border-line bg-soft px-[7px] py-px text-[12px] text-pri-deep hover:border-pri hover:bg-pri-soft'
export const STOCK_CHIP_ON_CLASS = 'border-pri bg-pri-soft'
export const STOCK_PANEL_CLASS =
  'mt-2 mb-[14px] block rounded-[10px] border border-line bg-soft px-3 py-2.5 text-[12px]'
export const STOCK_PANEL_META_CLASS = 'mb-2 inline-block'

/* ---------------- 素材证据卡 ---------------- */

export const UNIT_CARD_CLASS =
  '-mt-1.5 mb-4 rounded-r-[9px] border border-c-line-acc border-l-[3px] border-l-pri bg-c-tint px-[13px] py-2.5 text-[12px] leading-[1.75]'
export const UNIT_CARD_TOP_CLASS = 'mb-[7px] flex items-center gap-[7px]'
export const UNIT_CARD_QUOTE_CLASS = 'mb-[7px] text-[12.5px] text-ink'
export const UNIT_CARD_VISUAL_CLASS = 'my-1 text-mut'
export const UNIT_CARD_VISUAL_LABEL_CLASS = 'mr-1.5 text-[11px] text-ink'
export const UNIT_CARD_POINTS_CLASS = 'mt-1.5 list-none pl-[17px] text-mut'

/* ---------------- 片段卡 ---------------- */

export const CLIP_CARD_CLASS = 'mb-4 rounded-[9px] border border-line bg-soft px-2.5 py-2'
export const CLIP_HEAD_CLASS = 'flex items-center gap-[9px] text-[12px] text-mut'
export const CLIP_PLAY_CLASS =
  'grid size-[26px] shrink-0 cursor-pointer place-items-center rounded-full border-0 bg-pri p-0 text-[10px] text-white hover:not-disabled:brightness-112 disabled:cursor-wait disabled:opacity-55'
export const CLIP_VIDEO_CLASS = 'mt-2 block w-full rounded-[8px] bg-black'

/* ---------------- 图示卡 ---------------- */

export const DOC_FIG_CLASS = 'mt-1 mb-4 overflow-hidden rounded-[10px] border border-line'
export const DOC_FIG_MEDIA_CLASS = 'block h-auto w-full bg-c-bg'
export const DOC_FIG_EMPTY_CLASS = 'bg-c-bg-soft px-0 py-[22px] text-center text-[12px] text-faint'
export const DOC_FIG_CAPTION_CLASS =
  'flex items-center gap-[7px] border-t border-line bg-c-bg-soft px-[11px] py-[7px] text-[11px] text-mut'

/* ---------------- 容器块 ---------------- */

export const DOC_THINK_CLASS = 'group/think mb-4 rounded-[9px] border border-line bg-c-bg-soft'
export const DOC_THINK_SUMMARY_CLASS =
  "cursor-pointer list-none px-3 py-[9px] text-[12.5px] font-semibold text-ink [&::-webkit-details-marker]:hidden " +
  "before:mr-[7px] before:inline-block before:text-[9px] before:text-c-mark before:content-['▸'] group-open/think:before:rotate-90"
export const DOC_THINK_BODY_CLASS = 'm-0 px-3 pb-2.5 text-[12.5px] text-mut'

/** 侧注：桌面浮右，手机档（<768px）全宽落在段落间。 */
export const DOC_NOTE_CLASS =
  'float-right mt-0.5 mr-0 mb-2.5 ml-3.5 w-[190px] rounded-r-[8px] border-l-2 border-l-c-line-acc bg-c-tint px-2.5 py-[9px] text-[11px] leading-[1.7] text-mut ' +
  'max-md:float-none max-md:ml-0 max-md:w-auto'
export const DOC_NOTE_TITLE_CLASS = 'mb-0.5 block text-[11.5px] text-ink'

export const DOC_WARN_CLASS = 'mb-4 rounded-[9px] border-l-[3px] px-3 py-2.5 text-[12.5px] leading-[1.75]'
export const DOC_WARN_TITLE_CLASS = 'mb-0.5 block text-[10.5px] tracking-[0.04em]'
export const DOC_WARN_VARIANT_CLASS: Record<string, string> = {
  risk: 'border-l-c-warn-line bg-warn-soft text-c-warn-ink',
  rule: 'border-l-success bg-success-soft text-c-rule-ink',
  misuse: 'border-l-destructive bg-danger-soft text-c-misuse-ink',
  def: 'border-l-pri bg-pri-soft text-c-def-ink',
}

export const DOC_BOARD_CLASS =
  'mb-4 rounded-[9px] border border-c-line-acc bg-linear-to-br from-c-tint to-[color-mix(in_srgb,var(--c-pri-soft)_55%,var(--c-bg))] px-3.5 py-3'
export const DOC_BOARD_HEAD_CLASS = 'mb-1.5 flex justify-between text-[10px] text-mut'
export const DOC_BOARD_QUOTE_CLASS = 'm-0 text-[14px] font-semibold leading-[1.7] text-c-ink'

export const DOC_CARDS_CLASS = 'mb-4 grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-2'
export const DOC_CARDS_ITEM_CLASS = 'rounded-[9px] border border-line bg-c-bg-soft px-2.5 py-[9px]'
export const DOC_CARDS_TITLE_CLASS = 'mb-[3px] block font-mono text-[10px] leading-[normal] font-semibold text-pri'
export const DOC_CARDS_DESC_CLASS = 'text-[11.5px] leading-[1.6] text-ink'

export const DOC_BIGNUM_CLASS = 'mb-4 grid grid-cols-[repeat(auto-fit,minmax(140px,1fr))] gap-2'
export const DOC_BIGNUM_ITEM_CLASS = 'rounded-[9px] border border-line bg-c-bg px-2.5 py-[9px]'
export const DOC_BIGNUM_VALUE_CLASS = 'block font-mono text-[20px] leading-[1.2] font-semibold text-pri'
export const DOC_BIGNUM_CAPTION_CLASS = 'text-[10.5px] text-mut'

export const DOC_CMP_CLASS = 'mb-4 grid grid-cols-2 gap-px overflow-hidden rounded-[9px] border border-line bg-line'
export const DOC_CMP_COLUMN_CLASS = 'bg-c-bg px-3 py-2.5'
export const DOC_CMP_HEAD_CLASS = 'mb-[5px] block text-[11.5px] text-ink'
export const DOC_CMP_LIST_CLASS = 'm-0 list-disc pl-[15px] text-[11.5px] leading-[1.8] text-mut'

export const DOC_TIMELINE_CLASS = 'mb-4 border-l-2 border-line pl-3.5'
export const DOC_TIMELINE_ITEM_CLASS =
  'relative rounded-r-[6px] py-1 pr-1 pb-2.5 pl-3 text-[11.5px] text-mut ' +
  'before:absolute before:top-2 before:-left-[19px] before:size-[7px] before:rounded-full before:border-2 before:border-c-bg before:bg-c-line-acc'
export const DOC_TIMELINE_TITLE_CLASS = 'block text-[12px] text-ink'
export const DOC_TIMELINE_DATE_CLASS = 'font-mono text-[10px] leading-[normal] font-medium text-c-mark'

/* ---------------- 老师标注卡（DSL v2 :::annotation） ---------------- */

export const DOC_ANNOTATION_CLASS =
  'mt-1 mb-4 rounded-r-[9px] border border-c-line-acc border-l-[3px] border-l-pri bg-c-tint px-[13px] py-2.5 text-[12.5px] leading-[1.75] text-c-ink'
export const DOC_ANNOTATION_HEAD_CLASS = 'mb-1.5 flex items-center gap-2'
export const DOC_ANNOTATION_LABEL_CLASS = 'text-ink'
export const DOC_ANNOTATION_TERMS_CLASS = 'mt-1.5 flex flex-wrap gap-[5px]'
export const DOC_ANNOTATION_TERM_CLASS = 'ml-auto rounded-[20px] bg-pri-soft px-2 py-px text-[11px] whitespace-nowrap text-pri-deep'

/* ---------------- 编辑模式（节编辑器注入的壳） ---------------- */

export const EDITABLE_SEG_CLASS =
  'group relative cursor-text rounded-[8px] transition-[box-shadow,background-color] duration-[120ms] hover:shadow-[0_0_0_1.5px_var(--p-pri-soft)]'
export const EDITABLE_SEG_SELECTED_CLASS =
  'bg-[color-mix(in_srgb,var(--p-pri-soft)_45%,transparent)] shadow-[0_0_0_1.5px_var(--p-pri)] hover:shadow-[0_0_0_1.5px_var(--p-pri)]'
/** 图示 / 回放块：整块可点，角标挂在右上角。 */
export const EDITABLE_SEG_BLOCK_CLASS = '-mx-1 mt-1 mb-4 cursor-pointer p-1'
/** 角标：悬停 / 选中 / 触屏（无 hover）与手机档常显；不吞点选。 */
export const EDIT_BADGE_CLASS =
  'pointer-events-none absolute top-1 right-1 z-2 rounded-full border border-pri/35 bg-pri-soft px-[7px] py-1 text-[11px] leading-none text-pri-deep opacity-0 transition-opacity duration-[120ms] ' +
  'group-hover:opacity-100 group-data-[selected]:opacity-100 [@media(hover:none)_and_(pointer:coarse)]:opacity-100 max-md:opacity-100'
