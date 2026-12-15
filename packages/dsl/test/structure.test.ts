import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DSL_VERSION } from '@trend-suite/contracts'
import { DslSyntaxError } from '../src/dsl-parser'
import { diffStructure, structuralProfile } from '../src/structure'

/**
 * 结构守卫（教师端需求 T17 / arch/05 §12）：措辞、样式、空白放行；
 * 锚增删、带锚段落数字变化、容器块变化一律拦。
 */

const body = [
  '# 1. 趋势的定义',
  '',
  '趋势是方向，[[unit:su_a1|原片演示]] 里讲到 2024 年 3 月的那波行情，涨幅 15%。',
  '',
  '这节只讲三件事：级别、方向、节奏。',
  '',
  ':::cards',
  '{"items":[{"title":"级别","desc":"先定级别"}]}',
  ':::',
  '',
  ':::figure figureId=fig_0123456789abcdef caption="趋势示意"',
  ':::',
  '',
  '对照 [[stock:600519|贵州茅台]] 看更清楚。',
].join('\n')

test('指纹形状：锚排序多元集、块按序签名、带锚段数字排序', () => {
  const profile = structuralProfile(body, DSL_VERSION)
  assert.deepEqual(profile.anchors, ['stock:600519', 'unit:su_a1'])
  assert.equal(profile.blocks.length, 2)
  assert.ok(profile.blocks[0]!.startsWith('cards|[]|'))
  assert.ok(profile.blocks[1]!.startsWith('figure|'))
  // 标题与无锚段不计；带 unit 锚的段数字 = 2024 / 3 / 15%（排序）；stock 锚段无数字
  assert.deepEqual(profile.factNumbers, ['15% 2024 3', ''])
})

test('措辞 / 样式 / 空白改动放行', () => {
  const before = structuralProfile(body, DSL_VERSION)
  const after = structuralProfile(
    body
      .replace('这节只讲三件事：级别、方向、节奏。', '这节只讲三件事：**级别**、*方向*、`节奏`。')
      .replace('# 1. 趋势的定义', '{align=center}\n# 1. 趋势的定义')
      .replace('里讲到 2024 年 3 月的那波行情', '[里讲到 2024 年 3 月的那波行情]{c=blue s=lg u}')
      .replace('对照 [[stock:600519|贵州茅台]] 看更清楚。', '{align=right}\n[对照 [[stock:600519|贵州茅台]] 看得更清楚。]{c=orange}')
      .replaceAll('\n\n', '\n\n\n'),
    DSL_VERSION,
  )
  assert.deepEqual(diffStructure(before, after), [])
})

test('改锚标签放行（标签里的数字算段落可见数字，带数字的标签改不得），删锚 / 增锚拦', () => {
  const before = structuralProfile(body, DSL_VERSION)
  assert.deepEqual(
    diffStructure(before, structuralProfile(body.replace('原片演示', '课堂演示'), DSL_VERSION)),
    [],
  )
  assert.deepEqual(
    diffStructure(before, structuralProfile(body.replace('原片演示', '原片 2 分'), DSL_VERSION)),
    ['带锚段落的数字发生了变化'],
  )
  // 删锚同时让该段退出「带锚段落」——两条原因一起报
  assert.deepEqual(
    diffStructure(before, structuralProfile(body.replace('[[unit:su_a1|原片演示]] ', ''), DSL_VERSION)),
    ['移除了锚（unit:su_a1）', '带锚段落的数字发生了变化'],
  )
  assert.deepEqual(
    diffStructure(
      before,
      structuralProfile(body.replace('看更清楚。', '看更清楚 [[unit:su_b2|补充证据]]。'), DSL_VERSION),
    ),
    ['新增了锚（unit:su_b2）'],
  )
})

test('带锚段落的数字变化拦，无锚段的数字变化放行', () => {
  const before = structuralProfile(body, DSL_VERSION)
  assert.deepEqual(
    diffStructure(before, structuralProfile(body.replace('涨幅 15%', '涨幅 20%'), DSL_VERSION)),
    ['带锚段落的数字发生了变化'],
  )
  assert.deepEqual(
    diffStructure(before, structuralProfile(body.replace('三件事', '四件事'), DSL_VERSION)),
    [],
  )
})

test('容器块变化拦：改 body / 改属性 / 新增块 / 删块；改 caption 放行', () => {
  const before = structuralProfile(body, DSL_VERSION)
  const blockReasons = ['容器块发生了变化']
  assert.deepEqual(
    diffStructure(before, structuralProfile(body.replace('先定级别', '先定周期'), DSL_VERSION)),
    blockReasons,
  )
  assert.deepEqual(
    diffStructure(before, structuralProfile(body.replace('fig_0123456789abcdef', 'fig_ffffffffffffffff'), DSL_VERSION)),
    blockReasons,
  )
  assert.deepEqual(
    diffStructure(
      before,
      structuralProfile(body.replace(':::cards', ':::think title=想一想\n横住算不算？\n:::\n\n:::cards'), DSL_VERSION),
    ),
    blockReasons,
  )
  assert.deepEqual(
    diffStructure(
      before,
      structuralProfile(body.replace(':::figure figureId=fig_0123456789abcdef caption="趋势示意"\n:::\n\n', ''), DSL_VERSION),
    ),
    blockReasons,
  )
  assert.deepEqual(
    diffStructure(before, structuralProfile(body.replace('caption="趋势示意"', 'caption="更好的示意"'), DSL_VERSION)),
    [],
  )
})

test('散文里注入 ::: 块被拦（块清单变化）', () => {
  const before = structuralProfile(body, DSL_VERSION)
  const injected = body.replace(
    '这节只讲三件事：级别、方向、节奏。',
    ':::warn title=注意\n别混淆级别。\n:::',
  )
  assert.deepEqual(diffStructure(before, structuralProfile(injected, DSL_VERSION)), ['容器块发生了变化'])
})

test('未闭合的容器块抛语法错（调用方决定 400 / 预提示）', () => {
  assert.throws(
    () => structuralProfile(body.replace('caption="趋势示意"\n:::', 'caption="趋势示意"'), DSL_VERSION),
    DslSyntaxError,
  )
})
