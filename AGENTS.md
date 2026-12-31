# trend-suite — Agent 项目说明

> CLAUDE.md 仅含一行 `@AGENTS.md` 指针，本文件是唯一事实源。

## 1. 项目概览

monorepo（pnpm workspaces + Turborepo）：**一个云端服务 + 一个学员端插件 + 一个学员桌面发行壳 + 跨端契约包**。

- **云端**（`apps/cloud`）：**Next.js（App Router，React 19）+ shadcn/ui + Tailwind CSS v4** + PostgreSQL + pgvector——门户（SSG/ISR）、管理台、教师生产工作台、全部 `/v1/*` API（Route Handlers）、生产 Agent（langchain / deepagents TS 进程内）、媒体管线、额度计费。
- **学员端**（`apps/coach`）：DSH（DeepSeek Harness）框架上的 trend-coach 插件；推理上云，插件零密钥。
- **学员桌面发行壳**（`apps/coach-desktop`）：Electron 主进程 + 随包 Node / DSH 运行时；加载同一学员插件，不复制业务 UI / BFF。
- **教师端无独立应用**：浏览器工作台由云端提供（生产端服务端化）。

## 2. 目录结构

```
trend-suite/
├── docs/                    # 全部项目文档（仿 SquadSight：分类 + 中文编号）
│   ├── requirement/         # 需求（主题需求.md，每主题一份，演进看 git）
│   ├── arch/                # 架构（总览 01 → 各域架构 02–04 → 实现方案 05–07）
│   ├── prototype/           # 原型图（HTML 静态原型 + assets/ 共享底座）
│   ├── flow/                # 端到端流程图（archify 交互 HTML）
│   └── standard/             # 团队规范
├── apps/
│   ├── cloud/               # 云端：src/{app,server,features,components,lib} + db/ + deploy/ + cicd/ + compose×3（src/components/ui = shadcn vendored 组件）
│   │   └── src/server/skills/  # 工艺技能包：<id>/SKILL.md（严格 frontmatter），随服务端构建进镜像；节 Agent 经 read_skill 按需读，见 arch/05 §6
│   ├── coach/               # 学员端插件（src/ host/client/shared 三分，见 docs/arch/04）
│   └── coach-desktop/       # 学员桌面发行壳（Electron + 随包 Node / DSH；消费 coach 的 tarball，不 import 其源码）
├── packages/
│   ├── contracts/           # @trend-suite/contracts：跨端契约单一真相源（zod）
│   ├── dsl/                 # @trend-suite/dsl：教材 DSL 解析器（纯函数，云端服务端与浏览器渲染同源复用）
│   └── widgets/             # @trend-suite/widgets：交互课件共享渲染包（12 类组件 + 视图模型 + 样式文本，云端预览与学员端同源）
└── .github/workflows/       # CI/CD（dockerfile-lint / lint / check / test / 双迁移守卫 → build → deploy：单主干——push main 只发 production（人工审批后），云端无测试环境（无 develop / staging），镜像 tag 统一 main-<sha>；学员端插件测试环境 deploy-coach-staging：PR / main / 手动 → mini 常驻 DSH，见 docs/arch/02 §8.4）
├── eslint.config.mjs       # 仓级 eslint 扁平配置（typescript-eslint recommended，pnpm lint 从根跑）
```

## 3. 硬约束

