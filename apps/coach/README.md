# 趋势伴学 · `@trend-suite/coach`

学员端 DSH 插件：把 DeepSeek Harness 变成学员专用的「趋势伴学」客户端——打开即落在课程学习主面板（无 DSH 通用侧栏），读趋势理论课程；学习时遇到问题，直接在 **课程自带的对话面**（DSH 的对话框架，换品牌壳）提问——插件向 DSH 注册「趋势伴学」模型适配器（`trend-coach / trend-coach-qa`），选中它（登录后自动设为默认）即可流式拿到带当前学习位置、云端检索生成的带引用回答。推理、内容、鉴权与额度都在云端，**插件不持有模型密钥，不做本地推理**；通用壳件的摘除由预置学员 profile 的 `--patch` 层完成（见「安装与打开」）。

## 能做什么

- **扫码登录**：登录向导把云端下发的授权页链接在本机渲染成二维码（`uqr`，白底深色，深色主题下也可扫），手机扫码登录学员账号并批准；同时保留数字码与「打开授权页」链接作备用。账号未授权时授权页提示「账号未授权，请联系管理员」，插件侧也映射为可读提示。授权完成后 grant 只存 DSH 本机凭据库；访问令牌过期前 30 秒自动轮换；`401` 只刷新重试一次，`403` 设备不匹配不重试。
- **课程学习主面板**：三列布局（目录树 / 阅读区 / 本节栏；窄屏收成单列 + 目录抽屉），是学员 profile 的默认落地页。目录树按 课程 → 章节 → 节 展示进度与完成勾，树底是**历史提问**（本机会话最近 20 条，点开回到旧会话）；阅读区把正文 DSL（`@trend-suite/dsl`）、内嵌片段播放器（到片段终点自动暂停并上报进度）、12 类互动课件与随堂测验装在一起——正文 `:::replay` 内联回放，其余课件单列，测验题号连续、只在本机判分（不作答上送）；本节栏给出大纲锚点、向伴学问本节与本节进度。
- **直接在 DSH 对话里答疑**：插件不自绘 AI 消息流或问答输入框。它经 `ctx.llm.registerAdapter` 向 DSH 注册 `trend-coach` provider 的 `trend-coach-qa` 模型；设备授权通过后自动把它设为 DSH 默认模型。课程主面板把当前课程、节、播放位置与选中文本写入 Host 进程内的学习位置（全局活动上下文，DSH 会话自己同步的上下文优先），适配器回答时自动带上它，调用云端 `POST /v1/qa/ask/stream`（SSE）并把正文增量逐片转成 DSH 的 `text-delta`。回答完成后在末尾追加三个围栏块（`trend-citations` / `trend-nearest` / `trend-usage`），客户端经 `conversation.chat.markdown.fence` slot 渲染成可点引用芯片、最近知识点「课程未覆盖」提示与额度条。幂等键按会话 + 用户消息 id 生成，模型重试不重复扣费。另有 `trend_coach_list_courses` 工具回答「有哪些课 / 学到哪」。
- **向伴学问 / 选中即问**：主面板头部「问伴学」与阅读区选区浮出的「选中即问」把问题预填进新的 DSH 会话输入框（不自动发送）；选中原文只在本机内存作为上下文。对话面头部挂品牌栏：品牌标 + 「返回课程」（回课程面板，保留当前节与阅读位置）+ 外观三态；无会话首页是品牌 hero；composer 占位是品牌文案。
- **引用回跳**：DSH 对话框里保留完整回答与引用芯片；右侧栏「趋势伴学」页签上方同时显示最近一次答疑的引用卡片。点击引用芯片 → 切回课程学习主面板并打开引用所属节 → 取该节签名播放会话 → 定位到 `fromMs` 自动起播，到 `toMs` 自动暂停。HLS 在 Chromium/Electron 用内置的 `hls.js`，Safari 用原生 HLS。
- **额度透明**：右上角常驻余额；回答末尾的额度围栏显示本次消耗与剩余，右侧栏「趋势伴学」页签的额度中心列出流水，答疑后自动刷新。`quota_exhausted` 由云端明确返回并映射为 DSH `QUOTA` 失败码，界面和对话都能看到充值指引。课程浏览、播放与进度不经问答接口，不耗额度。
- **隐私边界**：互动课件与随堂测验的作答、播放器状态、选中文本与问答消息只在当前页面/进程内存；不落盘、不写日志。额度明细只展示云端返回的维度摘要。
- **双语与品牌主题**：简体中文 + English；注册明暗两份品牌主题（`--dsw-alias-*` token），外观三态（明亮 / 暗黑 / 跟随系统）以内置偏好为持久真相映射，宿主壳件与课程面板同一套皮。

