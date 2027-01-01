import 'server-only'
import type { DynamicStructuredTool } from '@langchain/core/tools'
import { DECK_KIT_VERSION, DECK_PAGE_MAX_BYTES } from '@trend-suite/contracts'
import { z } from 'zod/v4'
import { findCourseById } from '@/server/content/repo'
import { loadDeckView } from '@/server/content/deck/service'
import { listSectionFrames, loadFrameBytes, sectionDeckContext } from '@/server/content/deck/frames'
import { saveSectionDeck } from '@/server/content/deck/repo'
import { normalizeDeckFragment } from '@/server/content/deck/normalize'
import { deckTextOf } from '@/server/content/deck/projection'
import { formatDeckProblems, sanitizeDeckFragment } from '@/server/content/deck/sanitizer'
import * as quotesRepo from '@/server/content/quotes/repo'
import { promptText } from '@/server/prompts/catalog'
import { LlmError } from '@/server/llm/errors'
import { caseStockProduct, CASE_STOCK_FORMAT_RULES, persistCaseStocksAndSync } from '../case-stocks'
import { evidenceTools } from '../evidence'
import { completeSectionRun, type SectionRow } from '../repo'
import type { SectionRunContext } from '../tools'
import { runQualityGate, type QualityGateVerdict } from '../quality/gate'
import {
  coerceToSchema,
  collectSchemaIssues,
  createDeferredTool,
  formatSchemaIssues,
  needsUnitCandidates,
  withNearestUnitIds,
} from '../schema-errors'
import { barsReportOf, periodLabelOf } from './bars'
import { lookDeck, renderDeckChart, renderDeckContactSheet, type DeckLookAction, type DeckLookInput, type DeckSheetFrame, type DeckShot } from './render'
import type { DeckRunState } from './state'

/**
 * 页版车道的作者工具（arch/05 §6.2）：作者直接写一叠页（<section class="k-slide">），
 * 保存即过白名单清洗并原子落库，保存与修改都会顺手把首屏截图与版面粗查带回来；
 * look 是眼睛，inspect_bars 是真实行情，submit_review 交稿（最新一版必须亲眼看过）。
 *
 * 与文章版车道（production/tools.ts）的边界：没有工序、没有配额、没有 DSL 断言，
 * 硬约束只有事实接地、行情数字不手写、白名单与「看过才交稿」——手艺全部在技能包里。
 * 每个工具入口前置取消检查（停止粒度是工具边界），拒绝走 ctx.reject 的三连拒熔断。
 */

const CANCELED = promptText('production.tool.canceled')
const SOFT_REVIEW_NOTE = '（软评审不计熔断、不挂起）'

/** 页版车道保留的证据只读工具（其余文章版专用：图示、课件、生成器）。 */
const DECK_EVIDENCE = new Set(['search_source_units', 'read_source_unit', 'list_concepts', 'list_case_stocks', 'read_skill'])

export type DeckToolDeps = {
  look: (input: DeckLookInput) => Promise<{ text: string; images: DeckShot[] }>
  chart: (input: {
    code: string
    stock: { name: string; periodLabel: string; rows: [string, number, number, number, number, number][] }
    from?: string | undefined
    to?: string | undefined
    ma?: number[] | undefined
  }) => Promise<DeckShot | null>
  sheet: (frames: readonly DeckSheetFrame[]) => Promise<DeckShot | null>
  gate: (courseId: string, sectionId: string) => Promise<QualityGateVerdict>
}

function defaultDeps(): DeckToolDeps {
  return {
    look: async (input) => lookDeck(input),
    chart: async (input) => renderDeckChart(input),
    sheet: async (frames) => renderDeckContactSheet(frames),
    gate: async (courseId, sectionId) => runQualityGate(courseId, sectionId),
  }
}

