import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CosNotReadyError } from './cos'
import {
  assertSafeKey,
  coverKeyOf,
  coversPrefixOf,
  figureKeyOf,
  frameKeyOf,
  hlsKeyOf,
  isSignableKey,
  sourceKeyOf,
} from './keys'
import { LocalMediaStore } from './local'
import { errorResponse } from '@/server/lib/http'

/**
 * 对象键与本地存储实现（arch/05 §3.2）：键空间的拼法、路径穿越护栏、读签白名单
 * （源视频永不出签）、本地实现按 `<root>/<key>` 读写与按前缀清理、COS 未就绪 503 映射。
 */

test('对象键拼法：源 / 帧 / HLS / 图示各前缀', () => {
  assert.equal(sourceKeyOf('ast_1'), 'sources/ast_1/source')
  assert.equal(frameKeyOf('ast_1', 1500), 'sources/ast_1/frames/1500.jpg')
  assert.equal(hlsKeyOf('ast_1'), 'hls/ast_1/index.m3u8')
  assert.equal(figureKeyOf('fig_1', 'gen.jpg'), 'figures/fig_1/gen.jpg')
  assert.equal(coversPrefixOf('crs_1'), 'covers/crs_1')
  assert.equal(coverKeyOf('crs_1', 'png'), 'covers/crs_1/cover.png')
})

test('assertSafeKey：拒绝空串、绝对路径、空段与穿越段', () => {
  for (const bad of ['', '/a', 'a/', 'a//b', 'a/./b', 'a/../b', '../x']) {
    assert.throws(() => assertSafeKey(bad), /非法对象键/, `应拒绝：${JSON.stringify(bad)}`)
  }
  assert.equal(assertSafeKey('sources/ast_1/frames/1500.jpg'), 'sources/ast_1/frames/1500.jpg')
})

test('isSignableKey：HLS/关键帧/图示可签，源视频永不出签', () => {
  assert.equal(isSignableKey('hls/ast_1/index.m3u8'), true)
  assert.equal(isSignableKey('hls/ast_1/seg_00000.ts'), true)
  assert.equal(isSignableKey('figures/fig_1/gen.jpg'), true)
  assert.equal(isSignableKey('sources/ast_1/frames/1500.jpg'), true)
  assert.equal(isSignableKey('covers/crs_1/cover.png'), true)
  // 源视频与 sources 下非帧对象永远不可签
  assert.equal(isSignableKey('sources/ast_1/source'), false)
  assert.equal(isSignableKey('sources/ast_1/other.jpg'), false)
  assert.equal(isSignableKey('sources/ast_1/frames/../../source'), false)
  // 结构性拒绝：多段路径、目录前缀
  assert.equal(isSignableKey('hls/ast_1/sub/a.ts'), false)
  assert.equal(isSignableKey('hls/ast_1/'), false)
  assert.equal(isSignableKey('covers/crs_1/'), false)
  assert.equal(isSignableKey('covers/crs_1/sub/cover.png'), false)
  assert.equal(isSignableKey(''), false)
})

test('LocalMediaStore：putBytes/getBytes/putFile/listPrefix/removePrefix', async () => {
  const root = mkdtempSync(join(tmpdir(), 'media-store-'))
  const store = new LocalMediaStore(root)

  assert.equal(await store.getBytes('figures/f1/gen.jpg'), null, '对象不存在返回 null')

  await store.putBytes('figures/f1/gen.jpg', new Uint8Array([1, 2, 3]))
  assert.deepEqual(await store.getBytes('figures/f1/gen.jpg'), new Uint8Array([1, 2, 3]))

  const tmpSource = join(root, 'incoming.jpg')
  writeFileSync(tmpSource, Buffer.from([9, 8]))
  await store.putFile(frameKeyOf('ast_1', 1500), tmpSource)
  assert.deepEqual(await store.getBytes(frameKeyOf('ast_1', 1500)), new Uint8Array([9, 8]))

  mkdirSync(join(root, 'hls', 'ast_1'), { recursive: true })
  writeFileSync(join(root, 'hls', 'ast_1', 'index.m3u8'), '#EXTM3U')
  mkdirSync(join(root, 'hls', 'ast_1', 'nested'), { recursive: true })
  writeFileSync(join(root, 'hls', 'ast_1', 'nested', 'seg_00000.ts'), 'ts')
  const keys = await store.listPrefix('hls/ast_1')
  assert.deepEqual(keys, ['hls/ast_1/index.m3u8', 'hls/ast_1/nested/seg_00000.ts'])
  assert.deepEqual(await store.listPrefix('hls/none'), [], '前缀不存在返回空数组')

  await store.removePrefix('figures/f1')
  assert.equal(await store.getBytes('figures/f1/gen.jpg'), null)
  assert.equal(
    store.signedReadUrl('hls/ast_1/index.m3u8', new Date()),
    null,
    'local 模式不出签，调用方走应用代理',
  )
})

test('LocalMediaStore：键穿越被拒（不越出根目录）', async () => {
  const root = mkdtempSync(join(tmpdir(), 'media-store-guard-'))
  const store = new LocalMediaStore(root)
  await assert.rejects(() => store.getBytes('../escape'), /非法对象键/)
  await assert.rejects(() => store.putBytes('/abs', new Uint8Array([1])), /非法对象键/)
})

test('errorResponse：CosNotReadyError 映射 503', async () => {
  const res = errorResponse(new CosNotReadyError())
  assert.equal(res.status, 503)
  const body = (await res.json()) as { error: { code: string; message: string } }
  assert.equal(body.error.code, 'internal_error')
  assert.match(body.error.message, /COS/)
})
