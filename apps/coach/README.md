# 趋势伴学 · `@trend-suite/coach`

学员端 DSH 插件：把 DeepSeek Harness 变成学员专用的「趋势伴学」客户端——打开即落在课程学习主面板（无 DSH 通用侧栏）。启动页介绍趋势交易理论，用用户名和口令注册 / 登录；有课程权限的学员进入我的课程，在课程页读趋势理论课程，并在**课程页右栏的伴学对话面板**里对着课程提问（流式回答、带引用、可回跳原片）。推理、内容、鉴权与额度都在云端，**插件不持有模型密钥，不做本地推理，也不注册模型**；通用壳件的摘除由学员 profile 的 `--patch` 层完成（见「安装与打开」）。

## 能做什么

- **启动页**：未登录启动的第一页，介绍趋势交易理论（标题 / 导语 / 趋势示意图 / 四条要点），「开始学习」进登录 / 注册页；右上角只有外观图标钮。
- **用户名 + 口令注册 / 登录**（不用设备码）：居中卡片，「登录 / 注册」页签就地切换；注册成功即登录。登录 / 注册请求只经 Host 转发到云端，口令不落本机。登录成功后签发的 grant（令牌）只存 DSH 本机凭据库：访问令牌过期前 30 秒自动轮换，`401` 只刷新重试一次，`403` 不重试。
- **权限门禁**：已登录但未开通课程权限（新注册账号默认如此）时，只显示**未开通提示**——当前账号 +「重新检查」+「退出登录」，不展示任何课程内容；管理员开通后点「重新检查」即进我的课程。权限由云端判定（学习类接口返回 `403 account_not_authorized`），插件只按响应呈现。
- **我的课程**：登录后的落地页——封面卡片（教师上传的封面，无封面回退首字色块）、课程名搜索、进度与状态（未开始 / 学习中 / 已完成），入口文案按进度是「继续学习」或「开始学习」。
- **课程页四列**：左列功能菜单栏（当前只有「课件」）、课程目录侧栏、中列阅读区（节头 → 片段播放器 → 教材正文 → 本节互动课件与随堂测验）、右列伴学对话面板。课程目录在菜单栏与阅读区之间（章 → 节，当前节高亮，点节切节），栏内与头部按钮均可收起 / 展开，折叠态记在本机；≤1100 目录变左侧抽屉。对话栏可拖边调宽（260–560）并一键折叠，收起后缘边图标重开，宽度与折叠态记在本机；≤900 对话栏变抽屉，≤700 收成单列。面包屑可点（「我的课程」回列表）。
- **阅读与播放**：正文 DSL（`@trend-suite/dsl`）、内嵌片段播放器（到片段终点自动暂停并上报进度）、12 类互动课件与随堂测验；正文里的 `:::replay` / `:::lab` 课件内联渲染，其余课件单列；测验题号连续、只在本机判分（作答不上送）。
- **课程页内问答**：对话面板经 Host BFF 的 SSE 路由（`POST /trend-coach/api/ask/stream`）直连云端 `POST /v1/qa/ask/stream`，流式输出带引用的回答。回答里的引用芯片可点：打开引用所属节 → 按 `fromMs` 自动起播 → 到 `toMs` 自动暂停（HLS 在 Chromium / Electron 用内置的 `hls.js`，Safari 用原生 HLS）。「向伴学问本节」与阅读区选中后的「选中即问」把内容预填进输入框（不自动发送），检索范围只走结构化学习上下文。生成中可停止（保留已生成部分），失败可重试（复用同一次提问的幂等键，不重复扣费）。
- **会话列表**：面板头部的当前会话标题就是切换器——点开按今天 / 昨天 / 更早分组的列表（当前会话高亮），可重命名、删除（两步确认）；「新对话」另起一段，输入从空白开始。会话只是本机的分组（模型上下文与额度口径不变），新对话 / 切换 / 删除会先停下正在生成的回答（保留已流式文本，可重试）。
- **额度透明**：回答末尾的额度条显示本次消耗与剩余，账号菜单显示问答余额；额度不足（`quota_exhausted`）在同一面板如实呈现并给充值入口。课程浏览、播放与进度不经问答接口，不耗额度。
- **隐私边界**：口令不落盘、不进日志；互动课件与随堂测验的作答、播放器状态、选中文本只在页面 / Host 进程内存；对话记录按课程、按会话存本机 localStorage（每课至多 20 段会话、每段保留最近 60 条）。额度明细只展示云端返回的维度摘要。
- **双语与品牌主题**：简体中文 + English；注册明暗两份品牌主题（`--dsw-alias-*` token）。头部的外观图标钮即当前模式，点开三选一（明亮 / 暗黑 / 跟随系统）；宿主内置三态是持久真相，宿主壳件与课程面板同一套皮。

