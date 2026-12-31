/** 伴学对话面板、会话列表、消息与输入区。 */
export const CHAT_CSS = `/* —— 右列伴学对话面板（.tc-courseChat）：消息流 + 输入框；桌面折叠时整列隐藏 —— */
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
`
