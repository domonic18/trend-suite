'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  type DslBlock,
  type DslAlign,
  type EditRevisionKind,
  type FigureView,
  type MarketPeriod,
  type SectionContentView,
  type SectionQuotesView,
} from '@trend-suite/contracts'
import { parseAlignLine } from '@trend-suite/dsl'
import { getSectionQuotes } from '@/features/courseware/api'
import { ApiError } from '@/features/lib/http'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { editCaseStock, listCourseFigures, patchFigureBlock, syncSectionQuotes, uploadFigure } from '../../api'

/**
 * 检查器（教师端需求 T17；arch/06 §2.0）：钉在预览页右栏，随选中对象切换——
 * 文本段给元素 / 来源素材 / 保护提示；图示给素材库（跨节选图 = 复制进本节）、
 * 上传即替换、删图、回退上一次换图；回放块给案例股代码 / 周期 / 起始时间与行情状态，
 * 「保存并重读」走服务端复检 + 重证断言。正文有未保存改动时服务端专用操作先等保存。
 */

export type EditTarget = { kind: 'prose' | 'figure' | 'replay'; line: number }

export const REVISION_LABEL: Record<EditRevisionKind, string> = {
  body: '正文',
  figure_replace: '换图',
  figure_remove: '删图',
  figure_upload: '上传图',
  kline: 'K 线',
  revert: '回退',
}

const FIGURE_KIND_LABEL: Record<FigureView['kind'], string> = {
  keyframe: '关键帧',
  diagram: '示意图',
  svg: '矢量图',
  generated: '装饰图',
  uploaded: '上传图',
}

const ALIGN_LABEL: Record<DslAlign, string> = { left: '左对齐', center: '居中', right: '右对齐' }
const UPLOAD_MAX = 5 * 1024 * 1024

const errText = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback)

