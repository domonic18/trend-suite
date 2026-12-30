import { WIDGET_CSS } from '@trend-suite/widgets/css'

/** 只用 DSH 的 `--dsw-alias-*` 主题 token；所有类名以 tc- 开头。 */
export const COACH_CSS = `
.tc-root {
  --tc-radius: 12px;
  --tc-radius-sm: 8px;
  /* 共享课件渲染包（@trend-suite/widgets）消费的语义 token：全部由 DSH 主题 token 派生 */
  --p-bg: var(--dsw-alias-bg-layer-1);
  --p-soft: var(--dsw-alias-bg-layer-2);
  --p-line: var(--dsw-alias-border-l1);
  --p-ink: var(--dsw-alias-label-primary);
  --p-mut: var(--dsw-alias-label-secondary);
  --p-faint: color-mix(in srgb, var(--dsw-alias-label-secondary) 72%, transparent);
  --p-pri: var(--dsw-alias-brand-primary);
  --p-pri-deep: var(--dsw-alias-brand-primary);
  --p-pri-soft: color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, transparent);
  --p-acc: var(--dsw-alias-state-success-primary);
  --p-acc-soft: color-mix(in srgb, var(--dsw-alias-state-success-primary) 12%, transparent);
  --p-warn: var(--dsw-alias-state-warn-primary);
  --p-warn-soft: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 12%, transparent);
  --p-err: var(--dsw-alias-state-error-primary);
  --p-err-soft: color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent);
  --c-bg: var(--dsw-alias-bg-base);
  --c-bg-soft: var(--dsw-alias-bg-layer-1);
  --c-tint: var(--dsw-alias-bg-layer-1);
  --c-ink: var(--dsw-alias-label-primary);
  --c-line-acc: var(--dsw-alias-border-l2);
  --c-pri: var(--dsw-alias-brand-primary);
  --c-pri-deep: var(--dsw-alias-button-primary-hover);
  --c-pri-soft: color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, transparent);
  --r-panel: 14px;
  --r-ctrl: 10px;
  --p-font-sans: var(--dsh-font-family-text, ui-sans-serif, system-ui, -apple-system, "Segoe UI", "PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif);
  --p-font-mono: var(--dsh-font-family-code, ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace);
  --p-sh-sm: 0 1px 2px color-mix(in srgb, var(--dsw-alias-label-primary) 8%, transparent);
  --k-up: #d9483f;
  --k-down: #0f9d76;
  --k-grid: color-mix(in srgb, var(--dsw-alias-label-secondary) 22%, transparent);
  --k-label: var(--dsw-alias-label-secondary);
  display: flex;
  flex-direction: column;
  block-size: 100%;
  min-block-size: 0;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 13px;
  line-height: 1.55;
  container-type: inline-size;
}
.tc-root, .tc-root *, .tc-root *::before, .tc-root *::after { box-sizing: border-box; }
.tc-root :where(button, input, textarea, a):focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 2px;
}
.tc-head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 14px 16px 10px;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
  flex: none;
}
.tc-brand { display: flex; align-items: center; gap: 9px; min-inline-size: 0; flex: 1; }
.tc-mark {
  inline-size: 30px; block-size: 30px; flex: none;
  display: grid; place-items: center;
  border-radius: 9px;
  color: var(--dsw-alias-bg-base);
  background: var(--dsw-alias-brand-primary);
}
.tc-brandText { min-inline-size: 0; }
.tc-title { margin: 0; font-size: 14px; line-height: 1.3; font-weight: 650; letter-spacing: .01em; }
.tc-tagline { margin-block-start: 1px; color: var(--dsw-alias-label-secondary); font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tc-headActions { display: flex; align-items: center; gap: 3px; flex: none; }
.tc-balance {
  display: inline-flex; align-items: center; gap: 4px;
  border: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-secondary);
  border-radius: 999px;
  padding: 3px 9px;
  font: inherit; font-size: 11px; cursor: pointer; white-space: nowrap;
}
.tc-balance:hover { border-color: var(--dsw-alias-border-l2); color: var(--dsw-alias-label-primary); }
.tc-balance strong { color: var(--dsw-alias-label-primary); font-weight: 650; }
.tc-iconBtn {
  display: inline-grid; place-items: center;
  inline-size: 28px; block-size: 28px;
  border: 0; border-radius: var(--tc-radius-sm);
  color: var(--dsw-alias-label-secondary); background: transparent;
  cursor: pointer; flex: none;
}
.tc-iconBtn:hover { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-2); }
.tc-iconBtn[disabled] { opacity: .45; cursor: default; }
.tc-tabs { display: flex; gap: 2px; padding: 8px 12px 0; border-bottom: 1px solid var(--dsw-alias-border-l1); flex: none; }
.tc-tab {
  position: relative; border: 0; background: transparent; color: var(--dsw-alias-label-secondary);
  font: inherit; font-size: 12.5px; padding: 6px 12px 8px; border-radius: 7px 7px 0 0; cursor: pointer;
}
.tc-tab:hover { color: var(--dsw-alias-label-primary); }
.tc-tabOn { color: var(--dsw-alias-label-primary); font-weight: 650; }
.tc-tabOn::after {
  content: ""; position: absolute; inset-inline: 10px; inset-block-end: -1px; block-size: 2px;
  background: var(--dsw-alias-brand-primary); border-radius: 2px 2px 0 0;
}
.tc-content { flex: 1; min-block-size: 0; display: flex; flex-direction: column; }
.tc-topError { flex: none; padding: 10px 16px 0; }
.tc-scroll { flex: 1; min-block-size: 0; overflow-y: auto; overflow-x: hidden; padding: 14px 16px 20px; }
.tc-scroll::-webkit-scrollbar { inline-size: 8px; }
.tc-scroll::-webkit-scrollbar-thumb { background: var(--dsw-alias-border-l2); border-radius: 999px; }
.tc-foot {
  padding: 8px 16px 10px; border-top: 1px solid var(--dsw-alias-border-l1);
  color: var(--dsw-alias-label-secondary); font-size: 10.5px; line-height: 1.5; flex: none;
  display: flex; gap: 6px; align-items: flex-start;
}
.tc-foot svg { flex: none; margin-top: 1px; opacity: .7; }
.tc-spinner {
  inline-size: 20px; block-size: 20px; border-radius: 999px; flex: none;
  border: 2px solid var(--dsw-alias-border-l2);
  border-top-color: var(--dsw-alias-brand-primary);
  animation: tc-spin .8s linear infinite;
}
.tc-spinnerSm { inline-size: 14px; block-size: 14px; border-width: 1.5px; }
@keyframes tc-spin { to { transform: rotate(360deg); } }
.tc-spin { display: inline-flex; animation: tc-spin .9s linear infinite; }
.tc-loading { display: flex; align-items: center; gap: 9px; color: var(--dsw-alias-label-secondary); padding: 20px 4px; font-size: 12px; }
.tc-center { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; text-align: center; min-block-size: 220px; padding: 24px; }
.tc-center h2 { margin: 4px 0 0; font-size: 16px; font-weight: 650; }
.tc-center p { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 12.5px; max-inline-size: 34em; line-height: 1.65; }
.tc-error { color: var(--dsw-alias-state-error-primary); }
.tc-errorPanel {
  border: 1px solid color-mix(in srgb, var(--dsw-alias-state-error-primary) 35%, var(--dsw-alias-border-l1));
  background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 7%, var(--dsw-alias-bg-base));
  border-radius: var(--tc-radius); padding: 14px; margin-block: 10px;
}
.tc-errorTitle { display: flex; align-items: center; gap: 6px; color: var(--dsw-alias-state-error-primary); font-size: 13px; font-weight: 650; margin: 0 0 4px; }
.tc-errorBody { color: var(--dsw-alias-label-secondary); font-size: 12px; margin: 0; overflow-wrap: anywhere; }
.tc-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-block-start: 12px; }
.tc-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--tc-radius-sm);
  background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary);
  padding: 6px 11px; font: inherit; font-size: 12px; font-weight: 550; cursor: pointer;
  text-decoration: none; min-block-size: 30px;
}
.tc-btn:hover { border-color: var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-2); }
.tc-btn[disabled] { opacity: .55; cursor: default; }
.tc-btnPrimary { border-color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-brand-primary); color: var(--dsw-alias-bg-base); }
.tc-btnPrimary:hover { border-color: var(--dsw-alias-brand-primary); background: color-mix(in srgb, var(--dsw-alias-brand-primary) 86%, var(--dsw-alias-label-primary)); }
.tc-btnQuiet { border-color: transparent; background: transparent; color: var(--dsw-alias-label-secondary); padding-inline: 7px; }
.tc-btnQuiet:hover { background: var(--dsw-alias-bg-layer-2); border-color: transparent; color: var(--dsw-alias-label-primary); }
.tc-btnSmall { min-block-size: 26px; padding: 3px 8px; font-size: 11.5px; }
.tc-link { color: var(--dsw-alias-brand-primary); text-decoration: none; cursor: pointer; }
.tc-link:hover { text-decoration: underline; }
.tc-auth { max-inline-size: 420px; margin: 0 auto; }
.tc-authCard {
  border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1);
  border-radius: 16px; padding: 20px; margin-block-start: 14px;
}
.tc-authCard h2 { margin: 0 0 6px; font-size: 17px; line-height: 1.35; font-weight: 650; }
.tc-authCard p { margin: 0; color: var(--dsw-alias-label-secondary); line-height: 1.7; font-size: 12.5px; }
.tc-authQr {
  inline-size: 200px; max-inline-size: 100%; margin: 14px auto 8px; padding: 12px;
  background: #ffffff; border-radius: 12px; display: grid; place-items: center;
}
.tc-authQr svg { display: block; inline-size: 100%; block-size: auto; }
.tc-authCode {
  margin: 16px 0 8px; padding: 13px 10px; border-radius: var(--tc-radius);
  border: 1px dashed var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-base);
  font: 650 25px/1.2 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  letter-spacing: .14em; text-align: center; user-select: all;
}
.tc-authMeta { display: flex; align-items: center; gap: 6px; color: var(--dsw-alias-label-secondary); font-size: 11.5px; margin-block-start: 8px; }
.tc-authFoot { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; margin-block-start: 16px; }
.tc-settings { margin-block-start: 16px; border-top: 1px solid var(--dsw-alias-border-l1); padding-block-start: 12px; }
.tc-settings summary { cursor: pointer; color: var(--dsw-alias-label-secondary); font-size: 12px; }
.tc-settingsBody { padding-block-start: 10px; display: flex; flex-direction: column; gap: 6px; }
.tc-fieldLabel { font-size: 11.5px; color: var(--dsw-alias-label-secondary); }
.tc-input, .tc-textarea {
  inline-size: 100%; border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--tc-radius-sm);
  background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary);
  font: inherit; font-size: 12px; padding: 7px 9px;
}
.tc-input:focus, .tc-textarea:focus { outline: none; border-color: var(--dsw-alias-brand-primary); }
.tc-hint { color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 1.6; margin: 0; }
.tc-sectionLead { display: flex; align-items: flex-start; gap: 8px; margin-block-end: 10px; }
.tc-sectionLead h2 { margin: 0; font-size: 16px; line-height: 1.35; font-weight: 650; }
.tc-sectionLead p { margin: 3px 0 0; color: var(--dsw-alias-label-secondary); font-size: 12px; }
.tc-courseList { display: flex; flex-direction: column; gap: 9px; }
.tc-courseCard {
  display: flex; flex-direction: column; gap: 8px; padding: 13px 14px;
  border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--tc-radius);
  background: var(--dsw-alias-bg-layer-1);
}
.tc-courseCard:hover { border-color: var(--dsw-alias-border-l2); }
.tc-courseHead { display: flex; gap: 10px; align-items: flex-start; }
.tc-courseHead h3 { margin: 0; font-size: 14px; line-height: 1.45; font-weight: 650; flex: 1; }
.tc-courseOverview { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.65; }
.tc-progressTrack { block-size: 4px; border-radius: 999px; overflow: hidden; background: var(--dsw-alias-bg-layer-2); }
.tc-progressFill { block-size: 100%; border-radius: inherit; background: var(--dsw-alias-brand-primary); }
.tc-courseMeta { display: flex; align-items: center; justify-content: space-between; gap: 8px; color: var(--dsw-alias-label-secondary); font-size: 11px; flex-wrap: wrap; }
.tc-backRow { display: flex; align-items: center; gap: 6px; margin-block-end: 8px; flex-wrap: wrap; }
.tc-backBtn {
  display: inline-flex; align-items: center; gap: 3px; border: 0; background: transparent;
  color: var(--dsw-alias-label-secondary); font: inherit; font-size: 12px; cursor: pointer; padding: 3px 3px 3px 0;
}
.tc-backBtn:hover { color: var(--dsw-alias-label-primary); }
.tc-crumbSep { color: var(--dsw-alias-label-secondary); opacity: .55; font-size: 11px; }
.tc-crumb { color: var(--dsw-alias-label-secondary); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-inline-size: 100%; }
.tc-outline { display: flex; flex-direction: column; gap: 12px; }
.tc-chapter { border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--tc-radius); overflow: hidden; background: var(--dsw-alias-bg-layer-1); }
.tc-chapterTitle { margin: 0; padding: 9px 12px; font-size: 12px; font-weight: 650; color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-bg-layer-2); }
.tc-sectionList { list-style: none; margin: 0; padding: 4px; display: flex; flex-direction: column; gap: 1px; }
.tc-sectionBtn {
  display: flex; align-items: center; gap: 9px; inline-size: 100%; text-align: start;
  border: 0; background: transparent; color: var(--dsw-alias-label-primary); font: inherit;
  padding: 8px 8px; border-radius: 7px; cursor: pointer; font-size: 12.5px;
}
.tc-sectionBtn:hover { background: var(--dsw-alias-bg-layer-2); }
.tc-sectionNum { color: var(--dsw-alias-label-secondary); font: 11px ui-monospace, SFMono-Regular, Menlo, monospace; flex: none; min-inline-size: 1.8em; }
.tc-sectionName { flex: 1; min-inline-size: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tc-sectionState { color: var(--dsw-alias-label-secondary); flex: none; display: inline-flex; align-items: center; gap: 3px; font-size: 10.5px; }
.tc-doneIcon { color: var(--dsw-alias-state-success-primary); }
.tc-readerHeader { margin-block-end: 12px; }
.tc-readerEyebrow { color: var(--dsw-alias-label-secondary); font-size: 11px; margin: 0 0 4px; letter-spacing: .02em; }
.tc-readerTitle { margin: 0; font-size: 19px; line-height: 1.45; font-weight: 650; letter-spacing: -.01em; text-wrap: balance; }
.tc-readerMeta { margin: 6px 0 0; color: var(--dsw-alias-label-secondary); font-size: 11px; }
.tc-citationBanner {
  display: flex; align-items: center; gap: 7px; margin: 0 0 12px; padding: 7px 10px;
  border-radius: var(--tc-radius-sm); font-size: 11.5px;
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 11%, var(--dsw-alias-bg-layer-1));
  border: 1px solid color-mix(in srgb, var(--dsw-alias-brand-primary) 28%, var(--dsw-alias-border-l1));
  color: var(--dsw-alias-label-primary);
}
.tc-citationBanner svg { color: var(--dsw-alias-brand-primary); flex: none; }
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
.tc-clipTime { color: var(--dsw-alias-label-secondary); font: 10.5px ui-monospace, SFMono-Regular, Menlo, monospace; flex: none !important; }
.tc-suggestion { border: 1px solid var(--dsw-alias-border-l1); border-radius: 9px; background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font: inherit; font-size: 12px; padding: 7px 10px; cursor: pointer; text-align: start; line-height: 1.55; }
.tc-suggestion:hover { border-color: var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-2); }
.tc-lastQaWrap { flex: none; padding: 10px 16px 0; }
.tc-lastQa { border: 1px solid color-mix(in srgb, var(--dsw-alias-brand-primary) 24%, var(--dsw-alias-border-l1)); background: var(--dsw-alias-bg-layer-1); border-radius: var(--tc-radius); padding: 10px 12px; }
.tc-lastQaHead { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; color: var(--dsw-alias-label-secondary); font-size: 11.5px; }
.tc-lastQaHead svg { color: var(--dsw-alias-brand-primary); flex: none; }
.tc-lastQaHead b { color: var(--dsw-alias-label-primary); font-weight: 600; }
.tc-lastQaUsage { margin-inline-start: auto; color: var(--dsw-alias-label-secondary); white-space: nowrap; font-size: 10.5px; }
.tc-lastQaNote { color: var(--dsw-alias-label-secondary); font-size: 11.5px; margin-block-start: 5px; }
.tc-lastQaNearest { display: flex; flex-direction: column; gap: 5px; margin-block-start: 8px; font-size: 11px; color: var(--dsw-alias-label-secondary); }
.tc-lastQaHint { margin: 7px 0 0; font-size: 10.5px; line-height: 1.55; color: var(--dsw-alias-label-secondary); }
.tc-citations { display: flex; flex-wrap: wrap; gap: 5px; margin-block-start: 7px; }
.tc-citationChip { display: inline-flex; align-items: center; gap: 5px; max-inline-size: 100%; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-secondary); border-radius: 999px; padding: 3px 8px; font: inherit; font-size: 10.5px; cursor: pointer; text-align: start; }
.tc-citationChip:hover { color: var(--dsw-alias-label-primary); border-color: var(--dsw-alias-brand-primary); }
.tc-citationChip b { color: var(--dsw-alias-brand-primary); font-weight: 700; flex: none; }
.tc-citationChip span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tc-billingHero { border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--tc-radius); background: var(--dsw-alias-bg-layer-1); padding: 16px; margin-block-end: 14px; }
.tc-billingLabel { margin: 0 0 2px; color: var(--dsw-alias-label-secondary); font-size: 11.5px; }
.tc-billingNum { margin: 0; font-size: 32px; line-height: 1.2; font-weight: 650; letter-spacing: -.02em; }
.tc-billingNum small { margin-inline-start: 5px; font-size: 12px; font-weight: 400; color: var(--dsw-alias-label-secondary); letter-spacing: 0; }
.tc-billingSub { margin: 9px 0 0; padding-block-start: 10px; border-block-start: 1px solid var(--dsw-alias-border-l1); color: var(--dsw-alias-label-secondary); font-size: 11.5px; line-height: 1.65; }
.tc-ledger { border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--tc-radius); background: var(--dsw-alias-bg-layer-1); overflow: hidden; }
.tc-ledger h3 { margin: 0; padding: 9px 12px; background: var(--dsw-alias-bg-layer-2); font-size: 12px; font-weight: 650; }
.tc-ledgerRow { display: flex; align-items: flex-start; gap: 9px; padding: 9px 12px; border-block-start: 1px solid var(--dsw-alias-border-l1); }
.tc-ledgerDate { flex: none; color: var(--dsw-alias-label-secondary); font: 10.5px/1.6 ui-monospace, SFMono-Regular, Menlo, monospace; min-inline-size: 9.8em; }
.tc-ledgerText { flex: 1; min-inline-size: 0; }
.tc-ledgerText span { display: block; color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 1.5; }
.tc-ledgerText b { display: block; font-size: 12px; font-weight: 500; line-height: 1.6; overflow-wrap: anywhere; }
.tc-ledgerDelta { flex: none; font: 600 11.5px ui-monospace, SFMono-Regular, Menlo, monospace; white-space: nowrap; }
.tc-ledgerDeltaPlus { color: var(--dsw-alias-state-success-primary); }
.tc-ledgerDeltaMinus { color: var(--dsw-alias-label-primary); }
.tc-empty { color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.7; padding: 14px 4px; }
.tc-infoNote { display: flex; gap: 6px; align-items: flex-start; color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 1.65; margin: 12px 2px 0; }
.tc-infoNote svg { flex: none; margin-top: 1px; }
/* —— 课程学习主面板（main[key=course]）：左目录 / 中阅读 / 右本节栏 —— */
.tc-courseBar {
  display: flex; align-items: center; gap: 10px; flex: none;
  padding: 10px 16px; border-bottom: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-base);
}
html[data-platform='darwin'] .tc-courseBar,
html[data-windows-titlebar] .tc-courseBar {
  padding-block-start: calc(10px + var(--dsh-frame-top-clearance, 0px));
}
.tc-courseBarBrand { display: flex; align-items: center; gap: 8px; flex: none; min-inline-size: 0; }
.tc-courseBarTitle { margin: 0; font-size: 13.5px; line-height: 1.3; font-weight: 650; letter-spacing: .01em; white-space: nowrap; }
.tc-courseCrumbs {
  display: flex; align-items: center; gap: 6px; min-inline-size: 0; flex: 1 1 0;
  color: var(--dsw-alias-label-secondary); font-size: 11.5px; white-space: nowrap; overflow: hidden;
}
.tc-courseCrumbs b { color: var(--dsw-alias-label-primary); font-weight: 600; overflow: hidden; text-overflow: ellipsis; }
.tc-crumbCourse { overflow: hidden; text-overflow: ellipsis; }
.tc-courseChips { display: flex; align-items: center; gap: 5px; flex: none; }
.tc-courseBar .tc-headActions { margin-inline-start: auto; }
.tc-chip {
  display: inline-flex; align-items: center; gap: 4px;
  border: 1px solid var(--dsw-alias-border-l1); border-radius: 999px;
  background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-secondary);
  padding: 2px 8px; font-size: 10.5px; line-height: 1.5; white-space: nowrap;
}
.tc-chipMono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.tc-chipQuiet { border-color: transparent; background: transparent; padding-inline: 4px; }
.tc-outlineToggle { display: none; }
.tc-courseBoot {
  flex: 1; min-block-size: 0; display: flex; flex-direction: column;
}
.tc-courseBoot > .tc-center { flex: 1; }
.tc-authArea { flex: 1; min-block-size: 0; display: flex; flex-direction: column; }
.tc-courseBody {
  position: relative; flex: 1; min-block-size: 0; overflow: hidden;
  display: grid; grid-template-columns: 244px minmax(0, 1fr) 348px;
}
.tc-courseTree {
  min-block-size: 0; display: flex; flex-direction: column;
  border-inline-end: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-1);
}
.tc-treeHead {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 12px 12px 6px; font-size: 12px; font-weight: 650;
  color: var(--dsw-alias-label-secondary); letter-spacing: .02em;
}
.tc-treePct { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-weight: 600; color: var(--dsw-alias-label-primary); }
.tc-courseTree > .tc-progressTrack { margin: 0 12px 8px; flex: none; }
.tc-treeScroll { flex: 1; min-block-size: 0; overflow-y: auto; padding: 4px 8px 16px; }
.tc-treeScroll::-webkit-scrollbar { inline-size: 6px; }
.tc-treeScroll::-webkit-scrollbar-thumb { background: var(--dsw-alias-border-l2); border-radius: 999px; }
.tc-treeRoot {
  padding: 4px 6px 6px; font-size: 11.5px; font-weight: 650;
  color: var(--dsw-alias-label-secondary); letter-spacing: .04em; text-transform: uppercase;
}
.tc-treeCourseWrap { margin-block-end: 2px; }
.tc-treeCourse {
  display: flex; align-items: center; gap: 6px; inline-size: 100%; text-align: start;
  border: 0; background: transparent; color: var(--dsw-alias-label-primary);
  font: inherit; font-size: 13px; font-weight: 550; padding: 7px 8px; border-radius: 7px; cursor: pointer;
}
.tc-treeCourse:hover { background: var(--dsw-alias-bg-layer-2); }
.tc-treeCourseOn { color: var(--dsw-alias-label-primary); }
.tc-treeChevron { flex: none; color: var(--dsw-alias-label-secondary); transition: transform .15s ease; }
.tc-treeCourseOn .tc-treeChevron { transform: rotate(90deg); }
.tc-treeCourseTitle { flex: 1; min-inline-size: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tc-treeCoursePct { flex: none; font: 11px ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--dsw-alias-label-secondary); }
.tc-treeChapter { padding: 2px 0 6px; }
.tc-treeChapterTitle {
  padding: 6px 6px 3px; font-size: 12px; font-weight: 600;
  color: var(--dsw-alias-label-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.tc-treeSection {
  display: flex; align-items: center; gap: 7px; inline-size: 100%; text-align: start;
  border: 0; background: transparent; color: var(--dsw-alias-label-primary);
  font: inherit; font-size: 13px; padding: 6px 8px 6px 14px; border-radius: 7px; cursor: pointer;
}
.tc-treeSection:hover { background: var(--dsw-alias-bg-layer-2); }
.tc-treeSectionOn {
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, transparent);
  color: var(--dsw-alias-label-primary); font-weight: 600;
}
.tc-treeState {
  flex: none; inline-size: 20px; block-size: 20px; display: grid; place-items: center;
  border-radius: 999px; border: 1px solid var(--dsw-alias-border-l1);
  font: 10px ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--dsw-alias-label-secondary);
}
.tc-treeStateDone {
  border-color: transparent; color: var(--dsw-alias-state-success-primary);
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 14%, transparent);
}
.tc-treeSectionTitle { flex: 1; min-inline-size: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tc-treeTime { flex: none; font: 11px ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--dsw-alias-label-secondary); }
.tc-treeNote { margin: 4px 6px; padding-inline-start: 14px; font-size: 12px; color: var(--dsw-alias-label-secondary); line-height: 1.6; }
/* 树底「最近提问」：本机最近问过的问题（点开回该课对话并定位到该问题） */
.tc-recent {
  flex: none; max-block-size: 44%; min-block-size: 0; display: flex; flex-direction: column; gap: 4px;
  padding: 8px 8px 10px; border-block-start: 1px solid var(--dsw-alias-border-l1);
}
.tc-recentHead {
  display: flex; align-items: baseline; justify-content: space-between; gap: 6px; padding: 0 6px;
  font-size: 12px; font-weight: 650; color: var(--dsw-alias-label-secondary); letter-spacing: .02em;
}
.tc-recentHead small { font-size: 11px; font-weight: 500; color: var(--dsw-alias-label-caption); letter-spacing: 0; }
.tc-recentList { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 1px; overflow-y: auto; min-block-size: 0; }
.tc-recentList::-webkit-scrollbar { inline-size: 6px; }
.tc-recentList::-webkit-scrollbar-thumb { background: var(--dsw-alias-border-l2); border-radius: 999px; }
.tc-recentRow {
  display: flex; align-items: center; gap: 6px; inline-size: 100%; text-align: start;
  border: 0; background: transparent; color: var(--dsw-alias-label-secondary);
  font: inherit; font-size: 13px; padding: 6px 8px; border-radius: 8px; cursor: pointer;
}
.tc-recentRow:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.tc-recentTitle { flex: 1; min-inline-size: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tc-recentCourse {
  flex: none; max-inline-size: 72px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-size: 10.5px; color: var(--dsw-alias-label-caption);
}
.tc-recentTime { flex: none; font: 11px ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--dsw-alias-label-caption); }
.tc-recentEmpty { margin: 0; padding: 2px 6px 4px; font-size: 12.5px; line-height: 1.7; color: var(--dsw-alias-label-caption); }
.tc-headAppearance { flex: none; }
.tc-accountWrap { position: relative; display: inline-flex; flex: none; }
.tc-account {
  display: inline-flex; align-items: center; gap: 6px; block-size: 28px; max-inline-size: 100%;
  padding: 0 9px 0 3px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 999px;
  background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary);
  font: inherit; font-size: 12.5px; cursor: pointer;
}
.tc-account:hover, .tc-account[aria-expanded="true"] { border-color: var(--dsw-alias-border-selected); }
.tc-accountAva {
  display: inline-grid; place-items: center; flex: none; inline-size: 22px; block-size: 22px;
  border-radius: 50%; background: var(--dsw-alias-state-business-tertiary);
  color: var(--dsw-alias-brand-text); font-size: 11px; font-weight: 700;
}
.tc-accountName { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-inline-size: 180px; }
.tc-account > svg { flex: none; opacity: .55; }
.tc-accountMenu {
  position: absolute; inset-block-start: calc(100% + 6px); inset-inline-end: 0; z-index: 30;
  min-inline-size: 220px; padding: 6px; border: 1px solid var(--dsw-alias-border-l2);
  border-radius: var(--tc-radius); background: var(--dsw-alias-bg-overlay);
  box-shadow: 0 10px 30px rgba(0, 0, 0, .28); color: var(--dsw-alias-label-primary);
}
.tc-root[data-wb-theme="light"] .tc-accountMenu { box-shadow: 0 10px 30px rgba(16, 24, 40, .12); }
.tc-accountMenuHead { padding: 6px 8px 4px; }
.tc-accountMenuName { font-size: 13.5px; font-weight: 650; overflow-wrap: anywhere; }
.tc-accountHandle { font: 11.5px/1.6 var(--p-font-mono); color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.tc-accountBalance { display: flex; justify-content: space-between; gap: 8px; padding: 6px 8px 2px; font-size: 12.5px; color: var(--dsw-alias-label-secondary); }
.tc-accountBalance b { color: var(--dsw-alias-label-primary); font-weight: 650; }
.tc-accountSep { block-size: 1px; margin: 6px 2px; background: var(--dsw-alias-border-l1); }
.tc-accountLogout {
  display: flex; align-items: center; gap: 8px; inline-size: 100%; padding: 7px 8px;
  border: 0; border-radius: 8px; background: transparent; color: var(--dsw-alias-state-error-primary);
  font: inherit; font-size: 13px; cursor: pointer; text-align: start;
}
.tc-accountLogout:hover { background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 8%, transparent); }
.tc-accountLogout[disabled] { opacity: .5; cursor: default; }
.tc-courseRead { min-block-size: 0; overflow-y: auto; overflow-x: hidden; }
.tc-courseRead::-webkit-scrollbar { inline-size: 8px; }
.tc-courseRead::-webkit-scrollbar-thumb { background: var(--dsw-alias-border-l2); border-radius: 999px; }
.tc-courseReadInner { max-inline-size: 860px; margin: 0 auto; padding: 18px 24px 32px; }
.tc-courseTitle { margin: 0; font-size: 21px; line-height: 1.4; font-weight: 650; letter-spacing: -.01em; text-wrap: balance; }
.tc-courseMetaChips { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-block-start: 8px; }
.tc-courseReadInner :is(h2, h3, h4, [id]) { scroll-margin-top: 56px; }
.tc-prose .tc-anchorOn {
  color: var(--dsw-alias-label-primary);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 16%, transparent);
  border-radius: 3px; padding-inline: 2px;
}
.tc-directiveOn {
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 45%, var(--dsw-alias-border-l1));
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 7%, var(--dsw-alias-bg-layer-1));
}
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
/* —— 右列伴学对话面板（.tc-courseChat）：消息流 + 输入框，复用围栏芯片/最近知识点样式 —— */
.tc-courseChat {
  min-block-size: 0; min-inline-size: 0; display: flex; flex-direction: column;
  border-inline-start: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-base);
}
.tc-chatHead {
  display: flex; align-items: center; gap: 9px; min-block-size: 48px; flex: none;
  padding: 6px 10px 6px 14px; border-block-end: 1px solid var(--dsw-alias-border-l1);
}
.tc-chatAva {
  inline-size: 26px; block-size: 26px; flex: none; display: grid; place-items: center;
  border-radius: 8px; background: var(--dsw-alias-brand-primary);
  color: var(--dsw-alias-brand-primary-invert); font-size: 12px; font-weight: 800;
}
.tc-chatTitle { display: flex; flex-direction: column; line-height: 1.25; min-inline-size: 0; flex: 1; }
.tc-chatTitle b { font-size: 13px; }
.tc-chatTitle small { font-size: 10.5px; color: var(--dsw-alias-label-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tc-chatScope {
  flex: none; display: inline-flex; align-items: center; block-size: 22px; padding: 0 8px;
  border-radius: 999px; font-size: 10.5px; color: var(--dsw-alias-brand-primary);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, transparent);
  border: 1px solid color-mix(in srgb, var(--dsw-alias-brand-primary) 30%, transparent);
  white-space: nowrap;
}
.tc-iconBtn.tc-chatClose { display: none; }
.tc-chatList { flex: 1; min-block-size: 0; overflow-y: auto; padding: 6px 14px 10px; }
.tc-chatList::-webkit-scrollbar { inline-size: 6px; }
.tc-chatList::-webkit-scrollbar-thumb { background: var(--dsw-alias-border-l2); border-radius: 999px; }
.tc-chatMsg { margin-inline: -6px; padding-inline: 6px; border-radius: 10px; }
.tc-chatUser { display: flex; justify-content: flex-end; margin-block: 12px 4px; }
.tc-chatBubble {
  max-inline-size: 88%; padding: 8px 13px; border-radius: 14px 14px 4px 14px;
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 11%, var(--dsw-alias-bg-layer-1));
  border: 1px solid color-mix(in srgb, var(--dsw-alias-brand-primary) 22%, var(--dsw-alias-border-l1));
  font-size: 13.5px; line-height: 1.65; white-space: pre-wrap; overflow-wrap: anywhere;
}
.tc-chatAi { margin-block: 4px 10px; }
.tc-chatWho { display: flex; align-items: center; gap: 6px; margin-block-end: 5px; font-size: 11.5px; color: var(--dsw-alias-label-secondary); }
.tc-chatWho .tc-chatAva { inline-size: 20px; block-size: 20px; border-radius: 6px; font-size: 10.5px; }
.tc-chatProse { font-size: 13.5px; line-height: 1.78; }
.tc-chatProse p { margin: 0 0 8px; }
.tc-chatProse h2 { font-size: 16px; }
.tc-chatProse h3 { font-size: 15px; }
.tc-chatProse h4 { font-size: 14px; }
.tc-chatProse h5 { font-size: 13px; }
.tc-chatProse h2, .tc-chatProse h3, .tc-chatProse h4, .tc-chatProse h5 { text-wrap: balance; }
.tc-chatStreaming .tc-chatProse > :last-child::after {
  content: ""; display: inline-block; inline-size: 7px; block-size: 13px; margin-inline-start: 2px;
  vertical-align: -2px; background: var(--dsw-alias-brand-primary); border-radius: 1px;
  animation: tc-blink 1s steps(2) infinite;
}
.tc-chatThinking { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--dsw-alias-label-secondary); }
.tc-chatCursor {
  display: inline-block; inline-size: 7px; block-size: 13px;
  background: var(--dsw-alias-brand-primary); border-radius: 1px;
  animation: tc-blink 1s steps(2) infinite;
}
@keyframes tc-blink { 50% { opacity: 0; } }
.tc-chatActions { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; margin-block-start: 8px; }
.tc-chatStopBtn {
  display: inline-flex; align-items: center; gap: 5px; min-block-size: 26px; padding: 0 10px;
  border-radius: 8px; border: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-secondary);
  font: inherit; font-size: 11.5px; cursor: pointer;
}
.tc-chatStopBtn:hover { border-color: var(--dsw-alias-brand-primary); color: var(--dsw-alias-label-primary); }
.tc-chatRetry {
  display: inline-flex; align-items: center; gap: 5px; min-block-size: 26px; padding: 0 10px;
  border-radius: 8px; border: 1px solid color-mix(in srgb, var(--dsw-alias-brand-primary) 40%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, transparent);
  color: var(--dsw-alias-brand-primary); font: inherit; font-size: 11.5px; font-weight: 600; cursor: pointer;
}
.tc-chatStopped { font-size: 11px; color: var(--dsw-alias-label-secondary); }
.tc-chatNotice {
  display: flex; align-items: flex-start; gap: 6px; margin-block-start: 8px; padding: 8px 10px;
  border-radius: 8px; border: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-1); font-size: 12px; line-height: 1.65;
  color: var(--dsw-alias-label-secondary);
}
.tc-chatNotice svg { flex: none; margin-block-start: 2px; }
.tc-chatNoticeBody { flex: 1; min-inline-size: 0; }
.tc-chatNoticeBody a { color: var(--dsw-alias-brand-primary); text-decoration: none; font-weight: 600; }
.tc-chatNoticeWarn {
  border-color: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 35%, var(--dsw-alias-border-l1));
  background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 8%, var(--dsw-alias-bg-layer-1));
}
.tc-chatNoticeWarn svg { color: var(--dsw-alias-state-warn-primary); }
.tc-chatMsg.tc-chatFocus { animation: tc-chatFlash 1.8s ease; }
@keyframes tc-chatFlash {
  10% { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 14%, transparent); }
  100% { background: transparent; }
}
.tc-chatEmpty { padding: 22px 6px 10px; }
.tc-chatEmptyMark {
  inline-size: 34px; block-size: 34px; border-radius: 11px; margin-block-end: 10px;
  background: var(--dsw-alias-brand-primary); color: var(--dsw-alias-brand-primary-invert);
  display: grid; place-items: center; font-size: 15px; font-weight: 800;
}
.tc-chatEmpty b { display: block; font-size: 13.5px; margin-block-end: 4px; }
.tc-chatEmpty p { font-size: 12px; line-height: 1.7; color: var(--dsw-alias-label-secondary); margin: 0 0 10px; }
.tc-chatExamples { display: flex; flex-wrap: wrap; gap: 6px; }
.tc-chatExample {
  font: inherit; font-size: 11.5px; color: var(--dsw-alias-label-secondary);
  padding: 4px 9px; border-radius: 999px; cursor: pointer;
  border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1);
}
.tc-chatExample:hover { border-color: var(--dsw-alias-brand-primary); color: var(--dsw-alias-brand-primary); }
.tc-chatComposer { flex: none; padding: 8px 12px 10px; border-block-start: 1px solid var(--dsw-alias-border-l1); }
.tc-chatInputWrap {
  display: flex; flex-direction: column; gap: 6px; padding: 8px 10px 7px;
  border: 1px solid var(--dsw-alias-border-l1); border-radius: 14px;
  background: var(--dsw-alias-bg-layer-1);
}
.tc-chatInputWrap:focus-within { border-color: var(--dsw-alias-brand-primary); }
.tc-chatInput {
  border: 0; background: transparent; color: var(--dsw-alias-label-primary);
  font: inherit; font-size: 13px; line-height: 1.6; resize: none; outline: none;
  min-block-size: 44px; max-block-size: 120px; padding: 0; inline-size: 100%;
}
.tc-chatInput::placeholder { color: var(--dsw-alias-label-caption, var(--dsw-alias-label-secondary)); }
.tc-chatBar { display: flex; align-items: center; gap: 6px; }
.tc-chatQuota {
  display: inline-flex; align-items: center; block-size: 22px; padding: 0 9px; border-radius: 999px;
  border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-secondary); font-size: 10.5px; text-decoration: none; white-space: nowrap;
}
a.tc-chatQuota:hover { border-color: var(--dsw-alias-border-l2); color: var(--dsw-alias-label-primary); }
.tc-chatSend {
  margin-inline-start: auto; inline-size: 30px; block-size: 30px; flex: none;
  display: grid; place-items: center; border: 0; border-radius: 9px; cursor: pointer;
  background: var(--dsw-alias-brand-primary); color: var(--dsw-alias-brand-primary-invert);
}
.tc-chatSend[disabled] { opacity: .45; cursor: default; }
.tc-chatHint {
  display: flex; justify-content: space-between; gap: 8px; margin-block-start: 6px;
  font-size: 10.5px; color: var(--dsw-alias-label-secondary);
}
.tc-chatAi .tc-fenceCitations { margin-block-start: 8px; }
.tc-chatToggle { display: none; }
/* —— 阅读区顶部可折叠阅读条（.tc-readBar）：当前节 + 大纲 + 进度 + 向伴学问本节 —— */
.tc-readBar {
  position: sticky; inset-block-start: 0; z-index: 20; margin: 0 0 14px;
  border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--tc-radius);
  background: color-mix(in srgb, var(--dsw-alias-bg-base) 94%, transparent);
  backdrop-filter: blur(10px);
}
.tc-readBar > summary {
  display: flex; align-items: center; gap: 10px; padding: 8px 12px; cursor: pointer; list-style: none;
  font-size: 12.5px; color: var(--dsw-alias-label-secondary);
}
.tc-readBar > summary::-webkit-details-marker { display: none; }
.tc-readBarTitle { font-weight: 600; color: var(--dsw-alias-label-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tc-readBarMeta { color: var(--dsw-alias-label-secondary); font-size: 11.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tc-readBarChevron { margin-inline-start: auto; flex: none; font-size: 11px; color: var(--dsw-alias-brand-primary); white-space: nowrap; }
.tc-readBarPanel { padding: 0 12px 10px; }
.tc-readBarToc { display: flex; gap: 4px; overflow-x: auto; padding: 2px 0 8px; scrollbar-width: none; }
.tc-readBarToc::-webkit-scrollbar { display: none; }
.tc-readBarAnchor {
  flex: none; border: 0; background: transparent; color: var(--dsw-alias-label-secondary);
  font: inherit; font-size: 12px; padding: 4px 10px; border-radius: 999px; white-space: nowrap; cursor: pointer;
}
.tc-readBarAnchor:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.tc-readBarAnchorOn {
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, transparent);
  color: var(--dsw-alias-brand-primary); font-weight: 600;
}
.tc-readBarFoot { display: flex; align-items: center; gap: 10px; }
.tc-readBarFoot .tc-progressTrack { flex: 1; }
.tc-readBarAsk {
  flex: none; display: inline-flex; align-items: center; gap: 5px; min-block-size: 26px; padding: 0 10px;
  border-radius: 8px; border: 1px solid color-mix(in srgb, var(--dsw-alias-brand-primary) 40%, transparent);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, transparent);
  color: var(--dsw-alias-brand-primary); font: inherit; font-size: 11.5px; font-weight: 600; cursor: pointer;
}
.tc-readBarAsk:hover { border-color: var(--dsw-alias-brand-primary); }
.tc-readBarEmpty { margin: 0 0 8px; }
.tc-selectAsk {
  position: fixed; z-index: 60; transform: translate(-50%, 0);
  display: inline-flex; align-items: center; gap: 5px;
  border: 1px solid var(--dsw-alias-brand-primary); border-radius: 999px;
  background: var(--dsw-alias-brand-primary); color: var(--dsw-alias-bg-base);
  font: inherit; font-size: 11.5px; font-weight: 600; padding: 5px 11px; cursor: pointer;
  box-shadow: 0 6px 18px color-mix(in srgb, var(--dsw-alias-bg-overlay, #000) 30%, transparent);
  white-space: nowrap;
}
.tc-selectAsk:hover { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 86%, var(--dsw-alias-label-primary)); }
@container (max-width: 1100px) {
  .tc-courseBody { grid-template-columns: 224px minmax(0, 1fr) 300px; }
}
@container (max-width: 900px) {
  .tc-courseBody { grid-template-columns: 218px minmax(0, 1fr); }
  .tc-courseChat {
    position: absolute; inset-block: 0; inset-inline-end: 0; z-index: 40;
    inline-size: min(360px, 92%);
    box-shadow: -12px 0 40px color-mix(in srgb, var(--dsw-alias-bg-overlay, #000) 32%, transparent);
    transform: translateX(102%); transition: transform .18s ease;
  }
  .tc-courseChat .tc-chatClose { display: inline-grid; }
  .tc-courseBody.tc-chatOpen .tc-courseChat { transform: none; }
  .tc-courseBody.tc-chatOpen::after {
    content: ""; position: absolute; inset: 0; z-index: 39;
    background: color-mix(in srgb, var(--dsw-alias-bg-overlay, #000) 34%, transparent);
  }
  .tc-chatToggle { display: inline-flex; }
  .tc-courseChips .tc-chipMono { display: none; }
  .tc-accountName { display: none; }
  .tc-account { padding: 3px; border-color: transparent; background: transparent; border-radius: 50%; }
  .tc-account > svg { display: none; }
}
@container (max-width: 700px) {
  .tc-courseBody { grid-template-columns: minmax(0, 1fr); }
  .tc-courseTree {
    position: absolute; inset-block: 0; inset-inline-start: 0; z-index: 40;
    inline-size: min(286px, 86%);
    transform: translateX(-102%); transition: transform .18s ease;
    box-shadow: 10px 0 30px color-mix(in srgb, var(--dsw-alias-bg-overlay, #000) 22%, transparent);
    background: var(--dsw-alias-bg-base);
  }
  .tc-courseTree.tc-open { transform: none; }
  .tc-outlineToggle { display: inline-flex; }
  .tc-courseCrumbs { display: none; }
  .tc-courseChips { display: none; }
  .tc-courseReadInner { padding: 14px 14px 26px; }
  .tc-courseTitle { font-size: 18px; }
  .tc-chatToggle { padding-inline: 7px; }
  .tc-chatToggleLabel { display: none; }
}
@container (max-width: 560px) {
  .tc-prose h2 { font-size: 20px; }
  .tc-cardsMini { grid-template-columns: minmax(0, 1fr); }
  .tc-bignumGrid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .tc-cmp { grid-template-columns: minmax(0, 1fr); }
  .tc-timeline li { flex-direction: column; gap: 2px; }
  .tc-timelineDate { min-inline-size: 0; }
}
@media (prefers-reduced-motion: reduce) {
  .tc-root *, .tc-root *::before, .tc-root *::after { scroll-behavior: auto !important; transition: none !important; animation: none !important; }
  .tc-root .tc-spinner { animation: tc-spin 2.5s linear infinite !important; }
}
@container (max-width: 300px) {
  .tc-head { padding-inline: 12px; }
  .tc-scroll { padding-inline: 12px; }
  .tc-tagline { display: none; }
  .tc-ledgerDate { display: none; }
}
${WIDGET_CSS}
`

