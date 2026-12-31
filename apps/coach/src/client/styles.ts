import { WIDGET_CSS } from '@trend-suite/widgets/css'

/** 插件自有样式：只用 DSH 的 `--dsw-alias-*` 主题 token；所有类名以 tc- 开头。 */
export const COACH_OWN_CSS = `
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
.tc-root :where(button, input, textarea, a, summary, [tabindex]):focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 2px;
}
/* —— 通用件：图标钮 / 按钮 / 加载 / 错误面板 / 表单 —— */
.tc-iconBtn {
  display: inline-grid; place-items: center;
  inline-size: 28px; block-size: 28px;
  border: 0; border-radius: var(--tc-radius-sm);
  color: var(--dsw-alias-label-secondary); background: transparent;
  cursor: pointer; flex: none;
}
.tc-iconBtn:hover { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-layer-2); }
.tc-iconBtn[disabled] { opacity: .45; cursor: default; }
.tc-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--tc-radius-sm);
  background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary);
  padding: 6px 11px; font: inherit; font-size: 12px; font-weight: 550; cursor: pointer;
  text-decoration: none; min-block-size: 30px;
}
.tc-btn:hover { border-color: var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-2); }
.tc-btn[disabled] { opacity: .55; cursor: default; }
.tc-btnQuiet { border-color: transparent; background: transparent; color: var(--dsw-alias-label-secondary); padding-inline: 7px; }
.tc-btnQuiet:hover { background: var(--dsw-alias-bg-layer-2); border-color: transparent; color: var(--dsw-alias-label-primary); }
.tc-btnSmall { min-block-size: 26px; padding: 3px 8px; font-size: 11.5px; }
.tc-btnGhost {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px; flex: none;
  block-size: 38px; padding-inline: 16px;
  border: 1px solid var(--dsw-alias-border-l1); border-radius: 9px;
  background: transparent; color: var(--dsw-alias-label-secondary);
  font: inherit; font-size: 13px; font-weight: 500; cursor: pointer;
}
.tc-btnGhost:hover { background: var(--dsw-alias-bg-layer-2); }
.tc-btnGhost[disabled] { opacity: .55; cursor: default; }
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
.tc-settings { margin-block-start: 16px; border-block-start: 1px solid var(--dsw-alias-border-l1); padding-block-start: 12px; }
.tc-settingsBody { padding-block-start: 10px; display: flex; flex-direction: column; gap: 6px; }
.tc-fieldLabel { font-size: 11.5px; color: var(--dsw-alias-label-secondary); }
.tc-input {
  inline-size: 100%; border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--tc-radius-sm);
  background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary);
  font: inherit; font-size: 12px; padding: 7px 9px;
}
.tc-input:focus { outline: none; border-color: var(--dsw-alias-brand-primary); }
.tc-hint { color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 1.6; margin: 0; }
.tc-foot {
  padding: 8px 16px 10px; border-block-start: 1px solid var(--dsw-alias-border-l1);
  color: var(--dsw-alias-label-secondary); font-size: 10.5px; line-height: 1.5; flex: none;
  display: flex; gap: 6px; align-items: flex-start;
}
.tc-foot svg { flex: none; margin-block-start: 1px; opacity: .7; }
/* —— 孤岛页外壳（启动页 / 登录注册 / 未开通提示）：右上角只有外观钮 —— */
.tc-viewShell { flex: 1; min-block-size: 0; display: flex; flex-direction: column; }
.tc-viewBar { display: flex; align-items: center; justify-content: flex-end; flex: none; padding: 10px 16px; }
html[data-platform='darwin'] .tc-viewBar,
html[data-windows-titlebar] .tc-viewBar {
  padding-block-start: calc(10px + var(--dsh-frame-top-clearance, 0px));
}
.tc-viewCorner { display: flex; align-items: center; gap: 6px; }
.tc-viewMain { flex: 1; min-block-size: 0; overflow-y: auto; overflow-x: hidden; display: flex; flex-direction: column; }
/* 外观三态：图标即当前模式，点开三选一菜单（当前项打勾）；原型 .appear 同源。 */
.tc-appearanceWrap { position: relative; display: inline-flex; flex: none; }
.tc-appearance {
  display: inline-grid; place-items: center; inline-size: 28px; block-size: 28px; padding: 0;
  border: 0; border-radius: var(--tc-radius-sm); background: transparent; color: var(--dsw-alias-label-tertiary);
  cursor: pointer; flex: none;
}
.tc-appearance:hover, .tc-appearance[aria-expanded="true"] { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.tc-appearanceMenu {
  position: absolute; inset-block-start: calc(100% + 6px); inset-inline-end: 0; z-index: 30;
  display: flex; flex-direction: column; gap: 1px; min-inline-size: 148px; padding: 5px;
  border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--tc-radius);
  background: var(--dsw-alias-bg-overlay); color: var(--dsw-alias-label-primary);
  box-shadow: 0 12px 32px rgba(0, 0, 0, .28);
}
.tc-root[data-wb-theme="light"] .tc-appearanceMenu { box-shadow: 0 12px 32px rgba(16, 24, 40, .12); }
.tc-appearanceOption {
  display: flex; align-items: center; gap: 8px; inline-size: 100%; block-size: 32px; padding: 0 8px;
  border: 0; border-radius: var(--tc-radius-sm); background: transparent; color: var(--dsw-alias-label-secondary);
  font: inherit; font-size: 12.5px; text-align: start; white-space: nowrap; cursor: pointer;
}
.tc-appearanceOption:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.tc-appearanceOption > svg:first-child { flex: none; opacity: .7; }
.tc-appearanceCheck { margin-inline-start: auto; flex: none; color: var(--dsw-alias-brand-primary); opacity: 0; }
.tc-appearanceOption[aria-checked="true"] { color: var(--dsw-alias-label-primary); font-weight: 600; }
.tc-appearanceOption[aria-checked="true"] .tc-appearanceCheck { opacity: 1; }
/* —— 启动页：趋势交易理论导览 —— */
.tc-welcome { flex: 1; min-block-size: 0; display: flex; flex-direction: column; align-items: center; padding: 24px 24px 32px; }
.tc-welcomeInner { inline-size: min(980px, 100%); margin-block: auto; display: flex; flex-direction: column; gap: 30px; }
.tc-welcomeHero { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 420px); gap: 48px; align-items: center; }
.tc-welcomeCopy { min-inline-size: 0; }
.tc-welcomeEyebrow { margin: 18px 0 0; font-size: 11.5px; font-weight: 600; letter-spacing: 1.6px; color: var(--dsw-alias-brand-primary); }
.tc-welcomeTitle { margin: 8px 0 0; font-size: 38px; line-height: 1.15; letter-spacing: -.6px; font-weight: 700; text-wrap: balance; }
.tc-welcomeLead { margin: 16px 0 0; max-inline-size: 460px; font-size: 13.5px; line-height: 1.9; color: var(--dsw-alias-label-secondary); text-wrap: pretty; }
.tc-welcomeCta { display: flex; align-items: center; gap: 16px; margin-block-start: 26px; flex-wrap: wrap; }
.tc-welcomeGo {
  display: inline-flex; align-items: center; gap: 8px; block-size: 40px; padding-inline: 20px;
  border: 0; border-radius: 10px; background: var(--dsw-alias-brand-primary); color: var(--dsw-alias-brand-primary-invert);
  font: inherit; font-size: 13.5px; font-weight: 600; cursor: pointer;
}
.tc-welcomeGo:hover { background: var(--dsw-alias-button-primary-hover); }
.tc-welcomeHint { font-size: 12px; color: var(--dsw-alias-label-tertiary); }
.tc-welcomeFigure {
  margin: 0; min-inline-size: 0; padding: 18px 18px 14px;
  background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l1); border-radius: 16px;
}
.tc-welcomeFigure svg { display: block; inline-size: 100%; block-size: auto; }
.tc-welcomeFigure figcaption { margin-block-start: 10px; font-size: 11.5px; line-height: 1.65; color: var(--dsw-alias-label-tertiary); }
.tc-wfGrid { stroke: var(--dsw-alias-border-l2); }
.tc-wfArea { fill: color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, transparent); }
.tc-wfTrend { stroke: var(--dsw-alias-label-tertiary); }
.tc-wfPrice { fill: none; stroke: var(--dsw-alias-brand-primary); stroke-width: 2.4; stroke-linejoin: round; stroke-linecap: round; }
.tc-wfPullback { fill: var(--dsw-alias-bg-layer-1); stroke: var(--dsw-alias-brand-primary); }
.tc-wfImpulse { fill: var(--dsw-alias-brand-primary); }
.tc-wfLabel { fill: var(--dsw-alias-label-tertiary); font-size: 10.5px; }
.tc-welcomePoints { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.tc-wpoint { min-inline-size: 0; padding: 15px 16px 14px; background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l1); border-radius: var(--tc-radius); }
.tc-wpointNo { font: 600 10.5px var(--p-font-mono); letter-spacing: 1px; color: var(--dsw-alias-brand-primary); }
.tc-wpoint h3 { margin: 7px 0 0; font-size: 14px; letter-spacing: -.1px; }
.tc-wpoint p { margin: 6px 0 0; font-size: 12px; line-height: 1.75; color: var(--dsw-alias-label-secondary); }
.tc-welcomeNote { margin: 0; font-size: 11px; line-height: 1.7; color: var(--dsw-alias-label-tertiary); text-align: center; white-space: pre-line; }
/* —— 登录 / 注册 / 未开通提示：居中卡片，不用二维码 / 设备码 —— */
.tc-login {
  flex: 1; min-block-size: 0; display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 16px; padding: 32px 20px;
}
.tc-loginCard {
  inline-size: min(360px, 100%); padding: 36px 32px 26px;
  display: flex; flex-direction: column; align-items: center; text-align: center;
  background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 16px; box-shadow: var(--p-sh-sm);
}
.tc-loginTitle { margin: 14px 0 0; font-size: 18px; line-height: 1.35; font-weight: 650; letter-spacing: -.2px; }
.tc-loginSub { margin: 4px 0 0; font-size: 12px; color: var(--dsw-alias-label-tertiary); }
.tc-loginCard .tc-errorPanel { inline-size: 100%; text-align: start; }
.tc-authTabs { display: flex; inline-size: 100%; margin: 22px 0 18px; padding: 3px; gap: 2px; border-radius: 10px; background: var(--dsw-alias-bg-layer-2); }
.tc-authTab {
  flex: 1; block-size: 32px; border: 0; border-radius: 8px; background: transparent;
  color: var(--dsw-alias-label-secondary); font: inherit; font-size: 13px; font-weight: 500; cursor: pointer;
}
.tc-authTabOn { background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font-weight: 600; box-shadow: var(--p-sh-sm); }
.tc-authForm { inline-size: 100%; display: flex; flex-direction: column; gap: 12px; text-align: start; }
.tc-field { display: flex; flex-direction: column; gap: 6px; }
.tc-field .tc-input { block-size: 38px; padding: 0 11px; border-radius: 9px; font-size: 13px; }
.tc-field .tc-input:focus { border-color: var(--dsw-alias-brand-primary); box-shadow: 0 0 0 3px var(--p-pri-soft); }
.tc-fieldHint { font-size: 11px; line-height: 1.5; color: var(--dsw-alias-label-tertiary); }
.tc-fieldError { margin: 0; font-size: 12px; color: var(--dsw-alias-state-error-primary); }
.tc-authSubmit {
  display: inline-flex; align-items: center; justify-content: center; gap: 8px;
  block-size: 38px; margin-block-start: 4px; border: 0; border-radius: 9px;
  background: var(--dsw-alias-brand-primary); color: var(--dsw-alias-brand-primary-invert);
  font: inherit; font-size: 13px; font-weight: 600; cursor: pointer;
}
.tc-authSubmit:hover { background: var(--dsw-alias-button-primary-hover); }
.tc-authSubmit[disabled] { opacity: .6; cursor: default; }
.tc-authSwitch { margin: 16px 0 0; font-size: 12px; color: var(--dsw-alias-label-tertiary); text-align: center; }
.tc-llink {
  padding: 0; border: 0; background: none; color: var(--dsw-alias-brand-primary);
  font: inherit; font-size: 12px; cursor: pointer;
}
.tc-llink:hover { text-decoration: underline; }
.tc-loginFoot { inline-size: min(360px, 100%); margin: 0; font-size: 11px; line-height: 1.8; color: var(--dsw-alias-label-tertiary); text-align: center; white-space: pre-line; }
.tc-login .tc-settings { inline-size: min(360px, 100%); }
.tc-lockedIcon {
  inline-size: 44px; block-size: 44px; border-radius: 12px; display: grid; place-items: center;
  background: var(--p-pri-soft); color: var(--dsw-alias-brand-primary);
}
.tc-lockedText { margin: 14px 0 0; font-size: 12.5px; line-height: 1.8; color: var(--dsw-alias-label-secondary); white-space: pre-line; }
.tc-lockedPill {
  display: inline-flex; align-items: center; gap: 6px; max-inline-size: 100%; margin-block-start: 14px; padding: 4px 12px;
  border-radius: 999px; background: var(--dsw-alias-bg-layer-2); font-size: 11.5px; color: var(--dsw-alias-label-tertiary);
}
.tc-lockedPill b { color: var(--dsw-alias-label-primary); font-weight: 600; overflow-wrap: anywhere; }
.tc-lockedActions { inline-size: 100%; display: flex; gap: 8px; margin-block-start: 22px; }
.tc-lockedActions .tc-authSubmit { flex: 1; margin-block-start: 0; }
/* —— 课程头部：面包屑（可点）/ 进度 chip / 外观 · 伴学开合 · 账号 —— */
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
/* —— 阅读区：节头 + 课件正文；课程目录是阅读区左侧的独立栏 —— */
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
/* —— 右列伴学对话面板（.tc-courseChat）：消息流 + 输入框；桌面折叠时整列隐藏 —— */
.tc-courseChat {
  /* position 给会话列表弹层当定位锚；--tc-chat-head-h 同时约束头部高度与弹层起点（同一真相）。 */
  --tc-chat-head-h: 48px;
  position: relative;
  min-block-size: 0; min-inline-size: 0; display: flex; flex-direction: column;
  border-inline-start: 1px solid var(--dsw-alias-border-l1);
  background: var(--dsw-alias-bg-base);
}
.tc-chatHead {
  display: flex; align-items: center; gap: 6px; block-size: var(--tc-chat-head-h); flex: none;
  padding: 0 10px 0 14px; border-block-end: 1px solid var(--dsw-alias-border-l1);
}
.tc-chatAva {
  inline-size: 26px; block-size: 26px; flex: none; display: grid; place-items: center;
  border-radius: 8px; background: var(--dsw-alias-brand-primary);
  color: var(--dsw-alias-brand-primary-invert); font-size: 12px; font-weight: 800;
}
/* 会话切换器（原型 .sess-cur / .sess-pop 同源）：当前会话标题即触发器，「新对话」在旁；
   弹层按今天 / 昨天 / 更早分组，当前会话高亮；行 hover 出重命名 / 删除，删除两步行内确认 */
.tc-chatSessionWrap { flex: 1; min-inline-size: 0; display: flex; }
.tc-chatSessionCur {
  display: inline-flex; align-items: center; gap: 4px; flex: 1; min-inline-size: 0;
  block-size: 30px; padding: 0 6px 0 4px; border: 0; border-radius: var(--tc-radius-sm);
  background: transparent; color: var(--dsw-alias-label-primary);
  font: inherit; font-size: 13px; font-weight: 600; text-align: start; cursor: pointer;
}
.tc-chatSessionCur:hover, .tc-chatSessionCur[aria-expanded="true"] { background: var(--dsw-alias-bg-layer-2); }
.tc-chatSessionCurText { min-inline-size: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tc-chatSessionChev { flex: none; opacity: .55; transition: transform .12s; }
.tc-chatSessionCur[aria-expanded="true"] .tc-chatSessionChev { transform: rotate(180deg); }
.tc-iconBtn.tc-chatNewIcon { color: var(--dsw-alias-label-tertiary); }
.tc-iconBtn.tc-chatNewIcon:hover { color: var(--dsw-alias-brand-primary); }
.tc-chatHistoryPop {
  position: absolute; inset-block-start: var(--tc-chat-head-h); inset-inline: 6px; z-index: 35;
  display: flex; flex-direction: column; min-block-size: 0;
  max-block-size: calc(100% - var(--tc-chat-head-h) - 12px);
  padding: 0 0 6px; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--tc-radius);
  background: var(--dsw-alias-bg-overlay); color: var(--dsw-alias-label-primary);
  box-shadow: 0 12px 32px rgba(0, 0, 0, .28); overflow: hidden;
}
.tc-root[data-wb-theme="light"] .tc-chatHistoryPop { box-shadow: 0 12px 32px rgba(16, 24, 40, .12); }
.tc-chatNew {
  display: flex; align-items: center; gap: 8px; margin: 6px 6px 2px; padding: 7px 10px;
  border-radius: var(--tc-radius-sm); font: inherit; font-size: 12.5px; font-weight: 600; text-align: start;
  color: var(--dsw-alias-brand-primary); background: var(--p-pri-soft);
  border: 1px solid color-mix(in srgb, var(--dsw-alias-brand-primary) 35%, transparent); cursor: pointer;
}
.tc-chatNew:hover { border-color: var(--dsw-alias-brand-primary); }
.tc-chatHistoryList { flex: 1; min-block-size: 0; overflow-y: auto; padding: 0 6px; }
.tc-chatHistoryList::-webkit-scrollbar { inline-size: 6px; }
.tc-chatHistoryList::-webkit-scrollbar-thumb { background: var(--dsw-alias-border-l2); border-radius: 999px; }
.tc-chatGrp {
  padding: 10px 8px 5px; font-size: 10.5px; font-weight: 600; letter-spacing: .8px; line-height: 1;
  color: var(--dsw-alias-label-caption);
}
.tc-chatHistoryEmpty { padding: 12px 8px 10px; font-size: 12px; line-height: 1.7; color: var(--dsw-alias-label-caption); }
.tc-chatSessionRow {
  display: flex; align-items: center; gap: 4px; padding: 3px 4px 3px 8px; border-radius: var(--tc-radius-sm);
  color: var(--dsw-alias-label-secondary); font-size: 12.5px; line-height: 1.45;
}
.tc-chatSessionRow:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.tc-chatSessionRow.tc-on { background: var(--p-pri-soft); color: var(--dsw-alias-label-primary); box-shadow: inset 2px 0 0 var(--dsw-alias-brand-primary); }
.tc-chatSessionPick {
  display: flex; align-items: center; gap: 8px; flex: 1; min-inline-size: 0; block-size: 26px;
  padding: 0; border: 0; background: transparent; color: inherit;
  font: inherit; font-size: inherit; text-align: start; cursor: pointer;
}
.tc-chatSessionTitle { flex: 1; min-inline-size: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tc-chatSessionTime { flex: none; font: 500 10.5px var(--p-font-mono); color: var(--dsw-alias-label-caption); }
.tc-chatSessionActs { display: none; flex: none; gap: 2px; }
.tc-chatSessionRow:hover .tc-chatSessionActs, .tc-chatSessionRow:focus-within .tc-chatSessionActs { display: inline-flex; }
.tc-chatSessionRow:hover .tc-chatSessionTime, .tc-chatSessionRow:focus-within .tc-chatSessionTime { display: none; }
.tc-chatSessionActs button {
  display: grid; place-items: center; inline-size: 22px; block-size: 22px; padding: 0;
  border: 0; border-radius: 6px; background: transparent; color: var(--dsw-alias-label-tertiary); cursor: pointer;
}
.tc-chatSessionActs button:hover { background: var(--dsw-alias-bg-layer-3); color: var(--dsw-alias-label-primary); }
.tc-chatSessionActs .tc-chatSessionDel:hover { background: var(--p-err-soft); color: var(--p-err); }
.tc-chatRename {
  flex: 1; min-inline-size: 0; block-size: 26px; padding: 0 8px; border-radius: 6px;
  border: 1px solid var(--dsw-alias-brand-primary); background: var(--dsw-specific-input-major);
  color: var(--dsw-alias-label-primary); font: inherit; font-size: 12.5px; outline: none;
}
.tc-chatSessionRow.tc-confirm { background: var(--p-err-soft); box-shadow: inset 2px 0 0 var(--p-err); }
.tc-chatConfirmText { flex: 1; min-inline-size: 0; font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tc-chatConfirmText b { color: var(--p-err); }
.tc-chatSessionRow.tc-confirm button {
  flex: none; block-size: 24px; padding: 0 9px; border-radius: 6px; font: inherit; font-size: 11.5px; cursor: pointer;
  border: 1px solid var(--dsw-alias-border-l2); background: transparent; color: var(--dsw-alias-label-secondary);
}
.tc-chatSessionRow.tc-confirm .tc-chatConfirmYes {
  background: var(--p-err); border-color: transparent; color: var(--dsw-alias-label-on-color); font-weight: 600;
}
.tc-chatSessionRow.tc-confirm .tc-chatConfirmNo:hover { border-color: var(--dsw-alias-label-caption); color: var(--dsw-alias-label-primary); }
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
/* 回答里的引用芯片 / 相邻知识点 / 额度说明 */
.tc-fenceCitations { display: flex; flex-wrap: wrap; gap: 6px; margin: 8px 0 0; }
.tc-fenceChip {
  display: inline-flex; align-items: center; gap: 5px; max-inline-size: 100%;
  border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-secondary); border-radius: 999px; padding: 3px 9px;
  font: inherit; font-size: 11px; cursor: pointer; text-align: start;
}
.tc-fenceChip:hover { color: var(--dsw-alias-label-primary); border-color: var(--dsw-alias-brand-primary); }
.tc-fenceChip b { color: var(--dsw-alias-brand-primary); font-weight: 700; flex: none; }
.tc-fenceChip span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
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
/* —— 对话栏列缝：拖边调宽（6px 热区，不占 grid 列）/ 折叠后的缘边重开钮 —— */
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

/** 插件自有样式 + 共享课件渲染包（@trend-suite/widgets）的样式。 */
export const COACH_CSS = `${COACH_OWN_CSS}${WIDGET_CSS}
`
