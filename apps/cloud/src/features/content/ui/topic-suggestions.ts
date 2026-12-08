/**
 * 推荐选题（NewCoursePanel）：交易教学常见主题预置，帮教师越过「空白输入
 * 框」这一步。纯前端静态数据——不查库不调模型；点击填入主题框，仍走原有
 * 建课流程。
 */
export const TOPIC_SUGGESTIONS: readonly string[] = [
  '趋势线画法与买卖点判断：从画线到实盘决策',
  '均线多头排列：如何用均线判断趋势强度',
  '放量突破与假突破：成交量确认的实战用法',
  'MACD 背离：顶背离与底背离的买卖信号',
  '支撑与阻力：关键价位的找法与用法',
  'K 线形态入门：锤子线、吞没形态与反转信号',
  '止损与止盈：怎样设置让盈亏比更合理',
  '仓位管理：单笔风险控制与加仓节奏',
  '波段操作节奏：趋势中的高抛低吸',
  '筹码分布：从筹码峰看主力成本与压力位',
  '均线系统实战：短中长均线的共振与金叉死叉',
  '缺口理论：跳空缺口的回补规律与交易含义',
  '趋势跟踪策略：只做趋势段的入场与离场',
  '从画趋势线到构建交易系统：一套完整决策流程',
]

/** 随机挑 3 条互不重复的选题，避开 exclude（当前展示的上一批）。 */
export function pickThree(exclude: readonly string[] = []): string[] {
  const pool = TOPIC_SUGGESTIONS.filter((topic) => !exclude.includes(topic))
  const picked: string[] = []
  while (picked.length < 3 && pool.length > 0) {
    const index = Math.floor(Math.random() * pool.length)
    const [topic] = pool.splice(index, 1)
    picked.push(topic!)
  }
  return picked
}
