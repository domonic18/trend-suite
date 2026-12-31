'use client'

import * as React from 'react'
import { cn } from '@/lib/utils'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { ACTIONS_CELL_CLASS, ACTIONS_HEAD_CLASS, DataCard, TableSkeleton } from './data-card'
import { EmptyState, ErrorState } from './feedback'

export type DataColumn<T> = {
  key: string
  header: React.ReactNode
  cell: (row: T) => React.ReactNode
  /** 数值列右对齐。 */
  align?: 'left' | 'right'
  className?: string
  headClassName?: string
}

/**
 * 数据表（唯一形态）：列定义 + 行数据，四态（骨架 / 失败 / 空 / 就绪）由组件负责。
 * 行操作走 actions 渲染器，落在吸附右侧的操作列；分页条放 footer（卡片内）。
 */
export function DataTable<T>({
  rows,
  columns,
  getRowKey,
  actions,
  actionsHeader = '操作',
  loading = false,
  error = null,
  onRetry,
  empty,
  footer,
  className,
  rowClassName,
}: {
  rows: readonly T[]
  columns: readonly DataColumn<T>[]
  getRowKey: (row: T) => React.Key
  actions?: ((row: T) => React.ReactNode) | undefined
  actionsHeader?: React.ReactNode
  loading?: boolean
  error?: React.ReactNode | null
  onRetry?: (() => void) | undefined
  /** 空态内容；省略给通用空态。 */
  empty?: React.ReactNode
  footer?: React.ReactNode
  className?: string
  rowClassName?: (row: T) => string | undefined
}) {
  if (loading) return <TableSkeleton columns={columns.length + (actions ? 1 : 0)} />
  if (error) return <ErrorState message={error} onRetry={onRetry} />
  if (rows.length === 0) return <>{empty ?? <EmptyState title="暂无数据" />}</>

  return (
    <DataCard className={className}>
      <Table>
        <TableHeader>
          <TableRow>
            {columns.map((column) => (
              <TableHead
                key={column.key}
                className={cn(column.align === 'right' && 'text-right', column.headClassName)}
              >
                {column.header}
              </TableHead>
            ))}
            {actions ? <TableHead className={ACTIONS_HEAD_CLASS}>{actionsHeader}</TableHead> : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={getRowKey(row)} className={rowClassName?.(row)}>
              {columns.map((column) => (
                <TableCell
                  key={column.key}
                  className={cn(column.align === 'right' && 'text-right', column.className)}
                >
                  {column.cell(row)}
                </TableCell>
              ))}
              {actions ? <TableCell className={ACTIONS_CELL_CLASS}>{actions(row)}</TableCell> : null}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {footer}
    </DataCard>
  )
}
