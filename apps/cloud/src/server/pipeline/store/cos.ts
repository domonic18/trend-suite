import 'server-only'
import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, readFile, rm, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { getEnv } from '@/env'
import { badRequest } from '@/server/lib/http'
import { sha256File } from '@/server/lib/hash-file'
import { workRoot } from '../processing/paths'
import { probeMedia } from '../probe'
import { CosNotReadyError } from './errors'
import { assertSafeKey, framesPrefixOf, hlsPrefixOf, isSignableKey, sourcesPrefixOf, sourceKeyOf } from './keys'
import { presignUrl, signedHeaders, type SigV4Credentials } from './sigv4'
import type { MediaProbe, MediaStore, UploadTarget } from './types'

export { CosNotReadyError } from './errors'

/**
 * COS 对象存储实现（arch/05 §3.2，S3 兼容 + SigV4）：
 * - 服务端调用走同地域内网端点（COS_ENDPOINT），预签名地址走浏览器可达的公网端点
 *   （COS_PUBLIC_ENDPOINT，缺省按 region 推导）——内网端点浏览器不可达；
 * - 预签名 PUT 直接写正式键 `sources/<assetId>/source`，收尾由 finalizeUpload 做
 *   （HEAD 校验字节数 → 下载算摘要 → ffprobe → 临时文件即删）；
 * - materialize 下载到工作区 `materialized/<key>`，用完 releaseMaterialized 删。
 *
 * 桶 CORS 需放开工作台域名的 PUT 与站点域名的 GET（见 docs/arch/05 §3.2）。
 */
export class CosMediaStore implements MediaStore {
  readonly kind = 'cos' as const

  constructor(readonly config: CosConfig) {}

  static fromEnv(): CosMediaStore {
    const env = getEnv()
    const missing = (
      [
        ['COS_BUCKET', env.COS_BUCKET],
        ['COS_REGION', env.COS_REGION],
        ['COS_ENDPOINT', env.COS_ENDPOINT],
        ['COS_SECRET_ID', env.COS_SECRET_ID],
        ['COS_SECRET_KEY', env.COS_SECRET_KEY],
      ] as const
    )
      .filter(([, value]) => !value)
      .map(([name]) => name)
    if (missing.length > 0) {
      throw new Error(`COS 未配置完整：缺 ${missing.join('、')}`)
    }
    return new CosMediaStore({
      bucket: env.COS_BUCKET as string,
      region: env.COS_REGION as string,
      endpoint: env.COS_ENDPOINT as string,
      publicEndpoint:
        env.COS_PUBLIC_ENDPOINT ?? `https://cos.${env.COS_REGION as string}.myqcloud.com`,
      secretId: env.COS_SECRET_ID as string,
      secretKey: env.COS_SECRET_KEY as string,
    })
  }

  private get credentials(): SigV4Credentials {
    return {
      secretId: this.config.secretId,
      secretKey: this.config.secretKey,
      region: this.config.region,
    }
  }

  /** 桶域端点：bucket 为空时按路径风格直连（仅测试桩用）。 */
  private origin(endpoint: string): string {
    const url = new URL(endpoint)
    const hostname =
      this.config.bucket === '' || url.hostname.startsWith(`${this.config.bucket}.`)
        ? url.hostname
        : `${this.config.bucket}.${url.hostname}`
    return `${url.protocol}//${hostname}${url.port ? `:${url.port}` : ''}`
  }

  /** 服务端签名请求（key 为空串表示桶级操作，如列前缀）。 */
  private async request(
    method: string,
    key: string,
    options: { query?: Record<string, string>; body?: Uint8Array; contentType?: string } = {},
  ): Promise<Response> {
    const safeKey = key === '' ? '' : assertSafeKey(key)
    const path = `/${safeKey}`
    const payloadHash = options.body ? sha256Of(options.body) : EMPTY_SHA256
    const origin = this.origin(this.config.endpoint)
    const host = new URL(origin).host
    const headers = signedHeaders({
      method,
      host,
      path,
      ...(options.query ? { query: options.query } : {}),
      payloadHash,
      credentials: this.credentials,
    })
    const queryString = options.query ? encodeQuery(options.query) : ''
    const url = `${origin}${encodePath(path)}${queryString ? `?${queryString}` : ''}`
    return fetch(url, {
      method,
      headers: {
        ...(options.contentType ? { 'content-type': options.contentType } : {}),
        ...headers,
      },
      ...(options.body ? { body: options.body as BodyInit } : {}),
    })
  }

