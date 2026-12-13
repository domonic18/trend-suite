'use client'

import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Clock,
  Cpu,
  FilterX,
  Layers,
  RefreshCw,
  Wrench,
} from 'lucide-react'
import {
  agentRunLanes,
  agentRunStatuses,
  type AgentRunLane,
  type AgentRunStatus,
  type AgentRunSummaryView,
} from '@trend-suite/contracts'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { routes } from '@/lib/routes'
import { fetchAgentRuns } from '../api'

const ALL = '__all__'
const PAGE_LIMIT = 30

export const RUN_LANE_LABELS: Record<AgentRunLane, string> = {
  plan_chat: '方案对话',
  prod_chat: '制作对话',
  section: '逐节生产',
}

export const RUN_STATUS_LABELS: Record<AgentRunStatus, string> = {
  running: '进行中',
  done: '已完成',
  failed: '失败',
  waiting: '等待处理',
  stopped: '已停止',
}

export function formatRunDuration(ms: number | null): string {
  if (ms === null) return '进行中'
  if (ms < 1000) return `${ms} ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`
  const min = Math.floor(ms / 60_000)
  const sec = Math.round((ms % 60_000) / 1000)
  return `${min}m ${sec}s`
}

export function formatRunTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(date)
}

function formatNum(value: number): string {
  return value.toLocaleString('en-US')
}

function parseLane(raw: string | null): AgentRunLane | undefined {
  if (raw && (agentRunLanes as readonly string[]).includes(raw)) return raw as AgentRunLane
  return undefined
}

function parseStatus(raw: string | null): AgentRunStatus | undefined {
  if (raw && (agentRunStatuses as readonly string[]).includes(raw)) return raw as AgentRunStatus
  return undefined
}

type Filters = {
  courseId?: string | undefined
  lane?: AgentRunLane | undefined
  status?: AgentRunStatus | undefined
}

