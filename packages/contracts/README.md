# @trend-suite/contracts

跨端契约单一真相源：zod schema（API 请求/响应）、枚举词表（角色/工具/控件类型）与两端共用的纯映射函数（文案人话化、标签表）。

- 消费方：`apps/cloud`（server 校验 + features 类型）、`apps/coach`、`packages/dsl`
- 纪律：接口字段/错误码变更**先改本包与 docs/requirement/**，再改实现；破坏性变更按各域 `_VERSION` 常量升版（如 `WIDGET_SPEC_VERSION`、`RUBRIC_VERSION`）
- 内部相对导入省略扩展名（`moduleResolution: Bundler`）

架构背景见 `docs/arch/01`（整体架构与目录组织基线）。
