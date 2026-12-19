import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CosMediaStore } from './cos'
import { frameKeyOf, sourceKeyOf } from './keys'

/**
 * COS 存储运行时（arch/05 §3.1/§3.2）：本地起一个路径风格（bucket 为空）的 S3 桩，
 * 真走签名头/查询串、下载、列前缀分页、删除与上传收尾；不连真 COS。
 */

const workDir = mkdtempSync(join(tmpdir(), 'cos-work-'))
process.env.PIPELINE_WORK_DIR = workDir
process.env.MEDIA_STORAGE = 'local'

const ffprobeMissing = spawnSync('ffmpeg', ['-version']).error
  ? '本机无 ffmpeg，跳过真探测用例'
  : spawnSync('ffprobe', ['-version']).error
    ? '本机无 ffprobe，跳过真探测用例'
    : false

const EMPTY_SHA256 = createHash('sha256').update('').digest('hex')

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function sha256Of(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}

type MockCos = {
  objects: Map<string, Buffer>
  failures: string[]
  setListPageSize: (size: number) => void
  server: Server
}

function startMockCos(): Promise<MockCos> {
  const objects = new Map<string, Buffer>()
  const failures: string[] = []
  let listPageSize = 2

  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const body = Buffer.concat(chunks)
      const method = req.method ?? 'GET'
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const key = decodeURIComponent(url.pathname.replace(/^\//, ''))

      const auth = req.headers.authorization ?? ''
      if (!auth.startsWith('AWS4-HMAC-SHA256 Credential=AKIDTEST/')) {
        failures.push(`${method} ${url.pathname} 缺 SigV4 签名头`)
      }
      const payloadHash = req.headers['x-amz-content-sha256']
      if (method === 'PUT') {
        if (payloadHash !== sha256Of(body)) failures.push(`PUT ${url.pathname} 内容摘要不符`)
      } else if (payloadHash !== EMPTY_SHA256) {
        failures.push(`${method} ${url.pathname} 空体摘要不符`)
      }

      if (method === 'GET' && url.searchParams.get('list-type') === '2') {
        const prefix = url.searchParams.get('prefix') ?? ''
        const token = url.searchParams.get('continuation-token')
        const start = token ? Number(token) : 0
        const matching = [...objects.keys()].filter((k) => k.startsWith(prefix)).sort()
        const page = matching.slice(start, start + listPageSize)
        const truncated = start + page.length < matching.length
        const contents = page
          .map((k) => `<Contents><Key>${escapeXml(k)}</Key></Contents>`)
          .join('')
        const xml =
          '<?xml version="1.0" encoding="UTF-8"?><ListBucketResult>' +
          contents +
          `<IsTruncated>${truncated ? 'true' : 'false'}</IsTruncated>` +
          (truncated
            ? `<NextContinuationToken>${start + page.length}</NextContinuationToken>`
            : '') +
          '</ListBucketResult>'
        res.writeHead(200, { 'content-type': 'application/xml' })
        res.end(xml)
        return
      }

      if (method === 'PUT') {
        objects.set(key, body)
        res.writeHead(200)
        res.end()
        return
      }
      if (method === 'GET') {
        const obj = objects.get(key)
        if (!obj) {
          res.writeHead(404)
          res.end()
          return
        }
        res.writeHead(200, { 'content-length': String(obj.length) })
        res.end(obj)
        return
      }
      if (method === 'HEAD') {
        const obj = objects.get(key)
        if (!obj) {
          res.writeHead(404)
          res.end()
          return
        }
        res.writeHead(200, { 'content-length': String(obj.length) })
        res.end()
        return
      }
      if (method === 'DELETE') {
        if (!objects.delete(key)) {
          res.writeHead(404)
          res.end()
          return
        }
        res.writeHead(204)
        res.end()
        return
      }
      res.writeHead(405)
      res.end()
    })
  })

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({
        objects,
        failures,
        setListPageSize: (size: number) => {
          listPageSize = size
        },
        server,
      })
    })
  })
}

async function setup(): Promise<{
  mock: MockCos
  store: CosMediaStore
  close: () => Promise<void>
}> {
  const mock = await startMockCos()
  const address = mock.server.address()
  if (address === null || typeof address === 'string') throw new Error('mock 服务未监听')
  const store = new CosMediaStore({
    bucket: '',
    region: 'test-region',
    endpoint: `http://127.0.0.1:${address.port}`,
    publicEndpoint: 'https://cos.example.com',
    secretId: 'AKIDTEST',
    secretKey: 'secret-test',
  })
  return {
    mock,
    store,
    close: async () => {
      await new Promise<void>((resolve) => {
        mock.server.close(() => resolve())
      })
      assert.deepEqual(mock.failures, [], 'mock 桩记录到签名/摘要违规')
    },
  }
}

