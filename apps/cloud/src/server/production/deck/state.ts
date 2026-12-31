import 'server-only'

/**
 * 页版车道的运行态（arch/05 §6.2）：作者改到第几版、最新一版看没看过、截图放哪。
 * 这是**进程内**状态——权威内容始终在 sections.deck_*（每次 save/edit 原子落库），
 * 崩溃续跑时从库里重建（deck/agent.ts 的 deckStateOf），对话键分开。
 */

/** 截图的进程内存放处：图片字节不进 checkpoint（一张图就是几十万 token 的 base64），
 * 工具回执只留 `〔图 img_N〕` 记号，发给模型前由 images.ts 的中间件按需展开。 */
export type DeckImage = { id: string; mime: string; /** base64 */ data: string }

export const DECK_IMAGE_MARKER = /〔图 (img_\d+)〕/g

export class DeckImageStore {
  private readonly images = new Map<string, DeckImage>()
  private seq = 0

  /** 存一张图，返回给作者看的记号（如 `〔图 img_3〕`）。 */
  add(mime: string, data: string): string {
    this.seq += 1
    const id = `img_${this.seq}`
    this.images.set(id, { id, mime, data })
    return `〔图 ${id}〕`
  }

  get(id: string): DeckImage | null {
    return this.images.get(id) ?? null
  }

  get size(): number {
    return this.images.size
  }
}

export type DeckRunStateFields = {
  fragment?: string
  version?: number
  objectives?: string[]
  takeaways?: string[]
}

export class DeckRunState {
  /** 当前片段（清洗后）。空串 = 这一版还没存过。 */
  fragment = ''
  /** 版本号：每次 save / edit +1，与 sections.deck_meta.version 同步。 */
  version = 0
  objectives: string[] = []
  takeaways: string[] = []
  /** 最近一次保存时看到的页数。 */
  pages = 0
  /** 最近一次亲眼看过（look 或保存时的首屏回图）的版本号；-1 = 还没看过。 */
  lookedVersion = -1
  /** 看过的形态（浅色宽屏 / 深色 / 窄屏 / 组件）——交稿提示用，不做硬门槛。 */
  readonly lookedKinds = new Set<string>()
  readonly images = new DeckImageStore()

  constructor(fields: DeckRunStateFields = {}) {
    this.fragment = fields.fragment ?? ''
    this.version = fields.version ?? 0
    this.objectives = fields.objectives ?? []
    this.takeaways = fields.takeaways ?? []
  }

  /** 看过当前这一版了（交稿的软前提）。 */
  markLooked(kind: string): void {
    this.lookedVersion = this.version
    this.lookedKinds.add(kind)
  }
}
