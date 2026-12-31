import * as React from 'react'
import { cn } from '@/lib/utils'
import { Skeleton } from '@/components/ui/skeleton'

/** 数据表外壳：白底卡片 + 圆角边框；宽表只在表内横滚（规范 §2）。 */
export function DataCard({
  children,
  className,
}: {
  children: React.ReactNode
  className?: string | undefined
}) {
  return <div className={cn('overflow-hidden rounded-xl border border-line bg-bg', className)}>{children}</div>
}

/**
 * 操作列在宽表横滚时吸附右侧（规范 §2）：表内横滚时行操作始终可达。
 * 表头单元格自带半透明底（bg-soft/70），吸附时需不透明底，故用 important 覆写。
 */
export const ACTIONS_HEAD_CLASS = 'sticky right-0 border-l border-line bg-soft! text-right'
export const ACTIONS_CELL_CLASS = 'sticky right-0 border-l border-line bg-bg text-right'

/** 表格加载骨架：与真实表格同形（表头条 + N 行 × M 列），避免加载完成时版面跳动。 */
export function TableSkeleton({ rows = 5, columns = 6 }: { rows?: number; columns?: number }) {
  const template = `repeat(${columns}, minmax(0, 1fr))`
  return (
    <DataCard>
      <div aria-busy="true" aria-live="polite">
        <div className="border-b border-line bg-soft px-4 py-3">
          <Skeleton className="h-3.5 w-40" />
        </div>
        <div className="divide-y divide-line">
          {Array.from({ length: rows }, (_, row) => (
            <div key={row} className="grid gap-4 px-4 py-3.5" style={{ gridTemplateColumns: template }}>
              {Array.from({ length: columns }, (_, column) => (
                <Skeleton key={column} className="h-3.5 w-full" />
              ))}
            </div>
          ))}
        </div>
      </div>
    </DataCard>
  )
}