test('uploadTarget：预签名 PUT 直写 sources/<assetId>/source，有效期夹在 60s~7d', async () => {
  const { store, close } = await setup()
  try {
    const expiresAt = new Date(Date.now() + 3600_000)
    const target = store.uploadTarget({ assetId: 'ast_1', byteSize: 10, expiresAt })
    assert.equal(target.method, 'PUT')
    assert.deepEqual(target.headers, {})
    assert.equal(target.expiresAt, expiresAt.toISOString())
    assert.ok(target.url.startsWith('https://cos.example.com/sources/ast_1/source?'))
    const parsed = new URL(target.url)
    assert.equal(parsed.searchParams.get('X-Amz-Algorithm'), 'AWS4-HMAC-SHA256')
    assert.equal(parsed.searchParams.get('X-Amz-SignedHeaders'), 'host')
    assert.match(
      parsed.searchParams.get('X-Amz-Credential') ?? '',
      /^AKIDTEST\/\d{8}\/test-region\/s3\/aws4_request$/,
    )
    assert.match(parsed.searchParams.get('X-Amz-Signature') ?? '', /^[0-9a-f]{64}$/)
    const expires = Number(parsed.searchParams.get('X-Amz-Expires'))
    assert.ok(expires <= 3600 && expires >= 3590, `有效期约 1h，实得 ${expires}`)

    const tooSoon = new URL(
      store.uploadTarget({ assetId: 'ast_1', byteSize: 1, expiresAt: new Date(Date.now() - 1000) })
        .url,
    )
    assert.equal(tooSoon.searchParams.get('X-Amz-Expires'), '60')
    const tooFar = new URL(
      store.uploadTarget({
        assetId: 'ast_1',
        byteSize: 1,
        expiresAt: new Date(Date.now() + 30 * 24 * 3600_000),
      }).url,
    )
    assert.equal(tooFar.searchParams.get('X-Amz-Expires'), String(7 * 24 * 3600))
  } finally {
    await close()
  }
})

test('signedReadUrl：可签键出公网预签名 GET（有效期按时长夹取），源文件与多段键拒签', async () => {
  const { store, close } = await setup()
  try {
    const expiresAt = new Date(Date.now() + 1800_000)
    for (const key of ['hls/ast_1/seg_00000.ts', 'figures/fig_1/gen.jpg', frameKeyOf('ast_1', 1500)]) {
      const url = store.signedReadUrl(key, expiresAt)
      assert.ok(url, `${key} 应出签`)
      const parsed = new URL(url)
      assert.equal(parsed.origin, 'https://cos.example.com', '走公网端点')
      assert.equal(decodeURIComponent(parsed.pathname), `/${key}`)
      assert.equal(parsed.searchParams.get('X-Amz-SignedHeaders'), 'host')
      assert.match(parsed.searchParams.get('X-Amz-Signature') ?? '', /^[0-9a-f]{64}$/)
      const expires = Number(parsed.searchParams.get('X-Amz-Expires'))
      assert.ok(expires <= 1800 && expires >= 1790, `有效期约 30 分钟，实得 ${expires}`)
    }
    const past = new URL(
      store.signedReadUrl('hls/ast_1/seg_00001.ts', new Date(Date.now() - 1000)) ?? '',
    )
    assert.equal(past.searchParams.get('X-Amz-Expires'), '60', '已过期按 60s 下限夹取')
    const farFuture = new URL(
      store.signedReadUrl('hls/ast_1/seg_00001.ts', new Date(Date.now() + 30 * 24 * 3600_000)) ?? '',
    )
    assert.equal(farFuture.searchParams.get('X-Amz-Expires'), String(7 * 24 * 3600))

    assert.throws(() => store.signedReadUrl(sourceKeyOf('ast_1'), expiresAt), /白名单/)
    assert.throws(() => store.signedReadUrl('hls/ast_1/sub/a.ts', expiresAt), /白名单/)
    assert.throws(() => store.signedReadUrl('../escape', expiresAt), /非法对象键/)
  } finally {
    await close()
  }
})

test('putBytes/getBytes/putFile：往返读写与不存在返回 null', async () => {
  const { store, close } = await setup()
  try {
    await store.putBytes('figures/f1/gen.jpg', new Uint8Array([1, 2, 3]))
    assert.deepEqual(await store.getBytes('figures/f1/gen.jpg'), new Uint8Array([1, 2, 3]))
    assert.equal(await store.getBytes('figures/f1/missing.jpg'), null)

    const localFile = join(workDir, 'incoming.jpg')
    writeFileSync(localFile, Buffer.from([9, 8, 7]))
    await store.putFile(frameKeyOf('ast_1', 1500), localFile)
    assert.deepEqual(await store.getBytes(frameKeyOf('ast_1', 1500)), new Uint8Array([9, 8, 7]))
  } finally {
    await close()
  }
})

