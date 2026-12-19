import 'server-only'

/** 直传目标：浏览器 PUT 字节到此地址，字节不经业务进程内存中转（arch/05 §3.1）。 */
export type UploadTarget = {
  method: 'PUT'
  url: string
  headers: Record<string, string>
  expiresAt: string
}

/** 媒体校验结果（arch/05 §3.3）。 */
export type MediaProbe = {
  videoOk: boolean
  audioOk: boolean
  durationS: number | null
}

/**
 * 媒体存储抽象（arch/05 §3.2）：接口不变，切换只换实现。
 * local = 本地文件系统；cos = 对象存储（预签名直传）。
 *
 * 寻址单位是对象键（见 `./keys`），不是本地路径：落库的 source_path / hls_path /
 * media_frames.path / figures.path 全是键；任何「需要本地文件」的加工（ffmpeg、
 * ffprobe、ASR）先经 `materialize` 把对象变成本地可读路径。
 */
export interface MediaStore {
  readonly kind: 'local' | 'cos'

  /** 签发直传目标：本地模式指向应用自身的 PUT 路由，字节边收边落盘。 */
  uploadTarget(input: {
    assetId: string
    byteSize: number
    sha256?: string | undefined
    expiresAt: Date
  }): UploadTarget

  /** 接收直传字节并落暂存位：流式写盘，不在内存里攒全量。 */
  receiveUpload(input: {
    assetId: string
    body: ReadableStream<Uint8Array>
    /** 硬上限（2GiB）：超了是 413。 */
    maxBytes: number
    /** 声明字节数：超了是 400（与声明不符）。 */
    declaredBytes: number
    sha256?: string | undefined
  }): Promise<{ byteSize: number; sha256: string }>

  /** 校验通过后原子提交到正式位（同一卷内 rename）。 */
  commit(assetId: string): Promise<void>

  /** 媒体流与时长校验。 */
  probe(assetId: string): Promise<MediaProbe>

  /**
   * 直传收尾（COS 模式：对象已由预签名 PUT 直写正式键）：校验对象字节数与摘要、
   * 跑 probe 后返回结果；校验不过删对象并抛 400。本地模式上传由 receiveUpload
   * 同步完成，这里仅作防御性实现。
   */
  finalizeUpload(input: {
    assetId: string
    expectedBytes: number
    expectedSha256?: string | undefined
  }): Promise<{ byteSize: number; sha256: string; probe: MediaProbe }>

  /** 清掉半成品暂存字节（上传中断、字节数不符）：不动正式位，素材行留着可重试。 */
  discard(assetId: string): Promise<void>

  /** 删掉素材的全部字节（暂存位 + 正式位：源视频、关键帧、HLS）：素材行作废时用。 */
  remove(assetId: string): Promise<void>

  /** 只删关键帧字节：删「关键帧」这一段的结果时用，原片与其余产物不动。 */
  removeFrames(assetId: string): Promise<void>

  /** 把对象键变成本地可读路径（ffmpeg / ffprobe / ASR 用）：本地模式直接给落盘路径，COS 下载到临时区。 */
  materialize(key: string): Promise<string>

  /** 释放 materialize 下载的本地副本（本地模式 no-op：落盘即正式位）。 */
  releaseMaterialized(key: string): Promise<void>

  /**
   * 读直连签名（arch/05 §3.2）：返回对象键的预签名 GET 地址，浏览器 302 直连对象存储
   * 取字节；local 模式返回 null（调用方走 getBytes 代理）。COS 模式只签
   * `isSignableKey` 白名单内的键（源视频永不出签）。
   */
  signedReadUrl(key: string, expiresAt: Date): string | null

  /** 读对象字节（图示、关键帧、HLS playlist 与分片）：对象不存在返回 null。 */
  getBytes(key: string): Promise<Uint8Array | null>

  /** 写对象字节（图示成图等小对象）。 */
  putBytes(key: string, bytes: Uint8Array): Promise<void>

  /** 把本地文件发布到对象键（HLS 产物、关键帧）。发布后本地源文件不再保证存在，调用方按 force 清理。 */
  putFile(key: string, localPath: string): Promise<void>

  /** 列前缀下的全部对象键（HLS 就绪校验等）。前缀不存在返回空数组。 */
  listPrefix(prefix: string): Promise<string[]>

  /** 删前缀下的全部对象（含半成品）。 */
  removePrefix(prefix: string): Promise<void>
}
