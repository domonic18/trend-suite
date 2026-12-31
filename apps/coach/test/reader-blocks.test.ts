import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { V1_DIRECTIVES, V2_DIRECTIVES, V3_DIRECTIVES } from '@trend-suite/contracts'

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
})
