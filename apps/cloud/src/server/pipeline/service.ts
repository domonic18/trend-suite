import 'server-only'
import {
  MAX_MEDIA_BYTES,
  type MediaAssetView,
  type MediaUploadTarget,
  type SessionUser,
} from '@trend-suite/contracts'
import { getCourseForUser } from '@/server/content/service'
import { badRequest, HttpError, notFound, unprocessableMedia, unsupportedMediaType } from '@/server/lib/http'
import { queryOne } from '@/server/lib/db'
import { newId } from '@/server/lib/ids'
import { getEnv } from '@/env'
import { ProbeUnavailableError } from './probe'
import { assertAssetAccess } from './access'
import * as repo from './repo'
import { assetViewOf, assetViewsOf } from './asset-view'
import { cancelJob, findJobByAsset, listLatestJobs } from './jobs/repo'
import { JOB_KIND } from './jobs/kinds'
import { getMediaStore, sourceKeyOf } from './store'
import {
  signUploadToken,
  uploadSha256HeaderName,
  uploadTokenHeaderName,
  verifyUploadToken,
} from './upload-token'

const UPLOAD_CONTENT_TYPE = 'application/octet-stream'

/**
 * 建素材并签发直传凭据（arch/05 §3.1）。
 * 素材独立上传入库（教师端需求 T4 改写）：courseId 可空，归属关系在建课勾选时建立；
 * 归属跟着上传者走（created_by）。同上传者、同名、同大小的待上传素材直接复用——
 * 重试不产生重复素材。
 */
export async function createAsset(
  user: SessionUser,
  input: {
    courseId?: string | undefined
    fileName: string
    byteSize: number
    sha256?: string | undefined
  },
): Promise<{ asset: MediaAssetView; upload: MediaUploadTarget }> {
  if (input.courseId !== undefined) {
    await getCourseForUser(user, input.courseId)
  }

  const reusable = await repo.findReusableAsset({
    courseId: input.courseId ?? null,
    createdBy: user.id,
    fileName: input.fileName,
    expectedByteSize: input.byteSize,
  })
  const sameDigest =
    reusable !== null &&
    (reusable.expected_sha256 ?? null) === (input.sha256 ?? null)

  const row =
    reusable && sameDigest
      ? reusable
      : await repo.insertAsset({
          id: newId('mediaAsset'),
          ...(input.courseId !== undefined ? { courseId: input.courseId } : {}),
          createdBy: user.id,
          fileName: input.fileName,
          expectedByteSize: input.byteSize,
          expectedSha256: input.sha256,
        })

  // 复用即重开有效期：重试要拿到新凭据，不能抱着上一次签发时的到期点。
  const expiresAt =
    reusable && sameDigest ? await repo.refreshUploadExpiry(row.id) : await expiryOf(row)

  return { asset: await assetViewOf(row), upload: uploadTargetFor(row, expiresAt) }
}

/**
 * 素材列表。
 * courseId 给了就看这门课的素材；不给就是素材库的全局视角——教师名下所有课程的素材。
 */
export async function listAssets(
  user: SessionUser,
  courseId?: string | undefined,
): Promise<MediaAssetView[]> {
  const rows = courseId
    ? await (async () => {
        await getCourseForUser(user, courseId)
        return repo.listAssetsByCourse(courseId)
      })()
    : await repo.listAssetsByOwner(user.role === 'producer' ? user.id : null)
  const jobs = await listLatestJobs(rows.map((row) => row.id))
  return assetViewsOf(rows, jobs)
}

/**
 * 接收直传字节（本地模式：字节边收边落盘，不在内存里攒全量）。
 * 顺序：验签 → 类型 → 字节数 → 摘要 → 媒体校验 → 原子提交 → 落库。
 * 任一步不过都清半成品：字节删掉，素材行删掉，列表里不留残骸。
 */
