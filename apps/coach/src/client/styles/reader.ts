/** 阅读区、课程目录、课件正文与结构化容器块。 */
export const READER_CSS = `/* —— 阅读区：节头 + 课件正文；课程目录是阅读区左侧的独立栏 —— */
.tc-courseRead { min-block-size: 0; overflow-y: auto; overflow-x: hidden; }
.tc-courseRead::-webkit-scrollbar { inline-size: 8px; }
.tc-courseRead::-webkit-scrollbar-thumb { background: var(--dsw-alias-border-l2); border-radius: 999px; }
.tc-courseReadInner { max-inline-size: 860px; margin: 0 auto; padding: 18px 24px 32px; }
.tc-readerHeader { margin-block-end: 12px; }
.tc-readerEyebrow { color: var(--dsw-alias-label-secondary); font-size: 11px; margin: 0 0 4px; letter-spacing: .02em; }
/* 页版课件（arch/06 §14）：整页 iframe 的样式在 widgets/css 的 .deck-frame（与云端同源），这里只给阅读区间距 */
.tc-deck { margin: 12px 0 4px; }
.tc-courseTitle { margin: 0; font-size: 21px; line-height: 1.4; font-weight: 650; letter-spacing: -.01em; text-wrap: balance; }
.tc-courseMetaChips { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-block-start: 8px; }
.tc-courseReadInner :is(h2, h3, h4, [id]) { scroll-margin-top: 56px; }
.tc-citationBanner {
  display: flex; align-items: center; gap: 7px; margin: 0 0 12px; padding: 7px 10px;
  border-radius: var(--tc-radius-sm); font-size: 11.5px;
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 11%, var(--dsw-alias-bg-layer-1));
  border: 1px solid color-mix(in srgb, var(--dsw-alias-brand-primary) 28%, var(--dsw-alias-border-l1));
  color: var(--dsw-alias-label-primary);
}
.tc-citationBanner svg { color: var(--dsw-alias-brand-primary); flex: none; }
/* 课程目录侧栏：菜单栏 / 目录 / 阅读区 / 对话栏；宽屏收成 0 列但保留 grid 项，阅读区不错位 */
.tc-courseToc {
  min-inline-size: 0; min-block-size: 0; overflow: hidden; display: flex; flex-direction: column;
  background: var(--dsw-alias-bg-layer-1); border-inline-end: 1px solid var(--dsw-alias-border-l1);
}
.tc-tocHeader {
  display: flex; align-items: flex-start; gap: 6px; flex: none; padding: 14px 10px 12px 16px;
  border-block-end: 1px solid var(--dsw-alias-border-l1);
}
.tc-tocHeading { flex: 1; min-inline-size: 0; display: grid; gap: 4px; padding-block-start: 3px; }
.tc-tocHeading strong { font-size: 13px; font-weight: 700; color: var(--dsw-alias-label-primary); }
.tc-tocHeading small {
  font-size: 11px; line-height: 1.5; color: var(--dsw-alias-label-tertiary);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.tc-tocCollapse { flex: none; inline-size: 28px; block-size: 28px; }
.tc-tocBody { flex: 1; min-block-size: 0; overflow-y: auto; padding: 8px 10px 16px; }
.tc-tocGrp + .tc-tocGrp { margin-block-start: 12px; }
.tc-tocCh { font-size: 11px; font-weight: 700; letter-spacing: .6px; color: var(--dsw-alias-label-tertiary); padding: 8px 8px 5px; }
.tc-tocGrp ol { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
.tc-tocSec {
  display: flex; align-items: flex-start; gap: 9px; inline-size: 100%; padding: 8px;
  border: 0; border-radius: 7px; background: transparent; color: var(--dsw-alias-label-secondary);
  font: inherit; font-size: 13px; line-height: 1.5; text-align: start; cursor: pointer;
}
.tc-tocSec:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.tc-tocSec.tc-on { background: var(--p-pri-soft); color: var(--dsw-alias-brand-primary); font-weight: 600; box-shadow: inset 2px 0 0 var(--dsw-alias-brand-primary); }
.tc-tocNo { flex: none; min-inline-size: 16px; text-align: end; color: var(--dsw-alias-label-tertiary); font-size: 12px; font-variant-numeric: tabular-nums; }
.tc-tocSec.tc-on .tc-tocNo { color: var(--dsw-alias-brand-primary); }
.tc-tocTitle { flex: 1; min-inline-size: 0; overflow-wrap: anywhere; }
.tc-tocSt { flex: none; font-size: 10.5px; line-height: 1.8; color: var(--dsw-alias-label-tertiary); }
.tc-tocStDone { color: var(--dsw-alias-state-success-primary); }
.tc-prose { font-size: 15px; line-height: 1.8; overflow-wrap: anywhere; }
.tc-prose > :first-child { margin-block-start: 0; }
.tc-prose > :last-child { margin-block-end: 0; }
.tc-prose h2, .tc-prose h3, .tc-prose h4, .tc-prose h5 { line-height: 1.4; letter-spacing: -.005em; margin: 1.5em 0 .55em; font-weight: 650; text-wrap: balance; }
.tc-prose h2 { font-size: 22px; }
.tc-prose h3 { font-size: 18px; }
.tc-prose h4 { font-size: 16px; }
.tc-prose h5 { font-size: 14px; }
.tc-prose p { margin: 0 0 .85em; white-space: pre-wrap; text-wrap: pretty; }
.tc-prose ul, .tc-prose ol { margin: 0 0 .9em; padding-inline-start: 1.5em; }
.tc-prose li { margin-block: .25em; }
.tc-prose li.tc-task { list-style: none; margin-inline-start: -1.35em; display: flex; align-items: baseline; gap: 7px; }
.tc-prose li.tc-task input { accent-color: var(--dsw-alias-brand-primary); transform: translateY(1px); }
.tc-prose strong { font-weight: 650; }
.tc-prose em { font-style: italic; }
.tc-prose code { font: .9em var(--p-font-mono); background: var(--dsw-alias-bg-layer-2); border-radius: 4px; padding: 1px 4px; }
.tc-prose blockquote { margin: 0 0 1em; border-inline-start: 3px solid var(--dsw-alias-border-l2); padding: 9px 13px; background: var(--dsw-alias-bg-layer-1); border-radius: 0 9px 9px 0; color: var(--dsw-alias-label-secondary); }
.tc-prose hr { border: 0; border-block-start: 1px solid var(--dsw-alias-border-l1); margin-block: 1.2em; }
.tc-tableWrap { margin: 0 0 1em; overflow-x: auto; border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; }
.tc-table { inline-size: 100%; border-collapse: collapse; font-size: 13.5px; }
.tc-table th, .tc-table td { padding: 8px 12px; border-block-end: 1px solid var(--dsw-alias-border-l1); text-align: start; vertical-align: top; line-height: 1.65; }
.tc-table thead th { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); font-weight: 600; white-space: nowrap; }
.tc-table tbody tr:last-child td { border-block-end: 0; }
.tc-span-c-ink { color: var(--dsw-alias-label-primary); }
.tc-span-c-blue { color: var(--dsw-alias-brand-primary); }
.tc-span-c-green { color: var(--dsw-alias-state-success-primary); }
.tc-span-c-orange { color: var(--dsw-alias-state-warn-primary); }
.tc-span-s-sm { font-size: .86em; }
.tc-span-s-lg { font-size: 1.18em; }
.tc-span-s-xl { font-size: 1.42em; font-weight: 600; }
.tc-span-u { text-decoration: underline; text-underline-offset: 3px; }
.tc-anchor { color: var(--dsw-alias-brand-primary); border-block-end: 1px dotted var(--dsw-alias-brand-primary); }
.tc-prose .tc-anchorOn {
  color: var(--dsw-alias-label-primary);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 16%, transparent);
  border-radius: 3px; padding-inline: 2px;
}
.tc-directive {
  margin: 0 0 16px; padding: 12px 15px; border-radius: var(--tc-radius);
  border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1);
  font-size: 14px; line-height: 1.75;
}
.tc-directiveTitle { margin: 0 0 6px; font-size: 12.5px; font-weight: 650; letter-spacing: .01em; }
.tc-directive p { margin: 0 0 .6em; color: var(--dsw-alias-label-secondary); }
.tc-directive p:last-child { margin-block-end: 0; }
.tc-directiveThink {
  border: 0; border-inline-start: 3px solid var(--dsw-alias-brand-primary);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 6%, var(--dsw-alias-bg-layer-1));
}
.tc-directiveThink .tc-directiveTitle { color: var(--dsw-alias-brand-primary); }
.tc-directiveWarn {
  border: 0; border-inline-start: 3px solid var(--dsw-alias-state-warn-primary);
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 9%, var(--dsw-alias-bg-layer-1));
}
.tc-directiveWarn .tc-directiveTitle { color: var(--dsw-alias-state-warn-primary); }
.tc-directiveNote { border-inline-start: 2px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-2); }
.tc-directiveBoard {
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 26%, var(--dsw-alias-border-l1));
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 7%, var(--dsw-alias-bg-layer-1));
}
.tc-directiveBoard .tc-directiveTitle { color: var(--dsw-alias-brand-primary); }
.tc-directiveBoard p { color: var(--dsw-alias-label-primary); font-weight: 600; font-size: 15.5px; }
.tc-directiveAnnotation { border-inline-start: 3px solid var(--dsw-alias-brand-primary); }
.tc-annotationHead { display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 10px; margin-block-end: 10px; }
.tc-annotationHead b { flex: 1 1 240px; color: var(--dsw-alias-label-primary); font-size: 14px; font-weight: 650; }
.tc-annotationKind { flex: none; color: var(--dsw-alias-brand-primary); font-size: 11.5px; font-weight: 650; }
.tc-annotationDate { flex: none; color: var(--dsw-alias-label-secondary); font: 11.5px/1.7 var(--p-font-mono); }
.tc-directiveAnnotation blockquote { margin-block-end: 10px; }
.tc-annotationTerms { display: flex; flex-wrap: wrap; gap: 6px; }
.tc-annotationTerms span { padding: 2px 8px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 999px; color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-bg-layer-2); font-size: 11.5px; line-height: 1.6; }
/* 结构化容器块（cards / bignum / cmp / timeline）：内容自带形态，不套通用小卡 */
.tc-directiveCards, .tc-directiveBignum, .tc-directiveCmp, .tc-directiveTimeline {
  border: 0; background: transparent; padding: 0;
}
.tc-directiveCards .tc-directiveTitle, .tc-directiveBignum .tc-directiveTitle,
.tc-directiveCmp .tc-directiveTitle, .tc-directiveTimeline .tc-directiveTitle {
  color: var(--dsw-alias-label-secondary); font-size: 11.5px; letter-spacing: .04em;
  padding-inline-start: 2px; margin-block-end: 8px;
}
.tc-cardsMini { display: grid; gap: 10px; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); }
.tc-miniCard { border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--tc-radius); padding: 12px 14px; background: var(--dsw-alias-bg-layer-1); box-shadow: var(--p-sh-sm); }
.tc-miniCard b { display: block; font-size: 13.5px; font-weight: 650; margin-block-end: 4px; color: var(--dsw-alias-label-primary); }
.tc-miniCard span { display: block; color: var(--dsw-alias-label-secondary); font-size: 12.5px; line-height: 1.65; }
.tc-bignumGrid { display: grid; gap: 10px; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); }
.tc-bignumItem { border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--tc-radius); padding: 12px 14px; background: var(--dsw-alias-bg-layer-1); }
.tc-bignumItem b { display: block; font: 650 24px/1.2 var(--p-font-mono); color: var(--dsw-alias-brand-primary); letter-spacing: -.02em; }
.tc-bignumItem span { display: block; margin-block-start: 4px; font-size: 12px; color: var(--dsw-alias-label-secondary); line-height: 1.55; }
.tc-cmp { display: grid; grid-template-columns: 1fr 1fr; gap: 1px; background: var(--dsw-alias-border-l1); border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--tc-radius); overflow: hidden; }
.tc-cmp > div { background: var(--dsw-alias-bg-layer-1); padding: 12px 14px; }
.tc-cmp b { display: block; font-size: 13px; font-weight: 650; margin-block-end: 6px; }
.tc-cmp ul { margin: 0; padding-inline-start: 18px; list-style: disc; font-size: 12.5px; color: var(--dsw-alias-label-secondary); line-height: 1.75; }
.tc-timeline { margin: 0; padding: 0 0 0 16px; list-style: none; border-inline-start: 2px solid var(--dsw-alias-border-l1); }
.tc-timeline li { position: relative; display: flex; gap: 10px; align-items: flex-start; padding: 2px 0 12px 4px; }
.tc-timeline li:last-child { padding-block-end: 2px; }
.tc-timeline li::before {
  content: ""; position: absolute; inset-inline-start: -21px; inset-block-start: 7px; inline-size: 8px; block-size: 8px;
  border-radius: 50%; background: var(--dsw-alias-brand-primary); box-shadow: 0 0 0 3px var(--dsw-alias-bg-base);
}
.tc-timelineDate { flex: none; color: var(--dsw-alias-label-secondary); font: 11.5px/1.7 var(--p-font-mono); min-inline-size: 6.8em; }
.tc-timeline li > div { min-inline-size: 0; }
.tc-timeline b { display: block; font-size: 13.5px; font-weight: 650; }
.tc-timeline span { display: block; color: var(--dsw-alias-label-secondary); font-size: 12.5px; line-height: 1.65; }
.tc-figure { margin: 0 0 18px; padding: 10px; border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--tc-radius); background: var(--dsw-alias-bg-layer-1); }
.tc-figure img { display: block; inline-size: 100%; block-size: auto; max-block-size: 52vh; object-fit: contain; border-radius: 7px; background: var(--dsw-alias-bg-base); }
.tc-figureSvg { display: block; border-radius: 7px; overflow: hidden; background: var(--dsw-alias-bg-base); }
.tc-figureSvg svg { display: block; inline-size: 100%; block-size: auto; max-block-size: 68vh; }
.tc-figure figcaption { margin: 8px 2px 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.6; }
.tc-player { margin: 0 0 14px; border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--tc-radius); overflow: hidden; background: var(--dsw-alias-bg-layer-1); }
.tc-player video { display: block; inline-size: 100%; max-block-size: 46vh; background: var(--dsw-alias-bg-overlay); vertical-align: middle; }
.tc-playerBody { padding: 8px 10px 9px; display: flex; flex-direction: column; gap: 5px; }
.tc-playerStatus { display: flex; align-items: center; gap: 5px; color: var(--dsw-alias-label-secondary); font-size: 11px; margin: 0; }
.tc-playerStatus.tc-error { color: var(--dsw-alias-state-error-primary); }
.tc-clips { margin: 16px 0 0; padding-block-start: 12px; border-block-start: 1px solid var(--dsw-alias-border-l1); }
.tc-clips h3 { margin: 0 0 7px; font-size: 12px; font-weight: 650; }
.tc-widgets { margin: 16px 0 0; padding-block-start: 12px; border-block-start: 1px solid var(--dsw-alias-border-l1); }
.tc-widgets > h3 { margin: 0 0 7px; font-size: 12px; font-weight: 650; }
.tc-clipRow { display: flex; align-items: center; gap: 8px; padding: 7px 8px; border-radius: 7px; border: 1px solid transparent; background: var(--dsw-alias-bg-layer-1); margin-block-end: 5px; }
.tc-clipRow span { flex: 1; min-inline-size: 0; font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tc-clipTime { color: var(--dsw-alias-label-secondary); font: 10.5px ui-monospace, SFMono-Regular, Menlo, monospace; }
.tc-clipRow .tc-clipTime { flex: none; }
.tc-empty { color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.7; padding: 14px 4px; }
.tc-infoNote { display: flex; gap: 6px; align-items: flex-start; color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 1.65; margin: 12px 2px 0; }
.tc-infoNote svg { flex: none; margin-block-start: 1px; }
.tc-segs { display: flex; flex-wrap: wrap; gap: 6px; margin: 0 0 14px; }
.tc-seg {
  display: inline-flex; align-items: center; gap: 6px; max-inline-size: 100%;
  border: 1px solid var(--dsw-alias-border-l1); border-radius: 999px;
  background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary);
  font: inherit; font-size: 11.5px; padding: 4px 10px 4px 6px; cursor: pointer;
}
.tc-seg:hover { border-color: var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-2); }
.tc-seg[disabled] { opacity: .5; cursor: default; }
.tc-segOn { border-color: var(--dsw-alias-brand-primary); background: color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, var(--dsw-alias-bg-layer-1)); }
.tc-segTime {
  flex: none; font: 10.5px ui-monospace, SFMono-Regular, Menlo, monospace;
  color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-bg-base);
  border-radius: 999px; padding: 1px 6px;
}
.tc-segLabel { min-inline-size: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tc-widgets > .tc-infoNote { margin: 0 0 10px; }
.tc-widgets > * + * { margin-block-start: 10px; }
.tc-lessonNav {
  display: flex; align-items: stretch; justify-content: space-between; gap: 10px;
  margin-block-start: 22px; padding-block-start: 14px; border-block-start: 1px solid var(--dsw-alias-border-l1);
}
.tc-lessonNavBtn {
  flex: 1 1 0; min-inline-size: 0; display: flex; align-items: center; gap: 8px; text-align: start;
  border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--tc-radius-sm);
  background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary);
  font: inherit; padding: 8px 10px; cursor: pointer;
}
.tc-lessonNavBtn:hover { border-color: var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-2); }
.tc-lessonNavNext { justify-content: flex-end; text-align: end; }
.tc-lessonNavBtn > span { display: flex; flex-direction: column; min-inline-size: 0; }
.tc-lessonNavBtn small { font-size: 10px; color: var(--dsw-alias-label-secondary); }
.tc-lessonNavBtn b { font-size: 12px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tc-lessonNavSpacer { flex: 1 1 0; }
`
