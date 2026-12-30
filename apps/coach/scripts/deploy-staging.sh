#!/bin/bash
# 伴学插件测试环境部署唯一入口（CI self-hosted runner 在 PR / push main / 手动触发时调用，也可本机手动运行）：
# 同步源码到独立部署目录 → 构建 coach → 打 tarball → 装进隔离 DSH profile → 校验学员壳 patch（--patch）→ 重启常驻 launchd 服务（DSH + 跳转门）。
# 不碰 ~/.dsh 与开发副本；重启会杀掉测试环境里运行中的 DSH 会话；单环境，后一次部署覆盖前一次。
# 用法：deploy-staging.sh        部署（CI 读 $GITHUB_WORKSPACE；本机读 origin/${COACH_BRANCH:-main}）
#       deploy-staging.sh --url  打印当前 token URL
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_URL="${COACH_REPO_URL:-$(git -C "$SCRIPT_DIR" remote get-url origin 2>/dev/null || true)}"
STAGING_DIR="${COACH_STAGING_DIR:-$HOME/Workspace/trend-suite-staging}"
PATCH_FILE="$STAGING_DIR/apps/coach/profile/student-shell.patch.yml"
DSH_HOME_DIR="${COACH_STAGING_DSH_HOME:-$HOME/.trend-suite/coach-staging}"
PROFILE="coach-staging"
DSH_PORT="${COACH_STAGING_DSH_PORT:-8891}"
GATE_PORT="${COACH_STAGING_GATE_PORT:-8890}"
LABEL="com.trend-suite.coach-staging"
GATE_LABEL="com.trend-suite.coach-gate"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
GATE_PLIST="$HOME/Library/LaunchAgents/$GATE_LABEL.plist"
LOG_DIR="$HOME/Library/Logs/$LABEL"
TOKEN_LOG="$LOG_DIR/dsh.stdout.log"
HOMEBREW_BIN="${HOMEBREW_BIN:-/opt/homebrew/bin}"
LAUNCH_PATH="$HOMEBREW_BIN:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"

export PATH="$LAUNCH_PATH"
export DSH_HOME="$DSH_HOME_DIR"

TOKEN_RE="http://127\.0\.0\.1:${DSH_PORT}/\?token=[A-Za-z0-9_-]+"

if [ "${1:-}" = "--url" ]; then
  url="$(grep -oE "$TOKEN_RE" "$TOKEN_LOG" 2>/dev/null | tail -n 1 || true)"
  [ -n "$url" ] || url="$(cat "$STAGING_DIR/.coach-url" 2>/dev/null || true)"
  [ -n "$url" ] || { echo "尚未部署：没有 token URL" >&2; exit 1; }
  echo "$url"
  exit 0
fi

# ---- 源码同步：CI 从 runner 检出取（PR 事件检出的是合并提交）；本机从 origin 取
if [ -n "${GITHUB_WORKSPACE:-}" ]; then
  if [ -d "$STAGING_DIR/.git" ]; then
    # runner 检出的 workspace 是浅克隆；向完整克隆导入新的 shallow 边界默认被 git 拒绝
    git -C "$STAGING_DIR" fetch -q --update-shallow "$GITHUB_WORKSPACE" HEAD
    git -C "$STAGING_DIR" reset -q --hard FETCH_HEAD
  else
    mkdir -p "$(dirname "$STAGING_DIR")"
    git clone -q "$GITHUB_WORKSPACE" "$STAGING_DIR"
  fi
  REF_DESC="${GITHUB_REF_NAME:-ci}"
else
  BRANCH="${COACH_BRANCH:-main}"
  [ -n "$REPO_URL" ] || { echo "无法确定仓库地址（git remote origin 为空）" >&2; exit 1; }
  if [ -d "$STAGING_DIR/.git" ]; then
    git -C "$STAGING_DIR" fetch -q origin "$BRANCH"
    git -C "$STAGING_DIR" reset -q --hard "origin/$BRANCH"
  else
    mkdir -p "$(dirname "$STAGING_DIR")"
    git clone -q --branch "$BRANCH" "$REPO_URL" "$STAGING_DIR"
  fi
  REF_DESC="$BRANCH"
fi
COMMIT="$(git -C "$STAGING_DIR" rev-parse --short=7 HEAD)"
echo "staging <- $REF_DESC@$COMMIT"

