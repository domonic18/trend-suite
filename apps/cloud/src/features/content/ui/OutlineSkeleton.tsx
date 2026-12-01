import { Skeleton } from '@/components/ui/skeleton'

/**
 * 大纲起草中的骨架卡（「骨架即预览」）：按大纲卡的最终布局拼灰条——
 * 1 篇卡 + 2 章卡（各带 2~3 课行），行高与 .olcard 节奏一致，起草完成
 * 时内容原位长出，不跳版。
 */
export function OutlineSkeleton() {
  return (
    <div className="ol-skel" aria-busy="true" aria-label="正在生成大纲">
      <Skeleton className="skc lv1" />
      {[0, 1].map((chapter) => (
        <div className="olchapter" key={chapter}>
          <Skeleton className="skc lv2" />
          {[0, 1, 2].map((row) => (
            <Skeleton key={row} className="skc lv3" style={{ width: `${80 - row * 9}%` }} />
          ))}
        </div>
      ))}
      <Skeleton className="skc lv2" />
      <Skeleton className="skc lv3" style={{ width: '68%' }} />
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
          <Skeleton className="h-[42px] w-full" />
          {[90, 74].map((width, group) => (
            <div className="grid gap-2 pl-6" key={group} style={{ width: `${width}%` }}>
              <Skeleton className="h-[36px] w-full" />
              {[80, 66].map((row) => (
                <Skeleton className="h-[32px]" key={row} style={{ width: `${row}%` }} />
              ))}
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