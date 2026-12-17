import { z } from 'zod/v4'

/**
 * 教学设计**草稿**契约（arch/05 §6「教学设计」，zod/v4 子路径）：节 Agent 交给
 * write_section_design 的形状。与 production.ts 的 sectionDesign（zod v3，节行视图）
 * 字段一致——模型看得见字段与取值域，前端拿同一形状渲染；两者漂移由
 * test/design-draft.test.ts 挡。
 *
 * 设计先于制作：目标 / 学员带走的判断 / 讲授顺序定了，图示与课件才有意图可依——
 * 「这张图替正文讲了哪句话」「这个课件练哪个判断」在设计里先答一遍。
 */

export const designFigureDraft = z.object({
  /** 这张图替正文讲了哪句话（一句话结论）。 */
  intent: z.string().min(1).max(120).describe('这张图替正文讲的一句话（结论）'),
  kind: z.enum(['keyframe', 'generated', 'diagram', 'svg']).describe('keyframe=素材真实画面 / generated=概念示意 / diagram=模板图 / svg=自绘'),
  /** 画面主体：keyframe 给素材单元 id 与时间点；diagram 给模板名；generated / svg 给画面描述。 */
  subject: z.string().min(1).max(120).describe('画面主体（单元 id@秒 / 模板名 / 画面描述）'),
})

export const designInteractiveDraft = z.object({
  /** 练什么：学员要练的那个判断。 */
  skill: z.string().min(1).max(120).describe('学员要练的判断'),
  /** 变什么：控件与变量。 */
  controls: z.string().min(1).max(160).describe('控件与变量'),
  /** 看到什么：操作后应看到的现象与结论。 */
  insight: z.string().min(1).max(160).describe('操作后看到的现象与结论'),
})

export const designDraftProduct = z.object({
  objectives: z
    .array(z.string().min(1).max(60))
    .min(2)
    .max(4)
    .describe('本节教学目标 2~4 条，每条一句话（≤60 字）'),
  takeaways: z
    .array(z.string().min(1).max(80))
    .min(1)
    .max(3)
    .describe('学员学完要带走的判断 1~3 条（可检验的「会判断什么」）'),
  flow: z
    .array(z.string().min(1).max(80))
    .min(3)
    .max(7)
    .describe('讲授顺序 3~7 步，每步一句话（概念 → 判断依据 → 实例 → 检查清单 → 常见误用 的取舍与顺序）'),
  figures: z
    .array(designFigureDraft)
    .max(8)
    .describe('图示计划（宁缺毋滥，通常 2~4 张；每张先答「替正文讲了哪句话」）'),
  interactives: z
    .array(designInteractiveDraft)
    .max(6)
    .describe('互动课件计划（最多 6 项；每个对应一个学员易错判断，没有要练的判断就空数组）'),
})

export type DesignDraftProduct = z.infer<typeof designDraftProduct>
