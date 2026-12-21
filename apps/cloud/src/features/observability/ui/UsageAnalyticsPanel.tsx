'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Activity,
  ArrowUpRight,
  BarChart3,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  FilterX,
  Gauge,
  RefreshCw,
} from 'lucide-react'
import {
  USAGE_SOURCE_LABELS,
  shanghaiToday,
  shiftDay,
  usageSources,
  type UsageReportResponse,
} from '@trend-suite/contracts'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { routes } from '@/lib/routes'
import { formatCompact, formatMs, formatNum, formatPct, formatTime } from '@/features/lib/format'
import { useRequestSeq } from '@/features/lib/useRequestSeq'
import { BreakdownCard } from './usage/BreakdownCard'
import { DailyStackedChart } from './usage/DailyStackedChart'
import { downloadUsageCsv, fetchUsageReport, type UsageQuery } from '../api'

const ALL = '__all__'
const PAGE_SIZE = 25

const STATUS_LABELS: Record<'succeeded' | 'failed' | 'running', string> = {
  succeeded: '成功',
  failed: '失败',
  running: '进行中',
}

const TASK_FALLBACK_LABELS: Record<string, string> = {
  'content.curriculum': '课程方案起草',
  'content.case_stocks': '案例股清单',
  'content.figure_spec': '图示规格',
  'content.widget_spec': '课件规格',
  'content.section_draft': '节教材起草',
  rubric_review: '节评审',
  'content.section_agent': '节制作 Agent',
  'vision.describe': '素材理解',
  'content.figure_generated': '装饰图生成',
  'student.qa': '学员问答',
}

const QUICK_RANGES = [
  { days: 7, label: '近 7 天' },
  { days: 30, label: '近 30 天' },
  { days: 90, label: '近 90 天' },
] as const

function defaultRange(days = 30): { from: string; to: string } {
  const to = shanghaiToday()
  return { from: shiftDay(to, -(days - 1)), to }
}