  uploadTarget(input: {
    assetId: string
    byteSize: number
    sha256?: string | undefined
    expiresAt: Date
  }): UploadTarget {
    const key = sourceKeyOf(input.assetId)
    const expiresIn = Math.max(
      60,
      Math.min(7 * 24 * 3600, Math.floor((input.expiresAt.getTime() - Date.now()) / 1000)),
    )
    const baseUrl = this.origin(this.config.publicEndpoint)
    const url = presignUrl({
      method: 'PUT',
      baseUrl,
      host: new URL(baseUrl).host,
      path: `/${key}`,
      expiresSeconds: expiresIn,
      credentials: this.credentials,
    })
    return { method: 'PUT', url, headers: {}, expiresAt: input.expiresAt.toISOString() }
  }

  /** 读直连（arch/05 §3.2）：分片 / 图示 / 关键帧的预签名 GET，走公网端点；白名单外的键拒签。 */
  signedReadUrl(key: string, expiresAt: Date): string | null {
    const safeKey = assertSafeKey(key)
    if (!isSignableKey(safeKey)) {
      throw new Error(`对象键不在读签名白名单内：${safeKey}`)
    }
    const expiresIn = Math.max(
      60,
      Math.min(7 * 24 * 3600, Math.floor((expiresAt.getTime() - Date.now()) / 1000)),
    )
    const baseUrl = this.origin(this.config.publicEndpoint)
    return presignUrl({
      method: 'GET',
      baseUrl,
      host: new URL(baseUrl).host,
      path: `/${safeKey}`,
      expiresSeconds: expiresIn,
      credentials: this.credentials,
    })
  }

  /** COS 模式浏览器直传预签名地址；本路由不接收字节（service 层先行拒绝）。 */
  async receiveUpload(_input: {
    assetId: string
    body: ReadableStream<Uint8Array>
    maxBytes: number
    declaredBytes: number
    sha256?: string | undefined
  }): Promise<{ byteSize: number; sha256: string }> {
    throw new CosNotReadyError()
  }

  /** 直传字节已由预签名 PUT 直写正式键，无暂存位要提交。 */
  async commit(_assetId: string): Promise<void> {}

  async probe(assetId: string): Promise<MediaProbe> {
    const key = sourceKeyOf(assetId)
    const local = await this.materialize(key)
    try {
      return await probeMedia(local)
    } finally {
      await this.releaseMaterialized(key)
    }
  }

  async discard(_assetId: string): Promise<void> {}

  async remove(assetId: string): Promise<void> {
    await this.removePrefix(sourcesPrefixOf(assetId))
    await this.removePrefix(hlsPrefixOf(assetId))
  }

  async removeFrames(assetId: string): Promise<void> {
    await this.removePrefix(framesPrefixOf(assetId))
  }

  async materialize(key: string): Promise<string> {
    const safe = assertSafeKey(key)
    const target = join(workRoot(), 'materialized', safe)
    await mkdir(dirname(target), { recursive: true })
    await this.downloadToFile(safe, target)
    return target
  }

  async releaseMaterialized(key: string): Promise<void> {
    try {
      const safe = assertSafeKey(key)
      await rm(join(workRoot(), 'materialized', safe), { force: true })
    } catch {
      /* 清理失败不影响任务结果（startWorker 启动清扫兜底） */
    }
  }

  /**
   * 直传收尾（COS 模式）：对象已在正式键上——HEAD 校验字节数、下载算 SHA-256
   * 并跑 ffprobe。校验不过即删对象并 400；返回结果交 service 判 probe 与落库。
   */
  async finalizeUpload(input: {
    assetId: string
    expectedBytes: number
    expectedSha256?: string | undefined
  }): Promise<{ byteSize: number; sha256: string; probe: MediaProbe }> {
    const key = sourceKeyOf(input.assetId)
    const head = await this.headObject(key)
    if (!head) throw badRequest('上传尚未完成，请重试')
    if (head.contentLength !== input.expectedBytes) {
      await this.removeObject(key)
      throw badRequest(
        `上传字节数与声明不符（声明 ${input.expectedBytes}，实到 ${head.contentLength}），请重试`,
      )
    }
    const temp = join(workRoot(), 'finalize', input.assetId, 'source')
    await mkdir(dirname(temp), { recursive: true })
    try {
      await this.downloadToFile(key, temp)
      const size = (await stat(temp)).size
      if (size !== input.expectedBytes) {
        await this.removeObject(key)
        throw badRequest(
          `上传字节数与声明不符（声明 ${input.expectedBytes}，实到 ${size}），请重试`,
        )
      }
      const digest = await sha256File(temp)
      if (input.expectedSha256 && input.expectedSha256 !== digest) {
        await this.removeObject(key)
        throw badRequest('文件摘要与声明不符，已丢弃半成品')
      }
      const probe = await probeMedia(temp)
      return { byteSize: size, sha256: digest, probe }
    } finally {
      await rm(dirname(temp), { recursive: true, force: true })
    }
  }

