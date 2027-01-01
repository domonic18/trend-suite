import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { V1_DIRECTIVES, V2_DIRECTIVES, V3_DIRECTIVES, type DslBlock } from '@trend-suite/contracts'
import { AnnotationBlock } from '../src/client/features/reader/blocks/annotation.js'
import type { BlockContext } from '../src/client/features/reader/blocks/types.js'

/**
 * 指令注册表覆盖守卫：契约里冻结的每一个容器块指令，学员端都必须有对应渲染器。
 * 新增指令（契约升版本）时若忘了在 blocks/registry.tsx 注册，这里直接失败，
 * 避免新块悄悄落到 SimpleBlock 回退、线上只显示原文。
 */

const registrySource = readFileSync(
  new URL('../src/client/features/reader/blocks/registry.tsx', import.meta.url),
  'utf8',
)

test('指令注册表覆盖契约 V1/V2/V3 的全部容器块指令', () => {
  const table = registrySource.split('export const BLOCK_RENDERERS')[1]?.split('}')[0] ?? ''
  const registered = [...table.matchAll(/^\s{2}([a-z]+):/gm)].map((match) => match[1])
  const expected = [...V1_DIRECTIVES, ...V2_DIRECTIVES, ...V3_DIRECTIVES]
  assert.deepEqual([...registered].sort(), [...expected].sort())
  assert.match(table, /annotation:\s*AnnotationBlock/)
})

const annotationContext: BlockContext = {
  t: (key) => key === 'block.annotation.structure' ? '结构' : key,
  version: 2,
  figures: [],
  figuresById: new Map(),
  replayByCode: new Map(),
  labByKey: new Map(),
  clips: [],
  onPlayClip: undefined,
  activeSegmentId: undefined,
}

test('Annotation 专用组件真实渲染日期、说明、原话与术语，不暴露原始 JSON', () => {
  const block: DslBlock = {
    directive: 'annotation',
    attrs: { kind: 'structure' },
    body: JSON.stringify({
      d: '2026-11-03',
      label: '平台突破后的第一次回踩',
      quote: '先看突破是否有效，再观察回踩是否缩量。',
      glossary: ['平台突破', '缩量回踩'],
    }),
    line: 12,
  }
  const html = renderToStaticMarkup(React.createElement(AnnotationBlock, { block, context: annotationContext }))
  assert.match(html, /平台突破后的第一次回踩/)
  assert.match(html, /2026-11-03/)
  assert.match(html, /先看突破是否有效，再观察回踩是否缩量。/)
  assert.match(html, /平台突破/)
  assert.match(html, /缩量回踩/)
  assert.match(html, />结构</)
  assert.doesNotMatch(html, /\{&quot;d&quot;:/)
  assert.doesNotMatch(html, /\{"d":/)
})

test('Annotation 正文不符合契约时保留原文回退', () => {
  const block: DslBlock = { directive: 'annotation', attrs: {}, body: '不是 JSON 的原始内容', line: 3 }
  const html = renderToStaticMarkup(React.createElement(AnnotationBlock, { block, context: annotationContext }))
  assert.match(html, /不是 JSON 的原始内容/)
  assert.match(html, /block.annotation/)
})
