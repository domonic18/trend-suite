/** 课程头部、功能菜单栏、课程列表卡片与主体网格。 */
export const COURSE_CSS = `/* —— 课程头部：面包屑（可点）/ 进度 chip / 外观 · 伴学开合 · 账号 —— */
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
.tc-courseBarTitle { font-size: 13.5px; line-height: 1.3; font-weight: 650; letter-spacing: .01em; white-space: nowrap; }
.tc-courseCrumbs {
  display: flex; align-items: center; gap: 6px; min-inline-size: 0; flex: 1 1 0;
  color: var(--dsw-alias-label-secondary); font-size: 12px; white-space: nowrap; overflow: hidden;
}
.tc-courseCrumbs b { color: var(--dsw-alias-label-primary); font-weight: 600; overflow: hidden; text-overflow: ellipsis; }
.tc-crumbSep { color: var(--dsw-alias-label-secondary); opacity: .55; font-size: 11px; flex: none; }
.tc-crumbLink {
  min-inline-size: 0; padding: 2px 4px; border: 0; border-radius: 4px; background: transparent;
  color: var(--dsw-alias-label-secondary); font: inherit; font-size: inherit; cursor: pointer;
  overflow: hidden; text-overflow: ellipsis;
}
.tc-crumbLink:hover { color: var(--dsw-alias-label-primary); text-decoration: underline; text-underline-offset: 3px; }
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
.tc-chipAsk {
  font: inherit; font-size: 11px; font-weight: 600; padding: 3px 9px; cursor: pointer;
  color: var(--dsw-alias-brand-primary); background: var(--p-pri-soft);
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 40%, transparent);
}
.tc-chipDone { color: var(--dsw-alias-state-success-primary); background: var(--p-acc-soft); border-color: transparent; }
.tc-chipAsk:hover { border-color: var(--dsw-alias-brand-primary); }
.tc-chatToggle { flex: none; }
.tc-chatToggleOn {
  color: var(--dsw-alias-brand-primary);
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 35%, transparent);
  background: var(--p-pri-soft);
}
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
.tc-courseBoot { flex: 1; min-block-size: 0; display: flex; flex-direction: column; }
.tc-courseBoot > .tc-center { flex: 1; }
/* —— 课程页主体：功能菜单栏 / 课程目录侧栏 / 阅读区（或课程列表）/ 伴学对话栏；列宽由 gridTemplateFor 内联给出 —— */
.tc-courseBody { position: relative; flex: 1; min-block-size: 0; overflow: hidden; display: grid; }
.tc-menuRail {
  min-block-size: 0; display: flex; flex-direction: column; align-items: center; gap: 6px;
  padding: 12px 0 10px;
  background: var(--dsw-specific-sidebar-fill, var(--dsw-alias-bg-layer-1));
  border-inline-end: 1px solid var(--dsw-alias-border-l1);
}
.tc-menuBrand {
  display: grid; place-items: center; inline-size: 34px; block-size: 34px; margin-block-end: 8px;
  padding: 0; border: 0; border-radius: 10px; background: transparent; cursor: pointer;
}
.tc-menuBrand:hover { background: var(--dsw-alias-bg-layer-2); }
.tc-menuItem {
  display: flex; flex-direction: column; align-items: center; gap: 3px; inline-size: 54px; padding: 8px 0 7px;
  border: 0; border-radius: 10px; background: transparent; color: var(--dsw-alias-label-secondary);
  font: inherit; font-size: 10.5px; font-weight: 500; line-height: 1; cursor: pointer;
}
.tc-menuItem svg { flex: none; }
.tc-menuItem:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.tc-menuItemOn { background: var(--p-pri-soft); color: var(--dsw-alias-brand-primary); font-weight: 600; }
/* —— 我的课程（登录后的落地页）：封面卡片网格 + 课程名搜索 —— */
.tc-courseList { min-block-size: 0; overflow-y: auto; overflow-x: hidden; padding: 26px 28px 56px; }
.tc-courseList::-webkit-scrollbar { inline-size: 8px; }
.tc-courseList::-webkit-scrollbar-thumb { background: var(--dsw-alias-border-l2); border-radius: 999px; }
.tc-courseCards { inline-size: 100%; max-inline-size: 1200px; margin: 0 auto; }
.tc-coursesHead h1 { margin: 0 0 4px; font-size: 22px; line-height: 1.3; letter-spacing: -.3px; }
.tc-coursesSub { margin: 0 0 16px; font-size: 12.5px; color: var(--dsw-alias-label-tertiary); }
.tc-courseSearch {
  display: flex; align-items: center; gap: 9px; inline-size: min(360px, 100%); block-size: 36px; margin: 0 0 20px; padding: 0 12px;
  border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--tc-radius); background: var(--dsw-alias-bg-layer-1);
}
.tc-courseSearch:focus-within { border-color: var(--dsw-alias-brand-primary); }
.tc-courseSearch svg { flex: none; color: var(--dsw-alias-label-tertiary); }
.tc-courseSearch input { flex: 1; min-inline-size: 0; border: 0; background: none; outline: none; color: var(--dsw-alias-label-primary); font: inherit; font-size: 13.5px; }
.tc-courseSearch input::placeholder { color: var(--dsw-alias-label-tertiary); }
.tc-courseSearch input::-webkit-search-cancel-button { -webkit-appearance: none; }
.tc-coursesGrid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 18px; }
.tc-courseCard {
  display: flex; flex-direction: column; overflow: hidden; padding: 0; text-align: start;
  border: 1px solid var(--dsw-alias-border-l1); border-radius: 16px; background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary); font: inherit; cursor: pointer; box-shadow: var(--p-sh-sm);
  transition: border-color .15s, transform .15s, box-shadow .15s;
}
.tc-courseCard:hover {
  border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 50%, var(--dsw-alias-border-l1));
  transform: translateY(-2px);
  box-shadow: 0 10px 28px rgba(0, 0, 0, .26);
}
.tc-root[data-wb-theme="light"] .tc-courseCard:hover { box-shadow: 0 10px 28px rgba(16, 24, 40, .10); }
.tc-courseCardCover { position: relative; display: block; aspect-ratio: 16 / 9; overflow: hidden; background: var(--dsw-alias-bg-layer-2); }
.tc-courseCardCover img { position: absolute; inset: 0; display: block; inline-size: 100%; block-size: 100%; object-fit: cover; }
.tc-courseCardMono {
  position: absolute; inset: 0; display: grid; place-items: center;
  background: var(--p-pri-soft); color: var(--dsw-alias-brand-primary);
  font-size: 56px; font-weight: 800; letter-spacing: 2px;
}
.tc-courseCardBody { display: flex; flex-direction: column; gap: 8px; padding: 14px 16px 12px; flex: 1; }
.tc-courseCardTitle { display: flex; align-items: flex-start; gap: 8px; min-block-size: 42px; }
.tc-courseCardName {
  flex: 1; min-inline-size: 0; font-size: 15px; line-height: 1.4; font-weight: 650; letter-spacing: -.1px;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
}
.tc-courseStatus {
  flex: none; display: inline-flex; align-items: center; block-size: 20px; padding: 0 7px; margin-block-start: 1px;
  border-radius: 999px; font-size: 10.5px; font-weight: 600; white-space: nowrap;
  border: 1px solid var(--dsw-alias-border-l1); color: var(--dsw-alias-label-secondary);
}
.tc-courseStatusDoing { color: var(--dsw-alias-brand-primary); background: var(--p-pri-soft); border-color: color-mix(in srgb, var(--dsw-alias-brand-primary) 30%, transparent); }
.tc-courseStatusDone { color: var(--dsw-alias-state-success-primary); background: var(--p-acc-soft); border-color: transparent; }
.tc-courseCardMeta { font-size: 12px; color: var(--dsw-alias-label-tertiary); }
.tc-courseCardProg { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin-block-start: auto; font-size: 11.5px; color: var(--dsw-alias-label-secondary); }
.tc-courseCardProg b { font: 600 12px var(--p-font-mono); color: var(--dsw-alias-label-secondary); }
.tc-courseCardBar { display: block; block-size: 4px; border-radius: 2px; overflow: hidden; background: var(--dsw-alias-bg-layer-2); }
.tc-courseCardBarFill { display: block; block-size: 100%; border-radius: 2px; background: var(--dsw-alias-brand-primary); }
.tc-courseCardDone .tc-courseCardBarFill { background: var(--dsw-alias-state-success-primary); }
.tc-courseCardCta {
  display: flex; align-items: center; gap: 6px; padding: 10px 16px;
  border-block-start: 1px solid var(--dsw-alias-border-l1);
  font-size: 12.5px; font-weight: 600; color: var(--dsw-alias-brand-primary);
}
.tc-courseCardCta svg { margin-inline-start: auto; opacity: .7; transition: transform .15s; }
.tc-courseCard:hover .tc-courseCardCta svg { transform: translateX(2px); }
.tc-coursesEmpty { padding: 48px 0 24px; text-align: center; color: var(--dsw-alias-label-tertiary); font-size: 13px; line-height: 1.8; }
.tc-coursesEmpty b { display: block; color: var(--dsw-alias-label-secondary); font-size: 14px; margin-block-end: 4px; }
`
