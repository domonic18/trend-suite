/** 基础 token、图标钮、按钮、加载、错误面板与表单。 */
export const BASE_CSS = `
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
`
