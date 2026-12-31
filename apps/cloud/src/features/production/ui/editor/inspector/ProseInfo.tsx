'use client'

import { type DslAlign, type SectionContentView } from '@trend-suite/contracts'
import { parseAlignLine } from '@trend-suite/dsl'
import { Section, TIP_CLASS, UNIT_ITEM_CLASS, UNIT_KEY_CLASS, UNIT_LIST_CLASS, UNIT_TEXT_CLASS } from './parts'

/** 文本段面板：只读——告诉教师这段是什么元素、挂了哪些锚与案例股。 */

const ALIGN_LABEL: Record<DslAlign, string> = { left: '左对齐', center: '居中', right: '右对齐' }

const mmss = (ms: number) =>
  `${Math.floor(ms / 60_000)}:${String(Math.floor((ms % 60_000) / 1000)).padStart(2, '0')}`

export function ProseInfo({ content, text }: { content: SectionContentView; text: string }) {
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
    <div className="pt-1 pb-4">
      <Section title={`文本 · ${element}`}>
        <p className={TIP_CLASS}>
          {spans.length > 0 ? `${spans.length} 处样式标记` : '无样式标记'}
          {align ? ` · ${ALIGN_LABEL[align]}` : ''}
        </p>
      </Section>
      {unitIds.length > 0 ? (
        <Section title="来源素材">
          <p className="mb-2 rounded-[8px] bg-pri-soft px-[9px] py-1.5 text-[12px] leading-[1.6] text-pri-deep">
            事实段 · 锚保护：证据锚与段内数字不可改，删锚只能走生产回灌。
          </p>
          <ul className={UNIT_LIST_CLASS}>
            {unitIds.map((id) => {
              const unit = content.units.find((item) => item.id === id)
              return (
                <li key={id} className={UNIT_ITEM_CLASS}>
                  <b className={UNIT_KEY_CLASS}>{unit ? mmss(unit.startMs) : id}</b>
                  <span className={UNIT_TEXT_CLASS}>{unit?.text ?? '不在本节引用清单内'}</span>
                </li>
              )
            })}
          </ul>
        </Section>
      ) : (
        <Section title="来源素材">
          <p className={TIP_CLASS}>无锚段落：措辞与样式可自由修改。</p>
        </Section>
      )}
      {stockCodes.length > 0 ? (
        <Section title="引用案例股">
          <ul className={UNIT_LIST_CLASS}>
            {stockCodes.map((code) => (
              <li key={code} className={UNIT_ITEM_CLASS}>
                <b className={UNIT_KEY_CLASS}>{code}</b>
                <span className={UNIT_TEXT_CLASS}>
                  {content.caseStocks.find((stock) => stock.code === code)?.name ?? '不在本节案例股清单内'}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </div>
  )
}
