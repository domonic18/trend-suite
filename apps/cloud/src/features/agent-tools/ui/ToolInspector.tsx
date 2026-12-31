'use client'

import { Eye, PencilLine, Plug, Search, Wrench, Zap } from 'lucide-react'
import type { ToolCatalogItemView } from '@trend-suite/contracts'
import { ToolContract } from './ToolContract'
import { CodeBlock, InlineCode } from '@/components/kit/code-block'
import { Badge } from '@/components/ui/badge'

const OP_LABELS: Record<ToolCatalogItemView['op'], string> = {
  read: '读取',
  write: '写入',
  search: '检索',
  action: '动作',
}

const LANE_LABELS: Record<'chat' | 'section', string> = {
  chat: '教师对话',
  section: '逐节生产',
}

/** 工具条目图标：外部 MCP 一律插头，内置工具按操作类型区分。 */
export function ToolOpIcon({ item, className = 'size-4' }: { item: ToolCatalogItemView; className?: string }) {
  if (item.source === 'mcp') return <Plug className={className} aria-hidden="true" />
  switch (item.op) {
    case 'read':
      return <Eye className={className} aria-hidden="true" />
    case 'write':
      return <PencilLine className={className} aria-hidden="true" />
    case 'search':
      return <Search className={className} aria-hidden="true" />
    case 'action':
      return <Zap className={className} aria-hidden="true" />
    default:
      return <Wrench className={className} aria-hidden="true" />
  }
}

/** 工具接口详情：属性标签 + 提示短语 + 输入参数契约 + 模型侧说明。 */
export function ToolInspector({ item }: { item: ToolCatalogItemView }) {
  return (
    <article className="grid min-w-0 gap-4 rounded-xl border border-line bg-bg p-5" aria-label="工具接口详情">
      <header className="flex items-start gap-3.5">
        <span
          className="inline-flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-pri-soft text-pri"
          aria-hidden="true"
        >
          <ToolOpIcon item={item} className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="mb-1 flex flex-wrap items-center gap-1.5">
            <Badge variant="secondary">{item.group}</Badge>
            <Badge variant="outline">{OP_LABELS[item.op]}</Badge>
            <Badge variant="outline">
              {item.source === 'mcp' ? `MCP · ${item.mcpServerName ?? '外部服务'}` : '内置工具'}
            </Badge>
            {item.exposedByMcpServer ? <Badge variant="secondary">对外 MCP</Badge> : null}
            {item.sectionLabel ? <Badge variant="outline">节级口径：{item.sectionLabel}</Badge> : null}
            {item.mcpLanes.map((lane) => (
              <Badge key={lane} variant="secondary">
                挂载：{LANE_LABELS[lane]}
              </Badge>
            ))}
          </div>
          <h2 className="mb-1.5 text-lg font-semibold text-ink">{item.label}</h2>
          <InlineCode>{item.name}</InlineCode>
        </div>
      </header>

      {item.promptHint || item.uiHint ? (
        <div className="grid gap-2 rounded-lg border border-line border-l-[3px] border-l-pri bg-pri-soft px-3.5 py-3">
          {item.promptHint ? (
            <div className="grid grid-cols-[96px_minmax(0,1fr)] items-baseline gap-2.5 text-[12.5px]">
              <span className="font-medium text-mut">提示词短语</span>
              <p className="m-0 leading-relaxed text-ink">{item.promptHint}</p>
            </div>
          ) : null}
          {item.uiHint ? (
            <div className="grid grid-cols-[96px_minmax(0,1fr)] items-baseline gap-2.5 text-[12.5px]">
              <span className="font-medium text-mut">在途定向提示</span>
              <p className="m-0 leading-relaxed text-ink">{item.uiHint}</p>
            </div>
          ) : null}
        </div>
      ) : null}

      <section className="grid min-w-0 gap-2.5">
        <h3 className="text-sm font-semibold text-ink">输入参数</h3>
        <ToolContract schema={item.inputSchema} />
      </section>

      <section className="grid min-w-0 gap-2.5">
        <h3 className="text-sm font-semibold text-ink">模型侧工具说明（description）</h3>
        <CodeBlock>{item.description || '未提供工具说明。'}</CodeBlock>
      </section>
    </article>
  )
}