const mmss = (ms: number): string => {
  const total = Math.floor(ms / 1000)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

const SAVE_PAGE_DESCRIPTION = [
  '保存整叠页（覆盖上一版）。作者写的是片段：每一页一个 <section class="k-slide">，页首一个结论式 <h2>；不含页头与 <h1>（系统写），可以带一个 <style> 放在页与页之间。',
  '组件、数据桥与版式的用法先 read_skill 读 lesson-kit（行情图 k-chart / 回放 k-replay / 测验 k-quiz / 示意图 k-sketch / 术语气泡 k-term / 行情数值 k-val 与 {{代码|日期|字段}} 占位符、关键帧 <img data-frame="#编号">、证据锚 data-unit）。',
  '保存时会做白名单检查（标签 / 属性 / 数据块形状 / 占位符），不过会退回并逐条说明位置；引用的股票代码必须在本节案例股清单里、关键帧编号必须存在。',
  '保存成功会带回头两段的截图和一份版面粗查（每页字数与预算、溢出、重叠、小字、对比度）。第一稿不用求完美，先存下来看到画面，再照着画面改。',
  CASE_STOCK_FORMAT_RULES,
].join('\n')

export function buildDeckTools(
  ctx: SectionRunContext,
  section: SectionRow,
  state: DeckRunState,
  options: { deps?: Partial<DeckToolDeps> } = {},
): DynamicStructuredTool[] {
  const deps: DeckToolDeps = { ...defaultDeps(), ...options.deps }

  const tool = <S extends z.ZodType>(
    name: string,
    description: string,
    schema: S,
    run: (input: z.output<S>) => Promise<string>,
  ): DynamicStructuredTool =>
    createDeferredTool({
      name,
      description,
      schema,
      func: async (raw) => {
        if (await ctx.cancelled()) return CANCELED
        ctx.recordCall(name)
        const coerced = coerceToSchema(raw, schema)
        if (coerced.coerced) ctx.recordCoercion(name)
        const parsed = schema.safeParse(coerced.value)
        if (!parsed.success) {
          const issues = collectSchemaIssues(parsed.error, coerced.value, schema)
          const unitIds = needsUnitCandidates(issues) ? await ctx.unitIdCandidates() : []
          return ctx.reject(
            name,
            formatSchemaIssues(withNearestUnitIds(issues, unitIds)),
            issues.map((issue) => `schema:${issue.code}`),
          )
        }
        try {
          const result = await run(parsed.data)
          ctx.accept(name)
          return result
        } catch (err) {
          if (err instanceof LlmError) throw err
          return ctx.reject(name, err instanceof Error ? err.message : String(err))
        }
      },
    })

  const courseTitleOf = async (): Promise<string> => (await findCourseById(ctx.courseId))?.title ?? ''

  /** 当前片段 → 整页（与学员端同一条装配路径）。 */
  const assembleCurrent = async () => {
    const loaded = await loadDeckView({
      courseId: ctx.courseId,
      sectionId: ctx.sectionId,
      html: state.fragment,
      sectionTitle: section.title,
      courseTitle: await courseTitleOf(),
    })
    if (!loaded) throw new Error('当前片段没能通过白名单——请用 save_page 重新保存一份完整片段')
    return loaded
  }

  /** 校验引用（案例股 / 关键帧）并落库，随后回图。保存与修改共用。 */
  const persistAndLook = async (changeNote: string): Promise<string> => {
    const clean = sanitizeDeckFragment(state.fragment)
    if (!clean.ok) {
      throw new Error(`页面没有保存：白名单检查不过，共 ${clean.problems.length} 处。\n${formatDeckProblems(clean.problems)}`)
    }
    const [stocks, context] = await Promise.all([
      quotesRepo.listCaseStocks(ctx.courseId, ctx.sectionId),
      sectionDeckContext(ctx.courseId, ctx.sectionId),
    ])
    const known = new Set(stocks.map((row) => row.code))
    const unknownStock = clean.info.stockCodes.find((code) => !known.has(code))
    if (unknownStock) {
      throw new Error(
        stocks.length > 0
          ? `行情引用拒绝：${unknownStock} 不在本节案例股清单里——可用的代码：${stocks.map((row) => `${row.code} ${row.name}`).join('、')}。要用别的股票先 write_case_stocks 改清单`
          : `行情引用拒绝：${unknownStock} 不在本节案例股清单里——清单还是空的，先 write_case_stocks 选定案例股（2~4 只）`,
      )
    }
    const frameRefs = new Set<string>()
    context.frames.forEach((frame, index) => {
      frameRefs.add(`#${index + 1}`)
      frameRefs.add(String(index + 1))
      frameRefs.add(frame.id)
    })
    const unknownFrame = clean.info.frameRefs.find((ref) => !frameRefs.has(ref))
    if (unknownFrame) {
      throw new Error(
        `关键帧 ${unknownFrame} 不存在——用 list_frames 看本节可用的帧编号（当前 ${context.frames.length} 帧：${context.frames.map((_, index) => `#${index + 1}`).join('、') || '无'}）`,
      )
    }
    state.version += 1
    state.fragment = clean.html
    state.pages = clean.info.slides.length
    await saveSectionDeck({
      courseId: ctx.courseId,
      sectionId: ctx.sectionId,
      html: clean.html,
      text: deckTextOf(clean.info),
      kitVersion: DECK_KIT_VERSION,
      meta: {
        objectives: state.objectives,
        takeaways: state.takeaways,
        pages: state.pages,
        version: state.version,
      },
    })
    const loaded = await assembleCurrent()
    const seen = await deps.look({ doc: loaded.view.doc, theme: 'light', size: 'wide', screens: [1, 2] })
    state.markLooked('light-wide')
    const lines = [
      `${changeNote}第 ${state.version} 版 · ${state.pages} 页 · 片段 ${(Buffer.byteLength(clean.html) / 1024).toFixed(1)} KB · 整页 ${(Buffer.byteLength(loaded.view.doc) / 1024).toFixed(0)} KB（含内嵌的图和行情）`,
    ]
    if (loaded.warnings.length > 0) lines.push(`提醒：${loaded.warnings.join('；')}`)
    if (Buffer.byteLength(loaded.view.doc) > DECK_PAGE_MAX_BYTES) {
      lines.push(`整页超过 ${DECK_PAGE_MAX_BYTES} 字节，精简一下（图与行情数据不要重复引用）。`)
    }
    lines.push('附图是页面的开头两段。整页的粗查：')
    lines.push(seen.text.replace(/^【看图】[^\n]*\n[^\n]*\n/, ''))
    for (const image of seen.images) lines.push(state.images.add(image.mime, image.data))
    return lines.join('\n')
  }

  const writeCaseStocks = tool(
    'write_case_stocks',
    '写入本节案例股清单（2–4 只最能支撑教学的 A 股）。每只给：6 位代码、名称、交易所 SH/SZ、K 线周期（1d 日线或 1w 周线）、时间窗 windowStart/windowEnd（YYYY-MM-DD，起 ≤ 止；日线窗口不得早于 2024-03，更早请用 1w）、≤5 个落在窗口内的事件锚点（date + ≤30 字说明）。落库后服务端自动同步并读回行情，之后 inspect_bars 才能看真实行情，页面里的行情图与数值才能引用这些代码。\n' +
      CASE_STOCK_FORMAT_RULES,
    caseStockProduct(),
    async (product) => persistCaseStocksAndSync(ctx.courseId, ctx.sectionId, product),
  )

  const inspectBars = tool(
    'inspect_bars',
    '看一只案例股的真实行情：返回这段行情的走势图（套件画的，带日期轴与均线）+ 概况 + 值得注意的日子（放量、大波动、局部高低点、与 M60 的上下关系变化）；要逐日数据就把 rows 设为 true。写行情图、回放判断点、行情数字之前先在这里看，日期以它返回的为准。',
    z.object({
      code: z.string().min(1).max(20).describe('六位股票代码（write_case_stocks 选定的；也可以写股票名）'),
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('起始交易日 YYYY-MM-DD；不写从行情第一天开始'),
      to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('结束交易日 YYYY-MM-DD；不写到最后一天'),
      ma: z.string().max(30).optional().describe('图上要画的均线，如 "20,60"（可选 5 / 10 / 20 / 60；默认 20,60）'),
      rows: z.boolean().optional().describe('true 时附上逐日数据表（最多 90 行）'),
    }),
    async (input) => {
      const stocks = await quotesRepo.listCaseStocks(ctx.courseId, ctx.sectionId)
      const key = input.code.trim()
      const code = /^\d{1,6}$/.test(key) ? key.padStart(6, '0') : key
      const stock = stocks.find((row) => row.code === code || row.name === key)
      if (!stock) {
        return stocks.length > 0
          ? `没有叫「${key}」的案例股。可用：${stocks.map((row) => `${row.code} ${row.name}`).join('，')}。要用别的股票先 write_case_stocks 改清单`
          : '本节还没有案例股清单——先 write_case_stocks 选定 2~4 只，服务端会自动同步行情'
      }
      const rows = await quotesRepo.barsFor(stock.code, stock.period, stock.window_start, stock.window_end)
      const report = barsReportOf(stock, rows, { from: input.from, to: input.to, rows: input.rows })
      if (!report.ok) return report.text
      const ma = String(input.ma ?? '20,60')
        .split(',')
        .map((part) => Number(part.trim()))
        .filter((value) => [5, 10, 20, 60].includes(value))
      const legend = ma.length > 0 ? ma : [20, 60]
      const shot = await deps.chart({
        code: stock.code,
        stock: {
          name: stock.name,
          periodLabel: periodLabelOf(stock.period),
          rows: rows.map((row) => [row.d, row.o, row.h, row.l, row.c, row.v]),
        },
        from: report.from,
        to: report.to,
        ma: legend,
      })
      const lines = [
        report.text,
        `（附图是这段行情，套件画的：${legend.map((value, index) => `${['青线', '黄线', '紫线'][index] ?? '均线'} M${value}`).join('、')}；K 线红涨绿跌；下方柱是成交量。）`,
      ]
      if (shot) lines.push(state.images.add(shot.mime, shot.data))
      return lines.join('\n')
    },
  )

  const listFrames = tool(
    'list_frames',
    '看本节可用的讲师关键帧：编号 #1 起的清单 + 一张缩略总图。页面里用 <img data-frame="#编号" alt="画面上有什么"> 引用，系统会把原图内嵌进去；不要写任何图片地址。',
    z.object({}),
    async () => {
      const frames = await listSectionFrames(ctx.courseId, ctx.sectionId)
      if (frames.length === 0) {
        return '本节没有可用的关键帧（方案没绑定素材单元，或素材没有抽帧）——配图改用 k-chart 行情图与 k-sketch 示意图'
      }
      const bytes = await loadFrameBytes(frames)
      const sheet = await deps.sheet(
        frames.flatMap((frame, index) => {
          const bytesOfFrame = bytes[frame.id]
          return bytesOfFrame
            ? [{ ref: `#${index + 1}`, caption: mmss(frame.atMs), mime: bytesOfFrame.mime, base64: bytesOfFrame.base64 }]
            : []
        }),
      )
      const lines = [
        `本节可用关键帧 ${frames.length} 帧（按素材出场顺序编号）：`,
        ...frames.map((frame, index) => `- #${index + 1} · ${frame.id} · ${mmss(frame.atMs)}${bytes[frame.id] ? '' : '（原图取不到，别用）'}`),
      ]
      if (sheet) lines.push(`缩略总图：${state.images.add(sheet.mime, sheet.data)}`)
      return lines.join('\n')
    },
  )

  const savePage = tool(
    'save_page',
    SAVE_PAGE_DESCRIPTION,
    z.object({
      html: z.string().min(1).describe('全部页的完整 HTML 片段：从开场页 <section class="k-slide k-cover"> 到小结页'),
      objectives: z.array(z.string().min(1).max(60)).min(2).max(4).optional().describe('学完这一节学员能做到的事，2~4 条，写成旁人观察得到的动作'),
      takeaways: z.array(z.string().min(1).max(60)).min(1).max(3).optional().describe('带得走的判断，1~3 条'),
    }),
    async (input) => {
      const normalized = normalizeDeckFragment(input.html)
      if (!normalized.html.trim()) return '没有收到页面内容（html 是空的）。把整叠页完整放在 html 参数里。'
      state.fragment = normalized.html
      if (input.objectives) state.objectives = input.objectives
      if (input.takeaways) state.takeaways = input.takeaways
      const note = normalized.notes.length > 0 ? `（${normalized.notes.join('；')}）` : ''
      return persistAndLook(`已保存：${note}`)
    },
  )

  const editPage = tool(
    'edit_page',
    '小改：对当前页面做若干处精确替换（每处 find 要在页面里恰好出现一次，空白差异不计）。改完同样给你首屏截图和粗查。整页重写用 save_page。',
    z.object({
      edits: z
        .array(z.object({ find: z.string().min(1), replace: z.string() }))
        .min(1)
        .max(20)
        .describe('每处 find 是页面里的原文、replace 是替换后的内容'),
    }),
    async (input) => {
      if (!state.fragment) return '还没有保存过页面，先 save_page。'
      let html = state.fragment
      const report: string[] = []
      let applied = 0
      for (const [index, edit] of input.edits.entries()) {
        const find = edit.find
        const count = html.split(find).length - 1
        if (count !== 1) {
          const loose = new RegExp(
            find
              .trim()
              .split(/\s+/)
              .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
              .join('\\s+'),
            'g',
          )
          const hits = [...html.matchAll(loose)]
          if (hits.length === 1 && hits[0]!.index !== undefined) {
            html = html.slice(0, hits[0]!.index) + edit.replace + html.slice(hits[0]!.index + hits[0]![0].length)
            applied += 1
            report.push(`第 ${index + 1} 处：改了（按空白不计较的方式匹配）`)
            continue
          }
          report.push(`第 ${index + 1} 处：没改——「${find.slice(0, 50)}」在页面里出现 ${hits.length || count} 次（要恰好 1 次）`)
          continue
        }
        html = html.replace(find, () => edit.replace)
        applied += 1
      }
      if (applied === 0) {
        return `一处都没改：\n${report.join('\n')}\n（页面内容以你最近一次 save_page / edit_page 为准；不确定原文就重新 save_page。）`
      }
      state.fragment = html
      const summary = await persistAndLook(`改了 ${applied} / ${input.edits.length} 处，保存为`)
      return [summary, ...report.filter((line) => line.includes('没改'))].join('\n')
    },
  )

  const look = tool(
    'look',
    '亲眼看渲染结果：返回截图和一份粗查（溢出、重叠、小字、对比度、像链接但点不动、每页字数与预算、行情数值）。默认宽屏浅色看整页，按页切成几张图；交稿前浅色、深色、窄屏都要看过，互动要看操作之后的样子。',
    z.object({
      theme: z.enum(['light', 'dark']).optional().describe('浅色 / 深色，默认 light'),
      size: z.enum(['wide', 'narrow']).optional().describe('宽屏 1100 / 窄屏 390，默认 wide'),
      selector: z.string().max(120).optional().describe('只看某一页或某个组件，CSS 选择器，如 .k-slide（配 nth 取第几页，从 0 数）或 .k-replay'),
      nth: z.number().int().min(0).max(30).optional().describe('配 selector：取第几个（0 起）'),
      action: z
        .union([
          z.enum(['reveal-all', 'scrub-end', 'scrub-next', 'open', 'answer-0', 'answer-1', 'answer-2', 'answer-3']),
          z.object({
            type: z.enum(['scrub', 'answer', 'open', 'reveal-all']),
            to: z.enum(['next', 'end']).optional(),
            option: z.number().int().min(0).max(3).optional(),
          }),
        ])
        .optional()
        .describe('看操作之后的样子：回放走到下一个判断点 / 结尾，测验点一个选项，打开术语气泡或揭示'),
      screens: z.array(z.number().int().min(1).max(40)).max(2).optional().describe('只看第几段到第几段（1 起），如 [3,4]'),
    }),
    async (input) => {
      if (!state.fragment) return '还没有页面，先 save_page。'
      const loaded = await assembleCurrent()
      const theme = input.theme === 'dark' ? 'dark' : 'light'
      const size = input.size === 'narrow' ? 'narrow' : 'wide'
      const action = normalizeAction(input.action)
      const seen = await deps.look({
        doc: loaded.view.doc,
        theme,
        size,
        ...(input.selector ? { selector: input.selector } : {}),
        ...(input.nth !== undefined ? { nth: input.nth } : {}),
        ...(action ? { action } : {}),
        ...(input.screens ? { screens: input.screens } : {}),
      })
      state.markLooked(`${theme}-${size}${input.selector ? '-组件' : ''}`)
      const lines = [seen.text]
      for (const image of seen.images) lines.push(state.images.add(image.mime, image.data))
      return lines.join('\n')
    },
  )

  const submitReview = tool(
    'submit_review',
    '交稿（最后一个动作）：verdict=pass 表示这一节做完了；needs_work 表示发现问题（服务端把意见作为软评审返回，修正后重新提交，不计熔断）。pass 的前提：这一版已经保存过、并且最新一版你亲眼看过（look 或保存时的回图）。之后服务端过质量复核——首评不达标会以 REVIEW 返回问题清单让你返工一轮，返工后仍不达标则放行并标记「质量待改」。',
    z.object({
      verdict: z.enum(['pass', 'needs_work']),
      notes: z.string().max(600).optional().describe('这一节你是怎么设计的、还有什么要注意的'),
    }),
    async (input) => {
      if (input.verdict !== 'pass') {
        return `REVIEW: 评审结论 needs_work${input.notes ? `：${input.notes}` : ''}——修正问题后重新提交评审${SOFT_REVIEW_NOTE}`
      }
      if (!state.fragment) throw new Error('评审放行拒绝：这一节还没有保存过页面——先 save_page 写出整叠页')
      if (state.lookedVersion < state.version) {
        return `REVIEW: 交稿前要先亲眼看过最新这一版——先 look（浅色宽屏 / 深色 / 窄屏各看一次，互动看操作后的样子），再 submit_review${SOFT_REVIEW_NOTE}`
      }
      const gate = await deps.gate(ctx.courseId, ctx.sectionId).catch((err: unknown) => {
        console.log(`[production] 节 ${ctx.courseId}/${ctx.sectionId} 质量门禁跳过：${err instanceof Error ? err.message : String(err)}`)
        return null
      })
      if (gate?.kind === 'revise') return gate.review
      await completeSectionRun(ctx.courseId, ctx.sectionId, 'pass')
      return gate?.kind === 'flagged' ? promptText('production.tool.qualityFlagged') : 'ok'
    },
  )

  const evidence = evidenceTools(ctx.courseId, ctx.sectionId, ctx).filter((item) => DECK_EVIDENCE.has(item.name))

  return [writeCaseStocks, inspectBars, listFrames, savePage, editPage, look, submitReview, ...evidence]
}

function normalizeAction(raw: unknown): DeckLookAction | undefined {
  if (!raw) return undefined
  if (typeof raw === 'object') {
    const value = raw as { type: string; to?: string; option?: number }
    if (value.type === 'scrub') return { type: 'scrub', to: value.to === 'end' ? 'end' : 'next' }
    if (value.type === 'answer') return { type: 'answer', option: value.option ?? 0 }
    if (value.type === 'open') return { type: 'open' }
    if (value.type === 'reveal-all') return { type: 'reveal-all' }
    return undefined
  }
  const [type, arg] = String(raw).split('-')
  if (type === 'scrub') return { type: 'scrub', to: arg === 'end' ? 'end' : 'next' }
  if (type === 'answer') return { type: 'answer', option: Number(arg) || 0 }
  if (type === 'open') return { type: 'open' }
  if (type === 'reveal') return { type: 'reveal-all' }
  return undefined
}
