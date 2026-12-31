import { Skeleton } from '@/components/ui/skeleton'
import { cn } from '@/lib/utils'

/**
 * 大纲起草中的骨架卡（「骨架即预览」）：按大纲卡的最终布局拼灰条——
 * 2 章卡（各带 2~3 节行），行高与大纲行节奏一致，起草完成时内容原位长出，不跳版。
 */
export function OutlineSkeleton() {
  return (
    <div aria-busy="true" aria-label="正在生成大纲">
      {[3, 2].map((rows, chapter) => (
        <div className={cn('flex flex-col', chapter > 0 && 'mt-2')} key={chapter}>
          <Skeleton className="mb-1.5 h-[38px] rounded-lg" />
          <div className="ml-6 flex flex-col">
            {Array.from({ length: rows }, (_, row) => (
              <Skeleton key={row} className="mb-1.5 h-8 rounded-lg" style={{ width: `${82 - row * 9}%` }} />
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

/**
 * 课程工作区加载骨架（编辑台 + 对话侧栏双栏形态）：方案页 / 制作台 /
 * 课程入口的加载期共用——加载期就呈现目标页的样子，不闪矮内容页。
 */
export function CourseWorkspaceSkeleton() {
  return (
    <div className="grid h-full gap-4 lg:grid-cols-[minmax(0,1fr)_360px]" aria-busy="true">
      <div className="grid content-start gap-4 rounded-xl border border-line bg-bg p-4">
        <div className="flex items-center justify-between">
          <Skeleton className="h-[15px] w-24" />
          <Skeleton className="h-[15px] w-20" />
        </div>
        <div className="grid gap-2">
          {[90, 74].map((width, group) => (
            <div className="grid gap-2" key={group}>
              <Skeleton className="h-[38px] w-full" />
              <div className="grid gap-2 pl-6">
                {[80, 66].map((row) => (
                  <Skeleton className="h-[32px]" key={row} style={{ width: `${Math.min(width, row)}%` }} />
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
      <div className="grid content-start gap-3.5 rounded-xl border border-line bg-bg p-4">
        <div className="flex gap-3 border-b border-line pb-2.5">
          {[80, 65, 92].map((w, i) => (
            <div className="flex items-start gap-2.5" key={i} style={{ width: `${w}%` }}>
              <Skeleton className="size-7 shrink-0 rounded-full" />
              <div className="grid flex-1 gap-1.5">
                <Skeleton className="h-[13px]" style={{ width: `${w}%` }} />
              </div>
            </div>
          ))}
        </div>
        <Skeleton className="h-[13px] w-[46%]" />
      </div>
    </div>
  )
}
