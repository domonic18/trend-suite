'use client'

import { useEffect, useMemo, useRef } from 'react'
import { Code2 } from 'lucide-react'
import type { PromptGroupView } from '@trend-suite/contracts'
import { CopyButton, Disclosure, InlineCode } from '@/components/kit/code-block'

/**
 * YAML 原文查看器：按行渲染，命中模板的行段高亮并滚动到视口中央。
 * 受控展开（open / onOpenChange），由检查器在「定位原文」时打开。
 */
export function YamlSourcePanel({
  group,
  open,
  onOpenChange,
  highlightRange,
  onClearHighlight,
}: {
  group: PromptGroupView
  open: boolean
  onOpenChange: (next: boolean) => void
  highlightRange: [number, number] | null
  onClearHighlight: () => void
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const keyLines = useMemo(() => new Map(group.templates.map((tpl) => [tpl.lineStart, tpl.key])), [group.templates])
  const lines = useMemo(() => (open ? group.source.split('\n') : []), [group.source, open])

  useEffect(() => {
    if (!open || !highlightRange || !scrollRef.current) return
    const target = scrollRef.current.querySelector<HTMLElement>(`[data-line="${highlightRange[0]}"]`)
    target?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [open, highlightRange])

  return (
    <Disclosure
      open={open}
      onOpenChange={onOpenChange}
      trigger={
        <>
          <Code2 className="size-4 shrink-0 text-mut" aria-hidden="true" />
          <span>查看完整 YAML 原文（{group.source.split('\n').length} 行）</span>
          {highlightRange ? (
            <span className="rounded-full bg-pri-soft px-2 py-0.5 font-mono text-[11px] text-pri">
              高亮 L{highlightRange[0]}–L{highlightRange[1]}
            </span>
          ) : null}
        </>
      }
    >
      <div className="grid gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <InlineCode>apps/cloud/{group.file}</InlineCode>
          <div className="flex items-center gap-1">
            {highlightRange ? (
              <button
                type="button"
                onClick={onClearHighlight}
                className="cursor-pointer rounded-md px-2 py-1 text-xs text-mut hover:bg-soft hover:text-ink"
              >
                清除高亮
              </button>
            ) : null}
            <CopyButton text={group.source} label="复制全文" />
          </div>
        </div>
        <div
          ref={scrollRef}
          className="max-h-[420px] overflow-auto rounded-lg border border-line bg-soft font-mono text-xs leading-relaxed"
          role="region"
          aria-label={`${group.file} YAML 原文`}
          tabIndex={0}
        >
          <div className="min-w-max py-2" translate="no">
            {lines.map((line, index) => {
              const lineNo = index + 1
              const key = keyLines.get(lineNo)
              const keyEnd = key && line.startsWith(`${key}:`) ? key.length + 1 : 0
              const inRange = highlightRange !== null && lineNo >= highlightRange[0] && lineNo <= highlightRange[1]
              return (
                <div
                  key={lineNo}
                  data-line={lineNo}
                  className={
                    inRange ? 'flex bg-pri-soft shadow-[inset_3px_0_0_var(--p-pri)]' : 'flex hover:bg-bg/60'
                  }
                >
                  <span className="w-11 shrink-0 pr-3 text-right text-faint select-none" aria-hidden="true">
                    {lineNo}
                  </span>
                  <span className="whitespace-pre text-ink">
                    {keyEnd > 0 ? (
                      <>
                        <b className="font-semibold text-pri-deep">{line.slice(0, keyEnd)}</b>
                        <span className="text-mut">{line.slice(keyEnd)}</span>
                      </>
                    ) : (
                      line || ' '
                    )}
                  </span>
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </Disclosure>
  )
}
