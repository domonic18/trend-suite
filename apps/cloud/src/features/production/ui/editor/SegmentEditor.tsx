'use client'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  DSL_ALIGNS,
  DSL_SPAN_COLORS,
  DSL_SPAN_SIZES,
  DSL_VERSION,
  type DslAlign,
  type DslSpanColor,
  type DslSpanSize,
  type SectionContentView,
} from '@trend-suite/contracts'
import { ProsePreview } from '@/features/courseware/ui/DslRenderer'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { alignable, alignOf, applyMark, selectionState, toggleAlign, type Mark } from './pure/marks'
import { segmentEditsOf } from './pure/segments'

/**
 * 段落原位源码编辑框（教师端需求 T17；arch/06 §2.0）：选中散文段后原位替换，
 * 工具条对选区包样式标记（粗 / 斜 / 下划线 / 四色 / 字号 / 对齐 / 清除），
 * 下方实时预览所见即所得；带锚段落的保护规则在编辑时就地提示，服务端保存时再守一次。
 */

const COLOR_LABEL: Record<DslSpanColor, string> = { ink: '墨色', blue: '蓝色', green: '绿色', orange: '橙色' }
const SIZE_LABEL: Record<DslSpanSize, string> = { sm: '小', md: '中', lg: '大', xl: '特大' }
const ALIGN_LABEL: Record<DslAlign, string> = { left: '左对齐', center: '居中', right: '右对齐' }

