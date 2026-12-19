import { test } from 'node:test'
import assert from 'node:assert/strict'
import { rewritePlaylistUris } from './hls-url'

/**
 * HLS playlist 分片行重写（arch/05 §3.2）：local 模式补签名查询串，COS 模式映射为
 * 各分片各自的预签名 GET 地址；注释、空行与已带查询串的行原样保留。
 */

const PLAYLIST = [
  '#EXTM3U',
  '#EXT-X-VERSION:3',
  '#EXT-X-TARGETDURATION:6',
  '#EXTINF:6.0,',
  '  seg_00000.ts  ',
  '',
  '#EXTINF:4.5,',
  'seg_00001.ts',
  '#EXT-X-ENDLIST',
  '',
].join('\n')

test('rewritePlaylistUris：local 模式逐行补签名查询串', () => {
  const rewritten = rewritePlaylistUris(PLAYLIST, (uri) => `${uri}?exp=123&sig=abc`)
  assert.equal(
    rewritten,
    PLAYLIST.replace('  seg_00000.ts  ', 'seg_00000.ts?exp=123&sig=abc').replace(
      '\nseg_00001.ts\n',
      '\nseg_00001.ts?exp=123&sig=abc\n',
    ),
  )
  assert.ok(rewritten.includes('#EXTINF:6.0,\nseg_00000.ts?exp=123&sig=abc\n'))
  assert.ok(rewritten.endsWith('#EXT-X-ENDLIST\n'))
})

test('rewritePlaylistUris：COS 模式映射为各分片预签名 GET 地址', () => {
  const rewritten = rewritePlaylistUris(
    PLAYLIST,
    (uri) => `https://cos.example.com/hls/ast_1/${uri}?X-Amz-Signature=sig-${uri}`,
  )
  assert.ok(
    rewritten.includes(
      '#EXTINF:6.0,\nhttps://cos.example.com/hls/ast_1/seg_00000.ts?X-Amz-Signature=sig-seg_00000.ts\n',
    ),
  )
  assert.ok(
    rewritten.includes(
      '#EXTINF:4.5,\nhttps://cos.example.com/hls/ast_1/seg_00001.ts?X-Amz-Signature=sig-seg_00001.ts\n',
    ),
  )
  assert.ok(!/\nseg_0000\d\.ts/.test(rewritten), '不应残留裸分片相对地址')
  assert.ok(rewritten.startsWith('#EXTM3U\n'), '头部注释不动')
})

test('rewritePlaylistUris：已带查询串的行不重复映射', () => {
  const calls: string[] = []
  const rewritten = rewritePlaylistUris('seg_00000.ts?token=1\nseg_00001.ts', (uri) => {
    calls.push(uri)
    return `mapped/${uri}`
  })
  assert.deepEqual(calls, ['seg_00001.ts'])
  assert.equal(rewritten, 'seg_00000.ts?token=1\nmapped/seg_00001.ts')
})
