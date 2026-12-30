/**
 * 媒体对象键（arch/05 §3.2）：MediaStore 的寻址单位是「对象键」而不是本地路径——
 * 数据库（media_assets.source_path / hls_path、media_frames.path、figures.path）
 * 一律只存键，本地文件系统实现落 `<root>/<key>`，COS 实现落桶内同名对象。
 * 本地布局与键一一对应，切换实现时存量行不需要改语义。
 */

export function sourceKeyOf(assetId: string): string {
  return `${sourcesPrefixOf(assetId)}/source`
}

export function sourcesPrefixOf(assetId: string): string {
  return `sources/${assetId}`
}

export function framesPrefixOf(assetId: string): string {
  return `${sourcesPrefixOf(assetId)}/frames`
}

export function frameKeyOf(assetId: string, atMs: number): string {
  return `${framesPrefixOf(assetId)}/${atMs}.jpg`
}

export function hlsPrefixOf(assetId: string): string {
  return `hls/${assetId}`
}

export function hlsKeyOf(assetId: string): string {
  return `${hlsPrefixOf(assetId)}/index.m3u8`
}

export function figuresPrefixOf(figureId: string): string {
  return `figures/${figureId}`
}

export function figureKeyOf(figureId: string, name: string): string {
  return `${figuresPrefixOf(figureId)}/${name}`
}

export function coversPrefixOf(courseId: string): string {
  return `covers/${courseId}`
}

/** 课程封面键：每课一个对象，换图时先清前缀再写（扩展名按魔数定）。 */
export function coverKeyOf(courseId: string, ext: string): string {
  return `${coversPrefixOf(courseId)}/cover.${ext}`
}

/** 对象键安全校验：禁绝对路径、空段与 `.`/`..` 段（路由参数拼出的键必须过这里）。 */
export function assertSafeKey(key: string): string {
  if (
    key === '' ||
    key.startsWith('/') ||
    key.endsWith('/') ||
    key.split('/').some((seg) => seg === '' || seg === '.' || seg === '..')
  ) {
    throw new Error(`非法对象键：${key}`)
  }
  return key
}

/**
 * 读签名白名单（arch/05 §3.2 签名范围隔离）：只有 HLS 分片、关键帧、图示成图、课程封面可签。
 * 源视频 `sources/<assetId>/source` 永不进签名范围——换任何参数都签不出来。
 */
export function isSignableKey(key: string): boolean {
  if (key.endsWith('/')) return false
  return (
    /^hls\/[^/]+\/[^/]+$/.test(key) ||
    /^figures\/[^/]+\/[^/]+$/.test(key) ||
    /^covers\/[^/]+\/[^/]+$/.test(key) ||
    /^sources\/[^/]+\/frames\/[^/]+$/.test(key)
  )
}