const mmss = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor((ms % 60_000) / 1000)).padStart(2, '0')}`

export const when = (iso: string) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="ins-sec">
      <h4>{title}</h4>
      {children}
    </section>
  )
}

function Fail({ text }: { text: string }) {
  return (
    <Alert variant="destructive" className="mt-2">
      <AlertDescription>{text}</AlertDescription>
    </Alert>
  )
}

export function Inspector({
  courseId,
  content,
  target,
  segmentText,
  block,
  busy,
  canUndoReplace,
  onUndoReplace,
  onDone,
}: {
  courseId: string
  content: SectionContentView
  target: EditTarget | null
  segmentText: string | null
  block: DslBlock | null
  /** 正文有未保存改动：换图 / K 线等专用操作等保存或撤销后再做（它们按库内正文定位）。 */
  busy: boolean
  canUndoReplace: boolean
  onUndoReplace: () => void
  onDone: (message?: string) => void
}) {
  if (!target) {
    return (
      <div className="ins-empty">
        <b>检查器</b>
        <p>点正文段落原位改措辞与样式；点图示角标换图 / 上传 / 删除；点「K 线」角标调代码、周期与起始时间。</p>
        <p>事实段（带证据锚）只放行措辞与样式；容器块不可手改。</p>
      </div>
    )
  }
  if (busy) {
    return <div className="ins-empty">正文有未保存的改动——先在顶栏保存或撤销，再换图 / 调 K 线。</div>
  }
  if (target.kind === 'prose') {
    return segmentText === null ? null : <ProseInfo content={content} text={segmentText} />
  }
  if (!block) return null
  if (target.kind === 'figure') {
    return (
      <FigurePanel
        key={`figure-${block.line}`}
        courseId={courseId}
        content={content}
        block={block}
        canUndoReplace={canUndoReplace}
        onUndoReplace={onUndoReplace}
        onDone={onDone}
      />
    )
  }
  return <KlinePanel key={`replay-${block.line}`} courseId={courseId} content={content} block={block} onDone={onDone} />
}

// ---------------------------------------------------------------- 文本段

function ProseInfo({ content, text }: { content: SectionContentView; text: string }) {
  const first = text.split('\n')[0]?.trim() ?? ''
  const heading = /^(#{1,4})\s+/.exec(first)
  const element = heading
    ? `${heading[1]!.length} 级标题`
    : /^(?:[-*]\s+|\d+[.)]\s+)/.test(first)
      ? '列表'
      : first.includes('|')
        ? '表格'
        : first.startsWith('>')
          ? '引用'
          : '段落'
  const unitIds = [...text.matchAll(/\[\[unit:([^\|\]\s]+)\|/g)].map((match) => match[1]!)
  const stockCodes = [...text.matchAll(/\[\[stock:(\d{6})\|/g)].map((match) => match[1]!)
  const spans = [...text.matchAll(/\[([^\[\]\n]*)\]\{([^{}\n]*)\}/g)]
  const align = parseAlignLine(text.split('\n')[0] ?? '')
  return (
    <div className="ins-panel">
      <Section title={`文本 · ${element}`}>
        <p className="ins-tip">
          {spans.length > 0 ? `${spans.length} 处样式标记` : '无样式标记'}
          {align ? ` · ${ALIGN_LABEL[align]}` : ''}
        </p>
      </Section>
      {unitIds.length > 0 ? (
        <Section title="来源素材">
          <p className="ins-fact">事实段 · 锚保护：证据锚与段内数字不可改，删锚只能走生产回灌。</p>
          <ul className="ins-units">
            {unitIds.map((id) => {
              const unit = content.units.find((item) => item.id === id)
              return (
                <li key={id}>
                  <b className="mono">{unit ? mmss(unit.startMs) : id}</b>
                  <span>{unit?.text ?? '不在本节引用清单内'}</span>
                </li>
              )
            })}
          </ul>
        </Section>
      ) : (
        <Section title="来源素材">
          <p className="ins-tip">无锚段落：措辞与样式可自由修改。</p>
        </Section>
      )}
      {stockCodes.length > 0 ? (
        <Section title="引用案例股">
          <ul className="ins-units">
            {stockCodes.map((code) => (
              <li key={code}>
                <b className="mono">{code}</b>
                <span>{content.caseStocks.find((stock) => stock.code === code)?.name ?? '不在本节案例股清单内'}</span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </div>
  )
}

// ---------------------------------------------------------------- 图示块

function FigurePanel({
  courseId,
  content,
  block,
  canUndoReplace,
  onUndoReplace,
  onDone,
}: {
  courseId: string
  content: SectionContentView
  block: DslBlock
  canUndoReplace: boolean
  onUndoReplace: () => void
  onDone: (message?: string) => void
}) {
  const figureId = block.attrs.figureId ?? ''
  const current = content.figures.find((figure) => figure.id === figureId) ?? null
  const [library, setLibrary] = useState<FigureView[] | null>(null)
  const [search, setSearch] = useState('')
  const [working, setWorking] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    let stale = false
    listCourseFigures(courseId)
      .then((result) => {
        if (!stale) setLibrary(result.figures)
      })
      .catch((err) => {
        if (!stale) setError(errText(err, '图示库加载失败'))
      })
    return () => {
      stale = true
    }
  }, [courseId])

  const run = async (label: string, fn: () => Promise<string | undefined>) => {
    setWorking(true)
    setError(null)
    try {
      onDone((await fn()) ?? label)
    } catch (err) {
      setError(errText(err, `${label}失败`))
      setWorking(false)
    }
  }
  const replace = (figure: FigureView) =>
    run('已换图', async () => {
      await patchFigureBlock(courseId, content.sectionId, {
        line: block.line,
        baseHash: content.bodyHash!,
        action: { type: 'replace', figureId: figure.id },
      })
      return `已换图：「${figure.caption}」${figure.sectionId !== content.sectionId ? '（复制进本节）' : ''}`
    })
  const upload = (file: File) => {
    if (file.size > UPLOAD_MAX) {
      setError('图片不能超过 5MB')
      return
    }
    void run('已上传并替换', async () => {
      const uploaded = await uploadFigure(courseId, content.sectionId, file)
      await patchFigureBlock(courseId, content.sectionId, {
        line: block.line,
        baseHash: content.bodyHash!,
        action: { type: 'replace', figureId: uploaded.figure.id },
      })
      return `已上传「${uploaded.figure.caption}」并替换本图`
    })
  }

  const keyword = search.trim()
  const candidates = (library ?? [])
    .filter((figure) => figure.id !== figureId)
    .filter(
      (figure) =>
        !keyword || figure.caption.includes(keyword) || FIGURE_KIND_LABEL[figure.kind].includes(keyword),
    )
    .slice(0, 60)

  return (
    <div className="ins-panel">
      <Section title="图示">
        {current ? (
          <div className="ins-current">
            {current.svg ? (
              <span className="lib-thumb" dangerouslySetInnerHTML={{ __html: current.svg }} />
            ) : current.url ? (
              <img src={current.url} alt={current.caption} />
            ) : (
              <span className="lib-empty">无图</span>
            )}
            <div>
              <b>{current.caption}</b>
              <span className="meta">
                {FIGURE_KIND_LABEL[current.kind]} · 节 {current.sectionId}
              </span>
            </div>
          </div>
        ) : (
          <Fail text={`图示 ${figureId || '（无）'} 不在本节图示集内——从下方素材库或上传选一张替换。`} />
        )}
      </Section>
      <Section title="上传替换">
        <div
          className={`up-zone${dragging ? ' over' : ''}`}
          role="button"
          tabIndex={0}
          onClick={() => fileInput.current?.click()}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') fileInput.current?.click()
          }}
          onDragOver={(event) => {
            event.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault()
            setDragging(false)
            const file = event.dataTransfer.files?.[0]
            if (file) upload(file)
          }}
        >
          拖入或点击上传 PNG / JPG / WEBP（≤5MB），上传后直接替换本图
          <input
            ref={fileInput}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0]
              if (file) upload(file)
              event.target.value = ''
            }}
          />
        </div>
      </Section>
      <Section title="素材库（全课程）">
        <Input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="按图注 / 类型筛选"
          aria-label="筛选图示"
          className="h-7 text-xs"
        />
        {library === null ? (
          <p className="ins-tip">加载中…</p>
        ) : candidates.length === 0 ? (
          <p className="ins-tip">没有可选的图示。</p>
        ) : (
          <div className="lib-grid">
            {candidates.map((figure) => (
              <button
                key={figure.id}
                type="button"
                className="lib-c"
                disabled={working}
                title={`${figure.caption} · ${FIGURE_KIND_LABEL[figure.kind]} · 节 ${figure.sectionId}`}
                onClick={() => void replace(figure)}
              >
                {figure.svg ? (
                  <span className="lib-thumb" dangerouslySetInnerHTML={{ __html: figure.svg }} />
                ) : figure.url ? (
                  <img src={figure.url} alt="" loading="lazy" />
                ) : (
                  <span className="lib-empty">无图</span>
                )}
                <span className="lib-cap">{figure.caption}</span>
              </button>
            ))}
          </div>
        )}
      </Section>
      <div className="ins-actions">
        {canUndoReplace ? (
          <Button size="xs" variant="outline" disabled={working} onClick={onUndoReplace}>
            回退上一次换图
          </Button>
        ) : null}
        <Button size="xs" variant="destructive" disabled={working} onClick={() => setConfirmDelete(true)}>
          删除本图
        </Button>
      </div>
      {error ? <Fail text={error} /> : null}
      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除这段图示？</AlertDialogTitle>
            <AlertDialogDescription>
              正文里的图示块会移除（修订留痕，可从历史回退）；图片本身仍留在图示库。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              onClick={() =>
                void run('已删除图示', async () => {
                  await patchFigureBlock(courseId, content.sectionId, {
                    line: block.line,
                    baseHash: content.bodyHash!,
                    action: { type: 'remove' },
                  })
                  return '已删除图示'
                })
              }
            >
              删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

// ---------------------------------------------------------------- 回放块（K 线）

const STATUS_LABEL = { ok: '行情齐全', partial: '部分覆盖', unavailable: '行情源不可用' } as const

function KlinePanel({
  courseId,
  content,
  block,
  onDone,
}: {
  courseId: string
  content: SectionContentView
  block: DslBlock
  onDone: (message?: string) => void
}) {
  const code = block.attrs.code ?? ''
  const stock = content.caseStocks.find((item) => item.code === code) ?? null
  const [nextCode, setNextCode] = useState(stock?.code ?? code)
  const [period, setPeriod] = useState<MarketPeriod>(stock?.period ?? '1d')
  const [windowStart, setWindowStart] = useState(stock?.windowStart ?? '')
  const [quotes, setQuotes] = useState<SectionQuotesView | null>(null)
  const [syncing, setSyncing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let stale = false
    getSectionQuotes(courseId, content.sectionId)
      .then((value) => {
        if (!stale) setQuotes(value)
      })
      .catch(() => undefined)
    return () => {
      stale = true
    }
  }, [courseId, content.sectionId, content.bodyHash])

  if (!stock) {
    return (
      <div className="ins-panel">
        <Section title="K 线">
          <Fail text={`回放代码 ${code || '（无）'} 不在本节案例股清单内，无法在此编辑属性。`} />
        </Section>
      </div>
    )
  }

  const current = quotes?.stocks.find((item) => item.code === stock.code) ?? null
  const patch: Record<string, string> = {}
  if (nextCode !== stock.code) patch.code = nextCode
  if (period !== stock.period) patch.period = period
  if (windowStart !== stock.windowStart) patch.windowStart = windowStart
  const valid = /^\d{6}$/.test(nextCode) && /^\d{4}-\d{2}-\d{2}$/.test(windowStart)

  const save = async () => {
    setSaving(true)
    setError(null)
    try {
      const result = await editCaseStock(courseId, content.sectionId, {
        baseHash: content.bodyHash!,
        stockId: stock.id,
        patch,
        fetch: true,
      })
      setQuotes(result.quotes)
      onDone(result.warnings.length > 0 ? `已更新：${result.warnings.join('；')}` : `已更新为 ${nextCode} · ${period} · ${windowStart} 起`)
    } catch (err) {
      setError(errText(err, '保存失败'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="ins-panel">
      <Section title="K 线 · 案例股">
        <label className="ins-field">
          <span>代码</span>
          <Input
            value={nextCode}
            onChange={(event) => setNextCode(event.target.value.trim())}
            inputMode="numeric"
            maxLength={6}
            className="h-7 text-xs mono"
            aria-label="股票代码"
          />
        </label>
        <div className="ins-field">
          <span>周期</span>
          <div className="ins-seg" role="group" aria-label="周期">
            {(['1d', '1w'] as const).map((value) => (
              <button
                key={value}
                type="button"
                className={period === value ? 'on' : ''}
                onClick={() => setPeriod(value)}
              >
                {value === '1d' ? '日线' : '周线'}
              </button>
            ))}
          </div>
        </div>
        <label className="ins-field">
          <span>起始时间</span>
          <Input
            type="date"
            value={windowStart}
            onChange={(event) => setWindowStart(event.target.value)}
            className="h-7 text-xs mono"
            aria-label="起始时间"
          />
        </label>
        <p className={`ins-status ${current?.marketStatus ?? 'unknown'}`}>
          {current
            ? `${STATUS_LABEL[current.marketStatus]} · ${current.bars.length} 根${current.lastSyncedAt ? ` · ${when(current.lastSyncedAt)} 同步` : ''}`
            : quotes
              ? '本节行情里没有这只股票'
              : '行情状态读取中…'}
        </p>
        <p className="ins-tip">改代码会同步改写正文引用与回放课件，并按新行情重新证明断言；证明不过会整体回滚。</p>
      </Section>
      <div className="ins-actions">
        <Button
          size="xs"
          variant="outline"
          disabled={syncing || saving}
          onClick={() => {
            setSyncing(true)
            setError(null)
            void syncSectionQuotes(courseId, content.sectionId)
              .then((result) => setQuotes(result.quotes))
              .catch((err) => setError(errText(err, '行情同步失败')))
              .finally(() => setSyncing(false))
          }}
        >
          {syncing ? '采集中…' : '去采集'}
        </Button>
        <Button size="xs" disabled={saving || syncing || Object.keys(patch).length === 0 || !valid} onClick={() => void save()}>
          {saving ? '重读中…' : '保存并重读'}
        </Button>
      </div>
      {error ? <Fail text={error} /> : null}
    </div>
  )
}