# ---- 构建插件 tarball（esbuild 已把 workspace 包打进 bundle，只需 build coach）
(cd "$STAGING_DIR" && pnpm install --frozen-lockfile --silent --filter '@trend-suite/coach...')
(cd "$STAGING_DIR" && pnpm --filter @trend-suite/coach build)
rm -rf "$STAGING_DIR/.pack"
mkdir -p "$STAGING_DIR/.pack"
(cd "$STAGING_DIR/apps/coach" && pnpm pack --pack-destination "$STAGING_DIR/.pack" >/dev/null)
TGZ="$(ls "$STAGING_DIR"/.pack/trend-suite-coach-*.tgz)"
echo "$COMMIT $(date -u +%FT%TZ)" > "$STAGING_DIR/.deploy-commit"

# ---- 装进隔离 DSH profile（同版本 tarball 重复 add 会显示 reused 不重装，必须先 remove）
mkdir -p "$DSH_HOME_DIR" "$LOG_DIR"
if [ ! -d "$DSH_HOME_DIR/profiles/$PROFILE" ]; then
  # 只在缺失时从 web 模板复制：--from-default-profile 会整体替换 profile（抹掉已装插件）
  dsh --profile "$PROFILE" --from-default-profile web --dump-config >/dev/null
fi
dsh plugin --profile "$PROFILE" remove @trend-suite/coach >/dev/null 2>&1 || true
dsh plugin --profile "$PROFILE" add -w "$TGZ"
# 摘壳 patch 对不上当前 DSH 或 profile 就直接中止（未知 id 只 warn 不报错，必须显式断言；P13）
"$STAGING_DIR/apps/coach/scripts/check-shell-patch.sh" "$PROFILE" "$PATCH_FILE"

# ---- launchd：plist 只在首次生成（改端口/环境变量须删 plist 重跑）；之后 kickstart -k 重启
# 学员壳起 plist 必须带 --patch：旧 plist 没有就删掉重建。
# 已加载的 launchd 作业不会因 plist 文件变化而更新参数，所以 restart 还要看 launchd 里的实参（下方）。
if [ -f "$PLIST" ] && ! grep -q -- '--patch' "$PLIST"; then
  rm -f "$PLIST"
  echo "旧 plist 缺少 --patch，重建：$PLIST"
fi
mkdir -p "$HOME/Library/LaunchAgents"
if [ ! -f "$PLIST" ]; then
  cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>EnvironmentVariables</key>
	<dict>
		<key>DSH_HOME</key>
		<string>$DSH_HOME_DIR</string>
		<key>PATH</key>
		<string>$LAUNCH_PATH</string>
	</dict>
	<key>KeepAlive</key>
	<true/>
	<key>Label</key>
	<string>$LABEL</string>
	<key>ProgramArguments</key>
	<array>
		<string>$HOMEBREW_BIN/dsh</string>
		<string>--profile</string>
		<string>$PROFILE</string>
		<string>--patch</string>
		<string>$PATCH_FILE</string>
		<string>--no-open</string>
		<string>--host</string>
		<string>127.0.0.1</string>
		<string>--port</string>
		<string>$DSH_PORT</string>
	</array>
	<key>RunAtLoad</key>
	<true/>
	<key>StandardErrorPath</key>
	<string>$LOG_DIR/dsh.stderr.log</string>
	<key>StandardOutPath</key>
	<string>$TOKEN_LOG</string>
	<key>WorkingDirectory</key>
	<string>$HOME</string>
</dict>
</plist>
EOF
  echo "plist 已生成：$PLIST"
fi
if [ ! -f "$GATE_PLIST" ]; then
  cat > "$GATE_PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>EnvironmentVariables</key>
	<dict>
		<key>GATE_PORT</key>
		<string>$GATE_PORT</string>
		<key>DSH_PORT</key>
		<string>$DSH_PORT</string>
		<key>TOKEN_LOG</key>
		<string>$TOKEN_LOG</string>
	</dict>
	<key>KeepAlive</key>
	<true/>
	<key>Label</key>
	<string>$GATE_LABEL</string>
	<key>ProgramArguments</key>
	<array>
		<string>$HOMEBREW_BIN/node</string>
		<string>$STAGING_DIR/apps/coach/scripts/staging-gate.mjs</string>
	</array>
	<key>RunAtLoad</key>
	<true/>
	<key>StandardErrorPath</key>
	<string>$LOG_DIR/gate.stderr.log</string>
	<key>StandardOutPath</key>
	<string>$LOG_DIR/gate.stdout.log</string>
