/**
 * 媒体读路径契约（arch/04 §3.2）：云端签发的相对媒体地址形态与学员端 Host 代理的
 * 放行清单同源——签发方（云端 figure/frame/hls 签名器）与消费方（coach 媒体代理改写与
 * 白名单）只用这里的构造器与匹配器，避免两边各写一份正则再次漂移。
 */

/** 云端媒体读命名空间前缀：插件页面把 `/v1/media/*` 改写成 Host 代理地址。 */
export const MEDIA_PUBLIC_PREFIX = '/v1/media'

/** HLS playlist 与分片：`/v1/media/hls/<assetId>/<file>`（.m3u8 / .ts）。 */
export const cloudHlsMediaPathPattern = /^\/v1\/media\/hls\/[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+$/
/** 图示成图（generated / uploaded）：`/v1/media/figures/<figureId>`。 */
export const cloudFigureMediaPathPattern = /^\/v1\/media\/figures\/[A-Za-z0-9_-]+$/
/** 关键帧：`/v1/media/frames/<assetId>/<frameId>`。 */
export const cloudFrameMediaPathPattern = /^\/v1\/media\/frames\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/
/** 课程封面：`/v1/media/covers/<courseId>`。 */
export const cloudCoverMediaPathPattern = /^\/v1\/media\/covers\/[A-Za-z0-9_-]+$/
/** 对象存储上的 HLS 分片（COS 直链）：`/hls/<assetId>/<file>`。 */
export const objectStoreHlsPathPattern = /^\/hls\/[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+$/

export function hlsMediaPath(assetId: string, file = 'index.m3u8'): string {
  return `${MEDIA_PUBLIC_PREFIX}/hls/${assetId}/${file}`
}

export function figureMediaPath(figureId: string): string {
  return `${MEDIA_PUBLIC_PREFIX}/figures/${figureId}`
}

export function frameMediaPath(assetId: string, frameId: string): string {
  return `${MEDIA_PUBLIC_PREFIX}/frames/${assetId}/${frameId}`
}

export function coverMediaPath(courseId: string): string {
  return `${MEDIA_PUBLIC_PREFIX}/covers/${courseId}`
}

/** 是否为云端媒体相对地址（签名在查询串，路径须过 `isAllowedCloudMediaPath` 才放行）。 */
export function isCloudMediaPath(path: string): boolean {
  return path.startsWith(`${MEDIA_PUBLIC_PREFIX}/`)
}

export function isCloudHlsMediaPath(path: string): boolean {
  return cloudHlsMediaPathPattern.test(path)
}

/** 云端媒体路径白名单：HLS / 图示成图 / 关键帧 / 课程封面四种固定形态，其余不放行。 */
export function isAllowedCloudMediaPath(path: string): boolean {
  return (
    cloudHlsMediaPathPattern.test(path) ||
    cloudFigureMediaPathPattern.test(path) ||
    cloudFrameMediaPathPattern.test(path) ||
    cloudCoverMediaPathPattern.test(path)
  )
}

export function isObjectStoreHlsPath(path: string): boolean {
  return objectStoreHlsPathPattern.test(path)
}
