'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  Brain,
  Check,
  Clock,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  HelpCircle,
  Info,
  MessageSquare,
  RefreshCw,
  Search,
  Sparkles,
  Wrench,
} from 'lucide-react'
import type {
  AgentRunTraceResponse,
  AgentTraceStepView,
  ToolCatalogItemView,
} from '@trend-suite/contracts'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { routes } from '@/lib/routes'
import { fetchToolCatalog } from '@/features/agent-tools/api'
import { ToolContract } from '@/features/agent-tools/ui/ToolContract'
import { downloadAgentRunJsonl, fetchAgentRunTrace } from '../api'
import { formatRunDuration, formatRunTime, RUN_LANE_LABELS, RUN_STATUS_LABELS } from './RunsListPanel'

type StepFilter = 'all' | 'thinking' | 'model' | 'tool' | 'question' | 'error'

const FILTER_TABS: Array<{ key: StepFilter; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'thinking', label: '思考' },
  { key: 'model', label: '模型与正文' },
  { key: 'tool', label: '工具调用' },
  { key: 'question', label: '提问与待办' },
  { key: 'error', label: '异常' },
]

const STEP_STATUS_LABELS: Record<AgentTraceStepView['status'], string> = {
  ok: '正常',
  err: '异常',
  running: '运行中',
  info: '信息',
}

function formatNum(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—'
  return value.toLocaleString('en-US')
}

function formatStepClock(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const hms = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(date)
  const ms = String(date.getMilliseconds()).padStart(3, '0')
  return `${hms}.${ms}`
}

function matchesFilter(step: AgentTraceStepView, filter: StepFilter): boolean {
  if (filter === 'all') return true
  if (filter === 'error') return step.status === 'err'
  if (filter === 'model') return step.group === 'model' || step.group === 'message'
  return step.group === filter
}

function matchesSearch(step: AgentTraceStepView, keyword: string): boolean {
  if (!keyword) return true
  const hay = [
    step.label,
    step.toolName ?? '',
    step.callId ?? '',
    step.aiRunId ?? '',
    step.snippet,
    step.text ?? '',
    step.result ?? '',
    step.args !== undefined ? JSON.stringify(step.args) : '',
  ]
    .join('\n')
    .toLowerCase()
  return hay.includes(keyword)
}

function StepIcon({ group }: { group: AgentTraceStepView['group'] }) {
  switch (group) {
    case 'thinking':
      return <Brain className="size-3.5" aria-hidden="true" />
    case 'model':
      return <Sparkles className="size-3.5" aria-hidden="true" />
    case 'tool':
      return <Wrench className="size-3.5" aria-hidden="true" />
    case 'message':
      return <MessageSquare className="size-3.5" aria-hidden="true" />
    case 'question':
      return <HelpCircle className="size-3.5" aria-hidden="true" />
    default:
      return <Info className="size-3.5" aria-hidden="true" />
  }
}