/** 回答围栏块的样式：渲染在 DSH 聊天流里（不在 .tc-root 内），单独全局注入。 */
export const COACH_FENCE_CSS = `
.tc-fenceCitations { display: flex; flex-wrap: wrap; gap: 6px; margin: 6px 0; }
.tc-fenceChip {
  display: inline-flex; align-items: center; gap: 5px; max-inline-size: 100%;
  border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-secondary); border-radius: 999px; padding: 3px 9px;
  font: inherit; font-size: 11px; cursor: pointer; text-align: start;
}
.tc-fenceChip:hover { color: var(--dsw-alias-label-primary); border-color: var(--dsw-alias-brand-primary); }
.tc-fenceChip b { color: var(--dsw-alias-brand-primary); font-weight: 700; flex: none; }
.tc-fenceChip span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tc-fenceChip:focus-visible, .tc-fenceSuggestion:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px;
}
.tc-fenceNearest {
  display: flex; flex-direction: column; gap: 5px; margin: 8px 0;
  font-size: 11.5px; color: var(--dsw-alias-label-secondary);
}
.tc-fenceNearestLabel { color: var(--dsw-alias-label-secondary); font-size: 11px; }
.tc-fenceNearestList { display: flex; flex-wrap: wrap; gap: 5px; }
.tc-fenceSuggestion {
  border: 1px solid var(--dsw-alias-border-l1); border-radius: 9px;
  background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary);
  font: inherit; font-size: 11.5px; padding: 4px 9px; cursor: pointer; text-align: start;
}
.tc-fenceSuggestion:hover { border-color: var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-2); }
.tc-fenceUsage { margin: 6px 0 0; color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 1.6; }
`

