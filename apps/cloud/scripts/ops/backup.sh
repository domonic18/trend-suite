#!/usr/bin/env bash
# 发布前数据库备份（pg_dump + gzip；保留最新几份 + 每周最新 1 份）。
# 用法：ENV_FILE=.env.prod COMPOSE_FILE=docker-compose-prod.yml bash scripts/ops/backup.sh
# deploy.sh 在换容器之前调用本脚本；失败即中止发布。
set -euo pipefail

cd "$(dirname "$0")/../.."

ENV_FILE=${ENV_FILE:-.env.prod}
COMPOSE_FILE=${COMPOSE_FILE:-docker-compose-prod.yml}
BACKUP_DIR=${BACKUP_DIR:-workspace/backups}
KEEP_LATEST=${BACKUP_KEEP_LATEST:-3}
KEEP_WEEKS=${BACKUP_KEEP_WEEKS:-4}

# 必须导出：compose 用 ENV_FILE 插值出服务的 env_file；
# 不导出会退化成默认的 .env.prod —— 备份的是生产库而不是本环境库。
export ENV_FILE COMPOSE_FILE

if [[ ! -f "$ENV_FILE" ]]; then
  echo "缺少 $ENV_FILE" >&2
  exit 1
fi

set -a
# shellcheck disable=SC1090
source "$ENV_FILE"
set +a

# 保留策略：最新 KEEP_LATEST 份（发布回滚退路）+ 近 KEEP_WEEKS 周每周最新 1 份
# （坏了几天才发现的退路）。发布可一天多次，按天保留会在活跃期堆到十几 G
# （2026-12-19 生产实锤：19 份 7.3G，磁盘 86%）。
prune_backups() {
  local n=0 weeks=0 last_wk='' f stamp wk keep
  while read -r f; do
    stamp=${f##*trend-suite-}; stamp=${stamp%%.*}
    # 只轮转本脚本命名的备份（UTC 时间戳）；其余文件名或时间戳解析失败的一律不动、
    # 也不占保留名额——宁可多留不误删
    [[ "$stamp" =~ ^[0-9]{8}T[0-9]{6}Z$ ]] || continue
    # GNU date（部署机为 Ubuntu）
    wk=$(date -u -d "${stamp:0:4}-${stamp:4:2}-${stamp:6:2} ${stamp:9:2}:${stamp:11:2}:${stamp:13:2}" +%G-W%V 2>/dev/null) || continue
    n=$((n + 1))
    keep=0
    if [ "$n" -le "$KEEP_LATEST" ]; then keep=1; fi
    if [ "$wk" != "$last_wk" ]; then
      weeks=$((weeks + 1)); last_wk=$wk
      if [ "$weeks" -le "$KEEP_WEEKS" ]; then keep=1; fi
    fi
    if [ "$keep" -eq 0 ]; then rm -f "$f"; fi
  done < <(find "$BACKUP_DIR" -maxdepth 1 -type f -name 'trend-suite-*.sql.gz' | sort -r)
}

mkdir -p "$BACKUP_DIR"
umask 077

stamp=$(date -u +%Y%m%dT%H%M%SZ)
out="$BACKUP_DIR/trend-suite-$stamp.sql.gz"
tmp="$out.tmp"
trap 'rm -f "$tmp"' EXIT

docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" exec -T db \
  pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --clean --if-exists \
  | gzip > "$tmp"

mv "$tmp" "$out"
trap - EXIT

prune_backups

echo "备份完成：$out"
