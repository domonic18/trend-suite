'use client'

import {
  applyMaterialAppendResponse,
  bodyEditResponse,
  courseFiguresResponse,
  courseReadinessResponse,
  figureUploadResponse,
  klineEditResponse,
  materialAppendPreviewResponse,
  productionWorkspaceResponse,
  qualityEvaluateResponse,
  revisionListResponse,
  syncQuotesResponse,
  type ApplyMaterialAppendRequest,
  type ApplyMaterialAppendResponse,
  type BodyEditResponse,
  type CourseFiguresResponse,
  type CourseReadiness,
  type FigureBlockPatchRequest,
  type FigureUploadResponse,
  type KlineEditRequest,
  type KlineEditResponse,
  type MaterialAppendPreviewResponse,
  type ProductionWorkspaceView,
  type RevertRequest,
  type RevisionListResponse,
  type SectionBodyEditRequest,
  type SectionQualityRecord,
  type SyncQuotesResponse,
} from '@trend-suite/contracts'
import { apiRequest } from '@/features/lib/http'

/** 制作工作区（节行：状态 + 产物计数 + 节运行态 + 总体进度），随对话流事件联动重取。 */
export async function getProductionWorkspace(
  courseId: string,
): Promise<ProductionWorkspaceView> {
  const data = await apiRequest<unknown>(`/v1/admin/content/courses/${courseId}/production`)
  return productionWorkspaceResponse.parse(data).workspace
}

/** 追加素材影响面只读预览（T9）：哪些节会被重评 + 活跃态 + 历史决策。 */
export async function getMaterialAppendPreview(
  courseId: string,
  assetId: string,
): Promise<MaterialAppendPreviewResponse> {
  const data = await apiRequest<unknown>(
    `/v1/admin/content/courses/${courseId}/append/preview?assetId=${encodeURIComponent(assetId)}`,
  )
  return materialAppendPreviewResponse.parse(data)
}

/** 执行追加素材三选一（A 只补这节 / B 重做课程骨架 / C 只入库暂不生产）。 */
export async function applyMaterialAppend(
  courseId: string,
  input: ApplyMaterialAppendRequest,
): Promise<ApplyMaterialAppendResponse> {
  const data = await apiRequest<unknown>(`/v1/admin/content/courses/${courseId}/append`, {
    method: 'POST',
    body: JSON.stringify(input),
  })
  return applyMaterialAppendResponse.parse(data)
}

/** 发布就绪度（T15）：五道门禁按节聚合 + 待办数 + 内容指纹；只看已生产节。 */
export async function getCourseReadiness(courseId: string): Promise<CourseReadiness> {
  const data = await apiRequest<unknown>(`/v1/admin/content/courses/${courseId}/readiness`)
  return courseReadinessResponse.parse(data).readiness
}

/** 质量复评（T12）：改完产物后重跑复核员，覆盖上次结果；没有通过校验的正文 409。 */
export async function reevaluateSectionQuality(
  courseId: string,
  sectionId: string,
): Promise<SectionQualityRecord> {
  const data = await apiRequest<unknown>(
    `/v1/admin/content/courses/${courseId}/production/sections/${sectionId}/quality/evaluate`,
    { method: 'POST' },
  )
  return qualityEvaluateResponse.parse(data).quality
}

/**
 * 直连同步节行情（右栏 K 线页签「同步行情」）：不经 Agent 工作流，直接拉行情源
 * 写缓存并回显——教师当场看到 K 线，不等一轮对话与任务重投。
 */
export async function syncSectionQuotes(
  courseId: string,
  sectionId: string,
): Promise<SyncQuotesResponse> {
  const data = await apiRequest<unknown>(
    `/v1/admin/content/courses/${courseId}/production/sections/${sectionId}/quotes/sync`,
    { method: 'POST' },
  )
  return syncQuotesResponse.parse(data)
}

// ---------------------------------------------------------------- 轻量编辑（T17）

const sectionBase = (courseId: string, sectionId: string) =>
  `/v1/admin/content/courses/${courseId}/production/sections/${sectionId}`

/** 保存正文（源码模式）：措辞 / 样式放行，结构性改动 422，hash 不符 409。 */
export async function saveSectionBody(
  courseId: string,
  sectionId: string,
  input: SectionBodyEditRequest,
): Promise<BodyEditResponse> {
  const data = await apiRequest<unknown>(`${sectionBase(courseId, sectionId)}/body`, {
    method: 'PUT',
    body: JSON.stringify(input),
  })
  return bodyEditResponse.parse(data)
}

export async function listSectionRevisions(
  courseId: string,
  sectionId: string,
): Promise<RevisionListResponse> {
  const data = await apiRequest<unknown>(`${sectionBase(courseId, sectionId)}/body/revisions`)
  return revisionListResponse.parse(data)
}

export async function revertSectionRevision(
  courseId: string,
  sectionId: string,
  revisionId: string,
  input: RevertRequest = {},
): Promise<BodyEditResponse> {
  const data = await apiRequest<unknown>(
    `${sectionBase(courseId, sectionId)}/body/revisions/${revisionId}/revert`,
    { method: 'POST', body: JSON.stringify(input) },
  )
  return bodyEditResponse.parse(data)
}

/** 图示块换图 / 删图（服务端定位块行，教师不必手改容器块）。 */
export async function patchFigureBlock(
  courseId: string,
  sectionId: string,
  input: FigureBlockPatchRequest,
): Promise<BodyEditResponse> {
  const data = await apiRequest<unknown>(`${sectionBase(courseId, sectionId)}/body/figure-block`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  })
  return bodyEditResponse.parse(data)
}

/** 图片上传一步到位：raw body PUT，类型由服务端按魔数识别。 */
export async function uploadFigure(
  courseId: string,
  sectionId: string,
  file: File,
): Promise<FigureUploadResponse> {
  const data = await apiRequest<unknown>(
    `${sectionBase(courseId, sectionId)}/figures/upload?name=${encodeURIComponent(file.name)}`,
    { method: 'PUT', body: file, headers: { 'content-type': file.type || 'application/octet-stream' } },
  )
  return figureUploadResponse.parse(data)
}

/** 课程图示库（跨节选图用）。 */
export async function listCourseFigures(courseId: string): Promise<CourseFiguresResponse> {
  const data = await apiRequest<unknown>(`/v1/admin/content/courses/${courseId}/figures`)
  return courseFiguresResponse.parse(data)
}

/** 案例股属性编辑：改代码 / 周期 / 起始时间，服务端复检 + 重读 + 重证断言。 */
export async function editCaseStock(
  courseId: string,
  sectionId: string,
  input: KlineEditRequest,
): Promise<KlineEditResponse> {
  const data = await apiRequest<unknown>(`${sectionBase(courseId, sectionId)}/case-stocks`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  })
  return klineEditResponse.parse(data)
}

