import type { Dispatch, MutableRefObject, RefObject } from 'react'
import type { StudentSection } from '@trend-suite/contracts'
import type { Translate } from '../../lib/errors.js'
import type { CoursePanelState, PanelEvent } from './panelState.js'
import type { PanelLayoutController } from './usePanelLayout.js'

/**
 * 课程主面板各 hook 共用的上下文：状态与调度、阅读区引用、以及必须在 hook 之间
 * 共享的可变引用（当前节、选中文本、请求序号）。由 useCoursePanel 创建，
 * 会话 / 抽屉 / 阅读三个 hook 各自只读自己用得到的部分。
 */
export interface PanelContext {
  state: CoursePanelState
  dispatch: Dispatch<PanelEvent>
  t: Translate
  panel: PanelLayoutController
  readRef: RefObject<HTMLElement | null>
  /** 当前节：给「问本节 / 选中即问 / 播放进度」这类动作读的即时值。 */
  sectionRef: MutableRefObject<StudentSection | null>
  /** 阅读区当前选中的原文（仅本机，不上云）。 */
  selectionRef: MutableRefObject<string | null>
  /** 「问本节 / 选中即问」写进输入框的选中文本：发送前作为对话上下文带给云端。 */
  askSelectionRef: MutableRefObject<string | null>
  selectionTimer: MutableRefObject<number | undefined>
  /** 播放请求序号：换节 / 卸载后迟到的播放结果直接丢弃。 */
  playbackToken: MutableRefObject<number>
  /** 「打开某一节」的请求序号：nonce 变了才算新的打开。 */
  nonceRef: MutableRefObject<number>
  /** 正在解析「只带 sectionId 的目标属于哪门课」的 nonce，防止重复逐课扫描。 */
  resolvingNonceRef: MutableRefObject<number | null>
  nextNonce: () => number
  /** 清掉当前课 / 节相关的瞬时状态（回列表、切课、权限变化共用）。 */
  resetSection: () => void
}
