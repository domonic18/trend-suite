import { z } from 'zod'

/**
 * 提示词只读目录契约（运营台需求 §4）：设置中心按 YAML 分组展示全部提示词模板、
 * 占位符变量、静态调用方位置与带行号原文；YAML 文件是唯一真相源，不提供写接口。
 */

export const promptCallerRef = z.object({
  file: z.string().min(1),
  line: z.number().int().min(1),
})

export type PromptCallerRef = z.infer<typeof promptCallerRef>

export const promptTemplateView = z.object({
  id: z.string().min(1),
  key: z.string().min(1),
  body: z.string(),
  params: z.array(z.string()),
  chars: z.number().int().min(0),
  lineStart: z.number().int().min(1),
  lineEnd: z.number().int().min(1),
  callers: z.array(promptCallerRef),
})

export type PromptTemplateView = z.infer<typeof promptTemplateView>

export const promptGroupView = z.object({
  group: z.string().min(1),
  title: z.string().min(1),
  layer: z.string().min(1),
  file: z.string().min(1),
  source: z.string(),
  templates: z.array(promptTemplateView),
})

export type PromptGroupView = z.infer<typeof promptGroupView>

export const promptCatalogResponse = z.object({
  groups: z.array(promptGroupView),
  totalTemplates: z.number().int().min(0),
})

export type PromptCatalogResponse = z.infer<typeof promptCatalogResponse>
