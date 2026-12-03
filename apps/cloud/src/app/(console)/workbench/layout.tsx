import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { CoursesProvider } from '@/features/content/ui/CoursesProvider'
import { WorkbenchShell } from '@/features/shell/WorkbenchShell'

export const metadata: Metadata = { title: '生产工作台' }

/**
 * 壳的形态随路径变（课程页是 chat-center 通栏，列表页不是）。壳若被静态
 * 预渲染，SSR 出来的是列表页那一份 class，客户端按真实路径重算 → 整棵树
 * hydration 失配重渲染。壳必须按请求渲染。
 */
export const dynamic = 'force-dynamic'

/**
 * 生产工作台外壳：课程栏 + 顶栏 + 内容区。
 *
 * 挂在 layout 上 → 切课、切阶段不再整页卸载重挂，
 * 于是「正在校验登录状态」的闪烁与页面骨架都消失了。
 *
 * 主题（arch/08 §6）：data-wb-theme 挂在 <html> 上（根作用域 var() 与继承色
 * 都按工作台主题解析）。防闪白脚本由**根 layout** 的 inline <script> 下发——
 * 随首屏 HTML 送达、首次绘制前执行（放在这里的普通 <script> 会被 React 从
 * HTML 摘走，既挡不住闪白，还会让整棵树 hydration 失配）。离开工作台时
 * WorkbenchShell 卸载并移除该属性。
 */
export default function WorkbenchLayout({ children }: { children: ReactNode }) {
  return (
    <CoursesProvider>
      <WorkbenchShell>{children}</WorkbenchShell>
    </CoursesProvider>
  )
}
