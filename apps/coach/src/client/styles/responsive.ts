/** 对话栏调宽与折叠、窄屏抽屉和容器查询。 */
export const RESPONSIVE_CSS = `/* —— 对话栏列缝：拖边调宽（6px 热区，不占 grid 列）/ 折叠后的缘边重开钮 —— */
.tc-resizer { position: absolute; inset-block: 0; inline-size: 6px; z-index: 6; cursor: col-resize; touch-action: none; }
.tc-resizer::after { content: ""; position: absolute; inset-block: 0; inset-inline-start: 2px; inline-size: 2px; background: transparent; transition: background .12s; }
.tc-resizer:hover::after, .tc-courseBody.tc-resizing .tc-resizer::after { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 55%, transparent); }
.tc-resizerChat { inset-inline-end: calc(var(--tc-chat-w, 348px) - 3px); }
.tc-courseBody.tc-resizing { cursor: col-resize; user-select: none; }
.tc-courseBody.tc-resizing .tc-courseRead, .tc-courseBody.tc-resizing .tc-courseChat { pointer-events: none; }
.tc-reopen {
  position: absolute; inset-block-start: 50%; transform: translateY(-50%); z-index: 7;
  inline-size: 22px; block-size: 56px; display: inline-flex; align-items: center; justify-content: center;
  background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l1); color: var(--dsw-alias-label-secondary);
  cursor: pointer; box-shadow: 0 4px 14px rgba(0, 0, 0, .18);
}
.tc-root[data-wb-theme="light"] .tc-reopen { box-shadow: 0 4px 14px rgba(16, 24, 40, .10); }
.tc-reopenChat { inset-inline-end: 0; border-inline-end: 0; border-radius: 8px 0 0 8px; }
.tc-reopen:hover { color: var(--dsw-alias-brand-primary); border-color: var(--dsw-alias-brand-primary); }
.tc-selectAsk {
  position: fixed; z-index: 60; transform: translate(-50%, 0);
  display: inline-flex; align-items: center; gap: 5px;
  border: 1px solid var(--dsw-alias-brand-primary); border-radius: 999px;
  background: var(--dsw-alias-brand-primary); color: var(--dsw-alias-bg-base);
  font: inherit; font-size: 11.5px; font-weight: 600; padding: 5px 11px; cursor: pointer;
  box-shadow: 0 6px 18px rgba(0, 0, 0, .3);
  white-space: nowrap;
}
.tc-root[data-wb-theme="light"] .tc-selectAsk { box-shadow: 0 6px 18px rgba(16, 24, 40, .18); }
.tc-selectAsk:hover { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 86%, var(--dsw-alias-label-primary)); }
@container (min-width: 1101px) {
  .tc-courseToc.tc-collapsed { border-inline-end: 0; visibility: hidden; pointer-events: none; }
}
@container (max-width: 1100px) {
  .tc-courseToc {
    position: absolute; inset-block: 0; inset-inline-start: 64px; z-index: 30;
    inline-size: min(300px, calc(100% - 64px)); visibility: hidden; pointer-events: none;
    transform: translateX(-102%); transition: transform .18s ease, visibility .18s;
    box-shadow: 12px 0 40px rgba(0, 0, 0, .32);
  }
  .tc-courseBody.tc-tocOpen .tc-courseToc { visibility: visible; pointer-events: auto; transform: none; }
  .tc-courseBody.tc-tocOpen::before {
    content: ""; position: absolute; inset: 0; z-index: 29; background: rgba(0, 0, 0, .42);
  }
  .tc-root[data-wb-theme="light"] .tc-courseToc { box-shadow: 12px 0 40px rgba(16, 24, 40, .16); }
  .tc-root[data-wb-theme="light"] .tc-courseBody.tc-tocOpen::before { background: rgba(16, 24, 40, .24); }
  .tc-tocToggle { padding-inline: 7px; }
  .tc-tocToggleLabel { display: none; }
}
@container (min-width: 901px) {
  .tc-courseChat.tc-collapsed { display: none; }
}
@container (max-width: 900px) {
  .tc-courseChat {
    position: absolute; inset-block: 0; inset-inline-end: 0; z-index: 40;
    inline-size: min(360px, 92%);
    box-shadow: -12px 0 40px rgba(0, 0, 0, .45);
    transform: translateX(102%); transition: transform .18s ease;
  }
  .tc-courseChat .tc-chatClose { display: inline-grid; }
  .tc-courseBody.tc-chatOpen .tc-courseChat { transform: none; }
  .tc-courseBody.tc-chatOpen::after {
    content: ""; position: absolute; inset: 0; z-index: 39;
    background: rgba(0, 0, 0, .55);
  }
  .tc-root[data-wb-theme="light"] .tc-courseChat { box-shadow: -12px 0 40px rgba(16, 24, 40, .18); }
  .tc-root[data-wb-theme="light"] .tc-courseBody.tc-chatOpen::after { background: rgba(16, 24, 40, .28); }
  .tc-courseChips .tc-chipMono { display: none; }
  .tc-accountName { display: none; }
  .tc-account { padding: 3px; border-color: transparent; background: transparent; border-radius: 50%; }
  .tc-account > svg { display: none; }
  .tc-welcomeHero { grid-template-columns: minmax(0, 1fr); gap: 26px; }
  .tc-welcomeTitle { font-size: 30px; }
  .tc-welcomePoints { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@container (max-width: 700px) {
  .tc-menuRail { display: none; }
  .tc-courseToc { inset-inline-start: 0; inline-size: min(300px, 92%); }
  .tc-courseChips { display: none; }
  .tc-courseBarTitle { display: none; }
  .tc-courseReadInner { padding: 14px 14px 26px; }
  .tc-courseTitle { font-size: 18px; }
  .tc-chatToggle { padding-inline: 7px; }
  .tc-chatToggleLabel { display: none; }
  .tc-courseList { padding: 18px 14px 40px; }
  .tc-loginCard { padding: 30px 22px 22px; }
}
@container (max-width: 560px) {
  .tc-courseBarBrand { display: none; }
  .tc-prose h2 { font-size: 20px; }
  .tc-cardsMini { grid-template-columns: minmax(0, 1fr); }
  .tc-bignumGrid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .tc-cmp { grid-template-columns: minmax(0, 1fr); }
  .tc-timeline li { flex-direction: column; gap: 2px; }
  .tc-timelineDate { min-inline-size: 0; }
  .tc-welcomePoints { grid-template-columns: minmax(0, 1fr); }
}
@media (prefers-reduced-motion: reduce) {
  .tc-root *, .tc-root *::before, .tc-root *::after { scroll-behavior: auto !important; transition: none !important; animation: none !important; }
  .tc-root .tc-spinner { animation: tc-spin 2.5s linear infinite !important; }
}
@container (max-width: 300px) {
  .tc-courseBar { padding-inline: 10px; }
  .tc-viewBar { padding-inline: 10px; }
  .tc-courseCrumbs .tc-crumbCourse { display: none; }
}
`