export function SegmentEditor({
  segment,
  content,
  onApply,
  onCancel,
}: {
  segment: { line: number; text: string }
  content: SectionContentView
  onApply: (nextText: string) => void
  onCancel: () => void
}) {
  const [text, setText] = useState(segment.text)
  const [sel, setSel] = useState({ from: 0, to: 0 })
  /** 工具条拒绝原因（没选文字 / 选了锚）：下一次操作清掉。 */
  const [hint, setHint] = useState<string | null>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  const pendingRange = useRef<{ from: number; to: number } | null>(null)
  const version = content.dslVersion ?? DSL_VERSION

  useEffect(() => {
    area.current?.focus()
  }, [])

  // 标记包上后把选区落回新文本上，连续加粗 / 上色不用重新选。
  // 必须在 layout 阶段同步完成：被动 effect 之前，下一次点击读到的会是被 React 重置到末尾的选区。
  useLayoutEffect(() => {
    if (pendingRange.current && area.current) {
      area.current.setSelectionRange(pendingRange.current.from, pendingRange.current.to)
      pendingRange.current = null
    }
  }, [text])

  /** 文本框自身的选区（DOM 为准）。 */
  const domSel = () => {
    const el = area.current
    if (!el) return { from: 0, to: 0 }
    const a = el.selectionStart
    const b = el.selectionEnd
    return a <= b ? { from: a, to: b } : { from: b, to: a }
  }
  const syncSel = () => setSel(domSel())
  /**
   * 工具条动作用的选区：焦点被按钮拿走时 Chrome 把失焦文本框的选区报成 0,0，
   * 这时回退到最近一次同步的选区（onChange / onSelect / onKeyUp / onMouseUp 都同步过）。
   */
  const activeSel = () => {
    const dom = domSel()
    return dom.to > dom.from ? dom : sel
  }

  const click = (mark: Mark) => {
    const range = activeSel()
    const outcome = applyMark(text, range, mark)
    if (!outcome.ok) {
      setHint(outcome.reason)
      return
    }
    setHint(null)
    pendingRange.current = { from: outcome.from, to: outcome.to }
    setSel({ from: outcome.from, to: outcome.to })
    setText(outcome.text)
  }

  const state = selectionState(text, sel)
  const hasSel = sel.to > sel.from
  const currentAlign = alignOf(text)
  const canAlign = alignable(text)
  const hints = segmentEditsOf(segment.text, text, version)
  const syntaxError = hints.some((item) => item.startsWith('语法有误'))
  const changed = text !== segment.text

  return (
    <div className="doc-editor" onClick={(event) => event.stopPropagation()}>
      {/* mousedown 不让默认：文本框保持焦点与选区，点完工具条还能接着加样式。 */}
      <div
        className="doc-toolbar"
        role="toolbar"
        aria-label="段落样式"
        onMouseDown={(event) => event.preventDefault()}
      >
        <button type="button" className={`ed-tool${state.bold ? ' on' : ''}`} disabled={!hasSel} title="加粗" onClick={() => click({ type: 'bold' })}>
          <b>B</b>
        </button>
        <button type="button" className={`ed-tool${state.italic ? ' on' : ''}`} disabled={!hasSel} title="斜体" onClick={() => click({ type: 'italic' })}>
          <i>I</i>
        </button>
        <button type="button" className={`ed-tool${state.underline ? ' on' : ''}`} disabled={!hasSel} title="下划线" onClick={() => click({ type: 'underline' })}>
          <u>U</u>
        </button>
        <span className="ed-sep" />
        {DSL_SPAN_COLORS.map((color) => (
          <button
            key={color}
            type="button"
            className={`ed-tool ed-swatch ed-swatch-${color}${state.color === color ? ' on' : ''}`}
            disabled={!hasSel}
            title={COLOR_LABEL[color]}
            aria-label={COLOR_LABEL[color]}
            onClick={() => click({ type: 'color', color })}
          />
        ))}
        <span className="ed-sep" />
        {DSL_SPAN_SIZES.map((size) => (
          <button
            key={size}
            type="button"
            className={`ed-tool ed-size-${size}${state.size === size ? ' on' : ''}`}
            disabled={!hasSel}
            title={`${SIZE_LABEL[size]}字号`}
            onClick={() => click({ type: 'size', size })}
          >
            {SIZE_LABEL[size]}
          </button>
        ))}
        <span className="ed-sep" />
        {DSL_ALIGNS.map((align) => (
          <button
            key={align}
            type="button"
            className={`ed-tool${currentAlign === align ? ' on' : ''}`}
            disabled={!canAlign}
            title={canAlign ? ALIGN_LABEL[align] : '列表 / 表格 / 引用不支持对齐'}
            onClick={() => setText(toggleAlign(text, align))}
          >
            {ALIGN_LABEL[align].slice(0, 1)}
          </button>
        ))}
        <span className="ed-sep" />
        <button type="button" className="ed-tool" disabled={!hasSel} title="清除选区样式" onClick={() => click({ type: 'clear' })}>
          清除
        </button>
        <span className="grow" />
        <Button size="xs" variant="ghost" onClick={onCancel}>
          取消
        </Button>
        <Button size="xs" disabled={!changed || hints.length > 0} onClick={() => onApply(text)}>
          应用
        </Button>
      </div>
      <Textarea
        ref={area}
        className="ed-source"
        value={text}
        onChange={(event) => {
          setText(event.target.value)
          syncSel()
        }}
        onSelect={syncSel}
        onKeyUp={syncSel}
        onMouseUp={syncSel}
        rows={Math.max(2, text.split('\n').length)}
        spellCheck={false}
        aria-label="段落源码"
      />
      {hint ? <p className="ed-hint">{hint}</p> : null}
      {hints.length > 0 ? (
        <Alert variant="destructive" className="mt-2">
          <AlertDescription>
            这段改动保存时会被拒绝：{hints.join('；')}。事实段与容器块只能走生产回灌。
          </AlertDescription>
        </Alert>
      ) : null}
      {syntaxError ? (
        <pre className="ed-preview ed-preview-raw">{text}</pre>
      ) : (
        <div className="ed-preview-wrap">
          <span className="ed-preview-label">预览</span>
          <ProsePreview text={text} content={content} />
        </div>
      )}
    </div>
  )
}
