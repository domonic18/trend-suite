import type { Metadata } from 'next'
import { TooltipProvider } from '@/components/ui/tooltip'
import { THEME_BOOTSTRAP } from '@/features/shell/themeBootstrap'
import { WIDGET_CSS } from '@trend-suite/widgets/css'
import './globals.css'

export const metadata: Metadata = {
  title: { default: '趋势课程', template: '%s · 趋势课程' },
  description: '把一支授课视频，变成一套完整教材——与制作 Agent 协作的生产工作台。',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      {/*
        显式 head：防闪白脚本必须原样躺在 head 里才会随首屏 HTML 下发。
        （React 只在隐式 head 时把 <script> 提到 RSC 载荷里——那样浏览器拿到的
        首屏 HTML 里没有它，脚本不执行、闪白照旧，还让整棵树 hydration 失配。）
      */}
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOTSTRAP }} />
        {/* 交互课件共享样式（@trend-suite/widgets）：包内不 import CSS，由宿主注入 */}
        <style dangerouslySetInnerHTML={{ __html: WIDGET_CSS }} />
      </head>
      <body>
        {/* Tooltip 全局 Provider（shadcn 约定）：延迟 300ms，避免扫过按钮即弹 */}
        <TooltipProvider delayDuration={300}>{children}</TooltipProvider>
      </body>
    </html>
  )
}
