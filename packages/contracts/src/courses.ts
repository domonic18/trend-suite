import { z } from 'zod'
import { courseStatus } from './enums'
import { idShape } from './ids'
import { coursewareFormat } from './deck'

export const createCourseRequest = z.object({
  title: z.string().min(1, '课程名称必填').max(120, '课程名称最长 120 个字符'),
  /**
   * 目录先验（可选）：建课时粘贴的两级目录（章 / 节）。
   * 之后起草方案直接用它做骨架——教师原文优先，Agent 不改目录。
   */
  outlineText: z.string().max(20000, '目录最长 20000 个字符').optional(),
  /** 课程目标（可选）：建课时就给 Agent 方向，留空则到方案页再填。 */
  goal: z.string().max(2000, '课程目标最长 2000 个字符').optional(),
})

export const updateCourseRequest = z.object({
  title: z.string().min(1, '课程名称必填').max(120, '课程名称最长 120 个字符'),
})

/**
 * 课程主题色（教师端需求，仿 ai-presentaions 的主题板）：课件正文、配图卡片、
 * 预览页背景按主题色呈现；存课程级，预览页与制作台都可切换。
 */
export const courseThemeIds = ['classic', 'indigo', 'cyan', 'violet', 'amber', 'rose'] as const
export const courseThemeId = z.enum(courseThemeIds)
export const COURSE_THEMES: ReadonlyArray<{ id: (typeof courseThemeIds)[number]; label: string; swatch: string }> = [
  { id: 'classic', label: '经典蓝', swatch: '#2563eb' },
  { id: 'indigo', label: '靛青', swatch: '#4f46e5' },
  { id: 'cyan', label: '青碧', swatch: '#0891b2' },
  { id: 'violet', label: '紫棠', swatch: '#7c3aed' },
  { id: 'amber', label: '琥珀', swatch: '#d97706' },
  { id: 'rose', label: '玫红', swatch: '#e11d48' },
]

export const courseView = z.object({
  id: z.string().regex(idShape.course),
  title: z.string(),
  status: courseStatus,
  ownerId: z.string(),
  /** 课件主题色（默认经典蓝）。 */
  theme: courseThemeId,
  /** 课程封面签名地址（无封面为 null，前端回退首字块）。 */
  coverUrl: z.string().nullable(),
  /** 课件格式：文章版（DSL）或页版；决定之后重产的节走哪条生产车道。 */
  coursewareFormat: coursewareFormat,
  createdAt: z.string(),
  updatedAt: z.string(),
})

/** 课程摘要：工作台的课程卡与侧栏要显示「这门课到哪一步了」——光有标题和状态不够。 */
export const courseSummaryView = courseView.extend({
  /** 素材总数 / 已就绪数（转写与理解都跑完才算就绪）。 */
  assetCount: z.number().int().nonnegative(),
  readyAssetCount: z.number().int().nonnegative(),
  /** 当前方案状态：没有方案 / 草案 / 已批准。 */
  planStatus: z.enum(['none', 'draft', 'approved']),
  planVersion: z.number().int().nonnegative().nullable(),
  /**
   * 大纲是否已确认（教师在大纲生成页点过「确认大纲，开始制作」）：
   * false = 课程页渲染单列大纲生成页；true = 渲染 Agent 对话工作区。
   */
  planAcked: z.boolean(),
  /** 目录里的章数与课时数（取自当前方案的骨架）。 */
  chapterCount: z.number().int().nonnegative(),
  lessonCount: z.number().int().nonnegative(),
  /** 生产节数 / 已完成节数。 */
  sectionCount: z.number().int().nonnegative(),
  doneSectionCount: z.number().int().nonnegative(),
})

export const createCourseResponse = z.object({ course: courseView })

export const courseListResponse = z.object({ items: z.array(courseSummaryView) })

/** 切换课程主题色：教师只切自己的课，admin 不限。 */
export const updateCourseThemeRequest = z.object({ theme: courseThemeId })
export const updateCourseThemeResponse = z.object({ course: courseView })

/**
 * 切换课件格式（arch/06 §14）：文章版与页版是课程级选择——之后重产的节按它走
 * 对应车道，已产出的节保持原格式。写权限同改名；已发布课程不可改。
 */
export const updateCoursewareFormatRequest = z.object({ format: coursewareFormat })
export const updateCoursewareFormatResponse = z.object({ course: courseView })

/** 上传 / 移除课程封面（教师端需求 T1）：返回最新课程视图。 */
export const courseCoverUploadResponse = z.object({ course: courseView })

/** 确认大纲（教师端需求 T8）：确认后进入 Agent 对话工作区。 */
export const planAckResponse = z.object({ acked: z.boolean() })

export type CreateCourseRequest = z.infer<typeof createCourseRequest>
export type UpdateCourseRequest = z.infer<typeof updateCourseRequest>
export type CourseThemeId = z.infer<typeof courseThemeId>
export type CourseView = z.infer<typeof courseView>
export type CourseSummaryView = z.infer<typeof courseSummaryView>
export type CreateCourseResponse = z.infer<typeof createCourseResponse>
export type CourseListResponse = z.infer<typeof courseListResponse>
export type UpdateCourseThemeRequest = z.infer<typeof updateCourseThemeRequest>
export type UpdateCoursewareFormatRequest = z.infer<typeof updateCoursewareFormatRequest>
export type UpdateCoursewareFormatResponse = z.infer<typeof updateCoursewareFormatResponse>
export type UpdateCourseThemeResponse = z.infer<typeof updateCourseThemeResponse>
export type CourseCoverUploadResponse = z.infer<typeof courseCoverUploadResponse>
export type PlanAckResponse = z.infer<typeof planAckResponse>
