#!/bin/bash
# 校验学员壳 --patch 与当前 DSH 的 profile 对得上（架构 04 §9.1 / P13、P14）：
#   apps/coach/scripts/check-shell-patch.sh <profile> [patch 文件]
# dsh --patch 按 id 整行覆盖、未知 id 只 warn（--dump-config 打到 stderr、退出码仍 0），
# 所以必须抓 stderr 并逐条断言 patch 里的每个 id 在最终配置里都是 disabled: true。
# 升 dsh 与每次部署前必跑；默认 DSH_HOME 由调用方环境决定。
set -euo pipefail

PROFILE="${1:?用法: check-shell-patch.sh <profile> [patch 文件]}"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PATCH="${2:-$SCRIPT_DIR/../profile/student-shell.patch.yml}"
[ -f "$PATCH" ] || { echo "找不到 patch 文件：$PATCH" >&2; exit 1; }

TMP_OUT="$(mktemp)"
TMP_ERR="$(mktemp)"
trap 'rm -f "$TMP_OUT" "$TMP_ERR"' EXIT

if ! dsh --profile "$PROFILE" --patch "$PATCH" --dump-config >"$TMP_OUT" 2>"$TMP_ERR"; then
  echo "dsh --dump-config 失败：" >&2
  cat "$TMP_ERR" >&2
  exit 1
fi

if grep -E 'patch: .*(not found|mismatch)' "$TMP_ERR" >/dev/null; then
  echo "patch 与 profile 对不上（未知 id 或 name 不匹配）：" >&2
  grep -E 'patch: .*(not found|mismatch)' "$TMP_ERR" >&2
  exit 1
fi

failed=0
total=0
while IFS= read -r id; do
  [ -n "$id" ] || continue
  total=$((total + 1))
  if ! awk -v id="$id" '
    /^- / || /^#/ { inBlock = 0 }
    $0 == "- id: " id { inBlock = 1; next }
    inBlock && $0 == "  disabled: true" { ok = 1 }
    END { exit ok ? 0 : 1 }
  ' "$TMP_OUT"; then
    echo "patch id 未生效（dump 中没有 disabled: true）：$id" >&2
    failed=$((failed + 1))
  fi
done < <(grep -E '^- id: ' "$PATCH" | sed -E 's/^- id: *//')

if [ "$total" -eq 0 ]; then
  echo "patch 文件里没有 - id: 行：$PATCH" >&2
  exit 1
fi
if [ "$failed" -ne 0 ]; then
  echo "学员壳 patch 校验失败：$failed / $total 条未生效" >&2
  exit 1
fi
echo "学员壳 patch OK：$total 条 id 全部 disabled: true（profile ${PROFILE}）"