## 安装与打开

### 从 GitHub Release 安装（推荐）

版本发布以 `coach-v<版本>` tag 驱动，GitHub Release 附件包含版本化 tarball、固定别名 `trend-suite-coach.tgz`（始终指向最新版）与 `checksums.txt`：

```bash
dsh plugin --profile web add -w https://github.com/<owner>/trend-suite/releases/latest/download/trend-suite-coach.tgz
```

`<owner>` 为托管本仓库的 GitHub 账号。要固定到某个版本，把 URL 换成 `.../releases/download/coach-v<版本>/trend-suite-coach-<版本>.tgz`。tarball 自带完整构建产物（Host / Client 均已打包，无需安装依赖，也不依赖 monorepo 内的私有包）。

### 本地打包安装（开发态）

在仓库根目录：

```bash
pnpm install
pnpm --filter @trend-suite/coach build
(cd apps/coach && pnpm pack --pack-destination /tmp/coach-pack)
dsh plugin --profile web add -w /tmp/coach-pack/trend-suite-coach-0.3.0.tgz
```

也可以直接把本目录作为一个 bundle 安装（在 DSH 的「插件」页添加本地插件目录）。

包内声明：

- `dsh.bundle.patch`：插入 `trend-coach` 这一行；
- `dsh.client`：同时提供 Host 与浏览器半；
- `engines.dsh`：`^0.3.0-rc.4`（与实际验证的 DSH 版本一致）。

### 学员 profile（预置摘壳 + 启动）

学员专用 profile 在 `dsh-web-app` 之上用 `--patch` 叠加摘壳补丁 [`profile/student-shell.patch.yml`](profile/student-shell.patch.yml)，把 DSH 通用壳件（会话列表、设置页、插件管理、推荐卡等）按 id 关掉。插件包本身不含摘壳配置，装进任何 DSH 都不变形。

```bash
dsh --profile student --from-default-profile web --dump-config >/dev/null
dsh plugin --profile student add -w /tmp/coach-pack/trend-suite-coach-0.3.0.tgz
apps/coach/scripts/check-shell-patch.sh student
dsh --profile student --patch apps/coach/profile/student-shell.patch.yml
```

- 补丁每条只写 `id` + `disabled: true`（不写 `config` / `name`，避免抄宿主默认值后随升级漂移）；摘壳不改 profile 的 `cordis.patch.yml`（运行期会被 DSH 写入偏好）。
- `dsh` 对未知 id 只 warn（退出码仍 0）：**升级 dsh 或改动补丁后必跑 `check-shell-patch.sh <profile>`**，它断言 stderr 零 `not found` / `mismatch` 且每个 id 在最终配置里是 `disabled: true`。
- 被硬注入依赖的宿主行（`ui-settings`、`ui-workspace`、`ui-layout`、`ui-conversation` 等）不能关，只关其 UI 入口。

### 打开方式

学员 profile 启动后默认落在**课程学习主面板**（无 DSH 通用侧栏），五个视图都在这一张面板里切换：

1. 首次打开是**启动页**（趋势交易理论导览），点「开始学习」进登录 / 注册页；
2. 用用户名 + 口令登录，或切到「注册」页签创建账号（注册成功即登录；新账号默认未开通课程权限，由管理员在运营控制台开通）；
3. 已开通 → **我的课程** → 点课程卡进课程页，落在该课上次学到的节（没学过则第一节未学完的节）；未开通 → **未开通提示**，开通后点「重新检查」。

