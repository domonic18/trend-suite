'use client'

import type { ReactNode } from 'react'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { WORKSPACE_TABS, type WorkspaceTabKey } from './workspaceTabs'

/**
 * 右栏工作区外壳（arch/08 §6）：方案页与制作台同构——头部（标题 + 工具）、
 * 课件元素页签（带计数）、可滚动正文。页签值与正文（TabsContent）由调用方给，
 * 两处不再各写一份头部。
 */
export function WorkspaceShell({
  label,
  title,
  tools,
  tab,
  onTabChange,
  counts,
  children,
}: {
  /** 工作区名称（读屏用）。 */
  label: string
  title: ReactNode
  /** 贴在页签行上方的工具（主题色板、格式切换等）；没有就不占位。 */
  tools?: ReactNode
  tab: WorkspaceTabKey
  onTabChange: (tab: WorkspaceTabKey) => void
  counts: Record<WorkspaceTabKey, string | null>
  children: ReactNode
}) {
  return (
    <Tabs
      value={tab}
      onValueChange={(value) => onTabChange(value as WorkspaceTabKey)}
      className="sticky top-4 max-h-[calc(100vh-150px)] flex flex-col overflow-hidden rounded-xl border border-line bg-bg max-narrow:max-h-none"
      aria-label={label}
    >
      <div className="min-h-11 shrink-0 bg-soft px-2.5 pt-2">
        <div className="flex flex-wrap items-center gap-2 px-0.5 pt-0.5 pb-2 text-[13px] font-bold text-ink">
          {title}
        </div>
        {tools ? <div className="flex items-center gap-2 pb-2">{tools}</div> : null}
        <TabsList className="overflow-x-auto">
          {WORKSPACE_TABS.map((item) => (
            <TabsTrigger key={item.key} value={item.key}>
              <item.icon className="size-3.5" aria-hidden="true" />
              {item.label}
              {counts[item.key] ? (
                <span className="ml-1 font-mono text-[10px] font-medium text-faint">{counts[item.key]}</span>
              ) : null}
            </TabsTrigger>
          ))}
        </TabsList>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-3">{children}</div>
    </Tabs>
  )
}
