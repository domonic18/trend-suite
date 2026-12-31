'use client'

import * as React from 'react'
import { MoreHorizontal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

export type RowActionItem = {
  label: string
  onSelect: () => void
  /** 危险动作：红色文字，点击后由调用方弹 ConfirmDialog 二次确认。 */
  destructive?: boolean
  disabled?: boolean
  /** 在此条之前插一条分隔线（危险动作与常规动作分组）。 */
  separatorBefore?: boolean
}

export type RowActionsProps = {
  /** 菜单触发按钮的无障碍名，如「更多操作」。 */
  label?: string | undefined
  items: readonly RowActionItem[]
  /** 菜单顶部的一行说明（如「运营无权管理该角色的账号」），此时各项通常 disabled。 */
  note?: string | undefined
  /** 行内可见动作（至多两个），渲染在菜单按钮左侧。 */
  children?: React.ReactNode | undefined
}

/**
 * 行操作（规范 §3）：可见动作 ≤ 2，其余收进「更多」菜单；
 * 危险动作只进菜单，不直接摆在行内。
 */
export function RowActions({ label = '更多操作', items, note, children }: RowActionsProps) {
  return (
    <div className="inline-flex items-center justify-end gap-1.5">
      {children}
      {items.length > 0 ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="icon-sm" aria-label={label}>
              <MoreHorizontal className="size-4" aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-40">
            {note ? <DropdownMenuLabel className="text-xs font-normal text-faint">{note}</DropdownMenuLabel> : null}
            {items.map((item) => (
              <React.Fragment key={item.label}>
                {item.separatorBefore ? <DropdownMenuSeparator /> : null}
                <DropdownMenuItem
                  variant={item.destructive ? 'destructive' : 'default'}
                  disabled={item.disabled}
                  onSelect={item.onSelect}
                >
                  {item.label}
                </DropdownMenuItem>
              </React.Fragment>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  )
}