test('listPrefix：分页拉全 + XML 实体解码 + 只拉本前缀；removePrefix 并发删除', async () => {
  const { mock, store, close } = await setup()
  try {
    for (const key of [
      'hls/ast_1/index.m3u8',
      'hls/ast_1/seg_00000.ts',
      'hls/ast_1/seg_00001.ts',
      'hls/ast_1/a&b.ts',
      'hls/ast_2/index.m3u8',
    ]) {
      await store.putBytes(key, new Uint8Array([1]))
    }
    mock.setListPageSize(2)
    assert.deepEqual(await store.listPrefix('hls/ast_1'), [
      'hls/ast_1/a&b.ts',
      'hls/ast_1/index.m3u8',
      'hls/ast_1/seg_00000.ts',
      'hls/ast_1/seg_00001.ts',
    ])
    assert.deepEqual(await store.listPrefix('hls/none'), [])

    await store.removePrefix('hls/ast_1')
    assert.deepEqual([...mock.objects.keys()], ['hls/ast_2/index.m3u8'])
  } finally {
    await close()
  }
})

test('materialize/releaseMaterialized：下载到工作区临时位并按对象键路径可读可删', async () => {
  const { store, close } = await setup()
  try {
    const key = sourceKeyOf('ast_m')
    await store.putBytes(key, new Uint8Array([5, 6]))
    const local = await store.materialize(key)
    assert.equal(local, join(workDir, 'materialized', 'sources', 'ast_m', 'source'))
    assert.deepEqual(readFileSync(local), Buffer.from([5, 6]))
    await store.releaseMaterialized(key)
    assert.equal(existsSync(local), false)
  } finally {
    await close()
  }
})

test('finalizeUpload：未上传 / 字节数不符 / 摘要不符都 400 并删对象', async () => {
  const { mock, store, close } = await setup()
  try {
    await assert.rejects(
      () => store.finalizeUpload({ assetId: 'ast_none', expectedBytes: 3 }),
      (err: { status?: number; message?: string }) =>
        err.status === 400 && /上传尚未完成/.test(err.message ?? ''),
    )

    await store.putBytes(sourceKeyOf('ast_size'), new Uint8Array([1, 2]))
    await assert.rejects(
      () => store.finalizeUpload({ assetId: 'ast_size', expectedBytes: 5 }),
      (err: { status?: number; message?: string }) =>
        err.status === 400 && /字节数与声明不符/.test(err.message ?? ''),
    )
    assert.equal(mock.objects.has(sourceKeyOf('ast_size')), false, '字节数不符的对象已删')

    await store.putBytes(sourceKeyOf('ast_sha'), new Uint8Array([1, 2, 3]))
    await assert.rejects(
      () =>
        store.finalizeUpload({
          assetId: 'ast_sha',
          expectedBytes: 3,
          expectedSha256: '0'.repeat(64),
        }),
      (err: { status?: number; message?: string }) =>
        err.status === 400 && /摘要与声明不符/.test(err.message ?? ''),
    )
    assert.equal(mock.objects.has(sourceKeyOf('ast_sha')), false, '摘要不符的对象已删')
  } finally {
    await close()
  }
})

test(
  'finalizeUpload：真实 mp4 校验通过并返回摘要与 probe，临时位清干净',
  { skip: ffprobeMissing },
  async () => {
    const { mock, store, close } = await setup()
    try {
      const mp4 = join(workDir, 'fixture.mp4')
      const made = spawnSync('ffmpeg', [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'color=c=black:s=64x64:d=1',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=1',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-preset',
        'ultrafast',
        '-c:a',
        'aac',
        '-t',
        '1',
        mp4,
      ])
      assert.equal(made.status, 0, `ffmpeg 合成失败：${made.stderr.toString()}`)
      const bytes = readFileSync(mp4)
      const digest = sha256Of(bytes)
      const assetId = 'ast_ok'
      await store.putBytes(sourceKeyOf(assetId), bytes)

      const result = await store.finalizeUpload({
        assetId,
        expectedBytes: bytes.length,
        expectedSha256: digest,
      })
      assert.equal(result.byteSize, bytes.length)
      assert.equal(result.sha256, digest)
      assert.equal(result.probe.videoOk, true)
      assert.equal(result.probe.audioOk, true)
      assert.ok((result.probe.durationS ?? 0) > 0)
      assert.equal(mock.objects.has(sourceKeyOf(assetId)), true, '校验通过对象保留')
      assert.equal(existsSync(join(workDir, 'finalize', assetId)), false, '工作区临时位已清')
    } finally {
      await close()
    }
  },
)