## 安装与打开

### 从 GitHub Release 安装（推荐）

版本发布以 `coach-v<版本>` tag 驱动，GitHub Release 附件包含版本化 tarball、固定别名 `trend-suite-coach.tgz`（始终指向最新版）与 `checksums.txt`：

```bash
dsh plugin --profile web add -w https://github.com/<owner>/trend-suite/releases/latest/download/trend-suite-coach.tgz
```

`<owner>` 为托管本仓库的 GitHub 账号。要固定到某个版本，把 URL 换成 `.../releases/download/coach-v<版本>/trend-suite-coach-<版本>.tgz`。tarball 自带完整构建产物（Host/Client 均已打包，无需安装依赖，也不依赖 monorepo 内的私有包）。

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

学员 profile 启动后默认落在 **课程学习主面板**（无 DSH 通用侧栏）：左侧目录树（树底「历史提问」）、中间阅读区、右侧本节栏。对话面的品牌栏与外观切换：

1. 对话头部品牌栏点 **返回课程** 回到课程主面板（保留当前节与阅读位置）；
2. 对话头部品牌栏的外观按钮切 明亮 / 暗黑 / 跟随系统；
3. 右侧栏点指南/加号选 **趋势伴学**，或在会话输入框右侧的工具栏点 **伴学**（用量账本与最近引用）。

首次打开会进入登录向导：用手机扫描界面上的二维码，用学员账号登录授权页并批准即可（账号未授权请联系管理员）；无法扫码时可用数字码或「打开授权页」链接。不需要在 DSH 里填写任何模型密钥。进入某一节后学习位置会同步到 Host，此时切到 DSH 对话框直接提问即可；主面板里的「向伴学问本节」/「选中即问」会打开新会话草稿并预填问题，不会自动发送。

### 测试环境（mini 常驻）

CI 在 PR（同仓分支）/ push main / 手动触发时自动构建插件并部署到开发机（Mac mini）上常驻的隔离 DSH，供远程体验当前分支的效果（细节见 [`docs/arch/02云端服务架构.md`](../../docs/arch/02云端服务架构.md) §8.4）：

```bash
# MacBook 上建隧道（两个端口都要转发：8890 固定入口、8891 DSH 本体）
ssh -N -L 8890:127.0.0.1:8890 -L 8891:127.0.0.1:8891 <mini-ssh-alias>
# 然后浏览器打开 http://127.0.0.1:8890/ —— 跳转门会 302 到当前的 token URL（每次重启轮换，书签不变）
```

也可在 MacBook 的 `~/.ssh/config` 里给 `<mini-ssh-alias>` 加 `LocalForward 8890 127.0.0.1:8890` 与 `LocalForward 8891 127.0.0.1:8891`，之后 `ssh <mini-ssh-alias>` 即带上隧道。部署脚本先跑 `check-shell-patch.sh` 校验摘壳补丁，再以 `--patch apps/coach/profile/student-shell.patch.yml` 重启 DSH（旧 launchd plist 缺少 `--patch` 会自动重建）。测试环境直连生产云端：用真实学员账号登录，问答真实扣额度；每次部署会重启 DSH（运行中的会话被杀），后一次部署覆盖前一次。

## 云端依赖与接口契约

学员端接口的跨端单一真相源是 [`packages/contracts/src/student.ts`](../../packages/contracts/src/student.ts)。云端尚未提供某个接口时，插件会停在明确的错误态，不会伪造课程、答案或额度。

插件 Host 作为本机 BFF，只转发到以下云端路由（请求带 `Authorization: Bearer …` 和 `x-device-id`）：

