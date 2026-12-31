/**
 * 布局常量单一真相：JS 侧（matchMedia）与 CSS 侧（@media）共用的断点。
 * CSS 侧（globals.css 的 @custom-variant max-narrow、content.css 的 @media）改值时
 * 必须同步这里——两源互指，防止漂移
 * （评审教训：同一真相两个来源，改一处漏一处 = 窄屏形态错乱）。
 */

/** 工作台双栏 → 单栏堆叠的断点。 */
export const NARROW_QUERY = '(max-width: 1280px)'

/** 手机档：壳层侧栏收抽屉、主区窄 padding、hover 操作面常显。
 *  767.98 与 Tailwind `md:`（min-width:768px）严格互补，无 1px 缝隙。 */
export const PHONE_QUERY = '(max-width: 767.98px)'

/** 触屏输入形态（无 hover + 粗指针）：对话 composer 的 Enter 语义按它切
 *  （触屏 Enter=换行、按钮发送）；CSS 侧 hover 操作面的并集常显条件同此串。 */
export const TOUCH_INPUT_QUERY = '(hover: none) and (pointer: coarse)'

/** CSS 侧 @media (max-width) 允许出现的全部断点值（test/breakpoints.test.ts
 *  双向比对守卫）：新增断点必须先登记进这里，否则 CI 直接挡下。
 *  1100/640 是既有「桌面收窄」族的历史值（收编受审，不是新口径）；
 *  960/1080/1120 随 settings.css / observability.css 删除已无人用，2026-12-31 清出；
 *  手机档 767.98 随壳层与课件迁到 Tailwind `max-md`（width < 48rem）后 src 下已无
 *  手写 @media，同日清出——JS 侧仍是 PHONE_QUERY。 */
export const CSS_BREAKPOINTS_PX = [640, 1100, 1280] as const