export function RunTraceViewer({ runId }: { runId: string }) {
  const [trace, setTrace] = useState<AgentRunTraceResponse | null>(null)
  const [toolMap, setToolMap] = useState<Map<string, ToolCatalogItemView>>(() => new Map())
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)

  const [filter, setFilter] = useState<StepFilter>('all')
  const [search, setSearch] = useState('')
  const [selectedSeq, setSelectedSeq] = useState<number | null>(null)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const requestSeq = useRef(0)

  const load = useCallback(
    async (silent = false) => {
      const seq = ++requestSeq.current
      if (!silent) {
        setError(null)
        setRefreshing(true)
      }
      try {
        const data = await fetchAgentRunTrace(runId)
        if (seq !== requestSeq.current) return
        setTrace(data)
        setSelectedSeq((prev) =>
          prev !== null && data.steps.some((s) => s.seq === prev)
            ? prev
            : (data.steps[0]?.seq ?? null),
        )
      } catch (err) {
        if (seq !== requestSeq.current) return
        setError(err instanceof Error ? err.message : '加载运行详情失败')
      } finally {
        if (seq === requestSeq.current) {
          setLoading(false)
          setRefreshing(false)
        }
      }
    },
    [runId],
  )

  useEffect(() => {
    setLoading(true)
    setTrace(null)
    setSelectedSeq(null)
    void load(false)
  }, [load])

  useEffect(() => {
    let active = true
    void fetchToolCatalog()
      .then((catalog) => {
        if (!active) return
        const next = new Map<string, ToolCatalogItemView>()
        for (const item of catalog.items) {
          if (!next.has(item.name)) next.set(item.name, item)
        }
        setToolMap(next)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [])

  const isLive = trace?.run.status === 'running' || trace?.run.status === 'waiting'
  useEffect(() => {
    if (!isLive) return
    const timer = window.setInterval(() => {
      void load(true)
    }, 3000)
    return () => window.clearInterval(timer)
  }, [isLive, load])

  const counts = useMemo(() => {
    const steps = trace?.steps ?? []
    const out: Record<StepFilter, number> = {
      all: steps.length,
      thinking: 0,
      model: 0,
      tool: 0,
      question: 0,
      error: 0,
    }
    for (const step of steps) {
      if (step.group === 'thinking') out.thinking += 1
      if (step.group === 'model' || step.group === 'message') out.model += 1
      if (step.group === 'tool') out.tool += 1
      if (step.group === 'question') out.question += 1
      if (step.status === 'err') out.error += 1
    }
    return out
  }, [trace?.steps])

  const keyword = search.trim().toLowerCase()
  const filteredSteps = useMemo(() => {
    const steps = trace?.steps ?? []
    return steps.filter((step) => matchesFilter(step, filter) && matchesSearch(step, keyword))
  }, [trace?.steps, filter, keyword])

  const activeStep = useMemo(() => {
    if (filteredSteps.length === 0) return null
    return filteredSteps.find((s) => s.seq === selectedSeq) ?? filteredSteps[0] ?? null
  }, [filteredSteps, selectedSeq])

  const handleCopy = useCallback(async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedKey(key)
      window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1500)
    } catch {
      // 剪贴板权限受限时静默忽略
    }
  }, [])

  const handleDownload = useCallback(async () => {
    setExporting(true)
    setExportError(null)
    try {
      await downloadAgentRunJsonl(runId)
    } catch (err) {
      setExportError(err instanceof Error ? err.message : '导出日志失败')
    } finally {
      setExporting(false)
    }
  }, [runId])

  if (loading) {
    return (
      <section className="obs-page">
        <Skeleton className="mb-4 h-[132px] rounded-xl" />
        <div className="obs-trace-split">
          <Skeleton className="h-[460px] rounded-xl" />
          <Skeleton className="h-[460px] rounded-xl" />
        </div>
      </section>
    )
  }

  if (error || !trace) {
    return (
      <section className="obs-page">
        <div className="obs-trace-nav">
          <Link href={routes.opsRuns} className="obs-back-link">
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            返回运行记录
          </Link>
        </div>
        <div className="obs-card" role="alert">
          <p className="obs-banner-err" style={{ marginBottom: 10 }}>
            {error ?? '未找到运行记录'}
          </p>
          <Button type="button" variant="outline" size="sm" onClick={() => void load(false)}>
            重试
          </Button>
        </div>
      </section>
    )
  }

  const { run } = trace
  const totalTokens = run.totalTokensIn + run.totalTokensOut
  const activeToolMeta = activeStep?.toolName ? toolMap.get(activeStep.toolName) : undefined

  return (
    <section className="obs-page">
      <div className="obs-trace-nav">
        <Link
          href={`${routes.opsRuns}?courseId=${encodeURIComponent(run.courseId)}`}
          className="obs-back-link"
        >
          <ArrowLeft className="size-3.5" aria-hidden="true" />
          返回运行记录
        </Link>
        <Link href={routes.workbench.course(run.courseId)} className="obs-back-link">
          前往课程工作台
          <ExternalLink className="size-3.5" aria-hidden="true" />
        </Link>
      </div>

      <header className="obs-card obs-trace-head">
        <div className="obs-trace-head-top">
          <div className="obs-run-card-title">
            <span className={`obs-run-status is-${run.status}`}>
              <i className="obs-dot" aria-hidden="true" />
              {RUN_STATUS_LABELS[run.status]}
            </span>
            <span className={`obs-lane-pill is-${run.lane}`}>{RUN_LANE_LABELS[run.lane]}</span>
            <h1>{run.courseTitle}</h1>
            {run.sectionTitle ? <span className="obs-run-section">{run.sectionTitle}</span> : null}
            {isLive ? <Badge variant="secondary">每 3 秒自动刷新</Badge> : null}
          </div>
          <div className="obs-head-actions">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={refreshing}
              onClick={() => void load(false)}
            >
              <RefreshCw className={refreshing ? 'size-3.5 animate-spin' : 'size-3.5'} aria-hidden="true" />
              刷新
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={exporting}
              onClick={() => void handleDownload()}
            >
              <Download className="size-3.5" aria-hidden="true" />
              {exporting ? '导出中…' : '导出 JSONL'}
            </Button>
          </div>
        </div>

        {run.summary ? <p className="obs-run-summary">{run.summary}</p> : null}

        {exportError ? (
          <p className="obs-banner-err" role="alert" style={{ marginTop: 8, marginBottom: 0 }}>
            {exportError}
          </p>
        ) : null}

        <div className="obs-trace-stats">
          <div className="obs-trace-stat">
            <span>开始时间</span>
            <strong className="obs-mono">{formatRunTime(run.startedAt)}</strong>
          </div>
          <div className="obs-trace-stat">
            <span>总耗时</span>
            <strong className="obs-mono">{formatRunDuration(run.durationMs)}</strong>
          </div>
          <div className="obs-trace-stat">
            <span>步骤 / 工具</span>
            <strong className="obs-mono">
              {run.stepCount} 步 · {run.toolCallCount} 次工具
            </strong>
          </div>
          <div className="obs-trace-stat">
            <span>模型与 Token</span>
            <strong className="obs-mono">
              {run.modelCallCount} 次 · {formatNum(totalTokens)}
              {totalTokens > 0
                ? `（入 ${formatNum(run.totalTokensIn)} / 出 ${formatNum(run.totalTokensOut)}）`
                : ''}
            </strong>
          </div>
          <div className="obs-trace-stat">
            <span>异常计数</span>
            <strong className={run.errorCount > 0 ? 'obs-mono obs-err-text' : 'obs-mono'}>
              {run.errorCount}
            </strong>
          </div>
          <div className="obs-trace-stat">
            <span>运行 ID</span>
            <button
              type="button"
              className="obs-copy-id"
              title="点击复制运行 ID"
              onClick={() => void handleCopy('runId', run.runId)}
            >
              <code>{run.runId}</code>
              {copiedKey === 'runId' ? (
                <Check className="size-3" aria-hidden="true" />
              ) : (
                <Copy className="size-3" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>
      </header>

      <div className="obs-filter-bar obs-trace-filters" aria-label="步骤筛选">
        <div className="obs-quick-group" role="tablist" aria-label="步骤分组">
          {FILTER_TABS.map((tab) => {
            const active = filter === tab.key
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                className={active ? 'obs-quick-btn is-on' : 'obs-quick-btn'}
                onClick={() => setFilter(tab.key)}
              >
                {tab.label}
                <span className="obs-tab-cnt">{counts[tab.key]}</span>
              </button>
            )
          })}
        </div>

        <div className="catalog-search">
          <Search className="catalog-search-ico size-3.5" aria-hidden="true" />
          <Input
            type="search"
            aria-label="搜索步骤内容"
            placeholder="搜索工具名、callId、参数或回执正文…"
            className="h-8 pl-8 text-xs"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <span className="catalog-count">
          显示 {filteredSteps.length} / {trace.steps.length} 步
        </span>
      </div>

      <div className="obs-trace-split">
        <aside className="obs-trace-timeline" aria-label="步骤时间轴">
          {filteredSteps.length === 0 ? (
            <div className="obs-inline-empty">当前筛选或搜索下没有匹配的步骤。</div>
          ) : (
            filteredSteps.map((step) => {
              const selected = activeStep?.seq === step.seq
              const stepTokens =
                step.modelMeta &&
                (step.modelMeta.tokensIn !== null || step.modelMeta.tokensOut !== null)
                  ? (step.modelMeta.tokensIn ?? 0) + (step.modelMeta.tokensOut ?? 0)
                  : null
              return (
                <button
                  key={step.seq}
                  type="button"
                  className={selected ? 'obs-step-row is-selected' : 'obs-step-row'}
                  aria-current={selected ? 'true' : undefined}
                  onClick={() => setSelectedSeq(step.seq)}
                >
                  <div className="obs-step-row-head">
                    <span className={`obs-step-dot is-${step.status}`} aria-hidden="true" />
                    <span className="obs-step-seq obs-mono">#{step.seq}</span>
                    <span className="obs-step-ico">
                      <StepIcon group={step.group} />
                    </span>
                    <strong className="obs-step-label">{step.label}</strong>
                    {step.toolName ? <code className="obs-step-tool">{step.toolName}</code> : null}
                  </div>
                  <div className="obs-step-row-meta obs-mono">
                    <span>{formatStepClock(step.time)}</span>
                    {step.durationMs !== null ? <span>{formatRunDuration(step.durationMs)}</span> : null}
                    {stepTokens !== null ? <span>{formatNum(stepTokens)} tok</span> : null}
                    {step.truncated ? <span className="obs-warn-text">已截断</span> : null}
                  </div>
                  {step.snippet ? <p className="obs-step-snippet">{step.snippet}</p> : null}
                </button>
              )
            })
          )}
        </aside>

        <article className="obs-trace-inspector" aria-label="步骤详情检查器">
          {!activeStep ? (
            <div className="obs-inline-empty">请在左侧时间轴选择一条步骤查看详情。</div>
          ) : (
            <>
              <div className="obs-inspector-head">
                <div className="obs-inspector-title">
                  <span className={`obs-step-ico is-lg is-${activeStep.status}`}>
                    <StepIcon group={activeStep.group} />
                  </span>
                  <div>
                    <div className="obs-title-row">
                      <h2>{activeStep.label}</h2>
                      <span className={`obs-step-badge is-${activeStep.status}`}>
                        {STEP_STATUS_LABELS[activeStep.status]}
                      </span>
                      {activeStep.toolName ? (
                        <code className="obs-run-id">{activeStep.toolName}</code>
                      ) : null}
                    </div>
                    <p className="obs-inspector-sub obs-mono">
                      <span>#{activeStep.seq}</span>
                      <span>{formatRunTime(activeStep.time)}</span>
                      {activeStep.durationMs !== null ? (
                        <span>
                          <Clock className="inline size-3" aria-hidden="true" />{' '}
                          {formatRunDuration(activeStep.durationMs)}
                        </span>
                      ) : null}
                      <span>kind: {activeStep.kind}</span>
                    </p>
                  </div>
                </div>
              </div>

              {activeStep.callId || activeStep.aiRunId ? (
                <div className="obs-inspector-ids">
                  {activeStep.callId ? (
                    <span>
                      <small>callId</small>
                      <code>{activeStep.callId}</code>
                    </span>
                  ) : null}
                  {activeStep.aiRunId ? (
                    <span>
                      <small>aiRunId</small>
                      <code>{activeStep.aiRunId}</code>
                    </span>
                  ) : null}
                </div>
              ) : null}

              {activeStep.modelMeta ? (
                <section className="obs-inspector-section">
                  <h3>
                    <Cpu className="size-3.5" aria-hidden="true" />
                    关联模型调用
                  </h3>
                  <div className="obs-model-meta-grid obs-mono">
                    <div>
                      <small>模型 / 厂商</small>
                      <b>
                        {activeStep.modelMeta.model} · {activeStep.modelMeta.provider}
                      </b>
                    </div>
                    <div>
                      <small>任务阶段</small>
                      <b>{activeStep.modelMeta.taskKey}</b>
                    </div>
                    <div>
                      <small>输入 / 输出 Token</small>
                      <b>
                        {formatNum(activeStep.modelMeta.tokensIn)} /{' '}
                        {formatNum(activeStep.modelMeta.tokensOut)}
                      </b>
                    </div>
                    <div>
                      <small>缓存 / 思考 Token</small>
                      <b>
                        {formatNum(activeStep.modelMeta.tokensCached)} /{' '}
                        {formatNum(activeStep.modelMeta.tokensReasoning)}
                      </b>
                    </div>
                    <div>
                      <small>模型耗时</small>
                      <b>{formatRunDuration(activeStep.modelMeta.latencyMs)}</b>
                    </div>
                  </div>
                </section>
              ) : null}

              {activeStep.truncated ? (
                <p className="obs-banner-warn" role="status">
                  <AlertTriangle className="size-3.5" aria-hidden="true" />
                  该步骤的参数与回执总大小超过 48KB 预算，已脱敏并截断留存。
                </p>
              ) : null}

              {activeStep.group === 'tool' ? (
                <>
                  {activeToolMeta ? (
                    <p className="obs-tool-desc">
                      {activeToolMeta.description}
                    </p>
                  ) : null}

                  <section className="obs-inspector-section">
                    <h3>调用入参（已脱敏）</h3>
                    {activeStep.args !== undefined ? (
                      <ToolContract
                        schema={activeToolMeta?.inputSchema ?? null}
                        actual={activeStep.args}
                      />
                    ) : (
                      <div className="obs-inspector-fallback">
                        <p>该历史调用未记录原始参数，仅展示摘要：</p>
                        <pre className="obs-trace-pre is-wrap">
                          {activeStep.text || '（无参数摘要）'}
                        </pre>
                      </div>
                    )}
                  </section>

                  <section className="obs-inspector-section">
                    <div className="obs-section-head">
                      <h3>执行回执（已脱敏）</h3>
                      {activeStep.result ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            void handleCopy(`res-${activeStep.seq}`, activeStep.result ?? '')
                          }
                        >
                          {copiedKey === `res-${activeStep.seq}` ? (
                            <Check className="size-3.5" aria-hidden="true" />
                          ) : (
                            <Copy className="size-3.5" aria-hidden="true" />
                          )}
                          {copiedKey === `res-${activeStep.seq}` ? '已复制' : '复制回执'}
                        </Button>
                      ) : null}
                    </div>
                    <pre className="obs-trace-pre is-wrap">
                      {activeStep.result ?? '（无回执内容）'}
                    </pre>
                  </section>
                </>
              ) : (
                <>
                  {activeStep.text ? (
                    <section className="obs-inspector-section">
                      <div className="obs-section-head">
                        <h3>{activeStep.group === 'thinking' ? '思考过程' : '内容正文'}</h3>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            void handleCopy(`txt-${activeStep.seq}`, activeStep.text ?? '')
                          }
                        >
                          {copiedKey === `txt-${activeStep.seq}` ? (
                            <Check className="size-3.5" aria-hidden="true" />
                          ) : (
                            <Copy className="size-3.5" aria-hidden="true" />
                          )}
                          {copiedKey === `txt-${activeStep.seq}` ? '已复制' : '复制正文'}
                        </Button>
                      </div>
                      <pre className="obs-trace-pre is-wrap">{activeStep.text}</pre>
                    </section>
                  ) : null}

                  {activeStep.args !== undefined ? (
                    <section className="obs-inspector-section">
                      <h3>事件载荷</h3>
                      <pre className="obs-trace-pre">
                        {JSON.stringify(activeStep.args, null, 2)}
                      </pre>
                    </section>
                  ) : null}
                </>
              )}
            </>
          )}
        </article>
      </div>
    </section>
  )
}