| 功能 | 云端路由 |
|---|---|
| 设备授权 | `POST /v1/auth/device/code`、`POST /v1/auth/device/token` |
| 令牌续期 / 吊销 / 当前用户 | `POST /v1/auth/refresh`、`POST /v1/auth/revoke`、`GET /v1/auth/me` |
| 课程列表 / 课程目录 | `GET /v1/catalog/courses`、`GET /v1/catalog/courses/{id}` |
| 已发布节 / 按节播放会话 | `GET /v1/catalog/sections/{id}`、`POST /v1/catalog/sections/{id}/playback` |
| 学习进度 | `POST /v1/catalog/progress` |
| 智能问答（流式 SSE，由趋势伴学 LLM 适配器调用） | `POST /v1/qa/ask/stream` |
| 余额与额度流水 | `GET /v1/billing/summary` |

错误体约定 `{ "error": { "code": "…", "message": "…" } }`。插件消费的错误码含义见 [`docs/arch/04学员端插件架构.md`](../../docs/arch/04学员端插件架构.md) §3.2。额度不足使用 `quota_exhausted`。

> 内容边界：目录、正文、图示地址、原始片段窗口都来自云端；插件不缓存、不内置课程。`paragraph`、`:::cards`、`:::figure` 等教材容器块用仓库共享的 `@trend-suite/dsl` 解析。`:::figure` 渲染云端签名 URL，学生作答（如回放判断）只在本机内存。

## 配置

默认连接产品托管平台。可在插件行配置里设置：

- `cloudBaseUrl`：云端根地址；默认根据环境变量 `TREND_COACH_CLOUD_URL` 或内置产品地址确定。仅允许 HTTPS，本机开发可用 HTTP。
- `requestTimeoutMs`：单次云端请求超时（默认 15000ms）。
- `deviceLabel`：设备授权时显示在云端授权页的设备名。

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
- `dist/client.js`：浏览器单文件，`window.__ModuleLoader__` 包装；`react` 从 DSH 模块表取，`hls.js` 与 `uqr` 内联。`dsh.client.inject` 只排列激活依赖，不导入 DSH Client 实现。

发布（`.github/workflows/release-coach.yml`）：把 `apps/coach/package.json` 的 `version` 升到新版本并合入 main，打 tag `coach-v<版本>`（如 `coach-v0.3.0`）推送，或手动触发该 workflow 并给出已有 tag；CI 校验 tag 与 `package.json` 版本一致后构建、打包并创建/更新 GitHub Release。

DSH 模型适配器与上下文：

- **LLM 适配器**：`ctx.llm.registerAdapter(['trend-coach'], adapter)` 注册 provider `trend-coach` / model `trend-coach-qa`。适配器把 DSH 的 `messages` 取最近一条真人用户消息作为 `question`，带学习上下文与幂等键调云端 SSE；`delta` 转 `text-delta`，`done` 后落 `StudyStore` 并追加围栏 trailer（`trend-citations` 引用 / `trend-nearest` 最近知识点 / `trend-usage` 额度）；云端错误码映射成 DSH 失败码（`QUOTA` / `AUTH` / `TRANSPORT` …）。登录成功（`/auth/device/poll` approved）后经 `agentDefaultModel.saveSelection` 设为默认模型。
- `trend_coach_list_courses`：返回可学习课程、简介与进度，不消耗问答额度；`trend_coach_ask` 工具已下线。
- 当前学习位置只存在 Host 进程内 `StudyStore`（课程主面板写入全局活动上下文，DSH 会话自己同步的会话域上下文优先；不写文件、不进指标、不进凭据库；退出/卸载即消失），并 `ctx.systemPrompt.section()` 以课程/节标题、已看秒数与选中原文引述提示 DSH 何时使用趋势伴学模型。

目录边界：

- `src/host/`：BFF 路由、设备 grant 续期、云端调用、LLM 适配器、错误映射；不碰模型 SDK。
- `src/client/`：课程学习主面板（三列）、右侧栏用量与最近引用、对话流围栏渲染与跳转桥、播放器；不调用 Node API，不直接访问云端。
- `src/shared/`：两半共用的状态与常量。
- `scripts/build.mjs`：Host/Client 构建；`test/`：Host 云端边界、错误映射、状态流程与客户端纯函数的测试。

## 已知范围

本版聚焦 S3–S6 的可运行闭包（登录 → 课程学习主面板（目录、正文、内嵌片段、互动课件、随堂测验本地判分、进度）→ DSH 对话答疑 → 引用回跳 → 额度）。S7 互动课堂（讲解音轨、白板与场景编排）、语音转写、图片提问、充值支付、指标上报与客户端自动更新不在本版；云端接口缺失时对应操作会显出可读错误，而不是静默失败。
