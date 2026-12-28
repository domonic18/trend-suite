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
  --r-ctrl: 10px;
  --p-font-mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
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
.tc-readerTitle { margin: 0; font-size: 19px; line-height: 1.45; font-weight: 650; letter-spacing: -.01em; }
.tc-readerMeta { margin: 6px 0 0; color: var(--dsw-alias-label-secondary); font-size: 11px; }
.tc-citationBanner {
  display: flex; align-items: center; gap: 7px; margin: 0 0 12px; padding: 7px 10px;
  border-radius: var(--tc-radius-sm); font-size: 11.5px;
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 11%, var(--dsw-alias-bg-layer-1));
  border: 1px solid color-mix(in srgb, var(--dsw-alias-brand-primary) 28%, var(--dsw-alias-border-l1));
  color: var(--dsw-alias-label-primary);
}
.tc-citationBanner svg { color: var(--dsw-alias-brand-primary); flex: none; }
.tc-prose { font-size: 13px; line-height: 1.85; overflow-wrap: anywhere; }
.tc-prose > :first-child { margin-block-start: 0; }
.tc-prose > :last-child { margin-block-end: 0; }
.tc-prose h1, .tc-prose h2, .tc-prose h3 { line-height: 1.45; letter-spacing: -.005em; margin: 1.5em 0 .55em; font-weight: 650; }
.tc-prose h1 { font-size: 18px; }
.tc-prose h2 { font-size: 16px; }
.tc-prose h3 { font-size: 14px; }
.tc-prose p { margin: 0 0 .85em; white-space: pre-wrap; }
.tc-prose ul, .tc-prose ol { margin: 0 0 .9em; padding-inline-start: 1.5em; }
.tc-prose li { margin-block: .25em; }
.tc-prose strong { font-weight: 650; }
.tc-prose code { font: .92em ui-monospace, SFMono-Regular, Menlo, monospace; background: var(--dsw-alias-bg-layer-2); border-radius: 4px; padding: 1px 4px; }
.tc-prose blockquote { margin: 0 0 1em; border-inline-start: 2px solid var(--dsw-alias-brand-primary); padding: 7px 11px; background: var(--dsw-alias-bg-layer-1); border-radius: 0 7px 7px 0; color: var(--dsw-alias-label-secondary); }
.tc-prose hr { border: 0; border-block-start: 1px solid var(--dsw-alias-border-l1); margin-block: 1.2em; }
.tc-anchor { color: var(--dsw-alias-brand-primary); border-block-end: 1px dotted var(--dsw-alias-brand-primary); }
.tc-directive {
  margin: 0 0 12px; padding: 11px 12px; border-radius: var(--tc-radius-sm);
  border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1);
}
.tc-directiveTitle { margin: 0 0 5px; font-size: 12px; font-weight: 650; }
.tc-directive p { margin: 0 0 .6em; color: var(--dsw-alias-label-secondary); }
.tc-directive p:last-child { margin-block-end: 0; }
.tc-directiveThink { border-inline-start: 2px solid var(--dsw-alias-brand-primary); }
.tc-directiveWarn { border-inline-start: 2px solid var(--dsw-alias-state-warn-primary); }
.tc-cardsMini { display: grid; gap: 6px; grid-template-columns: repeat(auto-fit, minmax(110px, 1fr)); margin-block-start: 6px; }
.tc-miniCard { border: 1px solid var(--dsw-alias-border-l1); border-radius: 7px; padding: 8px; background: var(--dsw-alias-bg-base); }
.tc-miniCard b { display: block; font-size: 12px; margin-block-end: 2px; }
.tc-miniCard span { display: block; color: var(--dsw-alias-label-secondary); font-size: 11.5px; line-height: 1.55; }
.tc-figure { margin: 0 0 14px; padding: 8px; border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--tc-radius-sm); background: var(--dsw-alias-bg-layer-1); }
.tc-figure img { display: block; inline-size: 100%; block-size: auto; max-block-size: 46vh; object-fit: contain; border-radius: 5px; background: var(--dsw-alias-bg-base); }
.tc-figure figcaption { margin: 6px 2px 0; color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 1.55; }
.tc-miniTimeline { margin: 7px 0 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 7px; }
.tc-miniTimeline li { display: flex; gap: 8px; align-items: flex-start; font-size: 12px; }
.tc-miniTimeline .tc-timelineDate { flex: none; color: var(--dsw-alias-label-secondary); font: 10.5px ui-monospace, SFMono-Regular, Menlo, monospace; min-inline-size: 6.8em; }
.tc-miniTimeline b { font-weight: 550; }
.tc-miniTimeline span { display: block; color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 1.55; }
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
  position: relative; flex: 1; min-block-size: 0;
  display: grid; grid-template-columns: 232px minmax(0, 1fr) 252px;
}
.tc-courseTree {
  min-block-size: 0; display: flex; flex-direction: column;
  border-inline-end: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-layer-1);
}
.tc-treeHead {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 12px 12px 6px; font-size: 11px; font-weight: 650;
  color: var(--dsw-alias-label-secondary); letter-spacing: .02em;
}
.tc-treePct { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-weight: 600; color: var(--dsw-alias-label-primary); }
.tc-courseTree > .tc-progressTrack { margin: 0 12px 8px; flex: none; }
.tc-treeScroll { flex: 1; min-block-size: 0; overflow-y: auto; padding: 4px 8px 16px; }
.tc-treeScroll::-webkit-scrollbar { inline-size: 6px; }
.tc-treeScroll::-webkit-scrollbar-thumb { background: var(--dsw-alias-border-l2); border-radius: 999px; }
.tc-treeRoot {
  padding: 4px 6px 6px; font-size: 10.5px; font-weight: 650;
  color: var(--dsw-alias-label-secondary); letter-spacing: .04em; text-transform: uppercase;
}
.tc-treeCourseWrap { margin-block-end: 2px; }
.tc-treeCourse {
  display: flex; align-items: center; gap: 6px; inline-size: 100%; text-align: start;
  border: 0; background: transparent; color: var(--dsw-alias-label-primary);
  font: inherit; font-size: 12px; font-weight: 550; padding: 7px 6px; border-radius: 7px; cursor: pointer;
}
.tc-treeCourse:hover { background: var(--dsw-alias-bg-layer-2); }
.tc-treeCourseOn { color: var(--dsw-alias-label-primary); }
.tc-treeChevron { flex: none; color: var(--dsw-alias-label-secondary); transition: transform .15s ease; }
.tc-treeCourseOn .tc-treeChevron { transform: rotate(90deg); }
.tc-treeCourseTitle { flex: 1; min-inline-size: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tc-treeCoursePct { flex: none; font: 10.5px ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--dsw-alias-label-secondary); }
.tc-treeChapter { padding: 2px 0 6px; }
.tc-treeChapterTitle {
  padding: 6px 6px 3px; font-size: 10.5px; font-weight: 600;
  color: var(--dsw-alias-label-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.tc-treeSection {
  display: flex; align-items: center; gap: 7px; inline-size: 100%; text-align: start;
  border: 0; background: transparent; color: var(--dsw-alias-label-primary);
  font: inherit; font-size: 12px; padding: 6px 6px 6px 14px; border-radius: 7px; cursor: pointer;
}
.tc-treeSection:hover { background: var(--dsw-alias-bg-layer-2); }
.tc-treeSectionOn {
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, transparent);
  color: var(--dsw-alias-label-primary); font-weight: 600;
}
.tc-treeState {
  flex: none; inline-size: 20px; block-size: 20px; display: grid; place-items: center;
  border-radius: 999px; border: 1px solid var(--dsw-alias-border-l1);
  font: 9.5px ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--dsw-alias-label-secondary);
}
.tc-treeStateDone {
  border-color: transparent; color: var(--dsw-alias-state-success-primary);
  background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 14%, transparent);
}
.tc-treeSectionTitle { flex: 1; min-inline-size: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tc-treeTime { flex: none; font: 10px ui-monospace, SFMono-Regular, Menlo, monospace; color: var(--dsw-alias-label-secondary); }
.tc-treeNote { margin: 4px 6px; padding-inline-start: 14px; font-size: 11px; color: var(--dsw-alias-label-secondary); line-height: 1.6; }
.tc-courseRead { min-block-size: 0; overflow-y: auto; overflow-x: hidden; }
.tc-courseRead::-webkit-scrollbar { inline-size: 8px; }
.tc-courseRead::-webkit-scrollbar-thumb { background: var(--dsw-alias-border-l2); border-radius: 999px; }
.tc-courseReadInner { max-inline-size: 780px; margin: 0 auto; padding: 18px 24px 32px; }
.tc-courseTitle { margin: 0; font-size: 21px; line-height: 1.4; font-weight: 650; letter-spacing: -.01em; }
.tc-courseMetaChips { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-block-start: 8px; }
.tc-courseReadInner :is(h2, h3, h4, [id]) { scroll-margin-top: 12px; }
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
.tc-courseRail {
  min-block-size: 0; overflow-y: auto; display: flex; flex-direction: column; gap: 10px;
  padding: 12px 10px 18px; border-inline-start: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-base);
}
.tc-courseRail::-webkit-scrollbar { inline-size: 6px; }
.tc-courseRail::-webkit-scrollbar-thumb { background: var(--dsw-alias-border-l2); border-radius: 999px; }
.tc-railCard {
  border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--tc-radius);
  background: var(--dsw-alias-bg-layer-1); padding: 11px 12px; flex: none;
}
.tc-railCardQuiet { background: transparent; border-style: dashed; }
.tc-railTitle { margin: 0 0 6px; font-size: 12px; font-weight: 650; }
.tc-railAnchors { display: flex; flex-direction: column; gap: 1px; }
.tc-railAnchor {
  display: block; inline-size: 100%; text-align: start; border: 0;
  border-inline-start: 2px solid transparent; border-radius: 0 6px 6px 0;
  background: transparent; color: var(--dsw-alias-label-secondary);
  font: inherit; font-size: 11.5px; line-height: 1.5; padding: 4px 6px; cursor: pointer;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.tc-railAnchor[data-level='2'] { padding-inline-start: 14px; }
.tc-railAnchor[data-level='3'] { padding-inline-start: 24px; font-size: 11px; }
.tc-railAnchor:hover { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-2); }
.tc-railAnchorOn {
  color: var(--dsw-alias-label-primary); font-weight: 600;
  border-inline-start-color: var(--dsw-alias-brand-primary);
  background: color-mix(in srgb, var(--dsw-alias-brand-primary) 9%, transparent);
}
.tc-railBody { margin: 0 0 8px; color: var(--dsw-alias-label-secondary); font-size: 11.5px; line-height: 1.65; }
.tc-railNote { margin: 6px 0 0; color: var(--dsw-alias-label-secondary); font-size: 10.5px; line-height: 1.55; }
.tc-railQuote { color: var(--dsw-alias-label-primary); border-inline-start: 2px solid var(--dsw-alias-border-l2); padding-inline-start: 6px; }
.tc-railStat {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding-block: 2px; font-size: 11.5px; color: var(--dsw-alias-label-secondary);
}
.tc-railStat b { color: var(--dsw-alias-label-primary); font-weight: 600; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; }
.tc-railCard > .tc-progressTrack { margin: 4px 0 6px; }
.tc-railDone { color: var(--dsw-alias-state-success-primary) !important; }
.tc-railEmpty { padding: 8px 4px; }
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
@container (max-width: 900px) {
  .tc-courseBody { grid-template-columns: 208px minmax(0, 1fr); }
  .tc-courseRail { display: none; }
  .tc-courseChips .tc-chipMono { display: none; }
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
  .tc-headAsk { padding-inline: 7px; }
  .tc-headAskLabel { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  .tc-spinner { animation-duration: 2.5s; }
  .tc-root * { scroll-behavior: auto !important; transition: none !important; }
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