export async function receiveUpload(
  user: SessionUser,
  assetId: string,
  req: Request,
): Promise<MediaAssetView> {
  const row = await repo.findAssetById(assetId)
  if (!row) throw notFound('素材不存在')
  await assertAssetAccess(user, row)

  const contentType = (req.headers.get('content-type') ?? '').split(';')[0]?.trim()
  if (contentType !== UPLOAD_CONTENT_TYPE) {
    throw unsupportedMediaType(`直传内容类型必须是 ${UPLOAD_CONTENT_TYPE}`)
  }

  const expectedByteSize = row.expected_byte_size === null ? null : Number(row.expected_byte_size)
  if (expectedByteSize === null) {
    throw badRequest('素材缺少字节数声明')
  }
  const expiresAt = await expiryOf(row)
  const token = req.headers.get(uploadTokenHeaderName()) ?? ''
  verifyUploadToken({
    assetId: row.id,
    byteSize: expectedByteSize,
    sha256: row.expected_sha256 ?? undefined,
    expiresAt,
    token,
  })

  const body = req.body
  if (!body) throw badRequest('上传内容为空')

  const store = getMediaStore()
  if (store.kind === 'cos') {
    throw badRequest('COS 模式下字节走预签名直传，上传完成后调用上传确认接口')
  }
  const declaredSha = req.headers.get(uploadSha256HeaderName()) ?? undefined

  let received: { byteSize: number; sha256: string }
  try {
    received = await store.receiveUpload({
      assetId: row.id,
      body,
      maxBytes: MAX_MEDIA_BYTES,
      declaredBytes: expectedByteSize,
      sha256: declaredSha,
    })
  } catch (err) {
    await store.discard(row.id)
    throw err
  }

  if (received.byteSize !== expectedByteSize) {
    await store.discard(row.id)
    throw badRequest(
      `上传字节数与声明不符（声明 ${expectedByteSize}，实到 ${received.byteSize}），请重试`,
    )
  }

  let probe
  try {
    probe = await store.probe(row.id)
  } catch (err) {
    await store.remove(row.id)
    await repo.deleteAsset(row.id)
    if (err instanceof ProbeUnavailableError) {
      throw new HttpError(503, 'internal_error', '媒体校验不可用：服务端缺少 ffprobe')
    }
    throw err
  }

  const maxSeconds = getEnv().PIPELINE_MAX_SOURCE_SECONDS
  const reason = probeReason(probe, maxSeconds)
  if (reason) {
    await store.remove(row.id)
    await repo.deleteAsset(row.id)
    throw unprocessableMedia(reason)
  }

  await store.commit(row.id)
  const updated = await repo.markUploaded(row.id, {
    byteSize: received.byteSize,
    sha256: received.sha256,
    durationS: probe.durationS,
    videoOk: probe.videoOk,
    audioOk: probe.audioOk,
    sourcePath: sourceKeyOf(row.id),
  })
  return assetViewOf(updated)
}

/**
 * 直传确认（COS 模式）：预签名 PUT 成功后由浏览器调用。
 * 收尾校验（对象字节数 / 摘要 / 媒体流与时长）通过才落「已上传」；不过删对象删行。
 */
export async function completeUpload(
  user: SessionUser,
  assetId: string,
): Promise<MediaAssetView> {
  const row = await repo.findAssetById(assetId)
  if (!row) throw notFound('素材不存在')
  await assertAssetAccess(user, row)

  const store = getMediaStore()
  if (store.kind === 'local') {
    throw badRequest('当前为本地存储模式，上传 PUT 成功即已入库，无需确认')
  }
  const expectedByteSize = row.expected_byte_size === null ? null : Number(row.expected_byte_size)
  if (expectedByteSize === null) throw badRequest('素材缺少字节数声明')

  let result
  try {
    result = await store.finalizeUpload({
      assetId: row.id,
      expectedBytes: expectedByteSize,
      expectedSha256: row.expected_sha256 ?? undefined,
    })
  } catch (err) {
    if (err instanceof ProbeUnavailableError) {
      throw new HttpError(503, 'internal_error', '媒体校验不可用：服务端缺少 ffprobe')
    }
    if (err instanceof HttpError && err.status === 400) {
      // 字节数/摘要与声明不符：对象已被存储实现删除，素材行一并清掉不留残骸。
      await repo.deleteAsset(row.id)
    }
    throw err
  }

  const reason = probeReason(result.probe, getEnv().PIPELINE_MAX_SOURCE_SECONDS)
  if (reason) {
    await store.remove(row.id)
    await repo.deleteAsset(row.id)
    throw unprocessableMedia(reason)
  }

  const updated = await repo.markUploaded(row.id, {
    byteSize: result.byteSize,
    sha256: result.sha256,
    durationS: result.probe.durationS,
    videoOk: result.probe.videoOk,
    audioOk: result.probe.audioOk,
    sourcePath: sourceKeyOf(row.id),
  })
  return assetViewOf(updated)
}