export function UsageAnalyticsPanel({ isProducer = false }: { isProducer?: boolean }) {
  const initial = useMemo(() => defaultRange(30), [])
  const [query, setQuery] = useState<UsageQuery>({
    from: initial.from,
    to: initial.to,
    page: 1,
    pageSize: PAGE_SIZE,
  })
  const [report, setReport] = useState<UsageReportResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)
  const requestSeq = useRequestSeq()

  const load = useCallback(async (q: UsageQuery) => {
    const seq = requestSeq.next()
    setError(null)
    setRefreshing(true)
    try {
      const data = await fetchUsageReport(q)
      if (!requestSeq.isLatest(seq)) return
      setReport(data)
    } catch (err) {
      if (!requestSeq.isLatest(seq)) return
      setError(err instanceof Error ? err.message : '加载运行统计失败')
    } finally {
      if (requestSeq.isLatest(seq)) {
        setLoading(false)
        setRefreshing(false)
      }
    }
  }, [requestSeq])

  useEffect(() => {
    void load(query)
  }, [load, query])

  const updateFilter = useCallback((patch: Partial<UsageQuery>) => {
    setQuery((prev) => ({ ...prev, ...patch, page: 1 }))
  }, [])

  const applyQuickDays = useCallback((days: number) => {
    const next = defaultRange(days)
    setQuery((prev) => ({ ...prev, from: next.from, to: next.to, page: 1 }))
  }, [])

  const resetFilters = useCallback(() => {
    const next = defaultRange(30)
    setQuery({ from: next.from, to: next.to, page: 1, pageSize: PAGE_SIZE })
  }, [])

  const hasExtraFilter = Boolean(
    query.courseId ||
      query.taskKey ||
      query.model ||
      query.source ||
      query.status ||
      query.from !== initial.from ||
      query.to !== initial.to,
  )

  const activeQuickDays = useMemo(() => {
    const today = shanghaiToday()
    if (query.to !== today) return null
    for (const item of QUICK_RANGES) {
      if (query.from === shiftDay(today, -(item.days - 1))) return item.days
    }
    return null
  }, [query.from, query.to])

  const taskLabelMap = useMemo(() => {
    const map = new Map<string, string>(Object.entries(TASK_FALLBACK_LABELS))
    for (const row of report?.byTask ?? []) {
      map.set(row.key, row.label)
    }
    return map
  }, [report?.byTask])

  const handleExport = useCallback(async () => {
    setExporting(true)
    setExportError(null)
    try {
      await downloadUsageCsv(query)
    } catch (err) {
      setExportError(err instanceof Error ? err.message : '导出失败')
    } finally {
      setExporting(false)
    }
  }, [query])

  const summary = report?.summary
  const totalPages = report ? Math.max(1, Math.ceil(report.total / report.pageSize)) : 1
  const budgetPct =
    summary && summary.dailyBudgetTokens
      ? Math.min(100, Math.round((summary.todayUsedTokens / summary.dailyBudgetTokens) * 100))
      : null
  const budgetTone =
    summary && summary.dailyBudgetTokens
      ? summary.todayUsedTokens >= summary.dailyBudgetTokens
        ? 'is-err'
        : summary.todayUsedTokens >= summary.dailyBudgetTokens * 0.8
          ? 'is-warn'
          : 'is-ok'
      : ''

  return (
    <section className="obs-page">
      <header className="settings-head">
        <div>
          <div className="obs-title-row">
            <h1>运行统计</h1>
            {isProducer ? <Badge variant="secondary">仅统计本人课程</Badge> : null}
          </div>
          <p className="catalog-subtitle">
            以 AI 调用账本为单一真源，按时间、课程、任务阶段与模型分析 Token 消耗、响应延迟与当日预算进度。
          </p>
        </div>
        <div className="obs-head-actions">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loading || refreshing}
            onClick={() => void load(query)}
          >
            <RefreshCw className={refreshing ? 'size-3.5 animate-spin' : 'size-3.5'} aria-hidden="true" />
            刷新
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loading || exporting}
            onClick={() => void handleExport()}
          >
            <Download className="size-3.5" aria-hidden="true" />
            {exporting ? '导出中…' : '导出 CSV'}
          </Button>
        </div>
      </header>

      {exportError ? (
        <p className="obs-banner-err" role="alert">
          {exportError}
        </p>
      ) : null}

      <div className="obs-filter-bar" aria-label="统计筛选">
        <div className="obs-quick-group" role="group" aria-label="快捷时间区间">
          {QUICK_RANGES.map((item) => (
            <button
              key={item.days}
              type="button"
              className={activeQuickDays === item.days ? 'obs-quick-btn is-on' : 'obs-quick-btn'}
              aria-pressed={activeQuickDays === item.days}
              onClick={() => applyQuickDays(item.days)}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="obs-date-pair">
          <Input
            type="date"
            aria-label="开始日期"
            className="h-8 w-[142px] text-xs"
            value={query.from ?? ''}
            max={query.to ?? shanghaiToday()}
            onChange={(event) => updateFilter({ from: event.target.value || undefined })}
          />
          <span className="obs-date-sep" aria-hidden="true">
            至
          </span>
          <Input
            type="date"
            aria-label="结束日期"
            className="h-8 w-[142px] text-xs"
            value={query.to ?? ''}
            min={query.from}
            max={shanghaiToday()}
            onChange={(event) => updateFilter({ to: event.target.value || undefined })}
          />
        </div>

        <Select
          value={query.courseId ?? ALL}
          onValueChange={(value) => updateFilter({ courseId: value === ALL ? undefined : value })}
        >
          <SelectTrigger className="h-8 w-[176px] text-xs" aria-label="按课程筛选">
            <SelectValue placeholder="全部课程" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>全部课程</SelectItem>
            {(report?.filters.courses ?? []).map((course) => (
              <SelectItem key={course.courseId} value={course.courseId}>
                {course.courseTitle}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={query.taskKey ?? ALL}
          onValueChange={(value) => updateFilter({ taskKey: value === ALL ? undefined : value })}
        >
          <SelectTrigger className="h-8 w-[164px] text-xs" aria-label="按任务阶段筛选">
            <SelectValue placeholder="全部任务阶段" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>全部任务阶段</SelectItem>
            {(report?.filters.taskKeys ?? []).map((taskKey) => (
              <SelectItem key={taskKey} value={taskKey}>
                {taskLabelMap.get(taskKey) ?? taskKey}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={query.model ?? ALL}
          onValueChange={(value) => updateFilter({ model: value === ALL ? undefined : value })}
        >
          <SelectTrigger className="h-8 w-[168px] text-xs" aria-label="按模型筛选">
            <SelectValue placeholder="全部模型" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>全部模型</SelectItem>
            {(report?.filters.models ?? []).map((model) => (
              <SelectItem key={model} value={model}>
                {model}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={query.source ?? ALL}
          onValueChange={(value) =>
            updateFilter({
              source: value === ALL ? undefined : (value as (typeof usageSources)[number]),
            })
          }
        >
          <SelectTrigger className="h-8 w-[124px] text-xs" aria-label="按来源筛选">
            <SelectValue placeholder="全部来源" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>全部来源</SelectItem>
            {usageSources.map((source) => (
              <SelectItem key={source} value={source}>
                {USAGE_SOURCE_LABELS[source]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={query.status ?? ALL}
          onValueChange={(value) =>
            updateFilter({
              status: value === ALL ? undefined : (value as 'running' | 'succeeded' | 'failed'),
            })
          }
        >
          <SelectTrigger className="h-8 w-[112px] text-xs" aria-label="按状态筛选">
            <SelectValue placeholder="全部状态" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>全部状态</SelectItem>
            <SelectItem value="succeeded">成功</SelectItem>
            <SelectItem value="failed">失败</SelectItem>
            <SelectItem value="running">进行中</SelectItem>
          </SelectContent>
        </Select>

        {hasExtraFilter ? (
          <Button type="button" variant="ghost" size="sm" className="h-8 text-xs" onClick={resetFilters}>
            <FilterX className="size-3.5" aria-hidden="true" />
            重置筛选
          </Button>
        ) : null}
      </div>

      {loading ? (
        <div className="obs-stack">
          <div className="obs-kpi-grid">
            <Skeleton className="h-[118px]" />
            <Skeleton className="h-[118px]" />
            <Skeleton className="h-[118px]" />
            <Skeleton className="h-[118px]" />
          </div>
          <Skeleton className="h-[260px]" />
          <div className="obs-two-col">
            <Skeleton className="h-[240px]" />
            <Skeleton className="h-[240px]" />
          </div>
          <Skeleton className="h-[300px]" />
        </div>
      ) : error && !report ? (
        <div className="settings-empty" role="alert">
          <h4>无法读取运行统计</h4>
          <p className="mt-1 text-xs">{error}</p>
          <Button type="button" variant="outline" size="sm" className="mt-3" onClick={() => void load(query)}>
            <RefreshCw className="size-3.5" aria-hidden="true" />
            重新加载
          </Button>
        </div>
      ) : report && summary ? (
        <div className={refreshing ? 'obs-stack is-refreshing' : 'obs-stack'}>
          {error ? (
            <p className="obs-banner-err" role="alert">
              刷新失败：{error}
            </p>
          ) : null}

          <div className="obs-kpi-grid">
            <article className="obs-kpi">
              <div className="obs-kpi-head">
                <span>总 Token 消耗</span>
                <BarChart3 className="size-4" aria-hidden="true" />
              </div>
              <strong className="obs-kpi-val">{formatNum(summary.totalTokens)}</strong>
              <p className="obs-kpi-sub">
                输入 {formatNum(summary.tokensIn)} · 输出 {formatNum(summary.tokensOut)}
              </p>
              <p className="obs-kpi-sub">
                缓存命中 {formatNum(summary.tokensCached)} · 思考 {formatNum(summary.tokensReasoning)}
              </p>
            </article>

            <article className="obs-kpi">
              <div className="obs-kpi-head">
                <span>调用次数与成功率</span>
                <Activity className="size-4" aria-hidden="true" />
              </div>
              <strong className="obs-kpi-val">{formatNum(summary.totalCalls)}</strong>
              <p className="obs-kpi-sub">
                成功率 {formatPct(summary.succeededCalls, summary.totalCalls)}（成功{' '}
                {formatNum(summary.succeededCalls)}）
              </p>
              <p className="obs-kpi-sub">
                {summary.failedCalls > 0 ? (
                  <span className="obs-err-text">失败 {formatNum(summary.failedCalls)} 次</span>
                ) : (
                  '无失败记录'
                )}
              </p>
            </article>

            <article className="obs-kpi">
              <div className="obs-kpi-head">
                <span>响应延迟与多模态</span>
                <Clock className="size-4" aria-hidden="true" />
              </div>
              <strong className="obs-kpi-val">
                {formatMs(summary.p50LatencyMs)}
                <small>P50</small>
              </strong>
              <p className="obs-kpi-sub">P95 延迟 {formatMs(summary.p95LatencyMs)}</p>
              <p className="obs-kpi-sub">
                图片 {formatNum(summary.imageCount)} 张 · ASR {formatNum(summary.asrCalls)} 次
              </p>
            </article>

            <article className="obs-kpi">
              <div className="obs-kpi-head">
                <span>当日生产预算</span>
                <Gauge className="size-4" aria-hidden="true" />
              </div>
              {summary.dailyBudgetTokens ? (
                <>
                  <strong className={`obs-kpi-val ${budgetTone}`}>
                    {Math.round((summary.todayUsedTokens / summary.dailyBudgetTokens) * 100)}%
                  </strong>
                  <div className="obs-budget-track" aria-hidden="true">
                    <div className={`obs-budget-fill ${budgetTone}`} style={{ width: `${budgetPct ?? 0}%` }} />
                  </div>
                  <p className="obs-kpi-sub">
                    {formatNum(summary.todayUsedTokens)} / {formatNum(summary.dailyBudgetTokens)} Token
                  </p>
                </>
              ) : (
                <>
                  <strong className="obs-kpi-val is-muted">未设上限</strong>
                  <p className="obs-kpi-sub">今日生产已用 {formatNum(summary.todayUsedTokens)} Token</p>
                  <p className="obs-kpi-sub">通过 AI_TOKEN_BUDGET_DAILY 配置</p>
                </>
              )}
            </article>
          </div>

          <DailyStackedChart daily={report.daily} />

          <div className="obs-two-col">
            <BreakdownCard
              title="按模型消耗占比"
              emptyText="区间内无模型调用"
              rows={report.byModel}
              activeKey={query.model}
              onSelect={(key) => updateFilter({ model: query.model === key || key === '—' ? undefined : key })}
            />
            <BreakdownCard
              title="按任务阶段消耗占比"
              emptyText="区间内无任务调用"
              rows={report.byTask}
              activeKey={query.taskKey}
              onSelect={(key) => updateFilter({ taskKey: query.taskKey === key ? undefined : key })}
            />
          </div>

          {report.bySource.length > 0 ? (
            <section className="obs-card" aria-label="按来源拆解">
              <div className="obs-card-head">
                <div className="obs-card-title">
                  <h3>按调用来源拆解</h3>
                  <small>点击来源可快速筛选</small>
                </div>
              </div>
              <div className="obs-source-grid">
                {report.bySource.map((row) => {
                  const isSelected = query.source === row.key
                  return (
                    <button
                      key={row.key}
                      type="button"
                      className={isSelected ? 'obs-source-chip is-selected' : 'obs-source-chip'}
                      aria-pressed={isSelected}
                      onClick={() =>
                        updateFilter({
                          source:
                            query.source === row.key
                              ? undefined
                              : (row.key as (typeof usageSources)[number]),
                        })
                      }
                    >
                      <span className="obs-source-top">
                        <strong>{row.label}</strong>
                        <small>{formatPct(row.totalTokens, summary.totalTokens)}</small>
                      </span>
                      <span className="obs-source-num">{formatNum(row.totalTokens)} Token</span>
                      <span className="obs-source-meta">
                        {formatNum(row.calls)} 次调用
                        {row.failedCalls > 0 ? ` · 失败 ${row.failedCalls}` : ''}
                      </span>
                    </button>
                  )
                })}
              </div>
            </section>
          ) : null}

          <section className="obs-card" aria-label="按课程消耗排行">
            <div className="obs-card-head">
              <div className="obs-card-title">
                <h3>按课程消耗排行</h3>
                <small>点击课程名称可聚焦该课统计</small>
              </div>
            </div>
            {report.byCourse.length === 0 ? (
              <div className="obs-inline-empty">当前筛选区间内暂无归属到课程的调用</div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>课程</TableHead>
                    <TableHead className="text-right">调用次数</TableHead>
                    <TableHead className="text-right">输入 Token</TableHead>
                    <TableHead className="text-right">输出 Token</TableHead>
                    <TableHead className="text-right">总 Token</TableHead>
                    <TableHead className="text-right">失败</TableHead>
                    <TableHead className="text-right">运行诊断</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {report.byCourse.map((row) => {
                    const isSelected = query.courseId === row.courseId
                    return (
                      <TableRow key={row.courseId}>
                        <TableCell>
                          <button
                            type="button"
                            className={isSelected ? 'obs-course-btn is-selected' : 'obs-course-btn'}
                            onClick={() =>
                              updateFilter({ courseId: isSelected ? undefined : row.courseId })
                            }
                          >
                            <span>{row.courseTitle}</span>
                            {isSelected ? <Badge variant="secondary">已筛选</Badge> : null}
                          </button>
                        </TableCell>
                        <TableCell className="obs-mono text-right">{formatNum(row.calls)}</TableCell>
                        <TableCell className="obs-mono text-right">{formatNum(row.tokensIn)}</TableCell>
                        <TableCell className="obs-mono text-right">{formatNum(row.tokensOut)}</TableCell>
                        <TableCell className="obs-mono text-right font-semibold">
                          {formatNum(row.totalTokens)}
                        </TableCell>
                        <TableCell className="obs-mono text-right">
                          {row.failedCalls > 0 ? (
                            <span className="obs-err-text">{formatNum(row.failedCalls)}</span>
                          ) : (
                            '0'
                          )}
                        </TableCell>
                        <TableCell className="text-right">
                          <Link
                            href={`${routes.opsRuns}?courseId=${encodeURIComponent(row.courseId)}`}
                            className="obs-inline-link"
                          >
                            查看运行
                            <ArrowUpRight className="size-3.5" aria-hidden="true" />
                          </Link>
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            )}
          </section>

          <section className="obs-card" aria-label="调用明细台账">
            <div className="obs-card-head">
              <div className="obs-card-title">
                <h3>调用明细台账</h3>
                <small>
                  共 {formatNum(report.total)} 条记录，当前第 {report.page} / {totalPages} 页
                </small>
              </div>
            </div>

            {report.items.length === 0 ? (
              <div className="obs-inline-empty">没有符合当前筛选条件的调用记录</div>
            ) : (
              <>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>时间</TableHead>
                      <TableHead>课程 / 来源</TableHead>
                      <TableHead>任务阶段</TableHead>
                      <TableHead>模型</TableHead>
                      <TableHead className="text-right">输入 / 输出</TableHead>
                      <TableHead className="text-right">缓存 / 思考</TableHead>
                      <TableHead className="text-right">耗时</TableHead>
                      <TableHead>状态</TableHead>
                      <TableHead className="text-right">运行轨迹</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {report.items.map((item) => (
                      <TableRow key={item.id}>
                        <TableCell className="obs-mono text-xs text-mut">
                          {formatTime(item.createdAt)}
                        </TableCell>
                        <TableCell>
                          <div className="obs-cell-stack">
                            <span className="obs-cell-main">
                              {item.courseTitle ?? USAGE_SOURCE_LABELS[item.source]}
                            </span>
                            <small className="obs-cell-sub">
                              {USAGE_SOURCE_LABELS[item.source]}
                              {item.actorName ? ` · ${item.actorName}` : ''}
                            </small>
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="obs-cell-stack">
                            <span className="obs-cell-main">
                              {taskLabelMap.get(item.taskKey) ?? item.taskKey}
                            </span>
                            <code className="obs-cell-code">{item.taskKey}</code>
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="obs-cell-stack">
                            <span className="obs-mono text-xs">{item.model}</span>
                            <small className="obs-cell-sub">{item.provider}</small>
                          </div>
                        </TableCell>
                        <TableCell className="obs-mono text-right text-xs">
                          {formatNum(item.tokensIn)} / {formatNum(item.tokensOut)}
                        </TableCell>
                        <TableCell className="obs-mono text-right text-xs text-mut">
                          {item.tokensCached !== null || item.tokensReasoning !== null
                            ? `${formatNum(item.tokensCached ?? 0)} / ${formatNum(item.tokensReasoning ?? 0)}`
                            : '—'}
                        </TableCell>
                        <TableCell className="obs-mono text-right text-xs">
                          {formatMs(item.latencyMs)}
                        </TableCell>
                        <TableCell>
                          <span className={`obs-status is-${item.status}`}>
                            {STATUS_LABELS[item.status]}
                          </span>
                        </TableCell>
                        <TableCell className="text-right">
                          {item.agentRunId ? (
                            <Link
                              href={routes.opsRunDetail(item.agentRunId)}
                              className="obs-inline-link"
                              title={`打开运行轨迹 ${item.agentRunId}`}
                            >
                              查看轨迹
                              <ArrowUpRight className="size-3.5" aria-hidden="true" />
                            </Link>
                          ) : (
                            <span className="text-xs text-mut">—</span>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>

                <div className="obs-pagination">
                  <small>
                    显示第 {(report.page - 1) * report.pageSize + 1}–
                    {Math.min(report.page * report.pageSize, report.total)} 条，共{' '}
                    {formatNum(report.total)} 条
                  </small>
                  <div className="obs-page-btns">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={report.page <= 1 || refreshing}
                      onClick={() => setQuery((prev) => ({ ...prev, page: Math.max(1, (prev.page ?? 1) - 1) }))}
                    >
                      <ChevronLeft className="size-3.5" aria-hidden="true" />
                      上一页
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={report.page >= totalPages || refreshing}
                      onClick={() => setQuery((prev) => ({ ...prev, page: (prev.page ?? 1) + 1 }))}
                    >
                      下一页
                      <ChevronRight className="size-3.5" aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              </>
            )}
          </section>
        </div>
      ) : null}
    </section>
  )
}