1. **依赖纪律**：`apps/*` 之间禁止互相 import；`packages/*` 禁止依赖 `apps/*`；跨端共享的契约一律落 `packages/contracts`，跨端共享的纯算法（如教材 DSL 解析）落 `packages/dsl`。`packages/*` 内部相对导入**省略扩展名**（`moduleResolution: Bundler`，被 tsx / Next 消费）——不要写 NodeNext 的 `./x.js`，Turbopack 解析不了。**`src/features` 不得 import `src/server`**（浏览器切片与服务端真相的边界；共享纯逻辑下沉到 `packages/`）。
2. **契约先行**：接口字段/错误码变更先改 docs/requirement/ 需求与 contracts，再改实现与测试。
3. **每个应用一个 `src/` 根**：cloud 采用 Next.js `src/app` 约定——`src/app` 薄路由层、`src/server/<域>` 服务端真相、`src/features/<域>` 浏览器切片（**同名成对**，目录名与 arch/02 §2 模块表一致，详见 arch/02 §2.1）；`public/` 固定在应用根；浏览器-only 切片 `features/shell`（壳）与 `features/courseware`（课件只读渲染）无 server 对应，`content`/`production` 单向依赖 `courseware`、彼此不互引；页面路径一律经 `src/lib/routes.ts`（`routes.test.ts` 守卫每条路径有对应 page），角色组一律引 contracts 的 `*Roles` 常量。
4. **持久化数据**：运行期数据一律落各应用 `workspace/`（gitignore），不写其他路径、不提交入库；密钥只走 `.env` 注入（云端模型密钥走 `ai_models` 加密列，见 docs/arch/07）。
5. **文档随仓库走**：apps/* 只放代码与运行资产，项目文档一律在根 `docs/`，并在 docs/README.md 登记。**临时性 / 过渡性文档不进仓库**——评审清单、还债路线、阶段小结、过程稿等过程产物不进 `docs/`，需要留档就放应用 `workspace/`（gitignore）或留在会话里；进仓的文档必须是长期有效的需求 / 架构 / 规范正文。
6. **提交**：Conventional Commits；未经用户批准不提交 git。
7. **生产 Agent 纪律**：每节一次 Agent 运行自主完成全部产物（过程以主流 Agent 对话流呈现：思考折叠 / 工具行 / 制作清单，节状态与产物计数由右栏看板承载并显示总体百分比；失败文案一律人话，内部码不进教师可见面）；模型调用统一经我们的 provider adapter（密钥不入环境明文、用量入账本）；产物必过工具级校验（拒绝 ≤3 次同对话自纠，超限整节挂起待人工），按产物原子落库，对外只认 sections.status=complete（绝不部分落库）；停止/继续/确认不经模型自决；学员作答只在本机。
8. **前端样式纪律**：第三方组件自带的 inline 样式压过一切 CSS 类——需要覆盖时给父级定高/定宽或用组件 prop，别指望 CSS 类压 inline；同一真相只允许一个来源（断点值在 `src/lib/breakpoints.ts` 与 chat.css 的 @media 互指同步、shell 度量用 `--shell-header-h` token、K 线主题色映射在 `packages/widgets/src/klineTheme.ts`）；新增 `--p-*` 语义色必须同步写深色覆写（`test/token-parity.test.ts` 在 CI 挡漏）。
9. **文档脱敏**（开源仓库）：文档与注释**不得写入**真实主机/IP、域名、账号、部署路径、镜像仓库地址、密钥或本地绝对路径。一律用占位符（`<deploy-host>`、`<prod-domain>`、`<deploy-path>`、`<registry>`…）或环境变量名；真实值走内部渠道单独下发，只在 GitHub secrets / 服务器配置里落地。工具生成的收据文件（如 archify 回执）提交前也要清理本地路径。

## 4. 常用命令

```bash
pnpm install && pnpm check && pnpm build && pnpm test
pnpm dev:cloud            # 127.0.0.1:3940（Turbopack dev：路由按需编译，首次进页有编译延迟——判断性能请用 preview）
pnpm preview:cloud        # 127.0.0.1:3940（生产构建 + next start + worker）：本地按线上性能走查
pnpm --filter @trend-suite/coach-desktop dev       # 学员桌面开发态：隔离 profile + Electron 窗口
pnpm --filter @trend-suite/coach-desktop pack:mac  # macOS ARM64 内测 DMG（随包 Node / DSH / 插件）
```

## 5. 改动规则

- 新增接口：先改 docs/requirement/ 与 packages/contracts，再实现与测试。
- **需求文档只写系统行为**：不写状态行、版本历史、决策记录与版本差异；演进轨迹看 git 历史，技术决定放 `arch/` 对应文档（技术选型与各域架构正文）。
- **原型先行**：未见原型不编码；评审采纳的结论回写 requirement 与 arch。
- 数据库变更走 `apps/cloud/db/migrations/`，命名 `NNNN_description.sql`，幂等可回放。
- 生产链路（媒体管线 / Agent 生产 / 教材 DSL / 课件断言 / 行情）改动前先读 docs/arch/05–07 对应节；断言词表与组件白名单扩展须冻结新契约版本。
- dsh 平台相关（仅学员端）：先对照 docs/arch/04 §8 的 P1–P12 硬约束基线。
- 部署相关（compose / Dockerfile / deploy.sh / CI）：先读 docs/arch/02云端服务架构 §8.1「compose 侧三条硬约束」与 §8.2「首次发布的六个易错点」——每一条都对应一类真实故障。
- 编码细则见 `docs/standard/01项目规范.md`。

## 6. 关键约定速查（详见 docs/arch/01 §二 技术选型 与各域架构文档）

| 约定 | 内容 |
|---|---|
| 生产端服务端化 | 教师浏览器工作台 + 云端 worker + 模型云端预置 |
| 学员推理上云 | 推理与额度计费都在云端，学员零配置（无 BYOK 通道） |
| 目录组织基线 | monorepo 结构、依赖纪律、文档位置（详见 docs/arch/01 §四） |
| 云端 Agent | 节级 Agent 自主生产（工具级复检 + 三连拒挂起，stopper 不经模型）+ langchain createAgent（节级）/ deepagents（对话）进程内 + 自定义 BaseChatModel + assistant-ui |
| 云端 Web 框架 | Next.js（App Router）：门户 SSG/ISR + 管理台/工作台 + 全部 `/v1/*` API（Route Handlers，Node runtime） |