</dict>
</plist>
EOF
  echo "plist 已生成：$GATE_PLIST"
fi

restart() {
  if launchctl print "gui/$UID_/$1" >/dev/null 2>&1; then
    if [ "$1" = "$LABEL" ]; then
      local loaded
      loaded="$(launchctl print "gui/$UID_/$1" 2>/dev/null || true)"
      case "$loaded" in
        *--patch*) launchctl kickstart -k "gui/$UID_/$1" ;;
        *)
          # launchd 里的作业参数是 bootstrap 时的快照：kickstart 不会读新 plist，必须 bootout 重装
          launchctl bootout "gui/$UID_/$1" || true
          sleep 1
          launchctl bootstrap "gui/$UID_" "$2"
          ;;
      esac
    else
      launchctl kickstart -k "gui/$UID_/$1"
    fi
  else
    launchctl bootstrap "gui/$UID_" "$2"
  fi
}
UID_="$(id -u)"

# ---- 重启 DSH 并等新 token 行（启动日志里「dsh web: http://127.0.0.1:<port>/?token=…」）
before=0
[ -f "$TOKEN_LOG" ] && before="$(wc -l < "$TOKEN_LOG" | tr -d ' ')"
restart "$LABEL" "$PLIST"
TOKEN_URL=""
for _ in $(seq 1 60); do
  TOKEN_URL="$(tail -n +"$((before + 1))" "$TOKEN_LOG" 2>/dev/null | grep -oE "$TOKEN_RE" | tail -n 1 || true)"
  [ -n "$TOKEN_URL" ] && break
  sleep 1
done
if [ -z "$TOKEN_URL" ]; then
  echo "DSH 60s 内未就绪，看 $LOG_DIR/dsh.stderr.log" >&2
  tail -n 20 "$LOG_DIR/dsh.stderr.log" >&2 2>/dev/null || true
  exit 1
fi

# ---- 重启跳转门并验证固定入口 302 到 token URL
restart "$GATE_LABEL" "$GATE_PLIST"
code=""
for _ in $(seq 1 15); do
  code="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$GATE_PORT/" || true)"
  [ "$code" = "302" ] && break
  sleep 1
done
location="$(curl -sI "http://127.0.0.1:$GATE_PORT/" | tr -d '\r' | awk 'tolower($1)=="location:"{print $2}' || true)"
if [ "$code" != "302" ] || [ "$location" != "$TOKEN_URL" ]; then
  echo "跳转门异常：code=$code location=[$location]，看 $LOG_DIR/gate.stderr.log" >&2
  exit 1
fi

# token 不进公开 CI 日志（开源仓库）：只落 mini 本机文件
printf '%s\n' "$TOKEN_URL" > "$STAGING_DIR/.coach-url"
chmod 600 "$STAGING_DIR/.coach-url"

# ---- 业务闭环烟测：真实浏览器打开固定入口 → 启动页 / 登录注册 →（登录后）我的课程 → 进课读节 → 图示出像素
# 测试环境未登录时只验学员壳与登录页。要每次部署都跑课程闭环，在 mini 上放 $STAGING_DIR/.coach-smoke.env
# （不进仓库与 CI 日志；未被 git 跟踪，部署同步源码不会带走）：
#   STAGING_SMOKE_USERNAME='<已开通课程权限的学员账号>'
#   STAGING_SMOKE_PASSWORD='<口令>'
# 烟测用它登录后继续；没有这个文件或账号未开通时脚本显式 [SKIP] 课程闭环；mini 未装 Playwright 时整体 [SKIP]。
SMOKE_ENV="$STAGING_DIR/.coach-smoke.env"
if [ -f "$SMOKE_ENV" ]; then
  set -a
  # shellcheck disable=SC1090
  . "$SMOKE_ENV"
  set +a
fi
STAGING_GATE_URL="http://127.0.0.1:$GATE_PORT/" \
  node "$STAGING_DIR/apps/coach/scripts/staging-smoke.mjs"

echo "deployed $REF_DESC@$COMMIT → http://127.0.0.1:$GATE_PORT/（固定入口；token URL 见 mini:$STAGING_DIR/.coach-url，或运行 $0 --url）"
