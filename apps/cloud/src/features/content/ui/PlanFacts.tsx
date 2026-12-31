import type { ReactNode } from 'react'
import type { PlanView } from '@trend-suite/contracts'
import { StatusBadge } from '@/components/kit/status-badge'

/**
 * 方案阶段的三块事实卡（大纲生成页与方案页右栏共用）：
 * 自检未通过、校验口径与拒绝记录、概念与术语表。同一份口径只写一次。
 */

export type IssueItem = {
  key: string
  subject: string
  message: string
  /** 校验记录里「已自动处理」的条目。 */
  resolved?: boolean
}

/** 问题 / 拒绝清单：主体加粗 + 说明。 */
export function IssueList({ items }: { items: IssueItem[] }) {
  return (
    <ul className="ml-[18px] list-disc text-[12.5px] text-mut [&>li]:mb-1 [&_b]:mr-1.5 [&_b]:text-ink">
      {items.map((item) => (
        <li key={item.key}>
          <b>{item.subject}</b>
          <span>{item.message}</span>
          {item.resolved ? (
            <StatusBadge tone="success" dot={false} className="ml-1.5 align-middle">
              已自动处理
            </StatusBadge>
          ) : null}
        </li>
      ))}
    </ul>
  )
}

/** 自检未通过卡：标题 + 条数 + 清单。 */
export function ReviewCard({ issues }: { issues: { code: string; subject: string; message: string }[] }) {
  return (
    <div className="rounded-xl border border-line bg-bg p-4">
      <div className="mb-2.5 flex min-w-0 items-center gap-2">
        <b className="text-[14.5px]">自检未通过</b>
        <span className="text-xs leading-[1.7] text-mut">{issues.length} 项</span>
      </div>
      <IssueList
        items={issues.map((issue, index) => ({
          key: `${issue.code}-${index}`,
          subject: issue.subject,
          message: issue.message,
        }))}
      />
    </div>
  )
}

/** 折叠工具卡：标题 + 条数，展开看内容。 */
export function ToolCard({ title, count, children }: { title: string; count: string; children: ReactNode }) {
  return (
    <details className="rounded-xl border border-line bg-bg">
      <summary className="flex cursor-pointer items-center gap-2.5 px-3.5 py-[11px] text-[13.5px]">
        <span className="font-semibold">{title}</span>
        <span className="text-xs text-mut">{count}</span>
      </summary>
      <div className="border-t border-line px-3.5 pt-3 pb-3.5">{children}</div>
    </details>
  )
}

/** 校验口径与拒绝记录（折叠）：有拒绝才出现。 */
export function ViolationsCard({ violations }: { violations: PlanView['violations'] }) {
  if (violations.length === 0) return null
  return (
    <ToolCard title="校验口径与拒绝记录" count={`${violations.length} 条`}>
      <IssueList
        items={violations.map((violation, index) => ({
          key: `${violation.kind}-${violation.subject}-${index}`,
          subject: violation.subject,
          message: violation.reason,
          resolved: violation.resolved,
        }))}
      />
    </ToolCard>
  )
}

/** 概念与术语表（折叠）：别名在确认后于 Agent 对话里吩咐增补。 */
export function ConceptCard({ concepts }: { concepts: PlanView['conceptMap']['concepts'] }) {
  return (
    <ToolCard title="概念与术语表" count={`${concepts.length} 条`}>
      <IssueList
        items={concepts.map((concept) => ({
          key: concept.id,
          subject: concept.name,
          message: `${concept.aliases.length > 0 ? `别名：${concept.aliases.join('、')} · ` : ''}${concept.definition ?? ''}`,
        }))}
      />
      <p className="mt-2 text-xs text-mut">术语别名在确认后于 Agent 对话里吩咐它增补。</p>
    </ToolCard>
  )
}
