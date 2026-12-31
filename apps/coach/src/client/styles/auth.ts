/** 孤岛页外壳、外观菜单、启动页、登录注册与未开通提示。 */
export const AUTH_CSS = `/* —— 孤岛页外壳（启动页 / 登录注册 / 未开通提示）：右上角只有外观钮 —— */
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
`