课程页：左列功能菜单栏、课程目录侧栏（可收起，≤1100 变左侧抽屉）、中列阅读区、右栏伴学对话面板（拖边调宽、头部按钮折叠、缘边图标重开）。头部右上角：外观图标钮（点开三选一）与账号头像钮（点开看账号名、问答余额、退出登录）。不需要在 DSH 里填写任何模型密钥。

### 测试环境（mini 常驻）

CI 在 PR（同仓分支）/ push main / 手动触发时自动构建插件并部署到开发机（Mac mini）上常驻的隔离 DSH，供远程体验当前分支的效果（细节见 [`docs/arch/02云端服务架构.md`](../../docs/arch/02云端服务架构.md) §8.4）：

```bash
# MacBook 上建隧道（两个端口都要转发：8890 固定入口、8891 DSH 本体）
ssh -N -L 8890:127.0.0.1:8890 -L 8891:127.0.0.1:8891 <mini-ssh-alias>
# 然后浏览器打开 http://127.0.0.1:8890/ —— 跳转门会 302 到当前的 token URL（每次重启轮换，书签不变）
```

也可在 MacBook 的 `~/.ssh/config` 里给 `<mini-ssh-alias>` 加 `LocalForward 8890 127.0.0.1:8890` 与 `LocalForward 8891 127.0.0.1:8891`，之后 `ssh <mini-ssh-alias>` 即带上隧道。部署脚本先跑 `check-shell-patch.sh` 校验摘壳补丁，再以 `--patch apps/coach/profile/student-shell.patch.yml` 重启 DSH（旧 launchd plist 缺少 `--patch` 会自动重建）。测试环境直连生产云端：用真实学员账号登录，问答真实扣额度；每次部署会重启 DSH（运行中的会话被杀），后一次部署覆盖前一次。

部署末尾跑烟测 [`scripts/staging-smoke.mjs`](scripts/staging-smoke.mjs)：环境里已登录（grant 留在本机凭据库）就直接验课程闭环；未登录时先验启动页与登录页，给了烟测账号（`STAGING_SMOKE_USERNAME` / `STAGING_SMOKE_PASSWORD`）就登录后继续，否则显式 `[SKIP]` 课程闭环。烟测账号不进仓库：在部署机的部署目录放 `.coach-smoke.env`（写法见 `deploy-staging.sh` 末尾注释），账号需已开通课程权限。

## 云端依赖与接口契约

学员端接口的跨端单一真相源是 [`packages/contracts/src/student.ts`](../../packages/contracts/src/student.ts) 与 [`auth.ts`](../../packages/contracts/src/auth.ts)。云端尚未提供某个接口时，插件会停在明确的错误态，不会伪造课程、答案或额度。

插件 Host 作为本机 BFF，只转发到以下云端路由（请求带 `Authorization: Bearer …` 和 `x-device-id`）：

| 功能 | 云端路由 |
|---|---|
| 账号登录 / 注册 | `POST /v1/auth/login`、`POST /v1/auth/register` |
| 令牌续期 / 吊销 / 当前用户 | `POST /v1/auth/refresh`、`POST /v1/auth/revoke`、`GET /v1/auth/me` |
| 课程列表 / 课程目录 | `GET /v1/catalog/courses`、`GET /v1/catalog/courses/{id}` |
| 已发布节 / 按节播放会话 | `GET /v1/catalog/sections/{id}`、`POST /v1/catalog/sections/{id}/playback` |
| 学习进度 | `POST /v1/catalog/progress` |
| 智能问答（流式 SSE，课程页对话面板经 BFF 透传） | `POST /v1/qa/ask/stream` |
| 余额与额度流水 | `GET /v1/billing/summary` |

错误体约定 `{ "error": { "code": "…", "message": "…" } }`。插件消费的错误码含义见 [`docs/arch/04学员端插件架构.md`](../../docs/arch/04学员端插件架构.md) §3.2。额度不足使用 `quota_exhausted`。

浏览器半只访问同源的本机 BFF（前缀 `/trend-coach/api`）：登录 / 注册 / 登出 / 登录态、账号、课程、节、播放会话、进度、问答 SSE、学习上下文、余额，以及云端签名媒体（HLS、图示、封面）的同源代理——令牌不离开 Host，媒体域也不用开 CORS。

