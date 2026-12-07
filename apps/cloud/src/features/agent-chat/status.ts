/** 空闲心跳文案：agent 在途但暂无新事件时，让页面不是死的。 */
export function heartbeatText(draftingLabel: string | null): string {
  return draftingLabel ?? 'Agent 正在工作…'
}
