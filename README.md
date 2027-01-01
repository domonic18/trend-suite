# trend-suite

monorepo（pnpm + Turborepo）：云端服务 + 学员端插件 + 学员桌面发行壳 + 跨端共享包。

## 目录

- `apps/cloud` — @trend-suite/cloud：云端服务（**Next.js App Router + PostgreSQL**）：门户（SSG/ISR）/ 管理台 / 教师生成工作台 / 全部 API + 生产 Agent（deepagents TS，见 `docs/arch/05`）+ 媒体管线 / 额度计费
- `apps/coach` — @trend-suite/coach：学员端 DSH 插件（host / client / shared 三分）
- `apps/coach-desktop` — @trend-suite/coach-desktop：Electron 学员桌面发行壳（随包 Node / DSH，消费 coach tarball，不复制业务 UI / BFF）
- `packages/contracts` — @trend-suite/contracts：跨端契约单一真相源（zod）
- `packages/dsl` — @trend-suite/dsl：教材 DSL 解析器（云端服务端与浏览器渲染同源复用）
- `packages/widgets` — @trend-suite/widgets：交互课件共享渲染包（云端预览与学员端同源复用）
- `docs/` — 全部项目文档（requirement 需求 / arch 架构 / prototype 原型图 / flow 流程图 / standard 规范），入口 [docs/README.md](docs/README.md)

> 教师端为浏览器工作台（云端提供），无独立插件；生产 Agent 工艺包（skills/SKILL.md）位于 cloud 内，随 deepagents 挂载。

边界、纪律与命令详见 [AGENTS.md](AGENTS.md)；许可证见 [LICENSE](LICENSE)（MIT）。

## 快速开始

```bash
pnpm install
pnpm check && pnpm build && pnpm test
pnpm dev:cloud            # 127.0.0.1:3940/health
```

本地数据库：`pnpm --filter @trend-suite/cloud db:up`（workspace/ 持久化，不入库）。