export function RunsListPanel({ isProducer = false }: { isProducer?: boolean }) {
  const searchParams = useSearchParams()
  const initialCourseId = searchParams.get('courseId') || undefined
  const initialLane = parseLane(searchParams.get('lane'))
  const initialStatus = parseStatus(searchParams.get('status'))

  const [filters, setFilters] = useState<Filters>({
    courseId: initialCourseId,
    lane: initialLane,
    status: initialStatus,
  })
  const [items, setItems] = useState<AgentRunSummaryView[]>([])
  const [courses, setCourses] = useState<Array<{ courseId: string; courseTitle: string }>>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const requestSeq = useRef(0)

  const load = useCallback(async (activeFilters: Filters, cursor?: string) => {
    const seq = ++requestSeq.current
    setError(null)
    if (cursor) setLoadingMore(true)
    else setRefreshing(true)
    try {
      const res = await fetchAgentRuns({
        courseId: activeFilters.courseId,
        lane: activeFilters.lane,
        status: activeFilters.status,
        cursor,
        limit: PAGE_LIMIT,
      })
      if (seq !== requestSeq.current) return
      setItems((prev) => (cursor ? [...prev, ...res.items] : res.items))
      setCourses(res.courses)
      setNextCursor(res.nextCursor)
    } catch (err) {
      if (seq !== requestSeq.current) return
      setError(err instanceof Error ? err.message : '加载运行记录失败')
    } finally {
      if (seq === requestSeq.current) {
        setLoading(false)
        setRefreshing(false)
        setLoadingMore(false)
      }
    }
  }, [])

  useEffect(() => {
    void load(filters)
  }, [load, filters])

  const hasFilter = Boolean(filters.courseId || filters.lane || filters.status)

  return (
    <section className="obs-page">
      <header className="settings-head">
        <div>
          <div className="obs-title-row">
            <h1>运行记录</h1>
            {isProducer ? <Badge variant="secondary">仅查看本人课程</Badge> : null}
          </div>
          <p className="catalog-subtitle">
            按运行轮次聚合方案对话、制作对话与逐节生产过程，点进任意记录查看时间轴、模型 Token 与脱敏工具回执。
          </p>
        </div>
        <div className="obs-head-actions">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loading || refreshing}
            onClick={() => void load(filters)}
          >
            <RefreshCw className={refreshing ? 'size-3.5 animate-spin' : 'size-3.5'} aria-hidden="true" />
            刷新
          </Button>
        </div>
      </header>

      <div className="obs-filter-bar" aria-label="运行记录筛选">
        <Select
          value={filters.courseId ?? ALL}
          onValueChange={(value) =>
            setFilters((prev) => ({ ...prev, courseId: value === ALL ? undefined : value }))
          }
        >
          <SelectTrigger size="sm" aria-label="按课程筛选" className="w-[190px]">
            <SelectValue placeholder="全部课程" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>全部课程</SelectItem>
            {courses.map((c) => (
              <SelectItem key={c.courseId} value={c.courseId}>
                {c.courseTitle}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={filters.lane ?? ALL}
          onValueChange={(value) =>
            setFilters((prev) => ({
              ...prev,
              lane: value === ALL ? undefined : (value as AgentRunLane),
            }))
          }
        >
          <SelectTrigger size="sm" aria-label="按车道筛选" className="w-[140px]">
            <SelectValue placeholder="全部车道" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>全部车道</SelectItem>
            {agentRunLanes.map((lane) => (
              <SelectItem key={lane} value={lane}>
                {RUN_LANE_LABELS[lane]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={filters.status ?? ALL}
          onValueChange={(value) =>
            setFilters((prev) => ({
              ...prev,
              status: value === ALL ? undefined : (value as AgentRunStatus),
            }))
          }
        >
          <SelectTrigger size="sm" aria-label="按状态筛选" className="w-[132px]">
            <SelectValue placeholder="全部状态" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>全部状态</SelectItem>
            {agentRunStatuses.map((status) => (
              <SelectItem key={status} value={status}>
                {RUN_STATUS_LABELS[status]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {hasFilter ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setFilters({})}
          >
            <FilterX className="size-3.5" aria-hidden="true" />
            重置筛选
          </Button>
        ) : null}

        <span className="catalog-count">已加载 {items.length} 次运行</span>
      </div>

      {error ? (
        <div className="obs-card" role="alert">
          <p className="obs-banner-err" style={{ marginBottom: 10 }}>
            {error}
          </p>
          <Button type="button" variant="outline" size="sm" onClick={() => void load(filters)}>
            重试
          </Button>
        </div>
      ) : loading ? (
        <div className="obs-run-list">
          {Array.from({ length: 4 }, (_, idx) => (
            <Skeleton key={idx} className="h-[108px] rounded-xl" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="obs-card">
          <div className="obs-inline-empty">
            {hasFilter
              ? '当前筛选条件下没有匹配的 Agent 运行记录，可放宽筛选条件重试。'
              : '暂无 Agent 运行记录。在课程工作台发起一次对话或逐节生产后，记录会自动出现在这里。'}
          </div>
        </div>
      ) : (
        <div className={refreshing ? 'obs-stack is-refreshing' : 'obs-stack'}>
          <div className="obs-run-list">
            {items.map((run) => {
              const totalTokens = run.totalTokensIn + run.totalTokensOut
              return (
                <Link
                  key={run.runId}
                  href={routes.opsRunDetail(run.runId)}
                  className="obs-run-card"
                >
                  <div className="obs-run-card-top">
                    <div className="obs-run-card-title">
                      <span className={`obs-run-status is-${run.status}`}>
                        <i className="obs-dot" aria-hidden="true" />
                        {RUN_STATUS_LABELS[run.status]}
                      </span>
                      <span className={`obs-lane-pill is-${run.lane}`}>
                        {RUN_LANE_LABELS[run.lane]}
                      </span>
                      <strong>{run.courseTitle}</strong>
                      {run.sectionTitle ? (
                        <span className="obs-run-section">{run.sectionTitle}</span>
                      ) : null}
                    </div>
                    <span className="obs-run-time obs-mono">{formatRunTime(run.startedAt)}</span>
                  </div>

                  {run.summary ? <p className="obs-run-summary">{run.summary}</p> : null}

                  <div className="obs-run-card-foot">
                    <div className="obs-run-metrics">
                      <span title="运行总耗时">
                        <Clock className="size-3.5" aria-hidden="true" />
                        {formatRunDuration(run.durationMs)}
                      </span>
                      <span title="时间轴步骤数">
                        <Layers className="size-3.5" aria-hidden="true" />
                        {run.stepCount} 步
                      </span>
                      <span title="工具调用次数">
                        <Wrench className="size-3.5" aria-hidden="true" />
                        {run.toolCallCount} 次工具
                      </span>
                      <span title="模型调用与累计 Token">
                        <Cpu className="size-3.5" aria-hidden="true" />
                        {run.modelCallCount} 次模型
                        {totalTokens > 0 ? ` · ${formatNum(totalTokens)} Token` : ''}
                      </span>
                      {run.errorCount > 0 ? (
                        <span className="obs-err-text" title="异常步骤数">
                          <AlertTriangle className="size-3.5" aria-hidden="true" />
                          {run.errorCount} 处异常
                        </span>
                      ) : null}
                      <code className="obs-run-id">{run.runId}</code>
                    </div>
                    <span className="obs-run-go">
                      <Activity className="size-3.5" aria-hidden="true" />
                      诊断详情
                      <ArrowRight className="size-3.5" aria-hidden="true" />
                    </span>
                  </div>
                </Link>
              )
            })}
          </div>

          {nextCursor ? (
            <div className="obs-run-more">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={loadingMore}
                onClick={() => void load(filters, nextCursor)}
              >
                {loadingMore ? '加载中…' : '加载更多运行记录'}
              </Button>
            </div>
          ) : null}
        </div>
      )}
    </section>
  )
}
