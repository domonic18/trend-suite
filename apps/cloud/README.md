# @trend-suite/cloud

云端服务（Next.js App Router + PostgreSQL + pgvector，全部 `/v1/*` API 走 Route Handlers）。需求与架构文档在仓库根 `docs/`（`requirement/`、`arch/`）；发布与监控脚本在本包 `cicd/` 与 `scripts/ops/`。

## 常用命令

```bash
pnpm --filter @trend-suite/cloud dev     # 127.0.0.1:3940
pnpm --filter @trend-suite/cloud check   # 类型检查
pnpm --filter @trend-suite/cloud test
npm run db:up                              # 本地 PostgreSQL（workspace/ 持久化）
npm run migrate
```

## 目录约定

- `src/app/`：Next.js 薄路由层（页面 + `/api/v1/*` Route Handlers，只解析请求委派 server）
- `src/server/<域>/`：服务端真相（业务域同名目录，如 content / production / pipeline / llm / models）
- `src/worker.ts`：worker 进程入口；任务分派经 `src/server/worker-handlers.ts` 注册表组装（五类 job kind，缺注册不过编译）
- `src/features/<域>/`：浏览器切片（与 server 域同名成对，**不得 import src/server**）
- `src/components/ui/`：shadcn vendored 组件；`src/lib/`：应用级常量（routes / breakpoints）
- `db/`：数据库之家（migrations / initdb / seed）
- `deploy/`：镜像与反代（Dockerfile、caddy）
- `cicd/`：发布与监控（deploy.sh、monitoring 模板）
- `docker-compose*.yml`：compose 三件套（本地 PG / dev / prod）
- `workspace/`：运行期持久化数据（gitignore，不入库）

模块对照表与分层纪律见 `AGENTS.md` §3 与 `docs/arch/02` §2；server 域间依赖方向由 `test/server-boundaries.test.ts` 守卫（越界边须进豁免表写明理由，违规集与豁免集一一对应）。
