'use client'

import { useState, type ReactNode } from 'react'
import { PanelRightClose, PanelRightOpen } from 'lucide-react'
import { cn } from '@/lib/utils'
import { NARROW_QUERY } from '@/lib/breakpoints'
import { useMediaQuery } from '@/lib/use-media-query'
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from '@/components/ui/resizable'

/**
 * 工作台双栏分隔（arch/08 §6）：中栏对话 + 右栏产物工作区。
 * shadcn Resizable（react-resizable-panels v2）承载拖拽与键盘（方向键微调、
 * Home/End 首尾、双击复位）；autoSaveId 内置布局持久化（沿用 wb.ws.w.* 键域）。
 * 右栏可收起（Sasan 的「收起/展开课程资源」同款）：收起后只剩一个展开钮。
 * 窄屏（<1280px）回退单栏堆叠。右栏限幅 340–680px 的百分比近似：rail 28–55%。
 */

/**
 * 列容器：chat-center 语境（方案 / 制作台）下是 Codex / WorkBuddy 式通栏面板——
 * 贴住 header 下沿到视口底部、无圆角无外圈留白，面板内部滚动；窄屏堆叠时留出页边距。
 * panel 变 flex 列容器：rail 用 flex 拉伸撑满，不依赖 height:100% 对父级显式高度的依赖。
 */
const COL_CLASS =
  'relative min-w-0 chat-center:flex chat-center:flex-col chat-center:overflow-hidden chat-center:p-0'
const COL_NARROW_CLASS = 'chat-center:p-[16px_16px_40px]'

/** 收起后右缘常驻的展开钮。 */
const EXPAND_CLASS =
  'absolute top-2.5 right-2.5 z-5 grid size-[26px] cursor-pointer place-items-center rounded-[6px] border border-line bg-bg text-mut hover:border-pri hover:text-pri max-md:size-9'

/**
 * 未收起时挂在分隔条中点的收起钮：平时透明，分隔条 hover / 键盘焦点 / 触屏时显形。
 * 按下时拦掉 pointerdown 冒泡——否则会被分隔条当成拖拽起点，click 也就丢了。
 */
const COLLAPSE_CLASS =
  'absolute top-1/2 left-1/2 z-2 grid size-6 -translate-x-1/2 -translate-y-1/2 cursor-pointer place-items-center ' +
  'rounded-md border border-line bg-bg text-mut opacity-0 shadow-sm transition-opacity ' +
  'group-hover/handle:opacity-100 hover:border-pri hover:text-pri focus-visible:opacity-100 ' +
  '[@media(hover:none)_and_(pointer:coarse)]:opacity-100 max-md:opacity-100'

export function WorkbenchSplit({
  storageKey,
  main,
  rail,
}: {
  /** autoSaveId：布局持久化键（wb.ws.w.* 命名域）。 */
  storageKey: string
  /** 中栏（Agent 对话流）。 */
  main: ReactNode
  /** 右栏（产物工作区）。 */
  rail: ReactNode
}) {
  // matchMedia 定形态（layout effect，先于绘制）：挂载前渲染与 SSR 一致的空容器，
  // 消除窄屏首帧先闪双栏的问题，也不引入服务端/客户端结构不一致的水合风险。
  const narrow = useMediaQuery(NARROW_QUERY)
  const [collapsed, setCollapsed] = useState(false)

  if (narrow === null) {
    return <div />
  }

  if (narrow) {
    return (
      <div className="flex flex-col gap-[22px]">
        <div className={cn(COL_CLASS, COL_NARROW_CLASS)}>{main}</div>
        <div className={cn(COL_CLASS, COL_NARROW_CLASS)}>{rail}</div>
      </div>
    )
  }

  if (collapsed) {
    return (
      <div className="relative flex">
        <div className={cn(COL_CLASS, 'flex-1')}>{main}</div>
        <button
          type="button"
          className={EXPAND_CLASS}
          onClick={() => setCollapsed(false)}
          aria-label="展开工作区"
          title="展开工作区"
        >
          <PanelRightOpen className="size-4" />
        </button>
      </div>
    )
  }

  return (
    <ResizablePanelGroup direction="horizontal" autoSaveId={storageKey}>
      <ResizablePanel defaultSize={58} minSize={45} className={COL_CLASS}>
        {main}
      </ResizablePanel>
      <ResizableHandle className="group/handle">
        <button
          type="button"
          className={COLLAPSE_CLASS}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={() => setCollapsed(true)}
          aria-label="收起工作区"
          title="收起工作区"
        >
          <PanelRightClose className="size-3.5" />
        </button>
      </ResizableHandle>
      <ResizablePanel defaultSize={42} minSize={28} maxSize={55} className={COL_CLASS}>
        {rail}
      </ResizablePanel>
    </ResizablePanelGroup>
  )
}
