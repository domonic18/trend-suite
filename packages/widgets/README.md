# @trend-suite/widgets

交互课件共享渲染包：12 类白名单控件的 React 组件、视图模型（判题/排序/复算）、K 线主题映射，以及一份宿主注入的样式文本（`@trend-suite/widgets/css` 的 `WIDGET_CSS`）——云端工作台（预览/练习题页签）与学员端插件（课件节正文）同源复用，同一份实现两端渲染一致。

- 不 import 任何 CSS：宿主把 `WIDGET_CSS` 注入 `<style>`（云端在根布局，学员端在 `.tc-root` 内）；组件只读 `--p-*` / `--k-*` 等语义 token（canvas 读不了变量时经 `klineTokenStyles` 取计算值）
- 不依赖宿主组件库与 Tailwind：`WidgetBadge` / `WidgetButton` / `WidgetAlert` 自带类名（`.w-tag` / `.w-btn` / `.w-alert`）
- 图谱数据由 `generator + seed + bars` 本地复算（`generateBars` 取自 contracts），作答只在本机即时反馈、不落库不上报

架构背景见 `docs/arch/06`（教材呈现与交互课件实现方案）与 `docs/arch/04`（学员端插件架构）。