> 内容边界：目录、正文、图示地址、原始片段窗口都来自云端；插件不缓存、不内置课程。`paragraph`、`:::cards`、`:::figure` 等教材容器块用仓库共享的 `@trend-suite/dsl` 解析。`:::figure` 渲染云端签名 URL，学生作答（如回放判断）只在本机内存。

## 配置

默认连接产品托管平台。可在插件行配置里设置：

- `cloudBaseUrl`：云端根地址；默认根据环境变量 `TREND_COACH_CLOUD_URL` 或内置产品地址确定。仅允许 HTTPS，本机开发可用 HTTP。
- `requestTimeoutMs`：单次云端请求超时（默认 15000ms）。
- `deviceLabel`：登录 / 注册时随请求登记的设备名。

登录页底部的「连接设置」可在 DSH 内直接改 `cloudBaseUrl`（写入 profile 的插件配置行并重新装载）。普通学员无需使用。

## 开发

在仓库根目录：

```bash
pnpm install
pnpm --filter @trend-suite/coach check
pnpm --filter @trend-suite/coach test
pnpm --filter @trend-suite/coach build
```

`build` 产出：

- `dist/index.js`：Host（Node ESM）。打包共享契约与校验，不依赖 `@deepseek-ai/*` 运行时包。
- `dist/client.js`：浏览器单文件，`window.__ModuleLoader__` 包装；`react` 从 DSH 模块表取，`hls.js` 内联。`dsh.client.inject` 只排列激活依赖，不导入 DSH Client 实现。

发布（`.github/workflows/release-coach.yml`）：把 `apps/coach/package.json` 的 `version` 升到新版本并合入 main，打 tag `coach-v<版本>`（如 `coach-v0.3.0`）推送，或手动触发该 workflow 并给出已有 tag；CI 校验 tag 与 `package.json` 版本一致后构建、打包并创建 / 更新 GitHub Release。

### 本地联调（不连云端）

[`test/fixtures/preview-cloud.ts`](test/fixtures/preview-cloud.ts) 是一个内存演示云，只实现契约里 auth / student 两个契约的 HTTP 表面，让登录 / 注册、未开通提示、课程列表、阅读、问答、引用播放、额度和进度都能走通：

```bash
COACH_PREVIEW_PORT=8787 node --import tsx test/fixtures/preview-cloud.ts
DSH_HOME=<隔离的 DSH 目录> TREND_COACH_CLOUD_URL=http://127.0.0.1:8787 \
  dsh --profile student --patch profile/student-shell.patch.yml --host 127.0.0.1 --port <端口>
```

- 账号（口令均为 `preview-pass`）：`coach-student` 已开通课程权限；`coach-disabled` 已停用（登录返回 `403 account_disabled`）；在插件里注册的账号默认未开通。
- 开通 / 取消开通是开关式切换：`curl "http://127.0.0.1:8787/fixture/access?username=<name>"`。
- 演示数据只在本机内存里，不是生产实现，也不属于插件发布产物。

目录边界：

- `src/host/`：BFF 路由、账号登录 / 注册与 grant 续期、云端调用与契约校验、问答 SSE 透传、媒体同源代理、错误映射；不碰模型 SDK。
- `src/client/`：课程学习主面板（启动页 / 登录注册 / 未开通提示 / 我的课程 / 课程页）、伴学对话面板、播放器与课件渲染；不调用 Node API，不直接访问云端。
- `src/shared/`：两半共用的类型、常量与 SSE 帧解析。
- `scripts/build.mjs`：Host / Client 构建；`test/`：BFF 路由、云端边界与错误映射、SSE 透传、面板纯函数与布局、样式约束、摘壳补丁。

## 已知范围

本版覆盖 S1、S3–S6 的可运行闭包（启动页 → 注册 / 登录 → 权限门禁 → 我的课程 → 课程页阅读、播放、互动课件、随堂测验本机判分、进度 → 课程页内问答 → 引用回跳 → 额度）。S7 互动课堂（讲解音轨、白板与场景编排）、语音转写、图片提问、充值支付、指标上报与客户端自动更新不在本版；云端接口缺失时对应操作会显出可读错误，而不是静默失败。
