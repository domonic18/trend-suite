'use client'

import { useState } from 'react'
import { FileText } from 'lucide-react'
import type { PromptGroupView, PromptTemplateView } from '@trend-suite/contracts'
import { firstPreviewLine } from '../prompt-filter'
import { YamlSourcePanel } from './YamlSourcePanel'
import { CodeBlock, CopyButton, Disclosure, InlineCode } from '@/components/kit/code-block'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'

/** 提示词文件详情：原文查看器 + 模板条目（折叠块）。 */
export function PromptGroupInspector({
  group,
  templates,
}: {
  group: PromptGroupView
  templates: PromptTemplateView[]
}) {
  const [sourceOpen, setSourceOpen] = useState(false)
  const [highlightRange, setHighlightRange] = useState<[number, number] | null>(null)

  function locateInSource(tpl: PromptTemplateView) {
    setHighlightRange([tpl.lineStart, tpl.lineEnd])
    setSourceOpen(true)
  }

  return (
    <article className="grid min-w-0 gap-4 rounded-xl border border-line bg-bg p-5" aria-label="提示词详情">
      <header className="flex items-start gap-3.5">
        <span
          className="inline-flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-pri-soft text-pri"
          aria-hidden="true"
        >
          <FileText className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="mb-1 flex flex-wrap items-center gap-1.5">
            <Badge variant="secondary">{group.layer}</Badge>
            <Badge variant="outline">只读真相源</Badge>
          </div>
          <h2 className="mb-1.5 text-lg font-semibold text-ink">{group.title}</h2>
          <InlineCode className="break-all">apps/cloud/{group.file}</InlineCode>
        </div>
      </header>

      <YamlSourcePanel
        group={group}
        open={sourceOpen}
        onOpenChange={setSourceOpen}
        highlightRange={highlightRange}
        onClearHighlight={() => setHighlightRange(null)}
      />

      <section className="grid min-w-0 gap-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-ink">模板条目</h3>
          <span className="text-xs text-mut">{templates.length} 条</span>
        </div>
        <div className="grid gap-2">
          {templates.map((tpl) => (
            <Disclosure
              key={tpl.id}
              defaultOpen={templates.length === 1}
              trigger={
                <>
                  <code className="shrink-0 font-mono text-[12.5px] font-semibold text-pri">{tpl.id}</code>
                  <span className="truncate text-[12.5px] font-normal text-mut">{firstPreviewLine(tpl.body)}</span>
                  <span className="ml-auto shrink-0 font-mono text-[11px] font-normal text-faint">
                    L{tpl.lineStart}–{tpl.lineEnd} · {tpl.chars} 字
                  </span>
                </>
              }
            >
              <div className="grid gap-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="outline" size="sm" onClick={() => locateInSource(tpl)}>
                    定位原文 L{tpl.lineStart}–{tpl.lineEnd}
                  </Button>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {tpl.params.length > 0 ? (
                      tpl.params.map((param) => (
                        <code
                          key={param}
                          className="rounded-[5px] border border-line bg-pri-soft px-1.5 font-mono text-[11.5px] text-pri-deep"
                        >
                          {`{{${param}}}`}
                        </code>
                      ))
                    ) : (
                      <span className="text-[11.5px] text-faint">无占位符变量</span>
                    )}
                  </div>
                  <div className="ml-auto">
                    <CopyButton text={tpl.body} label="复制正文" />
                  </div>
                </div>
                {tpl.callers.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11.5px] font-medium text-mut">调用方</span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {tpl.callers.map((caller) => (
                        <InlineCode key={`${caller.file}:${caller.line}`}>
                          {caller.file}:{caller.line}
                        </InlineCode>
                      ))}
                    </div>
                  </div>
                ) : null}
                <CodeBlock>{tpl.body}</CodeBlock>
              </div>
            </Disclosure>
          ))}
        </div>
      </section>
    </article>
  )
}
