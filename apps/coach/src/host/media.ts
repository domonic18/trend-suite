import type { IncomingMessage, ServerResponse } from 'node:http'
import { CoachError } from './errors.js'
import { COACH_API_PREFIX } from '../shared/model.js'

/**
 * 播放媒体同源代理：DSH 页面运行在宿主源（如 127.0.0.1:3080），而 HLS 与对象存储
 * 都没有 CORS 头，浏览器跨源拉流会被拦。playlist 与分片统一经 Host BFF 转发，
 * Node 侧无 CORS；playlist 里的分片 URI（本地模式相对、COS 模式绝对）逐行改写成
 * 代理地址。远程分片只放行对象存储 `/hls/<assetId>/<file>` 形态，避免开放代理。
 */

const HLS_CLOUD_PATH = /^\/v1\/media\/hls\/[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+$/
/** 图示成图与关键帧：签名在查询串（exp/sig），路径只放行这两种固定形态。 */
const FIGURE_CLOUD_PATH = /^\/v1\/media\/figures\/[A-Za-z0-9_-]+$/
const FRAME_CLOUD_PATH = /^\/v1\/media\/frames\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/
const HLS_OBJECT_PATH = /^\/hls\/[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+$/
const OBJECT_STORE_HOST = /(^|\.)myqcloud\.com$/i
const MEDIA_TIMEOUT_MS = 30_000

export interface MediaProxyOptions {
  cloudBaseUrl: string
  fetchImpl?: typeof fetch
}

export async function proxyMediaRequest(
  _req: IncomingMessage,
  res: ServerResponse,
  path: string,
  search: string,
  options: MediaProxyOptions,
): Promise<void> {
  const cloudOrigin = new URL(options.cloudBaseUrl)
  const target = resolveTarget(path, search, cloudOrigin)
  const fetcher = options.fetchImpl ?? fetch
  let upstream: Response
  try {
    upstream = await fetcher(target.href, {
      method: 'GET',
      headers: { accept: '*/*' },
      redirect: 'follow',
      signal: AbortSignal.timeout(MEDIA_TIMEOUT_MS),
    })
  } catch {
    throw new CoachError('media_upstream_unreachable', 502, '媒体源暂时不可达')
  }
  if (!upstream.ok) {
    await upstream.body?.cancel().catch(() => undefined)
    throw upstream.status === 404
      ? new CoachError('media_not_found', 404, '媒体文件不存在')
      : new CoachError('media_upstream_failed', 502, '媒体源返回错误')
  }
  const contentType = upstream.headers.get('content-type') ?? 'application/octet-stream'
  if (contentType.includes('mpegurl') || target.pathname.endsWith('.m3u8')) {
    const playlist = await upstream.text()
    writeMedia(
      res,
      200,
      { 'content-type': 'application/vnd.apple.mpegurl', 'cache-control': 'private, no-store' },
      rewritePlaylist(playlist, target, cloudOrigin),
    )
    return
  }
  const bytes = Buffer.from(await upstream.arrayBuffer())
  writeMedia(
    res,
    200,
    {
      'content-type': contentType,
      'cache-control': 'private, max-age=600',
      'content-length': String(bytes.length),
    },
    bytes,
  )
}

function resolveTarget(path: string, search: string, cloudOrigin: URL): URL {
  if (path === '/media/remote') return resolveRemote(new URLSearchParams(search).get('u'), cloudOrigin)
  const upstreamPath = path.startsWith('/media/v1/media/') ? path.slice('/media'.length) : ''
  if (
    !HLS_CLOUD_PATH.test(upstreamPath) &&
    !FIGURE_CLOUD_PATH.test(upstreamPath) &&
    !FRAME_CLOUD_PATH.test(upstreamPath)
  ) {
    throw new CoachError('not_found', 404, '接口不存在')
  }
  const target = new URL(`${upstreamPath}${search}`, cloudOrigin)
  if (target.origin !== cloudOrigin.origin) {
    throw new CoachError('forbidden', 403, '媒体地址不在云端源')
  }
  return target
}

function resolveRemote(raw: string | null, cloudOrigin: URL): URL {
  if (raw === null || raw === '') throw new CoachError('invalid_request', 400, '缺少媒体地址')
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    throw new CoachError('invalid_request', 400, '媒体地址不合法')
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new CoachError('forbidden', 403, '不允许代理带凭据的媒体地址')
  }
  const sameCloud = parsed.origin === cloudOrigin.origin && HLS_CLOUD_PATH.test(parsed.pathname)
  const objectStore =
    parsed.protocol === 'https:' &&
    OBJECT_STORE_HOST.test(parsed.hostname) &&
    HLS_OBJECT_PATH.test(parsed.pathname)
  if (!sameCloud && !objectStore) {
    throw new CoachError('forbidden', 403, '不允许代理该媒体地址')
  }
  return parsed
}

function rewritePlaylist(playlist: string, playlistUrl: URL, cloudOrigin: URL): string {
  return playlist
    .split('\n')
    .map((line) => {
      const trimmed = line.trim()
      if (trimmed === '' || trimmed.startsWith('#')) return line
      let resolved: URL
      try {
        resolved = new URL(trimmed, playlistUrl)
      } catch {
        return line
      }
      if (resolved.origin === cloudOrigin.origin && resolved.pathname.startsWith('/v1/media/hls/')) {
        return `${COACH_API_PREFIX}/media${resolved.pathname}${resolved.search}`
      }
      return `${COACH_API_PREFIX}/media/remote?u=${encodeURIComponent(resolved.href)}`
    })
    .join('\n')
}

function writeMedia(
  res: ServerResponse,
  status: number,
  headers: Record<string, string>,
  body: string | Buffer,
): void {
  if (res.writableEnded || res.destroyed) return
  res.writeHead(status, { ...headers, 'x-content-type-options': 'nosniff' })
  res.end(body)
}
