/**
 * 交互课件样式文本（单一真相）：云端工作台与管理台经根布局注入、学员端插件
 * 追加进 .tc-root 的样式表——组件与样式同包，宿主只负责注入与 token 映射。
 * 样式全部走 --p-* / --c-* 语义 token（宿主定义），不在包内 import CSS。
 */
export const WIDGET_CSS = `
/* ---------------- 交互课件（迭代 7，arch/06 §7–§13） ---------------- */

.widget-list {
  padding: 16px 26px 26px;
  border-top: 1px solid var(--p-line);
  background: var(--c-bg-soft, #fbfcfe);
}

.widget-list-title {
  display: block;
  font-size: 12.5px;
  color: var(--p-mut);
  margin-bottom: 10px;
}

.widget-box {
  border: 1px solid var(--p-line);
  border-radius: 12px;
  background: var(--c-bg, #fff);
  padding: 12px 14px 14px;
  margin-bottom: 14px;
}

.widget-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-bottom: 9px;
  margin-bottom: 10px;
  border-bottom: 1px dashed var(--p-line);
}

.widget-head b {
  font-size: 13px;
  color: var(--p-ink);
}

/* 练习题页签的题号方 chip + 题型图标（quizNo 变体）：题型一眼可辨 */
.widget-qno {
  flex: none;
  display: inline-grid;
  place-items: center;
  min-width: 20px;
  height: 20px;
  padding: 0 5px;
  border-radius: 6px;
  background: var(--p-pri-soft);
  color: var(--p-pri-deep);
  font: 650 11px var(--p-font-mono);
}

.widget-qicon {
  flex: none;
  color: var(--p-pri);
}

.widget-head .grow {
  flex: 1;
}

.widget-assertions {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.widget-card {
  font-size: 12.5px;
  color: var(--c-ink, #2b3550);
  line-height: 1.7;
}

/* 互动实验沙箱帧（arch/06 §11.1）：零信任 iframe，高度由桥上报、限幅 180~1280 */
.artifact-host {
  margin: 0 -2px;
}

.artifact-frame {
  display: block;
  width: 100%;
  border: 0;
  border-radius: var(--r-ctrl);
  background: var(--c-bg, #fff);
  transition: height 0.18s ease;
}

.artifact-placeholder {
  border-radius: var(--r-ctrl);
  background: var(--c-bg-soft, #fbfcfe);
}

.artifact-blocked {
  padding: 12px;
  border: 1px dashed var(--p-line);
  border-radius: var(--r-ctrl);
  color: var(--p-mut);
  font-size: 12.5px;
}

/* 页版课件帧（arch/06 §14）：整页在零信任 iframe 里，高度由 deck:resize 桥上报 */
.deck-host {
  width: 100%;
}

.deck-frame {
  display: block;
  width: 100%;
  border: 0;
  background: transparent;
  transition: height 0.18s ease;
}

/* 富内容块正文内联位（:::lab，arch/06 §2.5）：标题栏 + 沙箱体，随正文排版不再是节尾小卡 */
.widget-lab {
  margin: 20px 0;
  border: 1px solid var(--p-line);
  border-radius: 14px;
  background: var(--c-bg, #fff);
  overflow: hidden;
}

.widget-lab-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 14px;
  border-bottom: 1px solid var(--p-line);
  background: var(--c-bg-soft, #fbfcfe);
  font-size: 12.5px;
  font-weight: 650;
  color: var(--c-ink, #2b3550);
}

.widget-lab-head .grow {
  flex: 1;
}

.widget-lab-body {
  padding: 10px 12px 12px;
}

.widget-q {
  margin: 0 0 10px;
  color: var(--p-ink);
  font-size: 13px;
}

.widget-options {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.widget-options.column {
  flex-direction: column;
  align-items: stretch;
}

.widget-option {
  border: 1px solid var(--p-line);
  background: var(--c-bg, #fff);
  border-radius: var(--r-ctrl);
  padding: 7px 12px;
  font: inherit;
  color: var(--p-ink);
  cursor: pointer;
  text-align: left;
}

.widget-option:hover {
  border-color: var(--c-line-acc, #9db8f0);
  background: var(--p-pri-soft);
}

.widget-option.on {
  border-color: var(--p-pri);
  background: var(--p-pri-soft);
  color: var(--p-pri-deep);
}

.widget-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
  gap: 10px;
}

.widget-tile {
  border: 1px solid var(--p-line);
  border-radius: var(--r-ctrl);
  background: var(--c-bg, #fff);
  padding: 8px;
  font: inherit;
  color: var(--p-mut);
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 6px;
  align-items: stretch;
}

.widget-tile span {
  font-size: 12px;
  text-align: center;
}

.widget-tile:hover,
.widget-tile.on {
  border-color: var(--p-pri);
  background: var(--p-pri-soft);
  color: var(--p-pri-deep);
}

.widget-feedback {
  margin-top: 10px;
  padding: 7px 11px;
  border-radius: 8px;
  font-size: 12.5px;
  background: var(--p-soft);
  color: var(--p-mut);
}

.widget-feedback.ok {
  background: var(--p-acc-soft);
  color: #0b7d5f;
}

.widget-feedback.bad {
  background: var(--p-err-soft);
  color: #b0392f;
}

/* 选择题 / 识图题的逐项解释：每个选项一块既有 feedback 样式，列表本身去项目符号。 */
.widget-explains {
  list-style: none;
  margin: 8px 0 0;
  padding: 0;
  display: grid;
  gap: 6px;
}

.widget-explains .widget-feedback {
  margin-top: 0;
  min-width: 0;
  overflow-wrap: anywhere;
}

.widget-progress {
  font-size: 12px;
  color: var(--p-mut);
  margin-bottom: 8px;
}

.widget-checklist {
  list-style: none;
  margin: 0;
  padding: 0;
}

.widget-checklist li {
  padding: 5px 0;
  border-bottom: 1px dashed var(--p-line);
}

.widget-checklist label {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
}

.widget-checklist em {
  font-style: normal;
  font-size: 11px;
  color: var(--p-faint);
  border: 1px solid var(--p-line);
  border-radius: 20px;
  padding: 0 7px;
}

.widget-calc-inputs {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 10px;
  margin-bottom: 10px;
}

.widget-calc-inputs label {
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 11px;
  color: var(--p-mut);
}

.widget-calc-inputs input {
  width: 120px;
  border: 1px solid var(--p-line);
  border-radius: 8px;
  padding: 5px 8px;
  font: inherit;
}

.widget-calc-result {
  font-size: 12.5px;
  color: var(--p-mut);
}

.widget-calc-result b {
  color: var(--p-ink);
}

.widget-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}

/* 手机档宽表横滚（断点与 lib/breakpoints.ts PHONE_QUERY 互指） */
@media (max-width: 767.98px) {
  .widget-table {
    display: block;
    overflow-x: auto;
  }
}

.widget-table th,
.widget-table td {
  text-align: left;
  padding: 5px 8px;
  border-bottom: 1px solid var(--p-line);
}

.widget-table th {
  color: var(--p-mut);
  font-weight: 500;
}

.widget-table .ok {
  color: #0b7d5f;
}

.widget-table .bad {
  color: #b0392f;
}

.widget-flashcard {
  border: 1px solid var(--p-line);
  border-radius: var(--r-ctrl);
  padding: 9px 12px;
  margin-bottom: 8px;
  background: var(--c-bg-soft, #fbfcfe);
}

.widget-flashcard b {
  display: block;
  color: var(--p-ink);
}

.widget-flashcard span {
  color: var(--p-mut);
  font-size: 12px;
}

.widget-panel {
  border: 1px solid var(--p-line);
  border-radius: var(--r-ctrl);
  padding: 10px 12px;
  margin-bottom: 10px;
}

.widget-panel.empty {
  color: var(--p-faint);
  text-align: center;
  padding: 20px 12px;
}

.widget-prompt {
  margin: 0 0 8px;
  color: var(--p-ink);
  font-size: 12.5px;
}

.widget-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 10px;
}

.widget-notes {
  margin: 8px 0 0;
  padding-left: 18px;
  color: var(--p-mut);
  font-size: 12px;
}

.widget-conclusion,
.widget-final {
  margin: 10px 0 0;
  padding: 8px 11px;
  background: var(--p-pri-soft);
  border-radius: 8px;
  color: var(--p-pri-deep);
  font-size: 12.5px;
}

.widget-question {
  margin: 10px 0 8px;
  color: var(--p-ink);
  font-size: 13px;
}

.widget-reveals {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.widget-reveal {
  border: 1px solid var(--p-line);
  border-radius: var(--r-ctrl);
  padding: 8px 11px;
  background: var(--c-bg-soft, #fbfcfe);
}

.widget-summary {
  margin-top: 10px;
  padding: 8px 11px;
  border-radius: 8px;
  background: var(--p-acc-soft);
  color: #0b7d5f;
  font-size: 12.5px;
}

.widget-summary .ok {
  color: #0b7d5f;
}

.widget-summary .bad {
  color: #b0392f;
}

.widget-annotation {
  border: 1px dashed var(--c-line-acc, #c7d7f5);
  border-radius: 8px;
  padding: 7px 10px;
  margin: 8px 0;
  background: var(--c-tint, #f8faff);
  font-size: 12px;
  color: var(--p-mut);
}

.widget-checks {
  display: flex;
  flex-direction: column;
  gap: 3px;
  margin: 8px 0 0;
  font-size: 12px;
}

.widget-checks .ok {
  color: #0b7d5f;
}

.widget-checks .bad {
  color: #b0392f;
}

.widget-juxtaposition {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.widget-juxtaposition-top {
  position: relative;
  overflow: hidden;
  border: 1px solid var(--p-line);
  border-radius: var(--r-ctrl);
  background: #fff;
}

.widget-juxtaposition-stage {
  position: relative; /* 滑块把手是本级的子节点：不锚到本级就会拉满整页 */
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0;
}

.widget-juxtaposition-handle {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 2px;
  background: var(--p-pri);
}

.widget-juxtaposition-labels {
  display: flex;
  justify-content: space-between;
  font-size: 12px;
  color: var(--p-mut);
}

.widget-captions {
  display: flex;
  gap: 12px;
  font-size: 12px;
  color: var(--p-mut);
}

.mini-chart {
  display: block;
  width: 100%;
}
/* ---------------- 共享包内置控件（取代管理台 shadcn Badge/Button/Alert / Tailwind utility） ---------------- */
.widget-unsupported {
  font-size: 12px;
  color: var(--p-mut);
}

.widget-actions .grow {
  flex: 1;
}

.widget-table .mono {
  font-family: var(--p-font-mono);
}

.w-tag {
  display: inline-flex;
  width: fit-content;
  flex: none;
  align-items: center;
  justify-content: center;
  gap: 4px;
  overflow: hidden;
  border: 1px solid transparent;
  border-radius: 999px;
  padding: 2px 9px;
  font-size: 11.5px;
  font-weight: 500;
  white-space: nowrap;
  background: var(--p-soft);
  color: var(--p-mut);
}

.w-tag.ready {
  background: var(--p-acc-soft);
  color: var(--p-acc);
}

.w-tag.draft {
  background: var(--p-warn-soft);
  color: var(--p-warn);
}

.w-tag.gray {
  background: var(--p-soft);
  color: var(--p-mut);
  border-color: var(--p-line);
}

.w-btn {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: 1px solid transparent;
  border-radius: var(--r-ctrl, 10px);
  padding: 6px 12px;
  font: inherit;
  font-size: 12.5px;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  outline: none;
  transition: all 0.15s ease;
  background: transparent;
  color: var(--p-pri);
}

.w-btn:hover {
  text-decoration: underline;
  text-underline-offset: 4px;
}

.w-btn-outline {
  border-color: var(--p-line);
  background: var(--p-bg);
  color: var(--p-ink);
}

.w-btn-outline:hover {
  border-color: var(--p-faint);
  text-decoration: none;
}

.w-btn:disabled {
  opacity: 0.55;
  pointer-events: none;
}

.w-alert {
  position: relative;
  display: grid;
  width: 100%;
  grid-template-columns: 0 1fr;
  align-items: start;
  row-gap: 2px;
  border: 1px solid var(--p-line);
  border-radius: calc(var(--r-ctrl, 10px) + 2px);
  padding: 12px 16px;
  margin-bottom: 14px;
  font-size: 14px;
  background: var(--p-bg);
  color: var(--p-err);
}

.w-alert-desc {
  grid-column-start: 2;
  display: grid;
  justify-items: start;
  gap: 4px;
  font-size: 14px;
  color: var(--p-err);
}

/* 学员端窄栏（DSH 右栏 .tc-root 是 inline-size 容器）：宽表在容器内横滚 */
@container (max-width: 520px) {
  .widget-table {
    display: block;
    overflow-x: auto;
  }
}
`
