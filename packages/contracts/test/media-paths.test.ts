import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  coverMediaPath,
  figureMediaPath,
  frameMediaPath,
  hlsMediaPath,
  isAllowedCloudMediaPath,
  isCloudHlsMediaPath,
  isCloudMediaPath,
  isObjectStoreHlsPath,
} from '../src/index'

test('媒体路径构造器产出契约匹配器认可的路径', () => {
  const paths = [
    hlsMediaPath('ast_1'),
    figureMediaPath('fig_1'),
    frameMediaPath('ast_1', 'frm_1'),
    coverMediaPath('crs_1'),
  ]
  assert.deepEqual(paths, [
    '/v1/media/hls/ast_1/index.m3u8',
    '/v1/media/figures/fig_1',
    '/v1/media/frames/ast_1/frm_1',
    '/v1/media/covers/crs_1',
  ])
  for (const path of paths) {
    assert.ok(isCloudMediaPath(path), path)
    assert.ok(isAllowedCloudMediaPath(path), path)
  }
  assert.ok(isCloudHlsMediaPath(hlsMediaPath('ast_1', 'seg_00000.ts')))
})

test('媒体路径白名单拒绝形态外路径（不做开放代理）', () => {
  for (const bad of [
    '/v1/media/other/ast_1/x',
    '/v1/media/frames/ast_1',
    '/v1/media/frames/ast_1/frm_1/extra',
    '/v1/media/figures/../sources/ast_1/source',
    '/v1/media/covers/crs_1/extra',
    '/v1/media/covers/../sources/ast_1/source',
    '/sources/ast_1/source',
  ]) {
    assert.equal(isAllowedCloudMediaPath(bad), false, bad)
    assert.equal(isCloudHlsMediaPath(bad), false, bad)
  }
  assert.equal(isCloudMediaPath('/other/x'), false)
})

test('对象存储 HLS 分片路径只认 /hls/<assetId>/<file>', () => {
  assert.ok(isObjectStoreHlsPath('/hls/ast_1/seg_00001.ts'))
  assert.ok(isObjectStoreHlsPath('/hls/ast_1/index.m3u8'))
  for (const bad of [
    '/sources/ast_1/source',
    '/hls/ast_1',
    '/hls/ast_1/sub/seg.ts',
    '/v1/media/hls/ast_1/seg.ts',
  ]) {
    assert.equal(isObjectStoreHlsPath(bad), false, bad)
  }
})
