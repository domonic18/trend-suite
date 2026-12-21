# @trend-suite/dsl

教材 DSL 解析器：把课程正文（含图示/互动控件引用）解析为结构化文档，纯函数、零 IO——云端服务端（校验/物化）与浏览器渲染（`features/courseware`）同源复用，保证两端对同一份 DSL 的理解一致。

- 依赖：仅 `@trend-suite/contracts`
- 指令名单与 `minVersion` 门禁在 contracts `dsl.ts`，新增指令须冻结新契约版本

架构背景见 `docs/arch/06`（教材呈现与交互课件实现方案）。