/**
 * 删除素材（教师端需求 T20）：行、段落、关键帧、任务与已落盘字节一并清理。
 * 正在加工的先停；已产出理解成果的不可删——课程内容可能引用它，避免悬空。
 */
export async function deleteMaterial(user: SessionUser, assetId: string): Promise<void> {
  const row = await repo.findAssetById(assetId)
  if (!row) throw notFound('素材不存在')
  await assertAssetAccess(user, row)

  if (await hasSourceUnits(assetId)) {
    throw new HttpError(409, 'material_referenced', '素材已产出理解成果，先处置方案引用再删除')
  }

  const job = await findJobByAsset({ assetId, kind: JOB_KIND.ingest })
  if (job && (job.status === 'queued' || job.status === 'running')) {
    await cancelJob(job.id)
  }

  await getMediaStore().remove(assetId)
  await repo.deleteAsset(assetId)
}

/** 理解成果表尚未落建（后续迭代）；落建后这里自然生效，不误删。 */
async function hasSourceUnits(assetId: string): Promise<boolean> {
  const t = await queryOne<{ reg: string | null }>(
    `SELECT to_regclass('public.source_units') AS reg`,
  )
  if (!t?.reg) return false
  const r = await queryOne<{ n: string }>(
    `SELECT COUNT(*) AS n FROM source_units WHERE asset_id = $1`,
    [assetId],
  )
  return Number(r?.n ?? 0) > 0
}

function probeReason(
  probe: { videoOk: boolean; audioOk: boolean; durationS: number | null },
  maxSeconds: number,
): string | null {
  if (!probe.videoOk) return '文件里没有视频流，不是可用的课程录像'
  if (!probe.audioOk) return '文件没有音频轨，转写无法开始；换一个带音轨的版本'
  if (probe.durationS === null) return '读不出媒体时长，文件可能已损坏'
  if (probe.durationS > maxSeconds) {
    return `媒体时长超过上限（${maxSeconds} 秒 / ${maxSeconds / 3600} 小时）`
  }
  return null
}

function uploadTargetFor(row: repo.MediaAssetRow, expiresAt: Date): MediaUploadTarget {
  const byteSize = row.expected_byte_size === null ? 0 : Number(row.expected_byte_size)
  const store = getMediaStore()
  const target = store.uploadTarget({
    assetId: row.id,
    byteSize,
    sha256: row.expected_sha256 ?? undefined,
    expiresAt,
  })
  if (store.kind === 'cos') {
    // 浏览器直传 COS：头不带应用凭据（COS 不认也无处验），PUT 成功后走确认接口收尾。
    return {
      method: 'PUT',
      url: target.url,
      headers: { ...target.headers },
      completeUrl: `/v1/admin/content/media-assets/${row.id}/upload/complete`,
      expiresAt: expiresAt.toISOString(),
    }
  }
  const headers: Record<string, string> = {
    ...target.headers,
    [uploadTokenHeaderName()]: signUploadToken({
      assetId: row.id,
      byteSize,
      sha256: row.expected_sha256 ?? undefined,
      expiresAt,
    }),
  }
  if (row.expected_sha256) headers[uploadSha256HeaderName()] = row.expected_sha256
  return { method: 'PUT', url: target.url, headers, expiresAt: expiresAt.toISOString() }
}

/**
 * 直传凭据到期点：只从库里读，签发与校验读同一行才算得出同一个值。
 * 老素材行没有这列时补写一次。
 */
async function expiryOf(row: repo.MediaAssetRow): Promise<Date> {
  if (row.upload_expires_at !== null) return row.upload_expires_at
  return repo.refreshUploadExpiry(row.id)
}
