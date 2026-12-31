import { WIDGET_CSS } from '@trend-suite/widgets/css'
import { BASE_CSS } from './styles/base.js'
import { AUTH_CSS } from './styles/auth.js'
import { COURSE_CSS } from './styles/course.js'
import { READER_CSS } from './styles/reader.js'
import { CHAT_CSS } from './styles/chat.js'
import { RESPONSIVE_CSS } from './styles/responsive.js'

/** 插件自有样式：按界面区域分片，此处只做固定顺序拼装，保证选择器级联不变。 */
export const COACH_OWN_CSS = `${BASE_CSS}${AUTH_CSS}${COURSE_CSS}${READER_CSS}${CHAT_CSS}${RESPONSIVE_CSS}`

/** 插件自有样式 + 共享课件渲染包（@trend-suite/widgets）的样式。 */
export const COACH_CSS = `${COACH_OWN_CSS}${WIDGET_CSS}
`
