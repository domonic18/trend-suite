import 'server-only'
import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { moveFile } from '@/server/lib/move-file'
import { badRequest, payloadTooLarge } from '@/server/lib/http'
import { sha256File } from '@/server/lib/hash-file'
import { probeMedia } from '../probe'
import { assertSafeKey, hlsPrefixOf, sourceKeyOf, sourcesPrefixOf, framesPrefixOf } from './keys'
import type { MediaProbe, MediaStore, UploadTarget } from './types'

/**
 * 本地文件系统实现（arch/05 §3.2）：开发与测试用，接口与 COS 一致。
 * 对象键即相对路径：key `sources/<assetId>/source` 落 `<root>/sources/<assetId>/source`。
 * 上传暂存位 `<root>/staging/<assetId>/upload` 是本地实现独有的过程目录，校验通过后
 * rename 到正式位 `sources/<assetId>/source`。
 */
export class LocalMediaStore implements MediaStore {
  readonly kind = 'local' as const

  constructor(private readonly root: string) {}

  private stagingPath(assetId: string): string {
    return join(this.root, 'staging', assetId, 'upload')
  }

  private keyPath(key: string): string {
    assertSafeKey(key)
    const root = resolve(this.root)
    const target = resolve(root, key)
    if (target !== root && !target.startsWith(root + sep)) {
      throw new Error(`非法对象键：${key}`)
    }
    return target
  }

  uploadTarget(input: {
    assetId: string
    byteSize: number
    sha256?: string | undefined
    expiresAt: Date
  }): UploadTarget {
    return {
      method: 'PUT',
      url: `/v1/admin/content/media-assets/${input.assetId}/upload`,
      headers: { 'content-type': 'application/octet-stream' },
      expiresAt: input.expiresAt.toISOString(),
    }
  }

  async receiveUpload(input: {
    assetId: string
    body: ReadableStream<Uint8Array>
    maxBytes: number
    declaredBytes: number
    sha256?: string | undefined
  }): Promise<{ byteSize: number; sha256: string }> {
    const target = this.stagingPath(input.assetId)
    await mkdir(dirname(target), { recursive: true })

    const hash = createHash('sha256')
    let bytes = 0
    const meter = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        bytes += chunk.length
        if (bytes > input.maxBytes) {
          cb(new PayloadTooLarge())
          return
        }
        if (bytes > input.declaredBytes) {
          cb(new BytesExceedDeclaration())
          return
        }
        hash.update(chunk)
        cb(null, chunk)
      },
    })

    try {
      await pipeline(
        Readable.fromWeb(input.body as import('node:stream/web').ReadableStream),
        meter,
        createWriteStream(target),
      )
    } catch (err) {
      await rm(dirname(target), { recursive: true, force: true })
      if (err instanceof PayloadTooLarge) {
        throw payloadTooLarge(`文件超出上限（最大 ${input.maxBytes} 字节 / 2GiB）`)
      }
      if (err instanceof BytesExceedDeclaration) {
        throw badRequest(`上传字节数超出声明（声明 ${input.declaredBytes} 字节）`)
      }
      throw err
    }

    const digest = hash.digest('hex')
    if (input.sha256 && input.sha256 !== digest) {
      await rm(dirname(target), { recursive: true, force: true })
      throw badRequest('文件摘要与声明不符，已丢弃半成品')
    }
    return { byteSize: bytes, sha256: digest }
  }

  async commit(assetId: string): Promise<void> {
    const staged = this.stagingPath(assetId)
    const target = this.keyPath(sourceKeyOf(assetId))
    await mkdir(dirname(target), { recursive: true })
    await rm(target, { force: true })
    await rename(staged, target)
    await rm(dirname(staged), { recursive: true, force: true })
  }

  async probe(assetId: string): Promise<MediaProbe> {
    const staged = this.stagingPath(assetId)
    const committed = this.keyPath(sourceKeyOf(assetId))
    return probeMedia((await exists(staged)) ? staged : committed)
  }

  async finalizeUpload(input: {
    assetId: string
    expectedBytes: number
    expectedSha256?: string | undefined
  }): Promise<{ byteSize: number; sha256: string; probe: MediaProbe }> {
    const path = this.keyPath(sourceKeyOf(input.assetId))
    const info = await stat(path).catch(() => null)
    if (!info) throw badRequest('上传尚未完成，请重试')
    if (info.size !== input.expectedBytes) {
      await this.remove(input.assetId)
      throw badRequest(
        `上传字节数与声明不符（声明 ${input.expectedBytes}，实到 ${info.size}），请重试`,
      )
    }
    const digest = await sha256File(path)
    if (input.expectedSha256 && input.expectedSha256 !== digest) {
      await this.remove(input.assetId)
      throw badRequest('文件摘要与声明不符，已丢弃半成品')
    }
    return { byteSize: info.size, sha256: digest, probe: await probeMedia(path) }
  }

  async discard(assetId: string): Promise<void> {
    await rm(join(this.root, 'staging', assetId), { recursive: true, force: true })
  }

  async remove(assetId: string): Promise<void> {
    await this.discard(assetId)
    await this.removePrefix(sourcesPrefixOf(assetId))
    await this.removePrefix(hlsPrefixOf(assetId))
  }

  /** 只删关键帧目录：原片（sources/<id>/source）与 HLS 不动。 */
  async removeFrames(assetId: string): Promise<void> {
    await this.removePrefix(framesPrefixOf(assetId))
  }

  async materialize(key: string): Promise<string> {
    return this.keyPath(key)
  }

  async releaseMaterialized(_key: string): Promise<void> {}

  signedReadUrl(_key: string, _expiresAt: Date): string | null {
    return null
  }

  async getBytes(key: string): Promise<Uint8Array | null> {
    try {
      return new Uint8Array(await readFile(this.keyPath(key)))
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw err
    }
  }

  async putBytes(key: string, bytes: Uint8Array): Promise<void> {
    const target = this.keyPath(key)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, bytes)
  }

  async putFile(key: string, localPath: string): Promise<void> {
    const target = this.keyPath(key)
    await mkdir(dirname(target), { recursive: true })
    await moveFile(localPath, target)
  }

  async listPrefix(prefix: string): Promise<string[]> {
    assertSafeKey(prefix)
    const keys: string[] = []
    const walk = async (abs: string, rel: string): Promise<void> => {
      let entries
      try {
        entries = await readdir(abs, { withFileTypes: true })
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return
        throw err
      }
      for (const entry of entries) {
        const childRel = rel === '' ? entry.name : `${rel}/${entry.name}`
        if (entry.isDirectory()) await walk(join(abs, entry.name), childRel)
        else keys.push(`${prefix}/${childRel}`)
      }
    }
    await walk(this.keyPath(prefix), '')
    return keys.sort()
  }

  async removePrefix(prefix: string): Promise<void> {
    assertSafeKey(prefix)
    await rm(this.keyPath(prefix), { recursive: true, force: true })
  }
}

class PayloadTooLarge extends Error {
  constructor() {
    super('文件超出上限')
    this.name = 'PayloadTooLarge'
  }
}

class BytesExceedDeclaration extends Error {
  constructor() {
    super('上传字节数超出声明')
    this.name = 'BytesExceedDeclaration'
  }
}

async function exists(path: string): Promise<boolean> {
  const { stat } = await import('node:fs/promises')
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}