/**
 * 学员壳样式：渲染在 DSH 宿主 DOM 里（品牌栏 / 无会话首页 / composer 占位），不在 .tc-root 内。
 * 对宿主布局的覆盖只认 dsh 0.3.0-rc.4 的 data 属性与 CSS Module 类名后缀（`[class*='_xxx']`），
 * 升 dsh 时随 §8 升级复验清单一并复验。
 */
export const COACH_SHELL_CSS = `
.tc-brandBar, .tc-brandBar *, .tc-heroIntro, .tc-heroIntro *, .tc-appearance, .tc-appearance *, .tc-brandAccount, .tc-composerPlaceholder { box-sizing: border-box; }
.tc-brandBar {
  display: flex; align-items: center; gap: 8px; min-inline-size: 0; inline-size: 100%;
  padding-inline-start: max(0px, calc(var(--dsh-frame-leading-clearance, 0px) - 20px));
  font: 13px/1.4 var(--dsh-font-family-text, ui-sans-serif, system-ui, -apple-system, "Segoe UI", "PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif);
  color: var(--dsw-alias-label-primary);
}
.tc-brandBarName { font-size: 13.5px; font-weight: 700; white-space: nowrap; }
.tc-brandBack {
  display: inline-flex; align-items: center; gap: 4px; block-size: 26px; padding: 0 8px;
  border: 0; border-radius: 8px; background: transparent; color: var(--dsw-alias-label-secondary);
  font: inherit; font-size: 12.5px; cursor: pointer; white-space: nowrap;
}
.tc-brandBack:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.tc-brandBarSpace { flex: 1; }
.tc-brandAccount {
  display: inline-grid; place-items: center; flex: none; inline-size: 26px; block-size: 26px;
  border-radius: 50%; background: var(--dsw-alias-state-business-tertiary);
  color: var(--dsw-alias-brand-text);
  font: 700 12px/1 var(--dsh-font-family-text, ui-sans-serif, system-ui, -apple-system, "Segoe UI", "PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif);
}
.tc-appearance {
  display: inline-flex; align-items: center; gap: 5px; block-size: 28px; padding: 0 9px;
  border: 0; border-radius: 8px; background: transparent; color: var(--dsw-alias-label-tertiary);
  font: inherit; font-size: 12px; cursor: pointer; white-space: nowrap;
}
.tc-appearance:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.tc-appearanceValue { color: var(--dsw-alias-label-primary); font-weight: 600; }
/* 对话面头部：品牌栏占满一行，只留右栏角标；会话标题 / 面包屑 / 视图页签不进学员壳 */
[data-conversation-header-leading] { flex: 1 1 auto; min-inline-size: 0; }
[data-window-drag]:has([data-tc-brandbar]) {
  grid-template-columns: minmax(0, 1fr) auto;
  min-block-size: 0; align-items: center;
  padding: 8px 16px 8px 20px; border-block-end: 0;
}
[data-window-drag]:has([data-tc-brandbar]) [class*='_titleRow'] { min-block-size: 0; padding-inline-start: 0; }
[data-window-drag]:has([data-tc-brandbar]) :is([class*='_titleCluster'], [class*='_headerUtilities'], [class*='_tabs']) { display: none; }
[data-window-drag]:has([data-tc-brandbar]) [data-conversation-header-corner] { margin: 0; }
/* 无会话首页：品牌引导区 + composer；宿主标语 / 预览徽标 / 工作区行不进学员壳 */
.tc-heroIntro {
  flex: none; display: flex; flex-direction: column; align-items: center;
  padding: 11vh 24px 0; text-align: center;
  font: 13px/1.5 var(--dsh-font-family-text, ui-sans-serif, system-ui, -apple-system, "Segoe UI", "PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif);
  color: var(--dsw-alias-label-primary);
}
.tc-heroTitle { margin: 14px 0 0; font-size: 26px; line-height: 1.3; font-weight: 700; letter-spacing: -.01em; text-wrap: balance; }
.tc-heroLead { margin: 8px 0 0; max-inline-size: 520px; font-size: 15px; line-height: 1.8; color: var(--dsw-alias-label-secondary); text-wrap: pretty; }
.tc-heroActions { display: flex; align-items: center; justify-content: center; gap: 8px; margin-block-start: 16px; }
.tc-heroBtn {
  display: inline-flex; align-items: center; justify-content: center; block-size: 32px; padding: 0 13px;
  border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary); font: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer;
}
.tc-heroBtn:hover { background: var(--dsw-alias-bg-layer-2); }
.tc-heroBtnPrimary { border-color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-brand-primary); color: var(--dsw-alias-brand-primary-invert); }
.tc-heroBtnPrimary:hover { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 86%, var(--dsw-alias-label-primary)); }
[data-conversation-content][data-content-phase='hero']:has([data-tc-hero]) [class*='_stack'] > [class*='_headline'] { display: none; }
[data-conversation-content][data-content-phase='hero']:has([data-tc-hero]) [class*='_heroWorkspaceRow'] { display: none; }
[data-conversation-content][data-content-phase='hero']:has([data-tc-hero]) [data-conversation-scroll] { justify-content: flex-start; }
[data-conversation-content][data-content-phase='hero']:has([data-tc-hero]) [class*='_composerHero'] { padding-block: 22px 32px; }
`