  async getBytes(key: string): Promise<Uint8Array | null> {
    const res = await this.request('GET', key)
    if (res.status === 404) return null
    if (!res.ok) throw await cosError('读取对象失败', res)
    return new Uint8Array(await res.arrayBuffer())
  }

  async putBytes(key: string, bytes: Uint8Array): Promise<void> {
    const res = await this.request('PUT', key, {
      body: bytes,
      contentType: 'application/octet-stream',
    })
    if (!res.ok) throw await cosError('写入对象失败', res)
  }

  async putFile(key: string, localPath: string): Promise<void> {
    const bytes = new Uint8Array(await readFile(localPath))
    await this.putBytes(key, bytes)
  }

  async listPrefix(prefix: string): Promise<string[]> {
    const safePrefix = prefix.replace(/\/+$/, '')
    if (safePrefix !== '') assertSafeKey(safePrefix)
    const keys: string[] = []
    let token: string | undefined
    do {
      const query: Record<string, string> = { 'list-type': '2' }
      if (safePrefix !== '') query.prefix = `${safePrefix}/`
      if (token) query['continuation-token'] = token
      const res = await this.request('GET', '', { query })
      if (!res.ok) throw await cosError('列对象失败', res)
      const xml = await res.text()
      for (const match of xml.matchAll(/<Key>([\s\S]*?)<\/Key>/g)) {
        const key = decodeXml(match[1] ?? '')
        if (key !== '') keys.push(key)
      }
      const truncated = /<IsTruncated>true<\/IsTruncated>/.test(xml)
      token = truncated
        ? decodeXml(
            xml.match(/<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/)?.[1] ?? '',
          ) || undefined
        : undefined
    } while (token)
    return keys.sort()
  }

  async removePrefix(prefix: string): Promise<void> {
    const keys = await this.listPrefix(prefix)
    const concurrency = 8
    let cursor = 0
    const worker = async (): Promise<void> => {
      for (;;) {
        const index = cursor
        cursor += 1
        if (index >= keys.length) return
        await this.removeObject(keys[index]!)
      }
    }
    await Promise.all(Array.from({ length: Math.min(concurrency, keys.length) }, () => worker()))
  }

  private async headObject(key: string): Promise<{ contentLength: number } | null> {
    const res = await this.request('HEAD', key)
    if (res.status === 404) return null
    if (!res.ok) throw await cosError('读取对象头失败', res)
    const raw = res.headers.get('content-length')
    return { contentLength: raw === null ? -1 : Number(raw) }
  }

  private async removeObject(key: string): Promise<void> {
    const res = await this.request('DELETE', key)
    if (!res.ok && res.status !== 404) throw await cosError('删除对象失败', res)
  }

  private async downloadToFile(key: string, target: string): Promise<void> {
    const res = await this.request('GET', key)
    if (res.status === 404) throw new Error(`对象不存在：${key}`)
    if (!res.ok) throw await cosError('下载对象失败', res)
    if (!res.body) throw new Error(`下载对象响应为空：${key}`)
    await pipeline(
      Readable.fromWeb(res.body as import('node:stream/web').ReadableStream),
      createWriteStream(target),
    )
  }
}

export type CosConfig = {
  bucket: string
  region: string
  /** 服务端内网端点（不含桶前缀的协议+主机，如 https://cos-internal.<region>.myqcloud.com）。 */
  endpoint: string
  /** 浏览器可达的公网端点（预签名地址用）；缺省 https://cos.<region>.myqcloud.com。 */
  publicEndpoint: string
  secretId: string
  secretKey: string
}

const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'

function sha256Of(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  )
}

function encodePath(path: string): string {
  return path
    .split('/')
    .map((segment) => encodeRfc3986(decodeURIComponent(segment)))
    .join('/')
}

function encodeQuery(query: Record<string, string>): string {
  return Object.keys(query)
    .sort()
    .map((name) => `${encodeRfc3986(name)}=${encodeRfc3986(query[name] ?? '')}`)
    .join('&')
}

function decodeXml(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

class CosRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(`${message}（${status}）`)
    this.name = 'CosRequestError'
  }
}

async function cosError(message: string, res: Response): Promise<CosRequestError> {
  const detail = await res.text().catch(() => '')
  return new CosRequestError(`${message}${detail ? `：${detail.slice(0, 120)}` : ''}`, res.status)
}
